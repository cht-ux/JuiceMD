import Foundation
import JavaScriptCore
import QuickLookUI
import UniformTypeIdentifiers

@objc(PreviewProvider)
final class PreviewProvider: QLPreviewProvider, QLPreviewingController {
    private static let maxFileBytes = 2 * 1024 * 1024 // 2 MB cap for snappy Finder previews

    private static let jsFiles = [
        "syntax-highlight.js",
        "math-renderer.js",
        "mermaid-renderer.js",
        "markdown-parser.js"
    ]

    func providePreview(
        for request: QLFilePreviewRequest,
        completionHandler handler: @escaping (QLPreviewReply?, Error?) -> Void
    ) {
        let fileURL = request.fileURL
        let reply = QLPreviewReply(
            dataOfContentType: .html,
            contentSize: CGSize(width: 900, height: 1080)
        ) { replyToUpdate in
            let data = try Self.loadFileData(url: fileURL)
            let markdown = Self.decodeMarkdown(data)
            let renderedBody = Self.renderMarkdownHTML(markdown, baseDir: fileURL.deletingLastPathComponent())
            let html = Self.wrapInDocumentHTML(
                title: fileURL.deletingPathExtension().lastPathComponent,
                bodyHTML: renderedBody
            )
            replyToUpdate.stringEncoding = .utf8
            replyToUpdate.title = fileURL.lastPathComponent
            return Data(html.utf8)
        }
        handler(reply, nil)
    }

    private static func loadFileData(url: URL) throws -> Data {
        let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
        if let size = attrs[.size] as? NSNumber, size.intValue > maxFileBytes {
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            let slice = try handle.read(upToCount: maxFileBytes) ?? Data()
            var text = decodeMarkdown(slice)
            text += "\n\n---\n\n> 文档超过 2 MB，Quick Look 仅展示前 2 MB 内容。双击使用 JuiceMD 打开完整文档。"
            return Data(text.utf8)
        }
        return try Data(contentsOf: url)
    }

    private static func decodeMarkdown(_ data: Data) -> String {
        var text: String
        if data.starts(with: [0xFF, 0xFE]) {
            text = String(data: data.dropFirst(2), encoding: .utf16LittleEndian) ?? ""
        } else if data.starts(with: [0xFE, 0xFF]) {
            text = String(data: data.dropFirst(2), encoding: .utf16BigEndian) ?? ""
        } else {
            text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) ?? ""
        }
        if text.hasPrefix("\u{FEFF}") {
            text.removeFirst()
        }
        return text
    }

    private static func renderMarkdownHTML(_ markdown: String, baseDir: URL) -> String {
        guard let ctx = JSContext(),
              let resURL = Bundle.main.resourceURL?.appendingPathComponent("js") else {
            return "<pre>\(escapeHTML(markdown))</pre>"
        }

        ctx.evaluateScript("var window = this;")
        for name in jsFiles {
            let scriptURL = resURL.appendingPathComponent(name)
            if let source = try? String(contentsOf: scriptURL, encoding: .utf8) {
                ctx.evaluateScript(source, withSourceURL: scriptURL)
            }
        }

        ctx.setObject(markdown, forKeyedSubscript: "__juiceRawMD" as NSString)
        let evalResult = ctx.evaluateScript("""
            (function() {
                if (!window.CarbonMarkdown || !window.CarbonMarkdown.renderDocument) return '';
                var res = window.CarbonMarkdown.renderDocument(__juiceRawMD, {
                    resolveAssetUrl: function(u) { return u; },
                    softBreakAsBr: true,
                    enableEmoji: true
                });
                return (res && res.html) ? res.html : '';
            })();
        """)
        let html = evalResult?.toString() ?? ""
        if html.isEmpty {
            return "<pre>\(escapeHTML(markdown))</pre>"
        }
        return inlineSafeLocalImages(in: html, baseDir: baseDir)
    }

    private static func inlineSafeLocalImages(in html: String, baseDir: URL) -> String {
        guard let regex = try? NSRegularExpression(pattern: #"<img([^>]*?)src="([^"]+)"([^>]*)>"#, options: [.caseInsensitive]) else {
            return html
        }
        let nsHTML = html as NSString
        let matches = regex.matches(in: html, range: NSRange(location: 0, length: nsHTML.length))
        guard !matches.isEmpty else { return html }

        let result = NSMutableString(string: html)
        let allowedExts: Set<String> = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"]
        let maxTotalBytes = 4 * 1024 * 1024
        var totalEmbedded = 0

        for match in matches.reversed() {
            let src = nsHTML.substring(with: match.range(at: 2))
            if src.hasPrefix("http://") || src.hasPrefix("https://") || src.hasPrefix("data:") {
                continue
            }
            let decoded = src.removingPercentEncoding ?? src
            let clean = decoded.split(separator: "?", maxSplits: 1).first.map(String.init) ?? decoded
            let candidate = baseDir.appendingPathComponent(clean).standardizedFileURL
            // Only embed local images located inside or beneath the document's parent folder
            let basePrefix = baseDir.standardizedFileURL.path.hasSuffix("/")
                ? baseDir.standardizedFileURL.path
                : baseDir.standardizedFileURL.path + "/"
            guard candidate.path.hasPrefix(basePrefix),
                  allowedExts.contains(candidate.pathExtension.lowercased()),
                  let data = try? Data(contentsOf: candidate),
                  totalEmbedded + data.count <= maxTotalBytes else {
                continue
            }
            totalEmbedded += data.count
            let mime = UTType(filenameExtension: candidate.pathExtension)?.preferredMIMEType ?? "image/png"
            let dataURI = "data:\(mime);base64,\(data.base64EncodedString())"
            let replacement = "<img\(nsHTML.substring(with: match.range(at: 1)))src=\"\(dataURI)\"\(nsHTML.substring(with: match.range(at: 3)))>"
            result.replaceCharacters(in: match.range, with: replacement)
        }
        return result as String
    }

    private static func escapeHTML(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
    }

    private static func wrapInDocumentHTML(title: String, bodyHTML: String) -> String {
        let safeTitle = escapeHTML(title)
        return """
        <!DOCTYPE html>
        <html lang="zh-CN">
        <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>\(safeTitle)</title>
        <style>
        :root {
            color-scheme: light dark;
            --bg-color: #ffffff;
            --text-color: #2c313a;
            --heading-color: #1a1f24;
            --muted-color: #6b7280;
            --accent-color: #4183c4;
            --accent-soft: rgba(65, 131, 196, 0.12);
            --border-color: #e6e8ec;
            --heading-border: #eaecef;
            --code-bg: #f6f8fa;
            --code-inline-bg: #f3f4f6;
            --code-border: #e5e8ec;
            --blockquote-border: #dfe2e5;
            --blockquote-text: #57606a;
            --table-border: #dfe2e5;
            --table-header-bg: #f6f8fa;
            --table-stripe: #fafbfc;
            --mark-bg: #fff3a3;
            --mark-text: #222;
            --sidebar-active: rgba(65, 131, 196, 0.12);
            --hl-kw: #cf222e; --hl-str: #0a3069; --hl-num: #0550ae;
            --hl-com: #6e7781; --hl-fn: #8250df; --hl-type: #953800;
            --hl-attr: #0550ae; --hl-tag: #116329; --hl-meta: #6639ba;
        }
        @media (prefers-color-scheme: dark) {
            :root {
                --bg-color: #14161a;
                --text-color: #dce1e8;
                --heading-color: #f4f7fb;
                --muted-color: #8b949e;
                --accent-color: #58a6ff;
                --accent-soft: rgba(88, 166, 255, 0.16);
                --border-color: #2a2f3a;
                --heading-border: #282e38;
                --code-bg: #1c2028;
                --code-inline-bg: #222732;
                --code-border: #2d333f;
                --blockquote-border: #3d6cb9;
                --blockquote-text: #9aa4b2;
                --table-border: #2f3542;
                --table-header-bg: #1a1e26;
                --table-stripe: #181b22;
                --mark-bg: rgba(246, 208, 92, 0.25);
                --mark-text: #fff9db;
                --sidebar-active: rgba(88, 166, 255, 0.18);
                --hl-kw: #ff7b72; --hl-str: #a5d6ff; --hl-num: #79c0ff;
                --hl-com: #8b949e; --hl-fn: #d2a8ff; --hl-type: #ffa657;
                --hl-attr: #79c0ff; --hl-tag: #7ee787; --hl-meta: #d2a8ff;
            }
        }
        * { box-sizing: border-box; }
        body {
            margin: 0;
            background: var(--bg-color);
            color: var(--text-color);
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
            font-size: 15px;
            line-height: 1.72;
            -webkit-font-smoothing: antialiased;
        }
        article { max-width: 820px; margin: 0 auto; padding: 34px 40px 56px; }
        h1, h2, h3, h4, h5, h6 { color: var(--heading-color); margin: 1.3em 0 0.55em; line-height: 1.35; }
        h1 { font-size: 1.9em; border-bottom: 1px solid var(--heading-border); padding-bottom: 0.26em; margin-top: 0.2em; }
        h2 { font-size: 1.45em; border-bottom: 1px solid var(--heading-border); padding-bottom: 0.2em; }
        h3 { font-size: 1.2em; }
        p { margin: 0.7em 0; }
        a { color: var(--accent-color); text-decoration: none; }
        mark { background: var(--mark-bg); color: var(--mark-text); padding: 0 3px; border-radius: 3px; }
        code {
            font-family: "SF Mono", Menlo, Monaco, monospace;
            font-size: 0.88em;
            background: var(--code-inline-bg);
            padding: 0.14em 0.36em;
            border-radius: 4px;
        }
        pre {
            background: var(--code-bg);
            border: 1px solid var(--code-border);
            border-radius: 7px;
            padding: 13px 15px;
            overflow-x: auto;
            font-size: 0.88em;
            line-height: 1.55;
        }
        pre code { background: transparent; padding: 0; }
        .md-fences-header, .md-code-gutter, .md-diagram-actions, .md-copy-btn { display: none; }
        blockquote {
            margin: 1em 0;
            padding: 0.25em 1.05em;
            border-left: 3.5px solid var(--blockquote-border);
            color: var(--blockquote-text);
        }
        blockquote.md-callout {
            padding: 0.65em 1.05em;
            border-radius: 0 6px 6px 0;
            background: var(--accent-soft);
            border-left-color: var(--accent-color);
            color: var(--text-color);
        }
        .md-callout-title { font-weight: 600; margin-bottom: 0.25em; }
        table { width: 100%; border-collapse: collapse; margin: 1.1em 0; font-size: 0.94em; }
        th, td { border: 1px solid var(--table-border); padding: 7px 11px; text-align: left; }
        th { background: var(--table-header-bg); font-weight: 600; }
        tbody tr:nth-child(even) { background: var(--table-stripe); }
        img { max-width: 100%; height: auto; border-radius: 6px; }
        hr { border: none; border-top: 1px solid var(--border-color); margin: 1.6em 0; }
        ul, ol { padding-left: 1.5em; }
        li.md-task-item { list-style: none; margin-left: -1.2em; }
        .md-yaml-card {
            font-family: "SF Mono", Menlo, monospace;
            font-size: 12px;
            background: var(--code-bg);
            border: 1px solid var(--code-border);
            border-radius: 6px;
            padding: 10px 13px;
            margin-bottom: 1.2em;
            color: var(--muted-color);
        }
        .md-diagram-block {
            margin: 1em 0;
            padding: 12px 14px 16px;
            border: 1px solid var(--code-border);
            border-radius: 7px;
            background: var(--code-bg);
            text-align: center;
            overflow-x: auto;
        }
        .md-diagram-badge { font-family: "SF Mono", Menlo, monospace; font-size: 10px; color: var(--muted-color); text-align: left; margin-bottom: 6px; }
        .carbon-mermaid-svg { max-width: 100%; height: auto; }
        .cm-subgraph { fill: var(--bg-color); fill-opacity: 0.55; stroke: var(--border-color); stroke-width: 1.4; stroke-dasharray: 5,4; }
        .cm-subgraph-title { fill: var(--muted-color); font-size: 11.5px; font-weight: 600; }
        .cm-node { fill: var(--bg-color); stroke: var(--accent-color); stroke-width: 1.6; }
        .cm-node-inner-line { stroke: var(--accent-color); stroke-width: 1.1; opacity: 0.7; }
        .cm-node-diamond { fill: var(--accent-soft); }
        .cm-node-text { fill: var(--text-color); font-size: 13px; font-weight: 500; }
        .cm-edge { stroke: var(--muted-color); }
        .cm-arrow-head { fill: var(--muted-color); }
        .cm-lifeline { stroke: var(--border-color); stroke-width: 1.4; }
        .cm-edge-label-bg { fill: var(--bg-color); }
        .cm-edge-label { fill: var(--muted-color); font-size: 11.5px; }
        .cm-note { fill: var(--accent-soft); stroke: var(--accent-color); stroke-width: 1.1; }
        .cm-note-text { fill: var(--text-color); font-size: 11.5px; }
        .cm-seq-frame { fill: none; stroke: var(--border-color); stroke-width: 1.3; }
        .cm-seq-frame-tag { fill: var(--sidebar-active); stroke: var(--border-color); stroke-width: 1; }
        .cm-seq-frame-label { fill: var(--text-color); font-size: 10.5px; font-weight: 600; }
        .cm-seq-frame-div { stroke: var(--border-color); stroke-width: 1.1; }
        .cm-diagram-title { fill: var(--heading-color); font-size: 14px; font-weight: 600; }
        .cm-pie-slice { stroke: var(--bg-color); stroke-width: 1.5; }
        .cm-pie-pct { fill: #fff; font-size: 11.5px; font-weight: 600; }
        .cm-legend-text { fill: var(--text-color); font-size: 12px; }
        .cm-state-start { fill: var(--accent-color); }
        .cm-state-end-outer { fill: var(--bg-color); stroke: var(--accent-color); stroke-width: 1.8; }
        .cm-class-title { fill: var(--heading-color); font-size: 13px; font-weight: 700; }
        .cm-class-member { fill: var(--text-color); font-family: "SF Mono", Menlo, monospace; font-size: 11.5px; }
        .cm-gantt-grid { stroke: var(--border-color); stroke-width: 1; stroke-dasharray: 3,3; }
        .cm-gantt-label { fill: var(--text-color); font-size: 12px; }
        .cm-gantt-bar { fill: var(--accent-color); }
        .cm-gantt-done { fill: #10b981; }
        .cm-gantt-active { fill: #3b82f6; }
        .cm-gantt-crit { fill: #ef4444; }
        .cm-gantt-milestone { fill: #f59e0b; }
        .hl-keyword { color: var(--hl-kw); font-weight: 500; }
        .hl-string { color: var(--hl-str); }
        .hl-number { color: var(--hl-num); }
        .hl-comment { color: var(--hl-com); font-style: italic; }
        .hl-func { color: var(--hl-fn); }
        .hl-type { color: var(--hl-type); }
        .hl-attr { color: var(--hl-attr); }
        .hl-tag { color: var(--hl-tag); }
        .hl-meta { color: var(--hl-meta); }
        </style>
        </head>
        <body><article>\(bodyHTML)</article></body>
        </html>
        """
    }
}
