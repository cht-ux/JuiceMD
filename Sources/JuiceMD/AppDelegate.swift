import AppKit
import JuiceMDCore
import Foundation

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var controllers: [MainWindowController] = []
    private var settingsWindowController: SettingsWindowController?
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
        MainWindowController.settingsOpener = { [weak self] tab in
            self?.showSettingsWindow(tab: tab)
        }
        AppUpdater.shared.onStateChange = { [weak self] state in
            self?.settingsWindowController?.pushUpdaterState(state)
        }

        // Open CLI path arguments if passed (supporting file:line and juicemd:// URLs)
        let cliArgs = Array(CommandLine.arguments.dropFirst()).filter { !$0.hasPrefix("-") }
        for arg in cliArgs {
            if let url = URL(string: arg), url.scheme?.lowercased() == "juicemd" {
                handleJuiceURL(url)
            } else {
                let parsed = JuiceLaunchRequest.parsePathAndLine(arg)
                let url = URL(fileURLWithPath: parsed.path)
                openExternalURL(url, line: parsed.line, newWindow: false)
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
            if url.scheme?.lowercased() == "juicemd" {
                handleJuiceURL(url)
            } else {
                openExternalURL(url)
            }
        }
    }

    private func handleJuiceURL(_ url: URL) {
        guard let req = JuiceLaunchRequest.parseURL(url) else { return }
        switch req.kind {
        case .stdin(let tempPath, let title):
            let tempURL = URL(fileURLWithPath: tempPath)
            defer {
                if tempPath.contains("juicemd-stdin-") {
                    try? FileManager.default.removeItem(at: tempURL)
                }
            }
            guard let data = try? Data(contentsOf: tempURL) else { return }
            let text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) ?? ""
            let targetWC = req.newWindow
                ? createWindow(allowSessionRestore: false)
                : (activeController ?? createWindow(allowSessionRestore: false))
            targetWC.openStdinDocument(content: text, title: title)
            targetWC.window?.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)

        case .path(let path, let line):
            openExternalURL(URL(fileURLWithPath: path), line: line, newWindow: req.newWindow)
            NSApp.activate(ignoringOtherApps: true)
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

    func applicationWillTerminate(_ notification: Notification) {
        AppUpdater.shared.triggerPendingInstallIfNeeded()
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
                                AppUpdater.shared.notifyTerminationCancelled()
                                sender.reply(toApplicationShouldTerminate: false)
                            }
                        }
                }
                nextWindow()
            }
        }
        return .terminateLater
    }

    private func openExternalURL(_ url: URL, line: Int? = nil, newWindow: Bool = false) {
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir) else { return }
        let lineJump: [String: Any]? = line.map { ["line": $0, "query": ""] }
        if isDir.boolValue {
            createWindow(folderURL: url, allowSessionRestore: false)
        } else if !newWindow, let existing = activeController {
            existing.openFile(at: url, anchor: nil, lineJump: lineJump)
            existing.window?.makeKeyAndOrderFront(nil)
        } else {
            let wc = createWindow(fileURL: url, allowSessionRestore: false)
            if let lineJump {
                wc.openFile(at: url, anchor: nil, lineJump: lineJump)
            }
        }
    }

    func showSettingsWindow(tab: String = "general") {
        if let existing = settingsWindowController {
            existing.showTab(tab)
            return
        }
        let sc = SettingsWindowController(initialTab: tab)
        sc.onOpenShortcuts = { [weak self] in
            guard let self else { return }
            (self.activeController ?? self.createWindow()).execEditorCommand("showShortcuts")
        }
        settingsWindowController = sc
        sc.showWindow(nil)
        sc.window?.makeKeyAndOrderFront(nil)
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
        let version = (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "2.5.3"
        alert.informativeText = "版本 \(version) (\(archLabel))\n\n受 Typora 启发的轻量原生桌面 Markdown 阅读与写作应用。\n支持原生毛玻璃侧边栏、原生右键菜单、独立设置窗口、左右分屏、juice CLI 管道、访达 Quick Look 预览、实时渲染、多标签页、双语对照翻译、AI 问答及 PDF/HTML 导出。"
        alert.addButton(withTitle: "好")
        alert.runModal()
    }

    @objc func openSettings(_ sender: Any?) {
        showSettingsWindow(tab: "general")
    }

    @objc func installCLICommand(_ sender: Any?) {
        let alert = NSAlert()
        switch CLIInstaller.install() {
        case .success(let status):
            alert.messageText = "juice 命令已安装"
            alert.informativeText = status.message + "\n\n示例：\n  juice .\n  juice README.md:42\n  git diff | juice"
        case .failure(let err):
            alert.alertStyle = .warning
            alert.messageText = "安装 juice 命令失败"
            alert.informativeText = err.localizedDescription
        }
        alert.addButton(withTitle: "好")
        alert.runModal()
        settingsWindowController?.refreshFromSharedPreferences()
    }

    @objc func toggleSplitView(_ sender: Any?) {
        activeController?.execEditorCommand("toggleSplitView")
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
        settingsWindowController?.refreshFromSharedPreferences()
    }

    @objc func toggleFollowSystemAppearance(_ sender: Any?) {
        let next = !Preferences.shared.followSystemAppearance
        Preferences.shared.followSystemAppearance = next
        let resolved = Preferences.shared.effectiveTheme(systemIsDark: Self.isSystemDarkMode)
        MenuBuilder.updateThemeCheckmarks(activeTheme: resolved, followSystem: next)
        for wc in controllers {
            wc.applyResolvedTheme(resolved, followSystem: next)
        }
        settingsWindowController?.refreshFromSharedPreferences()
    }

    @objc func selectTheme(_ sender: NSMenuItem) {
        if let theme = sender.representedObject as? String {
            Preferences.shared.followSystemAppearance = false
            Preferences.shared.recordThemeSelection(theme)
            MenuBuilder.updateThemeCheckmarks(activeTheme: theme, followSystem: false)
            for wc in controllers {
                wc.applyResolvedTheme(theme, followSystem: false)
            }
            settingsWindowController?.refreshFromSharedPreferences()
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
