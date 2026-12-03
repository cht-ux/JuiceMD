import Foundation

public final class DocumentModel {
    public private(set) var fileURL: URL?
    public var content: String
    public var isDirty: Bool = false

    private var fileDescriptor: CInt = -1
    private var watchSource: DispatchSourceFileSystemObject?
    private var lastSelfSaveTime: Date = .distantPast

    public var title: String {
        fileURL?.lastPathComponent ?? "未命名.md"
    }

    public var baseDirectoryPath: String {
        fileURL?.deletingLastPathComponent().path ?? ""
    }

    public init(fileURL: URL? = nil, content: String = "") {
        self.fileURL = fileURL
        self.content = content
    }

    public static func readText(from url: URL) throws -> String {
        let data = try Data(contentsOf: url)
        var text = String(data: data, encoding: .utf8)
            ?? String(data: data, encoding: .utf16)
            ?? String(decoding: data, as: UTF8.self)
        // Strip UTF-8 BOM if present
        if text.hasPrefix("\u{FEFF}") {
            text.removeFirst()
        }
        return text
    }

    public func load(from url: URL) throws -> String {
        let text = try Self.readText(from: url)
        self.fileURL = url
        self.content = text
        self.isDirty = false
        return text
    }

    public func save(content newContent: String, to targetURL: URL? = nil) throws -> URL {
        guard let dest = targetURL ?? self.fileURL else {
            throw NSError(domain: "JuiceMD", code: 1, userInfo: [NSLocalizedDescriptionKey: "未指定保存路径"])
        }
        self.lastSelfSaveTime = Date()
        guard let data = newContent.data(using: .utf8) else {
            throw NSError(domain: "JuiceMD", code: 2, userInfo: [NSLocalizedDescriptionKey: "UTF-8 编码失败"])
        }
        try data.write(to: dest, options: .atomic)
        self.fileURL = dest
        self.content = newContent
        self.isDirty = false
        return dest
    }

    public func startWatching(onExternalChange: @escaping @MainActor @Sendable () -> Void) {
        stopWatching()
        guard let url = fileURL else { return }

        let fd = open(url.path, O_EVTONLY)
        guard fd >= 0 else { return }
        self.fileDescriptor = fd

        let source = DispatchSource.makeFileSystemObjectSource(
            fileDescriptor: fd,
            eventMask: [.write, .rename, .delete, .extend],
            queue: DispatchQueue.global(qos: .utility)
        )
        source.setEventHandler { [weak self] in
            guard let self else { return }
            if Date().timeIntervalSince(self.lastSelfSaveTime) < 0.8 {
                return
            }
            Task { @MainActor in
                onExternalChange()
            }
        }
        source.setCancelHandler { [fd] in
            close(fd)
        }
        self.watchSource = source
        source.resume()
    }

    public func stopWatching() {
        watchSource?.cancel()
        watchSource = nil
        fileDescriptor = -1
    }

    deinit {
        stopWatching()
    }

    /// Resolves a Markdown image or relative file link against a base directory safely.
    public static func resolveLocalAssetURL(src: String, baseDir: String) -> URL? {
        let trimmed = src.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        // Strip query/hash fragments from local file references
        let cleanPath = trimmed
            .components(separatedBy: "#").first?
            .components(separatedBy: "?").first ?? trimmed
        let decoded = cleanPath.removingPercentEncoding ?? cleanPath

        let candidate: URL
        if decoded.hasPrefix("file://"), let u = URL(string: decoded) {
            candidate = u
        } else if decoded.hasPrefix("/") {
            candidate = URL(fileURLWithPath: decoded)
        } else if decoded.hasPrefix("~/") {
            let expanded = (decoded as NSString).expandingTildeInPath
            candidate = URL(fileURLWithPath: expanded)
        } else if !baseDir.isEmpty {
            candidate = URL(fileURLWithPath: baseDir).appendingPathComponent(decoded)
        } else {
            return nil
        }

        let standardized = candidate.standardizedFileURL
        guard FileManager.default.fileExists(atPath: standardized.path) else {
            return nil
        }
        return standardized
    }
}
