// JuiceMD Standalone Settings Window Controller
(function (global) {
    'use strict';

    const IS_WIN = Boolean(
        (global.juiceBridge && global.juiceBridge.isWindows) ||
        (typeof navigator !== 'undefined' && /Win/i.test(navigator.platform || navigator.userAgent || ''))
    );

    const TAB_TITLES = {
        general: '通用',
        appearance: '外观与排版',
        editor: '编辑器',
        mediaExport: '图片与导出',
        translation: 'AI 翻译',
        ask: 'AI 问答'
    };
    const SETTINGS_TABS = Object.keys(TAB_TITLES);

    const BODY_FONT_PRESETS = {
        sans: '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif',
        serif: '"Iowan Old Style", Georgia, "Songti SC", "STSong", "Noto Serif SC", "SimSun", serif',
        kai: '"LXGW WenKai", "Kaiti SC", "STKaiti", "KaiTi", "BiauKai", Georgia, serif',
        mono: '"SF Mono", "Cascadia Code", "JetBrains Mono", Menlo, Consolas, monospace'
    };
    const CODE_FONT_PRESETS = {
        sfmono: '"SF Mono", "Cascadia Code", Menlo, Monaco, Consolas, monospace',
        jetbrains: '"JetBrains Mono", "SF Mono", "Cascadia Code", Menlo, monospace',
        firacode: '"Fira Code", "Cascadia Code", Consolas, "SF Mono", monospace'
    };

    function formatShortcutText(str) {
        if (!IS_WIN || !str) return str;
        return String(str)
            .replace(/⌃⌘/g, 'Ctrl+Alt+')
            .replace(/⌥⌘/g, 'Ctrl+Alt+')
            .replace(/⌘⌥/g, 'Ctrl+Alt+')
            .replace(/⌘⇧/g, 'Ctrl+Shift+')
            .replace(/⌘/g, 'Ctrl+')
            .replace(/⌥/g, 'Alt+')
            .replace(/⇧/g, 'Shift+');
    }

    function sendToNative(action, payload) {
        try {
            if (global.juiceBridge && typeof global.juiceBridge.sendToNative === 'function') {
                global.juiceBridge.sendToNative(action, payload || {});
            } else if (global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.juicemd) {
                global.webkit.messageHandlers.juicemd.postMessage({ action, payload: payload || {} });
            }
        } catch (err) {
            console.error('Settings native bridge error:', err);
        }
    }

    if (IS_WIN) {
        document.querySelectorAll('.settings-label span').forEach(node => {
            if (node.textContent && /[⌘⌥⌃⇧]/.test(node.textContent)) {
                node.textContent = formatShortcutText(node.textContent);
            }
        });
        const qlRow = document.getElementById('set-quicklook-row');
        if (qlRow) qlRow.classList.add('hidden');
        const cliRow = document.getElementById('set-cli-row');
        if (cliRow) cliRow.classList.add('hidden');
        const sysGroup = document.getElementById('set-system-integration-group');
        if (sysGroup) sysGroup.classList.add('hidden');
    } else {
        document.addEventListener('mousedown', (e) => {
            if (e.button === 0 && e.target.dataset && e.target.dataset.windowDrag === 'true') {
                if (e.detail === 2) {
                    sendToNative('toggleWindowZoom');
                } else {
                    sendToNative('startWindowDrag');
                }
            }
        });
    }

    const titleEl = document.getElementById('settings-win-title');
    const toastEl = document.getElementById('settings-win-toast');
    const navBtns = document.querySelectorAll('.settings-nav-btn');

    let toastTimer = null;
    function showToast(msg) {
        if (!toastEl) return;
        toastEl.textContent = msg || '';
        toastEl.classList.add('is-visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 2200);
    }

    // Field references
    const setStartupBehavior = document.getElementById('set-startup-behavior');
    const setSidebarOpenEl = document.getElementById('set-sidebar-open');
    const setDefaultExt = document.getElementById('set-default-ext');
    const setAutoSave = document.getElementById('set-auto-save');
    const setAutoSaveDelayRow = document.getElementById('set-autosave-delay-row');
    const setAutoSaveDelay = document.getElementById('set-auto-save-delay');
    const setLineEnding = document.getElementById('set-line-ending');
    const setExternalChange = document.getElementById('set-external-change');
    const setCliStatus = document.getElementById('set-cli-status');
    const btnInstallCli = document.getElementById('btn-install-cli');
    const btnExportConfig = document.getElementById('btn-export-config');
    const btnImportConfig = document.getElementById('btn-import-config');
    const btnOpenDataDir = document.getElementById('btn-open-data-dir');
    const btnOpenShortcuts = document.getElementById('btn-open-shortcuts');
    const btnResetPrefs = document.getElementById('btn-reset-prefs');
    const btnCheckUpdates = document.getElementById('btn-check-updates');
    const setUpdateStatus = document.getElementById('set-update-status');
    const btnDownloadUpdate = document.getElementById('btn-download-update');
    const btnCancelUpdate = document.getElementById('btn-cancel-update');
    const btnOpenReleasePage = document.getElementById('btn-open-release-page');
    const setUpdateProgress = document.getElementById('set-update-progress');
    const setUpdateProgressBar = document.getElementById('set-update-progress-bar');

    const setFollowSystem = document.getElementById('set-follow-system');
    const setAutoThemePair = document.getElementById('set-auto-theme-pair');
    const setLightTheme = document.getElementById('set-light-theme');
    const setDarkTheme = document.getElementById('set-dark-theme');
    const setFontSlider = document.getElementById('set-font-slider');
    const setFontVal = document.getElementById('set-font-val');
    const setLineHeightSlider = document.getElementById('set-line-height-slider');
    const setLineHeightVal = document.getElementById('set-line-height-val');
    const setPageWidth = document.getElementById('set-page-width');
    const setBodyFontPreset = document.getElementById('set-body-font-preset');
    const setBodyFontCustom = document.getElementById('set-body-font-custom');
    const setCodeFontPreset = document.getElementById('set-code-font-preset');
    const setCodeFontCustom = document.getElementById('set-code-font-custom');
    const setShowCodeLineNum = document.getElementById('set-show-code-linenum');
    const setShowStatusStats = document.getElementById('set-show-status-stats');
    const setCjkSpacing = document.getElementById('set-cjk-spacing');
    const setCustomCSS = document.getElementById('set-custom-css');
    const btnClearCustomCSS = document.getElementById('btn-clear-custom-css');

    const setEditorEngine = document.getElementById('set-editor-engine');
    const setDefaultReadOnly = document.getElementById('set-default-readonly');
    const setAutoPair = document.getElementById('set-auto-pair');
    const setTabSize = document.getElementById('set-tab-size');
    const setBulletMarker = document.getElementById('set-bullet-marker');
    const setSpellcheck = document.getElementById('set-spellcheck');
    const setCodeWrap = document.getElementById('set-code-wrap');
    const setDefaultCodeLang = document.getElementById('set-default-code-lang');
    const setSoftBreak = document.getElementById('set-soft-break');
    const setEnableEmoji = document.getElementById('set-enable-emoji');

    const setImageAction = document.getElementById('set-image-action');
    const setImageCustomRow = document.getElementById('set-image-custom-row');
    const setImageCustomFolder = document.getElementById('set-image-custom-folder');
    const setEncodeImagePath = document.getElementById('set-encode-image-path');
    const setPdfForceLight = document.getElementById('set-pdf-force-light');
    const setPdfPageSize = document.getElementById('set-pdf-pagesize');
    const setPdfMargin = document.getElementById('set-pdf-margin');
    const setHtmlEmbedImages = document.getElementById('set-html-embed-images');

    const setTransProvider = document.getElementById('set-trans-provider');
    const optTransApple = document.getElementById('opt-trans-apple');
    const setOllamaBaseURL = document.getElementById('set-ollama-baseurl');
    const setOllamaModel = document.getElementById('set-ollama-model');
    const btnCheckLocalProviders = document.getElementById('btn-check-local-providers');
    const setLocalProviderStatus = document.getElementById('set-local-provider-status');
    const setTransApiKey = document.getElementById('set-trans-apikey');
    const setApiKeyStatus = document.getElementById('set-apikey-status');
    const btnToggleKeyVis = document.getElementById('btn-toggle-key-vis');
    const btnClearKey = document.getElementById('btn-clear-key');
    const setTransBaseURL = document.getElementById('set-trans-baseurl');
    const setTransModelSelect = document.getElementById('set-trans-model-select');
    const setTransModelCustom = document.getElementById('set-trans-model-custom');
    const setTransLang = document.getElementById('set-trans-lang');
    const setTransStyle = document.getElementById('set-trans-style');
    const setTransPrompt = document.getElementById('set-trans-prompt');
    const setTransTables = document.getElementById('set-trans-tables');
    const setCacheStats = document.getElementById('set-cache-stats');
    const setTestStatus = document.getElementById('set-test-status');

    const setAskReuseKey = document.getElementById('set-ask-reuse-key');
    const setAskKeyBlock = document.getElementById('set-ask-key-block');
    const setAskApiKey = document.getElementById('set-ask-apikey');
    const setAskApiKeyStatus = document.getElementById('set-ask-apikey-status');
    const btnToggleAskKeyVis = document.getElementById('btn-toggle-ask-key-vis');
    const btnClearAskKey = document.getElementById('btn-clear-ask-key');
    const setAskBaseURL = document.getElementById('set-ask-baseurl');
    const setAskModelSelect = document.getElementById('set-ask-model-select');
    const setAskModelCustom = document.getElementById('set-ask-model-custom');
    const setAskPrompt = document.getElementById('set-ask-prompt');
    const setAskContext = document.getElementById('set-ask-context');
    const setAskTestStatus = document.getElementById('set-ask-test-status');

    let selectedTheme = 'github';
    let clearKeyFlag = false;
    let clearAskKeyFlag = false;
    let lastUpdateUrl = '';
    let updateActionMode = 'start'; // 'start' | 'restart'
    let hasUncommittedPreview = false;

    function formatMB(bytes) {
        const mb = Number(bytes || 0) / (1024 * 1024);
        return mb.toFixed(1);
    }

    function renderUpdateState(state) {
        if (!setUpdateStatus || !state) return;
        const phase = state.phase || (state.ok === false ? 'error' : (state.hasUpdate ? 'available' : 'upToDate'));
        if (state.url !== undefined) lastUpdateUrl = state.url || '';

        const setProgress = (visible, percent, indeterminate) => {
            if (!setUpdateProgress || !setUpdateProgressBar) return;
            setUpdateProgress.classList.toggle('hidden', !visible);
            setUpdateProgress.classList.toggle('is-indeterminate', Boolean(visible && indeterminate));
            if (visible && !indeterminate) {
                setUpdateProgressBar.style.width = `${Math.max(0, Math.min(100, Number(percent || 0)))}%`;
            }
        };

        if (btnCheckUpdates) btnCheckUpdates.disabled = false;
        if (btnDownloadUpdate) {
            btnDownloadUpdate.disabled = false;
            btnDownloadUpdate.classList.add('hidden');
        }
        if (btnCancelUpdate) btnCancelUpdate.classList.add('hidden');
        if (btnOpenReleasePage) btnOpenReleasePage.classList.add('hidden');
        setProgress(false, 0, false);

        if (phase === 'idle') {
            setUpdateStatus.textContent = '对比 GitHub Releases 最新版本';
            setUpdateStatus.className = 'settings-test-status';
        } else if (phase === 'checking') {
            if (btnCheckUpdates) btnCheckUpdates.disabled = true;
            setUpdateStatus.textContent = '正在检查 GitHub Releases…';
            setUpdateStatus.className = 'settings-test-status';
        } else if (phase === 'upToDate') {
            setUpdateStatus.textContent = `已是最新版本（v${state.currentVersion || ''}）`;
            setUpdateStatus.className = 'settings-test-status is-ok';
        } else if (phase === 'available') {
            const extra = state.message ? `（${state.message}）` : '';
            if (state.canAutoUpdate === false && state.autoUpdateReason) {
                setUpdateStatus.textContent = `发现新版本 ${state.latestVersion}：${state.autoUpdateReason}`;
                setUpdateStatus.className = 'settings-test-status';
                if (btnOpenReleasePage && lastUpdateUrl) btnOpenReleasePage.classList.remove('hidden');
            } else {
                setUpdateStatus.textContent = `发现新版本 ${state.latestVersion}（当前 v${state.currentVersion || ''}）${extra}`;
                setUpdateStatus.className = 'settings-test-status is-ok';
                updateActionMode = 'start';
                if (btnDownloadUpdate) {
                    btnDownloadUpdate.textContent = '立即更新并重启';
                    btnDownloadUpdate.classList.remove('hidden');
                }
            }
        } else if (phase === 'downloading') {
            if (btnCheckUpdates) btnCheckUpdates.disabled = true;
            const total = Number(state.totalBytes || 0);
            const received = Number(state.receivedBytes || 0);
            const pct = Number(state.progress || 0);
            setUpdateStatus.textContent = total > 0
                ? `正在下载 ${state.latestVersion || '更新'}… ${pct}%（${formatMB(received)} / ${formatMB(total)} MB）`
                : `正在下载 ${state.latestVersion || '更新'}…（${formatMB(received)} MB）`;
            setUpdateStatus.className = 'settings-test-status';
            if (btnCancelUpdate) btnCancelUpdate.classList.remove('hidden');
            setProgress(true, pct, total <= 0);
        } else if (phase === 'verifying') {
            if (btnCheckUpdates) btnCheckUpdates.disabled = true;
            setUpdateStatus.textContent = '正在校验 SHA-256 完整性…';
            setUpdateStatus.className = 'settings-test-status';
            setProgress(true, 100, true);
        } else if (phase === 'extracting') {
            if (btnCheckUpdates) btnCheckUpdates.disabled = true;
            setUpdateStatus.textContent = '正在解压并验证应用签名…';
            setUpdateStatus.className = 'settings-test-status';
            setProgress(true, 100, true);
        } else if (phase === 'installing') {
            if (btnCheckUpdates) btnCheckUpdates.disabled = true;
            setUpdateStatus.textContent = '更新已就绪，正在退出并重启应用…';
            setUpdateStatus.className = 'settings-test-status is-ok';
            setProgress(true, 100, true);
        } else if (phase === 'readyToRestart') {
            setUpdateStatus.textContent = `更新 ${state.latestVersion || ''} 已下载校验完成，重启即可生效`;
            setUpdateStatus.className = 'settings-test-status is-ok';
            updateActionMode = 'restart';
            if (btnDownloadUpdate) {
                btnDownloadUpdate.textContent = '重启完成更新';
                btnDownloadUpdate.classList.remove('hidden');
            }
        } else if (phase === 'error') {
            setUpdateStatus.textContent = state.message || '更新失败';
            setUpdateStatus.className = 'settings-test-status is-err';
            if (btnOpenReleasePage && lastUpdateUrl) btnOpenReleasePage.classList.remove('hidden');
        }
    }

    function switchTab(tabName) {
        const target = SETTINGS_TABS.includes(tabName) ? tabName : 'general';
        navBtns.forEach(btn => btn.classList.toggle('is-active', btn.dataset.settingsTab === target));
        SETTINGS_TABS.forEach(name => {
            const pane = document.getElementById(`settings-pane-${name}`);
            if (pane) pane.classList.toggle('is-active', name === target);
        });
        if (titleEl) titleEl.textContent = TAB_TITLES[target];
    }

    function setFontSelector(selectEl, customEl, presetsObj, value) {
        if (!selectEl || !customEl) return;
        const val = typeof value === 'string' ? value.trim() : '';
        if (!val) {
            selectEl.value = '';
            customEl.value = '';
            customEl.classList.add('hidden');
        } else if (Object.prototype.hasOwnProperty.call(presetsObj, val)) {
            selectEl.value = val;
            customEl.value = '';
            customEl.classList.add('hidden');
        } else {
            selectEl.value = '__custom__';
            customEl.value = val;
            customEl.classList.remove('hidden');
        }
    }

    function readFontSelector(selectEl, customEl) {
        if (!selectEl) return '';
        if (selectEl.value === '__custom__') return (customEl && customEl.value.trim()) || '';
        return selectEl.value || '';
    }

    function rebuildModelOptions(selectEl, customEl, models, selectedModel) {
        if (!selectEl || !customEl) return;
        const list = Array.isArray(models) ? models.filter(Boolean) : [];
        selectEl.innerHTML = '';
        list.forEach(modelId => {
            const opt = document.createElement('option');
            opt.value = modelId;
            opt.textContent = modelId;
            selectEl.appendChild(opt);
        });
        const customOpt = document.createElement('option');
        customOpt.value = '__custom__';
        customOpt.textContent = list.length > 0 ? '自定义模型名称...' : '自定义模型（点击右上角拉取列表）';
        selectEl.appendChild(customOpt);

        const target = (selectedModel || '').trim();
        if (target && list.includes(target)) {
            selectEl.value = target;
            customEl.value = '';
            customEl.classList.add('hidden');
        } else if (!target && list.length > 0) {
            selectEl.value = list[0];
            customEl.value = '';
            customEl.classList.add('hidden');
        } else {
            selectEl.value = '__custom__';
            customEl.value = target;
            customEl.classList.remove('hidden');
        }
    }

    function readModelSelector(selectEl, customEl) {
        if (!selectEl) return '';
        if (selectEl.value === '__custom__') return (customEl && customEl.value.trim()) || '';
        return selectEl.value || '';
    }

    function applyOwnTheme(themeName) {
        if (!themeName) return;
        document.documentElement.setAttribute('data-theme', themeName);
    }

    function populateForm(prefs) {
        if (!prefs) return;
        selectedTheme = prefs.theme || selectedTheme || 'github';
        applyOwnTheme(selectedTheme);
        document.querySelectorAll('.settings-theme-card').forEach(c => {
            c.classList.toggle('is-active', c.dataset.settingsTheme === selectedTheme);
        });

        const startup = prefs.startupBehavior || (prefs.restoreSession === false ? 'welcome' : 'restore');
        if (setStartupBehavior) setStartupBehavior.value = startup;
        if (setSidebarOpenEl) setSidebarOpenEl.checked = prefs.sidebarOpen !== false;
        if (setDefaultExt) setDefaultExt.value = prefs.defaultFileExtension || '.md';
        const autoSaveOn = Boolean(prefs.autoSave);
        if (setAutoSave) setAutoSave.checked = autoSaveOn;
        if (setAutoSaveDelayRow) setAutoSaveDelayRow.classList.toggle('hidden', !autoSaveOn);
        if (setAutoSaveDelay) setAutoSaveDelay.value = String(prefs.autoSaveDelay || 2);
        if (setLineEnding) setLineEnding.value = prefs.lineEnding || 'preserve';
        if (setExternalChange) setExternalChange.value = prefs.externalChangeBehavior || 'auto';

        if (setFollowSystem) {
            const follow = Boolean(prefs.followSystemAppearance);
            setFollowSystem.checked = follow;
            if (setAutoThemePair) setAutoThemePair.classList.toggle('hidden', !follow);
        }
        if (setLightTheme) setLightTheme.value = prefs.preferredLightTheme || 'github';
        if (setDarkTheme) setDarkTheme.value = prefs.preferredDarkTheme || 'carbon';

        const px = Math.round((prefs.zoom || 1.0) * 16);
        if (setFontSlider) setFontSlider.value = String(px);
        if (setFontVal) setFontVal.textContent = `${px} px`;
        const lh = Number(prefs.lineHeight || 1.68);
        if (setLineHeightSlider) setLineHeightSlider.value = String(lh);
        if (setLineHeightVal) setLineHeightVal.textContent = lh.toFixed(2);
        if (setPageWidth) {
            const w = String(prefs.pageWidth || '860');
            const oldCustom = setPageWidth.querySelector('option[data-custom-width="1"]');
            if (oldCustom) oldCustom.remove();
            if (['720', '860', '1120', 'full'].includes(w)) {
                setPageWidth.value = w;
            } else {
                const opt = document.createElement('option');
                opt.value = w;
                opt.dataset.customWidth = '1';
                opt.textContent = `自定义 (${w}px)`;
                setPageWidth.appendChild(opt);
                setPageWidth.value = w;
            }
        }
        setFontSelector(setBodyFontPreset, setBodyFontCustom, BODY_FONT_PRESETS, prefs.bodyFont || '');
        setFontSelector(setCodeFontPreset, setCodeFontCustom, CODE_FONT_PRESETS, prefs.codeFont || '');
        if (setShowCodeLineNum) setShowCodeLineNum.checked = prefs.showCodeLineNumbers !== false;
        if (setShowStatusStats) setShowStatusStats.checked = prefs.showStatusBarStats !== false;
        if (setCjkSpacing) setCjkSpacing.checked = prefs.cjkSpacing !== false;
        if (setCustomCSS) setCustomCSS.value = typeof prefs.customCSS === 'string' ? prefs.customCSS : '';

        if (setEditorEngine) setEditorEngine.value = prefs.editorEngine === 'classic' ? 'classic' : 'cm6';
        if (setDefaultReadOnly) setDefaultReadOnly.checked = Boolean(prefs.defaultReadOnly);
        if (setAutoPair) setAutoPair.checked = prefs.autoPairBrackets !== false;
        if (setTabSize) setTabSize.value = String(prefs.tabSize || 4);
        if (setBulletMarker) setBulletMarker.value = prefs.bulletMarker || '-';
        if (setSpellcheck) setSpellcheck.checked = Boolean(prefs.spellcheck);
        if (setCodeWrap) setCodeWrap.checked = Boolean(prefs.codeBlockWrap);
        if (setDefaultCodeLang) setDefaultCodeLang.value = typeof prefs.defaultCodeLang === 'string' ? prefs.defaultCodeLang : '';
        if (setSoftBreak) setSoftBreak.checked = prefs.softBreakAsBr !== false;
        if (setEnableEmoji) setEnableEmoji.checked = prefs.enableEmoji !== false;

        const imgAct = prefs.imageInsertAction || 'copy_assets';
        if (setImageAction) setImageAction.value = imgAct;
        if (setImageCustomRow) setImageCustomRow.classList.toggle('hidden', imgAct !== 'copy_custom');
        if (setImageCustomFolder) setImageCustomFolder.value = prefs.imageCustomFolder || 'assets';
        if (setEncodeImagePath) setEncodeImagePath.checked = Boolean(prefs.encodeImagePath);
        if (setPdfForceLight) setPdfForceLight.checked = prefs.pdfForceLightTheme !== false;
        if (setPdfPageSize) setPdfPageSize.value = prefs.pdfPageSize || 'A4';
        if (setPdfMargin) setPdfMargin.value = prefs.pdfMargin || 'normal';
        if (setHtmlEmbedImages) setHtmlEmbedImages.checked = prefs.htmlEmbedImages !== false;

        if (prefs.translation) {
            const tr = prefs.translation;
            clearKeyFlag = false;
            if (setTransApiKey) {
                setTransApiKey.value = '';
                setTransApiKey.type = 'password';
                setTransApiKey.placeholder = tr.hasApiKey
                    ? `已配置 (${tr.maskedApiKey}) — 如需更换请输入新 Key`
                    : '输入 DeepSeek API Key (sk-...)';
            }
            if (btnToggleKeyVis) btnToggleKeyVis.textContent = '显示';
            if (setApiKeyStatus) {
                setApiKeyStatus.textContent = tr.hasApiKey ? `已配置 (${tr.maskedApiKey})` : '未配置';
                setApiKeyStatus.classList.toggle('is-configured', Boolean(tr.hasApiKey));
            }
            if (btnClearKey) btnClearKey.classList.toggle('hidden', !tr.hasApiKey);
            if (setTransBaseURL) setTransBaseURL.value = tr.baseURL || 'https://api.deepseek.com';
            rebuildModelOptions(setTransModelSelect, setTransModelCustom, tr.cachedModels || [], tr.model || '');
            if (setTransLang) setTransLang.value = tr.targetLang || 'auto';
            if (setTransStyle) setTransStyle.value = tr.style || 'technical';
            if (setTransPrompt) setTransPrompt.value = tr.customPrompt || '';
            if (setTransTables) setTransTables.checked = tr.translateTables !== false;
            if (setTransProvider) setTransProvider.value = tr.provider || 'auto';
            if (setOllamaBaseURL) setOllamaBaseURL.value = tr.ollamaBaseURL || 'http://127.0.0.1:11434';
            if (setOllamaModel) setOllamaModel.value = tr.ollamaModel || '';
            if (optTransApple && tr.appleOfflineSupported === false) {
                optTransApple.disabled = true;
                optTransApple.textContent = 'Apple 原生离线翻译（仅 macOS 26+）';
            }
            if (setCacheStats) {
                setCacheStats.textContent = `已缓存 ${tr.cacheCount || 0} 条 · 本次已译 ${tr.sessionUnits || 0} 段 (约 ${(tr.sessionTokens || 0).toLocaleString()} tokens)`;
            }
        }

        if (prefs.ask) {
            const ak = prefs.ask;
            clearAskKeyFlag = false;
            const reuse = ak.reuseTranslationKey !== false;
            if (setAskReuseKey) setAskReuseKey.checked = reuse;
            if (setAskKeyBlock) setAskKeyBlock.classList.toggle('hidden', reuse);
            if (setAskApiKey) {
                setAskApiKey.value = '';
                setAskApiKey.type = 'password';
                setAskApiKey.placeholder = ak.hasOwnApiKey
                    ? `已配置 (${ak.maskedOwnApiKey}) — 如需更换请输入新 Key`
                    : '输入 DeepSeek API Key (sk-...)';
            }
            if (btnToggleAskKeyVis) btnToggleAskKeyVis.textContent = '显示';
            if (setAskApiKeyStatus) {
                setAskApiKeyStatus.textContent = ak.hasOwnApiKey ? `已配置 (${ak.maskedOwnApiKey})` : '未配置';
                setAskApiKeyStatus.classList.toggle('is-configured', Boolean(ak.hasOwnApiKey));
            }
            if (btnClearAskKey) btnClearAskKey.classList.toggle('hidden', !ak.hasOwnApiKey);
            if (setAskBaseURL) setAskBaseURL.value = ak.baseURL || 'https://api.deepseek.com';
            rebuildModelOptions(setAskModelSelect, setAskModelCustom, ak.cachedModels || [], ak.model || '');
            if (setAskPrompt) setAskPrompt.value = ak.systemPrompt || '';
            if (setAskContext) setAskContext.checked = ak.includeContext !== false;
        }
    }

    function sendLivePreview() {
        hasUncommittedPreview = true;
        applyOwnTheme(selectedTheme);
        sendToNative('previewSettings', {
            theme: selectedTheme,
            followSystemAppearance: setFollowSystem ? setFollowSystem.checked : false,
            zoom: Number(setFontSlider ? setFontSlider.value : 16) / 16,
            lineHeight: Number(setLineHeightSlider ? setLineHeightSlider.value : 1.68) || 1.68,
            pageWidth: setPageWidth ? setPageWidth.value : '860',
            bodyFont: readFontSelector(setBodyFontPreset, setBodyFontCustom),
            codeFont: readFontSelector(setCodeFontPreset, setCodeFontCustom),
            showCodeLineNumbers: setShowCodeLineNum ? setShowCodeLineNum.checked : true,
            showStatusBarStats: setShowStatusStats ? setShowStatusStats.checked : true,
            cjkSpacing: setCjkSpacing ? setCjkSpacing.checked : true,
            customCSS: setCustomCSS ? setCustomCSS.value : '',
            codeBlockWrap: setCodeWrap ? setCodeWrap.checked : false
        });
    }

    function collectSavePayload() {
        const nextStartup = setStartupBehavior ? setStartupBehavior.value : 'restore';
        return {
            theme: selectedTheme,
            followSystemAppearance: setFollowSystem ? setFollowSystem.checked : false,
            preferredLightTheme: setLightTheme ? setLightTheme.value : 'github',
            preferredDarkTheme: setDarkTheme ? setDarkTheme.value : 'carbon',
            startupBehavior: nextStartup,
            restoreSession: nextStartup === 'restore',
            autoSave: setAutoSave ? setAutoSave.checked : false,
            autoSaveDelay: Number(setAutoSaveDelay ? setAutoSaveDelay.value : 2) || 2,
            lineEnding: setLineEnding ? setLineEnding.value : 'preserve',
            defaultFileExtension: setDefaultExt ? setDefaultExt.value : '.md',
            externalChangeBehavior: setExternalChange ? setExternalChange.value : 'auto',
            zoom: Number(setFontSlider ? setFontSlider.value : 16) / 16,
            lineHeight: Number(setLineHeightSlider ? setLineHeightSlider.value : 1.68) || 1.68,
            pageWidth: setPageWidth ? setPageWidth.value : '860',
            bodyFont: readFontSelector(setBodyFontPreset, setBodyFontCustom),
            codeFont: readFontSelector(setCodeFontPreset, setCodeFontCustom),
            showCodeLineNumbers: setShowCodeLineNum ? setShowCodeLineNum.checked : true,
            showStatusBarStats: setShowStatusStats ? setShowStatusStats.checked : true,
            cjkSpacing: setCjkSpacing ? setCjkSpacing.checked : true,
            customCSS: setCustomCSS ? setCustomCSS.value : '',
            sidebarOpen: setSidebarOpenEl ? setSidebarOpenEl.checked : true,
            defaultReadOnly: setDefaultReadOnly ? setDefaultReadOnly.checked : false,
            editorEngine: setEditorEngine ? setEditorEngine.value : 'cm6',
            autoPairBrackets: setAutoPair ? setAutoPair.checked : true,
            tabSize: Number(setTabSize ? setTabSize.value : 4) === 2 ? 2 : 4,
            bulletMarker: setBulletMarker ? setBulletMarker.value : '-',
            spellcheck: setSpellcheck ? setSpellcheck.checked : false,
            codeBlockWrap: setCodeWrap ? setCodeWrap.checked : false,
            defaultCodeLang: setDefaultCodeLang ? setDefaultCodeLang.value.trim() : '',
            softBreakAsBr: setSoftBreak ? setSoftBreak.checked : true,
            enableEmoji: setEnableEmoji ? setEnableEmoji.checked : true,
            imageInsertAction: setImageAction ? setImageAction.value : 'copy_assets',
            imageCustomFolder: setImageCustomFolder ? setImageCustomFolder.value.trim() : 'assets',
            encodeImagePath: setEncodeImagePath ? setEncodeImagePath.checked : false,
            pdfForceLightTheme: setPdfForceLight ? setPdfForceLight.checked : true,
            pdfPageSize: setPdfPageSize ? setPdfPageSize.value : 'A4',
            pdfMargin: setPdfMargin ? setPdfMargin.value : 'normal',
            htmlEmbedImages: setHtmlEmbedImages ? setHtmlEmbedImages.checked : true,
            translation: {
                apiKey: setTransApiKey ? setTransApiKey.value.trim() : '',
                clearApiKey: clearKeyFlag,
                baseURL: setTransBaseURL ? setTransBaseURL.value.trim() : 'https://api.deepseek.com',
                model: readModelSelector(setTransModelSelect, setTransModelCustom),
                targetLang: setTransLang ? setTransLang.value : 'auto',
                style: setTransStyle ? setTransStyle.value : 'technical',
                customPrompt: setTransPrompt ? setTransPrompt.value.trim() : '',
                translateTables: setTransTables ? setTransTables.checked : true,
                provider: setTransProvider ? setTransProvider.value : 'auto',
                ollamaBaseURL: setOllamaBaseURL ? setOllamaBaseURL.value.trim() : 'http://127.0.0.1:11434',
                ollamaModel: setOllamaModel ? setOllamaModel.value.trim() : ''
            },
            ask: {
                reuseTranslationKey: setAskReuseKey ? setAskReuseKey.checked : true,
                apiKey: setAskApiKey ? setAskApiKey.value.trim() : '',
                clearApiKey: clearAskKeyFlag,
                baseURL: setAskBaseURL ? setAskBaseURL.value.trim() : 'https://api.deepseek.com',
                model: readModelSelector(setAskModelSelect, setAskModelCustom),
                systemPrompt: setAskPrompt ? setAskPrompt.value.trim() : '',
                includeContext: setAskContext ? setAskContext.checked : true
            }
        };
    }

    // Bind navigation
    navBtns.forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.settingsTab)));

    // Appearance live preview bindings
    document.querySelectorAll('.settings-theme-card').forEach(card => {
        card.addEventListener('click', () => {
            selectedTheme = card.dataset.settingsTheme;
            document.querySelectorAll('.settings-theme-card').forEach(c => {
                c.classList.toggle('is-active', c.dataset.settingsTheme === selectedTheme);
            });
            if (setFollowSystem) setFollowSystem.checked = false;
            if (setAutoThemePair) setAutoThemePair.classList.add('hidden');
            sendLivePreview();
        });
    });
    if (setFollowSystem) {
        setFollowSystem.addEventListener('change', () => {
            if (setAutoThemePair) setAutoThemePair.classList.toggle('hidden', !setFollowSystem.checked);
            sendLivePreview();
        });
    }
    if (setFontSlider) {
        setFontSlider.addEventListener('input', () => {
            if (setFontVal) setFontVal.textContent = `${Number(setFontSlider.value)} px`;
            sendLivePreview();
        });
    }
    if (setLineHeightSlider) {
        setLineHeightSlider.addEventListener('input', () => {
            const val = Number(setLineHeightSlider.value) || 1.68;
            if (setLineHeightVal) setLineHeightVal.textContent = val.toFixed(2);
            sendLivePreview();
        });
    }
    if (setPageWidth) setPageWidth.addEventListener('change', sendLivePreview);
    if (setBodyFontPreset && setBodyFontCustom) {
        setBodyFontPreset.addEventListener('change', () => {
            setBodyFontCustom.classList.toggle('hidden', setBodyFontPreset.value !== '__custom__');
            if (setBodyFontPreset.value === '__custom__') setBodyFontCustom.focus();
            sendLivePreview();
        });
        setBodyFontCustom.addEventListener('input', sendLivePreview);
    }
    if (setCodeFontPreset && setCodeFontCustom) {
        setCodeFontPreset.addEventListener('change', () => {
            setCodeFontCustom.classList.toggle('hidden', setCodeFontPreset.value !== '__custom__');
            if (setCodeFontPreset.value === '__custom__') setCodeFontCustom.focus();
            sendLivePreview();
        });
        setCodeFontCustom.addEventListener('input', sendLivePreview);
    }
    if (setShowCodeLineNum) setShowCodeLineNum.addEventListener('change', sendLivePreview);
    if (setShowStatusStats) setShowStatusStats.addEventListener('change', sendLivePreview);
    if (setCjkSpacing) setCjkSpacing.addEventListener('change', sendLivePreview);
    if (setCodeWrap) setCodeWrap.addEventListener('change', sendLivePreview);
    if (setCustomCSS) setCustomCSS.addEventListener('input', sendLivePreview);
    if (btnClearCustomCSS && setCustomCSS) {
        btnClearCustomCSS.addEventListener('click', () => {
            setCustomCSS.value = '';
            sendLivePreview();
        });
    }

    if (setAutoSave && setAutoSaveDelayRow) {
        setAutoSave.addEventListener('change', () => {
            setAutoSaveDelayRow.classList.toggle('hidden', !setAutoSave.checked);
        });
    }
    if (setImageAction && setImageCustomRow) {
        setImageAction.addEventListener('change', () => {
            setImageCustomRow.classList.toggle('hidden', setImageAction.value !== 'copy_custom');
        });
    }

    if (setTransModelSelect && setTransModelCustom) {
        setTransModelSelect.addEventListener('change', () => {
            setTransModelCustom.classList.toggle('hidden', setTransModelSelect.value !== '__custom__');
            if (setTransModelSelect.value === '__custom__') setTransModelCustom.focus();
        });
    }
    if (setAskModelSelect && setAskModelCustom) {
        setAskModelSelect.addEventListener('change', () => {
            setAskModelCustom.classList.toggle('hidden', setAskModelSelect.value !== '__custom__');
            if (setAskModelSelect.value === '__custom__') setAskModelCustom.focus();
        });
    }

    if (btnInstallCli) btnInstallCli.addEventListener('click', () => sendToNative('installCLI'));
    if (btnExportConfig) btnExportConfig.addEventListener('click', () => sendToNative('exportSettingsConfig'));
    if (btnImportConfig) btnImportConfig.addEventListener('click', () => sendToNative('importSettingsConfig'));
    if (btnOpenDataDir) btnOpenDataDir.addEventListener('click', () => sendToNative('openDataDirectory'));
    if (btnOpenShortcuts) btnOpenShortcuts.addEventListener('click', () => sendToNative('openShortcuts'));
    if (btnResetPrefs) btnResetPrefs.addEventListener('click', () => sendToNative('resetPreferences'));
    if (btnCheckUpdates) {
        btnCheckUpdates.addEventListener('click', () => {
            renderUpdateState({ phase: 'checking' });
            sendToNative('checkForUpdates');
        });
    }
    if (btnDownloadUpdate) {
        btnDownloadUpdate.addEventListener('click', () => {
            if (updateActionMode === 'restart') {
                sendToNative('restartToApplyUpdate');
            } else {
                sendToNative('startInAppUpdate');
            }
        });
    }
    if (btnCancelUpdate) {
        btnCancelUpdate.addEventListener('click', () => {
            sendToNative('cancelInAppUpdate');
        });
    }
    if (btnOpenReleasePage) {
        btnOpenReleasePage.addEventListener('click', () => {
            if (lastUpdateUrl) sendToNative('openLink', { href: lastUpdateUrl, baseDir: '' });
        });
    }

    if (btnToggleKeyVis && setTransApiKey) {
        btnToggleKeyVis.addEventListener('click', () => {
            const isPwd = setTransApiKey.type === 'password';
            setTransApiKey.type = isPwd ? 'text' : 'password';
            btnToggleKeyVis.textContent = isPwd ? '隐藏' : '显示';
        });
    }
    if (btnClearKey) {
        btnClearKey.addEventListener('click', () => {
            clearKeyFlag = true;
            if (setTransApiKey) {
                setTransApiKey.value = '';
                setTransApiKey.placeholder = '已标记清除，点击保存生效';
            }
            if (setApiKeyStatus) {
                setApiKeyStatus.textContent = '待清除';
                setApiKeyStatus.classList.remove('is-configured');
            }
        });
    }
    if (setAskReuseKey && setAskKeyBlock) {
        setAskReuseKey.addEventListener('change', () => {
            setAskKeyBlock.classList.toggle('hidden', setAskReuseKey.checked);
        });
    }
    if (btnToggleAskKeyVis && setAskApiKey) {
        btnToggleAskKeyVis.addEventListener('click', () => {
            const isPwd = setAskApiKey.type === 'password';
            setAskApiKey.type = isPwd ? 'text' : 'password';
            btnToggleAskKeyVis.textContent = isPwd ? '隐藏' : '显示';
        });
    }
    if (btnClearAskKey) {
        btnClearAskKey.addEventListener('click', () => {
            clearAskKeyFlag = true;
            if (setAskApiKey) {
                setAskApiKey.value = '';
                setAskApiKey.placeholder = '已标记清除，点击保存生效';
            }
            if (setAskApiKeyStatus) {
                setAskApiKeyStatus.textContent = '待清除';
                setAskApiKeyStatus.classList.remove('is-configured');
            }
        });
    }
    const btnResetTransPrompt = document.getElementById('btn-reset-trans-prompt');
    if (btnResetTransPrompt && setTransPrompt) {
        btnResetTransPrompt.addEventListener('click', () => { setTransPrompt.value = ''; });
    }
    const btnResetAskPrompt = document.getElementById('btn-reset-ask-prompt');
    if (btnResetAskPrompt && setAskPrompt) {
        btnResetAskPrompt.addEventListener('click', () => {
            setAskPrompt.value = '';
            showToast('已恢复默认提示词（保存后生效）');
        });
    }
    const btnFetchTransModels = document.getElementById('btn-fetch-trans-models');
    if (btnFetchTransModels) {
        btnFetchTransModels.addEventListener('click', () => {
            setTestStatus.textContent = '正在从接口拉取可用模型…';
            setTestStatus.className = 'settings-test-status';
            sendToNative('fetchModels', {
                target: 'translation',
                apiKey: setTransApiKey ? setTransApiKey.value.trim() : '',
                baseURL: setTransBaseURL ? setTransBaseURL.value.trim() : ''
            });
        });
    }
    const btnFetchAskModels = document.getElementById('btn-fetch-ask-models');
    if (btnFetchAskModels) {
        btnFetchAskModels.addEventListener('click', () => {
            setAskTestStatus.textContent = '正在从接口拉取可用模型…';
            setAskTestStatus.className = 'settings-test-status';
            const reuse = setAskReuseKey ? setAskReuseKey.checked : true;
            sendToNative('fetchModels', {
                target: 'ask',
                apiKey: reuse
                    ? (setTransApiKey ? setTransApiKey.value.trim() : '')
                    : (setAskApiKey ? setAskApiKey.value.trim() : ''),
                reuseTranslationKey: reuse,
                baseURL: setAskBaseURL ? setAskBaseURL.value.trim() : ''
            });
        });
    }
    const btnTestTrans = document.getElementById('btn-test-trans');
    if (btnTestTrans) {
        btnTestTrans.addEventListener('click', () => {
            setTestStatus.textContent = '正在测试连接…';
            setTestStatus.className = 'settings-test-status';
            sendToNative('testTranslationConnection', {
                apiKey: setTransApiKey ? setTransApiKey.value.trim() : '',
                baseURL: setTransBaseURL ? setTransBaseURL.value.trim() : '',
                model: readModelSelector(setTransModelSelect, setTransModelCustom)
            });
        });
    }
    const btnTestAsk = document.getElementById('btn-test-ask');
    if (btnTestAsk) {
        btnTestAsk.addEventListener('click', () => {
            setAskTestStatus.textContent = '正在测试问答连接…';
            setAskTestStatus.className = 'settings-test-status';
            const reuse = setAskReuseKey ? setAskReuseKey.checked : true;
            sendToNative('testAskConnection', {
                apiKey: reuse
                    ? (setTransApiKey ? setTransApiKey.value.trim() : '')
                    : (setAskApiKey ? setAskApiKey.value.trim() : ''),
                reuseTranslationKey: reuse,
                baseURL: setAskBaseURL ? setAskBaseURL.value.trim() : '',
                model: readModelSelector(setAskModelSelect, setAskModelCustom)
            });
        });
    }
    const btnClearCache = document.getElementById('btn-clear-cache');
    if (btnClearCache) {
        btnClearCache.addEventListener('click', () => sendToNative('clearTranslationCache'));
    }
    if (btnCheckLocalProviders) {
        btnCheckLocalProviders.addEventListener('click', () => {
            if (setLocalProviderStatus) {
                setLocalProviderStatus.textContent = '正在检测本地 Ollama 与系统离线包…';
                setLocalProviderStatus.className = 'settings-test-status';
            }
            sendToNative('checkLocalProviders');
        });
    }

    document.getElementById('btn-settings-cancel').addEventListener('click', () => {
        if (hasUncommittedPreview) {
            sendToNative('revertSettingsPreview');
            hasUncommittedPreview = false;
        }
        sendToNative('closeSettingsWindow');
    });

    document.getElementById('btn-settings-save').addEventListener('click', () => {
        hasUncommittedPreview = false;
        sendToNative('saveSettings', collectSavePayload());
        showToast('已保存');
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (hasUncommittedPreview) {
                sendToNative('revertSettingsPreview');
                hasUncommittedPreview = false;
            }
            sendToNative('closeSettingsWindow');
        }
    });

    // Public API invoked by native host
    global.JuiceSettings = {
        switchTab,
        receiveSettings(prefs) {
            populateForm(prefs);
        },
        receiveCLIStatus(status) {
            if (!status || !setCliStatus || !btnInstallCli) return;
            setCliStatus.textContent = status.message || (status.installed ? `已安装于 ${status.path}` : '未安装');
            btnInstallCli.textContent = status.installed ? '重新安装' : '安装命令';
        },
        receiveTranslationTestResult(res) {
            if (!setTestStatus || !res) return;
            setTestStatus.textContent = res.message || (res.ok ? '连接成功' : '连接失败');
            setTestStatus.className = 'settings-test-status ' + (res.ok ? 'is-ok' : 'is-err');
        },
        receiveAskTestResult(res) {
            if (!setAskTestStatus || !res) return;
            setAskTestStatus.textContent = res.message || (res.ok ? '连接成功' : '连接失败');
            setAskTestStatus.className = 'settings-test-status ' + (res.ok ? 'is-ok' : 'is-err');
        },
        receiveModelsList(res) {
            if (!res) return;
            const isAsk = res.target === 'ask';
            const statusEl = isAsk ? setAskTestStatus : setTestStatus;
            const selectEl = isAsk ? setAskModelSelect : setTransModelSelect;
            const customEl = isAsk ? setAskModelCustom : setTransModelCustom;
            if (res.ok && Array.isArray(res.models)) {
                const cur = readModelSelector(selectEl, customEl);
                const next = res.models.includes(cur) ? cur : (res.models[0] || cur);
                rebuildModelOptions(selectEl, customEl, res.models, next);
                if (statusEl) {
                    statusEl.textContent = `已拉取并永久保存 ${res.models.length} 个模型`;
                    statusEl.className = 'settings-test-status is-ok';
                }
            } else if (statusEl) {
                statusEl.textContent = res.message || '拉取模型列表失败';
                statusEl.className = 'settings-test-status is-err';
            }
        },
        receiveUpdateCheckResult(res) {
            renderUpdateState(res);
        },
        receiveUpdateState(state) {
            renderUpdateState(state);
        },
        receiveLocalProviders(info) {
            if (!setLocalProviderStatus || !info) return;
            const parts = [];
            if (info.ollamaRunning && Array.isArray(info.ollamaModels)) {
                parts.push(`Ollama 已运行（${info.ollamaModels.length} 个模型：${info.ollamaModels.slice(0, 3).join(', ')}）`);
            } else {
                parts.push('Ollama 未检测到');
            }
            if (info.appleOfflineSupported) {
                const map = {
                    installed: 'Apple 离线翻译语言包已就绪',
                    download_needed: 'Apple 离线翻译需在系统设置下载语言包',
                    unsupported: '当前语言暂不支持离线包'
                };
                parts.push(map[info.appleOfflineStatus] || 'Apple 离线翻译可用');
            }
            setLocalProviderStatus.textContent = parts.join(' · ');
            setLocalProviderStatus.className = 'settings-test-status ' + ((info.ollamaRunning || info.appleOfflineStatus === 'installed') ? 'is-ok' : '');
        },
        showToast
    };

    if (global.juiceBridge && typeof global.juiceBridge.onNativeCall === 'function') {
        global.juiceBridge.onNativeCall((fnName, args) => {
            if (global.JuiceSettings && typeof global.JuiceSettings[fnName] === 'function') {
                global.JuiceSettings[fnName](...(Array.isArray(args) ? args : []));
            }
        });
    }

    const boot = global.__JUICE_BOOT__ || {};
    const params = new URLSearchParams(window.location.search || '');
    const initialTab = boot.tab || params.get('tab');
    if (initialTab) switchTab(initialTab);
    sendToNative('ready');
})(window);
