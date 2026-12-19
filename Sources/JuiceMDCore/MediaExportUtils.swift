import Foundation

public enum MediaExportUtils {
    private static let mimeMap: [String: String] = [
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "gif": "image/gif",
        "webp": "image/webp",
        "svg": "image/svg+xml",
        "bmp": "image/bmp",
        "ico": "image/x-icon",
        "avif": "image/avif"
    ]

    public static func compareVersions(_ lhs: String, _ rhs: String) -> Int {
        func parse(_ raw: String) -> [Int] {
            let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: "^[vV]", with: "", options: .regularExpression)
                .split(separator: "-", maxSplits: 1)
                .first.map(String.init) ?? "0"
            return clean.split(separator: ".").map { Int($0) ?? 0 }
        }
        let a = parse(lhs)
        let b = parse(rhs)
        let maxLen = max(a.count, b.count)
        for idx in 0..<maxLen {
            let va = idx < a.count ? a[idx] : 0
            let vb = idx < b.count ? b[idx] : 0
            if va > vb { return 1 }
            if va < vb { return -1 }
        }
        return 0
    }

    public static func isNewerVersion(latest: String, current: String) -> Bool {
        compareVersions(latest, current) > 0
    }

    public static func sanitizeRelativeSubfolder(_ customFolder: String) -> String {
        let clean = customFolder
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "\\", with: "/")
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if clean.isEmpty || clean.contains("..") {
            return "assets"
        }
        return clean
    }

    public static func targetAssetDirectory(
        forDocumentBaseDir baseDir: String,
        documentTitle: String,
        action: String,
        customFolder: String = "assets"
    ) -> (dirURL: URL, relPrefix: String)? {
        guard !baseDir.isEmpty else { return nil }
        let baseURL = URL(fileURLWithPath: baseDir, isDirectory: true)
        let relPrefix: String
        switch action {
        case "copy_filename_assets":
            let stem = (documentTitle as NSString).deletingPathExtension
            let cleanStem = stem.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "document" : stem
            relPrefix = "\(cleanStem).assets"
        case "copy_custom":
            relPrefix = sanitizeRelativeSubfolder(customFolder)
        default:
            relPrefix = "assets"
        }
        return (baseURL.appendingPathComponent(relPrefix, isDirectory: true), relPrefix)
    }

    public static func formatAssetPath(_ rawRelativePath: String, encodePath: Bool) -> String {
        guard encodePath else { return rawRelativePath }
        return rawRelativePath
            .split(separator: "/", omittingEmptySubsequences: false)
            .map { seg in
                String(seg).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? String(seg)
            }
            .joined(separator: "/")
    }

    private static func uniqueDestinationURL(in dirURL: URL, fileName: String) -> (url: URL, name: String) {
        let fm = FileManager.default
        let ns = fileName as NSString
        let stem = ns.deletingPathExtension
        let ext = ns.pathExtension
        var candidateName = fileName
        var candidateURL = dirURL.appendingPathComponent(candidateName)
        var counter = 1
        while fm.fileExists(atPath: candidateURL.path) {
            candidateName = ext.isEmpty ? "\(stem)-\(counter)" : "\(stem)-\(counter).\(ext)"
            candidateURL = dirURL.appendingPathComponent(candidateName)
            counter += 1
        }
        return (candidateURL, candidateName)
    }

    public static func saveImageData(
        _ data: Data,
        ext: String,
        docBaseDir: String,
        docTitle: String,
        action: String,
        customFolder: String = "assets",
        encodePath: Bool = false
    ) throws -> String {
        guard let target = targetAssetDirectory(
            forDocumentBaseDir: docBaseDir,
            documentTitle: docTitle,
            action: action,
            customFolder: customFolder
        ) else {
            throw NSError(domain: "JuiceMD", code: 10, userInfo: [NSLocalizedDescriptionKey: "未指定有效的文档保存目录"])
        }

        try FileManager.default.createDirectory(at: target.dirURL, withIntermediateDirectories: true)
        let cleanExt = ext.lowercased().replacingOccurrences(of: "jpeg", with: "jpg")
        let safeExt = cleanExt.isEmpty ? "png" : cleanExt
        let df = DateFormatter()
        df.dateFormat = "yyyyMMdd-HHmmss"
        let stamp = df.string(from: Date())
        let suffix = String(UUID().uuidString.prefix(4)).lowercased()
        let baseName = "image-\(stamp)-\(suffix).\(safeExt)"
        let unique = uniqueDestinationURL(in: target.dirURL, fileName: baseName)
        try data.write(to: unique.url, options: .atomic)
        let rawRel = "\(target.relPrefix)/\(unique.name)"
        return formatAssetPath(rawRel, encodePath: encodePath)
    }

    public static func copyOrReferenceImage(
        sourceURL: URL,
        docBaseDir: String,
        docTitle: String,
        action: String,
        customFolder: String = "assets",
        encodePath: Bool = false
    ) throws -> String {
        guard !docBaseDir.isEmpty else {
            return formatAssetPath(sourceURL.path, encodePath: encodePath)
        }

        let stdBase = URL(fileURLWithPath: docBaseDir, isDirectory: true).standardizedFileURL.path
        let basePrefix = stdBase.hasSuffix("/") ? stdBase : stdBase + "/"
        let stdSource = sourceURL.standardizedFileURL.path

        if action == "relative" || !action.hasPrefix("copy_") {
            if stdSource.hasPrefix(basePrefix) {
                let rel = String(stdSource.dropFirst(basePrefix.count))
                return formatAssetPath(rel, encodePath: encodePath)
            }
            return formatAssetPath(sourceURL.path, encodePath: encodePath)
        }

        guard let target = targetAssetDirectory(
            forDocumentBaseDir: docBaseDir,
            documentTitle: docTitle,
            action: action,
            customFolder: customFolder
        ) else {
            return formatAssetPath(sourceURL.path, encodePath: encodePath)
        }

        let targetStd = target.dirURL.standardizedFileURL.path
        let targetPrefix = targetStd.hasSuffix("/") ? targetStd : targetStd + "/"
        if stdSource.hasPrefix(targetPrefix) {
            let rel = "\(target.relPrefix)/\(String(stdSource.dropFirst(targetPrefix.count)))"
            return formatAssetPath(rel, encodePath: encodePath)
        }

        try FileManager.default.createDirectory(at: target.dirURL, withIntermediateDirectories: true)
        let unique = uniqueDestinationURL(in: target.dirURL, fileName: sourceURL.lastPathComponent)
        try FileManager.default.copyItem(at: sourceURL, to: unique.url)
        let rawRel = "\(target.relPrefix)/\(unique.name)"
        return formatAssetPath(rawRel, encodePath: encodePath)
    }

    public static func embedLocalImagesInHTML(_ html: String, baseDir: String) -> String {
        let pattern = "(<img\\b[^>]*\\bsrc=)([\"'])([^\"']+)\\2"
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else {
            return html
        }

        let nsHTML = html as NSString
        let matches = regex.matches(in: html, options: [], range: NSRange(location: 0, length: nsHTML.length))
        guard !matches.isEmpty else { return html }

        let result = NSMutableString(string: html)
        let maxEmbedBytes = 10 * 1024 * 1024

        for match in matches.reversed() {
            let prefix = nsHTML.substring(with: match.range(at: 1))
            let quote = nsHTML.substring(with: match.range(at: 2))
            let src = nsHTML.substring(with: match.range(at: 3))
            let low = src.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if low.hasPrefix("http://") || low.hasPrefix("https://") || low.hasPrefix("data:") || low.hasPrefix("blob:") {
                continue
            }

            let resolvedURL: URL?
            if low.hasPrefix("juicemd-local://") {
                if let comps = URLComponents(string: src),
                   let rawSrc = comps.queryItems?.first(where: { $0.name == "src" })?.value {
                    let rawBase = comps.queryItems?.first(where: { $0.name == "base" })?.value ?? baseDir
                    resolvedURL = DocumentModel.resolveLocalAssetURL(src: rawSrc, baseDir: rawBase.isEmpty ? baseDir : rawBase)
                } else {
                    resolvedURL = nil
                }
            } else {
                resolvedURL = DocumentModel.resolveLocalAssetURL(src: src, baseDir: baseDir)
            }

            guard let fileURL = resolvedURL,
                  let data = try? Data(contentsOf: fileURL),
                  data.count <= maxEmbedBytes else {
                continue
            }

            let ext = fileURL.pathExtension.lowercased()
            let mime = mimeMap[ext] ?? "application/octet-stream"
            let dataURI = "data:\(mime);base64,\(data.base64EncodedString())"
            let replacement = "\(prefix)\(quote)\(dataURI)\(quote)"
            result.replaceCharacters(in: match.range, with: replacement)
        }

        return result as String
    }

    public static func defaultUnsavedStagingDirectory() -> URL {
        let fm = FileManager.default
        let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        return appSupport
            .appendingPathComponent("JuiceMD", isDirectory: true)
            .appendingPathComponent("unsaved-assets", isDirectory: true)
    }

    /// Saves a pasted image into the unsaved staging directory and returns its full path.
    public static func saveStagedImageData(
        _ data: Data,
        ext: String,
        stagedDir: URL? = nil
    ) throws -> URL {
        let dir = stagedDir ?? defaultUnsavedStagingDirectory()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let cleanExt = ext.lowercased().replacingOccurrences(of: "jpeg", with: "jpg")
        let safeExt = cleanExt.isEmpty ? "png" : cleanExt
        let df = DateFormatter()
        df.dateFormat = "yyyyMMdd-HHmmss"
        let stamp = df.string(from: Date())
        let suffix = String(UUID().uuidString.prefix(4)).lowercased()
        let baseName = "image-\(stamp)-\(suffix).\(safeExt)"
        let unique = uniqueDestinationURL(in: dir, fileName: baseName)
        try data.write(to: unique.url, options: .atomic)
        return unique.url.standardizedFileURL
    }

    /// Copies any staged images referenced by Markdown into the saved document's asset directory,
    /// rewrites their links to relative paths, and cleans up the moved staged files.
    public static func relocateStagedImagesInMarkdown(
        _ markdown: String,
        stagedDir: URL,
        destDocURL: URL,
        action: String,
        customFolder: String = "assets",
        encodePath: Bool = false
    ) -> String {
        let pattern = #"(!\[[^\]]*\]\()(<[^>]+>|(?:[^()\n]|\([^()\n]*\))+?)((?:\s+"[^"]*")?\))"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: []) else {
            return markdown
        }

        let ns = markdown as NSString
        let matches = regex.matches(in: markdown, options: [], range: NSRange(location: 0, length: ns.length))
        guard !matches.isEmpty else { return markdown }

        let stdStaged = stagedDir.standardizedFileURL.path
        let stagedPrefix = stdStaged.hasSuffix("/") ? stdStaged : stdStaged + "/"
        let destBaseDir = destDocURL.deletingLastPathComponent().path
        let destTitle = destDocURL.lastPathComponent
        let effectiveAction = action == "relative" ? "copy_assets" : action

        var relocatedMap: [String: String] = [:]
        var stagedToDelete: [URL] = []
        let mutable = NSMutableString(string: markdown)

        for match in matches.reversed() {
            let prefix = ns.substring(with: match.range(at: 1))
            let rawToken = ns.substring(with: match.range(at: 2))
            let suffix = ns.substring(with: match.range(at: 3))
            let innerURL: String
            if rawToken.hasPrefix("<") && rawToken.hasSuffix(">") {
                innerURL = String(rawToken.dropFirst().dropLast()).trimmingCharacters(in: .whitespacesAndNewlines)
            } else {
                innerURL = rawToken.trimmingCharacters(in: .whitespacesAndNewlines)
            }

            guard let resolvedURL = DocumentModel.resolveLocalAssetURL(src: innerURL, baseDir: "") else {
                continue
            }
            let stdPath = resolvedURL.standardizedFileURL.path
            guard stdPath.hasPrefix(stagedPrefix) else { continue }

            let relPath: String
            if let cached = relocatedMap[stdPath] {
                relPath = cached
            } else if let copied = try? copyOrReferenceImage(
                sourceURL: resolvedURL,
                docBaseDir: destBaseDir,
                docTitle: destTitle,
                action: effectiveAction,
                customFolder: customFolder,
                encodePath: encodePath
            ) {
                relocatedMap[stdPath] = copied
                stagedToDelete.append(resolvedURL)
                relPath = copied
            } else {
                continue
            }

            mutable.replaceCharacters(in: match.range, with: "\(prefix)\(relPath)\(suffix)")
        }

        for fileURL in stagedToDelete {
            try? FileManager.default.removeItem(at: fileURL)
        }

        return mutable as String
    }
}
