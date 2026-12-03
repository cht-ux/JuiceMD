'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { TranslationCache } = require('./core');

const LIGHT_THEMES = new Set(['github', 'newsprint', 'pixyll', 'gothic']);
const DARK_THEMES = new Set(['night', 'carbon']);

const DEFAULTS = {
    theme: 'github',
    followSystemAppearance: false,
    preferredLightTheme: 'github',
    preferredDarkTheme: 'carbon',
    restoreSession: true,
    zoom: 1.0,
    pageWidth: '860',
    sidebarOpen: true,
    sidebarWidth: 260,
    defaultReadOnly: false,
    lastFolderPath: null,
    recentFiles: [],
    translation: {
        baseURL: 'https://api.deepseek.com',
        model: '',
        cachedModels: [],
        targetLang: 'auto',
        style: 'technical',
        customPrompt: '',
        translateTables: true
    },
    ask: {
        reuseTranslationKey: true,
        baseURL: 'https://api.deepseek.com',
        model: '',
        cachedModels: [],
        systemPrompt: '',
        includeContext: true
    }
};

class Preferences {
    constructor(filePath = null) {
        this.filePath = filePath || path.join(TranslationCache.defaultDataDir(), 'preferences.json');
        this.data = this._load();
    }

    _load() {
        const base = structuredClone(DEFAULTS);
        try {
            if (!fs.existsSync(this.filePath)) return base;
            const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            if (parsed && typeof parsed === 'object') {
                return {
                    ...base,
                    ...parsed,
                    translation: { ...base.translation, ...(parsed.translation || {}) },
                    ask: { ...base.ask, ...(parsed.ask || {}) }
                };
            }
        } catch {}
        return base;
    }

    _save() {
        try {
            fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
            fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
        } catch {}
    }

    get theme() { return this.data.theme || 'github'; }
    set theme(v) { this.data.theme = v || 'github'; this._save(); }

    get followSystemAppearance() { return Boolean(this.data.followSystemAppearance); }
    set followSystemAppearance(v) { this.data.followSystemAppearance = Boolean(v); this._save(); }

    get preferredLightTheme() {
        const v = this.data.preferredLightTheme || 'github';
        return LIGHT_THEMES.has(v) ? v : 'github';
    }
    set preferredLightTheme(v) {
        this.data.preferredLightTheme = LIGHT_THEMES.has(v) ? v : 'github';
        this._save();
    }

    get preferredDarkTheme() {
        const v = this.data.preferredDarkTheme || 'carbon';
        return DARK_THEMES.has(v) ? v : 'carbon';
    }
    set preferredDarkTheme(v) {
        this.data.preferredDarkTheme = DARK_THEMES.has(v) ? v : 'carbon';
        this._save();
    }

    get restoreSession() { return typeof this.data.restoreSession === 'boolean' ? this.data.restoreSession : true; }
    set restoreSession(v) { this.data.restoreSession = Boolean(v); this._save(); }

    recordThemeSelection(themeName) {
        const valid = (LIGHT_THEMES.has(themeName) || DARK_THEMES.has(themeName)) ? themeName : 'github';
        this.data.theme = valid;
        if (DARK_THEMES.has(valid)) {
            this.data.preferredDarkTheme = valid;
        } else {
            this.data.preferredLightTheme = valid;
        }
        this._save();
    }

    effectiveTheme(systemIsDark = false) {
        if (this.followSystemAppearance) {
            const resolved = systemIsDark ? this.preferredDarkTheme : this.preferredLightTheme;
            if (this.data.theme !== resolved) {
                this.data.theme = resolved;
                this._save();
            }
            return resolved;
        }
        return this.theme;
    }

    get zoom() { return (typeof this.data.zoom === 'number' && this.data.zoom > 0) ? this.data.zoom : 1.0; }
    set zoom(v) { this.data.zoom = (typeof v === 'number' && v > 0) ? v : 1.0; this._save(); }

    get pageWidth() { return String(this.data.pageWidth || '860'); }
    set pageWidth(v) { this.data.pageWidth = String(v || '860'); this._save(); }

    get sidebarOpen() { return typeof this.data.sidebarOpen === 'boolean' ? this.data.sidebarOpen : true; }
    set sidebarOpen(v) { this.data.sidebarOpen = Boolean(v); this._save(); }

    get sidebarWidth() {
        const w = Number(this.data.sidebarWidth);
        return Number.isFinite(w) && w >= 180 ? Math.round(w) : 260;
    }
    set sidebarWidth(v) {
        const w = Number(v);
        this.data.sidebarWidth = Number.isFinite(w) && w >= 180 ? Math.round(w) : 260;
        this._save();
    }

    get defaultReadOnly() { return Boolean(this.data.defaultReadOnly); }
    set defaultReadOnly(v) { this.data.defaultReadOnly = Boolean(v); this._save(); }

    get lastFolderPath() {
        const p = this.data.lastFolderPath;
        return p && fs.existsSync(p) ? p : null;
    }
    set lastFolderPath(v) {
        this.data.lastFolderPath = v || null;
        this._save();
    }

    get recentFiles() {
        const list = Array.isArray(this.data.recentFiles) ? this.data.recentFiles : [];
        return list.filter(p => typeof p === 'string' && fs.existsSync(p));
    }
    set recentFiles(list) {
        this.data.recentFiles = Array.isArray(list) ? list.slice(0, 15) : [];
        this._save();
    }

    addRecentFile(filePath) {
        const target = path.resolve(filePath);
        const cmp = process.platform === 'win32' ? target.toLowerCase() : target;
        const list = this.recentFiles.filter(p => (process.platform === 'win32' ? p.toLowerCase() : p) !== cmp);
        list.unshift(target);
        this.recentFiles = list;
    }

    // Translation
    get translationBaseURL() { return this.data.translation.baseURL || 'https://api.deepseek.com'; }
    set translationBaseURL(v) { this.data.translation.baseURL = v || 'https://api.deepseek.com'; this._save(); }

    get translationModel() { return this.data.translation.model || ''; }
    set translationModel(v) { this.data.translation.model = v || ''; this._save(); }

    get translationCachedModels() { return Array.isArray(this.data.translation.cachedModels) ? this.data.translation.cachedModels : []; }
    set translationCachedModels(v) { this.data.translation.cachedModels = Array.isArray(v) ? v : []; this._save(); }

    get translationTargetLang() { return this.data.translation.targetLang || 'auto'; }
    set translationTargetLang(v) { this.data.translation.targetLang = v || 'auto'; this._save(); }

    get translationStyle() { return this.data.translation.style || 'technical'; }
    set translationStyle(v) { this.data.translation.style = v || 'technical'; this._save(); }

    get translationCustomPrompt() { return this.data.translation.customPrompt || ''; }
    set translationCustomPrompt(v) { this.data.translation.customPrompt = v || ''; this._save(); }

    get bilingualTranslateTables() { return this.data.translation.translateTables !== false; }
    set bilingualTranslateTables(v) { this.data.translation.translateTables = Boolean(v); this._save(); }

    // Ask AI
    get askReuseTranslationKey() { return this.data.ask.reuseTranslationKey !== false; }
    set askReuseTranslationKey(v) { this.data.ask.reuseTranslationKey = Boolean(v); this._save(); }

    get askBaseURL() { return this.data.ask.baseURL || 'https://api.deepseek.com'; }
    set askBaseURL(v) { this.data.ask.baseURL = v || 'https://api.deepseek.com'; this._save(); }

    get askModel() { return this.data.ask.model || ''; }
    set askModel(v) { this.data.ask.model = v || ''; this._save(); }

    get askCachedModels() {
        const own = Array.isArray(this.data.ask.cachedModels) ? this.data.ask.cachedModels : [];
        if (own.length > 0) return own;
        return this.askReuseTranslationKey ? this.translationCachedModels : [];
    }
    set askCachedModels(v) { this.data.ask.cachedModels = Array.isArray(v) ? v : []; this._save(); }

    get askSystemPrompt() { return this.data.ask.systemPrompt || ''; }
    set askSystemPrompt(v) { this.data.ask.systemPrompt = v || ''; this._save(); }

    get askIncludeContext() { return this.data.ask.includeContext !== false; }
    set askIncludeContext(v) { this.data.ask.includeContext = Boolean(v); this._save(); }

    toDictionary(secretStore, translationService, systemIsDark = false) {
        const transKey = secretStore ? secretStore.deepSeekAPIKey : '';
        const askOwnKey = secretStore ? secretStore.askAPIKey : '';
        const reuse = this.askReuseTranslationKey;
        return {
            theme: this.effectiveTheme(systemIsDark),
            followSystemAppearance: this.followSystemAppearance,
            preferredLightTheme: this.preferredLightTheme,
            preferredDarkTheme: this.preferredDarkTheme,
            restoreSession: this.restoreSession,
            zoom: this.zoom,
            pageWidth: this.pageWidth,
            sidebarOpen: this.sidebarOpen,
            sidebarWidth: this.sidebarWidth,
            defaultReadOnly: this.defaultReadOnly,
            translation: {
                hasApiKey: Boolean(transKey),
                maskedApiKey: secretStore ? secretStore.maskedAPIKey : '',
                baseURL: this.translationBaseURL,
                model: this.translationModel,
                cachedModels: this.translationCachedModels,
                targetLang: this.translationTargetLang,
                style: this.translationStyle,
                customPrompt: this.translationCustomPrompt,
                translateTables: this.bilingualTranslateTables,
                cacheCount: translationService ? translationService.cache.count : 0,
                sessionTokens: translationService ? translationService.sessionTokens : 0,
                sessionUnits: translationService ? translationService.sessionTranslatedUnits : 0
            },
            ask: {
                reuseTranslationKey: reuse,
                hasOwnApiKey: Boolean(askOwnKey),
                maskedOwnApiKey: secretStore ? secretStore.maskedAskAPIKey : '',
                hasEffectiveApiKey: Boolean(reuse ? transKey : askOwnKey),
                baseURL: this.askBaseURL,
                model: this.askModel,
                cachedModels: this.askCachedModels,
                systemPrompt: this.askSystemPrompt,
                includeContext: this.askIncludeContext
            }
        };
    }
}

module.exports = { Preferences };
