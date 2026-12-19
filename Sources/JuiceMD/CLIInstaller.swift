import Foundation

enum CLIInstaller {
    struct Status {
        let installed: Bool
        let path: String?
        let pointsToCurrentApp: Bool
        let inPATH: Bool
        let message: String

        func toDictionary() -> [String: Any] {
            var dict: [String: Any] = [
                "installed": installed,
                "pointsToCurrentApp": pointsToCurrentApp,
                "inPATH": inPATH,
                "message": message
            ]
            if let path { dict["path"] = path }
            return dict
        }
    }

    static var bundledScriptURL: URL? {
        if let url = Bundle.main.resourceURL?.appendingPathComponent("juice"),
           FileManager.default.fileExists(atPath: url.path) {
            return url
        }
        let cwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent("scripts/juice")
        if FileManager.default.fileExists(atPath: cwd.path) {
            return cwd
        }
        return nil
    }

    private static var candidateDestinations: [URL] {
        let home = FileManager.default.homeDirectoryForCurrentUser
        return [
            URL(fileURLWithPath: "/usr/local/bin/juice"),
            URL(fileURLWithPath: "/opt/homebrew/bin/juice"),
            home.appendingPathComponent(".local/bin/juice")
        ]
    }

    private static func isDirInPATH(_ dirPath: String) -> Bool {
        let env = ProcessInfo.processInfo.environment["PATH"] ?? ""
        let standardized = URL(fileURLWithPath: dirPath).standardizedFileURL.path
        return env.split(separator: ":").contains { part in
            URL(fileURLWithPath: String(part)).standardizedFileURL.path == standardized
        }
    }

    static func currentStatus() -> Status {
        let fm = FileManager.default
        let scriptPath = bundledScriptURL?.standardizedFileURL.path

        for dest in candidateDestinations {
            if let attrs = try? fm.attributesOfItem(atPath: dest.path) {
                let isLink = (attrs[.type] as? FileAttributeType) == .typeSymbolicLink
                let resolved = isLink
                    ? URL(fileURLWithPath: (try? fm.destinationOfSymbolicLink(atPath: dest.path)) ?? "", relativeTo: dest.deletingLastPathComponent()).standardizedFileURL.path
                    : dest.standardizedFileURL.path
                let matches = (scriptPath != nil && resolved == scriptPath)
                let inPATH = isDirInPATH(dest.deletingLastPathComponent().path)
                let msg: String
                if matches && inPATH {
                    msg = "已安装于 \(dest.path)"
                } else if matches {
                    msg = "已安装于 \(dest.path)（请确认其父目录在 PATH 中）"
                } else {
                    msg = "检测到已有命令 \(dest.path)（指向其他路径，点击可更新）"
                }
                return Status(installed: true, path: dest.path, pointsToCurrentApp: matches, inPATH: inPATH, message: msg)
            }
        }
        return Status(
            installed: false,
            path: nil,
            pointsToCurrentApp: false,
            inPATH: false,
            message: "未安装。安装后支持 juice .、juice README.md:42 以及 git diff | juice"
        )
    }

    static func install() -> Result<Status, Error> {
        guard let scriptURL = bundledScriptURL else {
            return .failure(NSError(
                domain: "JuiceMDCLI",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "未找到内置的 juice 命令行脚本。"]
            ))
        }

        let fm = FileManager.default
        let home = fm.homeDirectoryForCurrentUser
        let preferredTargets: [URL] = [
            URL(fileURLWithPath: "/usr/local/bin/juice"),
            home.appendingPathComponent(".local/bin/juice")
        ]

        var lastError: Error?
        for target in preferredTargets {
            let parent = target.deletingLastPathComponent()
            do {
                if !fm.fileExists(atPath: parent.path) {
                    try fm.createDirectory(at: parent, withIntermediateDirectories: true)
                }
                if fm.fileExists(atPath: target.path) || (try? fm.destinationOfSymbolicLink(atPath: target.path)) != nil {
                    try fm.removeItem(at: target)
                }
                try fm.createSymbolicLink(atPath: target.path, withDestinationPath: scriptURL.path)
                let inPATH = isDirInPATH(parent.path)
                let hint = inPATH
                    ? "已成功安装至 \(target.path)"
                    : "已安装至 \(target.path)。请将 export PATH=\"\(parent.path):$PATH\" 加入 ~/.zshrc"
                return .success(Status(installed: true, path: target.path, pointsToCurrentApp: true, inPATH: inPATH, message: hint))
            } catch {
                lastError = error
            }
        }

        return .failure(lastError ?? NSError(
            domain: "JuiceMDCLI",
            code: 2,
            userInfo: [NSLocalizedDescriptionKey: "无法写入 /usr/local/bin 或 ~/.local/bin。"]
        ))
    }
}
