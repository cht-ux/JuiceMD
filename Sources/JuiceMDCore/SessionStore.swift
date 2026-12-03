import Foundation

public struct SessionTabEntry: Codable, Equatable {
    public var path: String?
    public var title: String
    public var scrollTop: Double
    public var dirty: Bool
    public var draftContent: String?

    public init(
        path: String?,
        title: String,
        scrollTop: Double = 0,
        dirty: Bool = false,
        draftContent: String? = nil
    ) {
        self.path = path
        self.title = title
        self.scrollTop = scrollTop
        self.dirty = dirty
        self.draftContent = draftContent
    }
}

public struct SessionSnapshot: Codable, Equatable {
    public var version: Int = 1
    public var activeIndex: Int
    public var tabs: [SessionTabEntry]

    public init(version: Int = 1, activeIndex: Int = 0, tabs: [SessionTabEntry] = []) {
        self.version = version
        self.activeIndex = activeIndex
        self.tabs = tabs
    }
}

public final class SessionStore {
    private let fileURL: URL

    public init(fileURL: URL? = nil) {
        if let custom = fileURL {
            self.fileURL = custom
        } else {
            let fm = FileManager.default
            let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? URL(fileURLWithPath: NSTemporaryDirectory())
            let dir = appSupport.appendingPathComponent("JuiceMD", isDirectory: true)
            self.fileURL = dir.appendingPathComponent("session.json")
        }
    }

    public func save(_ snapshot: SessionSnapshot) {
        let dir = fileURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted]
        if let data = try? encoder.encode(snapshot) {
            try? data.write(to: fileURL, options: .atomic)
        }
    }

    public func load() -> SessionSnapshot? {
        guard let data = try? Data(contentsOf: fileURL),
              let snapshot = try? JSONDecoder().decode(SessionSnapshot.self, from: data) else {
            return nil
        }
        return snapshot
    }

    public func clear() {
        try? FileManager.default.removeItem(at: fileURL)
    }

    public static func buildSnapshot(
        from tabManager: TabManager,
        discardedUntitledIDs: Set<String> = []
    ) -> SessionSnapshot {
        var entries: [SessionTabEntry] = []
        var activeIdx = 0

        for tab in tabManager.tabs {
            if tab.doc.fileURL == nil {
                if tab.isWelcomePlaceholder && !tab.doc.isDirty { continue }
                if discardedUntitledIDs.contains(tab.id) { continue }
                if !tab.doc.isDirty && tab.doc.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    continue
                }
            }

            if tab.id == tabManager.activeTabID {
                activeIdx = entries.count
            }

            entries.append(SessionTabEntry(
                path: tab.doc.fileURL?.path,
                title: tab.doc.title,
                scrollTop: max(0, tab.scrollTop),
                dirty: tab.doc.isDirty,
                draftContent: tab.doc.isDirty ? tab.doc.content : nil
            ))
        }

        if entries.isEmpty {
            activeIdx = 0
        } else {
            activeIdx = max(0, min(activeIdx, entries.count - 1))
        }

        return SessionSnapshot(version: 1, activeIndex: activeIdx, tabs: entries)
    }
}
