import AppKit
import JuiceMDCore
import Foundation
import UniformTypeIdentifiers
import WebKit

@MainActor
final class SettingsWindowController: NSWindowController, NSWindowDelegate, WKScriptMessageHandler {
    private var webView: WKWebView!
    private var sidebarGlassView: NSView?
    private var isWebReady = false
    private var pendingTab: String = "general"
    private var didSaveSinceLastPreview = true
    private var hasActivePreview = false

    static let previewPreferencesNotification = Notification.Name("JuiceMDPreviewPreferences")
    static let revertPreviewNotification = Notification.Name("JuiceMDRevertPreviewPreferences")

    var onOpenShortcuts: (() -> Void)?

    init(initialTab: String = "general") {
        self.pendingTab = initialTab
        let frame = NSRect(x: 0, y: 0, width: 780, height: 600)
        let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
        let window = NSWindow(contentRect: frame, styleMask: style, backing: .buffered, defer: false)
        window.title = "JuiceMD 设置"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = false
        window.minSize = NSSize(width: 680, height: 480)
        window.center()

        super.init(window: window)
        window.delegate = self

        let container = NSView(frame: frame)
        container.autoresizingMask = [.width, .height]

        let bootTheme = Preferences.shared.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode)
        var backingView: NSVisualEffectView?
        var glassView: NSView?
        if #available(macOS 26.0, *) {
            // Flush native Liquid Glass sidebar matching main window for cohesive frame & calm text legibility.
            let glass = NSGlassEffectView(frame: NSRect(x: 0, y: 0, width: 168, height: frame.height))
            glass.style = .regular
            glass.cornerRadius = 0
            glass.tintColor = MainWindowController.glassTintColor(for: bootTheme)
            glass.contentView = NSView()
            glass.translatesAutoresizingMaskIntoConstraints = false
            container.addSubview(glass)
            glassView = glass
        } else {
            let vibrant = NSVisualEffectView(frame: NSRect(x: 0, y: 0, width: 168, height: frame.height))
            vibrant.material = .sidebar
            vibrant.blendingMode = .behindWindow
            vibrant.state = .active
            vibrant.translatesAutoresizingMaskIntoConstraints = false
            container.addSubview(vibrant)
            backingView = vibrant
        }
        self.sidebarGlassView = glassView

        let config = WKWebViewConfiguration()
        config.userContentController.add(WeakScriptMessageProxy(self), name: "juicemd")
        let bootScript = WKUserScript(
            source: "window.__JUICE_BOOT__ = \(jsonString(["platform": "mac", "vibrancy": true, "liquidGlass": MainWindowController.supportsLiquidGlass, "theme": bootTheme, "tab": initialTab]));",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        config.userContentController.addUserScript(bootScript)
        let view = WKWebView(frame: frame, configuration: config)
        view.translatesAutoresizingMaskIntoConstraints = false
        view.setValue(false, forKey: "drawsBackground")
        view.underPageBackgroundColor = .clear
        self.webView = view
        container.addSubview(view)

        var constraints: [NSLayoutConstraint] = [
            view.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            view.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            view.topAnchor.constraint(equalTo: container.topAnchor),
            view.bottomAnchor.constraint(equalTo: container.bottomAnchor)
        ]
        if let glass = glassView {
            constraints.append(contentsOf: [
                glass.leadingAnchor.constraint(equalTo: container.leadingAnchor),
                glass.topAnchor.constraint(equalTo: container.topAnchor),
                glass.bottomAnchor.constraint(equalTo: container.bottomAnchor),
                glass.widthAnchor.constraint(equalToConstant: 168)
            ])
        }
        if let vibrant = backingView {
            constraints.append(contentsOf: [
                vibrant.leadingAnchor.constraint(equalTo: container.leadingAnchor),
                vibrant.topAnchor.constraint(equalTo: container.topAnchor),
                vibrant.bottomAnchor.constraint(equalTo: container.bottomAnchor),
                vibrant.widthAnchor.constraint(equalToConstant: 168)
            ])
        }
        NSLayoutConstraint.activate(constraints)

        window.isOpaque = false
        window.backgroundColor = .clear
        window.hasShadow = true
        window.contentView = container
        applyAppearance(for: Preferences.shared.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode))
        loadSettingsPage(tab: initialTab)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) not implemented")
    }

    func showTab(_ tab: String) {
        pendingTab = tab
        if isWebReady {
            callJS("window.JuiceSettings && window.JuiceSettings.switchTab(\(jsonString([tab]).dropFirst().dropLast()));")
            pushSettings()
            pushCLIStatus()
        }
        window?.makeKeyAndOrderFront(nil)
    }

    func applyAppearance(for theme: String) {
        let isDark = (theme == "night" || theme == "carbon")
        window?.appearance = NSAppearance(named: isDark ? .darkAqua : .aqua)
        window?.isOpaque = false
        window?.backgroundColor = .clear
        window?.hasShadow = true
        if #available(macOS 26.0, *), let glass = sidebarGlassView as? NSGlassEffectView {
            glass.tintColor = MainWindowController.glassTintColor(for: theme)
        }
    }

    func refreshFromSharedPreferences() {
        applyAppearance(for: Preferences.shared.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode))
        pushSettings()
        pushCLIStatus()
    }

    private func loadSettingsPage(tab: String) {
        guard let resDir = ResourceLocator.webResourcesDirectory() else { return }
        let fileURL = resDir.appendingPathComponent("settings.html")
        webView.loadFileURL(fileURL, allowingReadAccessTo: resDir)
    }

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

    private func pushSettings() {
        callJS("window.JuiceSettings && window.JuiceSettings.receiveSettings(\(jsonString(Preferences.shared.toDictionary())));")
    }

    private func pushCLIStatus() {
        callJS("window.JuiceSettings && window.JuiceSettings.receiveCLIStatus(\(jsonString(CLIInstaller.currentStatus().toDictionary())));")
    }

    func windowWillClose(_ notification: Notification) {
        if hasActivePreview && !didSaveSinceLastPreview {
            revertPreview()
        }
    }

    private func revertPreview() {
        hasActivePreview = false
        didSaveSinceLastPreview = true
        let resolved = Preferences.shared.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode)
        applyAppearance(for: resolved)
        NotificationCenter.default.post(name: Self.revertPreviewNotification, object: self)
    }

    // MARK: - WKScriptMessageHandler
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }
        let payload = body["payload"] as? [String: Any] ?? [:]

        switch action {
        case "ready":
            isWebReady = true
            pushSettings()
            pushCLIStatus()
            callJS("window.JuiceSettings && window.JuiceSettings.switchTab(\(jsonString([pendingTab]).dropFirst().dropLast()));")

        case "getSettings":
            pushSettings()
            pushCLIStatus()

        case "previewSettings":
            hasActivePreview = true
            didSaveSinceLastPreview = false
            if let theme = payload["theme"] as? String {
                applyAppearance(for: theme)
            }
            NotificationCenter.default.post(name: Self.previewPreferencesNotification, object: self, userInfo: ["prefs": payload])

        case "revertSettingsPreview":
            revertPreview()

        case "saveSettings":
            applyAndSaveSettings(payload)
            hasActivePreview = false
            didSaveSinceLastPreview = true
            pushSettings()
            NotificationCenter.default.post(name: MainWindowController.preferencesDidChangeNotification, object: self)

        case "closeSettingsWindow":
            window?.close()

        case "startWindowDrag":
            if let event = NSApp.currentEvent {
                window?.performDrag(with: event)
            }

        case "toggleWindowZoom":
            window?.zoom(nil)

        case "installCLI":
            handleInstallCLI()

        case "openShortcuts":
            onOpenShortcuts?()

        case "openLink":
            if let href = payload["href"] as? String, let url = URL(string: href),
               ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
                NSWorkspace.shared.open(url)
            }

        case "exportSettingsConfig":
            handleExportSettingsConfig()

        case "importSettingsConfig":
            handleImportSettingsConfig()

        case "openDataDirectory":
            handleOpenDataDirectory()

        case "resetPreferences":
            handleResetPreferences()

        case "checkForUpdates":
            handleCheckForUpdates()

        case "clearTranslationCache":
            TranslationService.shared.cache.clear()
            pushSettings()
            callJS("window.JuiceSettings && window.JuiceSettings.showToast('已清空本地译文缓存');")

        case "fetchModels":
            handleFetchModels(payload)

        case "testTranslationConnection":
            handleTestTranslation(payload)

        case "testAskConnection":
            handleTestAsk(payload)

        default:
            break
        }
    }

    private func applyAndSaveSettings(_ payload: [String: Any]) {
        let prefs = Preferences.shared
        if let v = payload["followSystemAppearance"] as? Bool { prefs.followSystemAppearance = v }
        if let v = payload["preferredLightTheme"] as? String { prefs.preferredLightTheme = v }
        if let v = payload["preferredDarkTheme"] as? String { prefs.preferredDarkTheme = v }
        if let theme = payload["theme"] as? String, !prefs.followSystemAppearance {
            prefs.recordThemeSelection(theme)
        }
        let effective = prefs.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode)
        applyAppearance(for: effective)
        MenuBuilder.updateThemeCheckmarks(activeTheme: effective, followSystem: prefs.followSystemAppearance)

        if let startup = payload["startupBehavior"] as? String {
            prefs.startupBehavior = startup
        } else if let restore = payload["restoreSession"] as? Bool {
            prefs.restoreSession = restore
            prefs.startupBehavior = restore ? "restore" : "welcome"
        }
        if prefs.startupBehavior != "restore" {
            SessionStore().clear()
        } else {
            MainWindowController.unifiedSessionSaver?()
        }

        if let v = payload["autoSave"] as? Bool { prefs.autoSave = v }
        if let n = payload["autoSaveDelay"] as? NSNumber { prefs.autoSaveDelay = n.intValue }
        if let v = payload["lineEnding"] as? String { prefs.lineEnding = v }
        if let v = payload["defaultFileExtension"] as? String { prefs.defaultFileExtension = v }
        if let v = payload["externalChangeBehavior"] as? String { prefs.externalChangeBehavior = v }

        if let n = payload["zoom"] as? NSNumber { prefs.zoom = n.doubleValue }
        if let n = payload["lineHeight"] as? NSNumber { prefs.lineHeight = n.doubleValue }
        if let v = payload["pageWidth"] as? String { prefs.pageWidth = v }
        if let v = payload["bodyFont"] as? String { prefs.bodyFont = v }
        if let v = payload["codeFont"] as? String { prefs.codeFont = v }
        if let v = payload["showCodeLineNumbers"] as? Bool { prefs.showCodeLineNumbers = v }
        if let v = payload["showStatusBarStats"] as? Bool { prefs.showStatusBarStats = v }
        if let v = payload["customCSS"] as? String { prefs.customCSS = v }

        if let v = payload["sidebarOpen"] as? Bool { prefs.sidebarOpen = v }
        if let v = payload["defaultReadOnly"] as? Bool { prefs.defaultReadOnly = v }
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
            if let v = trans["targetLang"] as? String { prefs.translationTargetLang = v }
            if let v = trans["style"] as? String { prefs.translationStyle = v }
            if let v = trans["customPrompt"] as? String { prefs.translationCustomPrompt = v }
            if let v = trans["translateTables"] as? Bool { prefs.bilingualTranslateTables = v }
        }
        if let ask = payload["ask"] as? [String: Any] {
            if let v = ask["reuseTranslationKey"] as? Bool { prefs.askReuseTranslationKey = v }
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
            if let v = ask["systemPrompt"] as? String { prefs.askSystemPrompt = v }
            if let v = ask["includeContext"] as? Bool { prefs.askIncludeContext = v }
        }
    }

    private func handleInstallCLI() {
        switch CLIInstaller.install() {
        case .success(let status):
            callJS("window.JuiceSettings && window.JuiceSettings.receiveCLIStatus(\(jsonString(status.toDictionary())));")
            callJS("window.JuiceSettings && window.JuiceSettings.showToast('juice 命令已安装');")
        case .failure(let err):
            showAlert(title: "安装 juice 命令失败", message: err.localizedDescription)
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
                self.callJS("window.JuiceSettings && window.JuiceSettings.showToast('已导出配置（不含密钥）');")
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
                self.hasActivePreview = false
                self.didSaveSinceLastPreview = true
                let resolved = Preferences.shared.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode)
                self.applyAppearance(for: resolved)
                MenuBuilder.updateThemeCheckmarks(activeTheme: resolved, followSystem: Preferences.shared.followSystemAppearance)
                self.pushSettings()
                NotificationCenter.default.post(name: MainWindowController.preferencesDidChangeNotification, object: self)
                self.callJS("window.JuiceSettings && window.JuiceSettings.showToast('配置已导入并生效');")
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
            self.hasActivePreview = false
            self.didSaveSinceLastPreview = true
            let resolved = Preferences.shared.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode)
            self.applyAppearance(for: resolved)
            MenuBuilder.updateThemeCheckmarks(activeTheme: resolved, followSystem: Preferences.shared.followSystemAppearance)
            self.pushSettings()
            NotificationCenter.default.post(name: MainWindowController.preferencesDidChangeNotification, object: self)
            self.callJS("window.JuiceSettings && window.JuiceSettings.showToast('已恢复默认设置');")
        }
    }

    private func handleCheckForUpdates() {
        let currentVersion = (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "2.3.0"
        guard let url = URL(string: "https://api.github.com/repos/cht-ux/JuiceMD/releases/latest") else { return }
        var req = URLRequest(url: url, timeoutInterval: 10)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("JuiceMD/\(currentVersion)", forHTTPHeaderField: "User-Agent")

        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let (data, resp) = try await URLSession.shared.data(for: req)
                guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                      let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let tagName = json["tag_name"] as? String else {
                    self.callJS("window.JuiceSettings && window.JuiceSettings.receiveUpdateCheckResult(\(self.jsonString(["ok": false, "message": "暂时无法获取最新版本信息"])));")
                    return
                }
                let htmlURL = (json["html_url"] as? String) ?? "https://github.com/cht-ux/JuiceMD/releases"
                let hasUpdate = MediaExportUtils.isNewerVersion(latest: tagName, current: currentVersion)
                let payload: [String: Any] = [
                    "ok": true,
                    "hasUpdate": hasUpdate,
                    "currentVersion": currentVersion,
                    "latestVersion": tagName,
                    "url": htmlURL
                ]
                self.callJS("window.JuiceSettings && window.JuiceSettings.receiveUpdateCheckResult(\(self.jsonString(payload)));")
            } catch {
                self.callJS("window.JuiceSettings && window.JuiceSettings.receiveUpdateCheckResult(\(self.jsonString(["ok": false, "message": error.localizedDescription])));")
            }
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
                    if prefs.askReuseTranslationKey && prefs.askBaseURL == baseURL {
                        prefs.askCachedModels = models
                        if (prefs.askModel.isEmpty || !models.contains(prefs.askModel)), let first = models.first {
                            prefs.askModel = first
                        }
                    }
                }
                NotificationCenter.default.post(name: MainWindowController.preferencesDidChangeNotification, object: self)
                out = ["ok": true, "target": target, "models": models]
            case .failure(let err):
                out = ["ok": false, "target": target, "message": err.localizedDescription]
            }
            self.callJS("window.JuiceSettings && window.JuiceSettings.receiveModelsList(\(self.jsonString(out)));")
        }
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
            case .success(let msg): out = ["ok": true, "message": msg]
            case .failure(let err): out = ["ok": false, "message": err.localizedDescription]
            }
            self.callJS("window.JuiceSettings && window.JuiceSettings.receiveTranslationTestResult(\(self.jsonString(out)));")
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
            case .success(let msg): out = ["ok": true, "message": msg]
            case .failure(let err): out = ["ok": false, "message": err.localizedDescription]
            }
            self.callJS("window.JuiceSettings && window.JuiceSettings.receiveAskTestResult(\(self.jsonString(out)));")
        }
    }

    private func showAlert(title: String, message: String) {
        guard let win = window else { return }
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        alert.beginSheetModal(for: win, completionHandler: nil)
    }
}
