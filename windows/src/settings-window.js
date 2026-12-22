'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow, app, dialog, nativeTheme, shell } = require('electron');
const { MediaExportUtils, SessionStore } = require('./core');

class SettingsWindowController {
    constructor(deps) {
        this.deps = deps; // { preferences, secretStore, translationService, resourceLocator, themeWindowStyle, useMica, onPreferencesChanged, onPreviewPreferences, onRevertPreview, onOpenShortcuts }
        this.win = null;
        this.isWebReady = false;
        this.pendingTab = 'general';
        this.hasActivePreview = false;
        this.didSaveSincePreview = true;
    }

    get isAlive() {
        return Boolean(this.win && !this.win.isDestroyed() && this.win.webContents && !this.win.webContents.isDestroyed());
    }

    get webContentsId() {
        return this.isAlive ? this.win.webContents.id : null;
    }

    callRenderer(fnName, ...args) {
        if (!this.isAlive || !this.isWebReady) return;
        this.win.webContents.send('native-call', fnName, args);
    }

    show(tab = 'general') {
        this.pendingTab = tab || 'general';
        if (this.isAlive) {
            this.callRenderer('switchTab', this.pendingTab);
            this.pushSettings();
            if (this.win.isMinimized()) this.win.restore();
            this.win.focus();
            return;
        }

        const { preferences, resourceLocator, themeWindowStyle, useMica } = this.deps;
        const effectiveTheme = preferences.effectiveTheme(nativeTheme.shouldUseDarkColors);
        const style = themeWindowStyle(effectiveTheme);
        const isWin = process.platform === 'win32';

        this.win = new BrowserWindow({
            width: 780,
            height: 600,
            minWidth: 680,
            minHeight: 480,
            title: 'JuiceMD 设置',
            icon: resourceLocator.iconPath(),
            autoHideMenuBar: true,
            backgroundColor: useMica ? '#00000000' : style.bg,
            ...(isWin ? {
                ...(useMica ? { backgroundMaterial: 'mica' } : {}),
                titleBarStyle: 'hidden',
                titleBarOverlay: {
                    color: useMica ? '#00000000' : style.overlayBg,
                    symbolColor: style.symbol,
                    height: 38
                }
            } : {}),
            webPreferences: {
                preload: path.join(__dirname, 'preload.js'),
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true
            }
        });

        this.win.on('close', () => {
            if (this.hasActivePreview && !this.didSaveSincePreview) {
                this._revertPreview();
            }
        });

        this.win.on('closed', () => {
            this.win = null;
            this.isWebReady = false;
            if (typeof this.deps.onClosed === 'function') {
                this.deps.onClosed();
            }
        });

        const resDir = resourceLocator.webResourcesDirectory();
        if (resDir) {
            this.win.loadFile(path.join(resDir, 'settings.html'), {
                query: {
                    vibrancy: useMica ? '1' : '0',
                    theme: effectiveTheme,
                    tab: this.pendingTab
                }
            });
        }
    }

    applyAppearance(theme) {
        if (!this.isAlive) return;
        const { themeWindowStyle, useMica } = this.deps;
        const style = themeWindowStyle(theme);
        if (!useMica) {
            this.win.setBackgroundColor(style.bg);
        }
        if (process.platform === 'win32' && typeof this.win.setTitleBarOverlay === 'function') {
            try {
                this.win.setTitleBarOverlay({
                    color: useMica ? '#00000000' : style.overlayBg,
                    symbolColor: style.symbol,
                    height: 38
                });
            } catch {}
        }
    }

    pushSettings() {
        const { preferences, secretStore, translationService } = this.deps;
        this.callRenderer('receiveSettings', preferences.toDictionary(secretStore, translationService, nativeTheme.shouldUseDarkColors));
    }

    _revertPreview() {
        this.hasActivePreview = false;
        this.didSaveSincePreview = true;
        const resolved = this.deps.preferences.effectiveTheme(nativeTheme.shouldUseDarkColors);
        this.applyAppearance(resolved);
        this.deps.onRevertPreview();
    }

    async handleAction(action, payload = {}) {
        const { preferences, secretStore, translationService } = this.deps;
        switch (action) {
            case 'ready':
                this.isWebReady = true;
                this.pushSettings();
                if (this.deps.updater) {
                    this.pushUpdaterState(this.deps.updater.getState());
                }
                this.callRenderer('switchTab', this.pendingTab);
                break;

            case 'getSettings':
                this.pushSettings();
                break;

            case 'previewSettings':
                this.hasActivePreview = true;
                this.didSaveSincePreview = false;
                if (payload.theme) this.applyAppearance(payload.theme);
                this.deps.onPreviewPreferences(payload);
                break;

            case 'revertSettingsPreview':
                this._revertPreview();
                break;

            case 'saveSettings':
                this._applyAndSave(payload);
                this.hasActivePreview = false;
                this.didSaveSincePreview = true;
                this.pushSettings();
                this.deps.onPreferencesChanged();
                break;

            case 'closeSettingsWindow':
                if (this.isAlive) this.win.close();
                break;

            case 'openShortcuts':
                this.deps.onOpenShortcuts();
                break;

            case 'openLink':
                if (payload.href && /^https?:\/\//i.test(payload.href)) {
                    shell.openExternal(payload.href);
                }
                break;

            case 'clearTranslationCache':
                translationService.cache.clear();
                this.pushSettings();
                this.callRenderer('showToast', '已清空本地译文缓存');
                break;

            case 'exportSettingsConfig':
                await this._exportConfig();
                break;

            case 'importSettingsConfig':
                await this._importConfig();
                break;

            case 'openDataDirectory': {
                const dir = path.join(app.getPath('appData'), 'JuiceMD');
                fs.mkdirSync(dir, { recursive: true });
                shell.openPath(dir);
                break;
            }

            case 'resetPreferences':
                await this._resetPrefs();
                break;

            case 'checkForUpdates':
                await this._checkUpdates();
                break;

            case 'startInAppUpdate':
                if (this.deps.updater) {
                    this.deps.updater.startUpdate();
                }
                break;

            case 'cancelInAppUpdate':
                if (this.deps.updater) {
                    this.deps.updater.cancelDownload();
                }
                break;

            case 'restartToApplyUpdate':
                if (this.deps.updater) {
                    this.deps.updater.restartToApplyUpdate();
                }
                break;

            case 'fetchModels':
                await this._fetchModels(payload);
                break;

            case 'testTranslationConnection':
                await this._testTranslation(payload);
                break;

            case 'testAskConnection':
                await this._testAsk(payload);
                break;

            case 'checkLocalProviders': {
                const info = await this.deps.translationService.checkLocalProviders();
                this.callRenderer('receiveLocalProviders', info);
                break;
            }

            default:
                break;
        }
    }

    _applyAndSave(payload) {
        const { preferences, secretStore } = this.deps;
        if (typeof payload.followSystemAppearance === 'boolean') preferences.followSystemAppearance = payload.followSystemAppearance;
        if (payload.preferredLightTheme) preferences.preferredLightTheme = payload.preferredLightTheme;
        if (payload.preferredDarkTheme) preferences.preferredDarkTheme = payload.preferredDarkTheme;
        if (payload.theme && !preferences.followSystemAppearance) preferences.recordThemeSelection(payload.theme);

        const effectiveTheme = preferences.effectiveTheme(nativeTheme.shouldUseDarkColors);
        this.applyAppearance(effectiveTheme);

        if (payload.startupBehavior) {
            preferences.startupBehavior = payload.startupBehavior;
        } else if (typeof payload.restoreSession === 'boolean') {
            preferences.restoreSession = payload.restoreSession;
            preferences.startupBehavior = payload.restoreSession ? 'restore' : 'welcome';
        }
        if (preferences.startupBehavior !== 'restore') {
            new SessionStore().clear();
        }

        if (typeof payload.autoSave === 'boolean') preferences.autoSave = payload.autoSave;
        if (payload.autoSaveDelay !== undefined) preferences.autoSaveDelay = payload.autoSaveDelay;
        if (payload.lineEnding) preferences.lineEnding = payload.lineEnding;
        if (payload.defaultFileExtension) preferences.defaultFileExtension = payload.defaultFileExtension;
        if (payload.externalChangeBehavior) preferences.externalChangeBehavior = payload.externalChangeBehavior;

        if (typeof payload.zoom === 'number') preferences.zoom = payload.zoom;
        if (typeof payload.lineHeight === 'number') preferences.lineHeight = payload.lineHeight;
        if (payload.pageWidth) preferences.pageWidth = String(payload.pageWidth);
        if (typeof payload.bodyFont === 'string') preferences.bodyFont = payload.bodyFont;
        if (typeof payload.codeFont === 'string') preferences.codeFont = payload.codeFont;
        if (typeof payload.showCodeLineNumbers === 'boolean') preferences.showCodeLineNumbers = payload.showCodeLineNumbers;
        if (typeof payload.showStatusBarStats === 'boolean') preferences.showStatusBarStats = payload.showStatusBarStats;
        if (typeof payload.customCSS === 'string') preferences.customCSS = payload.customCSS;
        if (typeof payload.cjkSpacing === 'boolean') preferences.cjkSpacing = payload.cjkSpacing;

        if (typeof payload.sidebarOpen === 'boolean') preferences.sidebarOpen = payload.sidebarOpen;
        if (typeof payload.defaultReadOnly === 'boolean') preferences.defaultReadOnly = payload.defaultReadOnly;
        if (payload.editorEngine) preferences.editorEngine = payload.editorEngine;
        if (typeof payload.autoPairBrackets === 'boolean') preferences.autoPairBrackets = payload.autoPairBrackets;
        if (payload.tabSize !== undefined) preferences.tabSize = payload.tabSize;
        if (payload.bulletMarker) preferences.bulletMarker = payload.bulletMarker;
        if (typeof payload.spellcheck === 'boolean') preferences.spellcheck = payload.spellcheck;
        if (typeof payload.codeBlockWrap === 'boolean') preferences.codeBlockWrap = payload.codeBlockWrap;
        if (typeof payload.defaultCodeLang === 'string') preferences.defaultCodeLang = payload.defaultCodeLang;
        if (typeof payload.softBreakAsBr === 'boolean') preferences.softBreakAsBr = payload.softBreakAsBr;
        if (typeof payload.enableEmoji === 'boolean') preferences.enableEmoji = payload.enableEmoji;

        if (payload.imageInsertAction) preferences.imageInsertAction = payload.imageInsertAction;
        if (typeof payload.imageCustomFolder === 'string') preferences.imageCustomFolder = payload.imageCustomFolder;
        if (typeof payload.encodeImagePath === 'boolean') preferences.encodeImagePath = payload.encodeImagePath;
        if (typeof payload.pdfForceLightTheme === 'boolean') preferences.pdfForceLightTheme = payload.pdfForceLightTheme;
        if (payload.pdfPageSize) preferences.pdfPageSize = payload.pdfPageSize;
        if (payload.pdfMargin) preferences.pdfMargin = payload.pdfMargin;
        if (typeof payload.htmlEmbedImages === 'boolean') preferences.htmlEmbedImages = payload.htmlEmbedImages;

        const tr = payload.translation;
        if (tr && typeof tr === 'object') {
            if (tr.clearApiKey) secretStore.deepSeekAPIKey = '';
            else if (typeof tr.apiKey === 'string' && tr.apiKey.trim()) secretStore.deepSeekAPIKey = tr.apiKey;
            if (typeof tr.baseURL === 'string') preferences.translationBaseURL = tr.baseURL.trim() || 'https://api.deepseek.com';
            if (typeof tr.model === 'string') preferences.translationModel = tr.model.trim() || preferences.translationCachedModels[0] || '';
            if (tr.targetLang) preferences.translationTargetLang = tr.targetLang;
            if (tr.style) preferences.translationStyle = tr.style;
            if (typeof tr.customPrompt === 'string') preferences.translationCustomPrompt = tr.customPrompt;
            if (typeof tr.translateTables === 'boolean') preferences.bilingualTranslateTables = tr.translateTables;
            if (tr.provider) preferences.translationProvider = tr.provider;
            if (typeof tr.ollamaBaseURL === 'string') preferences.ollamaBaseURL = tr.ollamaBaseURL;
            if (typeof tr.ollamaModel === 'string') preferences.ollamaModel = tr.ollamaModel;
        }

        const ak = payload.ask;
        if (ak && typeof ak === 'object') {
            if (typeof ak.reuseTranslationKey === 'boolean') preferences.askReuseTranslationKey = ak.reuseTranslationKey;
            if (ak.clearApiKey) secretStore.askAPIKey = '';
            else if (typeof ak.apiKey === 'string' && ak.apiKey.trim()) secretStore.askAPIKey = ak.apiKey;
            if (typeof ak.baseURL === 'string') preferences.askBaseURL = ak.baseURL.trim() || 'https://api.deepseek.com';
            if (typeof ak.model === 'string') preferences.askModel = ak.model.trim() || preferences.askCachedModels[0] || '';
            if (typeof ak.systemPrompt === 'string') preferences.askSystemPrompt = ak.systemPrompt;
            if (typeof ak.includeContext === 'boolean') preferences.askIncludeContext = ak.includeContext;
        }
    }

    async _exportConfig() {
        if (!this.isAlive) return;
        const r = await dialog.showSaveDialog(this.win, {
            title: '导出配置',
            defaultPath: 'juicemd-settings.json',
            filters: [{ name: 'JSON 配置文件', extensions: ['json'] }]
        });
        if (r.canceled || !r.filePath) return;
        try {
            const json = JSON.stringify(this.deps.preferences.exportPortableDictionary(), null, 2);
            fs.writeFileSync(r.filePath, json, 'utf8');
            this.callRenderer('showToast', '已导出配置（不含密钥）');
        } catch (err) {
            dialog.showErrorBox('导出配置失败', err.message || String(err));
        }
    }

    async _importConfig() {
        if (!this.isAlive) return;
        const r = await dialog.showOpenDialog(this.win, {
            title: '导入配置',
            properties: ['openFile'],
            filters: [{ name: 'JSON 配置文件', extensions: ['json'] }]
        });
        if (r.canceled || !r.filePaths[0]) return;
        try {
            const parsed = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error('配置文件不是有效的 JSON 对象。');
            }
            this.deps.preferences.importPortableDictionary(parsed);
            this.hasActivePreview = false;
            this.didSaveSincePreview = true;
            const resolved = this.deps.preferences.effectiveTheme(nativeTheme.shouldUseDarkColors);
            this.applyAppearance(resolved);
            this.pushSettings();
            this.deps.onPreferencesChanged();
            this.callRenderer('showToast', '配置已导入并生效');
        } catch (err) {
            dialog.showErrorBox('导入配置失败', err.message || String(err));
        }
    }

    async _resetPrefs() {
        if (!this.isAlive) return;
        const r = await dialog.showMessageBox(this.win, {
            type: 'warning',
            title: '恢复默认设置',
            message: '恢复默认设置？',
            detail: '将重置除 API Key 外的全部外观、编辑与导出配置，此操作不可撤销。',
            buttons: ['恢复默认', '取消'],
            defaultId: 1,
            cancelId: 1
        });
        if (r.response !== 0) return;
        this.deps.preferences.resetToDefaults();
        this.hasActivePreview = false;
        this.didSaveSincePreview = true;
        const resolved = this.deps.preferences.effectiveTheme(nativeTheme.shouldUseDarkColors);
        this.applyAppearance(resolved);
        this.pushSettings();
        this.deps.onPreferencesChanged();
        this.callRenderer('showToast', '已恢复默认设置');
    }

    pushUpdaterState(state) {
        if (!this.isWebReady) return;
        this.callRenderer('receiveUpdateState', state);
    }

    async _checkUpdates() {
        if (!this.deps.updater) return;
        await this.deps.updater.checkForUpdates();
        this.pushUpdaterState(this.deps.updater.getState());
    }

    async _fetchModels(payload) {
        const { preferences, translationService } = this.deps;
        const target = payload.target || 'translation';
        const fallbackToAsk = target === 'ask';
        const reuse = typeof payload.reuseTranslationKey === 'boolean' ? payload.reuseTranslationKey : preferences.askReuseTranslationKey;
        const baseURL = payload.baseURL ?? (fallbackToAsk ? preferences.askBaseURL : preferences.translationBaseURL);
        const res = await translationService.fetchAvailableModels({
            apiKey: payload.apiKey,
            baseURL,
            fallbackToAskKey: fallbackToAsk,
            reuseTranslationKey: reuse
        });
        if (res.ok) {
            const models = res.models;
            if (fallbackToAsk) {
                preferences.askCachedModels = models;
                if ((!preferences.askModel || !models.includes(preferences.askModel)) && models.length > 0) preferences.askModel = models[0];
            } else {
                preferences.translationCachedModels = models;
                if ((!preferences.translationModel || !models.includes(preferences.translationModel)) && models.length > 0) preferences.translationModel = models[0];
                if (preferences.askReuseTranslationKey && preferences.askBaseURL === baseURL) {
                    preferences.askCachedModels = models;
                    if ((!preferences.askModel || !models.includes(preferences.askModel)) && models.length > 0) preferences.askModel = models[0];
                }
            }
            this.deps.onPreferencesChanged();
            this.callRenderer('receiveModelsList', { ok: true, target, models });
        } else {
            this.callRenderer('receiveModelsList', { ok: false, target, message: (res.error && res.error.message) || '拉取模型列表失败' });
        }
    }

    async _testTranslation(payload) {
        const { preferences, translationService } = this.deps;
        const res = await translationService.testConnection({
            apiKey: payload.apiKey,
            baseURL: payload.baseURL ?? preferences.translationBaseURL,
            model: payload.model ?? preferences.translationModel
        });
        this.callRenderer('receiveTranslationTestResult', {
            ok: res.ok,
            message: res.ok ? res.message : (res.error && res.error.message) || '连接失败'
        });
    }

    async _testAsk(payload) {
        const { preferences, translationService } = this.deps;
        const res = await translationService.testConnection({
            apiKey: payload.apiKey,
            baseURL: payload.baseURL ?? preferences.askBaseURL,
            model: payload.model ?? preferences.askModel,
            fallbackToAskKey: true,
            reuseTranslationKey: typeof payload.reuseTranslationKey === 'boolean' ? payload.reuseTranslationKey : preferences.askReuseTranslationKey
        });
        this.callRenderer('receiveAskTestResult', {
            ok: res.ok,
            message: res.ok ? res.message : (res.error && res.error.message) || '连接失败'
        });
    }
}

module.exports = { SettingsWindowController };
