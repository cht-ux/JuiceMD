import AppKit
import CryptoKit
import Foundation
import JuiceMDCore

@MainActor
final class AppUpdater: NSObject {
    static let shared = AppUpdater()
    static let stateDidChangeNotification = Notification.Name("JuiceMDUpdaterStateDidChange")

    struct ReleaseInfo {
        let currentVersion: String
        let latestVersion: String
        let hasUpdate: Bool
        let htmlURL: String
        let notes: String
        let asset: UpdateAssetPair?
        let canAutoUpdate: Bool
        let autoUpdateReason: String
    }

    struct PendingInstall {
        let stageDir: URL
        let scriptURL: URL
        let stagedAppURL: URL
        let targetAppURL: URL
        let latestVersion: String
    }

    private(set) var latestRelease: ReleaseInfo?
    private(set) var currentState: [String: Any] = ["phase": "idle"]
    private(set) var pendingInstall: PendingInstall?
    private(set) var isBusy = false
    var onStateChange: (([String: Any]) -> Void)?

    private var activeSession: URLSession?
    private var activeTask: URLSessionDownloadTask?
    private var activeStageDir: URL?
    private var activeDelegate: DownloadDelegate?
    private var cancelRequested = false

    private override init() {
        super.init()
    }

    var currentVersion: String {
        (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "2.5.1"
    }

    private func emitState(_ state: [String: Any]) {
        currentState = state
        onStateChange?(state)
        NotificationCenter.default.post(name: Self.stateDidChangeNotification, object: self, userInfo: state)
    }

    func checkForUpdates() async -> (ok: Bool, release: ReleaseInfo?, errorMessage: String?) {
        if isBusy {
            return (false, nil, "正在下载或准备更新，请稍候")
        }
        let ver = currentVersion
        emitState(["phase": "checking", "currentVersion": ver])

        guard let url = URL(string: "https://api.github.com/repos/cht-ux/JuiceMD/releases/latest") else {
            let msg = "无效的更新检查地址"
            emitState(["phase": "error", "currentVersion": ver, "message": msg])
            return (false, nil, msg)
        }
        var req = URLRequest(url: url, timeoutInterval: 10)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("JuiceMD/\(ver)", forHTTPHeaderField: "User-Agent")

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let tagName = json["tag_name"] as? String, !tagName.isEmpty else {
                let msg = "暂时无法获取最新版本信息"
                emitState(["phase": "error", "currentVersion": ver, "message": msg])
                return (false, nil, msg)
            }

            let htmlURL = (json["html_url"] as? String) ?? "https://github.com/cht-ux/JuiceMD/releases"
            let notes = String(((json["body"] as? String) ?? "").prefix(600))
            let hasUpdate = MediaExportUtils.isNewerVersion(latest: tagName, current: ver)
            let rawAssets = (json["assets"] as? [[String: Any]]) ?? []
            let asset = hasUpdate ? UpdateHelper.selectMacAsset(from: rawAssets) : nil

            var canAutoUpdate = false
            var autoUpdateReason = ""
            if hasUpdate {
                switch UpdateHelper.evaluateInstallability(bundleURL: Bundle.main.bundleURL) {
                case .unsupported(let reason):
                    autoUpdateReason = reason
                case .supported:
                    if asset != nil {
                        canAutoUpdate = true
                    } else {
                        autoUpdateReason = "该版本未包含 Universal DMG 安装包或 SHA-256 校验文件。"
                    }
                }
            }

            let info = ReleaseInfo(
                currentVersion: ver,
                latestVersion: tagName,
                hasUpdate: hasUpdate,
                htmlURL: htmlURL,
                notes: notes,
                asset: asset,
                canAutoUpdate: canAutoUpdate,
                autoUpdateReason: autoUpdateReason
            )
            latestRelease = info

            emitState([
                "phase": hasUpdate ? "available" : "upToDate",
                "ok": true,
                "hasUpdate": hasUpdate,
                "currentVersion": ver,
                "latestVersion": tagName,
                "url": htmlURL,
                "notes": notes,
                "canAutoUpdate": canAutoUpdate,
                "autoUpdateReason": autoUpdateReason
            ])
            return (true, info, nil)
        } catch {
            let msg = error.localizedDescription
            emitState(["phase": "error", "currentVersion": ver, "message": msg, "url": latestRelease?.htmlURL ?? ""])
            return (false, nil, msg)
        }
    }

    func startUpdate() {
        if pendingInstall != nil {
            restartToApplyUpdate()
            return
        }
        guard !isBusy, let rel = latestRelease, rel.hasUpdate else { return }

        guard case .supported(let targetAppURL) = UpdateHelper.evaluateInstallability(bundleURL: Bundle.main.bundleURL) else {
            let reason: String
            if case .unsupported(let msg) = UpdateHelper.evaluateInstallability(bundleURL: Bundle.main.bundleURL) {
                reason = msg
            } else {
                reason = "当前安装位置不支持应用内更新。"
            }
            emitState([
                "phase": "error",
                "currentVersion": rel.currentVersion,
                "latestVersion": rel.latestVersion,
                "url": rel.htmlURL,
                "message": reason
            ])
            return
        }

        guard let asset = rel.asset else {
            emitState([
                "phase": "error",
                "currentVersion": rel.currentVersion,
                "latestVersion": rel.latestVersion,
                "url": rel.htmlURL,
                "message": "该版本未包含匹配的 macOS DMG 或 SHA-256 校验文件，请手动下载。"
            ])
            return
        }

        let fm = FileManager.default
        let cacheBase = fm.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
        let stageDir = cacheBase
            .appendingPathComponent(UpdateHelper.expectedBundleIdentifier, isDirectory: true)
            .appendingPathComponent("Updates", isDirectory: true)
            .appendingPathComponent(UUID().uuidString.lowercased(), isDirectory: true)

        do {
            try fm.createDirectory(at: stageDir, withIntermediateDirectories: true)
        } catch {
            emitState([
                "phase": "error",
                "currentVersion": rel.currentVersion,
                "latestVersion": rel.latestVersion,
                "url": rel.htmlURL,
                "message": "无法创建临时更新目录：\(error.localizedDescription)"
            ])
            return
        }

        isBusy = true
        cancelRequested = false
        activeStageDir = stageDir
        emitState([
            "phase": "downloading",
            "currentVersion": rel.currentVersion,
            "latestVersion": rel.latestVersion,
            "progress": 0,
            "receivedBytes": Int64(0),
            "totalBytes": asset.assetSize,
            "url": rel.htmlURL
        ])

        Task { @MainActor [weak self] in
            guard let self else { return }
            let dmgURL = stageDir.appendingPathComponent(asset.assetName)
            do {
                try await self.downloadFile(from: asset.assetURL, to: dmgURL, expectedTotal: asset.assetSize, rel: rel)

                self.emitState([
                    "phase": "verifying",
                    "currentVersion": rel.currentVersion,
                    "latestVersion": rel.latestVersion,
                    "progress": 100,
                    "url": rel.htmlURL
                ])

                let expectedDigest = try await self.fetchExpectedSHA256(for: asset, version: rel.currentVersion)
                let actualDigest = try await Task.detached(priority: .userInitiated) {
                    try Self.computeSHA256Hex(of: dmgURL)
                }.value

                guard actualDigest == expectedDigest else {
                    throw UpdateError.message("更新包 SHA-256 校验失败，已终止安装以确保安全。")
                }

                self.emitState([
                    "phase": "extracting",
                    "currentVersion": rel.currentVersion,
                    "latestVersion": rel.latestVersion,
                    "progress": 100,
                    "url": rel.htmlURL
                ])

                let stagedAppURL = stageDir.appendingPathComponent("JuiceMD.app", isDirectory: true)
                let mountDir = stageDir.appendingPathComponent("mnt", isDirectory: true)
                let currentVer = rel.currentVersion

                try await Task.detached(priority: .userInitiated) {
                    try Self.mountVerifyAndStageApp(
                        dmgURL: dmgURL,
                        mountDir: mountDir,
                        stagedAppURL: stagedAppURL,
                        currentVersion: currentVer
                    )
                }.value

                let scriptURL = stageDir.appendingPathComponent("apply_update.sh")
                let script = UpdateHelper.buildMacApplyScript(relaunch: true)
                try script.write(to: scriptURL, atomically: true, encoding: .utf8)
                try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: scriptURL.path)

                // Remove DMG early to keep cache directory small while waiting to exit.
                try? fm.removeItem(at: dmgURL)

                self.pendingInstall = PendingInstall(
                    stageDir: stageDir,
                    scriptURL: scriptURL,
                    stagedAppURL: stagedAppURL,
                    targetAppURL: targetAppURL,
                    latestVersion: rel.latestVersion
                )
                self.isBusy = false
                self.activeStageDir = nil
                self.activeTask = nil
                self.activeSession?.invalidateAndCancel()
                self.activeSession = nil
                self.activeDelegate = nil

                self.emitState([
                    "phase": "installing",
                    "currentVersion": rel.currentVersion,
                    "latestVersion": rel.latestVersion,
                    "progress": 100,
                    "url": rel.htmlURL
                ])
                NSApp.terminate(nil)
            } catch {
                self.isBusy = false
                self.activeTask = nil
                self.activeSession?.invalidateAndCancel()
                self.activeSession = nil
                self.activeDelegate = nil
                self.activeStageDir = nil
                try? fm.removeItem(at: stageDir)

                if self.cancelRequested || (error as NSError).code == NSURLErrorCancelled {
                    self.cancelRequested = false
                    self.emitState([
                        "phase": "available",
                        "ok": true,
                        "hasUpdate": true,
                        "currentVersion": rel.currentVersion,
                        "latestVersion": rel.latestVersion,
                        "url": rel.htmlURL,
                        "canAutoUpdate": rel.canAutoUpdate,
                        "autoUpdateReason": rel.autoUpdateReason,
                        "message": "已取消下载"
                    ])
                    return
                }
                self.emitState([
                    "phase": "error",
                    "currentVersion": rel.currentVersion,
                    "latestVersion": rel.latestVersion,
                    "url": rel.htmlURL,
                    "message": error.localizedDescription
                ])
            }
        }
    }

    func cancelDownload() {
        guard isBusy else { return }
        cancelRequested = true
        activeTask?.cancel()
    }

    func restartToApplyUpdate() {
        guard let pending = pendingInstall else { return }
        emitState([
            "phase": "installing",
            "currentVersion": currentVersion,
            "latestVersion": pending.latestVersion,
            "progress": 100
        ])
        NSApp.terminate(nil)
    }

    func notifyTerminationCancelled() {
        guard let pending = pendingInstall else { return }
        emitState([
            "phase": "readyToRestart",
            "currentVersion": currentVersion,
            "latestVersion": pending.latestVersion,
            "progress": 100,
            "url": latestRelease?.htmlURL ?? ""
        ])
    }

    func triggerPendingInstallIfNeeded() {
        guard let pending = pendingInstall else { return }
        pendingInstall = nil

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/sh")
        proc.arguments = [
            "-c",
            "nohup /bin/sh \"$1\" \"$2\" \"$3\" \"$4\" \"$5\" </dev/null >/dev/null 2>&1 &",
            "_",
            pending.scriptURL.path,
            String(ProcessInfo.processInfo.processIdentifier),
            pending.stagedAppURL.path,
            pending.targetAppURL.path,
            pending.stageDir.path
        ]
        proc.standardInput = FileHandle.nullDevice
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        do {
            try proc.run()
        } catch {
            try? FileManager.default.removeItem(at: pending.stageDir)
        }
    }

    private func downloadFile(from url: URL, to destination: URL, expectedTotal: Int64, rel: ReleaseInfo) async throws {
        guard UpdateHelper.isAllowedDownloadURL(url) else {
            throw UpdateError.message("已拒绝不受信任的更新地址。")
        }

        return try await withCheckedThrowingContinuation { continuation in
            var lastEmitTime: CFAbsoluteTime = 0
            let delegate = DownloadDelegate(
                destination: destination,
                expectedTotal: expectedTotal,
                onProgress: { [weak self] received, total in
                    let now = CFAbsoluteTimeGetCurrent()
                    guard now - lastEmitTime >= 0.12 || (total > 0 && received >= total) else { return }
                    lastEmitTime = now
                    let pct = total > 0 ? min(100, Int((Double(received) / Double(total)) * 100.0)) : 0
                    Task { @MainActor [weak self] in
                        guard let self, self.isBusy else { return }
                        self.emitState([
                            "phase": "downloading",
                            "currentVersion": rel.currentVersion,
                            "latestVersion": rel.latestVersion,
                            "progress": pct,
                            "receivedBytes": received,
                            "totalBytes": total,
                            "url": rel.htmlURL
                        ])
                    }
                },
                onComplete: { result in
                    continuation.resume(with: result)
                }
            )
            let config = URLSessionConfiguration.ephemeral
            config.timeoutIntervalForRequest = 30
            config.timeoutIntervalForResource = 600
            let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
            var req = URLRequest(url: url)
            req.setValue("JuiceMD/\(rel.currentVersion)", forHTTPHeaderField: "User-Agent")
            let task = session.downloadTask(with: req)
            self.activeDelegate = delegate
            self.activeSession = session
            self.activeTask = task
            task.resume()
        }
    }

    private func fetchExpectedSHA256(for asset: UpdateAssetPair, version: String) async throws -> String {
        guard UpdateHelper.isAllowedDownloadURL(asset.sha256URL) else {
            throw UpdateError.message("已拒绝不受信任的校验文件地址。")
        }
        let config = URLSessionConfiguration.ephemeral
        let delegate = TrustedRedirectDelegate()
        let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
        defer { session.invalidateAndCancel() }

        var req = URLRequest(url: asset.sha256URL, timeoutInterval: 20)
        req.setValue("JuiceMD/\(version)", forHTTPHeaderField: "User-Agent")
        let (data, resp) = try await session.data(for: req)
        guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let text = String(data: data, encoding: .utf8),
              let digest = UpdateHelper.parseSHA256ChecksumFile(text, expectedFileName: asset.assetName) else {
            throw UpdateError.message("无法解析 SHA-256 校验文件，已终止安装。")
        }
        return digest
    }

    private nonisolated static func computeSHA256Hex(of fileURL: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: fileURL)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let chunk = try handle.read(upToCount: 1_048_576), !chunk.isEmpty {
            hasher.update(data: chunk)
        }
        let digest = hasher.finalize()
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    private nonisolated static func runProcess(_ executable: String, _ args: [String]) throws -> (status: Int32, stderr: String) {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: executable)
        proc.arguments = args
        let errPipe = Pipe()
        proc.standardOutput = Pipe()
        proc.standardError = errPipe
        try proc.run()
        proc.waitUntilExit()
        let errData = errPipe.fileHandleForReading.readDataToEndOfFile()
        let errText = String(data: errData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return (proc.terminationStatus, errText)
    }

    private nonisolated static func mountVerifyAndStageApp(
        dmgURL: URL,
        mountDir: URL,
        stagedAppURL: URL,
        currentVersion: String
    ) throws {
        let fm = FileManager.default
        try fm.createDirectory(at: mountDir, withIntermediateDirectories: true)

        let mount = try runProcess("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mountDir.path, dmgURL.path])
        guard mount.status == 0 else {
            throw UpdateError.message("挂载更新镜像失败：\(mount.stderr.isEmpty ? "镜像可能已损坏" : mount.stderr)")
        }
        defer {
            _ = try? runProcess("/usr/bin/hdiutil", ["detach", mountDir.path, "-quiet"])
            if fm.fileExists(atPath: mountDir.path),
               (try? fm.contentsOfDirectory(atPath: mountDir.path))?.isEmpty == false {
                _ = try? runProcess("/usr/bin/hdiutil", ["detach", mountDir.path, "-force", "-quiet"])
            }
        }

        let mountedApp = mountDir.appendingPathComponent("JuiceMD.app", isDirectory: true)
        guard fm.fileExists(atPath: mountedApp.path) else {
            throw UpdateError.message("更新镜像中未找到 JuiceMD.app。")
        }

        let infoPlistURL = mountedApp.appendingPathComponent("Contents/Info.plist")
        guard let plistData = try? Data(contentsOf: infoPlistURL),
              let plist = try? PropertyListSerialization.propertyList(from: plistData, format: nil) as? [String: Any],
              let bundleId = plist["CFBundleIdentifier"] as? String,
              bundleId == UpdateHelper.expectedBundleIdentifier else {
            throw UpdateError.message("更新包应用标识符不匹配，已终止安装。")
        }

        if let newVer = plist["CFBundleShortVersionString"] as? String,
           MediaExportUtils.compareVersions(newVer, currentVersion) <= 0 {
            throw UpdateError.message("下载的安装包版本（v\(newVer)）不高于当前版本（v\(currentVersion)）。")
        }

        let verify = try runProcess("/usr/bin/codesign", ["--verify", "--deep", "--strict", mountedApp.path])
        guard verify.status == 0 else {
            throw UpdateError.message("更新包签名完整性校验失败：\(verify.stderr)")
        }

        if fm.fileExists(atPath: stagedAppURL.path) {
            try? fm.removeItem(at: stagedAppURL)
        }
        let copy = try runProcess("/usr/bin/ditto", [mountedApp.path, stagedAppURL.path])
        guard copy.status == 0 else {
            throw UpdateError.message("复制更新包失败：\(copy.stderr)")
        }
    }

    private enum UpdateError: LocalizedError {
        case message(String)
        var errorDescription: String? {
            switch self {
            case .message(let msg): return msg
            }
        }
    }
}

private final class TrustedRedirectDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        if let url = request.url, UpdateHelper.isAllowedDownloadURL(url) {
            completionHandler(request)
        } else {
            completionHandler(nil)
        }
    }
}

private final class DownloadDelegate: NSObject, URLSessionDownloadDelegate {
    private let destination: URL
    private let expectedTotal: Int64
    private let onProgress: (Int64, Int64) -> Void
    private let onComplete: (Result<Void, Error>) -> Void
    private var completed = false

    init(
        destination: URL,
        expectedTotal: Int64,
        onProgress: @escaping (Int64, Int64) -> Void,
        onComplete: @escaping (Result<Void, Error>) -> Void
    ) {
        self.destination = destination
        self.expectedTotal = expectedTotal
        self.onProgress = onProgress
        self.onComplete = onComplete
    }

    private func finish(_ result: Result<Void, Error>) {
        guard !completed else { return }
        completed = true
        onComplete(result)
    }

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        if let url = request.url, UpdateHelper.isAllowedDownloadURL(url) {
            completionHandler(request)
        } else {
            completionHandler(nil)
        }
    }

    func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didWriteData bytesWritten: Int64,
        totalBytesWritten: Int64,
        totalBytesExpectedToWrite: Int64
    ) {
        let total = totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : expectedTotal
        onProgress(totalBytesWritten, total)
    }

    func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didFinishDownloadingTo location: URL
    ) {
        if let http = downloadTask.response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            finish(.failure(NSError(domain: "JuiceMDUpdater", code: http.statusCode, userInfo: [NSLocalizedDescriptionKey: "下载失败（HTTP \(http.statusCode)）"])))
            return
        }
        let fm = FileManager.default
        do {
            if fm.fileExists(atPath: destination.path) {
                try fm.removeItem(at: destination)
            }
            try fm.moveItem(at: location, to: destination)
            finish(.success(()))
        } catch {
            finish(.failure(error))
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let error {
            finish(.failure(error))
        }
    }
}
