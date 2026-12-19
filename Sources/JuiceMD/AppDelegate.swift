import AppKit
import JuiceMDCore
import Foundation

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var controllers: [MainWindowController] = []
    private var openedViaFinder = false
    private var appearanceObservation: NSKeyValueObservation?

    static var isSystemDarkMode: Bool {
        NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
    }

    private var activeController: MainWindowController? {
        if let keyWin = NSApp.keyWindow,
           let match = controllers.first(where: { $0.window === keyWin }) {
            return match
        }
        return controllers.last
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSWindow.allowsAutomaticWindowTabbing = true
        NSApp.mainMenu = MenuBuilder.buildMainMenu(target: self)

        appearanceObservation = NSApp.observe(\.effectiveAppearance, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in
                self?.handleSystemAppearanceChanged()
            }
        }
        MainWindowController.unifiedSessionSaver = { [weak self] in
            self?.saveUnifiedSession()
        }

        // Open CLI path arguments if passed
        let cliArgs = Array(CommandLine.arguments.dropFirst()).filter { !$0.hasPrefix("-") }
        if !cliArgs.isEmpty {
            for arg in cliArgs {
                let url = URL(fileURLWithPath: (arg as NSString).expandingTildeInPath)
                openExternalURL(url)
            }
        }

        if controllers.isEmpty && !openedViaFinder {
            createWindow()
        }

        NSApp.activate(ignoringOtherApps: true)
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        openedViaFinder = true
        for url in urls {
            openExternalURL(url)
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            createWindow()
        }
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return false
    }

    private func saveUnifiedSession() {
        guard Preferences.shared.restoreSession else {
            SessionStore().clear()
            return
        }
        guard !controllers.isEmpty else { return }
        let snapshots = controllers.map { $0.buildSessionSnapshot() }
        let activeIdx = controllers.firstIndex(where: { $0 === activeController }) ?? 0
        let merged = SessionStore.mergeSnapshots(snapshots, preferredSnapshotIndex: activeIdx)
        SessionStore().save(merged)
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard !controllers.isEmpty else { return .terminateNow }

        let allControllers = controllers
        let group = DispatchGroup()
        for wc in allControllers {
            group.enter()
            wc.snapshotActiveTabForTermination {
                group.leave()
            }
        }

        group.notify(queue: .main) { [weak self] in
            Task { @MainActor [weak self] in
                guard let self else {
                    sender.reply(toApplicationShouldTerminate: true)
                    return
                }
                let dirtyControllers = self.controllers.filter { !$0.tabManager.dirtyTabs.isEmpty }
                guard !dirtyControllers.isEmpty else {
                    self.saveUnifiedSession()
                    sender.reply(toApplicationShouldTerminate: true)
                    return
                }

                var queue = dirtyControllers
                @MainActor
                func nextWindow() {
                    guard !queue.isEmpty else {
                        self.saveUnifiedSession()
                        sender.reply(toApplicationShouldTerminate: true)
                        return
                    }
                    let wc = queue.removeFirst()
                    wc.window?.makeKeyAndOrderFront(nil)
                    wc.confirmCloseAllDirtyTabs { proceed in
                        if proceed {
                            nextWindow()
                        } else {
                            sender.reply(toApplicationShouldTerminate: false)
                        }
                    }
                }
                nextWindow()
            }
        }
        return .terminateLater
    }

    private func openExternalURL(_ url: URL) {
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir) else { return }
        if isDir.boolValue {
            createWindow(folderURL: url)
        } else if let existing = activeController {
            existing.openFile(at: url)
            existing.window?.makeKeyAndOrderFront(nil)
        } else {
            createWindow(fileURL: url)
        }
    }

    @discardableResult
    func createWindow(fileURL: URL? = nil, folderURL: URL? = nil, allowSessionRestore: Bool = true) -> MainWindowController {
        let wc = MainWindowController(
            initialFileURL: fileURL,
            initialFolderURL: folderURL,
            allowSessionRestore: allowSessionRestore
        )
        controllers.append(wc)
        NotificationCenter.default.addObserver(
            forName: NSWindow.willCloseNotification,
            object: wc.window,
            queue: .main
        ) { [weak self, weak wc] _ in
            Task { @MainActor in
                self?.controllers.removeAll { $0 === wc }
            }
        }
        wc.showWindow(nil)
        wc.window?.makeKeyAndOrderFront(nil)
        return wc
    }

    // MARK: - Menu Actions
    @objc func showAbout(_ sender: Any?) {
        let alert = NSAlert()
        alert.messageText = "JuiceMD"
        #if arch(arm64)
        let archLabel = "Apple Silicon 原生版"
        #else
        let archLabel = "Intel 原生版"
        #endif
        let version = (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "2.1.0"
        alert.informativeText = "版本 \(version) (\(archLabel))\n\n受 Typora 启发的极简 macOS Markdown 阅读与写作应用。\n支持实时无缝渲染、浏览器式多标签页、划词与双语对照翻译、AI 划词问答、多主题切换、大纲导航、数学公式、流程图及 PDF/HTML 导出。"
        alert.addButton(withTitle: "好")
        alert.runModal()
    }

    @objc func openSettings(_ sender: Any?) {
        (activeController ?? createWindow()).execEditorCommand("openSettings")
    }

    @objc func toggleBilingualMode(_ sender: Any?) {
        activeController?.execEditorCommand("toggleBilingualMode")
    }

    @objc func newWindow(_ sender: Any?) {
        createWindow(allowSessionRestore: controllers.isEmpty)
    }

    @objc func newTab(_ sender: Any?) {
        (activeController ?? createWindow()).newUntitledTab()
    }

    @objc func closeTab(_ sender: Any?) {
        activeController?.closeCurrentTabOrWindow()
    }

    @objc func nextTab(_ sender: Any?) {
        activeController?.selectNextTab()
    }

    @objc func previousTab(_ sender: Any?) {
        activeController?.selectPreviousTab()
    }

    @objc func openFile(_ sender: Any?) {
        (activeController ?? createWindow()).openFileDialog()
    }

    @objc func openFolder(_ sender: Any?) {
        (activeController ?? createWindow()).openFolderDialog()
    }

    @objc func quickOpen(_ sender: Any?) {
        activeController?.execEditorCommand("quickOpen")
    }

    @objc func saveDocument(_ sender: Any?) {
        activeController?.saveDocument(forceSaveAs: false)
    }

    @objc func saveDocumentAs(_ sender: Any?) {
        activeController?.saveDocument(forceSaveAs: true)
    }

    @objc func exportPDF(_ sender: Any?) {
        activeController?.exportPDF()
    }

    @objc func exportHTML(_ sender: Any?) {
        activeController?.exportHTML()
    }

    @objc func printDocument(_ sender: Any?) {
        activeController?.printDocument()
    }

    @objc func copyAsMarkdown(_ sender: Any?) {
        activeController?.execEditorCommand("copyAsMarkdown")
    }

    @objc func copyAsHTML(_ sender: Any?) {
        activeController?.execEditorCommand("copyAsHtml")
    }

    @objc func findInDoc(_ sender: Any?) {
        activeController?.execEditorCommand("find")
    }

    @objc func replaceInDoc(_ sender: Any?) {
        activeController?.execEditorCommand("replace")
    }

    @objc func searchInWorkspace(_ sender: Any?) {
        activeController?.execEditorCommand("openWorkspaceSearch")
    }

    @objc func applyBlockCommand(_ sender: NSMenuItem) {
        if let cmd = sender.representedObject as? String {
            activeController?.execEditorCommand("block", arg: cmd)
        }
    }

    @objc func applyFormatCommand(_ sender: NSMenuItem) {
        if let cmd = sender.representedObject as? String {
            activeController?.execEditorCommand("format", arg: cmd)
        }
    }

    @objc func toggleSidebar(_ sender: Any?) {
        activeController?.execEditorCommand("toggleSidebar")
    }

    @objc func showFilesPane(_ sender: Any?) {
        activeController?.execEditorCommand("showFiles")
    }

    @objc func showOutlinePane(_ sender: Any?) {
        activeController?.execEditorCommand("showOutline")
    }

    @objc func showSearchPane(_ sender: Any?) {
        activeController?.execEditorCommand("showSearch")
    }

    @objc func toggleSourceMode(_ sender: Any?) {
        activeController?.execEditorCommand("toggleSourceMode")
    }

    @objc func toggleReadOnly(_ sender: Any?) {
        activeController?.execEditorCommand("toggleReadOnly")
    }

    @objc func toggleFocusMode(_ sender: Any?) {
        activeController?.execEditorCommand("toggleFocusMode")
    }

    @objc func toggleTypewriterMode(_ sender: Any?) {
        activeController?.execEditorCommand("toggleTypewriterMode")
    }

    @objc func zoomIn(_ sender: Any?) {
        activeController?.execEditorCommand("zoomIn")
    }

    @objc func zoomOut(_ sender: Any?) {
        activeController?.execEditorCommand("zoomOut")
    }

    @objc func zoomReset(_ sender: Any?) {
        activeController?.execEditorCommand("zoomReset")
    }

    @objc func selectPageWidth(_ sender: NSMenuItem) {
        if let width = sender.representedObject as? String {
            Preferences.shared.pageWidth = width
            for wc in controllers {
                wc.execEditorCommand("setPageWidth", arg: width)
            }
        }
    }

    private func handleSystemAppearanceChanged() {
        guard Preferences.shared.followSystemAppearance else { return }
        let resolved = Preferences.shared.effectiveTheme(systemIsDark: Self.isSystemDarkMode)
        MenuBuilder.updateThemeCheckmarks(activeTheme: resolved, followSystem: true)
        for wc in controllers {
            wc.applyResolvedTheme(resolved, followSystem: true)
        }
    }

    @objc func toggleFollowSystemAppearance(_ sender: Any?) {
        let next = !Preferences.shared.followSystemAppearance
        Preferences.shared.followSystemAppearance = next
        let resolved = Preferences.shared.effectiveTheme(systemIsDark: Self.isSystemDarkMode)
        MenuBuilder.updateThemeCheckmarks(activeTheme: resolved, followSystem: next)
        for wc in controllers {
            wc.applyResolvedTheme(resolved, followSystem: next)
        }
    }

    @objc func selectTheme(_ sender: NSMenuItem) {
        if let theme = sender.representedObject as? String {
            Preferences.shared.followSystemAppearance = false
            Preferences.shared.recordThemeSelection(theme)
            MenuBuilder.updateThemeCheckmarks(activeTheme: theme, followSystem: false)
            for wc in controllers {
                wc.applyResolvedTheme(theme, followSystem: false)
            }
        }
    }

    @objc func openSampleGuide(_ sender: Any?) {
        (activeController ?? createWindow()).openSampleGuide()
    }

    @objc func showShortcuts(_ sender: Any?) {
        (activeController ?? createWindow()).execEditorCommand("showShortcuts")
    }

    @objc func checkForUpdates(_ sender: Any?) {
        (activeController ?? createWindow()).checkForUpdates(silentIfLatest: false, showModal: true)
    }
}
