import AppKit
import Foundation

public struct FileTreeNode: Codable, Equatable {
    public let name: String
    public let path: String
    public let relativePath: String
    public let isDirectory: Bool
    public let children: [FileTreeNode]?

    public init(name: String, path: String, relativePath: String, isDirectory: Bool, children: [FileTreeNode]?) {
        self.name = name
        self.path = path
        self.relativePath = relativePath
        self.isDirectory = isDirectory
        self.children = children
    }
}

public struct WorkspaceSearchLineMatch: Codable, Equatable {
    public let line: Int
    public let preview: String
    public let matchStart: Int
    public let matchLength: Int

    public init(line: Int, preview: String, matchStart: Int, matchLength: Int) {
        self.line = line
        self.preview = preview
        self.matchStart = matchStart
        self.matchLength = matchLength
    }
}

public struct WorkspaceSearchFileResult: Codable, Equatable {
    public let name: String
    public let path: String
    public let relativePath: String
    public let matches: [WorkspaceSearchLineMatch]

    public init(name: String, path: String, relativePath: String, matches: [WorkspaceSearchLineMatch]) {
        self.name = name
        self.path = path
        self.relativePath = relativePath
        self.matches = matches
    }
}

public struct WorkspaceSearchResponse: Codable, Equatable {
    public let query: String
    public let totalMatches: Int
    public let totalFiles: Int
    public let truncated: Bool
    public let error: String?
    public let results: [WorkspaceSearchFileResult]

    public init(
        query: String,
        totalMatches: Int,
        totalFiles: Int,
        truncated: Bool,
        error: String?,
        results: [WorkspaceSearchFileResult]
    ) {
        self.query = query
        self.totalMatches = totalMatches
        self.totalFiles = totalFiles
        self.truncated = truncated
        self.error = error
        self.results = results
    }
}

public final class WorkspaceModel {
    public static let markdownExtensions: Set<String> = [
        "md", "markdown", "mdown", "mkd", "mkdn", "mdwn", "mdx", "txt"
    ]

    public static let ignoredDirectoryNames: Set<String> = [
        ".git", ".svn", ".hg", ".build", ".swiftpm", "node_modules",
        "DerivedData", "Pods", ".DS_Store", "__pycache__", ".venv", "venv"
    ]

    public private(set) var rootURL: URL?

    public init(rootURL: URL? = nil) {
        self.rootURL = rootURL
    }

    public func setRoot(_ url: URL?) {
        self.rootURL = url
    }

    public func scanTree() -> [FileTreeNode] {
        guard let root = rootURL else { return [] }
        var totalCount = 0
        return scanDirectory(url: root, rootPath: root.path, depth: 0, totalCount: &totalCount)
    }

    private func scanDirectory(url: URL, rootPath: String, depth: Int, totalCount: inout Int) -> [FileTreeNode] {
        if depth > 10 || totalCount > 2500 { return [] }
        let fm = FileManager.default
        guard let contents = try? fm.contentsOfDirectory(
            at: url,
            includingPropertiesForKeys: [.isDirectoryKey, .isHiddenKey],
            options: [.skipsHiddenFiles]
        ) else {
            return []
        }

        var dirs: [FileTreeNode] = []
        var files: [FileTreeNode] = []

        for item in contents {
            if totalCount > 2500 { break }
            let name = item.lastPathComponent
            if name.hasPrefix(".") || Self.ignoredDirectoryNames.contains(name) { continue }

            let vals = try? item.resourceValues(forKeys: [.isDirectoryKey])
            let isDir = vals?.isDirectory ?? false
            let relPath = item.path.hasPrefix(rootPath + "/")
                ? String(item.path.dropFirst(rootPath.count + 1))
                : name

            if isDir {
                totalCount += 1
                let children = scanDirectory(url: item, rootPath: rootPath, depth: depth + 1, totalCount: &totalCount)
                // Keep directory if it has matching files or is at top level
                if !children.isEmpty || depth == 0 {
                    dirs.append(FileTreeNode(
                        name: name,
                        path: item.path,
                        relativePath: relPath,
                        isDirectory: true,
                        children: children
                    ))
                }
            } else {
                let ext = item.pathExtension.lowercased()
                if Self.markdownExtensions.contains(ext) {
                    totalCount += 1
                    files.append(FileTreeNode(
                        name: name,
                        path: item.path,
                        relativePath: relPath,
                        isDirectory: false,
                        children: nil
                    ))
                }
            }
        }

        dirs.sort { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        files.sort { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        return dirs + files
    }

    public static func createMarkdownFile(in dirURL: URL, name: String, defaultExtension: String = ".md") throws -> URL {
        let ext = defaultExtension.lowercased() == ".markdown" ? ".markdown" : ".md"
        var clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if clean.isEmpty { clean = "新建文档\(ext)" }
        if !clean.lowercased().hasSuffix(".md") && !clean.lowercased().hasSuffix(".markdown") {
            clean += ext
        }
        let target = dirURL.appendingPathComponent(clean)
        if !FileManager.default.fileExists(atPath: target.path) {
            let stem = target.deletingPathExtension().lastPathComponent
            let initial = "# \(stem)\n\n"
            try initial.write(to: target, atomically: true, encoding: .utf8)
        }
        return target
    }

    public static func createFolder(in dirURL: URL, name: String) throws -> URL {
        let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let target = dirURL.appendingPathComponent(clean.isEmpty ? "新建文件夹" : clean)
        try FileManager.default.createDirectory(at: target, withIntermediateDirectories: true)
        return target
    }

    public static func renameItem(at url: URL, newName: String) throws -> URL {
        let clean = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return url }
        let dest = url.deletingLastPathComponent().appendingPathComponent(clean)
        try FileManager.default.moveItem(at: url, to: dest)
        return dest
    }

    public static func trashItem(at url: URL) throws {
        var resulting: NSURL?
        try FileManager.default.trashItem(at: url, resultingItemURL: &resulting)
    }

    public static func revealInFinder(at url: URL) {
        NSWorkspace.shared.activateFileViewerSelecting([url])
    }

    private func flattenFiles(_ nodes: [FileTreeNode]) -> [(name: String, path: String, relativePath: String)] {
        var result: [(String, String, String)] = []
        for node in nodes {
            if node.isDirectory {
                if let children = node.children {
                    result.append(contentsOf: flattenFiles(children))
                }
            } else {
                result.append((node.name, node.path, node.relativePath))
            }
        }
        return result
    }

    public func searchContent(
        query: String,
        caseSensitive: Bool = false,
        isRegex: Bool = false,
        openDirtyOverrides: [String: String] = [:],
        extraOpenFiles: [(name: String, path: String)] = [],
        maxMatches: Int = 500
    ) -> WorkspaceSearchResponse {
        guard !query.isEmpty else {
            return WorkspaceSearchResponse(query: query, totalMatches: 0, totalFiles: 0, truncated: false, error: nil, results: [])
        }

        let pattern = isRegex ? query : NSRegularExpression.escapedPattern(for: query)
        let options: NSRegularExpression.Options = caseSensitive ? [] : [.caseInsensitive]
        let regex: NSRegularExpression
        do {
            regex = try NSRegularExpression(pattern: pattern, options: options)
        } catch {
            return WorkspaceSearchResponse(
                query: query,
                totalMatches: 0,
                totalFiles: 0,
                truncated: false,
                error: "正则表达式语法无效",
                results: []
            )
        }

        var candidates = rootURL != nil ? flattenFiles(scanTree()) : []
        var seenPaths = Set(candidates.map { URL(fileURLWithPath: $0.path).standardizedFileURL.path })
        for extra in extraOpenFiles {
            let stdPath = URL(fileURLWithPath: extra.path).standardizedFileURL.path
            if !seenPaths.contains(stdPath) {
                seenPaths.insert(stdPath)
                candidates.append((extra.name, extra.path, extra.name))
            }
        }

        var fileResults: [WorkspaceSearchFileResult] = []
        var totalMatches = 0
        var truncated = false
        let maxFileSize = 5 * 1024 * 1024
        let perFileLimit = 50

        for file in candidates {
            if totalMatches >= maxMatches {
                truncated = true
                break
            }

            let fileURL = URL(fileURLWithPath: file.path)
            let stdPath = fileURL.standardizedFileURL.path
            let contentText: String
            if let override = openDirtyOverrides[stdPath] {
                contentText = override
            } else {
                let attrs = try? FileManager.default.attributesOfItem(atPath: file.path)
                if let fileSize = attrs?[.size] as? Int, fileSize > maxFileSize {
                    continue
                }
                guard let loaded = try? DocumentModel.readText(from: fileURL) else { continue }
                contentText = loaded
            }

            let normalized = contentText
                .replacingOccurrences(of: "\r\n", with: "\n")
                .replacingOccurrences(of: "\r", with: "\n")
            let lines = normalized.components(separatedBy: "\n")
            var fileMatches: [WorkspaceSearchLineMatch] = []

            for (idx, lineText) in lines.enumerated() {
                if totalMatches >= maxMatches || fileMatches.count >= perFileLimit {
                    if totalMatches >= maxMatches { truncated = true }
                    break
                }
                let nsLine = lineText as NSString
                let fullRange = NSRange(location: 0, length: nsLine.length)
                let allMatches = regex.matches(in: lineText, options: [], range: fullRange)
                guard !allMatches.isEmpty else { continue }

                var handledZeroLength = false
                for match in allMatches {
                    if totalMatches >= maxMatches || fileMatches.count >= perFileLimit {
                        if totalMatches >= maxMatches { truncated = true }
                        break
                    }
                    let range = match.range
                    if range.length == 0 {
                        if handledZeroLength { continue }
                        handledZeroLength = true
                    }

                    let lineLen = nsLine.length
                    let clipStart = lineLen > 140 ? max(0, range.location - 40) : 0
                    let clipEnd = lineLen > 140 ? min(lineLen, max(clipStart + 130, range.location + range.length + 60)) : lineLen
                    let slice = nsLine.substring(with: NSRange(location: clipStart, length: clipEnd - clipStart))
                    let prefix = clipStart > 0 ? "…" : ""
                    let suffix = clipEnd < lineLen ? "…" : ""
                    let preview = prefix + slice + suffix

                    let localStartNS = range.location - clipStart
                    let prefixBeforeMatch = (slice as NSString).substring(to: max(0, localStartNS))
                    let matchedSub = (slice as NSString).substring(with: NSRange(location: max(0, localStartNS), length: min(range.length, (slice as NSString).length - max(0, localStartNS))))
                    let matchStart = prefix.count + prefixBeforeMatch.count
                    let matchLength = matchedSub.count

                    fileMatches.append(WorkspaceSearchLineMatch(
                        line: idx + 1,
                        preview: preview,
                        matchStart: matchStart,
                        matchLength: matchLength
                    ))
                    totalMatches += 1
                }
            }

            if !fileMatches.isEmpty {
                fileResults.append(WorkspaceSearchFileResult(
                    name: file.name,
                    path: file.path,
                    relativePath: file.relativePath,
                    matches: fileMatches
                ))
            }
        }

        return WorkspaceSearchResponse(
            query: query,
            totalMatches: totalMatches,
            totalFiles: fileResults.count,
            truncated: truncated,
            error: nil,
            results: fileResults
        )
    }
}
