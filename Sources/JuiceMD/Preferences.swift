import Foundation

final class Preferences {
    static let shared = Preferences()

    private let defaults = UserDefaults.standard

    private enum Keys {
        static let migratedFromCarbonMD = "juicemd.migratedFromCarbonMD"

        static let theme = "juicemd.theme"
        static let followSystemAppearance = "juicemd.followSystemAppearance"
        static let preferredLightTheme = "juicemd.preferredLightTheme"
        static let preferredDarkTheme = "juicemd.preferredDarkTheme"
        static let restoreSession = "juicemd.restoreSession"
        static let zoom = "juicemd.zoom"
        static let pageWidth = "juicemd.pageWidth"
        static let sidebarOpen = "juicemd.sidebarOpen"
        static let sidebarWidth = "juicemd.sidebarWidth"
        static let defaultReadOnly = "juicemd.defaultReadOnly"
        static let lastFolderPath = "juicemd.lastFolderPath"
        static let recentFiles = "juicemd.recentFiles"

        // General (v2.0)
        static let startupBehavior = "juicemd.startupBehavior"
        static let autoSave = "juicemd.autoSave"
        static let autoSaveDelay = "juicemd.autoSaveDelay"
        static let lineEnding = "juicemd.lineEnding"
        static let defaultFileExtension = "juicemd.defaultFileExtension"
        static let externalChangeBehavior = "juicemd.externalChangeBehavior"

        // Appearance & Typography (v2.0)
        static let lineHeight = "juicemd.lineHeight"
        static let bodyFont = "juicemd.bodyFont"
        static let codeFont = "juicemd.codeFont"
        static let showCodeLineNumbers = "juicemd.showCodeLineNumbers"
        static let showStatusBarStats = "juicemd.showStatusBarStats"
        static let customCSS = "juicemd.customCSS"
        static let cjkSpacing = "juicemd.cjkSpacing"

        // Editor (v2.0 / Phase 2)
        static let editorEngine = "juicemd.editorEngine"
        static let autoPairBrackets = "juicemd.autoPairBrackets"
        static let tabSize = "juicemd.tabSize"
        static let bulletMarker = "juicemd.bulletMarker"
        static let spellcheck = "juicemd.spellcheck"
        static let codeBlockWrap = "juicemd.codeBlockWrap"
        static let defaultCodeLang = "juicemd.defaultCodeLang"
        static let softBreakAsBr = "juicemd.softBreakAsBr"
        static let enableEmoji = "juicemd.enableEmoji"

        // Image & Export (v2.0)
        static let imageInsertAction = "juicemd.imageInsertAction"
        static let imageCustomFolder = "juicemd.imageCustomFolder"
        static let encodeImagePath = "juicemd.encodeImagePath"
        static let pdfForceLightTheme = "juicemd.pdfForceLightTheme"
        static let pdfPageSize = "juicemd.pdfPageSize"
        static let pdfMargin = "juicemd.pdfMargin"
        static let htmlEmbedImages = "juicemd.htmlEmbedImages"

        // Translation settings
        static let translationBaseURL = "juicemd.translation.baseURL"
        static let translationModel = "juicemd.translation.model"
        static let translationCachedModels = "juicemd.translation.cachedModels"
        static let translationTargetLang = "juicemd.translation.targetLang"
        static let translationStyle = "juicemd.translation.style"
        static let translationCustomPrompt = "juicemd.translation.customPrompt"
        static let bilingualTranslateTables = "juicemd.translation.bilingualTables"
        static let translationProvider = "juicemd.translation.provider"
        static let ollamaBaseURL = "juicemd.translation.ollamaBaseURL"
        static let ollamaModel = "juicemd.translation.ollamaModel"

        // AI Ask (selection Q&A) settings
        static let askReuseTranslationKey = "juicemd.ask.reuseTranslationKey"
        static let askBaseURL = "juicemd.ask.baseURL"
        static let askModel = "juicemd.ask.model"
        static let askCachedModels = "juicemd.ask.cachedModels"
        static let askSystemPrompt = "juicemd.ask.systemPrompt"
        static let askIncludeContext = "juicemd.ask.includeContext"
    }

    private init() {
        migrateLegacyCarbonMDPreferencesIfNeeded()
    }

    private func migrateLegacyCarbonMDPreferencesIfNeeded() {
        guard !defaults.bool(forKey: Keys.migratedFromCarbonMD) else { return }
        defer { defaults.set(true, forKey: Keys.migratedFromCarbonMD) }

        let keyMap: [(old: String, new: String)] = [
            ("carbonmd.theme", Keys.theme),
            ("carbonmd.zoom", Keys.zoom),
            ("carbonmd.pageWidth", Keys.pageWidth),
            ("carbonmd.sidebarOpen", Keys.sidebarOpen),
            ("carbonmd.sidebarWidth", Keys.sidebarWidth),
            ("carbonmd.defaultReadOnly", Keys.defaultReadOnly),
            ("carbonmd.lastFolderPath", Keys.lastFolderPath),
            ("carbonmd.recentFiles", Keys.recentFiles),
            ("carbonmd.translation.baseURL", Keys.translationBaseURL),
            ("carbonmd.translation.model", Keys.translationModel),
            ("carbonmd.translation.cachedModels", Keys.translationCachedModels),
            ("carbonmd.translation.targetLang", Keys.translationTargetLang),
            ("carbonmd.translation.style", Keys.translationStyle),
            ("carbonmd.translation.customPrompt", Keys.translationCustomPrompt),
            ("carbonmd.translation.bilingualTables", Keys.bilingualTranslateTables),
            ("carbonmd.ask.reuseTranslationKey", Keys.askReuseTranslationKey),
            ("carbonmd.ask.baseURL", Keys.askBaseURL),
            ("carbonmd.ask.model", Keys.askModel),
            ("carbonmd.ask.cachedModels", Keys.askCachedModels),
            ("carbonmd.ask.systemPrompt", Keys.askSystemPrompt),
            ("carbonmd.ask.includeContext", Keys.askIncludeContext)
        ]

        if let legacy = UserDefaults(suiteName: "com.carbonmd.app") {
            for pair in keyMap {
                if defaults.object(forKey: pair.new) == nil,
                   let val = legacy.object(forKey: pair.old) {
                    defaults.set(val, forKey: pair.new)
                }
            }
        }
    }

    static let lightThemes: Set<String> = ["github", "newsprint", "pixyll", "gothic"]
    static let darkThemes: Set<String> = ["night", "carbon"]

    var theme: String {
        get { defaults.string(forKey: Keys.theme) ?? "github" }
        set { defaults.set(newValue, forKey: Keys.theme) }
    }

    var followSystemAppearance: Bool {
        get { defaults.bool(forKey: Keys.followSystemAppearance) }
        set { defaults.set(newValue, forKey: Keys.followSystemAppearance) }
    }

    var preferredLightTheme: String {
        get {
            let v = defaults.string(forKey: Keys.preferredLightTheme) ?? "github"
            return Self.lightThemes.contains(v) ? v : "github"
        }
        set {
            defaults.set(Self.lightThemes.contains(newValue) ? newValue : "github", forKey: Keys.preferredLightTheme)
        }
    }

    var preferredDarkTheme: String {
        get {
            let v = defaults.string(forKey: Keys.preferredDarkTheme) ?? "carbon"
            return Self.darkThemes.contains(v) ? v : "carbon"
        }
        set {
            defaults.set(Self.darkThemes.contains(newValue) ? newValue : "carbon", forKey: Keys.preferredDarkTheme)
        }
    }

    var restoreSession: Bool {
        get {
            if defaults.object(forKey: Keys.restoreSession) == nil { return true }
            return defaults.bool(forKey: Keys.restoreSession)
        }
        set { defaults.set(newValue, forKey: Keys.restoreSession) }
    }

    func recordThemeSelection(_ themeName: String) {
        self.theme = themeName
        if Self.darkThemes.contains(themeName) {
            self.preferredDarkTheme = themeName
        } else if Self.lightThemes.contains(themeName) {
            self.preferredLightTheme = themeName
        }
    }

    func effectiveTheme(systemIsDark: Bool) -> String {
        if followSystemAppearance {
            let resolved = systemIsDark ? preferredDarkTheme : preferredLightTheme
            if self.theme != resolved {
                self.theme = resolved
            }
            return resolved
        }
        return self.theme
    }

    var zoom: Double {
        get {
            let v = defaults.double(forKey: Keys.zoom)
            return v > 0 ? v : 1.0
        }
        set { defaults.set(newValue, forKey: Keys.zoom) }
    }

    /// Page width setting: "720", "860", "1120", "full", or a custom pixel string like "980".
    var pageWidth: String {
        get { defaults.string(forKey: Keys.pageWidth) ?? "860" }
        set { defaults.set(newValue, forKey: Keys.pageWidth) }
    }

    var sidebarOpen: Bool {
        get {
            if defaults.object(forKey: Keys.sidebarOpen) == nil { return true }
            return defaults.bool(forKey: Keys.sidebarOpen)
        }
        set { defaults.set(newValue, forKey: Keys.sidebarOpen) }
    }

    var sidebarWidth: Int {
        get {
            let v = defaults.integer(forKey: Keys.sidebarWidth)
            return v >= 180 ? v : 260
        }
        set { defaults.set(newValue, forKey: Keys.sidebarWidth) }
    }

    var defaultReadOnly: Bool {
        get { defaults.bool(forKey: Keys.defaultReadOnly) }
        set { defaults.set(newValue, forKey: Keys.defaultReadOnly) }
    }

    var translationBaseURL: String {
        get { defaults.string(forKey: Keys.translationBaseURL) ?? "https://api.deepseek.com" }
        set { defaults.set(newValue, forKey: Keys.translationBaseURL) }
    }

    var translationModel: String {
        get { defaults.string(forKey: Keys.translationModel) ?? "" }
        set { defaults.set(newValue, forKey: Keys.translationModel) }
    }

    var translationCachedModels: [String] {
        get { defaults.stringArray(forKey: Keys.translationCachedModels) ?? [] }
        set { defaults.set(newValue, forKey: Keys.translationCachedModels) }
    }

    var translationTargetLang: String {
        get { defaults.string(forKey: Keys.translationTargetLang) ?? "auto" }
        set { defaults.set(newValue, forKey: Keys.translationTargetLang) }
    }

    var translationStyle: String {
        get { defaults.string(forKey: Keys.translationStyle) ?? "technical" }
        set { defaults.set(newValue, forKey: Keys.translationStyle) }
    }

    var translationCustomPrompt: String {
        get { defaults.string(forKey: Keys.translationCustomPrompt) ?? "" }
        set { defaults.set(newValue, forKey: Keys.translationCustomPrompt) }
    }

    var bilingualTranslateTables: Bool {
        get {
            if defaults.object(forKey: Keys.bilingualTranslateTables) == nil { return true }
            return defaults.bool(forKey: Keys.bilingualTranslateTables)
        }
        set { defaults.set(newValue, forKey: Keys.bilingualTranslateTables) }
    }

    var askReuseTranslationKey: Bool {
        get {
            if defaults.object(forKey: Keys.askReuseTranslationKey) == nil { return true }
            return defaults.bool(forKey: Keys.askReuseTranslationKey)
        }
        set { defaults.set(newValue, forKey: Keys.askReuseTranslationKey) }
    }

    var askBaseURL: String {
        get { defaults.string(forKey: Keys.askBaseURL) ?? "https://api.deepseek.com" }
        set { defaults.set(newValue, forKey: Keys.askBaseURL) }
    }

    var askModel: String {
        get { defaults.string(forKey: Keys.askModel) ?? "" }
        set { defaults.set(newValue, forKey: Keys.askModel) }
    }

    var askCachedModels: [String] {
        get {
            let own = defaults.stringArray(forKey: Keys.askCachedModels) ?? []
            if !own.isEmpty { return own }
            return askReuseTranslationKey ? translationCachedModels : []
        }
        set { defaults.set(newValue, forKey: Keys.askCachedModels) }
    }

    var askSystemPrompt: String {
        get { defaults.string(forKey: Keys.askSystemPrompt) ?? "" }
        set { defaults.set(newValue, forKey: Keys.askSystemPrompt) }
    }

    var askIncludeContext: Bool {
        get {
            if defaults.object(forKey: Keys.askIncludeContext) == nil { return true }
            return defaults.bool(forKey: Keys.askIncludeContext)
        }
        set { defaults.set(newValue, forKey: Keys.askIncludeContext) }
    }

    var lastFolderPath: String? {
        get {
            guard let path = defaults.string(forKey: Keys.lastFolderPath),
                  FileManager.default.fileExists(atPath: path) else {
                return nil
            }
            return path
        }
        set {
            defaults.set(newValue, forKey: Keys.lastFolderPath)
        }
    }

    var recentFiles: [String] {
        get {
            let stored = defaults.stringArray(forKey: Keys.recentFiles) ?? []
            return stored.filter { FileManager.default.fileExists(atPath: $0) }
        }
        set {
            defaults.set(Array(newValue.prefix(15)), forKey: Keys.recentFiles)
        }
    }

    func addRecentFile(_ path: String) {
        var list = recentFiles.filter { $0 != path }
        list.insert(path, at: 0)
        recentFiles = list
    }

    // MARK: - General (v2.0)
    var startupBehavior: String {
        get {
            if let v = defaults.string(forKey: Keys.startupBehavior),
               ["restore", "blank", "welcome"].contains(v) {
                return v
            }
            return restoreSession ? "restore" : "welcome"
        }
        set {
            let clean = ["restore", "blank", "welcome"].contains(newValue) ? newValue : "restore"
            defaults.set(clean, forKey: Keys.startupBehavior)
            defaults.set(clean == "restore", forKey: Keys.restoreSession)
        }
    }

    var autoSave: Bool {
        get { defaults.bool(forKey: Keys.autoSave) }
        set { defaults.set(newValue, forKey: Keys.autoSave) }
    }

    var autoSaveDelay: Int {
        get {
            let v = defaults.integer(forKey: Keys.autoSaveDelay)
            return (1...30).contains(v) ? v : 2
        }
        set { defaults.set(max(1, min(30, newValue)), forKey: Keys.autoSaveDelay) }
    }

    var lineEnding: String {
        get {
            let v = defaults.string(forKey: Keys.lineEnding) ?? "preserve"
            return ["preserve", "lf", "crlf"].contains(v) ? v : "preserve"
        }
        set { defaults.set(["preserve", "lf", "crlf"].contains(newValue) ? newValue : "preserve", forKey: Keys.lineEnding) }
    }

    var defaultFileExtension: String {
        get {
            let v = defaults.string(forKey: Keys.defaultFileExtension) ?? ".md"
            return v == ".markdown" ? ".markdown" : ".md"
        }
        set { defaults.set(newValue == ".markdown" ? ".markdown" : ".md", forKey: Keys.defaultFileExtension) }
    }

    var externalChangeBehavior: String {
        get {
            let v = defaults.string(forKey: Keys.externalChangeBehavior) ?? "auto"
            return ["auto", "prompt"].contains(v) ? v : "auto"
        }
        set { defaults.set(["auto", "prompt"].contains(newValue) ? newValue : "auto", forKey: Keys.externalChangeBehavior) }
    }

    // MARK: - Appearance & Typography (v2.0)
    var lineHeight: Double {
        get {
            let v = defaults.double(forKey: Keys.lineHeight)
            return (1.3...2.3).contains(v) ? v : 1.68
        }
        set {
            let clamped = max(1.3, min(2.3, (newValue * 100).rounded() / 100))
            defaults.set(clamped, forKey: Keys.lineHeight)
        }
    }

    var bodyFont: String {
        get { defaults.string(forKey: Keys.bodyFont) ?? "" }
        set { defaults.set(newValue.trimmingCharacters(in: .whitespacesAndNewlines), forKey: Keys.bodyFont) }
    }

    var codeFont: String {
        get { defaults.string(forKey: Keys.codeFont) ?? "" }
        set { defaults.set(newValue.trimmingCharacters(in: .whitespacesAndNewlines), forKey: Keys.codeFont) }
    }

    var showCodeLineNumbers: Bool {
        get {
            if defaults.object(forKey: Keys.showCodeLineNumbers) == nil { return true }
            return defaults.bool(forKey: Keys.showCodeLineNumbers)
        }
        set { defaults.set(newValue, forKey: Keys.showCodeLineNumbers) }
    }

    var showStatusBarStats: Bool {
        get {
            if defaults.object(forKey: Keys.showStatusBarStats) == nil { return true }
            return defaults.bool(forKey: Keys.showStatusBarStats)
        }
        set { defaults.set(newValue, forKey: Keys.showStatusBarStats) }
    }

    var customCSS: String {
        get { defaults.string(forKey: Keys.customCSS) ?? "" }
        set { defaults.set(newValue, forKey: Keys.customCSS) }
    }

    // MARK: - Editor (v2.0)
    var autoPairBrackets: Bool {
        get {
            if defaults.object(forKey: Keys.autoPairBrackets) == nil { return true }
            return defaults.bool(forKey: Keys.autoPairBrackets)
        }
        set { defaults.set(newValue, forKey: Keys.autoPairBrackets) }
    }

    var tabSize: Int {
        get {
            let v = defaults.integer(forKey: Keys.tabSize)
            return v == 2 ? 2 : 4
        }
        set { defaults.set(newValue == 2 ? 2 : 4, forKey: Keys.tabSize) }
    }

    var bulletMarker: String {
        get {
            let v = defaults.string(forKey: Keys.bulletMarker) ?? "-"
            return ["-", "*", "+"].contains(v) ? v : "-"
        }
        set { defaults.set(["-", "*", "+"].contains(newValue) ? newValue : "-", forKey: Keys.bulletMarker) }
    }

    var spellcheck: Bool {
        get { defaults.bool(forKey: Keys.spellcheck) }
        set { defaults.set(newValue, forKey: Keys.spellcheck) }
    }

    var codeBlockWrap: Bool {
        get { defaults.bool(forKey: Keys.codeBlockWrap) }
        set { defaults.set(newValue, forKey: Keys.codeBlockWrap) }
    }

    var defaultCodeLang: String {
        get { defaults.string(forKey: Keys.defaultCodeLang) ?? "" }
        set { defaults.set(newValue.trimmingCharacters(in: .whitespacesAndNewlines), forKey: Keys.defaultCodeLang) }
    }

    var softBreakAsBr: Bool {
        get {
            if defaults.object(forKey: Keys.softBreakAsBr) == nil { return true }
            return defaults.bool(forKey: Keys.softBreakAsBr)
        }
        set { defaults.set(newValue, forKey: Keys.softBreakAsBr) }
    }

    var enableEmoji: Bool {
        get {
            if defaults.object(forKey: Keys.enableEmoji) == nil { return true }
            return defaults.bool(forKey: Keys.enableEmoji)
        }
        set { defaults.set(newValue, forKey: Keys.enableEmoji) }
    }

    // MARK: - Image & Export (v2.0)
    var imageInsertAction: String {
        get {
            let v = defaults.string(forKey: Keys.imageInsertAction) ?? "copy_assets"
            return ["copy_assets", "copy_filename_assets", "relative", "copy_custom"].contains(v) ? v : "copy_assets"
        }
        set {
            let clean = ["copy_assets", "copy_filename_assets", "relative", "copy_custom"].contains(newValue) ? newValue : "copy_assets"
            defaults.set(clean, forKey: Keys.imageInsertAction)
        }
    }

    var imageCustomFolder: String {
        get {
            let v = defaults.string(forKey: Keys.imageCustomFolder) ?? "assets"
            return v.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "assets" : v
        }
        set {
            let clean = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            defaults.set(clean.isEmpty ? "assets" : clean, forKey: Keys.imageCustomFolder)
        }
    }

    var encodeImagePath: Bool {
        get { defaults.bool(forKey: Keys.encodeImagePath) }
        set { defaults.set(newValue, forKey: Keys.encodeImagePath) }
    }

    var pdfForceLightTheme: Bool {
        get {
            if defaults.object(forKey: Keys.pdfForceLightTheme) == nil { return true }
            return defaults.bool(forKey: Keys.pdfForceLightTheme)
        }
        set { defaults.set(newValue, forKey: Keys.pdfForceLightTheme) }
    }

    var pdfPageSize: String {
        get {
            let v = defaults.string(forKey: Keys.pdfPageSize) ?? "A4"
            return v == "Letter" ? "Letter" : "A4"
        }
        set { defaults.set(newValue == "Letter" ? "Letter" : "A4", forKey: Keys.pdfPageSize) }
    }

    var pdfMargin: String {
        get {
            let v = defaults.string(forKey: Keys.pdfMargin) ?? "normal"
            return ["narrow", "normal", "wide"].contains(v) ? v : "normal"
        }
        set { defaults.set(["narrow", "normal", "wide"].contains(newValue) ? newValue : "normal", forKey: Keys.pdfMargin) }
    }

    var htmlEmbedImages: Bool {
        get {
            if defaults.object(forKey: Keys.htmlEmbedImages) == nil { return true }
            return defaults.bool(forKey: Keys.htmlEmbedImages)
        }
        set { defaults.set(newValue, forKey: Keys.htmlEmbedImages) }
    }

    // MARK: - Phase 2 (CM6 Engine, CJK Spacing, Offline Translation / Ollama)
    var editorEngine: String {
        get {
            let v = defaults.string(forKey: Keys.editorEngine) ?? "cm6"
            return ["cm6", "classic"].contains(v) ? v : "cm6"
        }
        set {
            defaults.set(["cm6", "classic"].contains(newValue) ? newValue : "cm6", forKey: Keys.editorEngine)
        }
    }

    var cjkSpacing: Bool {
        get {
            if defaults.object(forKey: Keys.cjkSpacing) == nil { return true }
            return defaults.bool(forKey: Keys.cjkSpacing)
        }
        set { defaults.set(newValue, forKey: Keys.cjkSpacing) }
    }

    var translationProvider: String {
        get {
            let v = defaults.string(forKey: Keys.translationProvider) ?? "auto"
            return ["auto", "api", "ollama", "apple"].contains(v) ? v : "auto"
        }
        set {
            let clean = ["auto", "api", "ollama", "apple"].contains(newValue) ? newValue : "auto"
            defaults.set(clean, forKey: Keys.translationProvider)
        }
    }

    var ollamaBaseURL: String {
        get {
            let v = defaults.string(forKey: Keys.ollamaBaseURL) ?? "http://127.0.0.1:11434"
            let clean = v.trimmingCharacters(in: .whitespacesAndNewlines)
            return clean.isEmpty ? "http://127.0.0.1:11434" : clean
        }
        set {
            let clean = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            defaults.set(clean.isEmpty ? "http://127.0.0.1:11434" : clean, forKey: Keys.ollamaBaseURL)
        }
    }

    var ollamaModel: String {
        get { defaults.string(forKey: Keys.ollamaModel) ?? "" }
        set { defaults.set(newValue.trimmingCharacters(in: .whitespacesAndNewlines), forKey: Keys.ollamaModel) }
    }

    // MARK: - Portable Export / Import / Reset
    func exportPortableDictionary() -> [String: Any] {
        return [
            "schema": "juicemd-config-v2",
            "theme": theme,
            "followSystemAppearance": followSystemAppearance,
            "preferredLightTheme": preferredLightTheme,
            "preferredDarkTheme": preferredDarkTheme,
            "restoreSession": restoreSession,
            "startupBehavior": startupBehavior,
            "autoSave": autoSave,
            "autoSaveDelay": autoSaveDelay,
            "lineEnding": lineEnding,
            "defaultFileExtension": defaultFileExtension,
            "externalChangeBehavior": externalChangeBehavior,
            "zoom": zoom,
            "lineHeight": lineHeight,
            "pageWidth": pageWidth,
            "bodyFont": bodyFont,
            "codeFont": codeFont,
            "showCodeLineNumbers": showCodeLineNumbers,
            "showStatusBarStats": showStatusBarStats,
            "customCSS": customCSS,
            "cjkSpacing": cjkSpacing,
            "sidebarOpen": sidebarOpen,
            "sidebarWidth": sidebarWidth,
            "defaultReadOnly": defaultReadOnly,
            "editorEngine": editorEngine,
            "autoPairBrackets": autoPairBrackets,
            "tabSize": tabSize,
            "bulletMarker": bulletMarker,
            "spellcheck": spellcheck,
            "codeBlockWrap": codeBlockWrap,
            "defaultCodeLang": defaultCodeLang,
            "softBreakAsBr": softBreakAsBr,
            "enableEmoji": enableEmoji,
            "imageInsertAction": imageInsertAction,
            "imageCustomFolder": imageCustomFolder,
            "encodeImagePath": encodeImagePath,
            "pdfForceLightTheme": pdfForceLightTheme,
            "pdfPageSize": pdfPageSize,
            "pdfMargin": pdfMargin,
            "htmlEmbedImages": htmlEmbedImages,
            "translation": [
                "baseURL": translationBaseURL,
                "model": translationModel,
                "targetLang": translationTargetLang,
                "style": translationStyle,
                "customPrompt": translationCustomPrompt,
                "translateTables": bilingualTranslateTables,
                "provider": translationProvider,
                "ollamaBaseURL": ollamaBaseURL,
                "ollamaModel": ollamaModel
            ],
            "ask": [
                "reuseTranslationKey": askReuseTranslationKey,
                "baseURL": askBaseURL,
                "model": askModel,
                "systemPrompt": askSystemPrompt,
                "includeContext": askIncludeContext
            ]
        ]
    }

    func importPortableDictionary(_ dict: [String: Any]) {
        if let v = dict["followSystemAppearance"] as? Bool { followSystemAppearance = v }
        if let v = dict["preferredLightTheme"] as? String { preferredLightTheme = v }
        if let v = dict["preferredDarkTheme"] as? String { preferredDarkTheme = v }
        if let v = dict["theme"] as? String, !followSystemAppearance { recordThemeSelection(v) }
        if let v = dict["restoreSession"] as? Bool { restoreSession = v }
        if let v = dict["startupBehavior"] as? String { startupBehavior = v }
        if let v = dict["autoSave"] as? Bool { autoSave = v }
        if let n = dict["autoSaveDelay"] as? NSNumber { autoSaveDelay = n.intValue }
        if let v = dict["lineEnding"] as? String { lineEnding = v }
        if let v = dict["defaultFileExtension"] as? String { defaultFileExtension = v }
        if let v = dict["externalChangeBehavior"] as? String { externalChangeBehavior = v }
        if let n = dict["zoom"] as? NSNumber { zoom = n.doubleValue }
        if let n = dict["lineHeight"] as? NSNumber { lineHeight = n.doubleValue }
        if let v = dict["pageWidth"] as? String { pageWidth = v }
        if let v = dict["bodyFont"] as? String { bodyFont = v }
        if let v = dict["codeFont"] as? String { codeFont = v }
        if let v = dict["showCodeLineNumbers"] as? Bool { showCodeLineNumbers = v }
        if let v = dict["showStatusBarStats"] as? Bool { showStatusBarStats = v }
        if let v = dict["customCSS"] as? String { customCSS = v }
        if let v = dict["cjkSpacing"] as? Bool { cjkSpacing = v }
        if let v = dict["sidebarOpen"] as? Bool { sidebarOpen = v }
        if let n = dict["sidebarWidth"] as? NSNumber { sidebarWidth = n.intValue }
        if let v = dict["defaultReadOnly"] as? Bool { defaultReadOnly = v }
        if let v = dict["editorEngine"] as? String { editorEngine = v }
        if let v = dict["autoPairBrackets"] as? Bool { autoPairBrackets = v }
        if let n = dict["tabSize"] as? NSNumber { tabSize = n.intValue }
        if let v = dict["bulletMarker"] as? String { bulletMarker = v }
        if let v = dict["spellcheck"] as? Bool { spellcheck = v }
        if let v = dict["codeBlockWrap"] as? Bool { codeBlockWrap = v }
        if let v = dict["defaultCodeLang"] as? String { defaultCodeLang = v }
        if let v = dict["softBreakAsBr"] as? Bool { softBreakAsBr = v }
        if let v = dict["enableEmoji"] as? Bool { enableEmoji = v }
        if let v = dict["imageInsertAction"] as? String { imageInsertAction = v }
        if let v = dict["imageCustomFolder"] as? String { imageCustomFolder = v }
        if let v = dict["encodeImagePath"] as? Bool { encodeImagePath = v }
        if let v = dict["pdfForceLightTheme"] as? Bool { pdfForceLightTheme = v }
        if let v = dict["pdfPageSize"] as? String { pdfPageSize = v }
        if let v = dict["pdfMargin"] as? String { pdfMargin = v }
        if let v = dict["htmlEmbedImages"] as? Bool { htmlEmbedImages = v }

        if let tr = dict["translation"] as? [String: Any] {
            if let v = tr["baseURL"] as? String { translationBaseURL = v }
            if let v = tr["model"] as? String { translationModel = v }
            if let v = tr["targetLang"] as? String { translationTargetLang = v }
            if let v = tr["style"] as? String { translationStyle = v }
            if let v = tr["customPrompt"] as? String { translationCustomPrompt = v }
            if let v = tr["translateTables"] as? Bool { bilingualTranslateTables = v }
            if let v = tr["provider"] as? String { translationProvider = v }
            if let v = tr["ollamaBaseURL"] as? String { ollamaBaseURL = v }
            if let v = tr["ollamaModel"] as? String { ollamaModel = v }
        }
        if let ak = dict["ask"] as? [String: Any] {
            if let v = ak["reuseTranslationKey"] as? Bool { askReuseTranslationKey = v }
            if let v = ak["baseURL"] as? String { askBaseURL = v }
            if let v = ak["model"] as? String { askModel = v }
            if let v = ak["systemPrompt"] as? String { askSystemPrompt = v }
            if let v = ak["includeContext"] as? Bool { askIncludeContext = v }
        }
    }

    func resetToDefaults() {
        let allPortableKeys = [
            Keys.theme, Keys.followSystemAppearance, Keys.preferredLightTheme, Keys.preferredDarkTheme,
            Keys.restoreSession, Keys.zoom, Keys.pageWidth, Keys.sidebarOpen, Keys.sidebarWidth,
            Keys.defaultReadOnly, Keys.startupBehavior, Keys.autoSave, Keys.autoSaveDelay,
            Keys.lineEnding, Keys.defaultFileExtension, Keys.externalChangeBehavior,
            Keys.lineHeight, Keys.bodyFont, Keys.codeFont, Keys.showCodeLineNumbers,
            Keys.showStatusBarStats, Keys.customCSS, Keys.cjkSpacing, Keys.editorEngine, Keys.autoPairBrackets, Keys.tabSize,
            Keys.bulletMarker, Keys.spellcheck, Keys.codeBlockWrap, Keys.defaultCodeLang,
            Keys.softBreakAsBr, Keys.enableEmoji, Keys.imageInsertAction, Keys.imageCustomFolder,
            Keys.encodeImagePath, Keys.pdfForceLightTheme, Keys.pdfPageSize, Keys.pdfMargin,
            Keys.htmlEmbedImages, Keys.translationBaseURL, Keys.translationModel,
            Keys.translationTargetLang, Keys.translationStyle, Keys.translationCustomPrompt,
            Keys.bilingualTranslateTables, Keys.translationProvider, Keys.ollamaBaseURL, Keys.ollamaModel,
            Keys.askReuseTranslationKey, Keys.askBaseURL,
            Keys.askModel, Keys.askSystemPrompt, Keys.askIncludeContext
        ]
        for k in allPortableKeys {
            defaults.removeObject(forKey: k)
        }
    }

    @MainActor
    func toDictionary() -> [String: Any] {
        return [
            "theme": effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode),
            "followSystemAppearance": followSystemAppearance,
            "preferredLightTheme": preferredLightTheme,
            "preferredDarkTheme": preferredDarkTheme,
            "restoreSession": restoreSession,
            "startupBehavior": startupBehavior,
            "autoSave": autoSave,
            "autoSaveDelay": autoSaveDelay,
            "lineEnding": lineEnding,
            "defaultFileExtension": defaultFileExtension,
            "externalChangeBehavior": externalChangeBehavior,
            "zoom": zoom,
            "lineHeight": lineHeight,
            "pageWidth": pageWidth,
            "bodyFont": bodyFont,
            "codeFont": codeFont,
            "showCodeLineNumbers": showCodeLineNumbers,
            "showStatusBarStats": showStatusBarStats,
            "customCSS": customCSS,
            "cjkSpacing": cjkSpacing,
            "sidebarOpen": sidebarOpen,
            "sidebarWidth": sidebarWidth,
            "defaultReadOnly": defaultReadOnly,
            "editorEngine": editorEngine,
            "autoPairBrackets": autoPairBrackets,
            "tabSize": tabSize,
            "bulletMarker": bulletMarker,
            "spellcheck": spellcheck,
            "codeBlockWrap": codeBlockWrap,
            "defaultCodeLang": defaultCodeLang,
            "softBreakAsBr": softBreakAsBr,
            "enableEmoji": enableEmoji,
            "imageInsertAction": imageInsertAction,
            "imageCustomFolder": imageCustomFolder,
            "encodeImagePath": encodeImagePath,
            "pdfForceLightTheme": pdfForceLightTheme,
            "pdfPageSize": pdfPageSize,
            "pdfMargin": pdfMargin,
            "htmlEmbedImages": htmlEmbedImages,
            "translation": [
                "hasApiKey": !SecretStore.shared.deepSeekAPIKey.isEmpty,
                "maskedApiKey": SecretStore.shared.maskedAPIKey,
                "baseURL": translationBaseURL,
                "model": translationModel,
                "cachedModels": translationCachedModels,
                "targetLang": translationTargetLang,
                "style": translationStyle,
                "customPrompt": translationCustomPrompt,
                "translateTables": bilingualTranslateTables,
                "provider": translationProvider,
                "ollamaBaseURL": ollamaBaseURL,
                "ollamaModel": ollamaModel,
                "appleOfflineSupported": TranslationService.supportsAppleOfflineTranslation,
                "cacheCount": TranslationService.shared.cache.count,
                "sessionTokens": TranslationService.shared.sessionTokens,
                "sessionUnits": TranslationService.shared.sessionTranslatedUnits
            ],
            "ask": [
                "reuseTranslationKey": askReuseTranslationKey,
                "hasOwnApiKey": !SecretStore.shared.askAPIKey.isEmpty,
                "maskedOwnApiKey": SecretStore.shared.maskedAskAPIKey,
                "hasEffectiveApiKey": !(askReuseTranslationKey ? SecretStore.shared.deepSeekAPIKey : SecretStore.shared.askAPIKey).isEmpty,
                "baseURL": askBaseURL,
                "model": askModel,
                "cachedModels": askCachedModels,
                "systemPrompt": askSystemPrompt,
                "includeContext": askIncludeContext
            ]
        ]
    }
}
