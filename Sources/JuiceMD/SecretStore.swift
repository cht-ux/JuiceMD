import Foundation

/// Stores API credentials in a private owner-only (0600) file under Application Support
/// so ad-hoc signed local builds never trigger repeated macOS Keychain password prompts,
/// while keeping secrets strictly isolated from the WebView layer.
final class SecretStore {
    static let shared = SecretStore()

    private let fileURL: URL

    init() {
        let fm = FileManager.default
        let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let newDir = appSupport.appendingPathComponent("JuiceMD", isDirectory: true)
        let newFile = newDir.appendingPathComponent(".secrets.json")
        let legacyFile = appSupport
            .appendingPathComponent("CarbonMD", isDirectory: true)
            .appendingPathComponent(".secrets.json")
        if !fm.fileExists(atPath: newFile.path), fm.fileExists(atPath: legacyFile.path) {
            try? fm.createDirectory(at: newDir, withIntermediateDirectories: true)
            try? fm.copyItem(at: legacyFile, to: newFile)
            try? fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: newFile.path)
        }
        self.fileURL = newFile
    }

    private func loadAll() -> [String: String] {
        guard let data = try? Data(contentsOf: fileURL),
              let dict = try? JSONDecoder().decode([String: String].self, from: data) else {
            return [:]
        }
        return dict
    }

    private func saveAll(_ dict: [String: String]) {
        let dir = fileURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        guard let data = try? JSONEncoder().encode(dict) else { return }
        try? data.write(to: fileURL, options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: fileURL.path)
    }

    private func mask(_ key: String) -> String {
        guard !key.isEmpty else { return "" }
        if key.count <= 8 {
            return String(repeating: "•", count: key.count)
        }
        return "\(key.prefix(4))••••••••\(key.suffix(4))"
    }

    var deepSeekAPIKey: String {
        get { loadAll()["deepseek_api_key"] ?? "" }
        set {
            var dict = loadAll()
            let trimmed = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty {
                dict.removeValue(forKey: "deepseek_api_key")
            } else {
                dict["deepseek_api_key"] = trimmed
            }
            saveAll(dict)
        }
    }

    var maskedAPIKey: String {
        mask(deepSeekAPIKey)
    }

    var askAPIKey: String {
        get { loadAll()["ask_api_key"] ?? "" }
        set {
            var dict = loadAll()
            let trimmed = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty {
                dict.removeValue(forKey: "ask_api_key")
            } else {
                dict["ask_api_key"] = trimmed
            }
            saveAll(dict)
        }
    }

    var maskedAskAPIKey: String {
        mask(askAPIKey)
    }
}
