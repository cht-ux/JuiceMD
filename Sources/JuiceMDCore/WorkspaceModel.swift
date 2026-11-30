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

    public static func createMarkdownFile(in dirURL: URL, name: String) throws -> URL {
        var clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if clean.isEmpty { clean = "新建文档.md" }
        if !clean.lowercased().hasSuffix(".md") && !clean.lowercased().hasSuffix(".markdown") {
            clean += ".md"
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
}
