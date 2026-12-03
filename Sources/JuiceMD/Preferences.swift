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

        // Translation settings
        static let translationBaseURL = "juicemd.translation.baseURL"
        static let translationModel = "juicemd.translation.model"
        static let translationCachedModels = "juicemd.translation.cachedModels"
        static let translationTargetLang = "juicemd.translation.targetLang"
        static let translationStyle = "juicemd.translation.style"
        static let translationCustomPrompt = "juicemd.translation.customPrompt"
        static let bilingualTranslateTables = "juicemd.translation.bilingualTables"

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

    @MainActor
    func toDictionary() -> [String: Any] {
        return [
            "theme": effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode),
            "followSystemAppearance": followSystemAppearance,
            "preferredLightTheme": preferredLightTheme,
            "preferredDarkTheme": preferredDarkTheme,
            "restoreSession": restoreSession,
            "zoom": zoom,
            "pageWidth": pageWidth,
            "sidebarOpen": sidebarOpen,
            "sidebarWidth": sidebarWidth,
            "defaultReadOnly": defaultReadOnly,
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
