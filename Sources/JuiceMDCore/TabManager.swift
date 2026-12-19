import Foundation

public final class EditorTab {
    public let id: String
    public let doc: DocumentModel
    public var scrollTop: Double
    public var isWelcomePlaceholder: Bool

    public init(
        id: String = UUID().uuidString,
        doc: DocumentModel = DocumentModel(),
        scrollTop: Double = 0,
        isWelcomePlaceholder: Bool = false
    ) {
        self.id = id
        self.doc = doc
        self.scrollTop = scrollTop
        self.isWelcomePlaceholder = isWelcomePlaceholder
    }
}

public struct TabDescriptor: Codable, Equatable {
    public let id: String
    public let title: String
    public let path: String?
    public let disambiguator: String?
    public let dirty: Bool
    public let active: Bool
}

public final class TabManager {
    public private(set) var tabs: [EditorTab] = []
    public private(set) var activeTabID: String?

    public init() {}

    public var activeTab: EditorTab? {
        guard let id = activeTabID else { return tabs.first }
        return tabs.first(where: { $0.id == id }) ?? tabs.first
    }

    public var activeIndex: Int? {
        guard let id = activeTabID else { return tabs.isEmpty ? nil : 0 }
        return tabs.firstIndex(where: { $0.id == id })
    }

    public var hasDirtyTabs: Bool {
        tabs.contains(where: { $0.doc.isDirty })
    }

    public var dirtyTabs: [EditorTab] {
        tabs.filter { $0.doc.isDirty }
    }

    public func tab(withID id: String) -> EditorTab? {
        tabs.first(where: { $0.id == id })
    }

    public func tab(forFileURL url: URL) -> EditorTab? {
        let target = url.standardizedFileURL
        return tabs.first(where: { $0.doc.fileURL?.standardizedFileURL == target })
    }

    @discardableResult
    public func newUntitledTab(content: String = "", isWelcomePlaceholder: Bool = false) -> EditorTab {
        let doc = DocumentModel(fileURL: nil, content: content)
        let tab = EditorTab(doc: doc, isWelcomePlaceholder: isWelcomePlaceholder)
        tabs.append(tab)
        activeTabID = tab.id
        return tab
    }

    /// Opens a file into an existing tab (if already open), replaces a single untouched placeholder tab, or appends a new tab.
    public func openFileTab(url: URL, loadedDoc: DocumentModel) -> (tab: EditorTab, reusedExisting: Bool) {
        if let existing = tab(forFileURL: url) {
            activeTabID = existing.id
            return (existing, true)
        }

        if tabs.count == 1,
           let only = tabs.first,
           only.isWelcomePlaceholder,
           only.doc.fileURL == nil,
           !only.doc.isDirty {
            only.doc.stopWatching()
            let replacement = EditorTab(id: only.id, doc: loadedDoc, scrollTop: 0, isWelcomePlaceholder: false)
            tabs[0] = replacement
            activeTabID = replacement.id
            return (replacement, false)
        }

        let newTab = EditorTab(doc: loadedDoc, scrollTop: 0, isWelcomePlaceholder: false)
        tabs.append(newTab)
        activeTabID = newTab.id
        return (newTab, false)
    }

    @discardableResult
    public func selectTab(id: String) -> EditorTab? {
        guard let target = tabs.first(where: { $0.id == id }) else { return nil }
        activeTabID = target.id
        return target
    }

    @discardableResult
    public func selectRelative(offset: Int) -> EditorTab? {
        guard tabs.count > 1, let currentIdx = activeIndex else { return activeTab }
        let count = tabs.count
        let nextIdx = ((currentIdx + offset) % count + count) % count
        activeTabID = tabs[nextIdx].id
        return tabs[nextIdx]
    }

    @discardableResult
    public func closeTab(id: String) -> EditorTab? {
        guard let idx = tabs.firstIndex(where: { $0.id == id }) else { return activeTab }
        let removed = tabs.remove(at: idx)
        removed.doc.stopWatching()

        if tabs.isEmpty {
            activeTabID = nil
            return nil
        }

        if activeTabID == id {
            let nextIdx = min(idx, tabs.count - 1)
            activeTabID = tabs[nextIdx].id
        }
        return activeTab
    }

    public func reorderTab(fromID: String, toIndex: Int) {
        guard let fromIdx = tabs.firstIndex(where: { $0.id == fromID }) else { return }
        let clampedTo = max(0, min(toIndex, tabs.count - 1))
        guard fromIdx != clampedTo else { return }
        let item = tabs.remove(at: fromIdx)
        tabs.insert(item, at: clampedTo)
    }

    public func otherTabIDs(keeping id: String) -> [String] {
        tabs.filter { $0.id != id }.map(\.id)
    }

    public func rightTabIDs(of id: String) -> [String] {
        guard let idx = tabs.firstIndex(where: { $0.id == id }), idx + 1 < tabs.count else { return [] }
        return tabs[(idx + 1)...].map(\.id)
    }

    /// Remaps open tab file paths after a file or parent-folder rename without losing unsaved edits.
    @discardableResult
    public func remapPaths(from oldURL: URL, to newURL: URL) -> [EditorTab] {
        let oldStd = oldURL.standardizedFileURL.path
        let newStd = newURL.standardizedFileURL.path
        let oldPrefix = oldStd.hasSuffix("/") ? oldStd : oldStd + "/"
        var affected: [EditorTab] = []

        for tab in tabs {
            guard let cur = tab.doc.fileURL?.standardizedFileURL.path else { continue }
            if cur == oldStd {
                tab.doc.updateFileURL(URL(fileURLWithPath: newStd))
                affected.append(tab)
            } else if cur.hasPrefix(oldPrefix) {
                let rel = String(cur.dropFirst(oldPrefix.count))
                let mapped = URL(fileURLWithPath: newStd).appendingPathComponent(rel)
                tab.doc.updateFileURL(mapped)
                affected.append(tab)
            }
        }
        return affected
    }

    public func descriptors() -> [TabDescriptor] {
        var titleCounts: [String: Int] = [:]
        for t in tabs {
            titleCounts[t.doc.title, default: 0] += 1
        }
        return tabs.map { t in
            let needsDisambig = (titleCounts[t.doc.title] ?? 0) > 1
            let parentName = needsDisambig ? t.doc.fileURL?.deletingLastPathComponent().lastPathComponent : nil
            return TabDescriptor(
                id: t.id,
                title: t.doc.title,
                path: t.doc.fileURL?.path,
                disambiguator: parentName,
                dirty: t.doc.isDirty,
                active: t.id == activeTabID
            )
        }
    }
}
