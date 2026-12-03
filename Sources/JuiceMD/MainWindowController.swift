import AppKit
import JuiceMDCore
import Foundation
import UniformTypeIdentifiers
import WebKit

@MainActor
final class MainWindowController: NSWindowController, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    let tabManager = TabManager()
    let workspace = WorkspaceModel()
    let sessionStore = SessionStore()
    private var webView: JuiceWebView!
    private var isWebReady = false
    private var pendingLoads: [() -> Void] = []
    private var sessionSaveWorkItem: DispatchWorkItem?
    private var discardedUntitledIDs = Set<String>()
    private var pdfExportCompletion: ((Bool) -> Void)?

    static let imageExtensions: Set<String> = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "tiff", "avif", "heic"]

    private var activeTab: EditorTab {
        if let current = tabManager.activeTab { return current }
        return tabManager.newUntitledTab()
    }

    init(initialFileURL: URL? = nil, initialFolderURL: URL? = nil) {
        let frame = NSRect(x: 0, y: 0, width: 1200, height: 790)
        let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
        let window = NSWindow(contentRect: frame, styleMask: style, backing: .buffered, defer: false)
        window.title = "JuiceMD"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = false
        window.minSize = NSSize(width: 680, height: 460)
        window.tabbingMode = .disallowed // JuiceMD provides its own browser-style tab strip
        window.center()

        super.init(window: window)
        window.delegate = self

        setupWebView()
        let effectiveTheme = Preferences.shared.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode)
        applyWindowAppearance(for: effectiveTheme)

        if let folder = initialFolderURL {
            workspace.setRoot(folder)
            Preferences.shared.lastFolderPath = folder.path
        } else if let file = initialFileURL {
            workspace.setRoot(file.deletingLastPathComponent())
        } else if let last = Preferences.shared.lastFolderPath {
            workspace.setRoot(URL(fileURLWithPath: last))
        }

        if initialFolderURL == nil, Preferences.shared.restoreSession {
            restoreSessionOrFallback(additionalFileURL: initialFileURL)
        } else if let file = initialFileURL {
            openFile(at: file)
        } else {
            loadWelcomeOrEmpty()
        }
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) not implemented")
    }

    private func setupWebView() {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(LocalAssetSchemeHandler(), forURLScheme: LocalAssetSchemeHandler.scheme)
        config.userContentController.add(WeakScriptMessageProxy(self), name: "juicemd")
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        config.preferences.shouldPrintBackgrounds = true

        let view = JuiceWebView(frame: window!.contentView!.bounds, configuration: config)
        view.autoresizingMask = [.width, .height]
        view.navigationDelegate = self
        view.setValue(false, forKey: "drawsBackground")
        view.onDropURLs = { [weak self] urls in
            self?.handleDroppedURLs(urls)
        }
        self.webView = view

        window?.contentView = view

        if let resDir = ResourceLocator.webResourcesDirectory() {
            let htmlURL = resDir.appendingPathComponent("editor.html")
            view.loadFileURL(htmlURL, allowingReadAccessTo: resDir)
        } else {
            view.loadHTMLString("<html><body style='font-family:-apple-system;padding:40px;'><h2>JuiceMD 资源加载失败</h2><p>未找到 WebResources/editor.html</p></body></html>", baseURL: nil)
        }
    }

    private func applyWindowAppearance(for theme: String) {
        let isDark = (theme == "night" || theme == "carbon")
        window?.appearance = NSAppearance(named: isDark ? .darkAqua : .aqua)
        if isDark {
            window?.backgroundColor = theme == "carbon"
                ? NSColor(red: 0.078, green: 0.086, blue: 0.102, alpha: 1)
                : NSColor(red: 0.212, green: 0.231, blue: 0.251, alpha: 1)
        } else {
            window?.backgroundColor = theme == "newsprint"
                ? NSColor(red: 0.953, green: 0.949, blue: 0.933, alpha: 1)
                : NSColor.white
        }
    }

    func applyResolvedTheme(_ theme: String, followSystem: Bool) {
        applyWindowAppearance(for: theme)
        callJS("window.JuiceApp && window.JuiceApp.applySystemTheme(\(jsonString(["theme": theme, "followSystem": followSystem])));")
    }

    // MARK: - JS Bridge Calls
    private func callJS(_ script: String) {
        guard isWebReady else { return }
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    private func jsonString(_ object: Any) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: object, options: []),
              let str = String(data: data, encoding: .utf8) else {
            return "{}"
        }
        return str
    }

    private func snapshotActiveTab(completion: @escaping () -> Void) {
        guard isWebReady, let current = tabManager.activeTab else {
            completion()
            return
        }
        webView.evaluateJavaScript("window.JuiceApp ? window.JuiceApp.getTabSnapshot() : null") { result, _ in
            if let dict = result as? [String: Any] {
                if let text = dict["content"] as? String {
                    current.doc.content = text
                }
                if let scroll = dict["scrollTop"] as? Double {
                    current.scrollTop = scroll
                }
            }
            completion()
        }
    }

    private func pushTabsToWeb() {
        let descs = tabManager.descriptors()
        let data = (try? JSONEncoder().encode(descs)) ?? Data("[]".utf8)
        let tabsJSON = String(data: data, encoding: .utf8) ?? "[]"
        window?.isDocumentEdited = tabManager.hasDirtyTabs
        callJS("window.JuiceApp && window.JuiceApp.setTabs(\(tabsJSON));")
    }

    private func pushActiveDocumentToWeb(
        anchor: String? = nil,
        restoreScroll: Bool = false,
        lineJump: [String: Any]? = nil
    ) {
        TranslationService.shared.cancelAllBilingualTranslations()
        let tab = activeTab
        var payload: [String: Any] = [
            "tabId": tab.id,
            "path": tab.doc.fileURL?.path ?? NSNull(),
            "baseDir": tab.doc.baseDirectoryPath,
            "title": tab.doc.title,
            "content": tab.doc.content,
            "dirty": tab.doc.isDirty,
            "scrollTop": restoreScroll ? tab.scrollTop : 0
        ]
        if let anchor, !anchor.isEmpty {
            payload["anchor"] = anchor
        }
        if let lineJump {
            payload["lineJump"] = lineJump
        }
        window?.title = tab.doc.title
        window?.isDocumentEdited = tabManager.hasDirtyTabs
        callJS("window.JuiceApp && window.JuiceApp.loadDocument(\(jsonString(payload)));")
        pushTabsToWeb()
    }

    func pushWorkspaceToWeb() {
        let nodes = workspace.scanTree()
        let encoder = JSONEncoder()
        let treeData = (try? encoder.encode(nodes)) ?? Data("[]".utf8)
        let treeJSON = String(data: treeData, encoding: .utf8) ?? "[]"
        let meta: [String: Any] = [
            "root": workspace.rootURL?.path ?? NSNull(),
            "name": workspace.rootURL?.lastPathComponent ?? NSNull(),
            "recentFiles": Preferences.shared.recentFiles
        ]
        let metaJSON = jsonString(meta)
        callJS("""
        (function() {
            if (!window.JuiceApp) return;
            const p = \(metaJSON);
            p.tree = \(treeJSON);
            window.JuiceApp.setWorkspace(p);
        })();
        """)
    }

    func execEditorCommand(_ cmd: String, arg: Any? = nil) {
        let argJSON: String
        if let s = arg as? String {
            argJSON = jsonString([s]).dropFirst().dropLast().description
        } else if let dict = arg as? [String: Any] {
            argJSON = jsonString(dict)
        } else {
            argJSON = "null"
        }
        let cmdJSON = jsonString([cmd]).dropFirst().dropLast().description
        callJS("window.JuiceApp && window.JuiceApp.execCommand(\(cmdJSON), \(argJSON));")
    }

    // MARK: - WKScriptMessageHandler (JS -> Swift)
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }
        let payload = body["payload"] as? [String: Any] ?? [:]

        switch action {
        case "ready":
            isWebReady = true
            let prefsJSON = jsonString(Preferences.shared.toDictionary())
            callJS("window.JuiceApp && window.JuiceApp.applyPreferences(\(prefsJSON));")
            pushWorkspaceToWeb()
            if !pendingLoads.isEmpty {
                let queued = pendingLoads
                pendingLoads.removeAll()
                for action in queued {
                    action()
                }
            } else {
                pushActiveDocumentToWeb()
            }

        case "contentChanged":
            if let text = payload["content"] as? String, let current = tabManager.activeTab {
                let wasDirty = current.doc.isDirty
                current.doc.content = text
                current.doc.isDirty = true
                current.isWelcomePlaceholder = false
                window?.isDocumentEdited = true
                if !wasDirty {
                    pushTabsToWeb()
                }
                scheduleSessionSave()
            }

        case "scrollChanged":
            if let scrollTop = payload["scrollTop"] as? Double, let current = tabManager.activeTab {
                current.scrollTop = max(0, scrollTop)
                scheduleSessionSave(delay: 1.0)
            }

        case "selectTab":
            if let id = payload["id"] as? String {
                selectTab(id: id)
            }

        case "newTab":
            newUntitledTab()

        case "closeTab":
            if let id = payload["id"] as? String {
                closeTab(id: id, closeWindowIfLast: false)
            }

        case "closeOtherTabs":
            if let id = payload["id"] as? String {
                closeMultipleTabs(ids: tabManager.otherTabIDs(keeping: id))
            }

        case "closeTabsToRight":
            if let id = payload["id"] as? String {
                closeMultipleTabs(ids: tabManager.rightTabIDs(of: id))
            }

        case "reorderTab":
            if let id = payload["id"] as? String, let toIndex = payload["toIndex"] as? Int {
                tabManager.reorderTab(fromID: id, toIndex: toIndex)
                pushTabsToWeb()
                scheduleSessionSave()
            }

        case "nextTab":
            selectNextTab()

        case "prevTab":
            selectPreviousTab()

        case "themeChanged":
            if let follow = payload["followSystem"] as? Bool {
                Preferences.shared.followSystemAppearance = follow
                let resolved = Preferences.shared.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode)
                applyResolvedTheme(resolved, followSystem: follow)
                MenuBuilder.updateThemeCheckmarks(activeTheme: resolved, followSystem: follow)
            } else if let theme = payload["theme"] as? String {
                Preferences.shared.followSystemAppearance = false
                Preferences.shared.recordThemeSelection(theme)
                applyWindowAppearance(for: theme)
                MenuBuilder.updateThemeCheckmarks(activeTheme: theme, followSystem: false)
            }

        case "zoomChanged":
            if let z = payload["zoom"] as? Double {
                Preferences.shared.zoom = z
            }

        case "pageWidthChanged":
            if let width = payload["width"] as? String {
                Preferences.shared.pageWidth = width
            }

        case "sidebarChanged":
            if let open = payload["open"] as? Bool {
                Preferences.shared.sidebarOpen = open
            }

        case "sidebarWidthChanged":
            if let w = payload["width"] as? Int {
                Preferences.shared.sidebarWidth = w
            }

        case "startWindowDrag":
            if let event = NSApp.currentEvent {
                window?.performDrag(with: event)
            }

        case "toggleWindowZoom":
            window?.zoom(nil)

        case "openFile":
            if let path = payload["path"] as? String {
                var jump: [String: Any]?
                if let line = payload["line"] as? Int, line > 0 {
                    jump = [
                        "line": line,
                        "query": (payload["query"] as? String) ?? "",
                        "caseSensitive": (payload["caseSensitive"] as? Bool) ?? false,
                        "regex": (payload["regex"] as? Bool) ?? false
                    ]
                }
                openFile(at: URL(fileURLWithPath: path), anchor: nil, lineJump: jump)
            }

        case "searchWorkspace":
            handleSearchWorkspace(payload)

        case "saveExportedFile":
            handleSaveExportedFile(payload)

        case "openFolderDialog":
            openFolderDialog()

        case "refreshWorkspace":
            pushWorkspaceToWeb()

        case "createFileInDir":
            let dirPath = payload["dir"] as? String ?? ""
            let dirURL = !dirPath.isEmpty ? URL(fileURLWithPath: dirPath) : workspace.rootURL
            promptCreateFile(in: dirURL)

        case "createFolderInDir":
            if let dirPath = payload["dir"] as? String, !dirPath.isEmpty {
                promptCreateFolder(in: URL(fileURLWithPath: dirPath))
            }

        case "renameItem":
            if let path = payload["path"] as? String {
                promptRenameItem(at: URL(fileURLWithPath: path))
            }

        case "revealInFinder":
            if let path = payload["path"] as? String {
                WorkspaceModel.revealInFinder(at: URL(fileURLWithPath: path))
            }

        case "trashItem":
            if let path = payload["path"] as? String {
                trashItem(at: URL(fileURLWithPath: path))
            }

        case "openLink":
            if let href = payload["href"] as? String {
                handleOpenLink(href: href, baseDir: payload["baseDir"] as? String ?? activeTab.doc.baseDirectoryPath)
            }

        case "copyText":
            if let text = payload["text"] as? String {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(text, forType: .string)
            }

        case "requestPaste":
            let pasted = NSPasteboard.general.string(forType: .string) ?? ""
            let textJSON = jsonString([pasted]).dropFirst().dropLast().description
            callJS("window.JuiceApp && window.JuiceApp.receivePaste(\(textJSON));")

        case "getSettings":
            pushSettingsToWeb()

        case "saveSettings":
            handleSaveSettings(payload)

        case "testTranslationConnection":
            handleTestTranslation(payload)

        case "testAskConnection":
            handleTestAsk(payload)

        case "fetchModels":
            handleFetchModels(payload)

        case "clearTranslationCache":
            TranslationService.shared.cache.clear()
            pushSettingsToWeb()
            execEditorCommand("showToast", arg: "已清空本地译文缓存")

        case "translateSelection":
            handleTranslateSelection(payload)

        case "cancelSelectionTranslation":
            TranslationService.shared.cancelSelectionTranslation()

        case "askSelection":
            handleAskSelection(payload)

        case "cancelAskSelection":
            TranslationService.shared.cancelAskSelection()

        case "translateBilingualBatch":
            handleTranslateBilingualBatch(payload)

        case "cancelBilingualTranslations":
            TranslationService.shared.cancelAllBilingualTranslations()

        default:
            break
        }
    }

    // Prevent accidental full-page navigation inside editor WebView
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if navigationAction.navigationType == .linkActivated, let url = navigationAction.request.url {
            if url.isFileURL, let currentPath = webView.url?.path, url.path == currentPath,
               let fragment = url.fragment, !fragment.isEmpty {
                let fragJSON = jsonString([fragment]).dropFirst().dropLast().description
                callJS("window.JuiceApp && window.JuiceApp.scrollToAnchor(\(fragJSON));")
                decisionHandler(.cancel)
                return
            }
            if url.scheme == "http" || url.scheme == "https" || url.scheme == "mailto" {
                NSWorkspace.shared.open(url)
            } else if url.isFileURL {
                handleOpenLink(href: url.path, baseDir: activeTab.doc.baseDirectoryPath)
            }
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    // MARK: - Multi-Tab Operations
    func newUntitledTab() {
        snapshotActiveTab { [weak self] in
            guard let self else { return }
            _ = self.tabManager.newUntitledTab(content: "", isWelcomePlaceholder: false)
            self.pushActiveDocumentToWeb()
            self.scheduleSessionSave()
        }
    }

    func selectTab(id: String) {
        guard id != tabManager.activeTabID else { return }
        snapshotActiveTab { [weak self] in
            guard let self else { return }
            if self.tabManager.selectTab(id: id) != nil {
                self.pushActiveDocumentToWeb(restoreScroll: true)
                self.scheduleSessionSave()
            }
        }
    }

    func selectNextTab() {
        guard tabManager.tabs.count > 1 else { return }
        snapshotActiveTab { [weak self] in
            guard let self else { return }
            _ = self.tabManager.selectRelative(offset: 1)
            self.pushActiveDocumentToWeb(restoreScroll: true)
            self.scheduleSessionSave()
        }
    }

    func selectPreviousTab() {
        guard tabManager.tabs.count > 1 else { return }
        snapshotActiveTab { [weak self] in
            guard let self else { return }
            _ = self.tabManager.selectRelative(offset: -1)
            self.pushActiveDocumentToWeb(restoreScroll: true)
            self.scheduleSessionSave()
        }
    }

    func closeCurrentTabOrWindow() {
        guard let currentID = tabManager.activeTabID else {
            window?.performClose(nil)
            return
        }
        closeTab(id: currentID, closeWindowIfLast: true)
    }

    func closeTab(id: String, closeWindowIfLast: Bool) {
        guard let target = tabManager.tab(withID: id) else { return }
        let finishClose: () -> Void = { [weak self] in
            guard let self else { return }
            let next = self.tabManager.closeTab(id: id)
            if next == nil {
                if closeWindowIfLast {
                    self.window?.close()
                } else {
                    _ = self.tabManager.newUntitledTab(content: "", isWelcomePlaceholder: true)
                    self.pushActiveDocumentToWeb()
                }
            } else {
                self.pushActiveDocumentToWeb(restoreScroll: true)
            }
            self.scheduleSessionSave()
        }

        if target.doc.isDirty {
            confirmSaveOrDiscard(tab: target) { proceed in
                if proceed { finishClose() }
            }
        } else {
            finishClose()
        }
    }

    private func closeMultipleTabs(ids: [String]) {
        guard !ids.isEmpty else { return }
        var remaining = ids
        func step() {
            guard !remaining.isEmpty else {
                pushActiveDocumentToWeb(restoreScroll: true)
                scheduleSessionSave()
                return
            }
            let id = remaining.removeFirst()
            guard let tab = tabManager.tab(withID: id) else {
                step()
                return
            }
            if tab.doc.isDirty {
                confirmSaveOrDiscard(tab: tab) { [weak self] proceed in
                    guard let self else { return }
                    if proceed {
                        _ = self.tabManager.closeTab(id: id)
                        step()
                    } else {
                        self.pushTabsToWeb()
                    }
                }
            } else {
                _ = tabManager.closeTab(id: id)
                step()
            }
        }
        step()
    }

    // MARK: - Document Lifecycle
    func loadWelcomeOrEmpty() {
        let action: () -> Void = { [weak self] in
            guard let self else { return }
            let welcomeText: String
            if let sample = ResourceLocator.sampleWelcomeFile(),
               let text = try? String(contentsOf: sample, encoding: .utf8) {
                welcomeText = text
            } else {
                welcomeText = "# 欢迎使用 JuiceMD\n\n一款专为 macOS 打造的极简 Markdown 阅读与写作工具。\n"
            }
            _ = self.tabManager.newUntitledTab(content: welcomeText, isWelcomePlaceholder: true)
            self.pushActiveDocumentToWeb()
        }
        if isWebReady { action() } else { pendingLoads.append(action) }
    }

    func openSampleGuide() {
        if let sample = ResourceLocator.sampleWelcomeFile() {
            openFile(at: sample)
        } else {
            loadWelcomeOrEmpty()
        }
    }

    func openFile(at url: URL, anchor: String? = nil, lineJump: [String: Any]? = nil) {
        let run: () -> Void = { [weak self] in
            guard let self else { return }
            self.snapshotActiveTab { [weak self] in
                guard let self else { return }
                if let existing = self.tabManager.tab(forFileURL: url) {
                    _ = self.tabManager.selectTab(id: existing.id)
                    self.pushActiveDocumentToWeb(anchor: anchor, restoreScroll: anchor == nil && lineJump == nil, lineJump: lineJump)
                    self.scheduleSessionSave()
                    return
                }
                do {
                    let loadedDoc = DocumentModel()
                    _ = try loadedDoc.load(from: url)
                    let (tab, _) = self.tabManager.openFileTab(url: url, loadedDoc: loadedDoc)
                    Preferences.shared.addRecentFile(url.path)
                    if self.workspace.rootURL == nil {
                        self.workspace.setRoot(url.deletingLastPathComponent())
                    }
                    let tabID = tab.id
                    tab.doc.startWatching { [weak self] in
                        self?.handleExternalFileChange(forTabID: tabID)
                    }
                    self.pushActiveDocumentToWeb(anchor: anchor, restoreScroll: false, lineJump: lineJump)
                    self.pushWorkspaceToWeb()
                    self.scheduleSessionSave()
                } catch {
                    self.showAlert(title: "无法打开文件", message: error.localizedDescription)
                }
            }
        }
        if isWebReady { run() } else { pendingLoads.append(run) }
    }

    private func handleExternalFileChange(forTabID tabID: String) {
        guard let tab = tabManager.tab(withID: tabID),
              let url = tab.doc.fileURL,
              FileManager.default.fileExists(atPath: url.path) else { return }
        guard !tab.doc.isDirty else {
            if tab.id == tabManager.activeTabID {
                execEditorCommand("showToast", arg: "磁盘上的文件已被外部修改")
            }
            return
        }
        if (try? tab.doc.load(from: url)) != nil {
            if tab.id == tabManager.activeTabID {
                pushActiveDocumentToWeb(restoreScroll: true)
                execEditorCommand("showToast", arg: "已自动同步外部修改")
            }
        }
    }

    func openFileDialog() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = true
        panel.allowedContentTypes = [
            UTType(filenameExtension: "md") ?? .plainText,
            .plainText
        ]
        panel.beginSheetModal(for: window!) { [weak self] resp in
            guard let self, resp == .OK else { return }
            for url in panel.urls {
                self.openFile(at: url)
            }
        }
    }

    func openFolderDialog() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = false
        panel.prompt = "打开文件夹"
        panel.beginSheetModal(for: window!) { [weak self] resp in
            guard let self, resp == .OK, let url = panel.url else { return }
            self.workspace.setRoot(url)
            Preferences.shared.lastFolderPath = url.path
            self.pushWorkspaceToWeb()
            self.execEditorCommand("showFiles")
        }
    }

    func saveDocument(forceSaveAs: Bool = false, targetTab: EditorTab? = nil, completion: ((Bool) -> Void)? = nil) {
        let tab = targetTab ?? activeTab
        let isActive = (tab.id == tabManager.activeTabID)

        let proceedWithText: (String) -> Void = { [weak self] currentText in
            guard let self else { return }
            tab.doc.content = currentText

            if !forceSaveAs, let existingURL = tab.doc.fileURL {
                do {
                    _ = try tab.doc.save(content: currentText, to: existingURL)
                    tab.isWelcomePlaceholder = false
                    self.notifySaved(tab: tab, url: existingURL)
                    completion?(true)
                } catch {
                    self.showAlert(title: "保存失败", message: error.localizedDescription)
                    completion?(false)
                }
                return
            }

            let panel = NSSavePanel()
            panel.nameFieldStringValue = tab.doc.title.hasSuffix(".md") ? tab.doc.title : "\(tab.doc.title).md"
            panel.allowedContentTypes = [UTType(filenameExtension: "md") ?? .plainText]
            if let root = self.workspace.rootURL {
                panel.directoryURL = root
            }
            panel.beginSheetModal(for: self.window!) { [weak self] resp in
                guard let self, resp == .OK, let dest = panel.url else {
                    completion?(false)
                    return
                }
                do {
                    _ = try tab.doc.save(content: currentText, to: dest)
                    tab.isWelcomePlaceholder = false
                    Preferences.shared.addRecentFile(dest.path)
                    let tabID = tab.id
                    tab.doc.startWatching { [weak self] in
                        self?.handleExternalFileChange(forTabID: tabID)
                    }
                    self.notifySaved(tab: tab, url: dest)
                    self.pushWorkspaceToWeb()
                    completion?(true)
                } catch {
                    self.showAlert(title: "保存失败", message: error.localizedDescription)
                    completion?(false)
                }
            }
        }

        if isActive && isWebReady {
            webView.evaluateJavaScript("window.JuiceApp ? window.JuiceApp.getContent() : ''") { result, _ in
                let text = (result as? String) ?? tab.doc.content
                proceedWithText(text)
            }
        } else {
            proceedWithText(tab.doc.content)
        }
    }

    private func notifySaved(tab: EditorTab, url: URL) {
        if tab.id == tabManager.activeTabID {
            window?.title = url.lastPathComponent
            let payload: [String: Any] = [
                "tabId": tab.id,
                "path": url.path,
                "baseDir": url.deletingLastPathComponent().path,
                "title": url.lastPathComponent
            ]
            callJS("window.JuiceApp && window.JuiceApp.markSaved(\(jsonString(payload)));")
        }
        pushTabsToWeb()
        scheduleSessionSave()
    }

    // MARK: - Export PDF, Export HTML & Print
    func exportPDF() {
        let panel = NSSavePanel()
        let stem = (activeTab.doc.title as NSString).deletingPathExtension
        panel.nameFieldStringValue = "\(stem).pdf"
        panel.allowedContentTypes = [.pdf]
        panel.beginSheetModal(for: window!) { [weak self] resp in
            guard let self, resp == .OK, let dest = panel.url, self.window != nil else { return }
            self.webView.evaluateJavaScript("window.JuiceApp ? window.JuiceApp.prepareForPrint() : true") { [weak self] _, _ in
                guard let self, let win = self.window else { return }
                let dict = NSMutableDictionary(dictionary: NSPrintInfo.shared.dictionary())
                dict[NSPrintInfo.AttributeKey.jobDisposition] = NSPrintInfo.JobDisposition.save
                dict[NSPrintInfo.AttributeKey.jobSavingURL] = dest
                let printInfo = NSPrintInfo(dictionary: (dict as? [NSPrintInfo.AttributeKey: Any]) ?? [:])
                printInfo.topMargin = 36
                printInfo.bottomMargin = 36
                printInfo.leftMargin = 36
                printInfo.rightMargin = 36
                printInfo.isHorizontallyCentered = false
                printInfo.isVerticallyCentered = false

                self.pdfExportCompletion = { [weak self] success in
                    guard let self else { return }
                    if success {
                        self.execEditorCommand("showToast", arg: "已导出 PDF")
                    } else {
                        self.showAlert(title: "导出 PDF 失败", message: "无法生成分页 PDF 文件，请检查目标路径写入权限。")
                    }
                }
                let op = self.webView.printOperation(with: printInfo)
                op.showsPrintPanel = false
                op.showsProgressPanel = false
                op.runModal(for: win, delegate: self, didRun: #selector(self.pdfPrintOperationDidRun(_:success:contextInfo:)), contextInfo: nil)
            }
        }
    }

    @objc private func pdfPrintOperationDidRun(_ op: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
        let cb = pdfExportCompletion
        pdfExportCompletion = nil
        cb?(success)
    }

    func exportHTML() {
        webView.evaluateJavaScript("window.JuiceApp ? window.JuiceApp.exportStandaloneHTML() : ''") { [weak self] result, _ in
            guard let self, let html = result as? String, !html.isEmpty else { return }
            let panel = NSSavePanel()
            let stem = (self.activeTab.doc.title as NSString).deletingPathExtension
            panel.nameFieldStringValue = "\(stem).html"
            panel.allowedContentTypes = [.html]
            panel.beginSheetModal(for: self.window!) { resp in
                guard resp == .OK, let dest = panel.url else { return }
                do {
                    try html.write(to: dest, atomically: true, encoding: .utf8)
                    self.execEditorCommand("showToast", arg: "已导出 HTML")
                } catch {
                    self.showAlert(title: "导出 HTML 失败", message: error.localizedDescription)
                }
            }
        }
    }

    func printDocument() {
        webView.evaluateJavaScript("window.JuiceApp ? window.JuiceApp.prepareForPrint() : true") { [weak self] _, _ in
            guard let self, let win = self.window else { return }
            let printInfo = NSPrintInfo.shared
            printInfo.topMargin = 36
            printInfo.bottomMargin = 36
            printInfo.leftMargin = 36
            printInfo.rightMargin = 36
            let op = self.webView.printOperation(with: printInfo)
            op.showsPrintPanel = true
            op.showsProgressPanel = true
            op.runModal(for: win, delegate: nil, didRun: nil, contextInfo: nil)
        }
    }

    private func handleSaveExportedFile(_ payload: [String: Any]) {
        guard let format = (payload["format"] as? String)?.lowercased(),
              let win = window else { return }
        let suggestedName = (payload["suggestedName"] as? String) ?? "diagram.\(format)"
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedName
        if format == "svg" {
            panel.allowedContentTypes = [UTType.svg]
        } else if format == "png" {
            panel.allowedContentTypes = [UTType.png]
        }
        panel.beginSheetModal(for: win) { [weak self] resp in
            guard let self, resp == .OK, let dest = panel.url else { return }
            do {
                if format == "png" {
                    let b64 = (payload["base64"] as? String) ?? ""
                    guard let data = Data(base64Encoded: b64) else {
                        self.showAlert(title: "导出失败", message: "PNG 图像编码无效")
                        return
                    }
                    try data.write(to: dest, options: .atomic)
                    self.execEditorCommand("showToast", arg: "已导出 PNG")
                } else {
                    let content = (payload["content"] as? String) ?? ""
                    try content.write(to: dest, atomically: true, encoding: .utf8)
                    self.execEditorCommand("showToast", arg: "已导出 SVG")
                }
            } catch {
                self.showAlert(title: "导出失败", message: error.localizedDescription)
            }
        }
    }

    // MARK: - Sidebar File Operations
    private func promptCreateFile(in dirURL: URL?) {
        guard let targetDir = dirURL ?? workspace.rootURL else {
            openFolderDialog()
            return
        }
        promptInput(title: "新建 Markdown 文件", message: "将在 \(targetDir.lastPathComponent) 中创建文件：", defaultValue: "新文档.md") { [weak self] name in
            guard let self else { return }
            do {
                let created = try WorkspaceModel.createMarkdownFile(in: targetDir, name: name)
                self.pushWorkspaceToWeb()
                self.openFile(at: created)
            } catch {
                self.showAlert(title: "创建文件失败", message: error.localizedDescription)
            }
        }
    }

    private func promptCreateFolder(in dirURL: URL) {
        promptInput(title: "新建文件夹", message: "请输入文件夹名称：", defaultValue: "新建文件夹") { [weak self] name in
            guard let self else { return }
            do {
                _ = try WorkspaceModel.createFolder(in: dirURL, name: name)
                self.pushWorkspaceToWeb()
            } catch {
                self.showAlert(title: "创建文件夹失败", message: error.localizedDescription)
            }
        }
    }

    private func promptRenameItem(at url: URL) {
        promptInput(title: "重命名", message: "输入新的名称：", defaultValue: url.lastPathComponent) { [weak self] newName in
            guard let self else { return }
            do {
                let renamed = try WorkspaceModel.renameItem(at: url, newName: newName)
                if let existingTab = self.tabManager.tab(forFileURL: url) {
                    _ = try? existingTab.doc.load(from: renamed)
                    self.pushTabsToWeb()
                    if existingTab.id == self.tabManager.activeTabID {
                        self.pushActiveDocumentToWeb(restoreScroll: true)
                    }
                }
                self.pushWorkspaceToWeb()
            } catch {
                self.showAlert(title: "重命名失败", message: error.localizedDescription)
            }
        }
    }

    private func trashItem(at url: URL) {
        do {
            try WorkspaceModel.trashItem(at: url)
            if let openTab = tabManager.tab(forFileURL: url) {
                closeTab(id: openTab.id, closeWindowIfLast: false)
            }
            pushWorkspaceToWeb()
            execEditorCommand("showToast", arg: "已移到废纸篓")
        } catch {
            showAlert(title: "删除失败", message: error.localizedDescription)
        }
    }

    // MARK: - Links & Drag-and-Drop
    private func handleOpenLink(href: String, baseDir: String) {
        let trimmed = href.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        if trimmed.hasPrefix("#") {
            let anchor = String(trimmed.dropFirst())
            let anchorJSON = jsonString([anchor]).dropFirst().dropLast().description
            callJS("window.JuiceApp && window.JuiceApp.scrollToAnchor(\(anchorJSON));")
            return
        }

        if trimmed.hasPrefix("http://") || trimmed.hasPrefix("https://") || trimmed.hasPrefix("mailto:") {
            let url = URL(string: trimmed)
                ?? trimmed.addingPercentEncoding(withAllowedCharacters: .urlFragmentAllowed).flatMap { URL(string: $0) }
            if let url {
                NSWorkspace.shared.open(url)
            }
            return
        }

        let parts = trimmed.components(separatedBy: "#")
        let pathPart = parts[0]
        let anchorPart = parts.count > 1 ? parts.dropFirst().joined(separator: "#") : nil

        if let local = DocumentModel.resolveLocalAssetURL(src: pathPart, baseDir: baseDir) {
            if WorkspaceModel.markdownExtensions.contains(local.pathExtension.lowercased()) {
                if local.standardizedFileURL == activeTab.doc.fileURL?.standardizedFileURL,
                   let anchorPart, !anchorPart.isEmpty {
                    let anchorJSON = jsonString([anchorPart]).dropFirst().dropLast().description
                    callJS("window.JuiceApp && window.JuiceApp.scrollToAnchor(\(anchorJSON));")
                    return
                }
                openFile(at: local, anchor: anchorPart)
            } else {
                NSWorkspace.shared.open(local)
            }
        } else {
            execEditorCommand("showToast", arg: "未找到链接目标：\(trimmed)")
        }
    }

    private func handleDroppedURLs(_ urls: [URL]) {
        for url in urls {
            var isDir: ObjCBool = false
            guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir) else { continue }
            if isDir.boolValue {
                workspace.setRoot(url)
                Preferences.shared.lastFolderPath = url.path
                pushWorkspaceToWeb()
                execEditorCommand("showFiles")
                continue
            }
            let ext = url.pathExtension.lowercased()
            if WorkspaceModel.markdownExtensions.contains(ext) {
                openFile(at: url)
            } else if Self.imageExtensions.contains(ext) {
                let relativePath = makeRelativePath(to: url, fromBaseDir: activeTab.doc.baseDirectoryPath)
                let alt = url.deletingPathExtension().lastPathComponent
                execEditorCommand("insertImage", arg: ["alt": alt, "src": relativePath])
            }
        }
    }

    private func makeRelativePath(to target: URL, fromBaseDir baseDir: String) -> String {
        guard !baseDir.isEmpty else { return target.path }
        let basePrefix = baseDir.hasSuffix("/") ? baseDir : baseDir + "/"
        if target.path.hasPrefix(basePrefix) {
            return String(target.path.dropFirst(basePrefix.count))
        }
        return target.path
    }

    // MARK: - Alerts & Window Closing
    private func confirmSaveOrDiscard(tab: EditorTab, completion: @escaping (Bool) -> Void) {
        guard tab.doc.isDirty else {
            completion(true)
            return
        }
        let alert = NSAlert()
        alert.messageText = "是否保存对“\(tab.doc.title)”的更改？"
        alert.informativeText = "如果不保存，未保存的修改将会丢失。"
        alert.addButton(withTitle: "保存")
        alert.addButton(withTitle: "不保存")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: window!) { [weak self] response in
            switch response {
            case .alertFirstButtonReturn:
                self?.saveDocument(targetTab: tab) { ok in
                    completion(ok)
                }
            case .alertSecondButtonReturn:
                tab.doc.isDirty = false
                if tab.doc.fileURL == nil {
                    self?.discardedUntitledIDs.insert(tab.id)
                }
                self?.pushTabsToWeb()
                completion(true)
            default:
                completion(false)
            }
        }
    }

    func confirmCloseAllDirtyTabs(completion: @escaping (Bool) -> Void) {
        let dirty = tabManager.dirtyTabs
        guard !dirty.isEmpty else {
            completion(true)
            return
        }

        var queue = dirty
        func nextPrompt() {
            guard !queue.isEmpty else {
                completion(true)
                return
            }
            let tab = queue.removeFirst()
            confirmSaveOrDiscard(tab: tab) { proceed in
                if proceed {
                    nextPrompt()
                } else {
                    completion(false)
                }
            }
        }
        nextPrompt()
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard !tabManager.dirtyTabs.isEmpty else {
            saveSessionNow()
            return true
        }
        snapshotActiveTab { [weak self] in
            guard let self else { return }
            self.confirmCloseAllDirtyTabs { [weak self] proceed in
                guard let self else { return }
                if proceed {
                    self.saveSessionNow()
                    self.window?.close()
                }
            }
        }
        return false
    }

    private func promptInput(title: String, message: String, defaultValue: String, onConfirm: @escaping (String) -> Void) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        field.stringValue = defaultValue
        alert.accessoryView = field
        alert.window.initialFirstResponder = field
        alert.beginSheetModal(for: window!) { response in
            if response == .alertFirstButtonReturn {
                onConfirm(field.stringValue)
            }
        }
    }

    private func showAlert(title: String, message: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        alert.beginSheetModal(for: window!, completionHandler: nil)
    }

    // MARK: - Settings & DeepSeek Translation Bridge
    private func pushSettingsToWeb() {
        let prefsJSON = jsonString(Preferences.shared.toDictionary())
        callJS("window.JuiceApp && window.JuiceApp.receiveSettings(\(prefsJSON));")
    }

    private func handleSaveSettings(_ payload: [String: Any]) {
        let prefs = Preferences.shared
        if let followSystem = payload["followSystemAppearance"] as? Bool {
            prefs.followSystemAppearance = followSystem
        }
        if let lightTheme = payload["preferredLightTheme"] as? String {
            prefs.preferredLightTheme = lightTheme
        }
        if let darkTheme = payload["preferredDarkTheme"] as? String {
            prefs.preferredDarkTheme = darkTheme
        }
        if let theme = payload["theme"] as? String {
            if !prefs.followSystemAppearance {
                prefs.recordThemeSelection(theme)
            }
        }
        let effective = prefs.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode)
        applyWindowAppearance(for: effective)
        MenuBuilder.updateThemeCheckmarks(activeTheme: effective, followSystem: prefs.followSystemAppearance)

        if let restoreSession = payload["restoreSession"] as? Bool {
            prefs.restoreSession = restoreSession
            if !restoreSession {
                sessionStore.clear()
            } else {
                scheduleSessionSave()
            }
        }
        if let zoom = payload["zoom"] as? Double {
            prefs.zoom = zoom
        }
        if let pageWidth = payload["pageWidth"] as? String {
            prefs.pageWidth = pageWidth
        }
        if let sidebarOpen = payload["sidebarOpen"] as? Bool {
            prefs.sidebarOpen = sidebarOpen
        }
        if let defaultReadOnly = payload["defaultReadOnly"] as? Bool {
            prefs.defaultReadOnly = defaultReadOnly
        }
        if let trans = payload["translation"] as? [String: Any] {
            if let clearKey = trans["clearApiKey"] as? Bool, clearKey {
                SecretStore.shared.deepSeekAPIKey = ""
            } else if let newKey = trans["apiKey"] as? String, !newKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                SecretStore.shared.deepSeekAPIKey = newKey
            }
            if let baseURL = trans["baseURL"] as? String {
                let clean = baseURL.trimmingCharacters(in: .whitespacesAndNewlines)
                prefs.translationBaseURL = clean.isEmpty ? "https://api.deepseek.com" : clean
            }
            if let model = trans["model"] as? String {
                let clean = model.trimmingCharacters(in: .whitespacesAndNewlines)
                prefs.translationModel = clean.isEmpty ? (prefs.translationCachedModels.first ?? "") : clean
            }
            if let targetLang = trans["targetLang"] as? String {
                prefs.translationTargetLang = targetLang
            }
            if let style = trans["style"] as? String {
                prefs.translationStyle = style
            }
            if let customPrompt = trans["customPrompt"] as? String {
                prefs.translationCustomPrompt = customPrompt
            }
            if let translateTables = trans["translateTables"] as? Bool {
                prefs.bilingualTranslateTables = translateTables
            }
        }
        if let ask = payload["ask"] as? [String: Any] {
            if let reuse = ask["reuseTranslationKey"] as? Bool {
                prefs.askReuseTranslationKey = reuse
            }
            if let clearKey = ask["clearApiKey"] as? Bool, clearKey {
                SecretStore.shared.askAPIKey = ""
            } else if let newKey = ask["apiKey"] as? String, !newKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                SecretStore.shared.askAPIKey = newKey
            }
            if let baseURL = ask["baseURL"] as? String {
                let clean = baseURL.trimmingCharacters(in: .whitespacesAndNewlines)
                prefs.askBaseURL = clean.isEmpty ? "https://api.deepseek.com" : clean
            }
            if let model = ask["model"] as? String {
                let clean = model.trimmingCharacters(in: .whitespacesAndNewlines)
                prefs.askModel = clean.isEmpty ? (prefs.askCachedModels.first ?? "") : clean
            }
            if let sysPrompt = ask["systemPrompt"] as? String {
                prefs.askSystemPrompt = sysPrompt
            }
            if let includeCtx = ask["includeContext"] as? Bool {
                prefs.askIncludeContext = includeCtx
            }
        }
        pushSettingsToWeb()
        callJS("window.JuiceApp && window.JuiceApp.applyPreferences(\(jsonString(prefs.toDictionary())));")
        execEditorCommand("showToast", arg: "设置已保存")
    }

    private func handleTestTranslation(_ payload: [String: Any]) {
        let apiKey = payload["apiKey"] as? String
        let baseURL = (payload["baseURL"] as? String) ?? Preferences.shared.translationBaseURL
        let model = (payload["model"] as? String) ?? Preferences.shared.translationModel
        Task { [weak self] in
            let res = await TranslationService.shared.testConnection(apiKey: apiKey, baseURL: baseURL, model: model)
            guard let self else { return }
            let out: [String: Any]
            switch res {
            case .success(let msg):
                out = ["ok": true, "message": msg]
            case .failure(let err):
                out = ["ok": false, "message": err.localizedDescription]
            }
            self.callJS("window.JuiceApp && window.JuiceApp.receiveTranslationTestResult(\(self.jsonString(out)));")
        }
    }

    private func handleTestAsk(_ payload: [String: Any]) {
        let apiKey = payload["apiKey"] as? String
        let reuse = payload["reuseTranslationKey"] as? Bool ?? Preferences.shared.askReuseTranslationKey
        let baseURL = (payload["baseURL"] as? String) ?? Preferences.shared.askBaseURL
        let model = (payload["model"] as? String) ?? Preferences.shared.askModel
        Task { [weak self] in
            let res = await TranslationService.shared.testConnection(
                apiKey: apiKey,
                baseURL: baseURL,
                model: model,
                fallbackToAskKey: true,
                reuseTranslationKey: reuse
            )
            guard let self else { return }
            let out: [String: Any]
            switch res {
            case .success(let msg):
                out = ["ok": true, "message": msg]
            case .failure(let err):
                out = ["ok": false, "message": err.localizedDescription]
            }
            self.callJS("window.JuiceApp && window.JuiceApp.receiveAskTestResult(\(self.jsonString(out)));")
        }
    }

    private func handleFetchModels(_ payload: [String: Any]) {
        let target = (payload["target"] as? String) ?? "translation"
        let apiKey = payload["apiKey"] as? String
        let reuse = payload["reuseTranslationKey"] as? Bool ?? Preferences.shared.askReuseTranslationKey
        let fallbackToAsk = (target == "ask")
        let baseURL = (payload["baseURL"] as? String)
            ?? (fallbackToAsk ? Preferences.shared.askBaseURL : Preferences.shared.translationBaseURL)

        Task { [weak self] in
            let res = await TranslationService.shared.fetchAvailableModels(
                apiKey: apiKey,
                baseURL: baseURL,
                fallbackToAskKey: fallbackToAsk,
                reuseTranslationKey: reuse
            )
            guard let self else { return }
            let out: [String: Any]
            switch res {
            case .success(let models):
                let prefs = Preferences.shared
                if fallbackToAsk {
                    prefs.askCachedModels = models
                    if (prefs.askModel.isEmpty || !models.contains(prefs.askModel)), let first = models.first {
                        prefs.askModel = first
                    }
                } else {
                    prefs.translationCachedModels = models
                    if (prefs.translationModel.isEmpty || !models.contains(prefs.translationModel)), let first = models.first {
                        prefs.translationModel = first
                    }
                    // If Ask shares the same endpoint/key, sync its saved list too
                    if prefs.askReuseTranslationKey && prefs.askBaseURL == baseURL {
                        prefs.askCachedModels = models
                        if (prefs.askModel.isEmpty || !models.contains(prefs.askModel)), let first = models.first {
                            prefs.askModel = first
                        }
                    }
                }
                out = ["ok": true, "target": target, "models": models]
            case .failure(let err):
                out = ["ok": false, "target": target, "message": err.localizedDescription]
            }
            self.callJS("window.JuiceApp && window.JuiceApp.receiveModelsList(\(self.jsonString(out)));")
        }
    }

    private func handleAskSelection(_ payload: [String: Any]) {
        guard let requestID = payload["requestID"] as? String,
              let selectedText = payload["selectedText"] as? String,
              let question = payload["question"] as? String else { return }
        let history = (payload["history"] as? [[String: String]]) ?? []
        let docTitle = (payload["docTitle"] as? String) ?? activeTab.doc.title
        let surrounding = payload["surroundingContext"] as? String

        TranslationService.shared.streamAskSelection(
            requestID: requestID,
            selectedText: selectedText,
            question: question,
            history: history,
            docTitle: docTitle,
            surroundingContext: surrounding,
            onDelta: { [weak self] contentDelta, reasoningDelta in
                guard let self else { return }
                let msg = self.jsonString([
                    "requestID": requestID,
                    "delta": contentDelta,
                    "reasoning": reasoningDelta
                ])
                self.callJS("window.JuiceApp && window.JuiceApp.onAskDelta(\(msg));")
            },
            onDone: { [weak self] finalContent, finalReasoning in
                guard let self else { return }
                let msg = self.jsonString([
                    "requestID": requestID,
                    "result": finalContent,
                    "reasoning": finalReasoning
                ])
                self.callJS("window.JuiceApp && window.JuiceApp.onAskDone(\(msg));")
            },
            onError: { [weak self] errMsg, needKey in
                guard let self else { return }
                let msg = self.jsonString([
                    "requestID": requestID,
                    "message": errMsg,
                    "needApiKey": needKey
                ])
                self.callJS("window.JuiceApp && window.JuiceApp.onAskError(\(msg));")
            }
        )
    }

    private func handleTranslateSelection(_ payload: [String: Any]) {
        guard let requestID = payload["requestID"] as? String,
              let text = payload["text"] as? String else { return }
        let targetLang = payload["targetLang"] as? String
        let bypassCache = payload["bypassCache"] as? Bool ?? false

        TranslationService.shared.streamTranslateSelection(
            requestID: requestID,
            text: text,
            targetLang: targetLang,
            bypassCache: bypassCache,
            onDelta: { [weak self] delta in
                guard let self else { return }
                let msg = self.jsonString(["requestID": requestID, "delta": delta])
                self.callJS("window.JuiceApp && window.JuiceApp.onSelectionTranslateDelta(\(msg));")
            },
            onDone: { [weak self] finalText in
                guard let self else { return }
                let msg = self.jsonString(["requestID": requestID, "result": finalText])
                self.callJS("window.JuiceApp && window.JuiceApp.onSelectionTranslateDone(\(msg));")
            },
            onError: { [weak self] errMsg, needKey in
                guard let self else { return }
                let msg = self.jsonString(["requestID": requestID, "message": errMsg, "needApiKey": needKey])
                self.callJS("window.JuiceApp && window.JuiceApp.onSelectionTranslateError(\(msg));")
            }
        )
    }

    private func handleTranslateBilingualBatch(_ payload: [String: Any]) {
        guard let batchID = payload["batchID"] as? String,
              let rawItems = payload["items"] as? [[String: Any]] else { return }
        let bypassCache = payload["bypassCache"] as? Bool ?? false
        let items: [TranslationBatchItem] = rawItems.compactMap { dict in
            guard let id = dict["id"] as? String, let text = dict["text"] as? String else { return nil }
            return TranslationBatchItem(id: id, text: text)
        }
        guard !items.isEmpty else { return }

        TranslationService.shared.translateBilingualBatch(
            batchID: batchID,
            items: items,
            bypassCache: bypassCache,
            onResults: { [weak self] map, isFinal in
                guard let self else { return }
                let msg = self.jsonString(["batchID": batchID, "results": map, "final": isFinal])
                self.callJS("window.JuiceApp && window.JuiceApp.onBilingualBatchResult(\(msg));")
            },
            onError: { [weak self] errMsg, needKey in
                guard let self else { return }
                let msg = self.jsonString(["batchID": batchID, "message": errMsg, "needApiKey": needKey])
                self.callJS("window.JuiceApp && window.JuiceApp.onBilingualBatchError(\(msg));")
            }
        )
    }

    // MARK: - Workspace Full-Text Search
    private func handleSearchWorkspace(_ payload: [String: Any]) {
        let requestId = (payload["requestId"] as? String) ?? ""
        let query = (payload["query"] as? String) ?? ""
        let caseSensitive = (payload["caseSensitive"] as? Bool) ?? false
        let isRegex = (payload["regex"] as? Bool) ?? false

        var overrides: [String: String] = [:]
        var extraFiles: [(name: String, path: String)] = []
        for tab in tabManager.tabs {
            guard let url = tab.doc.fileURL else { continue }
            extraFiles.append((name: tab.doc.title, path: url.path))
            if tab.doc.isDirty {
                overrides[url.standardizedFileURL.path] = tab.doc.content
            }
        }

        let rootURL = workspace.rootURL
        let finishSearch: () -> Void = { [weak self] in
            guard let self else { return }
            if let current = self.tabManager.activeTab, let url = current.doc.fileURL, current.doc.isDirty {
                overrides[url.standardizedFileURL.path] = current.doc.content
            }
            let overridesSnapshot = overrides
            let extraFilesSnapshot = extraFiles
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                let tempWS = WorkspaceModel(rootURL: rootURL)
                let res = tempWS.searchContent(
                    query: query,
                    caseSensitive: caseSensitive,
                    isRegex: isRegex,
                    openDirtyOverrides: overridesSnapshot,
                    extraOpenFiles: extraFilesSnapshot
                )
                let resultsPayload: [[String: Any]] = res.results.map { f in
                    [
                        "name": f.name,
                        "path": f.path,
                        "relativePath": f.relativePath,
                        "matches": f.matches.map { m in
                            [
                                "line": m.line,
                                "preview": m.preview,
                                "matchStart": m.matchStart,
                                "matchLength": m.matchLength
                            ]
                        }
                    ]
                }
                let dict: [String: Any] = [
                    "requestId": requestId,
                    "query": res.query,
                    "totalMatches": res.totalMatches,
                    "totalFiles": res.totalFiles,
                    "truncated": res.truncated,
                    "error": res.error ?? NSNull(),
                    "hasWorkspace": rootURL != nil,
                    "results": resultsPayload
                ]
                DispatchQueue.main.async { [weak self] in
                    guard let self else { return }
                    self.callJS("window.JuiceApp && window.JuiceApp.receiveWorkspaceSearchResults(\(self.jsonString(dict)));")
                }
            }
        }

        if let current = tabManager.activeTab, current.doc.fileURL != nil {
            snapshotActiveTab {
                finishSearch()
            }
        } else {
            finishSearch()
        }
    }

    // MARK: - Session Persistence & Draft Recovery
    func scheduleSessionSave(delay: TimeInterval = 0.8) {
        guard Preferences.shared.restoreSession else { return }
        sessionSaveWorkItem?.cancel()
        let item = DispatchWorkItem { [weak self] in
            self?.saveSessionNow()
        }
        sessionSaveWorkItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: item)
    }

    func saveSessionNow() {
        sessionSaveWorkItem?.cancel()
        sessionSaveWorkItem = nil
        guard Preferences.shared.restoreSession else {
            sessionStore.clear()
            return
        }
        let snapshot = SessionStore.buildSnapshot(from: tabManager, discardedUntitledIDs: discardedUntitledIDs)
        sessionStore.save(snapshot)
    }

    private func restoreSessionOrFallback(additionalFileURL: URL?) {
        let action: () -> Void = { [weak self] in
            guard let self else { return }
            var restoredDraft = false
            var targetActiveTabID: String?

            if let snapshot = self.sessionStore.load(), !snapshot.tabs.isEmpty {
                for (idx, entry) in snapshot.tabs.enumerated() {
                    if let filePath = entry.path {
                        let url = URL(fileURLWithPath: filePath)
                        guard FileManager.default.fileExists(atPath: url.path) else { continue }
                        do {
                            let loadedDoc = DocumentModel()
                            _ = try loadedDoc.load(from: url)
                            if entry.dirty, let draft = entry.draftContent {
                                loadedDoc.content = draft
                                loadedDoc.isDirty = true
                                restoredDraft = true
                            }
                            let (tab, _) = self.tabManager.openFileTab(url: url, loadedDoc: loadedDoc)
                            tab.scrollTop = entry.scrollTop
                            let tabID = tab.id
                            tab.doc.startWatching { [weak self] in
                                self?.handleExternalFileChange(forTabID: tabID)
                            }
                            if idx == snapshot.activeIndex {
                                targetActiveTabID = tab.id
                            }
                        } catch {}
                    } else if entry.dirty, let draft = entry.draftContent {
                        let tab = self.tabManager.newUntitledTab(content: draft, isWelcomePlaceholder: false)
                        tab.doc.isDirty = true
                        tab.scrollTop = entry.scrollTop
                        restoredDraft = true
                        if idx == snapshot.activeIndex {
                            targetActiveTabID = tab.id
                        }
                    }
                }
            }

            if let targetID = targetActiveTabID {
                _ = self.tabManager.selectTab(id: targetID)
            }

            if let extraURL = additionalFileURL {
                self.openFile(at: extraURL)
                if restoredDraft {
                    self.execEditorCommand("showToast", arg: "已自动恢复上次未保存的草稿")
                }
                return
            }

            if self.tabManager.tabs.isEmpty {
                self.loadWelcomeOrEmpty()
            } else {
                if self.workspace.rootURL == nil, let firstFile = self.tabManager.activeTab?.doc.fileURL {
                    self.workspace.setRoot(firstFile.deletingLastPathComponent())
                    self.pushWorkspaceToWeb()
                }
                self.pushActiveDocumentToWeb(restoreScroll: true)
                if restoredDraft {
                    self.execEditorCommand("showToast", arg: "已自动恢复上次未保存的草稿")
                }
            }
        }

        if isWebReady { action() } else { pendingLoads.append(action) }
    }
}
