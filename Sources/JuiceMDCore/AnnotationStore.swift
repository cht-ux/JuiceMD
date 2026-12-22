import Foundation

public struct DocumentAnnotation: Codable, Equatable, Identifiable {
    public var id: String
    public var docKey: String
    public var quote: String
    public var prefix: String
    public var suffix: String
    public var color: String
    public var note: String
    public var createdAt: TimeInterval
    public var updatedAt: TimeInterval

    public init(
        id: String = UUID().uuidString.lowercased(),
        docKey: String,
        quote: String,
        prefix: String = "",
        suffix: String = "",
        color: String = "yellow",
        note: String = "",
        createdAt: TimeInterval = Date().timeIntervalSince1970,
        updatedAt: TimeInterval = Date().timeIntervalSince1970
    ) {
        self.id = id
        self.docKey = docKey
        self.quote = quote
        self.prefix = prefix
        self.suffix = suffix
        self.color = Self.normalizedColor(color)
        self.note = note
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    public static func normalizedColor(_ raw: String) -> String {
        switch raw.lowercased() {
        case "green", "blue", "pink", "yellow":
            return raw.lowercased()
        default:
            return "yellow"
        }
    }
}

public final class AnnotationStore {
    public let fileURL: URL
    private var itemsByDoc: [String: [DocumentAnnotation]] = [:]

    public init(fileURL: URL? = nil) {
        if let fileURL {
            self.fileURL = fileURL
        } else {
            let fm = FileManager.default
            let base = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? URL(fileURLWithPath: NSTemporaryDirectory())
            let dir = base.appendingPathComponent("JuiceMD", isDirectory: true)
            try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
            self.fileURL = dir.appendingPathComponent("annotations.json")
        }
        load()
    }

    public static func normalizeDocKey(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }
        if trimmed.hasPrefix("/") {
            return URL(fileURLWithPath: trimmed).standardizedFileURL.path
        }
        return trimmed
    }

    public func annotations(for docKey: String) -> [DocumentAnnotation] {
        let key = Self.normalizeDocKey(docKey)
        guard !key.isEmpty else { return [] }
        return (itemsByDoc[key] ?? []).sorted { $0.createdAt < $1.createdAt }
    }

    @discardableResult
    public func upsert(_ annotation: DocumentAnnotation) -> [DocumentAnnotation] {
        let key = Self.normalizeDocKey(annotation.docKey)
        guard !key.isEmpty, !annotation.quote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return annotations(for: key)
        }
        var clean = annotation
        clean.docKey = key
        clean.color = DocumentAnnotation.normalizedColor(annotation.color)
        clean.prefix = String(annotation.prefix.suffix(48))
        clean.suffix = String(annotation.suffix.prefix(48))
        clean.updatedAt = Date().timeIntervalSince1970

        var list = itemsByDoc[key] ?? []
        if let idx = list.firstIndex(where: { $0.id == clean.id }) {
            clean.createdAt = list[idx].createdAt
            list[idx] = clean
        } else {
            list.append(clean)
        }
        itemsByDoc[key] = list
        save()
        return list.sorted { $0.createdAt < $1.createdAt }
    }

    @discardableResult
    public func delete(id: String, docKey: String) -> [DocumentAnnotation] {
        let key = Self.normalizeDocKey(docKey)
        guard var list = itemsByDoc[key] else { return [] }
        list.removeAll { $0.id == id }
        if list.isEmpty {
            itemsByDoc.removeValue(forKey: key)
        } else {
            itemsByDoc[key] = list
        }
        save()
        return list.sorted { $0.createdAt < $1.createdAt }
    }

    public func remapPaths(from oldPath: String, to newPath: String) {
        let oldKey = Self.normalizeDocKey(oldPath)
        let newKey = Self.normalizeDocKey(newPath)
        guard !oldKey.isEmpty, !newKey.isEmpty, oldKey != newKey else { return }

        var changed = false
        var updated: [String: [DocumentAnnotation]] = [:]
        for (key, list) in itemsByDoc {
            let targetKey: String
            if key == oldKey {
                targetKey = newKey
            } else if key.hasPrefix(oldKey + "/") {
                targetKey = newKey + String(key.dropFirst(oldKey.count))
            } else {
                targetKey = key
            }
            if targetKey != key {
                changed = true
                let remapped = list.map { item -> DocumentAnnotation in
                    var copy = item
                    copy.docKey = targetKey
                    return copy
                }
                updated[targetKey, default: []].append(contentsOf: remapped)
            } else {
                updated[key, default: []].append(contentsOf: list)
            }
        }
        if changed {
            itemsByDoc = updated
            save()
        }
    }

    public static func exportMarkdown(docTitle: String, annotations: [DocumentAnnotation]) -> String {
        let cleanTitle = docTitle.isEmpty ? "文档" : docTitle
        let colorLabels = [
            "yellow": "黄色高亮",
            "green": "绿色高亮",
            "blue": "蓝色高亮",
            "pink": "粉色高亮"
        ]
        var lines: [String] = ["# 《\(cleanTitle)》阅读批注", ""]
        if annotations.isEmpty {
            lines.append("_暂无高亮或批注_")
            return lines.joined(separator: "\n") + "\n"
        }
        for (idx, ann) in annotations.enumerated() {
            let label = colorLabels[ann.color] ?? "高亮"
            lines.append("## \(idx + 1). \(label)")
            lines.append("")
            for qLine in ann.quote.components(separatedBy: .newlines) {
                lines.append("> \(qLine)")
            }
            if !ann.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                lines.append("")
                lines.append("**批注**：\(ann.note.trimmingCharacters(in: .whitespacesAndNewlines))")
            }
            lines.append("")
        }
        return lines.joined(separator: "\n")
    }

    public func load() {
        guard let data = try? Data(contentsOf: fileURL),
              let decoded = try? JSONDecoder().decode([String: [DocumentAnnotation]].self, from: data) else {
            itemsByDoc = [:]
            return
        }
        itemsByDoc = decoded
    }

    public func save() {
        let dir = fileURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        guard let data = try? encoder.encode(itemsByDoc) else { return }
        try? data.write(to: fileURL, options: .atomic)
    }
}
