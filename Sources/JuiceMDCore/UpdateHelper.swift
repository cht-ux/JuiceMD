import Foundation

public struct UpdateAssetPair: Equatable, Sendable {
    public let assetName: String
    public let assetURL: URL
    public let assetSize: Int64
    public let sha256Name: String
    public let sha256URL: URL

    public init(assetName: String, assetURL: URL, assetSize: Int64, sha256Name: String, sha256URL: URL) {
        self.assetName = assetName
        self.assetURL = assetURL
        self.assetSize = assetSize
        self.sha256Name = sha256Name
        self.sha256URL = sha256URL
    }
}

public enum UpdateInstallability: Equatable, Sendable {
    case supported(targetAppURL: URL)
    case unsupported(reason: String)
}

public enum UpdateHelper {
    public static let expectedBundleIdentifier = "com.juicemd.app"

    private static let allowedExactHosts: Set<String> = [
        "github.com",
        "api.github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com"
    ]

    public static func isAllowedDownloadURL(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https",
              let host = url.host?.lowercased(),
              !host.isEmpty else {
            return false
        }
        if allowedExactHosts.contains(host) {
            return true
        }
        return host.hasSuffix(".githubusercontent.com")
    }

    public static func parseSHA256ChecksumFile(_ content: String, expectedFileName: String? = nil) -> String? {
        let lines = content
            .split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }

        let targetName = expectedFileName?.lowercased()
        var fallbackDigest: String?

        for line in lines {
            let parts = line.split(whereSeparator: { $0 == " " || $0 == "\t" })
            guard let rawDigest = parts.first else { continue }
            let digest = rawDigest.lowercased()
            guard digest.count == 64, digest.allSatisfy({ $0.isHexDigit }) else { continue }

            if let targetName, parts.count >= 2 {
                let rawFile = parts.dropFirst().joined(separator: " ")
                    .trimmingCharacters(in: CharacterSet(charactersIn: "* "))
                let baseName = (rawFile as NSString).lastPathComponent.lowercased()
                if baseName == targetName {
                    return digest
                }
            } else if fallbackDigest == nil {
                fallbackDigest = digest
            }
        }
        return fallbackDigest
    }

    public static func selectMacAsset(from assets: [[String: Any]]) -> UpdateAssetPair? {
        var byName: [String: (url: URL, size: Int64)] = [:]
        for item in assets {
            guard let name = item["name"] as? String,
                  let urlStr = item["browser_download_url"] as? String,
                  let url = URL(string: urlStr),
                  isAllowedDownloadURL(url) else {
                continue
            }
            let size = (item["size"] as? NSNumber)?.int64Value ?? 0
            byName[name] = (url, size)
        }

        // Prefer universal DMG matching release workflow naming.
        let candidates = byName.keys.sorted().filter { name in
            let lower = name.lowercased()
            return lower.hasPrefix("juicemd-") && lower.hasSuffix(".dmg") && lower.contains("macos")
        }
        let ordered = candidates.sorted { lhs, rhs in
            let lUni = lhs.lowercased().contains("universal")
            let rUni = rhs.lowercased().contains("universal")
            if lUni != rUni { return lUni }
            return lhs < rhs
        }

        for name in ordered {
            let shaName = "\(name).sha256"
            guard let dmg = byName[name],
                  let sha = byName[shaName] else {
                continue
            }
            return UpdateAssetPair(
                assetName: name,
                assetURL: dmg.url,
                assetSize: dmg.size,
                sha256Name: shaName,
                sha256URL: sha.url
            )
        }
        return nil
    }

    public static func evaluateInstallability(bundleURL: URL, fileManager: FileManager = .default) -> UpdateInstallability {
        let resolved = bundleURL.resolvingSymlinksInPath()
        let path = resolved.path
        guard resolved.pathExtension.lowercased() == "app" else {
            return .unsupported(reason: "当前并非以 .app 包方式运行，无法应用内更新。")
        }
        if path.hasPrefix("/Volumes/") {
            return .unsupported(reason: "当前正在磁盘映像 (.dmg) 内运行，请先拖入「应用程序」文件夹后再更新。")
        }
        if path.contains("/AppTranslocation/") {
            return .unsupported(reason: "当前处于系统安全随机路径中，请将 JuiceMD 移至「应用程序」文件夹后再更新。")
        }
        let parentDir = resolved.deletingLastPathComponent()
        if !fileManager.isWritableFile(atPath: parentDir.path) {
            return .unsupported(reason: "当前安装目录没有写入权限（\(parentDir.path)），请手动下载安装。")
        }
        return .supported(targetAppURL: resolved)
    }

    /// Generates a POSIX shell helper receiving all paths as positional arguments ($1..$4) to prevent quoting/injection issues.
    /// Args: $1 = old PID, $2 = staged .app path, $3 = target .app path, $4 = staging directory to clean up.
    public static func buildMacApplyScript(relaunch: Bool = true) -> String {
        let relaunchBlock = relaunch ? """
        if [ -x /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister ]; then
            /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$TARGET_APP" >/dev/null 2>&1 || true
        fi
        /usr/bin/open "$TARGET_APP" >/dev/null 2>&1 || true
        """ : "# relaunch disabled (test mode)"

        return """
        #!/bin/sh
        set -eu

        OLD_PID="$1"
        STAGED_APP="$2"
        TARGET_APP="$3"
        STAGE_DIR="$4"

        # Wait up to 30s for the exiting app process to terminate cleanly.
        i=0
        while kill -0 "$OLD_PID" 2>/dev/null; do
            if [ "$i" -ge 150 ]; then
                exit 1
            fi
            sleep 0.2
            i=$((i + 1))
        done

        PARENT_DIR="$(dirname "$TARGET_APP")"
        APP_NAME="$(basename "$TARGET_APP")"
        TEMP_APP="${PARENT_DIR}/.${APP_NAME}.update-${OLD_PID}"
        BACKUP_APP="${PARENT_DIR}/.${APP_NAME}.backup-${OLD_PID}"

        cleanup() {
            rm -rf "$TEMP_APP" "$STAGE_DIR" 2>/dev/null || true
        }
        trap cleanup EXIT

        rm -rf "$TEMP_APP" "$BACKUP_APP"
        /usr/bin/ditto "$STAGED_APP" "$TEMP_APP"

        if [ -e "$TARGET_APP" ]; then
            mv "$TARGET_APP" "$BACKUP_APP"
        fi

        if ! mv "$TEMP_APP" "$TARGET_APP"; then
            if [ -e "$BACKUP_APP" ]; then
                mv "$BACKUP_APP" "$TARGET_APP" || true
            fi
            exit 1
        fi

        rm -rf "$BACKUP_APP"
        \(relaunchBlock)
        """
    }
}
