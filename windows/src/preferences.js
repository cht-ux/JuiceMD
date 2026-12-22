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
    startupBehavior: 'restore',
    autoSave: false,
    autoSaveDelay: 2,
    lineEnding: 'preserve',
    defaultFileExtension: '.md',
    externalChangeBehavior: 'auto',
    zoom: 1.0,
    lineHeight: 1.68,
    pageWidth: '860',
    bodyFont: '',
    codeFont: '',
    showCodeLineNumbers: true,
    showStatusBarStats: true,
    customCSS: '',
    cjkSpacing: true,
    sidebarOpen: true,
    sidebarWidth: 260,
    defaultReadOnly: false,
    editorEngine: 'cm6',
    autoPairBrackets: true,
    tabSize: 4,
    bulletMarker: '-',
    spellcheck: false,
    codeBlockWrap: false,
    defaultCodeLang: '',
    softBreakAsBr: true,
    enableEmoji: true,
    imageInsertAction: 'copy_assets',
    imageCustomFolder: 'assets',
    encodeImagePath: false,
    pdfForceLightTheme: true,
    pdfPageSize: 'A4',
    pdfMargin: 'normal',
    htmlEmbedImages: true,
    lastFolderPath: null,
    recentFiles: [],
    translation: {
        baseURL: 'https://api.deepseek.com',
        model: '',
        cachedModels: [],
        targetLang: 'auto',
        style: 'technical',
        customPrompt: '',
        translateTables: true,
        provider: 'auto',
        ollamaBaseURL: 'http://127.0.0.1:11434',
        ollamaModel: ''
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

    // General (v2.0)
    get startupBehavior() {
        const v = this.data.startupBehavior;
        if (['restore', 'blank', 'welcome'].includes(v)) return v;
        return this.restoreSession ? 'restore' : 'welcome';
    }
    set startupBehavior(v) {
        const clean = ['restore', 'blank', 'welcome'].includes(v) ? v : 'restore';
        this.data.startupBehavior = clean;
        this.data.restoreSession = clean === 'restore';
        this._save();
    }

    get autoSave() { return Boolean(this.data.autoSave); }
    set autoSave(v) { this.data.autoSave = Boolean(v); this._save(); }

    get autoSaveDelay() {
        const n = Number(this.data.autoSaveDelay);
        return Number.isFinite(n) && n >= 1 && n <= 30 ? Math.round(n) : 2;
    }
    set autoSaveDelay(v) {
        const n = Number(v);
        this.data.autoSaveDelay = Number.isFinite(n) ? Math.max(1, Math.min(30, Math.round(n))) : 2;
        this._save();
    }

    get lineEnding() {
        return ['preserve', 'lf', 'crlf'].includes(this.data.lineEnding) ? this.data.lineEnding : 'preserve';
    }
    set lineEnding(v) {
        this.data.lineEnding = ['preserve', 'lf', 'crlf'].includes(v) ? v : 'preserve';
        this._save();
    }

    get defaultFileExtension() {
        return this.data.defaultFileExtension === '.markdown' ? '.markdown' : '.md';
    }
    set defaultFileExtension(v) {
        this.data.defaultFileExtension = v === '.markdown' ? '.markdown' : '.md';
        this._save();
    }

    get externalChangeBehavior() {
        return ['auto', 'prompt'].includes(this.data.externalChangeBehavior) ? this.data.externalChangeBehavior : 'auto';
    }
    set externalChangeBehavior(v) {
        this.data.externalChangeBehavior = ['auto', 'prompt'].includes(v) ? v : 'auto';
        this._save();
    }

    // Appearance & Typography (v2.0)
    get lineHeight() {
        const n = Number(this.data.lineHeight);
        return Number.isFinite(n) && n >= 1.3 && n <= 2.3 ? n : 1.68;
    }
    set lineHeight(v) {
        const n = Number(v);
        this.data.lineHeight = Number.isFinite(n) ? Math.max(1.3, Math.min(2.3, Math.round(n * 100) / 100)) : 1.68;
        this._save();
    }

    get bodyFont() { return String(this.data.bodyFont || ''); }
    set bodyFont(v) { this.data.bodyFont = String(v || '').trim(); this._save(); }

    get codeFont() { return String(this.data.codeFont || ''); }
    set codeFont(v) { this.data.codeFont = String(v || '').trim(); this._save(); }

    get showCodeLineNumbers() { return this.data.showCodeLineNumbers !== false; }
    set showCodeLineNumbers(v) { this.data.showCodeLineNumbers = Boolean(v); this._save(); }

    get showStatusBarStats() { return this.data.showStatusBarStats !== false; }
    set showStatusBarStats(v) { this.data.showStatusBarStats = Boolean(v); this._save(); }

    get customCSS() { return String(this.data.customCSS || ''); }
    set customCSS(v) { this.data.customCSS = String(v || ''); this._save(); }

    // Editor (v2.0)
    get autoPairBrackets() { return this.data.autoPairBrackets !== false; }
    set autoPairBrackets(v) { this.data.autoPairBrackets = Boolean(v); this._save(); }

    get tabSize() { return Number(this.data.tabSize) === 2 ? 2 : 4; }
    set tabSize(v) { this.data.tabSize = Number(v) === 2 ? 2 : 4; this._save(); }

    get bulletMarker() {
        return ['-', '*', '+'].includes(this.data.bulletMarker) ? this.data.bulletMarker : '-';
    }
    set bulletMarker(v) {
        this.data.bulletMarker = ['-', '*', '+'].includes(v) ? v : '-';
        this._save();
    }

    get spellcheck() { return Boolean(this.data.spellcheck); }
    set spellcheck(v) { this.data.spellcheck = Boolean(v); this._save(); }

    get codeBlockWrap() { return Boolean(this.data.codeBlockWrap); }
    set codeBlockWrap(v) { this.data.codeBlockWrap = Boolean(v); this._save(); }

    get defaultCodeLang() { return String(this.data.defaultCodeLang || ''); }
    set defaultCodeLang(v) { this.data.defaultCodeLang = String(v || '').trim(); this._save(); }

    get softBreakAsBr() { return this.data.softBreakAsBr !== false; }
    set softBreakAsBr(v) { this.data.softBreakAsBr = Boolean(v); this._save(); }

    get enableEmoji() { return this.data.enableEmoji !== false; }
    set enableEmoji(v) { this.data.enableEmoji = Boolean(v); this._save(); }

    // Image & Export (v2.0)
    get imageInsertAction() {
        return ['copy_assets', 'copy_filename_assets', 'relative', 'copy_custom'].includes(this.data.imageInsertAction)
            ? this.data.imageInsertAction
            : 'copy_assets';
    }
    set imageInsertAction(v) {
        this.data.imageInsertAction = ['copy_assets', 'copy_filename_assets', 'relative', 'copy_custom'].includes(v)
            ? v
            : 'copy_assets';
        this._save();
    }

    get imageCustomFolder() {
        const v = String(this.data.imageCustomFolder || '').trim();
        return v || 'assets';
    }
    set imageCustomFolder(v) {
        const clean = String(v || '').trim();
        this.data.imageCustomFolder = clean || 'assets';
        this._save();
    }

    get encodeImagePath() { return Boolean(this.data.encodeImagePath); }
    set encodeImagePath(v) { this.data.encodeImagePath = Boolean(v); this._save(); }

    get pdfForceLightTheme() { return this.data.pdfForceLightTheme !== false; }
    set pdfForceLightTheme(v) { this.data.pdfForceLightTheme = Boolean(v); this._save(); }

    get pdfPageSize() { return this.data.pdfPageSize === 'Letter' ? 'Letter' : 'A4'; }
    set pdfPageSize(v) { this.data.pdfPageSize = v === 'Letter' ? 'Letter' : 'A4'; this._save(); }

    get pdfMargin() {
        return ['narrow', 'normal', 'wide'].includes(this.data.pdfMargin) ? this.data.pdfMargin : 'normal';
    }
    set pdfMargin(v) {
        this.data.pdfMargin = ['narrow', 'normal', 'wide'].includes(v) ? v : 'normal';
        this._save();
    }

    get htmlEmbedImages() { return this.data.htmlEmbedImages !== false; }
    set htmlEmbedImages(v) { this.data.htmlEmbedImages = Boolean(v); this._save(); }

    get editorEngine() { return this.data.editorEngine === 'classic' ? 'classic' : 'cm6'; }
    set editorEngine(v) { this.data.editorEngine = v === 'classic' ? 'classic' : 'cm6'; this._save(); }

    get cjkSpacing() { return this.data.cjkSpacing !== false; }
    set cjkSpacing(v) { this.data.cjkSpacing = Boolean(v); this._save(); }

    get translationProvider() {
        return ['auto', 'api', 'ollama'].includes(this.data.translation.provider) ? this.data.translation.provider : 'auto';
    }
    set translationProvider(v) {
        this.data.translation.provider = ['auto', 'api', 'ollama'].includes(v) ? v : 'auto';
        this._save();
    }

    get ollamaBaseURL() {
        const v = String(this.data.translation.ollamaBaseURL || 'http://127.0.0.1:11434').trim();
        return v || 'http://127.0.0.1:11434';
    }
    set ollamaBaseURL(v) {
        const clean = String(v || '').trim();
        this.data.translation.ollamaBaseURL = clean || 'http://127.0.0.1:11434';
        this._save();
    }

    get ollamaModel() { return String(this.data.translation.ollamaModel || '').trim(); }
    set ollamaModel(v) { this.data.translation.ollamaModel = String(v || '').trim(); this._save(); }

    exportPortableDictionary() {
        return {
            schema: 'juicemd-config-v2',
            theme: this.theme,
            followSystemAppearance: this.followSystemAppearance,
            preferredLightTheme: this.preferredLightTheme,
            preferredDarkTheme: this.preferredDarkTheme,
            restoreSession: this.restoreSession,
            startupBehavior: this.startupBehavior,
            autoSave: this.autoSave,
            autoSaveDelay: this.autoSaveDelay,
            lineEnding: this.lineEnding,
            defaultFileExtension: this.defaultFileExtension,
            externalChangeBehavior: this.externalChangeBehavior,
            zoom: this.zoom,
            lineHeight: this.lineHeight,
            pageWidth: this.pageWidth,
            bodyFont: this.bodyFont,
            codeFont: this.codeFont,
            showCodeLineNumbers: this.showCodeLineNumbers,
            showStatusBarStats: this.showStatusBarStats,
            customCSS: this.customCSS,
            cjkSpacing: this.cjkSpacing,
            sidebarOpen: this.sidebarOpen,
            sidebarWidth: this.sidebarWidth,
            defaultReadOnly: this.defaultReadOnly,
            editorEngine: this.editorEngine,
            autoPairBrackets: this.autoPairBrackets,
            tabSize: this.tabSize,
            bulletMarker: this.bulletMarker,
            spellcheck: this.spellcheck,
            codeBlockWrap: this.codeBlockWrap,
            defaultCodeLang: this.defaultCodeLang,
            softBreakAsBr: this.softBreakAsBr,
            enableEmoji: this.enableEmoji,
            imageInsertAction: this.imageInsertAction,
            imageCustomFolder: this.imageCustomFolder,
            encodeImagePath: this.encodeImagePath,
            pdfForceLightTheme: this.pdfForceLightTheme,
            pdfPageSize: this.pdfPageSize,
            pdfMargin: this.pdfMargin,
            htmlEmbedImages: this.htmlEmbedImages,
            translation: {
                baseURL: this.translationBaseURL,
                model: this.translationModel,
                targetLang: this.translationTargetLang,
                style: this.translationStyle,
                customPrompt: this.translationCustomPrompt,
                translateTables: this.bilingualTranslateTables,
                provider: this.translationProvider,
                ollamaBaseURL: this.ollamaBaseURL,
                ollamaModel: this.ollamaModel
            },
            ask: {
                reuseTranslationKey: this.askReuseTranslationKey,
                baseURL: this.askBaseURL,
                model: this.askModel,
                systemPrompt: this.askSystemPrompt,
                includeContext: this.askIncludeContext
            }
        };
    }

    importPortableDictionary(dict) {
        if (!dict || typeof dict !== 'object') return;
        if (typeof dict.followSystemAppearance === 'boolean') this.data.followSystemAppearance = dict.followSystemAppearance;
        if (dict.preferredLightTheme) this.preferredLightTheme = dict.preferredLightTheme;
        if (dict.preferredDarkTheme) this.preferredDarkTheme = dict.preferredDarkTheme;
        if (dict.theme && !this.followSystemAppearance) this.recordThemeSelection(dict.theme);
        if (typeof dict.restoreSession === 'boolean') this.data.restoreSession = dict.restoreSession;
        if (dict.startupBehavior) this.startupBehavior = dict.startupBehavior;
        if (typeof dict.autoSave === 'boolean') this.data.autoSave = dict.autoSave;
        if (dict.autoSaveDelay !== undefined) this.autoSaveDelay = dict.autoSaveDelay;
        if (dict.lineEnding) this.lineEnding = dict.lineEnding;
        if (dict.defaultFileExtension) this.defaultFileExtension = dict.defaultFileExtension;
        if (dict.externalChangeBehavior) this.externalChangeBehavior = dict.externalChangeBehavior;
        if (typeof dict.zoom === 'number') this.zoom = dict.zoom;
        if (typeof dict.lineHeight === 'number') this.lineHeight = dict.lineHeight;
        if (dict.pageWidth) this.data.pageWidth = String(dict.pageWidth);
        if (typeof dict.bodyFont === 'string') this.data.bodyFont = dict.bodyFont.trim();
        if (typeof dict.codeFont === 'string') this.data.codeFont = dict.codeFont.trim();
        if (typeof dict.showCodeLineNumbers === 'boolean') this.data.showCodeLineNumbers = dict.showCodeLineNumbers;
        if (typeof dict.showStatusBarStats === 'boolean') this.data.showStatusBarStats = dict.showStatusBarStats;
        if (typeof dict.customCSS === 'string') this.data.customCSS = dict.customCSS;
        if (typeof dict.cjkSpacing === 'boolean') this.data.cjkSpacing = dict.cjkSpacing;
        if (typeof dict.sidebarOpen === 'boolean') this.data.sidebarOpen = dict.sidebarOpen;
        if (dict.sidebarWidth !== undefined) this.sidebarWidth = dict.sidebarWidth;
        if (typeof dict.defaultReadOnly === 'boolean') this.data.defaultReadOnly = dict.defaultReadOnly;
        if (dict.editorEngine) this.editorEngine = dict.editorEngine;
        if (typeof dict.autoPairBrackets === 'boolean') this.data.autoPairBrackets = dict.autoPairBrackets;
        if (dict.tabSize !== undefined) this.tabSize = dict.tabSize;
        if (dict.bulletMarker) this.bulletMarker = dict.bulletMarker;
        if (typeof dict.spellcheck === 'boolean') this.data.spellcheck = dict.spellcheck;
        if (typeof dict.codeBlockWrap === 'boolean') this.data.codeBlockWrap = dict.codeBlockWrap;
        if (typeof dict.defaultCodeLang === 'string') this.data.defaultCodeLang = dict.defaultCodeLang.trim();
        if (typeof dict.softBreakAsBr === 'boolean') this.data.softBreakAsBr = dict.softBreakAsBr;
        if (typeof dict.enableEmoji === 'boolean') this.data.enableEmoji = dict.enableEmoji;
        if (dict.imageInsertAction) this.imageInsertAction = dict.imageInsertAction;
        if (typeof dict.imageCustomFolder === 'string') this.imageCustomFolder = dict.imageCustomFolder;
        if (typeof dict.encodeImagePath === 'boolean') this.data.encodeImagePath = dict.encodeImagePath;
        if (typeof dict.pdfForceLightTheme === 'boolean') this.data.pdfForceLightTheme = dict.pdfForceLightTheme;
        if (dict.pdfPageSize) this.pdfPageSize = dict.pdfPageSize;
        if (dict.pdfMargin) this.pdfMargin = dict.pdfMargin;
        if (typeof dict.htmlEmbedImages === 'boolean') this.data.htmlEmbedImages = dict.htmlEmbedImages;

        const tr = dict.translation;
        if (tr && typeof tr === 'object') {
            if (typeof tr.baseURL === 'string') this.data.translation.baseURL = tr.baseURL;
            if (typeof tr.model === 'string') this.data.translation.model = tr.model;
            if (tr.targetLang) this.data.translation.targetLang = tr.targetLang;
            if (tr.style) this.data.translation.style = tr.style;
            if (typeof tr.customPrompt === 'string') this.data.translation.customPrompt = tr.customPrompt;
            if (typeof tr.translateTables === 'boolean') this.data.translation.translateTables = tr.translateTables;
            if (tr.provider) this.translationProvider = tr.provider;
            if (typeof tr.ollamaBaseURL === 'string') this.ollamaBaseURL = tr.ollamaBaseURL;
            if (typeof tr.ollamaModel === 'string') this.ollamaModel = tr.ollamaModel;
        }
        const ak = dict.ask;
        if (ak && typeof ak === 'object') {
            if (typeof ak.reuseTranslationKey === 'boolean') this.data.ask.reuseTranslationKey = ak.reuseTranslationKey;
            if (typeof ak.baseURL === 'string') this.data.ask.baseURL = ak.baseURL;
            if (typeof ak.model === 'string') this.data.ask.model = ak.model;
            if (typeof ak.systemPrompt === 'string') this.data.ask.systemPrompt = ak.systemPrompt;
            if (typeof ak.includeContext === 'boolean') this.data.ask.includeContext = ak.includeContext;
        }
        this._save();
    }

    resetToDefaults() {
        const lastFolder = this.data.lastFolderPath || null;
        const recent = Array.isArray(this.data.recentFiles) ? this.data.recentFiles : [];
        const cachedTransModels = this.translationCachedModels;
        const cachedAskModels = Array.isArray(this.data.ask && this.data.ask.cachedModels) ? this.data.ask.cachedModels : [];
        this.data = structuredClone(DEFAULTS);
        this.data.lastFolderPath = lastFolder;
        this.data.recentFiles = recent;
        this.data.translation.cachedModels = cachedTransModels;
        this.data.ask.cachedModels = cachedAskModels;
        this._save();
    }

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
            startupBehavior: this.startupBehavior,
            autoSave: this.autoSave,
            autoSaveDelay: this.autoSaveDelay,
            lineEnding: this.lineEnding,
            defaultFileExtension: this.defaultFileExtension,
            externalChangeBehavior: this.externalChangeBehavior,
            zoom: this.zoom,
            lineHeight: this.lineHeight,
            pageWidth: this.pageWidth,
            bodyFont: this.bodyFont,
            codeFont: this.codeFont,
            showCodeLineNumbers: this.showCodeLineNumbers,
            showStatusBarStats: this.showStatusBarStats,
            customCSS: this.customCSS,
            cjkSpacing: this.cjkSpacing,
            sidebarOpen: this.sidebarOpen,
            sidebarWidth: this.sidebarWidth,
            defaultReadOnly: this.defaultReadOnly,
            editorEngine: this.editorEngine,
            autoPairBrackets: this.autoPairBrackets,
            tabSize: this.tabSize,
            bulletMarker: this.bulletMarker,
            spellcheck: this.spellcheck,
            codeBlockWrap: this.codeBlockWrap,
            defaultCodeLang: this.defaultCodeLang,
            softBreakAsBr: this.softBreakAsBr,
            enableEmoji: this.enableEmoji,
            imageInsertAction: this.imageInsertAction,
            imageCustomFolder: this.imageCustomFolder,
            encodeImagePath: this.encodeImagePath,
            pdfForceLightTheme: this.pdfForceLightTheme,
            pdfPageSize: this.pdfPageSize,
            pdfMargin: this.pdfMargin,
            htmlEmbedImages: this.htmlEmbedImages,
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
                provider: this.translationProvider,
                ollamaBaseURL: this.ollamaBaseURL,
                ollamaModel: this.ollamaModel,
                appleOfflineSupported: false,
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
