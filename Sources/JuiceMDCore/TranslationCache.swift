import CryptoKit
import Foundation

public struct TranslationBatchItem: Codable, Equatable {
    public let id: String
    public let text: String

    public init(id: String, text: String) {
        self.id = id
        self.text = text
    }
}

public final class TranslationCache {
    private struct Entry: Codable {
        var translation: String
        var timestamp: TimeInterval
    }

    private let fileURL: URL
    private let maxEntries: Int
    private var store: [String: Entry] = [:]
    private let queue = DispatchQueue(label: "com.juicemd.translation.cache")

    public init(fileURL: URL? = nil, maxEntries: Int = 5000) {
        self.maxEntries = maxEntries
        if let custom = fileURL {
            self.fileURL = custom
        } else {
            let fm = FileManager.default
            let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? URL(fileURLWithPath: NSTemporaryDirectory())
            let newDir = appSupport.appendingPathComponent("JuiceMD", isDirectory: true)
            let newFile = newDir.appendingPathComponent("translation_cache.json")
            let legacyFile = appSupport
                .appendingPathComponent("CarbonMD", isDirectory: true)
                .appendingPathComponent("translation_cache.json")
            if !fm.fileExists(atPath: newFile.path), fm.fileExists(atPath: legacyFile.path) {
                try? fm.createDirectory(at: newDir, withIntermediateDirectories: true)
                try? fm.copyItem(at: legacyFile, to: newFile)
            }
            self.fileURL = newFile
        }
        loadFromDisk()
    }

    public static func makeKey(text: String, targetLang: String, style: String, model: String, customPrompt: String = "") -> String {
        let payload = "\(model)\u{0}\(style)\u{0}\(targetLang)\u{0}\(customPrompt)\u{0}\(text)"
        let digest = SHA256.hash(data: Data(payload.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    public var count: Int {
        queue.sync { store.count }
    }

    public func get(text: String, targetLang: String, style: String, model: String, customPrompt: String = "") -> String? {
        let key = Self.makeKey(text: text, targetLang: targetLang, style: style, model: model, customPrompt: customPrompt)
        return queue.sync {
            guard var entry = store[key] else { return nil }
            entry.timestamp = Date().timeIntervalSince1970
            store[key] = entry
            return entry.translation
        }
    }

    public func set(text: String, translation: String, targetLang: String, style: String, model: String, customPrompt: String = "") {
        let key = Self.makeKey(text: text, targetLang: targetLang, style: style, model: model, customPrompt: customPrompt)
        queue.sync {
            store[key] = Entry(translation: translation, timestamp: Date().timeIntervalSince1970)
            pruneLocked()
            saveToDiskLocked()
        }
    }

    public func setMany(_ pairs: [(text: String, translation: String)], targetLang: String, style: String, model: String, customPrompt: String = "") {
        guard !pairs.isEmpty else { return }
        let now = Date().timeIntervalSince1970
        queue.sync {
            for item in pairs {
                let key = Self.makeKey(text: item.text, targetLang: targetLang, style: style, model: model, customPrompt: customPrompt)
                store[key] = Entry(translation: item.translation, timestamp: now)
            }
            pruneLocked()
            saveToDiskLocked()
        }
    }

    public func clear() {
        queue.sync {
            store.removeAll()
            try? FileManager.default.removeItem(at: fileURL)
        }
    }

    private func pruneLocked() {
        guard store.count > maxEntries else { return }
        let overflow = store.count - maxEntries
        let oldestKeys = store
            .sorted { $0.value.timestamp < $1.value.timestamp }
            .prefix(overflow)
            .map(\.key)
        for k in oldestKeys {
            store.removeValue(forKey: k)
        }
    }

    private func loadFromDisk() {
        guard let data = try? Data(contentsOf: fileURL),
              let decoded = try? JSONDecoder().decode([String: Entry].self, from: data) else {
            return
        }
        store = decoded
    }

    private func saveToDiskLocked() {
        let dir = fileURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(store) {
            try? data.write(to: fileURL, options: .atomic)
        }
    }
}

public enum TranslationPromptBuilder {
    public static func detectAutoTargetLanguage(for text: String) -> String {
        var cjkCount = 0
        var latinCount = 0
        for scalar in text.unicodeScalars {
            let v = scalar.value
            if (0x4E00...0x9FFF).contains(v) || (0x3400...0x4DBF).contains(v) {
                cjkCount += 1
            } else if (0x0041...0x005A).contains(v) || (0x0061...0x007A).contains(v) {
                latinCount += 1
            }
        }
        // If primarily Chinese, translate to English; otherwise translate to Simplified Chinese
        if cjkCount > 0 && Double(cjkCount) >= Double(cjkCount + latinCount) * 0.35 {
            return "English"
        }
        return "简体中文"
    }

    public static func resolvedTargetLabel(_ code: String, sampleText: String) -> String {
        switch code.lowercased() {
        case "auto", "":
            return detectAutoTargetLanguage(for: sampleText)
        case "zh-cn", "zh":
            return "简体中文"
        case "en":
            return "English"
        case "ja":
            return "日本語"
        case "ko":
            return "한국어"
        case "fr":
            return "Français"
        case "de":
            return "Deutsch"
        default:
            return code
        }
    }

    public static func styleInstruction(_ style: String) -> String {
        switch style.lowercased() {
        case "general":
            return "译文要求自然流畅、忠实原意，符合目标语言阅读习惯。"
        case "academic":
            return "译文要求严谨、准确、书面化，保留专业学术术语的规范译法与常见英文缩写。"
        default:
            return "译文面向技术文档阅读场景，要求精准简洁；常见英文技术缩写与专有术语（如 API、SDK、HTTP、JSON、SQL、CPU、GPU、URL、CLI、UI、LLM、RAG、DOM、Git、macOS、Swift 等）请直接保留英文，不要强行直译。"
        }
    }

    public static func shouldSkipTranslation(_ text: String) -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return true }

        // Strip inline code, inline math, URLs, and Markdown punctuation to check if meaningful natural language remains
        var stripped = trimmed
        let patterns = [
            "`[^`]+`",
            "\\$[^$\\n]+\\$",
            "https?://\\S+",
            "<[^>]+>",
            "[\\d\\s\\p{P}\\p{S}]+"
        ]
        for pat in patterns {
            if let re = try? NSRegularExpression(pattern: pat) {
                let range = NSRange(stripped.startIndex..., in: stripped)
                stripped = re.stringByReplacingMatches(in: stripped, range: range, withTemplate: "")
            }
        }
        return stripped.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    public static func buildSelectionMessages(text: String, targetLang: String, style: String, customPrompt: String = "") -> (system: String, user: String) {
        let target = resolvedTargetLabel(targetLang, sampleText: text)
        let styleNote = styleInstruction(style)
        let extra = customPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        let extraSection = extra.isEmpty ? "" : "\n5. 用户补充要求：\(extra)"
        let system = """
        你是一名专业的 Markdown 文档翻译助手。请将用户提供的文本直接翻译为\(target)。
        核心规则：
        1. 只输出最终译文，不要添加任何解释、前言、引号或额外说明。
        2. 严格保留原文中的所有 Markdown 行内语法，包括 `行内代码`、$数学公式$、**加粗**、*斜体*、~~删除线~~、<u>下划线</u>、==高亮==、以及 [链接文字](url) 中的 URL 路径不变。
        3. 保留英文缩写、专有名词、产品名、命令、代码标识符与文件路径不翻译。
        4. \(styleNote)\(extraSection)
        """
        return (system, text)
    }

    public static func buildBatchMessages(items: [TranslationBatchItem], targetLang: String, style: String, customPrompt: String = "") -> (system: String, user: String) {
        let combinedSample = items.map(\.text).joined(separator: " ")
        let target = resolvedTargetLabel(targetLang, sampleText: combinedSample)
        let styleNote = styleInstruction(style)
        let extra = customPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        let extraSection = extra.isEmpty ? "" : "\n5. 用户补充要求：\(extra)"

        let system = """
        你是一名专业的 Markdown 文档翻译引擎。用户会提供若干个用 <<<ID>>> 标记分隔的文本片段，请将每个片段翻译为\(target)。
        必须严格遵守以下输出格式与规则：
        1. 对每个输入片段，原样保留 <<<ID>>> 标记独占一行，紧接其后输出该片段对应的译文，不要遗漏任何 ID，不要合并或调换顺序，不要添加任何额外说明或代码块围栏。
        2. 严格保留原文中的所有 Markdown 行内语法：`行内代码`、$数学公式$、**加粗**、*斜体*、~~删除线~~、==高亮==、<u>下划线</u>，以及 [链接文字](url) 中的 URL 地址原样保留。
        3. 保留英文简写/缩写（如 API、SDK、JSON、URL、LLM、CPU、GPU、UI、CLI、PDF、GFM 等）、代码标识符、路径与产品名。
        4. \(styleNote)\(extraSection)
        """

        let user = items.map { item in
            "<<<\(item.id)>>>\n\(item.text)"
        }.joined(separator: "\n\n")

        return (system, user)
    }

    public static func parseBatchResponse(_ raw: String, expectedIDs: [String]) -> [String: String] {
        var cleaned = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        // Strip accidental outer ``` fences if model emitted them
        if cleaned.hasPrefix("```") {
            let lines = cleaned.components(separatedBy: "\n")
            if lines.count >= 3 && lines.last?.trimmingCharacters(in: .whitespaces).hasPrefix("```") == true {
                cleaned = lines.dropFirst().dropLast().joined(separator: "\n")
            }
        }

        guard let regex = try? NSRegularExpression(pattern: "<<<([^>\\n]+)>>>") else {
            if expectedIDs.count == 1 {
                return [expectedIDs[0]: cleaned]
            }
            return [:]
        }

        let ns = cleaned as NSString
        let matches = regex.matches(in: cleaned, range: NSRange(location: 0, length: ns.length))
        if matches.isEmpty {
            if expectedIDs.count == 1 && !cleaned.isEmpty {
                return [expectedIDs[0]: cleaned]
            }
            return [:]
        }

        var result: [String: String] = [:]
        for (i, match) in matches.enumerated() {
            let id = ns.substring(with: match.range(at: 1)).trimmingCharacters(in: .whitespacesAndNewlines)
            let contentStart = match.range.location + match.range.length
            let contentEnd = (i + 1 < matches.count) ? matches[i + 1].range.location : ns.length
            guard contentEnd >= contentStart else { continue }
            let val = ns.substring(with: NSRange(location: contentStart, length: contentEnd - contentStart))
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !id.isEmpty && !val.isEmpty {
                result[id] = val
            }
        }
        return result
    }
}

public enum AskPromptBuilder {
    public static let defaultSystemPrompt = """
    你是一名嵌入在 Markdown 阅读器 JuiceMD 中的智能阅读助手。请结合用户选中的文档片段，清晰、简洁、准确地回答用户问题；默认使用中文回答，保留专业英文术语、缩写和 Markdown / 代码格式。
    """

    public static func buildMessages(
        selectedText: String,
        question: String,
        history: [[String: String]],
        systemPrompt: String,
        docTitle: String?,
        surroundingContext: String?
    ) -> [[String: String]] {
        let sys = systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? defaultSystemPrompt
            : systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines)

        var messages: [[String: String]] = [["role": "system", "content": sys]]

        if history.isEmpty {
            var contextParts: [String] = []
            if let title = docTitle, !title.isEmpty {
                contextParts.append("当前文档：\(title)")
            }
            if let ctx = surroundingContext, !ctx.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                contextParts.append("周边上下文：\n\(ctx.prefix(800))")
            }
            contextParts.append("用户选中的内容：\n```\n\(selectedText)\n```")
            contextParts.append("用户问题：\(question)")
            messages.append(["role": "user", "content": contextParts.joined(separator: "\n\n")])
        } else {
            for msg in history {
                if let role = msg["role"], let content = msg["content"], (role == "user" || role == "assistant") {
                    messages.append(["role": role, "content": content])
                }
            }
            messages.append(["role": "user", "content": question])
        }

        return messages
    }
}
