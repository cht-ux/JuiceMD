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
    private let annotationStore = AnnotationStore()
    private var webView: JuiceWebView!
    private var sidebarBackingView: NSVisualEffectView?
    private var sidebarGlassView: NSView?
    private var sidebarWidthConstraint: NSLayoutConstraint!
    private var sidebarGlassWidthConstraint: NSLayoutConstraint?

    static var supportsLiquidGlass: Bool {
        if #available(macOS 26.0, *) {
            return true
        }
        return false
    }
    private var isWebReady = false
    private var pendingLoads: [() -> Void] = []
    private var sessionSaveWorkItem: DispatchWorkItem?
    private var autoSaveWorkItem: DispatchWorkItem?
    private var discardedUntitledIDs = Set<String>()
    private var pdfExportCompletion: ((Bool) -> Void)?
    private var activeContextMenuID: String = ""

    static let imageExtensions: Set<String> = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "tiff", "avif", "heic"]
    static let blockedExecutableExtensions: Set<String> = [
        "app", "exe", "bat", "cmd", "msi", "vbs", "vbe", "js", "jse", "wsf", "wsh",
        "ps1", "scr", "com", "hta", "sh", "command", "tool", "pkg", "dmg", "cpl"
    ]
    static let preferencesDidChangeNotification = Notification.Name("JuiceMDPreferencesDidChange")
    static var unifiedSessionSaver: (() -> Void)?
    static var settingsOpener: ((String) -> Void)?

    private var activeTab: EditorTab {
        if let current = tabManager.activeTab { return current }
        return tabManager.newUntitledTab()
    }

    init(initialFileURL: URL? = nil, initialFolderURL: URL? = nil, allowSessionRestore: Bool = true) {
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
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handlePreferencesChangedNotification(_:)),
            name: Self.preferencesDidChangeNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handlePreviewPreferencesNotification(_:)),
            name: SettingsWindowController.previewPreferencesNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleRevertPreviewNotification(_:)),
            name: SettingsWindowController.revertPreviewNotification,
            object: nil
        )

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

        if initialFolderURL != nil {
            loadWelcomeOrEmpty()
        } else if let file = initialFileURL {
            if allowSessionRestore && Preferences.shared.startupBehavior == "restore" {
                restoreSessionOrFallback(additionalFileURL: file)
            } else {
                openFile(at: file)
            }
        } else {
            switch Preferences.shared.startupBehavior {
            case "restore" where allowSessionRestore:
                restoreSessionOrFallback(additionalFileURL: nil)
            case "blank":
                let action: () -> Void = { [weak self] in
                    guard let self else { return }
                    _ = self.tabManager.newUntitledTab(content: "", isWelcomePlaceholder: false)
                    self.pushActiveDocumentToWeb()
                }
                if isWebReady { action() } else { pendingLoads.append(action) }
            default:
                loadWelcomeOrEmpty()
            }
        }
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) not implemented")
    }

    static func glassTintColor(for theme: String) -> NSColor {
        switch theme {
        case "newsprint":
            return NSColor(srgbRed: 0.95, green: 0.94, blue: 0.91, alpha: 0.36)
        case "gothic":
            return NSColor(srgbRed: 0.95, green: 0.96, blue: 0.97, alpha: 0.32)
        case "night":
            return NSColor(srgbRed: 0.18, green: 0.20, blue: 0.22, alpha: 0.36)
        case "carbon":
            return NSColor(srgbRed: 0.08, green: 0.09, blue: 0.11, alpha: 0.42)
        default:
            return NSColor(srgbRed: 0.98, green: 0.98, blue: 0.99, alpha: 0.30)
        }
    }

    private func setupWebView() {
        let bounds = window!.contentView!.bounds
        let container = NSView(frame: bounds)
        container.autoresizingMask = [.width, .height]

        let initialWidth = Preferences.shared.sidebarOpen ? CGFloat(Preferences.shared.sidebarWidth) : 0
        let bootTheme = Preferences.shared.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode)

        var backingView: NSVisualEffectView?
        var glassView: NSView?
        if #available(macOS 26.0, *) {
            // Flush edge-to-edge native Liquid Glass sidebar so there is no detached gap,
            // no cramped traffic lights, and gentle theme-matched tinting keeps text calm & legible.
            let glass = NSGlassEffectView(frame: NSRect(x: 0, y: 0, width: initialWidth, height: bounds.height))
            glass.style = .regular
            glass.cornerRadius = 0
            glass.tintColor = Self.glassTintColor(for: bootTheme)
            glass.contentView = NSView()
            glass.translatesAutoresizingMaskIntoConstraints = false
            glass.isHidden = !Preferences.shared.sidebarOpen
            glass.alphaValue = Preferences.shared.sidebarOpen ? 1 : 0
            container.addSubview(glass)
            glassView = glass
        } else {
            let backing = NSVisualEffectView(frame: NSRect(x: 0, y: 0, width: initialWidth, height: bounds.height))
            backing.material = .sidebar
            backing.blendingMode = .behindWindow
            backing.state = .active
            backing.translatesAutoresizingMaskIntoConstraints = false
            container.addSubview(backing)
            backingView = backing
        }
        self.sidebarBackingView = backingView
        self.sidebarGlassView = glassView

        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(LocalAssetSchemeHandler(), forURLScheme: LocalAssetSchemeHandler.scheme)
        config.userContentController.add(WeakScriptMessageProxy(self), name: "juicemd")
        let bootScript = WKUserScript(
            source: "window.__JUICE_BOOT__ = \(jsonString(["platform": "mac", "vibrancy": true, "liquidGlass": Self.supportsLiquidGlass, "theme": bootTheme]));",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        config.userContentController.addUserScript(bootScript)
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        config.preferences.shouldPrintBackgrounds = true

        let view = JuiceWebView(frame: bounds, configuration: config)
        view.translatesAutoresizingMaskIntoConstraints = false
        view.navigationDelegate = self
        view.setValue(false, forKey: "drawsBackground")
        view.underPageBackgroundColor = .clear
        view.onDropURLs = { [weak self] urls in
            self?.handleDroppedURLs(urls)
        }
        self.webView = view
        container.addSubview(view)

        var constraints: [NSLayoutConstraint] = [
            view.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            view.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            view.topAnchor.constraint(equalTo: container.topAnchor),
            view.bottomAnchor.constraint(equalTo: container.bottomAnchor)
        ]
        if let glass = glassView {
            let glassWidthConstraint = glass.widthAnchor.constraint(equalToConstant: initialWidth)
            self.sidebarGlassWidthConstraint = glassWidthConstraint
            constraints.append(contentsOf: [
                glass.leadingAnchor.constraint(equalTo: container.leadingAnchor),
                glass.topAnchor.constraint(equalTo: container.topAnchor),
                glass.bottomAnchor.constraint(equalTo: container.bottomAnchor),
                glassWidthConstraint
            ])
        }
        if let backing = backingView {
            let widthConstraint = backing.widthAnchor.constraint(equalToConstant: initialWidth)
            self.sidebarWidthConstraint = widthConstraint
            constraints.append(contentsOf: [
                backing.leadingAnchor.constraint(equalTo: container.leadingAnchor),
                backing.topAnchor.constraint(equalTo: container.topAnchor),
                backing.bottomAnchor.constraint(equalTo: container.bottomAnchor),
                widthConstraint
            ])
        }
        NSLayoutConstraint.activate(constraints)

        window?.isOpaque = false
        window?.backgroundColor = .clear
        window?.hasShadow = true
        window?.contentView = container

        if let resDir = ResourceLocator.webResourcesDirectory() {
            let htmlURL = resDir.appendingPathComponent("editor.html")
            view.loadFileURL(htmlURL, allowingReadAccessTo: resDir)
        } else {
            view.loadHTMLString("<html><body style='font-family:-apple-system;padding:40px;'><h2>JuiceMD 资源加载失败</h2><p>未找到 WebResources/editor.html</p></body></html>", baseURL: nil)
        }
    }

    private func updateSidebarVibrancy(open: Bool, width: Int, animated: Bool) {
        let target = open ? CGFloat(max(180, min(460, width))) : 0
        if let glassConstraint = sidebarGlassWidthConstraint {
            if abs(glassConstraint.constant - target) < 0.5 && (sidebarGlassView?.isHidden == !open) { return }
        } else if let constraint = sidebarWidthConstraint {
            if abs(constraint.constant - target) < 0.5 { return }
        } else {
            return
        }
        if open {
            sidebarGlassView?.isHidden = false
        }
        if animated {
            NSAnimationContext.runAnimationGroup({ ctx in
                ctx.duration = 0.16
                ctx.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
                sidebarWidthConstraint?.animator().constant = target
                sidebarGlassWidthConstraint?.animator().constant = target
                sidebarGlassView?.animator().alphaValue = open ? 1 : 0
            }, completionHandler: { [weak self] in
                Task { @MainActor in
                    guard let self else { return }
                    if !open && (self.sidebarGlassWidthConstraint?.constant ?? 0) < 0.5 {
                        self.sidebarGlassView?.isHidden = true
                    }
                }
            })
        } else {
            sidebarWidthConstraint?.constant = target
            sidebarGlassWidthConstraint?.constant = target
            sidebarGlassView?.alphaValue = open ? 1 : 0
            sidebarGlassView?.isHidden = !open
        }
    }

    private func applyWindowAppearance(for theme: String) {
        let isDark = (theme == "night" || theme == "carbon")
        window?.appearance = NSAppearance(named: isDark ? .darkAqua : .aqua)
        window?.isOpaque = false
        window?.backgroundColor = .clear
        window?.hasShadow = true
        if #available(macOS 26.0, *), let glass = sidebarGlassView as? NSGlassEffectView {
            glass.tintColor = Self.glassTintColor(for: theme)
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

    @objc private func handlePreferencesChangedNotification(_ note: Notification) {
        if (note.object as? MainWindowController) === self { return }
        applySettingsFromSharedPreferences()
    }

    @objc private func handlePreviewPreferencesNotification(_ note: Notification) {
        guard let prefs = note.userInfo?["prefs"] as? [String: Any] else { return }
        if let theme = prefs["theme"] as? String {
            applyWindowAppearance(for: theme)
        }
        callJS("window.JuiceApp && window.JuiceApp.previewPreferences(\(jsonString(prefs)));")
    }

    @objc private func handleRevertPreviewNotification(_ note: Notification) {
        applySettingsFromSharedPreferences()
    }

    private func applySettingsFromSharedPreferences() {
        let prefs = Preferences.shared
        let resolved = prefs.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode)
        applyWindowAppearance(for: resolved)
        updateSidebarVibrancy(open: prefs.sidebarOpen, width: prefs.sidebarWidth, animated: false)
        pushSettingsToWeb()
        callJS("window.JuiceApp && window.JuiceApp.applyPreferences(\(jsonString(prefs.toDictionary())));")
    }

    func buildSessionSnapshot() -> SessionSnapshot {
        SessionStore.buildSnapshot(from: tabManager, discardedUntitledIDs: discardedUntitledIDs)
    }

    func snapshotActiveTabForTermination(completion: @escaping () -> Void) {
        snapshotActiveTab(completion: completion)
    }

    private func snapshotActiveTab(completion: @escaping () -> Void) {
        guard isWebReady, let current = tabManager.activeTab else {
            completion()
            return
        }
        let expectedID = current.id
        webView.evaluateJavaScript("window.JuiceApp ? window.JuiceApp.getTabSnapshot() : null") { [weak self] result, _ in
            guard let self else {
                completion()
                return
            }
            if self.tabManager.activeTabID == expectedID, let dict = result as? [String: Any] {
                let jsDirty = (dict["dirty"] as? Bool) ?? false
                if jsDirty, let text = dict["content"] as? String {
                    let normNew = text.replacingOccurrences(of: "\r\n", with: "\n")
                    let normOld = current.doc.content.replacingOccurrences(of: "\r\n", with: "\n")
                    if normNew != normOld {
                        current.doc.content = text
                        if !current.doc.isDirty && !current.isWelcomePlaceholder {
                            current.doc.isDirty = true
                        }
                    }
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
            callJS("window.JuiceApp && window.JuiceApp.setPlatformCapabilities(\(jsonString(["vibrancy": true, "liquidGlass": Self.supportsLiquidGlass])));")
            callJS("window.JuiceApp && window.JuiceApp.applyPreferences(\(prefsJSON));")
            updateSidebarVibrancy(open: Preferences.shared.sidebarOpen, width: Preferences.shared.sidebarWidth, animated: false)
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
                scheduleAutoSaveIfNeeded()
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
                updateSidebarVibrancy(open: open, width: Preferences.shared.sidebarWidth, animated: true)
            }

        case "sidebarWidthChanged":
            if let w = payload["width"] as? Int {
                let isLive = (payload["live"] as? Bool) ?? false
                if !isLive {
                    Preferences.shared.sidebarWidth = w
                }
                updateSidebarVibrancy(open: Preferences.shared.sidebarOpen, width: w, animated: false)
            }

        case "showContextMenu":
            handleShowContextMenu(payload)

        case "openSettingsWindow":
            let tab = (payload["tab"] as? String) ?? "general"
            if let opener = Self.settingsOpener {
                opener(tab)
            }

        case "openInSplit":
            if let path = payload["path"] as? String {
                handleOpenInSplit(path: path)
            }

        case "openTabInSplit":
            if let tabId = payload["tabId"] as? String {
                handleOpenTabInSplit(tabId: tabId)
            }

        case "swapSplitWithActive":
            handleSwapSplitWithActive(payload)

        case "saveSplitDocument":
            handleSaveSplitDocument(payload)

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

        case "savePastedImage":
            handleSavePastedImage(payload)

        case "exportSettingsConfig":
            handleExportSettingsConfig()

        case "importSettingsConfig":
            handleImportSettingsConfig()

        case "openDataDirectory":
            handleOpenDataDirectory()

        case "resetPreferences":
            handleResetPreferences()

        case "checkForUpdates":
            checkForUpdates(silentIfLatest: false, showModal: false)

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

        case "checkLocalProviders":
            Task { [weak self] in
                let info = await TranslationService.shared.checkLocalProviders()
                guard let self else { return }
                self.callJS("window.JuiceApp && window.JuiceApp.receiveLocalProviders(\(self.jsonString(info)));")
            }

        case "getAnnotations":
            if let docKey = payload["docKey"] as? String {
                pushAnnotations(for: docKey)
            }

        case "saveAnnotation":
            handleSaveAnnotation(payload)

        case "deleteAnnotation":
            if let id = payload["id"] as? String, let docKey = payload["docKey"] as? String {
                let updated = annotationStore.delete(id: id, docKey: docKey)
                pushAnnotationsList(updated, docKey: docKey)
            }

        case "exportAnnotationsTab":
            let content = (payload["content"] as? String) ?? ""
            let title = (payload["title"] as? String) ?? "阅读批注.md"
            openStdinDocument(content: content, title: title)

        case "peekLocalMarkdown":
            handlePeekLocalMarkdown(payload)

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
        let applyReload: () -> Void = { [weak self] in
            guard let self else { return }
            if (try? tab.doc.load(from: url)) != nil {
                if tab.id == self.tabManager.activeTabID {
                    self.pushActiveDocumentToWeb(restoreScroll: true)
                    self.execEditorCommand("showToast", arg: "已同步外部修改")
                }
            }
        }
        if Preferences.shared.externalChangeBehavior == "prompt", let win = window {
            let alert = NSAlert()
            alert.messageText = "“\(tab.doc.title)”已被外部程序修改"
            alert.informativeText = "是否重新加载磁盘上的最新内容？"
            alert.addButton(withTitle: "重新加载")
            alert.addButton(withTitle: "忽略")
            alert.beginSheetModal(for: win) { resp in
                if resp == .alertFirstButtonReturn {
                    applyReload()
                }
            }
        } else {
            applyReload()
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
        let expectedID = tab.id
        let isActive = (expectedID == tabManager.activeTabID)

        let proceedWithText: (String) -> Void = { [weak self] rawText in
            guard let self else { return }
            var currentText = rawText
            tab.doc.content = currentText

            if !forceSaveAs, let existingURL = tab.doc.fileURL {
                do {
                    _ = try tab.doc.save(content: currentText, to: existingURL, lineEnding: Preferences.shared.lineEnding)
                    tab.isWelcomePlaceholder = false
                    self.notifySaved(tab: tab, url: existingURL, silent: false)
                    completion?(true)
                } catch {
                    self.showAlert(title: "保存失败", message: error.localizedDescription)
                    completion?(false)
                }
                return
            }

            let panel = NSSavePanel()
            let ext = Preferences.shared.defaultFileExtension
            let lowTitle = tab.doc.title.lowercased()
            panel.nameFieldStringValue = (lowTitle.hasSuffix(".md") || lowTitle.hasSuffix(".markdown"))
                ? tab.doc.title
                : "\(tab.doc.title)\(ext)"
            panel.allowedContentTypes = [UTType(filenameExtension: ext.trimmingCharacters(in: CharacterSet(charactersIn: "."))) ?? .plainText]
            if let root = self.workspace.rootURL {
                panel.directoryURL = root
            }
            panel.beginSheetModal(for: self.window!) { [weak self] resp in
                guard let self, resp == .OK, let dest = panel.url else {
                    completion?(false)
                    return
                }
                let relocated = MediaExportUtils.relocateStagedImagesInMarkdown(
                    currentText,
                    stagedDir: MediaExportUtils.defaultUnsavedStagingDirectory(),
                    destDocURL: dest,
                    action: Preferences.shared.imageInsertAction,
                    customFolder: Preferences.shared.imageCustomFolder,
                    encodePath: Preferences.shared.encodeImagePath
                )
                let didRelocate = (relocated != currentText)
                currentText = relocated
                do {
                    _ = try tab.doc.save(content: currentText, to: dest, lineEnding: Preferences.shared.lineEnding)
                    tab.isWelcomePlaceholder = false
                    Preferences.shared.addRecentFile(dest.path)
                    let tabID = tab.id
                    tab.doc.startWatching { [weak self] in
                        self?.handleExternalFileChange(forTabID: tabID)
                    }
                    self.notifySaved(tab: tab, url: dest, silent: false)
                    if didRelocate && tab.id == self.tabManager.activeTabID {
                        self.pushActiveDocumentToWeb(restoreScroll: true)
                    }
                    self.pushWorkspaceToWeb()
                    completion?(true)
                } catch {
                    self.showAlert(title: "保存失败", message: error.localizedDescription)
                    completion?(false)
                }
            }
        }

        if isActive && isWebReady && targetTab == nil {
            webView.evaluateJavaScript("window.JuiceApp ? window.JuiceApp.getSaveTarget() : { target: 'primary' }") { [weak self] targetRes, _ in
                guard let self else {
                    completion?(false)
                    return
                }
                if !forceSaveAs,
                   let dict = targetRes as? [String: Any],
                   (dict["target"] as? String) == "split",
                   let splitPath = dict["path"] as? String,
                   let splitContent = dict["content"] as? String {
                    let ok = self.writeSplitDocument(path: splitPath, content: splitContent, silent: false)
                    completion?(ok)
                    return
                }
                self.webView.evaluateJavaScript("window.JuiceApp ? window.JuiceApp.getContent() : ''") { [weak self] result, _ in
                    guard let self else {
                        completion?(false)
                        return
                    }
                    let text = (self.tabManager.activeTabID == expectedID ? (result as? String) : nil) ?? tab.doc.content
                    proceedWithText(text)
                }
            }
        } else if isActive && isWebReady {
            webView.evaluateJavaScript("window.JuiceApp ? window.JuiceApp.getContent() : ''") { [weak self] result, _ in
                guard let self else {
                    completion?(false)
                    return
                }
                let text = (self.tabManager.activeTabID == expectedID ? (result as? String) : nil) ?? tab.doc.content
                proceedWithText(text)
            }
        } else {
            proceedWithText(tab.doc.content)
        }
    }

    // MARK: - Stdin / CLI / Native Context Menu / Split View
    func openStdinDocument(content: String, title: String?) {
        let action: () -> Void = { [weak self] in
            guard let self else { return }
            let tab = self.tabManager.newUntitledTab(content: content, isWelcomePlaceholder: false)
            if let customTitle = title, !customTitle.isEmpty {
                tab.doc.customTitle = customTitle
            }
            tab.doc.isDirty = !content.isEmpty
            self.pushActiveDocumentToWeb()
            self.execEditorCommand("showToast", arg: "已从终端标准输入打开")
            self.scheduleSessionSave()
        }
        if isWebReady { action() } else { pendingLoads.append(action) }
    }

    private func handleOpenInSplit(path: String) {
        let url = URL(fileURLWithPath: path)
        guard FileManager.default.fileExists(atPath: url.path) else {
            execEditorCommand("showToast", arg: "文件不存在")
            return
        }
        // If this file is already open as a tab, reuse its live buffer (preserving unsaved edits!)
        if let openTab = tabManager.tab(forFileURL: url) {
            handleOpenTabInSplit(tabId: openTab.id)
            return
        }
        do {
            let doc = DocumentModel()
            let content = try doc.load(from: url)
            let payload: [String: Any] = [
                "path": url.path,
                "baseDir": doc.baseDirectoryPath,
                "title": doc.title,
                "content": content,
                "dirty": false,
                "mode": "preview"
            ]
            callJS("window.JuiceApp && window.JuiceApp.openSecondaryDocument(\(jsonString(payload)));")
        } catch {
            showAlert(title: "无法在分屏中打开文件", message: error.localizedDescription)
        }
    }

    private func handleOpenTabInSplit(tabId: String) {
        guard let target = tabManager.tab(withID: tabId) else { return }
        let sendTabPayload: (EditorTab) -> Void = { [weak self] tab in
            guard let self else { return }
            let payload: [String: Any] = [
                "tabId": tab.id,
                "path": tab.doc.fileURL?.path ?? NSNull(),
                "baseDir": tab.doc.baseDirectoryPath,
                "title": tab.doc.title,
                "content": tab.doc.content,
                "dirty": tab.doc.isDirty,
                "mode": "preview"
            ]
            self.callJS("window.JuiceApp && window.JuiceApp.openSecondaryDocument(\(self.jsonString(payload)));")
        }

        if tabId == tabManager.activeTabID {
            snapshotActiveTab { [weak self] in
                guard let self else { return }
                let other = self.tabManager.tabs.first(where: { $0.id != tabId })
                if let neighbor = other {
                    self.tabManager.selectTab(id: neighbor.id)
                    self.pushActiveDocumentToWeb(restoreScroll: true)
                    sendTabPayload(target)
                } else {
                    self.callJS("window.JuiceApp && window.JuiceApp.openSyncedSplit();")
                }
            }
        } else {
            sendTabPayload(target)
        }
    }

    private func handleSwapSplitWithActive(_ payload: [String: Any]) {
        guard let current = tabManager.activeTab else { return }
        let rightTabId = payload["tabId"] as? String
        let rightPath = payload["path"] as? String
        snapshotActiveTab { [weak self] in
            guard let self else { return }
            let newRightPayload: [String: Any] = [
                "tabId": current.id,
                "path": current.doc.fileURL?.path ?? NSNull(),
                "baseDir": current.doc.baseDirectoryPath,
                "title": current.doc.title,
                "content": current.doc.content,
                "dirty": current.doc.isDirty,
                "mode": "preview"
            ]
            if let rId = rightTabId, let rTab = self.tabManager.tab(withID: rId) {
                if let content = payload["content"] as? String, (payload["dirty"] as? Bool) == true {
                    rTab.doc.content = content
                    rTab.doc.isDirty = true
                }
                self.tabManager.selectTab(id: rTab.id)
                self.pushActiveDocumentToWeb(restoreScroll: true)
                self.callJS("window.JuiceApp && window.JuiceApp.openSecondaryDocument(\(self.jsonString(newRightPayload)));")
            } else if let rPath = rightPath, !rPath.isEmpty {
                self.openFile(at: URL(fileURLWithPath: rPath))
                self.callJS("window.JuiceApp && window.JuiceApp.openSecondaryDocument(\(self.jsonString(newRightPayload)));")
            }
        }
    }

    @discardableResult
    private func writeSplitDocument(path: String, content: String, silent: Bool) -> Bool {
        let url = URL(fileURLWithPath: path)
        do {
            let doc = DocumentModel(fileURL: url)
            _ = try doc.save(content: content, to: url, lineEnding: Preferences.shared.lineEnding)
            let payload: [String: Any] = ["path": url.path, "silent": silent]
            callJS("window.JuiceApp && window.JuiceApp.markSplitSaved(\(jsonString(payload)));")
            return true
        } catch {
            showAlert(title: "保存分屏文档失败", message: error.localizedDescription)
            return false
        }
    }

    private func handleSaveSplitDocument(_ payload: [String: Any]) {
        let silent = (payload["silent"] as? Bool) ?? false
        guard let content = payload["content"] as? String else { return }
        if let tabId = payload["tabId"] as? String, let tab = tabManager.tab(withID: tabId) {
            tab.doc.content = content
            if let existingURL = tab.doc.fileURL {
                if writeSplitDocument(path: existingURL.path, content: content, silent: silent) {
                    tab.doc.isDirty = false
                    pushTabsToWeb()
                }
            } else {
                tab.doc.isDirty = true
                pushTabsToWeb()
                scheduleSessionSave()
            }
            return
        }
        guard let path = payload["path"] as? String else { return }
        writeSplitDocument(path: path, content: content, silent: silent)
    }

    private func handleShowContextMenu(_ payload: [String: Any]) {
        guard let menuId = payload["menuId"] as? String,
              let rawItems = payload["items"] as? [[String: Any]],
              let view = self.webView else { return }
        activeContextMenuID = menuId
        let meta = payload["meta"] as? [String: Any] ?? [:]

        let menu = NSMenu()
        menu.autoenablesItems = false
        for raw in rawItems {
            let type = (raw["type"] as? String) ?? "normal"
            if type == "separator" {
                menu.addItem(.separator())
                continue
            }
            let title = (raw["label"] as? String) ?? ""
            let itemId = (raw["id"] as? String) ?? ""
            let enabled = (raw["enabled"] as? Bool) ?? true
            let checked = (raw["checked"] as? Bool) ?? false
            let item = NSMenuItem(title: title, action: #selector(handleNativeContextMenuItem(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = ["menuId": menuId, "itemId": itemId]
            item.isEnabled = enabled
            item.state = checked ? .on : .off
            if let symbol = Self.sfSymbolName(for: title) {
                item.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
            }
            menu.addItem(item)
        }

        // Native macOS Dictionary Lookup & System Share Sheet additions
        let selectedText = ((meta["selectedText"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let filePath = ((meta["filePath"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !selectedText.isEmpty || !filePath.isEmpty {
            menu.addItem(.separator())
        }
        if !selectedText.isEmpty {
            let short = selectedText.count > 18 ? String(selectedText.prefix(18)) + "…" : selectedText
            let lookupItem = NSMenuItem(title: "在词典中查询“\(short)”", action: #selector(handleNativeLookup(_:)), keyEquivalent: "")
            lookupItem.target = self
            lookupItem.representedObject = selectedText
            lookupItem.image = NSImage(systemSymbolName: "book", accessibilityDescription: nil)
            menu.addItem(lookupItem)

            let shareItem = NSMenuItem(title: "共享选中文本…", action: #selector(handleNativeShare(_:)), keyEquivalent: "")
            shareItem.target = self
            shareItem.representedObject = [selectedText]
            shareItem.image = NSImage(systemSymbolName: "square.and.arrow.up", accessibilityDescription: nil)
            menu.addItem(shareItem)
        } else if !filePath.isEmpty, FileManager.default.fileExists(atPath: filePath) {
            let shareItem = NSMenuItem(title: "共享文件…", action: #selector(handleNativeShare(_:)), keyEquivalent: "")
            shareItem.target = self
            shareItem.representedObject = [URL(fileURLWithPath: filePath)]
            shareItem.image = NSImage(systemSymbolName: "square.and.arrow.up", accessibilityDescription: nil)
            menu.addItem(shareItem)
        }

        let x = CGFloat((payload["x"] as? NSNumber)?.doubleValue ?? 0)
        let y = CGFloat((payload["y"] as? NSNumber)?.doubleValue ?? 0)
        let pointInView = NSPoint(x: x, y: view.isFlipped ? y : (view.bounds.height - y))
        menu.popUp(positioning: nil, at: pointInView, in: view)
    }

    private static func sfSymbolName(for title: String) -> String? {
        if title.contains("翻译") { return "character.bubble" }
        if title.contains("AI 询问") { return "sparkles" }
        if title.contains("分屏") { return "rectangle.split.2x1" }
        if title.contains("访达") { return "folder" }
        if title.contains("废纸篓") { return "trash" }
        if title.contains("重命名") { return "pencil" }
        if title.contains("复制") { return "doc.on.doc" }
        if title.contains("剪切") { return "scissors" }
        if title.contains("粘贴") { return "doc.on.clipboard" }
        if title.contains("查找") { return "magnifyingglass" }
        if title.contains("放大预览") { return "arrow.up.left.and.arrow.down.right" }
        return nil
    }

    @objc private func handleNativeContextMenuItem(_ sender: NSMenuItem) {
        guard let info = sender.representedObject as? [String: String],
              let menuId = info["menuId"],
              let itemId = info["itemId"],
              menuId == activeContextMenuID else { return }
        let payload = jsonString(["menuId": menuId, "itemId": itemId])
        callJS("window.JuiceApp && window.JuiceApp.onContextMenuSelect(\(payload));")
    }

    @objc private func handleNativeLookup(_ sender: NSMenuItem) {
        guard let term = sender.representedObject as? String,
              let encoded = term.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "dict://\(encoded)") else { return }
        NSWorkspace.shared.open(url)
    }

    @objc private func handleNativeShare(_ sender: NSMenuItem) {
        guard let items = sender.representedObject as? [Any], !items.isEmpty, let view = webView else { return }
        let picker = NSSharingServicePicker(items: items)
        let loc = view.convert(window?.mouseLocationOutsideOfEventStream ?? NSPoint(x: view.bounds.midX, y: view.bounds.midY), from: nil)
        picker.show(relativeTo: NSRect(x: loc.x, y: loc.y, width: 1, height: 1), of: view, preferredEdge: .minY)
    }

    private func notifySaved(tab: EditorTab, url: URL, silent: Bool = false) {
        if tab.id == tabManager.activeTabID {
            window?.title = url.lastPathComponent
            let payload: [String: Any] = [
                "tabId": tab.id,
                "path": url.path,
                "baseDir": url.deletingLastPathComponent().path,
                "title": url.lastPathComponent,
                "silent": silent
            ]
            callJS("window.JuiceApp && window.JuiceApp.markSaved(\(jsonString(payload)));")
        }
        pushTabsToWeb()
        scheduleSessionSave()
    }

    // MARK: - Export PDF, Export HTML & Print
    private func configuredPrintInfo(baseDict: [NSPrintInfo.AttributeKey: Any] = [:]) -> NSPrintInfo {
        let dict = NSMutableDictionary(dictionary: NSPrintInfo.shared.dictionary())
        for (k, v) in baseDict { dict[k] = v }
        let printInfo = NSPrintInfo(dictionary: (dict as? [NSPrintInfo.AttributeKey: Any]) ?? [:])
        let marginPt: CGFloat = switch Preferences.shared.pdfMargin {
        case "narrow": 18
        case "wide": 54
        default: 36
        }
        printInfo.topMargin = marginPt
        printInfo.bottomMargin = marginPt
        printInfo.leftMargin = marginPt
        printInfo.rightMargin = marginPt
        printInfo.isHorizontallyCentered = false
        printInfo.isVerticallyCentered = false
        if Preferences.shared.pdfPageSize == "Letter" {
            printInfo.paperSize = NSSize(width: 612, height: 792)
        } else {
            printInfo.paperSize = NSSize(width: 595.28, height: 841.89)
        }
        return printInfo
    }

    func exportPDF() {
        let panel = NSSavePanel()
        let stem = (activeTab.doc.title as NSString).deletingPathExtension
        panel.nameFieldStringValue = "\(stem).pdf"
        panel.allowedContentTypes = [.pdf]
        panel.beginSheetModal(for: window!) { [weak self] resp in
            guard let self, resp == .OK, let dest = panel.url, self.window != nil else { return }
            let prepOpts: [String: Any] = [
                "forceLightTheme": Preferences.shared.pdfForceLightTheme,
                "lightTheme": Preferences.shared.preferredLightTheme
            ]
            self.webView.evaluateJavaScript("window.JuiceApp ? (window.JuiceApp.prepareForPrint(\(self.jsonString(prepOpts))), window.JuiceApp.getExportHeadings()) : []") { [weak self] result, _ in
                guard let self, let win = self.window else { return }
                let headingDicts = (result as? [[String: Any]]) ?? []
                let headings = PDFOutlineBuilder.parseHeadings(from: headingDicts)
                let printInfo = self.configuredPrintInfo(baseDict: [
                    .jobDisposition: NSPrintInfo.JobDisposition.save,
                    .jobSavingURL: dest
                ])

                self.pdfExportCompletion = { [weak self] success in
                    guard let self else { return }
                    self.callJS("window.JuiceApp && window.JuiceApp.finishPrint();")
                    if success {
                        let bookmarkCount = PDFOutlineBuilder.injectOutline(into: dest, headings: headings)
                        let msg = bookmarkCount > 0 ? "已导出 PDF（含 \(bookmarkCount) 个目录书签）" : "已导出 PDF"
                        self.execEditorCommand("showToast", arg: msg)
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
            guard let self, var html = result as? String, !html.isEmpty else { return }
            if Preferences.shared.htmlEmbedImages {
                html = MediaExportUtils.embedLocalImagesInHTML(html, baseDir: self.activeTab.doc.baseDirectoryPath)
            }
            let finalHTML = html
            let panel = NSSavePanel()
            let stem = (self.activeTab.doc.title as NSString).deletingPathExtension
            panel.nameFieldStringValue = "\(stem).html"
            panel.allowedContentTypes = [.html]
            panel.beginSheetModal(for: self.window!) { resp in
                guard resp == .OK, let dest = panel.url else { return }
                do {
                    try finalHTML.write(to: dest, atomically: true, encoding: .utf8)
                    self.execEditorCommand("showToast", arg: "已导出 HTML")
                } catch {
                    self.showAlert(title: "导出 HTML 失败", message: error.localizedDescription)
                }
            }
        }
    }

    func printDocument() {
        let prepOpts: [String: Any] = [
            "forceLightTheme": Preferences.shared.pdfForceLightTheme,
            "lightTheme": Preferences.shared.preferredLightTheme
        ]
        webView.evaluateJavaScript("window.JuiceApp ? window.JuiceApp.prepareForPrint(\(jsonString(prepOpts))) : true") { [weak self] _, _ in
            guard let self, let win = self.window else { return }
            let printInfo = self.configuredPrintInfo()
            self.pdfExportCompletion = { [weak self] _ in
                self?.callJS("window.JuiceApp && window.JuiceApp.finishPrint();")
            }
            let op = self.webView.printOperation(with: printInfo)
            op.showsPrintPanel = true
            op.showsProgressPanel = true
            op.runModal(for: win, delegate: self, didRun: #selector(self.pdfPrintOperationDidRun(_:success:contextInfo:)), contextInfo: nil)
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
        let defaultName = "新文档\(Preferences.shared.defaultFileExtension)"
        promptInput(title: "新建 Markdown 文件", message: "将在 \(targetDir.lastPathComponent) 中创建文件：", defaultValue: defaultName) { [weak self] name in
            guard let self else { return }
            do {
                let created = try WorkspaceModel.createMarkdownFile(
                    in: targetDir,
                    name: name,
                    defaultExtension: Preferences.shared.defaultFileExtension
                )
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
            self.snapshotActiveTab { [weak self] in
                guard let self else { return }
                do {
                    let renamed = try WorkspaceModel.renameItem(at: url, newName: newName)
                    self.annotationStore.remapPaths(from: url.path, to: renamed.path)
                    let affected = self.tabManager.remapPaths(from: url, to: renamed)
                    for tab in affected {
                        let tabID = tab.id
                        tab.doc.startWatching { [weak self] in
                            self?.handleExternalFileChange(forTabID: tabID)
                        }
                        if tab.id == self.tabManager.activeTabID, let newURL = tab.doc.fileURL {
                            self.window?.title = newURL.lastPathComponent
                            let meta: [String: Any] = [
                                "tabId": tab.id,
                                "path": newURL.path,
                                "baseDir": newURL.deletingLastPathComponent().path,
                                "title": newURL.lastPathComponent
                            ]
                            self.callJS("window.JuiceApp && window.JuiceApp.updateDocumentMeta(\(self.jsonString(meta)));")
                        }
                    }
                    self.pushTabsToWeb()
                    self.pushWorkspaceToWeb()
                    self.scheduleSessionSave()
                } catch {
                    self.showAlert(title: "重命名失败", message: error.localizedDescription)
                }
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
            } else if Self.blockedExecutableExtensions.contains(local.pathExtension.lowercased()) {
                execEditorCommand("showToast", arg: "出于安全限制，已阻止直接运行本地可执行程序")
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
                guard activeTab.doc.fileURL != nil else {
                    execEditorCommand("insertImage", arg: [
                        "alt": url.deletingPathExtension().lastPathComponent,
                        "src": MediaExportUtils.formatAssetPath(url.path, encodePath: Preferences.shared.encodeImagePath)
                    ])
                    continue
                }
                let baseDir = activeTab.doc.baseDirectoryPath
                do {
                    let relativePath = try MediaExportUtils.copyOrReferenceImage(
                        sourceURL: url,
                        docBaseDir: baseDir,
                        docTitle: activeTab.doc.title,
                        action: Preferences.shared.imageInsertAction,
                        customFolder: Preferences.shared.imageCustomFolder,
                        encodePath: Preferences.shared.encodeImagePath
                    )
                    let alt = url.deletingPathExtension().lastPathComponent
                    execEditorCommand("insertImage", arg: ["alt": alt, "src": relativePath])
                    if Preferences.shared.imageInsertAction.hasPrefix("copy_") {
                        pushWorkspaceToWeb()
                    }
                } catch {
                    showAlert(title: "插入图片失败", message: error.localizedDescription)
                }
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

    func windowDidResignKey(_ notification: Notification) {
        flushAutoSaveNow()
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

        if let startup = payload["startupBehavior"] as? String {
            prefs.startupBehavior = startup
        } else if let restoreSession = payload["restoreSession"] as? Bool {
            prefs.restoreSession = restoreSession
            prefs.startupBehavior = restoreSession ? "restore" : "welcome"
        }
        if prefs.startupBehavior != "restore" {
            sessionStore.clear()
        } else {
            scheduleSessionSave()
        }

        if let v = payload["autoSave"] as? Bool { prefs.autoSave = v }
        if let n = payload["autoSaveDelay"] as? NSNumber { prefs.autoSaveDelay = n.intValue }
        if let v = payload["lineEnding"] as? String { prefs.lineEnding = v }
        if let v = payload["defaultFileExtension"] as? String { prefs.defaultFileExtension = v }
        if let v = payload["externalChangeBehavior"] as? String { prefs.externalChangeBehavior = v }

        if let n = payload["zoom"] as? NSNumber { prefs.zoom = n.doubleValue }
        if let n = payload["lineHeight"] as? NSNumber { prefs.lineHeight = n.doubleValue }
        if let pageWidth = payload["pageWidth"] as? String { prefs.pageWidth = pageWidth }
        if let v = payload["bodyFont"] as? String { prefs.bodyFont = v }
        if let v = payload["codeFont"] as? String { prefs.codeFont = v }
        if let v = payload["showCodeLineNumbers"] as? Bool { prefs.showCodeLineNumbers = v }
        if let v = payload["showStatusBarStats"] as? Bool { prefs.showStatusBarStats = v }
        if let v = payload["customCSS"] as? String { prefs.customCSS = v }

        if let sidebarOpen = payload["sidebarOpen"] as? Bool { prefs.sidebarOpen = sidebarOpen }
        if let defaultReadOnly = payload["defaultReadOnly"] as? Bool { prefs.defaultReadOnly = defaultReadOnly }
        if let v = payload["autoPairBrackets"] as? Bool { prefs.autoPairBrackets = v }
        if let n = payload["tabSize"] as? NSNumber { prefs.tabSize = n.intValue }
        if let v = payload["bulletMarker"] as? String { prefs.bulletMarker = v }
        if let v = payload["spellcheck"] as? Bool { prefs.spellcheck = v }
        if let v = payload["codeBlockWrap"] as? Bool { prefs.codeBlockWrap = v }
        if let v = payload["defaultCodeLang"] as? String { prefs.defaultCodeLang = v }
        if let v = payload["softBreakAsBr"] as? Bool { prefs.softBreakAsBr = v }
        if let v = payload["enableEmoji"] as? Bool { prefs.enableEmoji = v }

        if let v = payload["imageInsertAction"] as? String { prefs.imageInsertAction = v }
        if let v = payload["imageCustomFolder"] as? String { prefs.imageCustomFolder = v }
        if let v = payload["encodeImagePath"] as? Bool { prefs.encodeImagePath = v }
        if let v = payload["pdfForceLightTheme"] as? Bool { prefs.pdfForceLightTheme = v }
        if let v = payload["pdfPageSize"] as? String { prefs.pdfPageSize = v }
        if let v = payload["pdfMargin"] as? String { prefs.pdfMargin = v }
        if let v = payload["htmlEmbedImages"] as? Bool { prefs.htmlEmbedImages = v }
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
        NotificationCenter.default.post(name: Self.preferencesDidChangeNotification, object: self)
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
        if let saver = Self.unifiedSessionSaver {
            saver()
        } else {
            let snapshot = buildSessionSnapshot()
            sessionStore.save(snapshot)
        }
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

    // MARK: - Auto Save (v2.0 / hardened v2.1)
    func scheduleAutoSaveIfNeeded() {
        autoSaveWorkItem?.cancel()
        guard Preferences.shared.autoSave,
              let current = tabManager.activeTab,
              current.doc.fileURL != nil else { return }
        let delay = TimeInterval(Preferences.shared.autoSaveDelay)
        let item = DispatchWorkItem { [weak self] in
            self?.flushAutoSaveNow()
        }
        autoSaveWorkItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: item)
    }

    func flushAutoSaveNow() {
        autoSaveWorkItem?.cancel()
        autoSaveWorkItem = nil
        guard Preferences.shared.autoSave else { return }

        // Save any dirty non-active file-backed tabs immediately
        let activeID = tabManager.activeTabID
        for tab in tabManager.tabs where tab.id != activeID && tab.doc.isDirty {
            if let existingURL = tab.doc.fileURL {
                if (try? tab.doc.save(content: tab.doc.content, to: existingURL, lineEnding: Preferences.shared.lineEnding)) != nil {
                    notifySaved(tab: tab, url: existingURL, silent: true)
                }
            }
        }

        guard let current = tabManager.activeTab,
              current.doc.isDirty,
              let existingURL = current.doc.fileURL else { return }
        let expectedID = current.id

        if isWebReady {
            webView.evaluateJavaScript("window.JuiceApp ? window.JuiceApp.getContent() : ''") { [weak self] res, _ in
                guard let self else { return }
                if self.tabManager.activeTabID == expectedID, let text = res as? String {
                    current.doc.content = text
                }
                if (try? current.doc.save(content: current.doc.content, to: existingURL, lineEnding: Preferences.shared.lineEnding)) != nil {
                    self.notifySaved(tab: current, url: existingURL, silent: true)
                }
            }
        } else {
            if (try? current.doc.save(content: current.doc.content, to: existingURL, lineEnding: Preferences.shared.lineEnding)) != nil {
                notifySaved(tab: current, url: existingURL, silent: true)
            }
        }
    }

    // MARK: - Pasted Image Archive & Portable Config & Update Check (v2.0)
    private func handleSavePastedImage(_ payload: [String: Any]) {
        guard let b64 = payload["base64"] as? String,
              let data = Data(base64Encoded: b64) else {
            execEditorCommand("showToast", arg: "剪贴板图片解码失败")
            return
        }
        let ext = (payload["ext"] as? String) ?? "png"
        if activeTab.doc.fileURL == nil {
            do {
                let stagedURL = try MediaExportUtils.saveStagedImageData(data, ext: ext)
                let pathStr = MediaExportUtils.formatAssetPath(stagedURL.path, encodePath: Preferences.shared.encodeImagePath)
                execEditorCommand("insertImage", arg: ["alt": "image", "src": pathStr])
                execEditorCommand("showToast", arg: "已暂存粘贴图片，首次保存文档时将自动归档至文档目录")
            } catch {
                showAlert(title: "暂存粘贴图片失败", message: error.localizedDescription)
            }
            return
        }
        let baseDir = activeTab.doc.baseDirectoryPath
        let action = Preferences.shared.imageInsertAction == "relative"
            ? "copy_assets"
            : Preferences.shared.imageInsertAction
        do {
            let relPath = try MediaExportUtils.saveImageData(
                data,
                ext: ext,
                docBaseDir: baseDir,
                docTitle: activeTab.doc.title,
                action: action,
                customFolder: Preferences.shared.imageCustomFolder,
                encodePath: Preferences.shared.encodeImagePath
            )
            execEditorCommand("insertImage", arg: ["alt": "image", "src": relPath])
            pushWorkspaceToWeb()
        } catch {
            showAlert(title: "保存粘贴图片失败", message: error.localizedDescription)
        }
    }

    private func handleExportSettingsConfig() {
        guard let win = window else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "juicemd-settings.json"
        panel.allowedContentTypes = [.json]
        panel.beginSheetModal(for: win) { [weak self] resp in
            guard let self, resp == .OK, let dest = panel.url else { return }
            do {
                let data = try JSONSerialization.data(
                    withJSONObject: Preferences.shared.exportPortableDictionary(),
                    options: [.prettyPrinted, .sortedKeys]
                )
                try data.write(to: dest, options: .atomic)
                self.execEditorCommand("showToast", arg: "已导出配置（不含敏感密钥）")
            } catch {
                self.showAlert(title: "导出配置失败", message: error.localizedDescription)
            }
        }
    }

    private func handleImportSettingsConfig() {
        guard let win = window else { return }
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = [.json]
        panel.beginSheetModal(for: win) { [weak self] resp in
            guard let self, resp == .OK, let src = panel.url else { return }
            do {
                let data = try Data(contentsOf: src)
                guard let dict = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    self.showAlert(title: "导入配置失败", message: "配置文件不是有效的 JSON 对象。")
                    return
                }
                Preferences.shared.importPortableDictionary(dict)
                let resolved = Preferences.shared.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode)
                self.applyWindowAppearance(for: resolved)
                MenuBuilder.updateThemeCheckmarks(activeTheme: resolved, followSystem: Preferences.shared.followSystemAppearance)
                self.pushSettingsToWeb()
                self.callJS("window.JuiceApp && window.JuiceApp.applyPreferences(\(self.jsonString(Preferences.shared.toDictionary())));")
                NotificationCenter.default.post(name: Self.preferencesDidChangeNotification, object: self)
                self.execEditorCommand("showToast", arg: "配置已导入并生效")
            } catch {
                self.showAlert(title: "导入配置失败", message: error.localizedDescription)
            }
        }
    }

    private func handleOpenDataDirectory() {
        let fm = FileManager.default
        let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let dir = appSupport.appendingPathComponent("JuiceMD", isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        NSWorkspace.shared.open(dir)
    }

    private func handleResetPreferences() {
        guard let win = window else { return }
        let alert = NSAlert()
        alert.messageText = "恢复默认设置？"
        alert.informativeText = "将重置除 API Key 外的全部外观、编辑与导出配置，此操作不可撤销。"
        alert.addButton(withTitle: "恢复默认")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: win) { [weak self] resp in
            guard let self, resp == .alertFirstButtonReturn else { return }
            Preferences.shared.resetToDefaults()
            let resolved = Preferences.shared.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode)
            self.applyWindowAppearance(for: resolved)
            MenuBuilder.updateThemeCheckmarks(activeTheme: resolved, followSystem: Preferences.shared.followSystemAppearance)
            self.pushSettingsToWeb()
            self.callJS("window.JuiceApp && window.JuiceApp.applyPreferences(\(self.jsonString(Preferences.shared.toDictionary())));")
            NotificationCenter.default.post(name: Self.preferencesDidChangeNotification, object: self)
            self.execEditorCommand("showToast", arg: "已恢复默认设置（API Key 已保留）")
        }
    }

    func checkForUpdates(silentIfLatest: Bool = false, showModal: Bool = false) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            let result = await AppUpdater.shared.checkForUpdates()
            guard result.ok, let info = result.release else {
                let msg = result.errorMessage ?? "暂时无法获取最新版本信息"
                self.callJS("window.JuiceApp && window.JuiceApp.receiveUpdateCheckResult(\(self.jsonString(["ok": false, "message": msg])));")
                if showModal { self.showAlert(title: "检查更新失败", message: msg) }
                return
            }

            let payload: [String: Any] = [
                "ok": true,
                "hasUpdate": info.hasUpdate,
                "currentVersion": info.currentVersion,
                "latestVersion": info.latestVersion,
                "url": info.htmlURL,
                "notes": info.notes,
                "canAutoUpdate": info.canAutoUpdate,
                "autoUpdateReason": info.autoUpdateReason
            ]
            self.callJS("window.JuiceApp && window.JuiceApp.receiveUpdateCheckResult(\(self.jsonString(payload)));")

            if showModal {
                if info.hasUpdate, let win = self.window {
                    let alert = NSAlert()
                    alert.messageText = "发现新版本 \(info.latestVersion)"
                    if info.canAutoUpdate {
                        alert.informativeText = "当前版本为 v\(info.currentVersion)。是否直接在应用内下载、校验并重启更新？"
                        alert.addButton(withTitle: "立即更新并重启")
                    } else {
                        alert.informativeText = "当前版本为 v\(info.currentVersion)。\(info.autoUpdateReason)"
                        alert.addButton(withTitle: "前往下载")
                    }
                    alert.addButton(withTitle: "稍后")
                    alert.beginSheetModal(for: win) { r in
                        guard r == .alertFirstButtonReturn else { return }
                        if info.canAutoUpdate {
                            MainWindowController.settingsOpener?("general")
                            AppUpdater.shared.startUpdate()
                        } else if let link = URL(string: info.htmlURL) {
                            NSWorkspace.shared.open(link)
                        }
                    }
                } else if !silentIfLatest {
                    self.showAlert(title: "已是最新版本", message: "当前 JuiceMD v\(info.currentVersion) 已是公开发布的最新版本。")
                }
            }
        }
    }

    // MARK: - Phase 2: Git-Clean Sidecar Annotations & Hover Link Peek
    private func pushAnnotations(for docKey: String) {
        let items = annotationStore.annotations(for: docKey)
        pushAnnotationsList(items, docKey: docKey)
    }

    private func pushAnnotationsList(_ items: [DocumentAnnotation], docKey: String) {
        let normalizedKey = AnnotationStore.normalizeDocKey(docKey)
        let encoded = items.map { ann -> [String: Any] in
            [
                "id": ann.id,
                "docKey": ann.docKey,
                "quote": ann.quote,
                "prefix": ann.prefix,
                "suffix": ann.suffix,
                "color": ann.color,
                "note": ann.note,
                "createdAt": ann.createdAt,
                "updatedAt": ann.updatedAt
            ]
        }
        let payload: [String: Any] = ["docKey": normalizedKey, "annotations": encoded]
        callJS("window.JuiceApp && window.JuiceApp.receiveAnnotations(\(jsonString(payload)));")
    }

    private func handleSaveAnnotation(_ payload: [String: Any]) {
        guard let docKey = payload["docKey"] as? String,
              let quote = payload["quote"] as? String else { return }
        let id = (payload["id"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? UUID().uuidString.lowercased()
        let ann = DocumentAnnotation(
            id: id,
            docKey: docKey,
            quote: quote,
            prefix: (payload["prefix"] as? String) ?? "",
            suffix: (payload["suffix"] as? String) ?? "",
            color: (payload["color"] as? String) ?? "yellow",
            note: (payload["note"] as? String) ?? "",
            createdAt: (payload["createdAt"] as? Double) ?? Date().timeIntervalSince1970,
            updatedAt: Date().timeIntervalSince1970
        )
        let updated = annotationStore.upsert(ann)
        pushAnnotationsList(updated, docKey: docKey)
    }

    private func handlePeekLocalMarkdown(_ payload: [String: Any]) {
        let reqId = (payload["requestId"] as? String) ?? ""
        let rawHref = (payload["href"] as? String) ?? ""
        let baseDir = (payload["baseDir"] as? String) ?? activeTab.doc.baseDirectoryPath
        let send: ([String: Any]) -> Void = { [weak self] obj in
            guard let self else { return }
            self.callJS("window.JuiceApp && window.JuiceApp.receiveLocalLinkPeek(\(self.jsonString(obj)));")
        }

        let cleanHref = rawHref.components(separatedBy: "#").first?.components(separatedBy: "?").first ?? ""
        let decodedHref = cleanHref.removingPercentEncoding ?? cleanHref
        guard !decodedHref.isEmpty,
              let resolved = DocumentModel.resolveLocalAssetURL(src: decodedHref, baseDir: baseDir) else {
            send(["requestId": reqId, "ok": false, "title": rawHref, "message": "未找到对应的本地文档"])
            return
        }

        let targetURL = resolved.standardizedFileURL
        let allowedExts: Set<String> = ["md", "markdown", "mdown", "mkd", "mkdn", "mdwn", "mdx", "txt"]
        guard allowedExts.contains(targetURL.pathExtension.lowercased()) else {
            send(["requestId": reqId, "ok": false, "title": targetURL.lastPathComponent, "message": "仅支持预览 Markdown / 纯文本文件"])
            return
        }

        // Security guard: resolve symlinks before checking workspace/base directory containment
        var allowedRoots: [String] = []
        if let ws = workspace.rootURL?.resolvingSymlinksInPath().standardizedFileURL.path { allowedRoots.append(ws) }
        if !baseDir.isEmpty { allowedRoots.append(URL(fileURLWithPath: baseDir).resolvingSymlinksInPath().standardizedFileURL.path) }
        let realTargetURL = targetURL.resolvingSymlinksInPath().standardizedFileURL
        let targetPath = realTargetURL.path
        guard allowedExts.contains(realTargetURL.pathExtension.lowercased()) else {
            send(["requestId": reqId, "ok": false, "title": realTargetURL.lastPathComponent, "message": "目标文件不是允许预览的 Markdown / 纯文本类型"])
            return
        }
        let insideAllowed = allowedRoots.isEmpty ? false : allowedRoots.contains { root in
            targetPath == root || targetPath.hasPrefix(root + "/")
        }
        guard insideAllowed,
              let handle = try? FileHandle(forReadingFrom: realTargetURL) else {
            send(["requestId": reqId, "ok": false, "title": targetURL.lastPathComponent, "message": "目标文件不在当前工作区或无法读取"])
            return
        }
        defer { try? handle.close() }
        let sampleData = (try? handle.read(upToCount: 16384)) ?? Data()
        let text = String(data: sampleData, encoding: .utf8) ?? String(decoding: sampleData, as: UTF8.self)
        let lines = text.components(separatedBy: .newlines)
        let headings = lines.compactMap { line -> String? in
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            guard trimmed.hasPrefix("#") else { return nil }
            let clean = trimmed.replacingOccurrences(of: "^#{1,6}\\s+", with: "", options: .regularExpression)
            return clean.isEmpty ? nil : clean
        }
        let excerptLines = lines.filter { line in
            let t = line.trimmingCharacters(in: .whitespaces)
            return !t.isEmpty && !t.hasPrefix("#") && !t.hasPrefix("```") && !t.hasPrefix("---")
        }
        let excerpt = String(excerptLines.prefix(4).joined(separator: " ").prefix(220))
        let wordCount = text.split { $0.isWhitespace || $0.isNewline }.count
        send([
            "requestId": reqId,
            "ok": true,
            "path": targetPath,
            "title": headings.first ?? targetURL.lastPathComponent,
            "excerpt": excerpt,
            "headings": Array(headings.prefix(4)),
            "wordCount": wordCount
        ])
    }
}
