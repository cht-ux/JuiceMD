'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
    app,
    BrowserWindow,
    Menu,
    clipboard,
    dialog,
    ipcMain,
    nativeTheme,
    protocol,
    safeStorage,
    shell
} = require('electron');

const {
    DocumentModel,
    TabManager,
    WorkspaceModel,
    SessionStore,
    MediaExportUtils,
    TranslationCache,
    normalizePathForCompare,
    isWindows11MicaSupported,
    parseJuiceURL,
    parseFilePathWithLine
} = require('./core');
const { Preferences } = require('./preferences');
const { SecretStore } = require('./secret-store');
const { TranslationService } = require('./translation-service');
const { AnnotationStore } = require('./annotation-store');
const { WindowsUpdater } = require('./updater');
const { buildApplicationMenu } = require('./menu-builder');
const { SettingsWindowController } = require('./settings-window');

const annotationStore = new AnnotationStore();

const USE_MICA = isWindows11MicaSupported(process.platform, os.release());

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'tiff', 'avif', 'heic']);
const BLOCKED_EXECUTABLE_EXTENSIONS = new Set([
    'app', 'exe', 'bat', 'cmd', 'msi', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh',
    'ps1', 'scr', 'com', 'hta', 'sh', 'command', 'tool', 'pkg', 'dmg', 'cpl'
]);

const MIME_TYPES = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.bmp': 'image/bmp',
    '.ico': 'image/x-icon',
    '.tiff': 'image/tiff',
    '.tif': 'image/tiff',
    '.avif': 'image/avif',
    '.heic': 'image/heic',
    '.pdf': 'application/pdf',
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8'
};

protocol.registerSchemesAsPrivileged([
    {
        scheme: 'juicemd-local',
        privileges: {
            standard: true,
            secure: true,
            supportFetchAPI: true,
            corsEnabled: true,
            bypassCSP: true
        }
    }
]);

const ResourceLocator = {
    webResourcesDirectory() {
        const candidates = [
            path.join(process.resourcesPath || '', 'WebResources'),
            path.join(__dirname, '..', '..', 'Sources', 'JuiceMD', 'Resources')
        ];
        for (const dir of candidates) {
            if (dir && fs.existsSync(path.join(dir, 'editor.html'))) {
                return dir;
            }
        }
        return null;
    },

    sampleWelcomeFile() {
        const candidates = [
            path.join(process.resourcesPath || '', 'Samples', 'Welcome-to-JuiceMD.md'),
            path.join(__dirname, '..', '..', 'Samples', 'Welcome-to-JuiceMD.md')
        ];
        for (const file of candidates) {
            if (file && fs.existsSync(file)) return file;
        }
        return null;
    },

    iconPath() {
        const candidates = [
            path.join(__dirname, '..', 'build', 'icon.ico'),
            path.join(process.resourcesPath || '', 'icon.ico')
        ];
        for (const file of candidates) {
            if (file && fs.existsSync(file)) return file;
        }
        return undefined;
    }
};

function themeWindowStyle(theme) {
    switch (theme) {
        case 'carbon':
            return { bg: '#14161a', overlayBg: '#0f1114', symbol: '#e2e8f0' };
        case 'night':
            return { bg: '#363b40', overlayBg: '#2e3236', symbol: '#e2e8f0' };
        case 'newsprint':
            return { bg: '#f3f2ee', overlayBg: '#eae8e1', symbol: '#2c313a' };
        case 'pixyll':
            return { bg: '#ffffff', overlayBg: '#f9f9fa', symbol: '#2c313a' };
        case 'gothic':
            return { bg: '#fcfcfc', overlayBg: '#f3f4f6', symbol: '#2c313a' };
        default:
            return { bg: '#ffffff', overlayBg: '#f6f7f8', symbol: '#2c313a' };
    }
}

function makeRelativePath(targetPath, baseDir) {
    if (!baseDir) return targetPath;
    const rel = path.relative(baseDir, targetPath);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        return rel.split(path.sep).join('/');
    }
    return targetPath;
}

function extractCliInputs(argv, cwd = process.cwd()) {
    const startIdx = app.isPackaged ? 1 : 2;
    const out = [];
    for (let i = startIdx; i < argv.length; i++) {
        const arg = argv[i];
        if (!arg) continue;
        if (/^juicemd:\/\//i.test(arg)) {
            const req = parseJuiceURL(arg);
            if (req) out.push(req);
            continue;
        }
        if (arg.startsWith('-')) continue;
        const parsed = parseFilePathWithLine(arg, (p) => {
            const res = path.isAbsolute(p) ? p : path.resolve(cwd || process.cwd(), p);
            return fs.existsSync(res);
        });
        const resolved = path.isAbsolute(parsed.path) ? parsed.path : path.resolve(cwd || process.cwd(), parsed.path);
        if (fs.existsSync(resolved)) {
            out.push({ kind: 'path', path: resolved, line: parsed.line, newWindow: false });
        }
    }
    return out;
}

let preferences;
let secretStore;
let translationService;
let updater = null;
let settingsWindowController = null;
const controllers = new Set();
const controllersByWebContentsId = new Map();
let lastFocusedController = null;
let currentAppMenu = null;

function syncNativeThemeSource() {
    if (!preferences) return;
    if (preferences.followSystemAppearance) {
        nativeTheme.themeSource = 'system';
    } else {
        const t = preferences.theme;
        nativeTheme.themeSource = (t === 'night' || t === 'carbon') ? 'dark' : 'light';
    }
}

function openSettingsWindow(tab = 'general') {
    if (!settingsWindowController) {
        settingsWindowController = new SettingsWindowController({
            preferences,
            secretStore,
            translationService,
            updater,
            resourceLocator: ResourceLocator,
            themeWindowStyle,
            useMica: USE_MICA,
            onPreferencesChanged: () => {
                syncNativeThemeSource();
                rebuildAppMenu();
                broadcastPreferencesToAllWindows();
                for (const c of controllers) {
                    if (c.isAlive) c.execEditorCommand('showToast', '设置已保存');
                }
            },
            onPreviewPreferences: (prefs) => {
                for (const c of controllers) {
                    if (!c.isAlive) continue;
                    if (prefs.theme) c.applyWindowAppearance(prefs.theme);
                    c.callRenderer('previewPreferences', prefs);
                }
            },
            onRevertPreview: () => {
                broadcastPreferencesToAllWindows();
            },
            onOpenShortcuts: () => {
                (getActiveController() || createWindow()).execEditorCommand('showShortcuts');
            },
            onClosed: () => {
                settingsWindowController = null;
            }
        });
    }
    settingsWindowController.show(tab);
}

function getActiveController() {
    const focused = BrowserWindow.getFocusedWindow();
    if (focused && !focused.isDestroyed() && focused.webContents && !focused.webContents.isDestroyed()) {
        const match = controllersByWebContentsId.get(focused.webContents.id);
        if (match && match.isAlive) return match;
    }
    if (lastFocusedController && lastFocusedController.isAlive) {
        return lastFocusedController;
    }
    for (const c of controllers) {
        if (c.isAlive) return c;
    }
    return null;
}

function rebuildAppMenu() {
    const handlers = {
        newTab: () => (getActiveController() || createWindow()).newUntitledTab(),
        newWindow: () => createWindow({ allowSessionRestore: controllers.size === 0 }),
        openFile: () => (getActiveController() || createWindow()).openFileDialog(),
        openFolder: () => (getActiveController() || createWindow()).openFolderDialog(),
        quickOpen: () => getActiveController()?.execEditorCommand('quickOpen'),
        save: () => getActiveController()?.saveDocument(false),
        saveAs: () => getActiveController()?.saveDocument(true),
        exportPDF: () => getActiveController()?.exportPDF(),
        exportHTML: () => getActiveController()?.exportHTML(),
        print: () => getActiveController()?.printDocument(),
        closeTab: () => getActiveController()?.closeCurrentTabOrWindow(),
        closeWindow: () => {
            const c = getActiveController();
            if (c && c.isAlive) c.win.close();
        },
        openSettings: () => openSettingsWindow('general'),
        quit: () => app.quit(),
        exec: (cmd, arg) => getActiveController()?.execEditorCommand(cmd, arg),
        selectPageWidth: (width) => {
            preferences.pageWidth = width;
            for (const c of controllers) {
                c.execEditorCommand('setPageWidth', width);
            }
        },
        selectTheme: (theme) => {
            preferences.followSystemAppearance = false;
            preferences.recordThemeSelection(theme);
            syncNativeThemeSource();
            rebuildAppMenu();
            for (const c of controllers) {
                c.applyResolvedTheme(theme, false);
            }
            if (settingsWindowController) {
                settingsWindowController.applyAppearance(theme);
                settingsWindowController.pushSettings();
            }
        },
        toggleFollowSystemAppearance: () => {
            const next = !preferences.followSystemAppearance;
            preferences.followSystemAppearance = next;
            syncNativeThemeSource();
            const resolved = preferences.effectiveTheme(nativeTheme.shouldUseDarkColors);
            rebuildAppMenu();
            for (const c of controllers) {
                c.applyResolvedTheme(resolved, next);
            }
            if (settingsWindowController) {
                settingsWindowController.applyAppearance(resolved);
                settingsWindowController.pushSettings();
            }
        },
        toggleFullscreen: () => {
            const c = getActiveController();
            if (c && c.isAlive) c.win.setFullScreen(!c.win.isFullScreen());
        },
        toggleDevTools: () => {
            const c = getActiveController();
            if (c && c.isAlive) c.win.webContents.toggleDevTools();
        },
        prevTab: () => getActiveController()?.selectPreviousTab(),
        nextTab: () => getActiveController()?.selectNextTab(),
        toggleMaximize: () => {
            const c = getActiveController();
            if (!c || !c.isAlive) return;
            if (c.win.isMaximized()) c.win.unmaximize();
            else c.win.maximize();
        },
        openSampleGuide: () => (getActiveController() || createWindow()).openSampleGuide(),
        checkForUpdates: () => (getActiveController() || createWindow()).checkForUpdates({ silentIfLatest: false, showModal: true }),
        showAbout: () => showAboutDialog()
    };

    currentAppMenu = buildApplicationMenu(
        handlers,
        preferences.effectiveTheme(nativeTheme.shouldUseDarkColors),
        preferences.followSystemAppearance
    );
    Menu.setApplicationMenu(currentAppMenu);
}

function showAboutDialog() {
    const parent = getActiveController()?.win;
    const archLabel = process.arch === 'arm64' ? 'Windows ARM64 原生版' : 'Windows x64 原生版';
    const version = app.getVersion() || '2.5.1';
    dialog.showMessageBox(parent || undefined, {
        type: 'info',
        title: '关于 JuiceMD',
        message: 'JuiceMD',
        detail: `版本 ${version} (${archLabel})\n\n受 Typora 启发的轻量原生桌面 Markdown 阅读与写作应用。\n支持 Windows 11 Mica 材质、原生右键菜单、独立设置窗口、左右分屏、实时无缝渲染、多标签页、划词与双语对照翻译、AI 问答及 PDF/HTML 导出。`,
        buttons: ['好']
    });
}

function broadcastPreferencesToAllWindows() {
    const resolved = preferences.effectiveTheme(nativeTheme.shouldUseDarkColors);
    const dict = preferences.toDictionary(secretStore, translationService, nativeTheme.shouldUseDarkColors);
    for (const c of controllers) {
        if (!c.isAlive) continue;
        c.applyWindowAppearance(resolved);
        c.applyNativeSpellcheck(preferences.spellcheck);
        c.pushSettingsToWeb();
        c.callRenderer('applyPreferences', dict);
    }
}

function saveUnifiedSession() {
    if (!preferences.restoreSession) {
        new SessionStore().clear();
        return;
    }
    const list = Array.from(controllers);
    if (list.length === 0) return;
    const snapshots = list.map(c => SessionStore.buildSnapshot(c.tabManager, c.discardedUntitledIDs));
    const activeCtrl = getActiveController();
    const activeIdx = Math.max(0, list.indexOf(activeCtrl));
    const merged = SessionStore.mergeSnapshots(snapshots, activeIdx);
    new SessionStore().save(merged);
}

class WindowController {
    constructor({ initialFilePath = null, initialFolderPath = null, allowSessionRestore = true } = {}) {
        this.tabManager = new TabManager();
        this.workspace = new WorkspaceModel();
        this.sessionStore = new SessionStore();
        this.isWebReady = false;
        this.pendingLoads = [];
        this.pendingPrompts = new Map();
        this.discardedUntitledIDs = new Set();
        this._sessionSaveTimer = null;
        this._autoSaveTimer = null;
        this.isForceClosing = false;
        this.isCloseConfirmInFlight = false;

        const effectiveTheme = preferences.effectiveTheme(nativeTheme.shouldUseDarkColors);
        const style = themeWindowStyle(effectiveTheme);
        const isWin = process.platform === 'win32';
        this.win = new BrowserWindow({
            width: 1200,
            height: 790,
            minWidth: 680,
            minHeight: 460,
            title: 'JuiceMD',
            icon: ResourceLocator.iconPath(),
            backgroundColor: USE_MICA ? '#00000000' : style.bg,
            ...(isWin ? {
                ...(USE_MICA ? { backgroundMaterial: 'mica' } : {}),
                titleBarStyle: 'hidden',
                titleBarOverlay: {
                    color: USE_MICA ? '#00000000' : style.overlayBg,
                    symbolColor: style.symbol,
                    height: 38
                }
            } : {}),
            webPreferences: {
                preload: path.join(__dirname, 'preload.js'),
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
                spellcheck: true
            }
        });

        this.webContentsId = this.win.webContents.id;
        this.applyNativeSpellcheck(preferences.spellcheck);
        controllers.add(this);
        controllersByWebContentsId.set(this.webContentsId, this);
        lastFocusedController = this;

        if (initialFolderPath) {
            this.workspace.setRoot(initialFolderPath);
            preferences.lastFolderPath = initialFolderPath;
        } else if (initialFilePath) {
            this.workspace.setRoot(path.dirname(initialFilePath));
        } else if (preferences.lastFolderPath) {
            this.workspace.setRoot(preferences.lastFolderPath);
        }

        this._bindWindowEvents();

        const resDir = ResourceLocator.webResourcesDirectory();
        if (resDir) {
            this.win.loadFile(path.join(resDir, 'editor.html'), {
                query: {
                    vibrancy: USE_MICA ? '1' : '0',
                    theme: effectiveTheme
                }
            });
        } else {
            this.win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
                '<html><body style="font-family:Segoe UI,sans-serif;padding:40px;"><h2>JuiceMD 资源加载失败</h2><p>未找到 WebResources/editor.html</p></body></html>'
            ));
        }

        if (initialFolderPath) {
            this.loadWelcomeOrEmpty();
        } else if (allowSessionRestore && preferences.startupBehavior === 'restore') {
            this.restoreSessionOrFallback(initialFilePath);
        } else if (initialFilePath) {
            this.openFile(initialFilePath);
        } else if (preferences.startupBehavior === 'blank') {
            const runBlank = () => {
                this.tabManager.newUntitledTab('', false);
                this.pushActiveDocumentToWeb();
            };
            if (this.isWebReady) runBlank();
            else this.pendingLoads.push(runBlank);
        } else {
            this.loadWelcomeOrEmpty();
        }
    }

    get activeTab() {
        if (this.tabManager.activeTab) return this.tabManager.activeTab;
        return this.tabManager.newUntitledTab();
    }

    get isAlive() {
        return Boolean(
            this.win &&
            !this.win.isDestroyed() &&
            this.win.webContents &&
            !this.win.webContents.isDestroyed()
        );
    }

    _bindWindowEvents() {
        this.win.on('focus', () => {
            lastFocusedController = this;
        });

        this.win.on('blur', () => {
            this.flushAutoSaveNow();
        });

        this.win.webContents.setWindowOpenHandler(({ url }) => {
            if (/^(https?:|mailto:)/i.test(url)) {
                shell.openExternal(url);
            }
            return { action: 'deny' };
        });

        this.win.webContents.on('will-navigate', (e, url) => {
            try {
                const parsed = new URL(url);
                if (parsed.protocol === 'file:' && parsed.pathname.endsWith('/editor.html')) {
                    if (parsed.hash && parsed.hash.length > 1) {
                        e.preventDefault();
                        this.callRenderer('scrollToAnchor', decodeURIComponent(parsed.hash.slice(1)));
                    }
                    return;
                }
            } catch {}
            e.preventDefault();
            if (/^(https?:|mailto:)/i.test(url)) {
                shell.openExternal(url);
            }
        });

        this.win.on('close', (e) => {
            if (this.isForceClosing) {
                this.saveSessionNow();
                return;
            }
            if (this.tabManager.dirtyTabs.length === 0) {
                if (this.isWebReady && this.isAlive && !this.isCloseConfirmInFlight) {
                    e.preventDefault();
                    this.isCloseConfirmInFlight = true;
                    this.snapshotActiveTab().finally(() => {
                        this.isCloseConfirmInFlight = false;
                        this.saveSessionNow();
                        this.isForceClosing = true;
                        if (this.isAlive) this.win.close();
                    });
                } else {
                    this.saveSessionNow();
                }
                return;
            }
            e.preventDefault();
            if (this.isCloseConfirmInFlight) return;
            this.isCloseConfirmInFlight = true;
            this.snapshotActiveTab()
                .then(() => this.confirmCloseAllDirtyTabs())
                .then((proceed) => {
                    this.isCloseConfirmInFlight = false;
                    if (proceed && !this.win.isDestroyed()) {
                        this.saveSessionNow();
                        this.isForceClosing = true;
                        this.win.close();
                    } else if (!proceed && updater) {
                        updater.notifyQuitCancelled();
                    }
                });
        });

        this.win.on('closed', () => {
            clearTimeout(this._sessionSaveTimer);
            this._sessionSaveTimer = null;
            clearTimeout(this._autoSaveTimer);
            this._autoSaveTimer = null;
            for (const tab of this.tabManager.tabs) {
                tab.doc.stopWatching();
            }
            for (const resolver of this.pendingPrompts.values()) {
                resolver({ ok: false, value: '' });
            }
            this.pendingPrompts.clear();
            controllersByWebContentsId.delete(this.webContentsId);
            controllers.delete(this);
            if (lastFocusedController === this) {
                lastFocusedController = controllers.values().next().value || null;
            }
            if (controllers.size === 0 && translationService) {
                translationService.cancelSelectionTranslation();
                translationService.cancelAskSelection();
                translationService.cancelAllBilingualTranslations();
            }
        });
    }

    applyNativeSpellcheck(enabled) {
        if (!this.isAlive) return;
        try {
            const ses = this.win.webContents.session;
            if (ses && typeof ses.setSpellCheckerEnabled === 'function') {
                ses.setSpellCheckerEnabled(Boolean(enabled));
            }
        } catch {}
    }

    applyWindowAppearance(theme) {
        if (!this.isAlive) return;
        const style = themeWindowStyle(theme);
        if (!USE_MICA) {
            this.win.setBackgroundColor(style.bg);
        }
        if (process.platform === 'win32' && typeof this.win.setTitleBarOverlay === 'function') {
            try {
                this.win.setTitleBarOverlay({
                    color: USE_MICA ? '#00000000' : style.overlayBg,
                    symbolColor: style.symbol,
                    height: 38
                });
            } catch {}
        }
    }

    applyResolvedTheme(theme, followSystem) {
        this.applyWindowAppearance(theme);
        this.callRenderer('applySystemTheme', { theme, followSystem: Boolean(followSystem) });
    }

    callRenderer(fnName, ...args) {
        if (!this.isWebReady || !this.isAlive) return;
        this.win.webContents.send('native-call', fnName, args);
    }

    execEditorCommand(cmd, arg = null) {
        this.callRenderer('execCommand', cmd, arg);
    }

    async snapshotActiveTab() {
        const current = this.tabManager.activeTab;
        if (!this.isWebReady || !current || !this.isAlive) return;
        const expectedID = current.id;
        try {
            const dict = await this.win.webContents.executeJavaScript(
                'window.JuiceApp ? window.JuiceApp.getTabSnapshot() : null'
            );
            if (this.tabManager.activeTabID === expectedID && dict && typeof dict === 'object') {
                if (dict.dirty === true && typeof dict.content === 'string') {
                    const normNew = dict.content.replace(/\r\n/g, '\n');
                    const normOld = String(current.doc.content || '').replace(/\r\n/g, '\n');
                    if (normNew !== normOld) {
                        current.doc.content = dict.content;
                        if (!current.doc.isDirty && !current.isWelcomePlaceholder) {
                            current.doc.isDirty = true;
                        }
                    }
                }
                if (typeof dict.scrollTop === 'number') current.scrollTop = dict.scrollTop;
            }
        } catch {}
    }

    _updateWindowTitle() {
        if (!this.isAlive) return;
        const tab = this.tabManager.activeTab;
        const title = tab ? tab.doc.title : 'JuiceMD';
        const dirtyMark = this.tabManager.hasDirtyTabs ? '• ' : '';
        this.win.setTitle(`${dirtyMark}${title} - JuiceMD`);
    }

    pushTabsToWeb() {
        const descs = this.tabManager.descriptors();
        this._updateWindowTitle();
        this.callRenderer('setTabs', descs);
    }

    pushActiveDocumentToWeb({ anchor = null, restoreScroll = false, lineJump = null } = {}) {
        translationService.cancelAllBilingualTranslations();
        const tab = this.activeTab;
        const payload = {
            tabId: tab.id,
            path: tab.doc.filePath || null,
            baseDir: tab.doc.baseDirectoryPath,
            title: tab.doc.title,
            content: tab.doc.content,
            dirty: tab.doc.isDirty,
            scrollTop: restoreScroll ? tab.scrollTop : 0
        };
        if (anchor) payload.anchor = anchor;
        if (lineJump) payload.lineJump = lineJump;
        this._updateWindowTitle();
        this.callRenderer('loadDocument', payload);
        this.pushTabsToWeb();
    }

    pushWorkspaceToWeb() {
        const tree = this.workspace.scanTree();
        const payload = {
            root: this.workspace.rootPath || null,
            name: this.workspace.rootPath ? path.basename(this.workspace.rootPath) : null,
            recentFiles: preferences.recentFiles,
            tree
        };
        this.callRenderer('setWorkspace', payload);
    }

    pushSettingsToWeb() {
        this.callRenderer(
            'receiveSettings',
            preferences.toDictionary(secretStore, translationService, nativeTheme.shouldUseDarkColors)
        );
    }

    // ==================== IPC Action Router ====================
    handleAction(action, payload = {}) {
        switch (action) {
            case 'ready': {
                this.isWebReady = true;
                this.callRenderer('setPlatformCapabilities', { vibrancy: USE_MICA });
                this.callRenderer(
                    'applyPreferences',
                    preferences.toDictionary(secretStore, translationService, nativeTheme.shouldUseDarkColors)
                );
                this.pushWorkspaceToWeb();
                if (this.pendingLoads.length > 0) {
                    const queued = this.pendingLoads.splice(0);
                    for (const fn of queued) fn();
                } else {
                    this.pushActiveDocumentToWeb();
                }
                break;
            }
            case 'contentChanged': {
                const current = this.tabManager.activeTab;
                if (typeof payload.content === 'string' && current) {
                    const wasDirty = current.doc.isDirty;
                    current.doc.content = payload.content;
                    current.doc.isDirty = true;
                    current.isWelcomePlaceholder = false;
                    if (!wasDirty) this.pushTabsToWeb();
                    else this._updateWindowTitle();
                    this.scheduleSessionSave();
                    this.scheduleAutoSaveIfNeeded();
                }
                break;
            }
            case 'scrollChanged': {
                const current = this.tabManager.activeTab;
                if (typeof payload.scrollTop === 'number' && current) {
                    current.scrollTop = Math.max(0, payload.scrollTop);
                    this.scheduleSessionSave(1000);
                }
                break;
            }
            case 'selectTab':
                if (payload.id) this.selectTab(payload.id);
                break;
            case 'newTab':
                this.newUntitledTab();
                break;
            case 'closeTab':
                if (payload.id) this.closeTab(payload.id, false);
                break;
            case 'closeOtherTabs':
                if (payload.id) this.closeMultipleTabs(this.tabManager.otherTabIDs(payload.id));
                break;
            case 'closeTabsToRight':
                if (payload.id) this.closeMultipleTabs(this.tabManager.rightTabIDs(payload.id));
                break;
            case 'reorderTab':
                if (payload.id && typeof payload.toIndex === 'number') {
                    this.tabManager.reorderTab(payload.id, payload.toIndex);
                    this.pushTabsToWeb();
                    this.scheduleSessionSave();
                }
                break;
            case 'nextTab':
                this.selectNextTab();
                break;
            case 'prevTab':
                this.selectPreviousTab();
                break;
            case 'themeChanged':
                if (typeof payload.followSystem === 'boolean') {
                    preferences.followSystemAppearance = payload.followSystem;
                    const resolved = preferences.effectiveTheme(nativeTheme.shouldUseDarkColors);
                    this.applyResolvedTheme(resolved, payload.followSystem);
                    rebuildAppMenu();
                } else if (payload.theme) {
                    preferences.followSystemAppearance = false;
                    preferences.recordThemeSelection(payload.theme);
                    this.applyWindowAppearance(payload.theme);
                    rebuildAppMenu();
                }
                break;
            case 'zoomChanged':
                if (typeof payload.zoom === 'number') preferences.zoom = payload.zoom;
                break;
            case 'pageWidthChanged':
                if (payload.width) preferences.pageWidth = String(payload.width);
                break;
            case 'sidebarChanged':
                if (typeof payload.open === 'boolean') preferences.sidebarOpen = payload.open;
                break;
            case 'sidebarWidthChanged':
                if (typeof payload.width === 'number' && !payload.live) {
                    preferences.sidebarWidth = payload.width;
                }
                break;
            case 'showContextMenu':
                this.handleShowContextMenu(payload);
                break;
            case 'openSettingsWindow':
                openSettingsWindow(payload.tab || 'general');
                break;
            case 'openInSplit':
                if (payload.path) this.handleOpenInSplit(payload.path);
                break;
            case 'openTabInSplit':
                if (payload.tabId) this.handleOpenTabInSplit(payload.tabId);
                break;
            case 'swapSplitWithActive':
                this.handleSwapSplitWithActive(payload);
                break;
            case 'saveSplitDocument':
                this.handleSaveSplitDocument(payload);
                break;
            case 'popupAppMenu':
                if (currentAppMenu && this.isAlive) {
                    const x = typeof payload.x === 'number' ? Math.round(payload.x) : 8;
                    const y = typeof payload.y === 'number' ? Math.round(payload.y) : 36;
                    currentAppMenu.popup({ window: this.win, x, y });
                }
                break;
            case 'promptInputResult': {
                const resolver = this.pendingPrompts.get(payload.requestId);
                if (resolver) {
                    this.pendingPrompts.delete(payload.requestId);
                    resolver({ ok: Boolean(payload.ok), value: String(payload.value || '') });
                }
                break;
            }
            case 'openFile':
                if (payload.path) {
                    let lineJump = null;
                    if (typeof payload.line === 'number' && payload.line > 0) {
                        lineJump = {
                            line: payload.line,
                            query: String(payload.query || ''),
                            caseSensitive: Boolean(payload.caseSensitive),
                            regex: Boolean(payload.regex)
                        };
                    }
                    this.openFile(payload.path, null, lineJump);
                }
                break;
            case 'searchWorkspace':
                this.handleSearchWorkspace(payload);
                break;
            case 'saveExportedFile':
                this.handleSaveExportedFile(payload);
                break;
            case 'savePastedImage':
                this.handleSavePastedImage(payload);
                break;
            case 'exportSettingsConfig':
                this.handleExportSettingsConfig();
                break;
            case 'importSettingsConfig':
                this.handleImportSettingsConfig();
                break;
            case 'openDataDirectory':
                this.handleOpenDataDirectory();
                break;
            case 'resetPreferences':
                this.handleResetPreferences();
                break;
            case 'checkForUpdates':
                this.checkForUpdates({ silentIfLatest: false, showModal: false });
                break;
            case 'openFolderDialog':
                this.openFolderDialog();
                break;
            case 'refreshWorkspace':
                this.pushWorkspaceToWeb();
                break;
            case 'createFileInDir':
                this.promptCreateFile(payload.dir || this.workspace.rootPath);
                break;
            case 'createFolderInDir':
                if (payload.dir) this.promptCreateFolder(payload.dir);
                break;
            case 'renameItem':
                if (payload.path) this.promptRenameItem(payload.path);
                break;
            case 'revealInFinder':
                if (payload.path && fs.existsSync(payload.path)) {
                    shell.showItemInFolder(path.resolve(payload.path));
                }
                break;
            case 'trashItem':
                if (payload.path) this.trashItem(payload.path);
                break;
            case 'openDroppedPaths':
                if (Array.isArray(payload.paths)) {
                    this.handleDroppedPaths(payload.paths);
                }
                break;
            case 'openLink':
                if (payload.href) {
                    this.handleOpenLink(payload.href, payload.baseDir ?? this.activeTab.doc.baseDirectoryPath);
                }
                break;
            case 'copyText':
                if (typeof payload.text === 'string') {
                    clipboard.writeText(payload.text);
                }
                break;
            case 'requestPaste':
                this.callRenderer('receivePaste', clipboard.readText() || '');
                break;
            case 'getSettings':
                this.pushSettingsToWeb();
                break;
            case 'saveSettings':
                this.handleSaveSettings(payload);
                break;
            case 'testTranslationConnection':
                this.handleTestTranslation(payload);
                break;
            case 'testAskConnection':
                this.handleTestAsk(payload);
                break;
            case 'fetchModels':
                this.handleFetchModels(payload);
                break;
            case 'clearTranslationCache':
                translationService.cache.clear();
                this.pushSettingsToWeb();
                this.execEditorCommand('showToast', '已清空本地译文缓存');
                break;
            case 'checkLocalProviders':
                translationService.checkLocalProviders().then((info) => {
                    this.callRenderer('receiveLocalProviders', info);
                });
                break;
            case 'getAnnotations':
                if (payload.docKey) {
                    this.callRenderer('receiveAnnotations', {
                        docKey: payload.docKey,
                        annotations: annotationStore.annotations(payload.docKey)
                    });
                }
                break;
            case 'saveAnnotation':
                if (payload.docKey && payload.quote) {
                    const updated = annotationStore.upsert(payload);
                    this.callRenderer('receiveAnnotations', {
                        docKey: payload.docKey,
                        annotations: updated
                    });
                }
                break;
            case 'deleteAnnotation':
                if (payload.id && payload.docKey) {
                    const updated = annotationStore.delete(payload.id, payload.docKey);
                    this.callRenderer('receiveAnnotations', {
                        docKey: payload.docKey,
                        annotations: updated
                    });
                }
                break;
            case 'exportAnnotationsTab': {
                const tab = this.tabManager.newUntitledTab(payload.content || '', false);
                tab.doc.customTitle = payload.title || '阅读批注.md';
                this.pushActiveDocumentToWeb();
                break;
            }
            case 'peekLocalMarkdown':
                this._handlePeekLocalMarkdown(payload);
                break;
            case 'translateSelection':
                this.handleTranslateSelection(payload);
                break;
            case 'cancelSelectionTranslation':
                translationService.cancelSelectionTranslation();
                break;
            case 'askSelection':
                this.handleAskSelection(payload);
                break;
            case 'cancelAskSelection':
                translationService.cancelAskSelection();
                break;
            case 'translateBilingualBatch':
                this.handleTranslateBilingualBatch(payload);
                break;
            case 'cancelBilingualTranslations':
                translationService.cancelAllBilingualTranslations();
                break;
        }
    }

    // ==================== Multi-Tab Operations ====================
    async newUntitledTab() {
        await this.snapshotActiveTab();
        this.tabManager.newUntitledTab('', false);
        this.pushActiveDocumentToWeb();
        this.scheduleSessionSave();
    }

    async selectTab(id) {
        if (id === this.tabManager.activeTabID) return;
        await this.snapshotActiveTab();
        if (this.tabManager.selectTab(id)) {
            this.pushActiveDocumentToWeb({ restoreScroll: true });
            this.scheduleSessionSave();
        }
    }

    async selectNextTab() {
        if (this.tabManager.tabs.length <= 1) return;
        await this.snapshotActiveTab();
        this.tabManager.selectRelative(1);
        this.pushActiveDocumentToWeb({ restoreScroll: true });
        this.scheduleSessionSave();
    }

    async selectPreviousTab() {
        if (this.tabManager.tabs.length <= 1) return;
        await this.snapshotActiveTab();
        this.tabManager.selectRelative(-1);
        this.pushActiveDocumentToWeb({ restoreScroll: true });
        this.scheduleSessionSave();
    }

    closeCurrentTabOrWindow() {
        const currentID = this.tabManager.activeTabID;
        if (!currentID) {
            if (this.isAlive) this.win.close();
            return;
        }
        this.closeTab(currentID, true);
    }

    async closeTab(id, closeWindowIfLast) {
        const target = this.tabManager.tabWithID(id);
        if (!target) return;
        if (target.doc.isDirty) {
            const proceed = await this.confirmSaveOrDiscard(target);
            if (!proceed) return;
        }
        const next = this.tabManager.closeTab(id);
        if (!next) {
            if (closeWindowIfLast) {
                this.isForceClosing = true;
                if (this.isAlive) this.win.close();
            } else {
                this.tabManager.newUntitledTab('', true);
                this.pushActiveDocumentToWeb();
            }
        } else {
            this.pushActiveDocumentToWeb({ restoreScroll: true });
        }
        this.scheduleSessionSave();
    }

    async closeMultipleTabs(ids) {
        if (!ids || ids.length === 0) return;
        for (const id of ids) {
            const tab = this.tabManager.tabWithID(id);
            if (!tab) continue;
            if (tab.doc.isDirty) {
                const proceed = await this.confirmSaveOrDiscard(tab);
                if (!proceed) {
                    this.pushTabsToWeb();
                    return;
                }
            }
            this.tabManager.closeTab(id);
        }
        this.pushActiveDocumentToWeb({ restoreScroll: true });
        this.scheduleSessionSave();
    }

    // ==================== Document Lifecycle ====================
    loadWelcomeOrEmpty() {
        const run = () => {
            let welcomeText = '# 欢迎使用 JuiceMD\n\n一款极简、原生体验的 Markdown 阅读与写作工具。\n';
            const sample = ResourceLocator.sampleWelcomeFile();
            if (sample) {
                try {
                    welcomeText = fs.readFileSync(sample, 'utf8');
                } catch {}
            }
            this.tabManager.newUntitledTab(welcomeText, true);
            this.pushActiveDocumentToWeb();
        };
        if (this.isWebReady) run();
        else this.pendingLoads.push(run);
    }

    openSampleGuide() {
        const sample = ResourceLocator.sampleWelcomeFile();
        if (sample) this.openFile(sample);
        else this.loadWelcomeOrEmpty();
    }

    openFile(filePath, anchor = null, lineJump = null) {
        const run = async () => {
            await this.snapshotActiveTab();
            const existing = this.tabManager.tabForFilePath(filePath);
            if (existing) {
                this.tabManager.selectTab(existing.id);
                this.pushActiveDocumentToWeb({ anchor, restoreScroll: !anchor && !lineJump, lineJump });
                this.scheduleSessionSave();
                return;
            }
            try {
                const loadedDoc = new DocumentModel();
                loadedDoc.load(filePath);
                const { tab } = this.tabManager.openFileTab(filePath, loadedDoc);
                preferences.addRecentFile(loadedDoc.filePath);
                if (!this.workspace.rootPath) {
                    this.workspace.setRoot(path.dirname(loadedDoc.filePath));
                }
                const tabID = tab.id;
                tab.doc.startWatching(() => {
                    this._handleExternalFileChange(tabID);
                });
                this.pushActiveDocumentToWeb({ anchor, restoreScroll: false, lineJump });
                this.pushWorkspaceToWeb();
                this.scheduleSessionSave();
            } catch (err) {
                dialog.showErrorBox('无法打开文件', err.message || String(err));
            }
        };
        if (this.isWebReady) run();
        else this.pendingLoads.push(run);
    }

    _handleExternalFileChange(tabID) {
        const tab = this.tabManager.tabWithID(tabID);
        if (!tab || !tab.doc.filePath || !fs.existsSync(tab.doc.filePath)) return;
        if (tab.doc.isDirty) {
            if (tab.id === this.tabManager.activeTabID) {
                this.execEditorCommand('showToast', '磁盘上的文件已被外部修改');
            }
            return;
        }
        const applyReload = () => {
            try {
                tab.doc.load(tab.doc.filePath);
                if (tab.id === this.tabManager.activeTabID) {
                    this.pushActiveDocumentToWeb({ restoreScroll: true });
                    this.execEditorCommand('showToast', '已同步外部修改');
                }
            } catch {}
        };
        if (preferences.externalChangeBehavior === 'prompt' && this.isAlive) {
            dialog.showMessageBox(this.win, {
                type: 'question',
                title: '外部文件已修改',
                message: `“${tab.doc.title}”已被外部程序修改`,
                detail: '是否重新加载磁盘上的最新内容？',
                buttons: ['重新加载', '忽略'],
                defaultId: 0,
                cancelId: 1
            }).then((res) => {
                if (res.response === 0) applyReload();
            });
        } else {
            applyReload();
        }
    }

    async openFileDialog() {
        const res = await dialog.showOpenDialog(this.win, {
            title: '打开 Markdown 文件',
            properties: ['openFile', 'multiSelections'],
            filters: [
                { name: 'Markdown 文件', extensions: ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdx', 'txt'] },
                { name: '所有文件', extensions: ['*'] }
            ]
        });
        if (res.canceled) return;
        for (const p of res.filePaths) {
            this.openFile(p);
        }
    }

    async openFolderDialog() {
        const res = await dialog.showOpenDialog(this.win, {
            title: '打开文件夹',
            buttonLabel: '打开文件夹',
            properties: ['openDirectory']
        });
        if (res.canceled || res.filePaths.length === 0) return;
        const folder = res.filePaths[0];
        this.workspace.setRoot(folder);
        preferences.lastFolderPath = folder;
        this.pushWorkspaceToWeb();
        this.execEditorCommand('showFiles');
    }

    openStdinDocument(content, title = null) {
        const run = () => {
            const tab = this.tabManager.newUntitledTab(content || '', false);
            if (title) tab.doc.customTitle = title;
            tab.doc.isDirty = Boolean(content);
            this.pushActiveDocumentToWeb();
            this.execEditorCommand('showToast', '已从终端标准输入打开');
            this.scheduleSessionSave();
        };
        if (this.isWebReady) run();
        else this.pendingLoads.push(run);
    }

    handleOpenInSplit(filePath) {
        try {
            if (!fs.existsSync(filePath)) {
                this.execEditorCommand('showToast', '文件不存在');
                return;
            }
            const existing = this.tabManager.tabForFilePath(filePath);
            if (existing) {
                this.handleOpenTabInSplit(existing.id);
                return;
            }
            const doc = new DocumentModel();
            const content = doc.load(filePath);
            this.callRenderer('openSecondaryDocument', {
                path: doc.filePath,
                baseDir: doc.baseDirectoryPath,
                title: doc.title,
                content,
                dirty: false,
                mode: 'preview'
            });
        } catch (err) {
            dialog.showErrorBox('无法在分屏中打开文件', err.message || String(err));
        }
    }

    async handleOpenTabInSplit(tabId) {
        const target = this.tabManager.tabWithID(tabId);
        if (!target) return;
        const pushTab = (tab) => {
            this.callRenderer('openSecondaryDocument', {
                tabId: tab.id,
                path: tab.doc.filePath || null,
                baseDir: tab.doc.baseDirectoryPath,
                title: tab.doc.title,
                content: tab.doc.content,
                dirty: tab.doc.isDirty,
                mode: 'preview'
            });
        };
        if (tabId === this.tabManager.activeTabID) {
            await this.snapshotActiveTab();
            const neighbor = this.tabManager.tabs.find(t => t.id !== tabId);
            if (neighbor) {
                this.tabManager.selectTab(neighbor.id);
                this.pushActiveDocumentToWeb({ restoreScroll: true });
                pushTab(target);
            } else {
                this.callRenderer('openSyncedSplit');
            }
        } else {
            pushTab(target);
        }
    }

    async handleSwapSplitWithActive(payload) {
        const current = this.tabManager.activeTab;
        if (!current) return;
        await this.snapshotActiveTab();
        const newRight = {
            tabId: current.id,
            path: current.doc.filePath || null,
            baseDir: current.doc.baseDirectoryPath,
            title: current.doc.title,
            content: current.doc.content,
            dirty: current.doc.isDirty,
            mode: 'preview'
        };
        if (payload.tabId) {
            const rTab = this.tabManager.tabWithID(payload.tabId);
            if (rTab) {
                if (typeof payload.content === 'string' && payload.dirty === true) {
                    rTab.doc.content = payload.content;
                    rTab.doc.isDirty = true;
                }
                this.tabManager.selectTab(rTab.id);
                this.pushActiveDocumentToWeb({ restoreScroll: true });
                this.callRenderer('openSecondaryDocument', newRight);
                return;
            }
        }
        if (payload.path) {
            this.openFile(payload.path);
            this.callRenderer('openSecondaryDocument', newRight);
        }
    }

    _writeSplitDocument(filePath, content, silent = false) {
        try {
            const doc = new DocumentModel(filePath);
            const savedPath = doc.save(content, filePath, preferences.lineEnding);
            this.callRenderer('markSplitSaved', { path: savedPath, silent: Boolean(silent) });
            return true;
        } catch (err) {
            dialog.showErrorBox('保存分屏文档失败', err.message || String(err));
            return false;
        }
    }

    handleSaveSplitDocument(payload) {
        if (typeof payload.content !== 'string') return;
        if (payload.tabId) {
            const tab = this.tabManager.tabWithID(payload.tabId);
            if (tab) {
                tab.doc.content = payload.content;
                if (tab.doc.filePath) {
                    if (this._writeSplitDocument(tab.doc.filePath, payload.content, Boolean(payload.silent))) {
                        tab.doc.isDirty = false;
                        this.pushTabsToWeb();
                    }
                } else {
                    tab.doc.isDirty = true;
                    this.pushTabsToWeb();
                    this.scheduleSessionSave();
                }
                return;
            }
        }
        if (!payload.path) return;
        this._writeSplitDocument(payload.path, payload.content, Boolean(payload.silent));
    }

    handleShowContextMenu(payload) {
        if (!this.isAlive || !payload.menuId || !Array.isArray(payload.items)) return;
        const menuId = String(payload.menuId);
        const template = payload.items.map((item) => {
            if (item.type === 'separator') return { type: 'separator' };
            return {
                label: String(item.label || ''),
                enabled: item.enabled !== false,
                type: item.checked ? 'checkbox' : 'normal',
                checked: Boolean(item.checked),
                click: () => {
                    this.callRenderer('onContextMenuSelect', { menuId, itemId: item.id });
                }
            };
        });
        if (template.length === 0) return;
        const menu = Menu.buildFromTemplate(template);
        menu.popup({
            window: this.win,
            x: typeof payload.x === 'number' ? Math.round(payload.x) : undefined,
            y: typeof payload.y === 'number' ? Math.round(payload.y) : undefined
        });
    }

    async saveDocument(forceSaveAs = false, targetTab = null) {
        if (!forceSaveAs && !targetTab && this.isWebReady && this.isAlive) {
            try {
                const target = await this.win.webContents.executeJavaScript(
                    'window.JuiceApp ? window.JuiceApp.getSaveTarget() : { target: "primary" }'
                );
                if (target && target.target === 'split' && target.path && typeof target.content === 'string') {
                    return this._writeSplitDocument(target.path, target.content, false);
                }
            } catch {}
        }
        const tab = targetTab || this.activeTab;
        const expectedID = tab.id;
        const isActive = expectedID === this.tabManager.activeTabID;
        let currentText = tab.doc.content;
        if (isActive && this.isWebReady && this.isAlive) {
            try {
                const res = await this.win.webContents.executeJavaScript(
                    'window.JuiceApp ? window.JuiceApp.getContent() : ""'
                );
                if (this.tabManager.activeTabID === expectedID && typeof res === 'string') {
                    currentText = res;
                }
            } catch {}
        }
        tab.doc.content = currentText;

        if (!forceSaveAs && tab.doc.filePath) {
            try {
                const savedPath = tab.doc.save(currentText, tab.doc.filePath, preferences.lineEnding);
                tab.isWelcomePlaceholder = false;
                this._notifySaved(tab, savedPath, false);
                return true;
            } catch (err) {
                dialog.showErrorBox('保存失败', err.message || String(err));
                return false;
            }
        }

        const defaultExt = preferences.defaultFileExtension;
        const lowTitle = tab.doc.title.toLowerCase();
        const defaultName = (lowTitle.endsWith('.md') || lowTitle.endsWith('.markdown'))
            ? tab.doc.title
            : `${tab.doc.title}${defaultExt}`;
        const defaultPath = this.workspace.rootPath
            ? path.join(this.workspace.rootPath, defaultName)
            : defaultName;

        const saveRes = await dialog.showSaveDialog(this.win, {
            title: '保存 Markdown 文档',
            defaultPath,
            filters: [
                { name: 'Markdown 文件', extensions: ['md', 'markdown'] },
                { name: '所有文件', extensions: ['*'] }
            ]
        });
        if (saveRes.canceled || !saveRes.filePath) return false;

        const relocated = MediaExportUtils.relocateStagedImagesInMarkdown(
            currentText,
            MediaExportUtils.defaultUnsavedStagingDir(),
            saveRes.filePath,
            preferences.imageInsertAction,
            preferences.imageCustomFolder,
            preferences.encodeImagePath
        );
        const didRelocate = relocated !== currentText;
        currentText = relocated;

        try {
            const dest = tab.doc.save(currentText, saveRes.filePath, preferences.lineEnding);
            tab.isWelcomePlaceholder = false;
            preferences.addRecentFile(dest);
            const tabID = tab.id;
            tab.doc.startWatching(() => {
                this._handleExternalFileChange(tabID);
            });
            this._notifySaved(tab, dest, false);
            if (didRelocate && tab.id === this.tabManager.activeTabID) {
                this.pushActiveDocumentToWeb({ restoreScroll: true });
            }
            this.pushWorkspaceToWeb();
            return true;
        } catch (err) {
            dialog.showErrorBox('保存失败', err.message || String(err));
            return false;
        }
    }

    _notifySaved(tab, savedPath, silent = false) {
        if (tab.id === this.tabManager.activeTabID) {
            this._updateWindowTitle();
            this.callRenderer('markSaved', {
                tabId: tab.id,
                path: savedPath,
                baseDir: path.dirname(savedPath),
                title: path.basename(savedPath),
                silent
            });
        }
        this.pushTabsToWeb();
        this.scheduleSessionSave();
    }

    // ==================== Export PDF, Export HTML & Print ====================
    async exportPDF() {
        if (!this.isAlive) return;
        const stem = path.basename(this.activeTab.doc.title, path.extname(this.activeTab.doc.title));
        const res = await dialog.showSaveDialog(this.win, {
            title: '导出为 PDF',
            defaultPath: this.workspace.rootPath ? path.join(this.workspace.rootPath, `${stem}.pdf`) : `${stem}.pdf`,
            filters: [{ name: 'PDF 文档', extensions: ['pdf'] }]
        });
        if (res.canceled || !res.filePath || !this.isAlive) return;
        const prepOpts = JSON.stringify({
            forceLightTheme: preferences.pdfForceLightTheme,
            lightTheme: preferences.preferredLightTheme
        });
        const marginInches = preferences.pdfMargin === 'narrow' ? 0.25 : (preferences.pdfMargin === 'wide' ? 0.75 : 0.5);
        try {
            await this.win.webContents.executeJavaScript(
                `window.JuiceApp ? window.JuiceApp.prepareForPrint(${prepOpts}) : true`
            );
            if (!this.isAlive) return;
            const pdfBuffer = await this.win.webContents.printToPDF({
                printBackground: true,
                generateDocumentOutline: true,
                pageSize: preferences.pdfPageSize,
                margins: {
                    top: marginInches,
                    bottom: marginInches,
                    left: marginInches,
                    right: marginInches
                }
            });
            fs.writeFileSync(res.filePath, pdfBuffer);
            this.execEditorCommand('showToast', '已导出 PDF（含目录书签）');
        } catch (err) {
            dialog.showErrorBox('导出 PDF 失败', err.message || String(err));
        } finally {
            this.callRenderer('finishPrint');
        }
    }

    async exportHTML() {
        if (!this.isAlive) return;
        let html = '';
        try {
            html = await this.win.webContents.executeJavaScript(
                'window.JuiceApp ? window.JuiceApp.exportStandaloneHTML() : ""'
            );
        } catch {}
        if (!html || !this.isAlive) return;
        if (preferences.htmlEmbedImages) {
            html = MediaExportUtils.embedLocalImagesInHTML(html, this.activeTab.doc.baseDirectoryPath);
        }

        const stem = path.basename(this.activeTab.doc.title, path.extname(this.activeTab.doc.title));
        const res = await dialog.showSaveDialog(this.win, {
            title: '导出为 HTML',
            defaultPath: this.workspace.rootPath ? path.join(this.workspace.rootPath, `${stem}.html`) : `${stem}.html`,
            filters: [{ name: 'HTML 网页', extensions: ['html', 'htm'] }]
        });
        if (res.canceled || !res.filePath) return;
        try {
            fs.writeFileSync(res.filePath, html, 'utf8');
            this.execEditorCommand('showToast', '已导出 HTML');
        } catch (err) {
            dialog.showErrorBox('导出 HTML 失败', err.message || String(err));
        }
    }

    async printDocument() {
        if (!this.isAlive) return;
        const prepOpts = JSON.stringify({
            forceLightTheme: preferences.pdfForceLightTheme,
            lightTheme: preferences.preferredLightTheme
        });
        try {
            await this.win.webContents.executeJavaScript(
                `window.JuiceApp ? window.JuiceApp.prepareForPrint(${prepOpts}) : true`
            );
        } catch {}
        if (!this.isAlive) return;
        this.win.webContents.print({ silent: false, printBackground: true }, () => {
            this.callRenderer('finishPrint');
        });
    }

    async handleSaveExportedFile(payload) {
        if (!this.isAlive) return;
        const format = String(payload.format || 'svg').toLowerCase();
        const suggestedName = String(payload.suggestedName || `diagram.${format}`);
        const defaultPath = this.workspace.rootPath
            ? path.join(this.workspace.rootPath, suggestedName)
            : suggestedName;
        const filters = format === 'png'
            ? [{ name: 'PNG 图像', extensions: ['png'] }]
            : [{ name: 'SVG 矢量图', extensions: ['svg'] }];
        const res = await dialog.showSaveDialog(this.win, {
            title: format === 'png' ? '导出为 PNG' : '导出为 SVG',
            defaultPath,
            filters
        });
        if (res.canceled || !res.filePath) return;
        try {
            if (format === 'png') {
                const buf = Buffer.from(String(payload.base64 || ''), 'base64');
                fs.writeFileSync(res.filePath, buf);
                this.execEditorCommand('showToast', '已导出 PNG');
            } else {
                fs.writeFileSync(res.filePath, String(payload.content || ''), 'utf8');
                this.execEditorCommand('showToast', '已导出 SVG');
            }
        } catch (err) {
            dialog.showErrorBox('导出失败', err.message || String(err));
        }
    }

    // ==================== Sidebar File Operations ====================
    _promptInput({ title, message, defaultValue, selectStem = false }) {
        return new Promise((resolve) => {
            if (!this.isWebReady || !this.isAlive) {
                resolve({ ok: false, value: '' });
                return;
            }
            const requestId = crypto.randomUUID();
            this.pendingPrompts.set(requestId, resolve);
            this.callRenderer('promptInput', { requestId, title, message, defaultValue, selectStem });
        });
    }

    async promptCreateFile(dirPath) {
        const targetDir = dirPath || this.workspace.rootPath;
        if (!targetDir) {
            await this.openFolderDialog();
            return;
        }
        const defaultName = `新文档${preferences.defaultFileExtension}`;
        const { ok, value } = await this._promptInput({
            title: '新建 Markdown 文件',
            message: `将在 ${path.basename(targetDir)} 中创建文件：`,
            defaultValue: defaultName,
            selectStem: true
        });
        if (!ok) return;
        try {
            const created = WorkspaceModel.createMarkdownFile(targetDir, value, preferences.defaultFileExtension);
            this.pushWorkspaceToWeb();
            this.openFile(created);
        } catch (err) {
            dialog.showErrorBox('创建文件失败', err.message || String(err));
        }
    }

    async promptCreateFolder(dirPath) {
        const { ok, value } = await this._promptInput({
            title: '新建文件夹',
            message: '请输入文件夹名称：',
            defaultValue: '新建文件夹'
        });
        if (!ok) return;
        try {
            WorkspaceModel.createFolder(dirPath, value);
            this.pushWorkspaceToWeb();
        } catch (err) {
            dialog.showErrorBox('创建文件夹失败', err.message || String(err));
        }
    }

    async promptRenameItem(itemPath) {
        let isDir = false;
        try { isDir = fs.statSync(itemPath).isDirectory(); } catch {}
        const { ok, value } = await this._promptInput({
            title: '重命名',
            message: '输入新的名称：',
            defaultValue: path.basename(itemPath),
            selectStem: !isDir
        });
        if (!ok) return;
        await this.snapshotActiveTab();
        try {
            const renamed = WorkspaceModel.renameItem(itemPath, value);
            annotationStore.remapPaths(itemPath, renamed);
            const affected = this.tabManager.remapPaths(itemPath, renamed);
            for (const tab of affected) {
                const tabID = tab.id;
                tab.doc.startWatching(() => {
                    this._handleExternalFileChange(tabID);
                });
                if (tab.id === this.tabManager.activeTabID && tab.doc.filePath) {
                    this._updateWindowTitle();
                    this.callRenderer('updateDocumentMeta', {
                        tabId: tab.id,
                        path: tab.doc.filePath,
                        baseDir: path.dirname(tab.doc.filePath),
                        title: path.basename(tab.doc.filePath)
                    });
                }
            }
            this.pushTabsToWeb();
            this.pushWorkspaceToWeb();
            this.scheduleSessionSave();
        } catch (err) {
            dialog.showErrorBox('重命名失败', err.message || String(err));
        }
    }

    async trashItem(itemPath) {
        try {
            await shell.trashItem(path.resolve(itemPath));
            const openTab = this.tabManager.tabForFilePath(itemPath);
            if (openTab) {
                await this.closeTab(openTab.id, false);
            }
            this.pushWorkspaceToWeb();
            this.execEditorCommand('showToast', '已移到回收站');
        } catch (err) {
            dialog.showErrorBox('删除失败', err.message || String(err));
        }
    }

    // ==================== Links & Drag-and-Drop ====================
    _handlePeekLocalMarkdown(payload) {
        const reqId = String(payload.requestId || '');
        const rawHref = String(payload.href || '');
        const baseDir = String(payload.baseDir || this.activeTab.doc.baseDirectoryPath || '');
        const send = (obj) => this.callRenderer('receiveLocalLinkPeek', obj);

        const cleanHref = rawHref.split('#')[0].split('?')[0];
        let decoded = cleanHref;
        try { decoded = decodeURIComponent(cleanHref); } catch {}
        if (!decoded) {
            send({ requestId: reqId, ok: false, title: rawHref, message: '未找到对应的本地文档' });
            return;
        }
        const resolved = DocumentModel.resolveLocalAssetURL(decoded, baseDir);
        if (!resolved || !fs.existsSync(resolved)) {
            send({ requestId: reqId, ok: false, title: rawHref, message: '未找到对应的本地文档' });
            return;
        }
        const targetPath = path.normalize(resolved);
        const ext = path.extname(targetPath).toLowerCase().replace(/^\./, '');
        const allowedExts = new Set(['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdwn', 'mdx', 'txt']);
        if (!allowedExts.has(ext)) {
            send({ requestId: reqId, ok: false, title: path.basename(targetPath), message: '仅支持预览 Markdown / 纯文本文件' });
            return;
        }

        let realTarget;
        try {
            realTarget = fs.realpathSync(targetPath);
        } catch {
            send({ requestId: reqId, ok: false, title: path.basename(targetPath), message: '未找到对应的本地文档' });
            return;
        }
        const realExt = path.extname(realTarget).toLowerCase().replace(/^\./, '');
        if (!allowedExts.has(realExt)) {
            send({ requestId: reqId, ok: false, title: path.basename(realTarget), message: '目标文件不是允许预览的 Markdown / 纯文本类型' });
            return;
        }
        const roots = [this.workspace.rootPath, baseDir].filter(Boolean).map((r) => {
            try { return normalizePathForCompare(fs.realpathSync(r)); } catch { return ''; }
        }).filter(Boolean);
        const cmpTarget = normalizePathForCompare(realTarget);
        const allowed = roots.some(root => cmpTarget === root || cmpTarget.startsWith(root.endsWith(path.sep) ? root : root + path.sep));
        if (!allowed) {
            send({ requestId: reqId, ok: false, title: path.basename(realTarget), message: '目标文件不在当前工作区或无法读取' });
            return;
        }

        try {
            const fd = fs.openSync(realTarget, 'r');
            const buf = Buffer.alloc(16384);
            const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
            fs.closeSync(fd);
            const text = buf.subarray(0, bytesRead).toString('utf8');
            const lines = text.split(/\r?\n/);
            const headings = lines
                .map(l => l.trim())
                .filter(l => /^#{1,6}\s+/.test(l))
                .map(l => l.replace(/^#{1,6}\s+/, '').trim())
                .filter(Boolean);
            const excerpt = lines
                .map(l => l.trim())
                .filter(l => l && !l.startsWith('#') && !l.startsWith('```') && !l.startsWith('---'))
                .slice(0, 4)
                .join(' ')
                .slice(0, 220);
            const wordCount = text.split(/\s+/).filter(Boolean).length;
            send({
                requestId: reqId,
                ok: true,
                path: targetPath,
                title: headings[0] || path.basename(targetPath),
                excerpt,
                headings: headings.slice(0, 4),
                wordCount
            });
        } catch {
            send({ requestId: reqId, ok: false, title: path.basename(targetPath), message: '读取文件失败' });
        }
    }

    handleOpenLink(href, baseDir) {
        const trimmed = String(href || '').trim();
        if (!trimmed) return;
        if (trimmed.startsWith('#')) {
            this.callRenderer('scrollToAnchor', trimmed.slice(1));
            return;
        }
        if (/^(https?:\/\/|mailto:)/i.test(trimmed)) {
            shell.openExternal(trimmed);
            return;
        }
        const hashIdx = trimmed.indexOf('#');
        const pathPart = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
        const anchorPart = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : null;
        const local = DocumentModel.resolveLocalAssetURL(pathPart, baseDir);
        if (!local) {
            this.execEditorCommand('showToast', `未找到链接目标：${trimmed}`);
            return;
        }
        const ext = path.extname(local).replace(/^\./, '').toLowerCase();
        if (WorkspaceModel.markdownExtensions.has(ext)) {
            const curPath = this.activeTab.doc.filePath;
            if (curPath && normalizePathForCompare(local) === normalizePathForCompare(curPath) && anchorPart) {
                this.callRenderer('scrollToAnchor', anchorPart);
                return;
            }
            this.openFile(local, anchorPart);
        } else if (BLOCKED_EXECUTABLE_EXTENSIONS.has(ext)) {
            this.execEditorCommand('showToast', '出于安全限制，已阻止直接运行本地可执行程序');
        } else {
            shell.openPath(local);
        }
    }

    handleDroppedPaths(paths) {
        for (const p of paths) {
            let stat;
            try {
                stat = fs.statSync(p);
            } catch {
                continue;
            }
            if (stat.isDirectory()) {
                const resolved = path.resolve(p);
                this.workspace.setRoot(resolved);
                preferences.lastFolderPath = resolved;
                this.pushWorkspaceToWeb();
                this.execEditorCommand('showFiles');
                continue;
            }
            const ext = path.extname(p).replace(/^\./, '').toLowerCase();
            if (WorkspaceModel.markdownExtensions.has(ext)) {
                this.openFile(p);
            } else if (IMAGE_EXTENSIONS.has(ext)) {
                if (!this.activeTab.doc.filePath) {
                    const posixAbs = path.resolve(p).split(path.sep).join('/');
                    this.execEditorCommand('insertImage', {
                        alt: path.basename(p, path.extname(p)),
                        src: MediaExportUtils.formatAssetPath(posixAbs, preferences.encodeImagePath)
                    });
                    continue;
                }
                const baseDir = this.activeTab.doc.baseDirectoryPath;
                try {
                    const rel = MediaExportUtils.copyOrReferenceImage(
                        p,
                        baseDir,
                        this.activeTab.doc.title,
                        preferences.imageInsertAction,
                        preferences.imageCustomFolder,
                        preferences.encodeImagePath
                    );
                    const alt = path.basename(p, path.extname(p));
                    this.execEditorCommand('insertImage', { alt, src: rel });
                    if (preferences.imageInsertAction.startsWith('copy_')) {
                        this.pushWorkspaceToWeb();
                    }
                } catch (err) {
                    dialog.showErrorBox('插入图片失败', err.message || String(err));
                }
            }
        }
    }

    // ==================== Dirty Confirmation ====================
    async confirmSaveOrDiscard(tab) {
        if (!tab.doc.isDirty) return true;
        const res = await dialog.showMessageBox(this.win, {
            type: 'warning',
            title: '未保存的更改',
            message: `是否保存对“${tab.doc.title}”的更改？`,
            detail: '如果不保存，未保存的修改将会丢失。',
            buttons: ['保存', '不保存', '取消'],
            defaultId: 0,
            cancelId: 2,
            noLink: true
        });
        if (res.response === 0) {
            return await this.saveDocument(false, tab);
        }
        if (res.response === 1) {
            tab.doc.isDirty = false;
            if (!tab.doc.filePath) {
                this.discardedUntitledIDs.add(tab.id);
            }
            this.pushTabsToWeb();
            return true;
        }
        return false;
    }

    async confirmCloseAllDirtyTabs() {
        for (const tab of [...this.tabManager.dirtyTabs]) {
            const ok = await this.confirmSaveOrDiscard(tab);
            if (!ok) return false;
        }
        return true;
    }

    // ==================== Settings & AI Service Bridge ====================
    handleSaveSettings(payload) {
        if (typeof payload.followSystemAppearance === 'boolean') {
            preferences.followSystemAppearance = payload.followSystemAppearance;
        }
        if (payload.preferredLightTheme) {
            preferences.preferredLightTheme = payload.preferredLightTheme;
        }
        if (payload.preferredDarkTheme) {
            preferences.preferredDarkTheme = payload.preferredDarkTheme;
        }
        if (payload.theme && !preferences.followSystemAppearance) {
            preferences.recordThemeSelection(payload.theme);
        }
        const effectiveTheme = preferences.effectiveTheme(nativeTheme.shouldUseDarkColors);
        this.applyWindowAppearance(effectiveTheme);
        rebuildAppMenu();

        if (payload.startupBehavior) {
            preferences.startupBehavior = payload.startupBehavior;
        } else if (typeof payload.restoreSession === 'boolean') {
            preferences.restoreSession = payload.restoreSession;
            preferences.startupBehavior = payload.restoreSession ? 'restore' : 'welcome';
        }
        if (preferences.startupBehavior !== 'restore') {
            this.sessionStore.clear();
        } else {
            this.scheduleSessionSave();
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

        if (typeof payload.sidebarOpen === 'boolean') preferences.sidebarOpen = payload.sidebarOpen;
        if (typeof payload.defaultReadOnly === 'boolean') preferences.defaultReadOnly = payload.defaultReadOnly;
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
            if (tr.clearApiKey) {
                secretStore.deepSeekAPIKey = '';
            } else if (typeof tr.apiKey === 'string' && tr.apiKey.trim()) {
                secretStore.deepSeekAPIKey = tr.apiKey;
            }
            if (typeof tr.baseURL === 'string') {
                preferences.translationBaseURL = tr.baseURL.trim() || 'https://api.deepseek.com';
            }
            if (typeof tr.model === 'string') {
                const clean = tr.model.trim();
                preferences.translationModel = clean || preferences.translationCachedModels[0] || '';
            }
            if (tr.targetLang) preferences.translationTargetLang = tr.targetLang;
            if (tr.style) preferences.translationStyle = tr.style;
            if (typeof tr.customPrompt === 'string') preferences.translationCustomPrompt = tr.customPrompt;
            if (typeof tr.translateTables === 'boolean') preferences.bilingualTranslateTables = tr.translateTables;
        }

        const ak = payload.ask;
        if (ak && typeof ak === 'object') {
            if (typeof ak.reuseTranslationKey === 'boolean') preferences.askReuseTranslationKey = ak.reuseTranslationKey;
            if (ak.clearApiKey) {
                secretStore.askAPIKey = '';
            } else if (typeof ak.apiKey === 'string' && ak.apiKey.trim()) {
                secretStore.askAPIKey = ak.apiKey;
            }
            if (typeof ak.baseURL === 'string') {
                preferences.askBaseURL = ak.baseURL.trim() || 'https://api.deepseek.com';
            }
            if (typeof ak.model === 'string') {
                const clean = ak.model.trim();
                preferences.askModel = clean || preferences.askCachedModels[0] || '';
            }
            if (typeof ak.systemPrompt === 'string') preferences.askSystemPrompt = ak.systemPrompt;
            if (typeof ak.includeContext === 'boolean') preferences.askIncludeContext = ak.includeContext;
        }

        broadcastPreferencesToAllWindows();
        this.execEditorCommand('showToast', '设置已保存');
    }

    async handleTestTranslation(payload) {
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

    async handleTestAsk(payload) {
        const res = await translationService.testConnection({
            apiKey: payload.apiKey,
            baseURL: payload.baseURL ?? preferences.askBaseURL,
            model: payload.model ?? preferences.askModel,
            fallbackToAskKey: true,
            reuseTranslationKey: typeof payload.reuseTranslationKey === 'boolean'
                ? payload.reuseTranslationKey
                : preferences.askReuseTranslationKey
        });
        this.callRenderer('receiveAskTestResult', {
            ok: res.ok,
            message: res.ok ? res.message : (res.error && res.error.message) || '连接失败'
        });
    }

    async handleFetchModels(payload) {
        const target = payload.target || 'translation';
        const fallbackToAsk = target === 'ask';
        const reuse = typeof payload.reuseTranslationKey === 'boolean'
            ? payload.reuseTranslationKey
            : preferences.askReuseTranslationKey;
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
                if ((!preferences.askModel || !models.includes(preferences.askModel)) && models.length > 0) {
                    preferences.askModel = models[0];
                }
            } else {
                preferences.translationCachedModels = models;
                if ((!preferences.translationModel || !models.includes(preferences.translationModel)) && models.length > 0) {
                    preferences.translationModel = models[0];
                }
                if (preferences.askReuseTranslationKey && preferences.askBaseURL === baseURL) {
                    preferences.askCachedModels = models;
                    if ((!preferences.askModel || !models.includes(preferences.askModel)) && models.length > 0) {
                        preferences.askModel = models[0];
                    }
                }
            }
            this.callRenderer('receiveModelsList', { ok: true, target, models });
        } else {
            this.callRenderer('receiveModelsList', {
                ok: false,
                target,
                message: (res.error && res.error.message) || '拉取模型列表失败'
            });
        }
    }

    handleTranslateSelection(payload) {
        const { requestID, text, targetLang, bypassCache } = payload;
        if (!requestID || typeof text !== 'string') return;
        translationService.streamTranslateSelection({
            requestID,
            text,
            targetLang,
            bypassCache: Boolean(bypassCache),
            onDelta: (delta) => this.callRenderer('onSelectionTranslateDelta', { requestID, delta }),
            onDone: (result) => this.callRenderer('onSelectionTranslateDone', { requestID, result }),
            onError: (message, needApiKey) => this.callRenderer('onSelectionTranslateError', { requestID, message, needApiKey })
        });
    }

    handleAskSelection(payload) {
        const { requestID, selectedText, question, history, docTitle, surroundingContext } = payload;
        if (!requestID || typeof selectedText !== 'string' || typeof question !== 'string') return;
        translationService.streamAskSelection({
            requestID,
            selectedText,
            question,
            history: Array.isArray(history) ? history : [],
            docTitle: docTitle || this.activeTab.doc.title,
            surroundingContext,
            onDelta: (delta, reasoning) => this.callRenderer('onAskDelta', { requestID, delta, reasoning }),
            onDone: (result, reasoning) => this.callRenderer('onAskDone', { requestID, result, reasoning }),
            onError: (message, needApiKey) => this.callRenderer('onAskError', { requestID, message, needApiKey })
        });
    }

    handleTranslateBilingualBatch(payload) {
        const { batchID, items, bypassCache } = payload;
        if (!batchID || !Array.isArray(items) || items.length === 0) return;
        const cleanItems = items
            .filter(i => i && typeof i.id === 'string' && typeof i.text === 'string')
            .map(i => ({ id: i.id, text: i.text }));
        if (cleanItems.length === 0) return;

        translationService.translateBilingualBatch({
            batchID,
            items: cleanItems,
            bypassCache: Boolean(bypassCache),
            onResults: (results, isFinal) => this.callRenderer('onBilingualBatchResult', { batchID, results, final: isFinal }),
            onError: (message, needApiKey) => this.callRenderer('onBilingualBatchError', { batchID, message, needApiKey })
        });
    }

    // ==================== Workspace Full-Text Search ====================
    async handleSearchWorkspace(payload) {
        const requestId = String(payload.requestId || '');
        const query = String(payload.query || '');
        const caseSensitive = Boolean(payload.caseSensitive);
        const isRegex = Boolean(payload.regex);

        if (this.tabManager.activeTab && this.tabManager.activeTab.doc.filePath) {
            await this.snapshotActiveTab();
        }
        if (!this.isAlive) return;

        const openDirtyOverrides = {};
        const extraOpenFiles = [];
        for (const tab of this.tabManager.tabs) {
            if (!tab.doc.filePath) continue;
            extraOpenFiles.push({ name: tab.doc.title, path: tab.doc.filePath });
            if (tab.doc.isDirty) {
                openDirtyOverrides[normalizePathForCompare(tab.doc.filePath)] = tab.doc.content;
            }
        }

        const res = this.workspace.searchContent(query, {
            caseSensitive,
            isRegex,
            openDirtyOverrides,
            extraOpenFiles
        });
        this.callRenderer('receiveWorkspaceSearchResults', {
            requestId,
            hasWorkspace: Boolean(this.workspace.rootPath),
            ...res
        });
    }

    // ==================== Session Persistence & Draft Recovery ====================
    scheduleSessionSave(delayMs = 800) {
        if (!preferences.restoreSession) return;
        clearTimeout(this._sessionSaveTimer);
        this._sessionSaveTimer = setTimeout(() => {
            this.saveSessionNow();
        }, delayMs);
    }

    saveSessionNow() {
        clearTimeout(this._sessionSaveTimer);
        this._sessionSaveTimer = null;
        if (!preferences.restoreSession) {
            this.sessionStore.clear();
            return;
        }
        if (controllers.size > 1) {
            saveUnifiedSession();
        } else {
            const snapshot = SessionStore.buildSnapshot(this.tabManager, this.discardedUntitledIDs);
            this.sessionStore.save(snapshot);
        }
    }

    restoreSessionOrFallback(additionalFilePath = null) {
        const run = () => {
            let restoredDraft = false;
            let targetActiveTabID = null;
            const snapshot = this.sessionStore.load();

            if (snapshot && Array.isArray(snapshot.tabs) && snapshot.tabs.length > 0) {
                snapshot.tabs.forEach((entry, idx) => {
                    if (entry && entry.path) {
                        if (!fs.existsSync(entry.path)) return;
                        try {
                            const loadedDoc = new DocumentModel();
                            loadedDoc.load(entry.path);
                            if (entry.dirty && typeof entry.draftContent === 'string') {
                                loadedDoc.content = entry.draftContent;
                                loadedDoc.isDirty = true;
                                restoredDraft = true;
                            }
                            const { tab } = this.tabManager.openFileTab(entry.path, loadedDoc);
                            tab.scrollTop = Number(entry.scrollTop) || 0;
                            const tabID = tab.id;
                            tab.doc.startWatching(() => {
                                this._handleExternalFileChange(tabID);
                            });
                            if (idx === snapshot.activeIndex) {
                                targetActiveTabID = tab.id;
                            }
                        } catch {}
                    } else if (entry && entry.dirty && typeof entry.draftContent === 'string') {
                        const tab = this.tabManager.newUntitledTab(entry.draftContent, false);
                        tab.doc.isDirty = true;
                        tab.scrollTop = Number(entry.scrollTop) || 0;
                        restoredDraft = true;
                        if (idx === snapshot.activeIndex) {
                            targetActiveTabID = tab.id;
                        }
                    }
                });
            }

            if (targetActiveTabID) {
                this.tabManager.selectTab(targetActiveTabID);
            }

            if (additionalFilePath) {
                this.openFile(additionalFilePath);
                if (restoredDraft) {
                    this.execEditorCommand('showToast', '已自动恢复上次未保存的草稿');
                }
                return;
            }

            if (this.tabManager.tabs.length === 0) {
                this.loadWelcomeOrEmpty();
            } else {
                if (!this.workspace.rootPath && this.tabManager.activeTab && this.tabManager.activeTab.doc.filePath) {
                    this.workspace.setRoot(path.dirname(this.tabManager.activeTab.doc.filePath));
                    this.pushWorkspaceToWeb();
                }
                this.pushActiveDocumentToWeb({ restoreScroll: true });
                if (restoredDraft) {
                    this.execEditorCommand('showToast', '已自动恢复上次未保存的草稿');
                }
            }
        };

        if (this.isWebReady) run();
        else this.pendingLoads.push(run);
    }

    // ==================== Auto Save (v2.0 / hardened v2.1) ====================
    scheduleAutoSaveIfNeeded() {
        clearTimeout(this._autoSaveTimer);
        if (!preferences.autoSave) return;
        const current = this.tabManager.activeTab;
        if (!current || !current.doc.filePath) return;
        const delayMs = preferences.autoSaveDelay * 1000;
        this._autoSaveTimer = setTimeout(() => {
            this.flushAutoSaveNow();
        }, delayMs);
    }

    async flushAutoSaveNow() {
        clearTimeout(this._autoSaveTimer);
        this._autoSaveTimer = null;
        if (!preferences.autoSave) return;

        // Flush any dirty non-active file-backed tabs immediately
        const activeID = this.tabManager.activeTabID;
        for (const tab of this.tabManager.tabs) {
            if (tab.id === activeID || !tab.doc.isDirty || !tab.doc.filePath) continue;
            try {
                const savedPath = tab.doc.save(tab.doc.content, tab.doc.filePath, preferences.lineEnding);
                this._notifySaved(tab, savedPath, true);
            } catch {}
        }

        const current = this.tabManager.activeTab;
        if (!current || !current.doc.isDirty || !current.doc.filePath) return;
        const expectedID = current.id;
        if (this.isWebReady && this.isAlive) {
            try {
                const text = await this.win.webContents.executeJavaScript(
                    'window.JuiceApp ? window.JuiceApp.getContent() : ""'
                );
                if (this.tabManager.activeTabID === expectedID && typeof text === 'string') {
                    current.doc.content = text;
                }
            } catch {}
        }
        if (!this.isAlive) return;
        try {
            const savedPath = current.doc.save(current.doc.content, current.doc.filePath, preferences.lineEnding);
            this._notifySaved(current, savedPath, true);
        } catch {}
    }

    // ==================== Pasted Image Archive & Portable Config & Update Check (v2.0) ====================
    handleSavePastedImage(payload) {
        if (!this.isAlive) return;
        const b64 = String(payload.base64 || '');
        if (!b64) {
            this.execEditorCommand('showToast', '剪贴板图片解码失败');
            return;
        }
        const buf = Buffer.from(b64, 'base64');
        const ext = String(payload.ext || 'png');
        if (!this.activeTab.doc.filePath) {
            try {
                const stagedPath = MediaExportUtils.saveStagedImageData(buf, ext);
                const posix = stagedPath.split(path.sep).join('/');
                this.execEditorCommand('insertImage', {
                    alt: 'image',
                    src: MediaExportUtils.formatAssetPath(posix, preferences.encodeImagePath)
                });
                this.execEditorCommand('showToast', '已暂存粘贴图片，首次保存文档时将自动归档至文档目录');
            } catch (err) {
                dialog.showErrorBox('暂存粘贴图片失败', err.message || String(err));
            }
            return;
        }
        const baseDir = this.activeTab.doc.baseDirectoryPath;
        const action = preferences.imageInsertAction === 'relative'
            ? 'copy_assets'
            : preferences.imageInsertAction;
        try {
            const rel = MediaExportUtils.saveImageData(
                buf,
                ext,
                baseDir,
                this.activeTab.doc.title,
                action,
                preferences.imageCustomFolder,
                preferences.encodeImagePath
            );
            this.execEditorCommand('insertImage', { alt: 'image', src: rel });
            this.pushWorkspaceToWeb();
        } catch (err) {
            dialog.showErrorBox('保存粘贴图片失败', err.message || String(err));
        }
    }

    async handleExportSettingsConfig() {
        if (!this.isAlive) return;
        const res = await dialog.showSaveDialog(this.win, {
            title: '导出配置',
            defaultPath: 'juicemd-settings.json',
            filters: [{ name: 'JSON 配置文件', extensions: ['json'] }]
        });
        if (res.canceled || !res.filePath || !this.isAlive) return;
        try {
            const data = JSON.stringify(preferences.exportPortableDictionary(), null, 2);
            fs.writeFileSync(res.filePath, data, 'utf8');
            this.execEditorCommand('showToast', '已导出配置（不含敏感密钥）');
        } catch (err) {
            dialog.showErrorBox('导出配置失败', err.message || String(err));
        }
    }

    async handleImportSettingsConfig() {
        if (!this.isAlive) return;
        const res = await dialog.showOpenDialog(this.win, {
            title: '导入配置',
            properties: ['openFile'],
            filters: [{ name: 'JSON 配置文件', extensions: ['json'] }]
        });
        if (res.canceled || !res.filePaths || res.filePaths.length === 0 || !this.isAlive) return;
        try {
            const parsed = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8'));
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                dialog.showErrorBox('导入配置失败', '配置文件不是有效的 JSON 对象。');
                return;
            }
            preferences.importPortableDictionary(parsed);
            rebuildAppMenu();
            broadcastPreferencesToAllWindows();
            this.execEditorCommand('showToast', '配置已导入并生效');
        } catch (err) {
            dialog.showErrorBox('导入配置失败', err.message || String(err));
        }
    }

    handleOpenDataDirectory() {
        const dir = TranslationCache.defaultDataDir();
        try { fs.mkdirSync(dir, { recursive: true }); } catch {}
        shell.openPath(dir);
    }

    async handleResetPreferences() {
        if (!this.isAlive) return;
        const res = await dialog.showMessageBox(this.win, {
            type: 'warning',
            title: '恢复默认设置',
            message: '恢复默认设置？',
            detail: '将重置除 API Key 外的全部外观、编辑与导出配置，此操作不可撤销。',
            buttons: ['恢复默认', '取消'],
            defaultId: 0,
            cancelId: 1,
            noLink: true
        });
        if (res.response !== 0 || !this.isAlive) return;
        preferences.resetToDefaults();
        rebuildAppMenu();
        broadcastPreferencesToAllWindows();
        this.execEditorCommand('showToast', '已恢复默认设置（API Key 已保留）');
    }

    async checkForUpdates({ silentIfLatest = false, showModal = false } = {}) {
        if (!updater) return;
        const result = await updater.checkForUpdates();
        if (!result.ok) {
            const message = result.message || '暂时无法获取最新版本信息';
            if (this.isAlive) {
                this.callRenderer('receiveUpdateCheckResult', { ok: false, message });
            }
            if (showModal && this.isAlive) {
                dialog.showErrorBox('检查更新失败', message);
            }
            return;
        }
        if (this.isAlive) {
            this.callRenderer('receiveUpdateCheckResult', result);
        }
        if (showModal && this.isAlive) {
            if (result.hasUpdate) {
                if (result.canAutoUpdate) {
                    const r = await dialog.showMessageBox(this.win, {
                        type: 'info',
                        title: '发现新版本',
                        message: `发现新版本 ${result.latestVersion}`,
                        detail: `当前版本为 v${result.currentVersion}。是否直接在应用内下载、校验并重启更新？`,
                        buttons: ['立即更新并重启', '稍后'],
                        defaultId: 0,
                        cancelId: 1
                    });
                    if (r.response === 0) {
                        openSettingsWindow('general');
                        updater.startUpdate();
                    }
                } else {
                    const r = await dialog.showMessageBox(this.win, {
                        type: 'info',
                        title: '发现新版本',
                        message: `发现新版本 ${result.latestVersion}`,
                        detail: `当前版本为 v${result.currentVersion}。${result.autoUpdateReason || '请前往 GitHub Releases 页面下载最新版。'}`,
                        buttons: ['前往下载', '稍后'],
                        defaultId: 0,
                        cancelId: 1
                    });
                    if (r.response === 0) shell.openExternal(result.url);
                }
            } else if (!silentIfLatest) {
                dialog.showMessageBox(this.win, {
                    type: 'info',
                    title: '检查更新',
                    message: '已是最新版本',
                    detail: `当前 JuiceMD v${result.currentVersion} 已是公开发布的最新版本。`,
                    buttons: ['好']
                });
            }
        }
    }
}

function createWindow(opts = {}) {
    return new WindowController(opts);
}

function openExternalInputs(inputs) {
    for (const req of inputs) {
        if (!req) continue;
        if (req.kind === 'stdin' && req.tempPath) {
            let text = '';
            try {
                text = fs.readFileSync(req.tempPath, 'utf8');
            } catch {
                continue;
            } finally {
                if (req.tempPath.includes('juicemd-stdin-')) {
                    try { fs.unlinkSync(req.tempPath); } catch {}
                }
            }
            const target = req.newWindow
                ? createWindow({ allowSessionRestore: false })
                : (getActiveController() || createWindow({ allowSessionRestore: false }));
            target.openStdinDocument(text, req.title || null);
            if (target.isAlive) {
                if (target.win.isMinimized()) target.win.restore();
                target.win.focus();
            }
            continue;
        }
        const p = req.path;
        let stat;
        try {
            stat = fs.statSync(p);
        } catch {
            continue;
        }
        if (stat.isDirectory()) {
            createWindow({ initialFolderPath: p, allowSessionRestore: false });
        } else {
            const lineJump = req.line ? { line: req.line, query: '' } : null;
            const active = !req.newWindow ? getActiveController() : null;
            if (active) {
                active.openFile(p, null, lineJump);
                if (active.win.isMinimized()) active.win.restore();
                active.win.focus();
            } else {
                const wc = createWindow({ initialFilePath: p, allowSessionRestore: false });
                if (lineJump) wc.openFile(p, null, lineJump);
            }
        }
    }
}

// ==================== App Lifecycle ====================
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
    app.quit();
} else {
    if (process.platform === 'win32') {
        app.setAppUserModelId('com.juicemd.app');
    }

    app.on('second-instance', (_event, argv, workingDirectory) => {
        const inputs = extractCliInputs(argv, workingDirectory);
        if (inputs.length > 0) {
            openExternalInputs(inputs);
            return;
        }
        const active = getActiveController();
        if (active) {
            if (active.win.isMinimized()) active.win.restore();
            active.win.focus();
        } else {
            createWindow();
        }
    });

    app.whenReady().then(() => {
        preferences = new Preferences();
        secretStore = new SecretStore(null, safeStorage);
        translationService = new TranslationService(preferences, secretStore);
        updater = new WindowsUpdater({
            app,
            onStateChange: (state) => {
                if (settingsWindowController) {
                    settingsWindowController.pushUpdaterState(state);
                }
            },
            onRequestQuit: () => {
                app.quit();
            }
        });
        syncNativeThemeSource();

        if (app.isPackaged && typeof app.setAsDefaultProtocolClient === 'function') {
            try { app.setAsDefaultProtocolClient('juicemd'); } catch {}
        }

        protocol.handle('juicemd-local', async (request) => {
            try {
                const u = new URL(request.url);
                const src = u.searchParams.get('src') || '';
                const base = u.searchParams.get('base') || '';
                const resolved = DocumentModel.resolveLocalAssetURL(src, base);
                if (!resolved) {
                    return new Response('Not Found', { status: 404 });
                }
                const data = await fs.promises.readFile(resolved);
                const ext = path.extname(resolved).toLowerCase();
                return new Response(data, {
                    status: 200,
                    headers: { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' }
                });
            } catch {
                return new Response('Not Found', { status: 404 });
            }
        });

        ipcMain.on('juicemd-action', (event, msg) => {
            if (!msg || !msg.action) return;
            if (settingsWindowController && settingsWindowController.webContentsId === event.sender.id) {
                settingsWindowController.handleAction(msg.action, msg.payload || {});
                return;
            }
            const ctrl = controllersByWebContentsId.get(event.sender.id);
            if (!ctrl) return;
            ctrl.handleAction(msg.action, msg.payload || {});
        });

        rebuildAppMenu();

        nativeTheme.on('updated', () => {
            if (!preferences.followSystemAppearance) return;
            const resolved = preferences.effectiveTheme(nativeTheme.shouldUseDarkColors);
            rebuildAppMenu();
            for (const c of controllers) {
                c.applyResolvedTheme(resolved, true);
            }
            if (settingsWindowController) {
                settingsWindowController.applyAppearance(resolved);
                settingsWindowController.pushSettings();
            }
        });

        const inputs = extractCliInputs(process.argv, process.cwd());
        if (inputs.length > 0) {
            openExternalInputs(inputs);
        }
        if (controllers.size === 0) {
            createWindow();
        }
    });

    app.on('will-quit', () => {
        if (updater) {
            updater.applyPendingOnQuit();
        }
    });

    app.on('window-all-closed', () => {
        if (process.platform !== 'darwin') {
            app.quit();
        }
    });

    app.on('activate', () => {
        if (controllers.size === 0) {
            createWindow();
        }
    });
}
