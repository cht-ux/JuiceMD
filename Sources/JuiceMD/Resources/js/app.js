// JuiceMD Main Application Controller & Cross-Platform Native Desktop Bridge
(function (global) {
    'use strict';

    const IS_WIN = Boolean(
        (global.juiceBridge && global.juiceBridge.isWindows) ||
        (typeof navigator !== 'undefined' && /Win/i.test(navigator.platform || navigator.userAgent || ''))
    );

    if (IS_WIN && typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.classList.add('platform-win');
    }

    function formatShortcutText(str) {
        if (!IS_WIN || !str) return str;
        return String(str)
            .replace(/⌃⌘/g, 'Ctrl+Alt+')
            .replace(/⌥⌘/g, 'Ctrl+Alt+')
            .replace(/⌘⌥/g, 'Ctrl+Alt+')
            .replace(/⌘⇧/g, 'Ctrl+Shift+')
            .replace(/⌘⌃/g, 'Ctrl+Alt+')
            .replace(/⌘/g, 'Ctrl+')
            .replace(/⌥/g, 'Alt+')
            .replace(/⌃/g, 'Ctrl+')
            .replace(/⇧/g, 'Shift+')
            .replace(/↩/g, 'Enter');
    }

    function localizePlatformUI(str) {
        if (!IS_WIN || !str) return str;
        return formatShortcutText(str)
            .replace(/在访达中显示/g, '在文件资源管理器中显示')
            .replace(/访达/g, '文件资源管理器')
            .replace(/移到废纸篓/g, '移到回收站');
    }

    function pathBasename(p) {
        return String(p || '').split(/[/\\]/).pop() || '';
    }

    global.JuicePlatform = {
        isWindows: IS_WIN,
        formatShortcutText,
        localizePlatformUI,
        pathBasename
    };

    const THEME_LABELS = {
        github: 'GitHub',
        newsprint: 'Newsprint',
        pixyll: 'Pixyll',
        gothic: 'Gothic',
        night: 'Night',
        carbon: 'Carbon'
    };

    function sendToNative(action, payload) {
        try {
            if (global.juiceBridge && typeof global.juiceBridge.sendToNative === 'function') {
                global.juiceBridge.sendToNative(action, payload || {});
            } else if (global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.juicemd) {
                global.webkit.messageHandlers.juicemd.postMessage({ action, payload: payload || {} });
            }
        } catch (err) {
            console.error('Native bridge error:', err);
        }
    }

    if (IS_WIN && typeof document !== 'undefined') {
        document.querySelectorAll('[title]').forEach((node) => {
            const t = node.getAttribute('title');
            if (t) node.setAttribute('title', localizePlatformUI(t));
        });
        document.querySelectorAll('[placeholder]').forEach((node) => {
            const p = node.getAttribute('placeholder');
            if (p && /[⌘⌥⌃⇧↩]/.test(p)) {
                node.setAttribute('placeholder', formatShortcutText(p));
            }
        });
        document.querySelectorAll('.popover-hint-row span, .settings-label span').forEach((node) => {
            if (node.textContent && /[⌘⌥⌃⇧↩]/.test(node.textContent)) {
                node.textContent = formatShortcutText(node.textContent);
            }
        });
    }

    const state = {
        tabId: null,
        openTabs: [],
        filePath: null,
        baseDir: null,
        title: '未命名.md',
        dirty: false,
        theme: 'github',
        followSystemAppearance: false,
        preferredLightTheme: 'github',
        preferredDarkTheme: 'carbon',
        startupBehavior: 'restore',
        restoreSession: true,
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
        sidebarOpen: true,
        defaultReadOnly: false,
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
        initialPrefsApplied: false,
        wsSearchRequestId: 0,
        translationConfig: {
            hasApiKey: false,
            maskedApiKey: '',
            baseURL: 'https://api.deepseek.com',
            model: '',
            cachedModels: [],
            targetLang: 'auto',
            style: 'technical',
            customPrompt: '',
            translateTables: true,
            cacheCount: 0,
            sessionTokens: 0,
            sessionUnits: 0
        },
        askConfig: {
            reuseTranslationKey: true,
            hasOwnApiKey: false,
            maskedOwnApiKey: '',
            hasEffectiveApiKey: false,
            baseURL: 'https://api.deepseek.com',
            model: '',
            cachedModels: [],
            systemPrompt: '',
            includeContext: true
        },
        sidebarTab: 'files',
        workspaceName: null,
        workspaceRoot: null,
        workspaceTree: [],
        flatFiles: [],
        recentFiles: [],
        expandedDirs: new Set(),
        quickOpenIndex: 0
    };

    // DOM refs
    const el = {
        sidebar: document.getElementById('sidebar'),
        resizer: document.getElementById('sidebar-resizer'),
        tabs: document.querySelectorAll('.sidebar-tab'),
        paneFiles: document.getElementById('pane-files'),
        paneOutline: document.getElementById('pane-outline'),
        paneSearch: document.getElementById('pane-search'),
        workspaceName: document.getElementById('workspace-name'),
        fileFilter: document.getElementById('file-filter'),
        btnClearFilter: document.getElementById('btn-clear-filter'),
        fileTree: document.getElementById('file-tree'),
        recentSection: document.getElementById('recent-files-section'),
        recentList: document.getElementById('recent-files-list'),
        outlineList: document.getElementById('outline-list'),
        wsSearchInput: document.getElementById('workspace-search-input'),
        btnClearWsSearch: document.getElementById('btn-clear-ws-search'),
        btnWsCase: document.getElementById('btn-ws-case'),
        btnWsRegex: document.getElementById('btn-ws-regex'),
        wsSearchStatus: document.getElementById('ws-search-status'),
        wsSearchResults: document.getElementById('ws-search-results'),

        titlebar: document.getElementById('titlebar'),
        tabStrip: document.getElementById('tab-strip'),
        btnNewTab: document.getElementById('btn-new-tab'),
        readonlyPill: document.getElementById('readonly-pill'),

        editorScroller: document.getElementById('editor-scroller'),
        writeEl: document.getElementById('write'),
        sourceView: document.getElementById('source-view'),
        sourceGutter: document.getElementById('source-gutter'),
        sourceTextarea: document.getElementById('source-textarea'),

        findBar: document.getElementById('find-bar'),
        findInput: document.getElementById('find-input'),
        replaceRow: document.getElementById('replace-row'),
        replaceInput: document.getElementById('replace-input'),
        findCount: document.getElementById('find-count'),
        btnToggleReplace: document.getElementById('btn-toggle-replace'),
        btnFindCase: document.getElementById('btn-find-case'),
        btnFindRegex: document.getElementById('btn-find-regex'),

        btnToggleSidebar: document.getElementById('btn-toggle-sidebar'),
        btnSourceMode: document.getElementById('btn-source-mode'),
        btnReadonlyFooter: document.getElementById('btn-readonly-footer'),
        btnOpenSettings: document.getElementById('btn-open-settings'),
        btnBilingual: document.getElementById('btn-bilingual'),
        bilingualLabel: document.getElementById('bilingual-label'),
        btnReadonlyTop: document.getElementById('btn-readonly-top'),
        btnThemeToggle: document.getElementById('btn-theme-toggle'),
        btnFooterTheme: document.getElementById('btn-footer-theme'),
        btnFontSize: document.getElementById('btn-font-size'),
        fontSizeLabel: document.getElementById('font-size-label'),
        btnFooterFontDec: document.getElementById('btn-footer-font-dec'),
        btnFooterFontInc: document.getElementById('btn-footer-font-inc'),
        btnPageWidth: document.getElementById('btn-page-width'),
        pageWidthLabel: document.getElementById('page-width-label'),
        btnWordCount: document.getElementById('btn-word-count'),
        btnQuickOpen: document.getElementById('btn-quick-open'),
        btnOpenFolder: document.getElementById('btn-open-folder'),
        btnNewFile: document.getElementById('btn-new-file'),
        btnRefreshTree: document.getElementById('btn-refresh-tree'),
        chipFocus: document.getElementById('chip-focus'),
        chipTypewriter: document.getElementById('chip-typewriter'),
        statusToast: document.getElementById('status-toast'),

        fontSizePopover: document.getElementById('font-size-popover'),
        fontSizeReadout: document.getElementById('font-size-readout'),
        fontSizeSlider: document.getElementById('font-size-slider'),
        btnFontReset: document.getElementById('btn-font-reset'),
        widthPopover: document.getElementById('width-popover'),
        widthReadout: document.getElementById('width-readout'),
        widthSlider: document.getElementById('width-slider'),
        wordCountPopover: document.getElementById('word-count-popover'),
        themePopover: document.getElementById('theme-popover'),
        popoverFollowSystem: document.getElementById('popover-follow-system'),
        zoomLabel: document.getElementById('zoom-label'),

        quickOpenOverlay: document.getElementById('quick-open-overlay'),
        quickOpenInput: document.getElementById('quick-open-input'),
        quickOpenList: document.getElementById('quick-open-list'),
        lightboxOverlay: document.getElementById('lightbox-overlay'),
        lightboxStage: document.getElementById('lightbox-stage'),
        lightboxCaption: document.getElementById('lightbox-caption'),
        lbZoomLabel: document.getElementById('lb-zoom-label'),
        lbSvgActions: document.getElementById('lb-svg-actions'),
        contextMenu: document.getElementById('context-menu'),
        dropOverlay: document.getElementById('drop-overlay')
    };

    let toastTimer = null;
    function showToast(msg) {
        el.statusToast.textContent = localizePlatformUI(msg);
        el.statusToast.classList.add('is-visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            el.statusToast.classList.remove('is-visible');
        }, 2200);
    }

    function resolveAssetUrl(src) {
        if (!src) return '';
        const trimmed = src.trim();
        if (/^(https?:|data:|blob:|juicemd-local:)/i.test(trimmed)) return trimmed;
        const base = state.baseDir || state.workspaceRoot || '';
        const params = new URLSearchParams({ src: trimmed, base });
        return 'juicemd-local://asset?' + params.toString();
    }

    // Initialize Typora Editor
    let contentSyncTimer = null;
    const editor = new global.TyporaEditor({
        writeEl: el.writeEl,
        scrollerEl: el.editorScroller,
        sourceViewEl: el.sourceView,
        sourceTextarea: el.sourceTextarea,
        sourceGutter: el.sourceGutter,
        resolveAssetUrl,
        onToast: showToast,
        onCopyText: (text) => sendToNative('copyText', { text }),
        onOpenLightbox: (item) => openLightbox(item),
        onCopyDiagramSvg: (svgEl) => copyDiagramSvg(svgEl),
        onPasteImage: (payload) => sendToNative('savePastedImage', payload),
        onOpenLink: (href) => {
            sendToNative('openLink', { href, baseDir: state.baseDir || '' });
        },
        onOutlineChange: (outline) => {
            renderOutline(outline);
        },
        onBlockRendered: (idx) => {
            if (bilingual) bilingual.refreshBlock(idx);
        },
        onDocumentRendered: () => {
            if (bilingual && bilingual.enabled) bilingual.rebuildAll();
        },
        onChange: (markdown, isDirty) => {
            updateStats(markdown);
            if (isDirty) {
                setDirty(true);
                clearTimeout(contentSyncTimer);
                contentSyncTimer = setTimeout(() => {
                    sendToNative('contentChanged', { content: markdown });
                }, 150);
            }
        }
    });

    // Initialize Immersive Bilingual Reading Manager
    const bilingual = global.BilingualManager ? new global.BilingualManager({
        editor,
        writeEl: el.writeEl,
        scrollerEl: el.editorScroller,
        sendToNative,
        resolveAssetUrl,
        onToast: showToast,
        onNeedApiKey: () => openSettings('translation'),
        onStateChange: (enabled, loading) => {
            if (el.btnBilingual) el.btnBilingual.classList.toggle('is-active', enabled);
            if (el.bilingualLabel) {
                el.bilingualLabel.textContent = enabled ? (loading ? '翻译中…' : '双语中') : '双语';
            }
        }
    }) : null;

    // Initialize Floating Text Selection Toolbar
    const selectionToolbar = global.SelectionToolbar ? new global.SelectionToolbar({
        toolbarEl: document.getElementById('selection-toolbar'),
        editor,
        writeEl: el.writeEl,
        sourceTextarea: el.sourceTextarea,
        sendToNative,
        onToast: showToast,
        onNeedApiKey: () => openSettings('translation'),
        onNeedAskSettings: () => openSettings('ask'),
        getDefaultTargetLang: () => (state.translationConfig && state.translationConfig.targetLang) || 'auto',
        getAskModelLabel: () => (state.askConfig && state.askConfig.model) || '未选模型',
        getDocTitle: () => state.title || '',
        onFindText: (query) => {
            openFindBar(false);
            el.findInput.value = query;
            runFind();
        }
    }) : null;

    // Right-click context menu on editor text selection
    el.writeEl.addEventListener('contextmenu', (e) => {
        if (!selectionToolbar) return;
        const target = selectionToolbar._captureSelection();
        if (!target) return;
        e.preventDefault();
        selectionToolbar.currentTarget = target;
        const items = [
            { label: formatShortcutText('翻译选中内容 (⌥T)'), onClick: () => selectionToolbar.triggerTranslateShortcut() },
            { label: formatShortcutText('AI 询问选中内容 (⌥A)'), onClick: () => selectionToolbar.triggerAskShortcut() },
            { sep: true },
            { label: '复制', onClick: () => selectionToolbar._executeAction('copy') }
        ];
        if (!editor.readOnly) {
            items.push({ label: '剪切', onClick: () => selectionToolbar._executeAction('cut') });
            items.push({ label: '粘贴替换', onClick: () => selectionToolbar._executeAction('paste') });
            items.push({ sep: true });
            items.push({ label: formatShortcutText('加粗 (⌘B)'), onClick: () => selectionToolbar._executeAction('bold') });
            items.push({ label: formatShortcutText('倾斜 (⌘I)'), onClick: () => selectionToolbar._executeAction('italic') });
            items.push({ label: formatShortcutText('下划线 (⌘U)'), onClick: () => selectionToolbar._executeAction('underline') });
            items.push({ label: formatShortcutText('中划线 (⌘⇧X)'), onClick: () => selectionToolbar._executeAction('strike') });
            items.push({ label: '清除格式', onClick: () => selectionToolbar._executeAction('clear') });
        }
        items.push({ sep: true });
        items.push({ label: '在文档中查找', onClick: () => selectionToolbar._executeAction('find') });
        showContextMenu(e.clientX, e.clientY, items);
    });

    function setDirty(dirty) {
        state.dirty = dirty;
        if (state.tabId) {
            const activeTab = state.openTabs.find(t => t.id === state.tabId);
            if (activeTab && activeTab.dirty !== dirty) {
                activeTab.dirty = dirty;
                renderTabBar();
            }
        }
    }

    // ==================== Browser-Style Document Tab Bar ====================
    let draggedTabId = null;

    function renderTabBar() {
        if (!el.tabStrip) return;
        el.tabStrip.innerHTML = '';

        state.openTabs.forEach((tab, idx) => {
            const tabEl = document.createElement('div');
            tabEl.className = 'doc-tab' + (tab.active ? ' is-active' : '') + (tab.dirty ? ' is-dirty' : '');
            tabEl.setAttribute('role', 'tab');
            tabEl.setAttribute('aria-selected', String(Boolean(tab.active)));
            tabEl.dataset.tabId = tab.id;
            tabEl.dataset.tabIndex = String(idx);
            tabEl.draggable = true;
            tabEl.title = tab.path || tab.title;

            tabEl.innerHTML = `
                <span class="doc-tab-icon">
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M3.5 2h6.2L13 5.3V14H3.5V2z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M9.5 2v3.5H13" stroke="currentColor" stroke-width="1.3"/></svg>
                </span>
                <span class="doc-tab-label-wrap">
                    <span class="doc-tab-title"></span>
                    ${tab.disambiguator ? '<span class="doc-tab-sub"></span>' : ''}
                </span>
                <span class="doc-tab-action">
                    ${tab.dirty ? '<span class="doc-tab-dirty" title="有未保存的更改"></span>' : ''}
                    <button type="button" class="doc-tab-close" title="${formatShortcutText('关闭标签页 (⌘W)')}" aria-label="关闭标签页">×</button>
                </span>
            `;

            tabEl.querySelector('.doc-tab-title').textContent = tab.title;
            if (tab.disambiguator) {
                tabEl.querySelector('.doc-tab-sub').textContent = tab.disambiguator;
            }

            // Click tab to switch
            tabEl.addEventListener('click', (e) => {
                if (e.target.closest('.doc-tab-close')) return;
                if (!tab.active) {
                    sendToNative('selectTab', { id: tab.id });
                }
            });

            // Middle-click closes tab (classic browser behavior)
            tabEl.addEventListener('auxclick', (e) => {
                if (e.button === 1) {
                    e.preventDefault();
                    sendToNative('closeTab', { id: tab.id });
                }
            });

            // Close button
            tabEl.querySelector('.doc-tab-close').addEventListener('click', (e) => {
                e.stopPropagation();
                sendToNative('closeTab', { id: tab.id });
            });

            // Right-click browser tab menu
            tabEl.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                showTabContextMenu(e.clientX, e.clientY, tab, idx);
            });

            // Drag-to-reorder tabs
            tabEl.addEventListener('dragstart', (e) => {
                draggedTabId = tab.id;
                tabEl.classList.add('is-dragging');
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/juicemd-tab', tab.id);
            });

            tabEl.addEventListener('dragend', () => {
                draggedTabId = null;
                el.tabStrip.querySelectorAll('.doc-tab').forEach(n => {
                    n.classList.remove('is-dragging', 'drag-over-left', 'drag-over-right');
                });
            });

            tabEl.addEventListener('dragover', (e) => {
                if (!draggedTabId || draggedTabId === tab.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const rect = tabEl.getBoundingClientRect();
                const isLeft = (e.clientX - rect.left) < rect.width / 2;
                tabEl.classList.toggle('drag-over-left', isLeft);
                tabEl.classList.toggle('drag-over-right', !isLeft);
            });

            tabEl.addEventListener('dragleave', () => {
                tabEl.classList.remove('drag-over-left', 'drag-over-right');
            });

            tabEl.addEventListener('drop', (e) => {
                if (!draggedTabId || draggedTabId === tab.id) return;
                e.preventDefault();
                e.stopPropagation();
                const rect = tabEl.getBoundingClientRect();
                const isLeft = (e.clientX - rect.left) < rect.width / 2;
                const fromIdx = state.openTabs.findIndex(t => t.id === draggedTabId);
                let toIndex = isLeft ? idx : idx + 1;
                if (fromIdx !== -1 && fromIdx < toIndex) toIndex -= 1;
                sendToNative('reorderTab', { id: draggedTabId, toIndex });
                draggedTabId = null;
            });

            el.tabStrip.appendChild(tabEl);

            if (tab.active) {
                requestAnimationFrame(() => {
                    tabEl.scrollIntoView({ inline: 'nearest', block: 'nearest' });
                });
            }
        });
    }

    function showTabContextMenu(x, y, tab, idx) {
        const items = [
            { label: '关闭标签页', onClick: () => sendToNative('closeTab', { id: tab.id }) }
        ];
        if (state.openTabs.length > 1) {
            items.push({ label: '关闭其他标签页', onClick: () => sendToNative('closeOtherTabs', { id: tab.id }) });
        }
        if (idx < state.openTabs.length - 1) {
            items.push({ label: '关闭右侧标签页', onClick: () => sendToNative('closeTabsToRight', { id: tab.id }) });
        }
        if (tab.path) {
            items.push({ sep: true });
            items.push({
                label: '复制文件路径',
                onClick: () => {
                    editor._copyText(tab.path);
                    showToast('已复制文件路径');
                }
            });
            items.push({ label: localizePlatformUI('在访达中显示'), onClick: () => sendToNative('revealInFinder', { path: tab.path }) });
        }
        showContextMenu(x, y, items);
    }

    if (el.btnNewTab) {
        el.btnNewTab.addEventListener('click', () => sendToNative('newTab'));
    }

    // Horizontal wheel scrolling across many tabs
    if (el.tabStrip) {
        el.tabStrip.addEventListener('wheel', (e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                el.tabStrip.scrollLeft += e.deltaY;
            }
        }, { passive: true });
    }

    function updateStats(markdown) {
        const stats = global.CarbonMarkdown.computeStats(markdown);
        el.btnWordCount.textContent = `${stats.words.toLocaleString()} 词`;
        document.getElementById('stat-words').textContent = stats.words.toLocaleString();
        document.getElementById('stat-chars').textContent = stats.charsWithSpaces.toLocaleString();
        document.getElementById('stat-chars-nospace').textContent = stats.charsNoSpaces.toLocaleString();
        document.getElementById('stat-lines').textContent = stats.lines.toLocaleString();
        document.getElementById('stat-paragraphs').textContent = stats.paragraphs.toLocaleString();
        document.getElementById('stat-readtime').textContent = `约 ${stats.readMinutes} 分钟`;
    }

    // ==================== Outline + Scroll-Spy ====================
    let scrollSpyLockUntil = 0;
    let lastOutlineSig = '';

    function renderOutline(outline) {
        const list = outline || [];
        const sig = list.map(h => `${h.level}:${h.id}:${h.blockIndex}:${h.text}`).join('\u0001');
        if (sig === lastOutlineSig && el.outlineList.children.length > 0) {
            return;
        }
        lastOutlineSig = sig;

        if (list.length === 0) {
            el.outlineList.innerHTML = '<div class="sidebar-empty">当前文档暂无标题<br>使用 <code># 标题</code> 自动生成大纲</div>';
            return;
        }
        el.outlineList.innerHTML = '';
        list.forEach((h) => {
            const item = document.createElement('div');
            item.className = `outline-item level-${h.level}`;
            item.dataset.headingId = h.id;
            item.textContent = h.text || '(空标题)';
            item.title = h.text;
            item.addEventListener('mousedown', (e) => e.preventDefault());
            item.addEventListener('click', () => {
                scrollSpyLockUntil = Date.now() + 600;
                setActiveOutlineItem(h.id);
                editor.scrollToHeading(h.id, h.blockIndex);
            });
            el.outlineList.appendChild(item);
        });
        updateOutlineScrollSpy();
    }

    function setActiveOutlineItem(id) {
        el.outlineList.querySelectorAll('.outline-item').forEach(node => {
            const active = node.dataset.headingId === id;
            node.classList.toggle('is-active', active);
            if (active) {
                // Keep active outline item visible inside sidebar
                const parent = el.outlineList;
                const pRect = parent.getBoundingClientRect();
                const nRect = node.getBoundingClientRect();
                if (nRect.top < pRect.top || nRect.bottom > pRect.bottom) {
                    node.scrollIntoView({ block: 'nearest' });
                }
            }
        });
    }

    let scrollSpyRaf = null;
    function updateOutlineScrollSpy() {
        if (editor.sourceMode) return;
        if (Date.now() < scrollSpyLockUntil) return;
        const headings = Array.from(
            el.writeEl.querySelectorAll('h1[data-heading-id], h2[data-heading-id], h3[data-heading-id], h4[data-heading-id], h5[data-heading-id], h6[data-heading-id]')
        );
        if (headings.length === 0) return;
        const topEdge = el.editorScroller.getBoundingClientRect().top + 80;
        let currentId = headings[0].dataset.headingId;
        for (const h of headings) {
            if (h.getBoundingClientRect().top <= topEdge) {
                currentId = h.dataset.headingId;
            } else {
                break;
            }
        }
        setActiveOutlineItem(currentId);
    }

    let scrollSaveTimer = null;
    el.editorScroller.addEventListener('scroll', () => {
        clearTimeout(scrollSaveTimer);
        scrollSaveTimer = setTimeout(() => {
            sendToNative('scrollChanged', { scrollTop: el.editorScroller.scrollTop || 0 });
        }, 800);
        if (scrollSpyRaf) return;
        scrollSpyRaf = requestAnimationFrame(() => {
            scrollSpyRaf = null;
            updateOutlineScrollSpy();
        });
    });

    // ==================== Sidebar File Tree ====================
    function flattenFiles(nodes, out = []) {
        for (const node of nodes || []) {
            if (node.isDirectory) {
                flattenFiles(node.children || [], out);
            } else {
                out.push(node);
            }
        }
        return out;
    }

    function renderFileTree() {
        const filter = (el.fileFilter.value || '').trim().toLowerCase();
        el.btnClearFilter.classList.toggle('hidden', !filter);
        el.fileTree.innerHTML = '';

        if (!state.workspaceRoot) {
            el.workspaceName.textContent = '未打开文件夹';
            const empty = document.createElement('div');
            empty.className = 'sidebar-empty';
            empty.innerHTML = `
                <div>尚未打开工作区文件夹</div>
                <button type="button" class="sidebar-cta" id="cta-open-folder">打开文件夹...</button>
            `;
            el.fileTree.appendChild(empty);
            empty.querySelector('#cta-open-folder').addEventListener('click', () => sendToNative('openFolderDialog'));
            renderRecentFiles();
            return;
        }

        el.workspaceName.textContent = state.workspaceName || '文件夹';
        el.workspaceName.title = state.workspaceRoot;

        if (filter) {
            const matched = state.flatFiles.filter(f =>
                f.name.toLowerCase().includes(filter) || (f.relativePath || '').toLowerCase().includes(filter)
            );
            if (matched.length === 0) {
                el.fileTree.innerHTML = '<div class="sidebar-empty">未找到匹配的 Markdown 文件</div>';
            } else {
                matched.forEach(file => el.fileTree.appendChild(createFileRow(file, 0)));
            }
        } else if (state.workspaceTree.length === 0) {
            el.fileTree.innerHTML = '<div class="sidebar-empty">文件夹内暂无 Markdown 文件<br>点击上方 + 新建文档</div>';
        } else {
            renderTreeNodes(state.workspaceTree, el.fileTree, 0);
        }
        renderRecentFiles();
    }

    function renderTreeNodes(nodes, container, depth) {
        for (const node of nodes) {
            if (node.isDirectory) {
                const isExpanded = state.expandedDirs.has(node.path);
                const row = document.createElement('div');
                row.className = 'tree-row tree-dir';
                row.style.paddingLeft = (8 + depth * 14) + 'px';
                row.innerHTML = `
                    <span class="tree-chevron${isExpanded ? ' is-open' : ''}">▸</span>
                    <span class="tree-icon">
                        <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M1.5 3.5A1.5 1.5 0 013 2h3l1.5 1.5H13A1.5 1.5 0 0114.5 5v7.5A1.5 1.5 0 0113 14H3a1.5 1.5 0 01-1.5-1.5v-9z" stroke="currentColor" stroke-width="1.2"/></svg>
                    </span>
                    <span class="tree-label"></span>
                `;
                row.querySelector('.tree-label').textContent = node.name;
                row.addEventListener('click', () => {
                    if (state.expandedDirs.has(node.path)) state.expandedDirs.delete(node.path);
                    else state.expandedDirs.add(node.path);
                    renderFileTree();
                });
                row.addEventListener('contextmenu', (e) => {
                    e.preventDefault();
                    showFileContextMenu(e.clientX, e.clientY, node);
                });
                container.appendChild(row);
                if (isExpanded && node.children) {
                    renderTreeNodes(node.children, container, depth + 1);
                }
            } else {
                container.appendChild(createFileRow(node, depth));
            }
        }
    }

    function createFileRow(file, depth) {
        const row = document.createElement('div');
        const isActive = state.filePath && state.filePath === file.path;
        row.className = 'tree-row tree-file' + (isActive ? ' is-active' : '');
        row.style.paddingLeft = (12 + depth * 14) + 'px';
        row.title = file.path;

        const dotIdx = file.name.lastIndexOf('.');
        const base = dotIdx > 0 ? file.name.slice(0, dotIdx) : file.name;
        const ext = dotIdx > 0 ? file.name.slice(dotIdx) : '';

        row.innerHTML = `
            <span class="tree-icon">
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3.5 2h6.2L13 5.3V14H3.5V2z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M9.5 2v3.5H13" stroke="currentColor" stroke-width="1.2"/></svg>
            </span>
            <span class="tree-label"></span>
            <span class="tree-ext"></span>
        `;
        row.querySelector('.tree-label').textContent = base;
        row.querySelector('.tree-ext').textContent = ext;

        row.addEventListener('click', () => {
            sendToNative('openFile', { path: file.path });
        });
        row.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            showFileContextMenu(e.clientX, e.clientY, file);
        });
        return row;
    }

    function renderRecentFiles() {
        const recents = state.recentFiles || [];
        if (recents.length === 0) {
            el.recentSection.classList.add('hidden');
            return;
        }
        el.recentSection.classList.remove('hidden');
        el.recentList.innerHTML = '';
        recents.slice(0, 8).forEach(path => {
            const name = pathBasename(path);
            const row = document.createElement('div');
            row.className = 'tree-row' + (state.filePath === path ? ' is-active' : '');
            row.title = path;
            row.innerHTML = `<span class="tree-icon">◷</span><span class="tree-label"></span>`;
            row.querySelector('.tree-label').textContent = name;
            row.addEventListener('click', () => sendToNative('openFile', { path }));
            el.recentList.appendChild(row);
        });
    }

    // ==================== Context Menu ====================
    function hideContextMenu() {
        el.contextMenu.classList.add('hidden');
    }

    function showContextMenu(x, y, items) {
        el.contextMenu.innerHTML = '';
        items.forEach(item => {
            if (item.sep) {
                const sep = document.createElement('div');
                sep.className = 'ctx-sep';
                el.contextMenu.appendChild(sep);
                return;
            }
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ctx-item' + (item.danger ? ' is-danger' : '');
            btn.textContent = item.label;
            btn.addEventListener('click', () => {
                hideContextMenu();
                item.onClick();
            });
            el.contextMenu.appendChild(btn);
        });
        el.contextMenu.classList.remove('hidden');
        const rect = el.contextMenu.getBoundingClientRect();
        const left = Math.min(x, window.innerWidth - rect.width - 8);
        const top = Math.min(y, window.innerHeight - rect.height - 8);
        el.contextMenu.style.left = Math.max(6, left) + 'px';
        el.contextMenu.style.top = Math.max(6, top) + 'px';
    }

    function showFileContextMenu(x, y, node) {
        const items = [];
        if (node.isDirectory) {
            items.push({ label: '在此新建 Markdown 文件...', onClick: () => sendToNative('createFileInDir', { dir: node.path }) });
            items.push({ label: '新建子文件夹...', onClick: () => sendToNative('createFolderInDir', { dir: node.path }) });
            items.push({ sep: true });
        } else {
            items.push({ label: '打开', onClick: () => sendToNative('openFile', { path: node.path }) });
            items.push({ label: '重命名...', onClick: () => sendToNative('renameItem', { path: node.path }) });
            items.push({ sep: true });
        }
        items.push({ label: localizePlatformUI('在访达中显示'), onClick: () => sendToNative('revealInFinder', { path: node.path }) });
        items.push({ sep: true });
        items.push({ label: localizePlatformUI('移到废纸篓'), danger: true, onClick: () => sendToNative('trashItem', { path: node.path }) });
        showContextMenu(x, y, items);
    }

    // ==================== Theme & Zoom ====================
    const DARK_THEMES = new Set(['night', 'carbon']);

    function applyTheme(themeName, notifyNative = true, keepFollowSystem = false) {
        const valid = THEME_LABELS[themeName] ? themeName : 'github';
        state.theme = valid;
        document.documentElement.setAttribute('data-theme', valid);
        if (!keepFollowSystem && notifyNative) {
            state.followSystemAppearance = false;
            if (DARK_THEMES.has(valid)) state.preferredDarkTheme = valid;
            else state.preferredLightTheme = valid;
        }
        el.btnFooterTheme.textContent = state.followSystemAppearance
            ? ('自动 · ' + THEME_LABELS[valid])
            : THEME_LABELS[valid];
        document.querySelectorAll('.theme-card').forEach(c => {
            c.classList.toggle('is-active', c.dataset.themeChoice === valid);
        });
        if (el.popoverFollowSystem) {
            el.popoverFollowSystem.checked = Boolean(state.followSystemAppearance);
        }
        if (notifyNative) {
            sendToNative('themeChanged', { theme: valid, isDark: DARK_THEMES.has(valid) });
        }
    }

    function applyZoom(scale, notifyNative = true) {
        const px = Math.max(12, Math.min(28, Math.round((scale || 1.0) * 16)));
        const normalized = Math.round((px / 16) * 1000) / 1000;
        state.zoom = normalized;
        document.documentElement.style.setProperty('--zoom-scale', String(normalized));
        const pct = Math.round(normalized * 100);
        if (el.zoomLabel) el.zoomLabel.textContent = pct + '%';
        if (el.fontSizeLabel) el.fontSizeLabel.textContent = px + 'px';
        if (el.fontSizeReadout) el.fontSizeReadout.textContent = `${px} px (${pct}%)`;
        if (el.fontSizeSlider) el.fontSizeSlider.value = String(px);
        document.querySelectorAll('.font-preset-btn').forEach(btn => {
            btn.classList.toggle('is-active', Number(btn.dataset.fontPx) === px);
        });
        // Keep any currently open inline block textarea height synced after font change
        const activeTa = el.writeEl.querySelector('.md-block.is-active textarea');
        if (activeTa) {
            activeTa.style.height = 'auto';
            activeTa.style.height = Math.max(24, activeTa.scrollHeight) + 'px';
        }
        if (notifyNative) sendToNative('zoomChanged', { zoom: normalized });
    }

    function applyFontPx(px, notifyNative = true) {
        applyZoom(px / 16, notifyNative);
    }

    function stepFontPx(delta) {
        const curPx = Math.round((state.zoom || 1.0) * 16);
        applyFontPx(curPx + delta, true);
    }

    const WIDTH_PRESET_LABELS = {
        '720': '窄版',
        '860': '标准',
        '1120': '宽版',
        'full': '全宽'
    };
    const WIDTH_CYCLE = ['720', '860', '1120', 'full'];

    function applyPageWidth(rawValue, notifyNative = true) {
        let val = String(rawValue || '860').trim().toLowerCase();
        if (val === 'full' || val === '100%') {
            val = 'full';
            document.body.classList.add('page-width-full');
            document.documentElement.style.setProperty('--page-width', '100%');
            if (el.pageWidthLabel) el.pageWidthLabel.textContent = '全宽';
            if (el.widthReadout) el.widthReadout.textContent = '全宽 (100%)';
            if (el.widthSlider) el.widthSlider.value = '1800';
        } else {
            const num = Math.max(600, Math.min(1800, Math.round((parseInt(val, 10) || 860) / 10) * 10));
            val = String(num);
            document.body.classList.remove('page-width-full');
            document.documentElement.style.setProperty('--page-width', num + 'px');
            if (el.pageWidthLabel) el.pageWidthLabel.textContent = WIDTH_PRESET_LABELS[val] || `${num}px`;
            if (el.widthReadout) el.widthReadout.textContent = `${num} px`;
            if (el.widthSlider) el.widthSlider.value = val;
        }
        state.pageWidth = val;
        document.querySelectorAll('.width-preset-btn').forEach(btn => {
            btn.classList.toggle('is-active', btn.dataset.widthPreset === val);
        });
        if (notifyNative) {
            sendToNative('pageWidthChanged', { width: val });
        }
    }

    const BODY_FONT_PRESETS = {
        sans: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif',
        serif: '"Songti SC", "Noto Serif SC", Georgia, "Times New Roman", serif',
        kai: '"LXGW WenKai", "Kaiti SC", "STKaiti", "KaiTi", serif',
        mono: '"SF Mono", "JetBrains Mono", "Cascadia Code", Menlo, Consolas, monospace'
    };
    const CODE_FONT_PRESETS = {
        sfmono: '"SF Mono", "Cascadia Code", Menlo, Consolas, monospace',
        jetbrains: '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace',
        firacode: '"Fira Code", Consolas, "SF Mono", Menlo, monospace'
    };

    function applyTypographyAndCSS(p) {
        if (!p) return;
        const lh = Math.max(1.3, Math.min(2.3, Number(p.lineHeight) || 1.68));
        document.documentElement.style.setProperty('--line-height', String(Math.round(lh * 100) / 100));

        const tabSize = Number(p.tabSize) === 2 ? 2 : 4;
        document.documentElement.style.setProperty('--tab-size', String(tabSize));

        const bodyFontRaw = typeof p.bodyFont === 'string' ? p.bodyFont.trim() : '';
        if (!bodyFontRaw) {
            document.documentElement.style.removeProperty('--font-body');
            document.documentElement.style.removeProperty('--font-heading');
        } else {
            const resolvedBody = BODY_FONT_PRESETS[bodyFontRaw] || bodyFontRaw;
            document.documentElement.style.setProperty('--font-body', resolvedBody);
            document.documentElement.style.setProperty('--font-heading', resolvedBody);
        }

        const codeFontRaw = typeof p.codeFont === 'string' ? p.codeFont.trim() : '';
        if (!codeFontRaw) {
            document.documentElement.style.removeProperty('--font-mono');
        } else {
            const resolvedCode = CODE_FONT_PRESETS[codeFontRaw] || codeFontRaw;
            document.documentElement.style.setProperty('--font-mono', resolvedCode);
        }

        document.body.classList.toggle('hide-code-line-numbers', p.showCodeLineNumbers === false);
        document.body.classList.toggle('hide-status-stats', p.showStatusBarStats === false);
        document.body.classList.toggle('code-soft-wrap', Boolean(p.codeBlockWrap));

        const customCssEl = document.getElementById('juicemd-custom-css');
        if (customCssEl) {
            customCssEl.textContent = typeof p.customCSS === 'string' ? p.customCSS : '';
        }

        if (typeof editor.updateEditorSettings === 'function') {
            editor.updateEditorSettings({
                autoPairBrackets: p.autoPairBrackets !== false,
                tabSize,
                bulletMarker: ['-', '*', '+'].includes(p.bulletMarker) ? p.bulletMarker : '-',
                spellcheck: Boolean(p.spellcheck),
                defaultCodeLang: typeof p.defaultCodeLang === 'string' ? p.defaultCodeLang : '',
                softBreakAsBr: p.softBreakAsBr !== false,
                enableEmoji: p.enableEmoji !== false
            });
        }
    }

    // ==================== Sidebar Toggle & Resize ====================
    function setSidebarOpen(open, notifyNative = true) {
        state.sidebarOpen = open;
        document.body.classList.toggle('sidebar-open', open);
        el.btnToggleSidebar.classList.toggle('is-active', open);
        if (notifyNative) sendToNative('sidebarChanged', { open });
    }

    function setSidebarTab(tab) {
        state.sidebarTab = tab;
        el.tabs.forEach(t => {
            const active = t.dataset.tab === tab;
            t.classList.toggle('is-active', active);
            t.setAttribute('aria-selected', String(active));
        });
        el.paneFiles.classList.toggle('is-active', tab === 'files');
        el.paneOutline.classList.toggle('is-active', tab === 'outline');
        if (el.paneSearch) el.paneSearch.classList.toggle('is-active', tab === 'search');
        if (tab === 'search' && el.wsSearchInput) {
            setTimeout(() => el.wsSearchInput.focus(), 20);
        }
    }

    // ==================== Workspace Full-Text Search (⌘⇧F) ====================
    let wsSearchTimer = null;

    function triggerWorkspaceSearch(immediate = false) {
        clearTimeout(wsSearchTimer);
        if (!el.wsSearchInput) return;
        const query = el.wsSearchInput.value;
        if (el.btnClearWsSearch) {
            el.btnClearWsSearch.classList.toggle('hidden', !query);
        }
        const dispatch = () => {
            const reqId = String(++state.wsSearchRequestId);
            if (!query) {
                if (el.wsSearchStatus) el.wsSearchStatus.textContent = '输入关键词搜索当前文件夹内 Markdown 文档';
                if (el.wsSearchResults) el.wsSearchResults.innerHTML = '';
                return;
            }
            if (el.wsSearchStatus) el.wsSearchStatus.textContent = '正在搜索…';
            sendToNative('searchWorkspace', {
                requestId: reqId,
                query,
                caseSensitive: Boolean(el.btnWsCase && el.btnWsCase.classList.contains('is-active')),
                regex: Boolean(el.btnWsRegex && el.btnWsRegex.classList.contains('is-active'))
            });
        };
        if (immediate) dispatch();
        else wsSearchTimer = setTimeout(dispatch, 160);
    }

    function openWorkspaceSearch() {
        setSidebarOpen(true);
        setSidebarTab('search');
        const sel = window.getSelection ? String(window.getSelection() || '').trim() : '';
        if (sel && !sel.includes('\n') && sel.length <= 120 && el.wsSearchInput) {
            el.wsSearchInput.value = sel;
        }
        if (el.wsSearchInput) {
            el.wsSearchInput.focus();
            el.wsSearchInput.select();
            if (el.wsSearchInput.value) {
                triggerWorkspaceSearch(true);
            }
        }
    }

    function renderWorkspaceSearchResults(res) {
        if (!el.wsSearchResults || !el.wsSearchStatus) return;
        if (res.requestId && String(res.requestId) !== String(state.wsSearchRequestId)) return;

        if (res.error) {
            el.wsSearchStatus.textContent = res.error;
            el.wsSearchResults.innerHTML = `<div class="ws-search-empty">${global.CarbonMarkdown.escapeHtml(res.error)}</div>`;
            return;
        }
        if (!res.query) {
            el.wsSearchStatus.textContent = '输入关键词搜索当前文件夹内 Markdown 文档';
            el.wsSearchResults.innerHTML = '';
            return;
        }

        const results = Array.isArray(res.results) ? res.results : [];
        if (results.length === 0) {
            el.wsSearchStatus.textContent = '未找到匹配内容';
            if (!res.hasWorkspace) {
                el.wsSearchResults.innerHTML =
                    '<div class="ws-search-empty">未打开文件夹，仅检索了当前已保存标签页。<br>' +
                    '<button type="button" class="settings-sub-btn ws-search-open-folder-btn">打开文件夹…</button></div>';
                const btn = el.wsSearchResults.querySelector('.ws-search-open-folder-btn');
                if (btn) btn.addEventListener('click', () => sendToNative('openFolderDialog'));
            } else {
                el.wsSearchResults.innerHTML = '<div class="ws-search-empty">未在当前文件夹的 Markdown 文档中找到匹配内容</div>';
            }
            return;
        }

        const truncMark = res.truncated ? '+' : '';
        el.wsSearchStatus.textContent = `${res.totalMatches || 0}${truncMark} 处匹配（${res.totalFiles || results.length} 个文件）`;
        el.wsSearchResults.innerHTML = '';

        const esc = global.CarbonMarkdown.escapeHtml;
        const caseSens = Boolean(el.btnWsCase && el.btnWsCase.classList.contains('is-active'));
        const isRegex = Boolean(el.btnWsRegex && el.btnWsRegex.classList.contains('is-active'));

        for (const file of results) {
            const group = document.createElement('div');
            group.className = 'ws-search-file-group';

            const head = document.createElement('div');
            head.className = 'ws-search-file-head';
            head.title = file.relativePath || file.path || file.name;
            head.innerHTML = `<span class="ws-search-file-name">${esc(file.relativePath || file.name)}</span>` +
                `<span class="ws-search-file-badge">${(file.matches || []).length}</span>`;

            const listWrap = document.createElement('div');
            listWrap.className = 'ws-search-hits';
            head.addEventListener('click', () => {
                listWrap.classList.toggle('hidden');
            });

            for (const m of (file.matches || [])) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'ws-search-hit';
                const preview = String(m.preview || '');
                const start = Math.max(0, Math.min(preview.length, Number(m.matchStart) || 0));
                const len = Math.max(0, Math.min(preview.length - start, Number(m.matchLength) || 0));
                const before = preview.slice(0, start);
                const hit = preview.slice(start, start + len);
                const after = preview.slice(start + len);
                btn.innerHTML = `<span class="ws-search-line-num">${m.line}</span>` +
                    `<span class="ws-search-preview">${esc(before)}<mark class="ws-search-mark">${esc(hit)}</mark>${esc(after)}</span>`;
                btn.title = preview;
                btn.addEventListener('click', () => {
                    sendToNative('openFile', {
                        path: file.path,
                        line: m.line,
                        query: res.query,
                        caseSensitive: caseSens,
                        regex: isRegex
                    });
                });
                listWrap.appendChild(btn);
            }

            group.appendChild(head);
            group.appendChild(listWrap);
            el.wsSearchResults.appendChild(group);
        }
    }

    if (el.wsSearchInput) {
        el.wsSearchInput.addEventListener('input', () => triggerWorkspaceSearch(false));
        el.wsSearchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                triggerWorkspaceSearch(true);
            }
        });
    }
    if (el.btnClearWsSearch && el.wsSearchInput) {
        el.btnClearWsSearch.addEventListener('click', () => {
            el.wsSearchInput.value = '';
            triggerWorkspaceSearch(true);
            el.wsSearchInput.focus();
        });
    }
    if (el.btnWsCase) {
        el.btnWsCase.addEventListener('click', () => {
            el.btnWsCase.classList.toggle('is-active');
            triggerWorkspaceSearch(true);
        });
    }
    if (el.btnWsRegex) {
        el.btnWsRegex.addEventListener('click', () => {
            el.btnWsRegex.classList.toggle('is-active');
            triggerWorkspaceSearch(true);
        });
    }

    (function initResizer() {
        let dragging = false;
        el.resizer.addEventListener('mousedown', (e) => {
            e.preventDefault();
            dragging = true;
            el.resizer.classList.add('is-dragging');
        });
        window.addEventListener('mousemove', (e) => {
            if (!dragging) return;
            const w = Math.max(180, Math.min(460, e.clientX));
            document.documentElement.style.setProperty('--sidebar-width', w + 'px');
        });
        window.addEventListener('mouseup', () => {
            if (!dragging) return;
            dragging = false;
            el.resizer.classList.remove('is-dragging');
            const w = parseInt(getComputedStyle(el.sidebar).width, 10) || 260;
            sendToNative('sidebarWidthChanged', { width: w });
        });
    })();

    // ==================== Find & Replace UI ====================
    function openFindBar(showReplace = false) {
        el.findBar.classList.remove('hidden');
        el.replaceRow.classList.toggle('hidden', !showReplace);
        el.btnToggleReplace.textContent = showReplace ? '▾' : '▸';
        el.findInput.focus();
        el.findInput.select();
        runFind();
    }

    function closeFindBar() {
        el.findBar.classList.add('hidden');
        editor.clearFind();
        el.findCount.textContent = '0/0';
    }

    function runFind() {
        const res = editor.find(el.findInput.value, {
            caseSensitive: el.btnFindCase.classList.contains('is-active'),
            regex: el.btnFindRegex.classList.contains('is-active')
        });
        el.findCount.textContent = `${res.current}/${res.total}`;
    }

    el.findInput.addEventListener('input', runFind);
    el.findInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            const res = editor.findStep(e.shiftKey ? -1 : 1);
            el.findCount.textContent = `${res.current}/${res.total}`;
        } else if (e.key === 'Escape') {
            closeFindBar();
        }
    });
    el.btnToggleReplace.addEventListener('click', () => {
        const hidden = el.replaceRow.classList.toggle('hidden');
        el.btnToggleReplace.textContent = hidden ? '▸' : '▾';
    });
    el.btnFindCase.addEventListener('click', () => {
        el.btnFindCase.classList.toggle('is-active');
        runFind();
    });
    el.btnFindRegex.addEventListener('click', () => {
        el.btnFindRegex.classList.toggle('is-active');
        runFind();
    });
    document.getElementById('btn-find-prev').addEventListener('click', () => {
        const res = editor.findStep(-1);
        el.findCount.textContent = `${res.current}/${res.total}`;
    });
    document.getElementById('btn-find-next').addEventListener('click', () => {
        const res = editor.findStep(1);
        el.findCount.textContent = `${res.current}/${res.total}`;
    });
    document.getElementById('btn-find-close').addEventListener('click', closeFindBar);
    document.getElementById('btn-replace-one').addEventListener('click', () => {
        const res = editor.replaceCurrent(el.replaceInput.value);
        el.findCount.textContent = `${res.current}/${res.total}`;
    });
    document.getElementById('btn-replace-all').addEventListener('click', () => {
        const res = editor.replaceAll(el.replaceInput.value);
        el.findCount.textContent = `${res.current}/${res.total}`;
        showToast('已完成全部替换');
    });

    // ==================== Quick Open Modal ====================
    function getQuickOpenCandidates(query) {
        const q = (query || '').trim().toLowerCase();
        const seen = new Set();
        const all = [];
        for (const f of state.flatFiles) {
            seen.add(f.path);
            all.push({ name: f.name, path: f.path, sub: f.relativePath || f.path });
        }
        for (const p of state.recentFiles || []) {
            if (!seen.has(p)) {
                all.push({ name: pathBasename(p), path: p, sub: p });
            }
        }
        if (!q) return all.slice(0, 30);
        return all.filter(item =>
            item.name.toLowerCase().includes(q) || item.sub.toLowerCase().includes(q)
        ).slice(0, 30);
    }

    function renderQuickOpenList() {
        const items = getQuickOpenCandidates(el.quickOpenInput.value);
        state.quickOpenIndex = Math.min(state.quickOpenIndex, Math.max(0, items.length - 1));
        el.quickOpenList.innerHTML = '';
        if (items.length === 0) {
            el.quickOpenList.innerHTML = `<div class="sidebar-empty">${formatShortcutText('无匹配文件 — 按 ⌥⌘O 打开一个文件夹')}</div>`;
            return;
        }
        items.forEach((item, idx) => {
            const row = document.createElement('div');
            row.className = 'qo-item' + (idx === state.quickOpenIndex ? ' is-selected' : '');
            row.innerHTML = `<span class="qo-name"></span><span class="qo-path"></span>`;
            row.querySelector('.qo-name').textContent = item.name;
            row.querySelector('.qo-path').textContent = item.sub;
            row.addEventListener('click', () => {
                closeQuickOpen();
                sendToNative('openFile', { path: item.path });
            });
            el.quickOpenList.appendChild(row);
        });
    }

    function openQuickOpen() {
        el.quickOpenOverlay.classList.remove('hidden');
        el.quickOpenInput.value = '';
        state.quickOpenIndex = 0;
        renderQuickOpenList();
        el.quickOpenInput.focus();
    }

    function closeQuickOpen() {
        el.quickOpenOverlay.classList.add('hidden');
    }

    el.quickOpenInput.addEventListener('input', () => {
        state.quickOpenIndex = 0;
        renderQuickOpenList();
    });
    el.quickOpenInput.addEventListener('keydown', (e) => {
        const items = getQuickOpenCandidates(el.quickOpenInput.value);
        if (e.key === 'Escape') {
            closeQuickOpen();
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            state.quickOpenIndex = (state.quickOpenIndex + 1) % Math.max(1, items.length);
            renderQuickOpenList();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            state.quickOpenIndex = (state.quickOpenIndex - 1 + Math.max(1, items.length)) % Math.max(1, items.length);
            renderQuickOpenList();
        } else if (e.key === 'Enter' && items[state.quickOpenIndex]) {
            e.preventDefault();
            const chosen = items[state.quickOpenIndex];
            closeQuickOpen();
            sendToNative('openFile', { path: chosen.path });
        }
    });
    el.quickOpenOverlay.addEventListener('click', (e) => {
        if (e.target === el.quickOpenOverlay) closeQuickOpen();
    });

    // ==================== Popovers & Button Bindings ====================
    function closePopovers(except) {
        if (except !== el.wordCountPopover) el.wordCountPopover.classList.add('hidden');
        if (except !== el.themePopover) el.themePopover.classList.add('hidden');
        if (el.widthPopover && except !== el.widthPopover) el.widthPopover.classList.add('hidden');
        if (el.fontSizePopover && except !== el.fontSizePopover) el.fontSizePopover.classList.add('hidden');
        hideContextMenu();
    }

    document.addEventListener('click', (e) => {
        if (!e.target.closest('.popover, #btn-word-count, #btn-theme-toggle, #btn-footer-theme, #btn-page-width, #btn-font-size')) {
            closePopovers();
        }
        if (!e.target.closest('#context-menu')) {
            hideContextMenu();
        }
    });

    el.tabs.forEach(tab => tab.addEventListener('click', () => setSidebarTab(tab.dataset.tab)));
    el.fileFilter.addEventListener('input', renderFileTree);
    el.btnClearFilter.addEventListener('click', () => { el.fileFilter.value = ''; renderFileTree(); });

    el.btnToggleSidebar.addEventListener('click', () => setSidebarOpen(!state.sidebarOpen));
    el.btnSourceMode.addEventListener('click', () => toggleSourceMode());
    el.btnReadonlyFooter.addEventListener('click', () => toggleReadOnly());
    el.btnReadonlyTop.addEventListener('click', () => toggleReadOnly());
    el.btnQuickOpen.addEventListener('click', openQuickOpen);
    el.btnOpenFolder.addEventListener('click', () => sendToNative('openFolderDialog'));
    el.btnNewFile.addEventListener('click', () => sendToNative('createFileInDir', { dir: state.workspaceRoot || '' }));
    el.btnRefreshTree.addEventListener('click', () => sendToNative('refreshWorkspace'));

    el.btnWordCount.addEventListener('click', (e) => {
        e.stopPropagation();
        closePopovers(el.wordCountPopover);
        el.wordCountPopover.classList.toggle('hidden');
    });

    function toggleThemePopover(fromBottom) {
        return (e) => {
            e.stopPropagation();
            closePopovers(el.themePopover);
            el.themePopover.classList.toggle('anchor-bottom', Boolean(fromBottom));
            el.themePopover.classList.toggle('hidden');
        };
    }
    el.btnThemeToggle.addEventListener('click', toggleThemePopover(false));
    el.btnFooterTheme.addEventListener('click', toggleThemePopover(true));

    if (el.btnFooterFontDec) {
        el.btnFooterFontDec.addEventListener('click', (e) => {
            e.stopPropagation();
            stepFontPx(-1);
        });
    }
    if (el.btnFooterFontInc) {
        el.btnFooterFontInc.addEventListener('click', (e) => {
            e.stopPropagation();
            stepFontPx(1);
        });
    }
    if (el.btnFontSize && el.fontSizePopover) {
        el.btnFontSize.addEventListener('click', (e) => {
            e.stopPropagation();
            closePopovers(el.fontSizePopover);
            el.fontSizePopover.classList.toggle('hidden');
        });
        el.btnFontSize.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            applyFontPx(16, true);
            showToast('字体大小已重置为 16px');
        });
    }
    document.querySelectorAll('.font-preset-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            applyFontPx(Number(btn.dataset.fontPx), true);
        });
    });
    if (el.btnFontReset) {
        el.btnFontReset.addEventListener('click', () => {
            applyFontPx(16, true);
            showToast('字体大小已重置为 16px');
        });
    }
    if (el.fontSizeSlider) {
        let fontSaveTimer = null;
        el.fontSizeSlider.addEventListener('input', () => {
            applyFontPx(Number(el.fontSizeSlider.value), false);
            clearTimeout(fontSaveTimer);
            fontSaveTimer = setTimeout(() => {
                sendToNative('zoomChanged', { zoom: state.zoom });
            }, 150);
        });
    }

    // Cmd (macOS) / Ctrl (Windows) + Wheel quick font zoom
    let wheelZoomCooldown = 0;
    document.addEventListener('wheel', (e) => {
        const zoomMod = IS_WIN ? e.ctrlKey : e.metaKey;
        if (!zoomMod || Math.abs(e.deltaY) < 4) return;
        e.preventDefault();
        const now = Date.now();
        if (now - wheelZoomCooldown < 80) return;
        wheelZoomCooldown = now;
        stepFontPx(e.deltaY < 0 ? 1 : -1);
    }, { passive: false });

    if (el.btnPageWidth && el.widthPopover) {
        el.btnPageWidth.addEventListener('click', (e) => {
            e.stopPropagation();
            closePopovers(el.widthPopover);
            el.widthPopover.classList.toggle('hidden');
        });
        // Right-click on the bottom-right width button cycles presets immediately (窄版 → 标准 → 宽版 → 全宽)
        el.btnPageWidth.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const curIdx = WIDTH_CYCLE.indexOf(state.pageWidth);
            const next = WIDTH_CYCLE[(curIdx + 1) % WIDTH_CYCLE.length];
            applyPageWidth(next, true);
            showToast('页面宽度：' + (WIDTH_PRESET_LABELS[next] || next));
        });
    }

    document.querySelectorAll('.width-preset-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            applyPageWidth(btn.dataset.widthPreset, true);
        });
    });

    if (el.widthSlider) {
        let widthSaveTimer = null;
        el.widthSlider.addEventListener('pointerdown', () => {
            document.body.classList.add('is-resizing-width');
        });
        window.addEventListener('pointerup', () => {
            document.body.classList.remove('is-resizing-width');
        });
        el.widthSlider.addEventListener('input', () => {
            applyPageWidth(el.widthSlider.value, false);
            clearTimeout(widthSaveTimer);
            widthSaveTimer = setTimeout(() => {
                sendToNative('pageWidthChanged', { width: state.pageWidth });
            }, 150);
        });
    }

    document.querySelectorAll('.theme-card').forEach(card => {
        card.addEventListener('click', () => {
            applyTheme(card.dataset.themeChoice);
            el.themePopover.classList.add('hidden');
        });
    });

    if (el.popoverFollowSystem) {
        el.popoverFollowSystem.addEventListener('change', () => {
            state.followSystemAppearance = el.popoverFollowSystem.checked;
            sendToNative('themeChanged', { followSystem: state.followSystemAppearance });
        });
    }

    // ==================== Interactive Media Lightbox & SVG/PNG Export ====================
    const lbState = {
        scale: 1,
        panX: 0,
        panY: 0,
        activeSvgEl: null,
        wrapEl: null,
        isDragging: false,
        dragStartX: 0,
        dragStartY: 0,
        basePanX: 0,
        basePanY: 0
    };

    function serializeStandaloneSvg(svgEl) {
        if (!svgEl) return '';
        const clone = svgEl.cloneNode(true);
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        const cs = getComputedStyle(document.documentElement);
        const cssVar = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback;
        const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style');
        styleEl.textContent = `
            .cm-subgraph { fill: ${cssVar('--bg-color', '#fff')}; fill-opacity: 0.6; stroke: ${cssVar('--border-color', '#d0d7de')}; stroke-width: 1.4; stroke-dasharray: 5,4; }
            .cm-subgraph-title { fill: ${cssVar('--muted-color', '#6e7781')}; font-family: ${cssVar('--font-ui', 'sans-serif')}; font-size: 11.5px; font-weight: 600; }
            .cm-node { fill: ${cssVar('--bg-color', '#fff')}; stroke: ${cssVar('--accent-color', '#2f6feb')}; stroke-width: 1.6; }
            .cm-node-inner-line { stroke: ${cssVar('--accent-color', '#2f6feb')}; stroke-width: 1.1; opacity: 0.7; }
            .cm-node-diamond { fill: ${cssVar('--accent-soft', 'rgba(47,111,235,0.12)')}; }
            .cm-node-text { fill: ${cssVar('--text-color', '#1f2328')}; font-family: ${cssVar('--font-ui', 'sans-serif')}; font-size: 13px; font-weight: 500; }
            .cm-edge { stroke: ${cssVar('--muted-color', '#6e7781')}; }
            .cm-arrow-head { fill: ${cssVar('--muted-color', '#6e7781')}; }
            .cm-lifeline { stroke: ${cssVar('--border-color', '#d0d7de')}; stroke-width: 1.4; }
            .cm-edge-label-bg { fill: ${cssVar('--bg-color', '#fff')}; }
            .cm-edge-label { fill: ${cssVar('--muted-color', '#6e7781')}; font-family: ${cssVar('--font-ui', 'sans-serif')}; font-size: 11.5px; }
            .cm-note { fill: ${cssVar('--accent-soft', '#e8f1ff')}; stroke: ${cssVar('--accent-color', '#2f6feb')}; stroke-width: 1.1; }
            .cm-note-text { fill: ${cssVar('--text-color', '#1f2328')}; font-family: ${cssVar('--font-ui', 'sans-serif')}; font-size: 11.5px; }
            .cm-seq-frame { fill: none; stroke: ${cssVar('--border-color', '#d0d7de')}; stroke-width: 1.3; }
            .cm-seq-frame-tag { fill: ${cssVar('--sidebar-active', '#eef1f4')}; stroke: ${cssVar('--border-color', '#d0d7de')}; stroke-width: 1; }
            .cm-seq-frame-label { fill: ${cssVar('--text-color', '#1f2328')}; font-family: ${cssVar('--font-ui', 'sans-serif')}; font-size: 10.5px; font-weight: 600; }
            .cm-seq-frame-div { stroke: ${cssVar('--border-color', '#d0d7de')}; stroke-width: 1.1; }
            .cm-diagram-title { fill: ${cssVar('--heading-color', '#1f2328')}; font-family: ${cssVar('--font-ui', 'sans-serif')}; font-size: 14px; font-weight: 600; }
            .cm-pie-slice { stroke: ${cssVar('--bg-color', '#fff')}; stroke-width: 1.5; }
            .cm-pie-pct { fill: #ffffff; font-family: ${cssVar('--font-ui', 'sans-serif')}; font-size: 11.5px; font-weight: 600; }
            .cm-legend-text { fill: ${cssVar('--text-color', '#1f2328')}; font-family: ${cssVar('--font-ui', 'sans-serif')}; font-size: 12px; }
            .cm-state-start { fill: ${cssVar('--accent-color', '#2f6feb')}; }
            .cm-state-end-outer { fill: ${cssVar('--bg-color', '#fff')}; stroke: ${cssVar('--accent-color', '#2f6feb')}; stroke-width: 1.8; }
            .cm-class-title { fill: ${cssVar('--heading-color', '#1f2328')}; font-family: ${cssVar('--font-ui', 'sans-serif')}; font-size: 13px; font-weight: 700; }
            .cm-class-member { fill: ${cssVar('--text-color', '#1f2328')}; font-family: ${cssVar('--font-mono', 'monospace')}; font-size: 11.5px; }
            .cm-gantt-grid { stroke: ${cssVar('--border-color', '#d0d7de')}; stroke-width: 1; stroke-dasharray: 3,3; }
            .cm-gantt-row { fill: transparent; }
            .cm-gantt-row.is-alt { fill: ${cssVar('--sidebar-active', '#f6f8fa')}; fill-opacity: 0.4; }
            .cm-gantt-label { fill: ${cssVar('--text-color', '#1f2328')}; font-family: ${cssVar('--font-ui', 'sans-serif')}; font-size: 12px; }
            .cm-gantt-bar { fill: ${cssVar('--accent-color', '#2f6feb')}; }
            .cm-gantt-done { fill: #10b981; }
            .cm-gantt-active { fill: #3b82f6; }
            .cm-gantt-crit { fill: #ef4444; }
            .cm-gantt-milestone { fill: #f59e0b; }
        `;
        clone.insertBefore(styleEl, clone.firstChild);
        return new XMLSerializer().serializeToString(clone);
    }

    function copyDiagramSvg(svgEl) {
        const xml = serializeStandaloneSvg(svgEl);
        if (!xml) return;
        sendToNative('copyText', { text: xml });
        showToast('图表 SVG 已复制到剪贴板');
    }

    function exportDiagramSvg(svgEl) {
        const xml = serializeStandaloneSvg(svgEl);
        if (!xml) return;
        const stem = (state.title || 'diagram').replace(/\.[^.]+$/, '');
        sendToNative('saveExportedFile', {
            format: 'svg',
            suggestedName: `${stem}-diagram.svg`,
            content: xml
        });
    }

    function exportDiagramPng(svgEl) {
        const xml = serializeStandaloneSvg(svgEl);
        if (!xml) return;
        const w = Number(svgEl.getAttribute('width')) || svgEl.getBoundingClientRect().width || 800;
        const h = Number(svgEl.getAttribute('height')) || svgEl.getBoundingClientRect().height || 500;
        const pad = 20;
        const scale = 2;
        const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = Math.ceil((w + pad * 2) * scale);
                canvas.height = Math.ceil((h + pad * 2) * scale);
                const ctx = canvas.getContext('2d');
                const bg = getComputedStyle(document.documentElement).getPropertyValue('--code-bg').trim() || '#ffffff';
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.scale(scale, scale);
                ctx.drawImage(img, pad, pad, w, h);
                const base64 = canvas.toDataURL('image/png').split(',')[1] || '';
                const stem = (state.title || 'diagram').replace(/\.[^.]+$/, '');
                sendToNative('saveExportedFile', {
                    format: 'png',
                    suggestedName: `${stem}-diagram.png`,
                    base64
                });
            } catch (err) {
                showToast('导出 PNG 失败');
            } finally {
                URL.revokeObjectURL(url);
            }
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            showToast('导出 PNG 失败');
        };
        img.src = url;
    }

    function applyLightboxTransform() {
        if (lbState.wrapEl) {
            lbState.wrapEl.style.transform = `translate(${lbState.panX}px, ${lbState.panY}px) scale(${lbState.scale})`;
        }
        if (el.lbZoomLabel) {
            el.lbZoomLabel.textContent = Math.round(lbState.scale * 100) + '%';
        }
    }

    function setLightboxScale(nextScale) {
        lbState.scale = Math.max(0.25, Math.min(6.0, Math.round(nextScale * 100) / 100));
        applyLightboxTransform();
    }

    function resetLightboxView() {
        lbState.scale = 1;
        lbState.panX = 0;
        lbState.panY = 0;
        applyLightboxTransform();
    }

    function openLightbox(item) {
        if (!el.lightboxOverlay || !el.lightboxStage || !item) return;
        closePopovers();
        if (selectionToolbar) selectionToolbar.hide();

        el.lightboxStage.innerHTML = '';
        const wrap = document.createElement('div');
        wrap.className = 'lightbox-content-wrap';

        if (item.type === 'svg' && item.svgEl) {
            const cloned = item.svgEl.cloneNode(true);
            cloned.removeAttribute('class');
            cloned.setAttribute('class', 'carbon-mermaid-svg');
            wrap.appendChild(cloned);
            lbState.activeSvgEl = item.svgEl;
            if (el.lbSvgActions) el.lbSvgActions.classList.remove('hidden');
        } else {
            const img = document.createElement('img');
            img.src = item.src || '';
            img.alt = item.alt || '';
            wrap.appendChild(img);
            lbState.activeSvgEl = null;
            if (el.lbSvgActions) el.lbSvgActions.classList.add('hidden');
        }

        el.lightboxStage.appendChild(wrap);
        lbState.wrapEl = wrap;
        if (el.lightboxCaption) el.lightboxCaption.textContent = item.title || item.alt || '预览';
        resetLightboxView();
        el.lightboxOverlay.classList.remove('hidden');
    }

    function closeLightbox() {
        if (!el.lightboxOverlay || el.lightboxOverlay.classList.contains('hidden')) return;
        el.lightboxOverlay.classList.add('hidden');
        if (el.lightboxStage) el.lightboxStage.innerHTML = '';
        lbState.wrapEl = null;
        lbState.activeSvgEl = null;
        lbState.isDragging = false;
    }

    if (el.lightboxStage) {
        el.lightboxStage.addEventListener('wheel', (e) => {
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.12 : 0.89;
            setLightboxScale(lbState.scale * factor);
        }, { passive: false });

        el.lightboxStage.addEventListener('mousedown', (e) => {
            if (e.target === el.lightboxStage && e.detail === 1) {
                // Allow dragging anywhere or clicking stage outside content to close on pure click
            }
            if (e.button !== 0) return;
            lbState.isDragging = true;
            lbState.dragStartX = e.clientX;
            lbState.dragStartY = e.clientY;
            lbState.basePanX = lbState.panX;
            lbState.basePanY = lbState.panY;
            el.lightboxStage.classList.add('is-panning');
        });

        window.addEventListener('mousemove', (e) => {
            if (!lbState.isDragging) return;
            lbState.panX = lbState.basePanX + (e.clientX - lbState.dragStartX);
            lbState.panY = lbState.basePanY + (e.clientY - lbState.dragStartY);
            applyLightboxTransform();
        });

        window.addEventListener('mouseup', (e) => {
            if (!lbState.isDragging) return;
            const moved = Math.hypot(e.clientX - lbState.dragStartX, e.clientY - lbState.dragStartY);
            lbState.isDragging = false;
            el.lightboxStage.classList.remove('is-panning');
            if (moved < 4 && e.target === el.lightboxStage) {
                closeLightbox();
            }
        });

        el.lightboxStage.addEventListener('dblclick', () => {
            if (Math.abs(lbState.scale - 1) < 0.05) setLightboxScale(1.75);
            else resetLightboxView();
        });
    }

    const btnLbClose = document.getElementById('btn-lightbox-close');
    if (btnLbClose) btnLbClose.addEventListener('click', closeLightbox);
    const btnLbZoomIn = document.getElementById('btn-lb-zoom-in');
    if (btnLbZoomIn) btnLbZoomIn.addEventListener('click', () => setLightboxScale(lbState.scale * 1.2));
    const btnLbZoomOut = document.getElementById('btn-lb-zoom-out');
    if (btnLbZoomOut) btnLbZoomOut.addEventListener('click', () => setLightboxScale(lbState.scale / 1.2));
    const btnLbFit = document.getElementById('btn-lb-fit');
    if (btnLbFit) btnLbFit.addEventListener('click', resetLightboxView);
    const btnLbActual = document.getElementById('btn-lb-actual');
    if (btnLbActual) btnLbActual.addEventListener('click', () => {
        lbState.panX = 0;
        lbState.panY = 0;
        setLightboxScale(1.5);
    });
    const btnLbCopySvg = document.getElementById('btn-lb-copy-svg');
    if (btnLbCopySvg) btnLbCopySvg.addEventListener('click', () => copyDiagramSvg(lbState.activeSvgEl));
    const btnLbExportSvg = document.getElementById('btn-lb-export-svg');
    if (btnLbExportSvg) btnLbExportSvg.addEventListener('click', () => exportDiagramSvg(lbState.activeSvgEl));
    const btnLbExportPng = document.getElementById('btn-lb-export-png');
    if (btnLbExportPng) btnLbExportPng.addEventListener('click', () => exportDiagramPng(lbState.activeSvgEl));

    document.getElementById('btn-zoom-in').addEventListener('click', () => stepFontPx(1));
    document.getElementById('btn-zoom-out').addEventListener('click', () => stepFontPx(-1));

    el.chipFocus.addEventListener('click', () => toggleFocusMode());
    el.chipTypewriter.addEventListener('click', () => toggleTypewriterMode());

    // Windows Titlebar Hamburger Menu Button
    const btnWinMenu = document.getElementById('btn-win-menu');
    if (btnWinMenu) {
        btnWinMenu.addEventListener('click', (e) => {
            e.stopPropagation();
            const rect = btnWinMenu.getBoundingClientRect();
            sendToNative('popupAppMenu', {
                x: Math.round(rect.left),
                y: Math.round(rect.bottom + 2)
            });
        });
    }

    // Native Window Drag on unified titlebar & sidebar top bar (macOS; Windows uses CSS -webkit-app-region)
    if (!IS_WIN) {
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

    // ==================== Unified App Settings Modal (⌘,) ====================
    const settingsOverlay = document.getElementById('settings-overlay');
    const settingsNavBtns = document.querySelectorAll('.settings-nav-btn');

    // General tab refs
    const setStartupBehavior = document.getElementById('set-startup-behavior');
    const setSidebarOpenEl = document.getElementById('set-sidebar-open');
    const setDefaultExt = document.getElementById('set-default-ext');
    const setAutoSave = document.getElementById('set-auto-save');
    const setAutoSaveDelayRow = document.getElementById('set-autosave-delay-row');
    const setAutoSaveDelay = document.getElementById('set-auto-save-delay');
    const setLineEnding = document.getElementById('set-line-ending');
    const setExternalChange = document.getElementById('set-external-change');
    const btnExportConfig = document.getElementById('btn-export-config');
    const btnImportConfig = document.getElementById('btn-import-config');
    const btnOpenDataDir = document.getElementById('btn-open-data-dir');
    const btnOpenShortcuts = document.getElementById('btn-open-shortcuts');
    const btnResetPrefs = document.getElementById('btn-reset-prefs');
    const btnCheckUpdates = document.getElementById('btn-check-updates');
    const setUpdateStatus = document.getElementById('set-update-status');
    const btnDownloadUpdate = document.getElementById('btn-download-update');

    // Appearance & Typography tab refs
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
    const setCustomCSS = document.getElementById('set-custom-css');
    const btnClearCustomCSS = document.getElementById('btn-clear-custom-css');

    // Editor tab refs
    const setDefaultReadOnly = document.getElementById('set-default-readonly');
    const setAutoPair = document.getElementById('set-auto-pair');
    const setTabSize = document.getElementById('set-tab-size');
    const setBulletMarker = document.getElementById('set-bullet-marker');
    const setSpellcheck = document.getElementById('set-spellcheck');
    const setCodeWrap = document.getElementById('set-code-wrap');
    const setDefaultCodeLang = document.getElementById('set-default-code-lang');
    const setSoftBreak = document.getElementById('set-soft-break');
    const setEnableEmoji = document.getElementById('set-enable-emoji');

    // Image & Export tab refs
    const setImageAction = document.getElementById('set-image-action');
    const setImageCustomRow = document.getElementById('set-image-custom-row');
    const setImageCustomFolder = document.getElementById('set-image-custom-folder');
    const setEncodeImagePath = document.getElementById('set-encode-image-path');
    const setPdfForceLight = document.getElementById('set-pdf-force-light');
    const setPdfPageSize = document.getElementById('set-pdf-pagesize');
    const setPdfMargin = document.getElementById('set-pdf-margin');
    const setHtmlEmbedImages = document.getElementById('set-html-embed-images');

    // Translation settings refs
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

    // AI Ask settings refs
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

    let settingsSelectedTheme = state.theme;
    let settingsClearKeyFlag = false;
    let settingsClearAskKeyFlag = false;
    let settingsPreviewBackup = null;
    let lastUpdateUrl = '';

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
        if (selectEl.value === '__custom__') {
            return (customEl && customEl.value.trim()) || '';
        }
        return selectEl.value || '';
    }

    function syncStateFromPrefs(prefs) {
        if (!prefs) return;
        if (typeof prefs.followSystemAppearance === 'boolean') state.followSystemAppearance = prefs.followSystemAppearance;
        if (prefs.preferredLightTheme) state.preferredLightTheme = prefs.preferredLightTheme;
        if (prefs.preferredDarkTheme) state.preferredDarkTheme = prefs.preferredDarkTheme;
        if (prefs.startupBehavior) state.startupBehavior = prefs.startupBehavior;
        if (typeof prefs.restoreSession === 'boolean') {
            state.restoreSession = prefs.restoreSession;
            if (!prefs.startupBehavior) {
                state.startupBehavior = prefs.restoreSession ? 'restore' : 'welcome';
            }
        }
        if (typeof prefs.autoSave === 'boolean') state.autoSave = prefs.autoSave;
        if (typeof prefs.autoSaveDelay === 'number') state.autoSaveDelay = prefs.autoSaveDelay;
        if (prefs.lineEnding) state.lineEnding = prefs.lineEnding;
        if (prefs.defaultFileExtension) state.defaultFileExtension = prefs.defaultFileExtension;
        if (prefs.externalChangeBehavior) state.externalChangeBehavior = prefs.externalChangeBehavior;
        if (typeof prefs.lineHeight === 'number') state.lineHeight = prefs.lineHeight;
        if (typeof prefs.bodyFont === 'string') state.bodyFont = prefs.bodyFont;
        if (typeof prefs.codeFont === 'string') state.codeFont = prefs.codeFont;
        if (typeof prefs.showCodeLineNumbers === 'boolean') state.showCodeLineNumbers = prefs.showCodeLineNumbers;
        if (typeof prefs.showStatusBarStats === 'boolean') state.showStatusBarStats = prefs.showStatusBarStats;
        if (typeof prefs.customCSS === 'string') state.customCSS = prefs.customCSS;
        if (typeof prefs.defaultReadOnly === 'boolean') state.defaultReadOnly = prefs.defaultReadOnly;
        if (typeof prefs.autoPairBrackets === 'boolean') state.autoPairBrackets = prefs.autoPairBrackets;
        if (typeof prefs.tabSize === 'number') state.tabSize = prefs.tabSize;
        if (prefs.bulletMarker) state.bulletMarker = prefs.bulletMarker;
        if (typeof prefs.spellcheck === 'boolean') state.spellcheck = prefs.spellcheck;
        if (typeof prefs.codeBlockWrap === 'boolean') state.codeBlockWrap = prefs.codeBlockWrap;
        if (typeof prefs.defaultCodeLang === 'string') state.defaultCodeLang = prefs.defaultCodeLang;
        if (typeof prefs.softBreakAsBr === 'boolean') state.softBreakAsBr = prefs.softBreakAsBr;
        if (typeof prefs.enableEmoji === 'boolean') state.enableEmoji = prefs.enableEmoji;
        if (prefs.imageInsertAction) state.imageInsertAction = prefs.imageInsertAction;
        if (typeof prefs.imageCustomFolder === 'string') state.imageCustomFolder = prefs.imageCustomFolder;
        if (typeof prefs.encodeImagePath === 'boolean') state.encodeImagePath = prefs.encodeImagePath;
        if (typeof prefs.pdfForceLightTheme === 'boolean') state.pdfForceLightTheme = prefs.pdfForceLightTheme;
        if (prefs.pdfPageSize) state.pdfPageSize = prefs.pdfPageSize;
        if (prefs.pdfMargin) state.pdfMargin = prefs.pdfMargin;
        if (typeof prefs.htmlEmbedImages === 'boolean') state.htmlEmbedImages = prefs.htmlEmbedImages;
        if (prefs.translation) {
            state.translationConfig = Object.assign({}, state.translationConfig, prefs.translation);
            if (bilingual) bilingual.setTranslateTables(state.translationConfig.translateTables);
        }
        if (prefs.ask) {
            state.askConfig = Object.assign({}, state.askConfig, prefs.ask);
        }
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
        if (selectEl.value === '__custom__') {
            return (customEl && customEl.value.trim()) || '';
        }
        return selectEl.value || '';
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

    const SETTINGS_TABS = ['general', 'appearance', 'editor', 'mediaExport', 'translation', 'ask'];

    function switchSettingsTab(tabName) {
        const target = SETTINGS_TABS.includes(tabName) ? tabName : 'general';
        settingsNavBtns.forEach(btn => btn.classList.toggle('is-active', btn.dataset.settingsTab === target));
        SETTINGS_TABS.forEach(name => {
            const pane = document.getElementById(`settings-pane-${name}`);
            if (pane) pane.classList.toggle('is-active', name === target);
        });
    }

    function populateSettingsForm(prefs) {
        if (!prefs) return;
        settingsSelectedTheme = prefs.theme || state.theme;
        document.querySelectorAll('.settings-theme-card').forEach(c => {
            c.classList.toggle('is-active', c.dataset.settingsTheme === settingsSelectedTheme);
        });

        // General
        const startup = prefs.startupBehavior || state.startupBehavior || (prefs.restoreSession === false ? 'welcome' : 'restore');
        if (setStartupBehavior) setStartupBehavior.value = startup;
        if (setSidebarOpenEl) setSidebarOpenEl.checked = typeof prefs.sidebarOpen === 'boolean' ? prefs.sidebarOpen : state.sidebarOpen;
        if (setDefaultExt) setDefaultExt.value = prefs.defaultFileExtension || state.defaultFileExtension || '.md';
        const autoSaveOn = typeof prefs.autoSave === 'boolean' ? prefs.autoSave : state.autoSave;
        if (setAutoSave) setAutoSave.checked = autoSaveOn;
        if (setAutoSaveDelayRow) setAutoSaveDelayRow.classList.toggle('hidden', !autoSaveOn);
        if (setAutoSaveDelay) setAutoSaveDelay.value = String(prefs.autoSaveDelay || state.autoSaveDelay || 2);
        if (setLineEnding) setLineEnding.value = prefs.lineEnding || state.lineEnding || 'preserve';
        if (setExternalChange) setExternalChange.value = prefs.externalChangeBehavior || state.externalChangeBehavior || 'auto';

        // Appearance & Typography
        if (setFollowSystem) {
            const follow = Boolean(prefs.followSystemAppearance);
            setFollowSystem.checked = follow;
            if (setAutoThemePair) setAutoThemePair.classList.toggle('hidden', !follow);
        }
        if (setLightTheme) setLightTheme.value = prefs.preferredLightTheme || state.preferredLightTheme || 'github';
        if (setDarkTheme) setDarkTheme.value = prefs.preferredDarkTheme || state.preferredDarkTheme || 'carbon';
        const px = Math.round((prefs.zoom || state.zoom || 1.0) * 16);
        if (setFontSlider) setFontSlider.value = String(px);
        if (setFontVal) setFontVal.textContent = `${px} px`;
        const lh = Number(prefs.lineHeight || state.lineHeight || 1.68);
        if (setLineHeightSlider) setLineHeightSlider.value = String(lh);
        if (setLineHeightVal) setLineHeightVal.textContent = lh.toFixed(2);
        if (setPageWidth) {
            const w = String(prefs.pageWidth || state.pageWidth || '860');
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
        setFontSelector(setBodyFontPreset, setBodyFontCustom, BODY_FONT_PRESETS, prefs.bodyFont !== undefined ? prefs.bodyFont : state.bodyFont);
        setFontSelector(setCodeFontPreset, setCodeFontCustom, CODE_FONT_PRESETS, prefs.codeFont !== undefined ? prefs.codeFont : state.codeFont);
        if (setShowCodeLineNum) setShowCodeLineNum.checked = prefs.showCodeLineNumbers !== undefined ? Boolean(prefs.showCodeLineNumbers) : state.showCodeLineNumbers;
        if (setShowStatusStats) setShowStatusStats.checked = prefs.showStatusBarStats !== undefined ? Boolean(prefs.showStatusBarStats) : state.showStatusBarStats;
        if (setCustomCSS) setCustomCSS.value = typeof prefs.customCSS === 'string' ? prefs.customCSS : (state.customCSS || '');

        // Editor
        if (setDefaultReadOnly) setDefaultReadOnly.checked = Boolean(prefs.defaultReadOnly);
        if (setAutoPair) setAutoPair.checked = prefs.autoPairBrackets !== undefined ? Boolean(prefs.autoPairBrackets) : state.autoPairBrackets;
        if (setTabSize) setTabSize.value = String(prefs.tabSize || state.tabSize || 4);
        if (setBulletMarker) setBulletMarker.value = prefs.bulletMarker || state.bulletMarker || '-';
        if (setSpellcheck) setSpellcheck.checked = prefs.spellcheck !== undefined ? Boolean(prefs.spellcheck) : state.spellcheck;
        if (setCodeWrap) setCodeWrap.checked = prefs.codeBlockWrap !== undefined ? Boolean(prefs.codeBlockWrap) : state.codeBlockWrap;
        if (setDefaultCodeLang) setDefaultCodeLang.value = typeof prefs.defaultCodeLang === 'string' ? prefs.defaultCodeLang : (state.defaultCodeLang || '');
        if (setSoftBreak) setSoftBreak.checked = prefs.softBreakAsBr !== undefined ? Boolean(prefs.softBreakAsBr) : state.softBreakAsBr;
        if (setEnableEmoji) setEnableEmoji.checked = prefs.enableEmoji !== undefined ? Boolean(prefs.enableEmoji) : state.enableEmoji;

        // Image & Export
        const imgAct = prefs.imageInsertAction || state.imageInsertAction || 'copy_assets';
        if (setImageAction) setImageAction.value = imgAct;
        if (setImageCustomRow) setImageCustomRow.classList.toggle('hidden', imgAct !== 'copy_custom');
        if (setImageCustomFolder) setImageCustomFolder.value = prefs.imageCustomFolder || state.imageCustomFolder || 'assets';
        if (setEncodeImagePath) setEncodeImagePath.checked = prefs.encodeImagePath !== undefined ? Boolean(prefs.encodeImagePath) : state.encodeImagePath;
        if (setPdfForceLight) setPdfForceLight.checked = prefs.pdfForceLightTheme !== undefined ? Boolean(prefs.pdfForceLightTheme) : state.pdfForceLightTheme;
        if (setPdfPageSize) setPdfPageSize.value = prefs.pdfPageSize || state.pdfPageSize || 'A4';
        if (setPdfMargin) setPdfMargin.value = prefs.pdfMargin || state.pdfMargin || 'normal';
        if (setHtmlEmbedImages) setHtmlEmbedImages.checked = prefs.htmlEmbedImages !== undefined ? Boolean(prefs.htmlEmbedImages) : state.htmlEmbedImages;

        const tr = prefs.translation || state.translationConfig;
        if (tr) {
            state.translationConfig = Object.assign({}, state.translationConfig, tr);
            settingsClearKeyFlag = false;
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
            if (setCacheStats) {
                setCacheStats.textContent = `已缓存 ${tr.cacheCount || 0} 条 · 本次已译 ${tr.sessionUnits || 0} 段 (约 ${(tr.sessionTokens || 0).toLocaleString()} tokens)`;
            }
        }

        const ak = prefs.ask || state.askConfig;
        if (ak) {
            state.askConfig = Object.assign({}, state.askConfig, ak);
            settingsClearAskKeyFlag = false;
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

    function captureAppearancePreviewSnapshot() {
        return {
            theme: state.theme,
            followSystemAppearance: state.followSystemAppearance,
            zoom: state.zoom,
            pageWidth: state.pageWidth,
            lineHeight: state.lineHeight,
            bodyFont: state.bodyFont,
            codeFont: state.codeFont,
            showCodeLineNumbers: state.showCodeLineNumbers,
            showStatusBarStats: state.showStatusBarStats,
            customCSS: state.customCSS,
            codeBlockWrap: state.codeBlockWrap
        };
    }

    function openSettings(tabName = 'general') {
        closePopovers();
        if (selectionToolbar) selectionToolbar.hide();
        switchSettingsTab(tabName);
        if (setTestStatus) {
            setTestStatus.textContent = '';
            setTestStatus.className = 'settings-test-status';
        }
        if (setAskTestStatus) {
            setAskTestStatus.textContent = '';
            setAskTestStatus.className = 'settings-test-status';
        }
        settingsPreviewBackup = captureAppearancePreviewSnapshot();
        populateSettingsForm(Object.assign({}, state, {
            translation: state.translationConfig,
            ask: state.askConfig
        }));
        settingsOverlay.classList.remove('hidden');
        sendToNative('getSettings');
    }

    function closeSettings(saved = false) {
        settingsOverlay.classList.add('hidden');
        if (!saved && settingsPreviewBackup) {
            state.followSystemAppearance = Boolean(settingsPreviewBackup.followSystemAppearance);
            applyTheme(settingsPreviewBackup.theme, false, true);
            applyZoom(settingsPreviewBackup.zoom, false);
            applyPageWidth(settingsPreviewBackup.pageWidth, false);
            applyTypographyAndCSS(Object.assign({}, state, settingsPreviewBackup));
        }
        settingsPreviewBackup = null;
    }

    function previewAppearanceFromForm() {
        applyTypographyAndCSS(Object.assign({}, state, {
            lineHeight: setLineHeightSlider ? Number(setLineHeightSlider.value) : state.lineHeight,
            bodyFont: readFontSelector(setBodyFontPreset, setBodyFontCustom),
            codeFont: readFontSelector(setCodeFontPreset, setCodeFontCustom),
            showCodeLineNumbers: setShowCodeLineNum ? setShowCodeLineNum.checked : state.showCodeLineNumbers,
            showStatusBarStats: setShowStatusStats ? setShowStatusStats.checked : state.showStatusBarStats,
            customCSS: setCustomCSS ? setCustomCSS.value : state.customCSS,
            codeBlockWrap: setCodeWrap ? setCodeWrap.checked : state.codeBlockWrap
        }));
    }

    settingsNavBtns.forEach(btn => {
        btn.addEventListener('click', () => switchSettingsTab(btn.dataset.settingsTab));
    });
    document.querySelectorAll('.settings-theme-card').forEach(card => {
        card.addEventListener('click', () => {
            settingsSelectedTheme = card.dataset.settingsTheme;
            document.querySelectorAll('.settings-theme-card').forEach(c => {
                c.classList.toggle('is-active', c.dataset.settingsTheme === settingsSelectedTheme);
            });
            if (setFollowSystem) setFollowSystem.checked = false;
            if (setAutoThemePair) setAutoThemePair.classList.add('hidden');
            state.followSystemAppearance = false;
            applyTheme(settingsSelectedTheme, false, false);
        });
    });
    if (setFollowSystem) {
        setFollowSystem.addEventListener('change', () => {
            if (setAutoThemePair) setAutoThemePair.classList.toggle('hidden', !setFollowSystem.checked);
        });
    }
    if (setFontSlider) {
        setFontSlider.addEventListener('input', () => {
            const px = Number(setFontSlider.value);
            if (setFontVal) setFontVal.textContent = `${px} px`;
            applyFontPx(px, false);
        });
    }
    if (setPageWidth) {
        setPageWidth.addEventListener('change', () => applyPageWidth(setPageWidth.value, false));
    }
    if (setLineHeightSlider) {
        setLineHeightSlider.addEventListener('input', () => {
            const val = Number(setLineHeightSlider.value) || 1.68;
            if (setLineHeightVal) setLineHeightVal.textContent = val.toFixed(2);
            previewAppearanceFromForm();
        });
    }
    if (setBodyFontPreset && setBodyFontCustom) {
        setBodyFontPreset.addEventListener('change', () => {
            setBodyFontCustom.classList.toggle('hidden', setBodyFontPreset.value !== '__custom__');
            if (setBodyFontPreset.value === '__custom__') setBodyFontCustom.focus();
            previewAppearanceFromForm();
        });
        setBodyFontCustom.addEventListener('input', previewAppearanceFromForm);
    }
    if (setCodeFontPreset && setCodeFontCustom) {
        setCodeFontPreset.addEventListener('change', () => {
            setCodeFontCustom.classList.toggle('hidden', setCodeFontPreset.value !== '__custom__');
            if (setCodeFontPreset.value === '__custom__') setCodeFontCustom.focus();
            previewAppearanceFromForm();
        });
        setCodeFontCustom.addEventListener('input', previewAppearanceFromForm);
    }
    if (setShowCodeLineNum) setShowCodeLineNum.addEventListener('change', previewAppearanceFromForm);
    if (setShowStatusStats) setShowStatusStats.addEventListener('change', previewAppearanceFromForm);
    if (setCodeWrap) setCodeWrap.addEventListener('change', previewAppearanceFromForm);
    if (setCustomCSS) setCustomCSS.addEventListener('input', previewAppearanceFromForm);
    if (btnClearCustomCSS && setCustomCSS) {
        btnClearCustomCSS.addEventListener('click', () => {
            setCustomCSS.value = '';
            previewAppearanceFromForm();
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
    if (btnExportConfig) btnExportConfig.addEventListener('click', () => sendToNative('exportSettingsConfig'));
    if (btnImportConfig) btnImportConfig.addEventListener('click', () => sendToNative('importSettingsConfig'));
    if (btnOpenDataDir) btnOpenDataDir.addEventListener('click', () => sendToNative('openDataDirectory'));
    if (btnResetPrefs) btnResetPrefs.addEventListener('click', () => sendToNative('resetPreferences'));
    if (btnCheckUpdates) {
        btnCheckUpdates.addEventListener('click', () => {
            if (setUpdateStatus) {
                setUpdateStatus.textContent = '正在检查 GitHub Releases…';
                setUpdateStatus.className = 'settings-test-status';
            }
            if (btnDownloadUpdate) btnDownloadUpdate.classList.add('hidden');
            sendToNative('checkForUpdates');
        });
    }
    if (btnDownloadUpdate) {
        btnDownloadUpdate.addEventListener('click', () => {
            if (lastUpdateUrl) {
                sendToNative('openLink', { href: lastUpdateUrl, baseDir: '' });
            }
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
            settingsClearKeyFlag = true;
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
            settingsClearAskKeyFlag = true;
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
            showToast('已恢复默认问答提示词（保存后生效）');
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
            setTestStatus.textContent = '正在测试 DeepSeek 连接…';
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
    document.getElementById('btn-settings-close').addEventListener('click', () => closeSettings(false));
    document.getElementById('btn-settings-cancel').addEventListener('click', () => closeSettings(false));
    settingsOverlay.addEventListener('click', (e) => {
        if (e.target === settingsOverlay) closeSettings(false);
    });
    document.getElementById('btn-settings-save').addEventListener('click', () => {
        const prevLang = state.translationConfig.targetLang;
        const prevStyle = state.translationConfig.style;
        const prevPrompt = state.translationConfig.customPrompt || '';
        const prevTables = state.translationConfig.translateTables;
        const prevModel = state.translationConfig.model;

        const nextLang = setTransLang ? setTransLang.value : 'auto';
        const nextStyle = setTransStyle ? setTransStyle.value : 'technical';
        const nextPrompt = setTransPrompt ? setTransPrompt.value.trim() : '';
        const nextTables = setTransTables ? setTransTables.checked : true;
        const nextTransModel = readModelSelector(setTransModelSelect, setTransModelCustom);
        const nextAskModel = readModelSelector(setAskModelSelect, setAskModelCustom);
        const nextStartup = setStartupBehavior ? setStartupBehavior.value : state.startupBehavior;

        const savePayload = {
            theme: settingsSelectedTheme,
            followSystemAppearance: setFollowSystem ? setFollowSystem.checked : state.followSystemAppearance,
            preferredLightTheme: setLightTheme ? setLightTheme.value : state.preferredLightTheme,
            preferredDarkTheme: setDarkTheme ? setDarkTheme.value : state.preferredDarkTheme,
            startupBehavior: nextStartup,
            restoreSession: nextStartup === 'restore',
            autoSave: setAutoSave ? setAutoSave.checked : state.autoSave,
            autoSaveDelay: Number(setAutoSaveDelay ? setAutoSaveDelay.value : state.autoSaveDelay) || 2,
            lineEnding: setLineEnding ? setLineEnding.value : state.lineEnding,
            defaultFileExtension: setDefaultExt ? setDefaultExt.value : state.defaultFileExtension,
            externalChangeBehavior: setExternalChange ? setExternalChange.value : state.externalChangeBehavior,
            zoom: Number(setFontSlider ? setFontSlider.value : 16) / 16,
            lineHeight: Number(setLineHeightSlider ? setLineHeightSlider.value : state.lineHeight) || 1.68,
            pageWidth: setPageWidth ? setPageWidth.value : state.pageWidth,
            bodyFont: readFontSelector(setBodyFontPreset, setBodyFontCustom),
            codeFont: readFontSelector(setCodeFontPreset, setCodeFontCustom),
            showCodeLineNumbers: setShowCodeLineNum ? setShowCodeLineNum.checked : state.showCodeLineNumbers,
            showStatusBarStats: setShowStatusStats ? setShowStatusStats.checked : state.showStatusBarStats,
            customCSS: setCustomCSS ? setCustomCSS.value : state.customCSS,
            sidebarOpen: setSidebarOpenEl ? setSidebarOpenEl.checked : state.sidebarOpen,
            defaultReadOnly: setDefaultReadOnly ? setDefaultReadOnly.checked : false,
            autoPairBrackets: setAutoPair ? setAutoPair.checked : state.autoPairBrackets,
            tabSize: Number(setTabSize ? setTabSize.value : state.tabSize) === 2 ? 2 : 4,
            bulletMarker: setBulletMarker ? setBulletMarker.value : state.bulletMarker,
            spellcheck: setSpellcheck ? setSpellcheck.checked : state.spellcheck,
            codeBlockWrap: setCodeWrap ? setCodeWrap.checked : state.codeBlockWrap,
            defaultCodeLang: setDefaultCodeLang ? setDefaultCodeLang.value.trim() : state.defaultCodeLang,
            softBreakAsBr: setSoftBreak ? setSoftBreak.checked : state.softBreakAsBr,
            enableEmoji: setEnableEmoji ? setEnableEmoji.checked : state.enableEmoji,
            imageInsertAction: setImageAction ? setImageAction.value : state.imageInsertAction,
            imageCustomFolder: setImageCustomFolder ? setImageCustomFolder.value.trim() : state.imageCustomFolder,
            encodeImagePath: setEncodeImagePath ? setEncodeImagePath.checked : state.encodeImagePath,
            pdfForceLightTheme: setPdfForceLight ? setPdfForceLight.checked : state.pdfForceLightTheme,
            pdfPageSize: setPdfPageSize ? setPdfPageSize.value : state.pdfPageSize,
            pdfMargin: setPdfMargin ? setPdfMargin.value : state.pdfMargin,
            htmlEmbedImages: setHtmlEmbedImages ? setHtmlEmbedImages.checked : state.htmlEmbedImages,
            translation: {
                apiKey: setTransApiKey ? setTransApiKey.value.trim() : '',
                clearApiKey: settingsClearKeyFlag,
                baseURL: setTransBaseURL ? setTransBaseURL.value.trim() : 'https://api.deepseek.com',
                model: nextTransModel,
                targetLang: nextLang,
                style: nextStyle,
                customPrompt: nextPrompt,
                translateTables: nextTables
            },
            ask: {
                reuseTranslationKey: setAskReuseKey ? setAskReuseKey.checked : true,
                apiKey: setAskApiKey ? setAskApiKey.value.trim() : '',
                clearApiKey: settingsClearAskKeyFlag,
                baseURL: setAskBaseURL ? setAskBaseURL.value.trim() : 'https://api.deepseek.com',
                model: nextAskModel,
                systemPrompt: setAskPrompt ? setAskPrompt.value.trim() : '',
                includeContext: setAskContext ? setAskContext.checked : true
            }
        };

        const prevSoftBreak = state.softBreakAsBr;
        const prevEmoji = state.enableEmoji;
        syncStateFromPrefs(savePayload);
        applyTypographyAndCSS(state);
        if (prevSoftBreak !== state.softBreakAsBr || prevEmoji !== state.enableEmoji) {
            editor.loadMarkdown(editor.getMarkdown(), !state.dirty);
        }

        sendToNative('saveSettings', savePayload);
        closeSettings(true);

        if (bilingual) {
            bilingual.setTranslateTables(nextTables);
            if (bilingual.enabled && (prevLang !== nextLang || prevStyle !== nextStyle || prevPrompt !== nextPrompt || prevTables !== nextTables || prevModel !== nextTransModel)) {
                bilingual.rebuildAll();
            }
        }
    });

    if (el.btnOpenSettings) {
        el.btnOpenSettings.addEventListener('click', () => openSettings('general'));
    }
    if (el.btnBilingual && bilingual) {
        el.btnBilingual.addEventListener('click', () => toggleBilingualMode());
        el.btnBilingual.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            openSettings('translation');
        });
    }

    function toggleBilingualMode() {
        if (!bilingual) return;
        if (editor.sourceMode) {
            showToast('请先退出源代码模式 (⌘/) 再开启双语对照');
            return;
        }
        if (!bilingual.enabled && !state.translationConfig.hasApiKey) {
            showToast('请先配置 DeepSeek API Key');
            openSettings('translation');
            return;
        }
        bilingual.toggle();
        showToast(bilingual.enabled ? '已开启沉浸式双语对照阅读' : '已关闭双语对照');
    }

    function setReadOnlySilent(enabled) {
        editor.setReadOnly(enabled);
        el.btnReadonlyFooter.classList.toggle('is-active', enabled);
        el.btnReadonlyTop.classList.toggle('is-active', enabled);
        el.readonlyPill.classList.toggle('hidden', !enabled);
    }

    // Mode toggles
    function toggleSourceMode() {
        const next = !editor.sourceMode;
        editor.setSourceMode(next);
        el.btnSourceMode.classList.toggle('is-active', next);
        if (bilingual && bilingual.enabled) {
            if (next) bilingual._teardown();
            else bilingual.rebuildAll();
        }
        showToast(next ? '已切换至源代码模式' : '已切换至实时预览模式');
    }

    function toggleReadOnly() {
        const next = !editor.readOnly;
        editor.setReadOnly(next);
        el.btnReadonlyFooter.classList.toggle('is-active', next);
        el.btnReadonlyTop.classList.toggle('is-active', next);
        el.readonlyPill.classList.toggle('hidden', !next);
        showToast(next ? '已开启只读阅读模式' : '已切换为可编辑模式');
    }

    function toggleFocusMode() {
        const next = !editor.focusMode;
        editor.setFocusMode(next);
        el.chipFocus.classList.toggle('hidden', !next);
        showToast(next ? '专注模式已开启' : '专注模式已关闭');
    }

    function toggleTypewriterMode() {
        const next = !editor.typewriterMode;
        editor.setTypewriterMode(next);
        el.chipTypewriter.classList.toggle('hidden', !next);
        showToast(next ? '打字机模式已开启' : '打字机模式已关闭');
    }

    // ==================== Keyboard Shortcuts ====================
    const promptOverlay = document.getElementById('prompt-modal-overlay');
    const promptTitleEl = document.getElementById('prompt-dialog-title');
    const promptMessageEl = document.getElementById('prompt-dialog-message');
    const promptInputEl = document.getElementById('prompt-dialog-input');
    const btnPromptCancel = document.getElementById('btn-prompt-cancel');
    const btnPromptConfirm = document.getElementById('btn-prompt-confirm');
    let activePromptRequestId = null;

    function openPromptDialog(opts) {
        if (!promptOverlay || !opts) return;
        activePromptRequestId = opts.requestId || null;
        promptTitleEl.textContent = opts.title || '输入';
        promptMessageEl.textContent = opts.message || '';
        promptMessageEl.classList.toggle('hidden', !opts.message);
        promptInputEl.value = opts.defaultValue || '';
        promptOverlay.classList.remove('hidden');
        promptInputEl.focus();
        if (opts.selectStem && promptInputEl.value.includes('.')) {
            const dot = promptInputEl.value.lastIndexOf('.');
            promptInputEl.setSelectionRange(0, dot > 0 ? dot : promptInputEl.value.length);
        } else {
            promptInputEl.select();
        }
    }

    function closePromptDialog(ok) {
        if (!promptOverlay || promptOverlay.classList.contains('hidden')) return;
        const reqId = activePromptRequestId;
        const val = promptInputEl ? promptInputEl.value : '';
        activePromptRequestId = null;
        promptOverlay.classList.add('hidden');
        if (reqId) {
            sendToNative('promptInputResult', { requestId: reqId, ok: Boolean(ok), value: val });
        }
    }

    if (btnPromptCancel) btnPromptCancel.addEventListener('click', () => closePromptDialog(false));
    if (btnPromptConfirm) btnPromptConfirm.addEventListener('click', () => closePromptDialog(true));
    if (promptOverlay) {
        promptOverlay.addEventListener('click', (e) => {
            if (e.target === promptOverlay) closePromptDialog(false);
        });
    }
    if (promptInputEl) {
        promptInputEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                closePromptDialog(true);
            } else if (e.key === 'Escape') {
                e.preventDefault();
                closePromptDialog(false);
            }
        });
    }

    // ==================== Shortcuts Reference Modal ====================
    const shortcutsOverlay = document.getElementById('shortcuts-overlay');
    const shortcutsFilterInput = document.getElementById('shortcuts-filter-input');
    const shortcutsList = document.getElementById('shortcuts-list');
    const btnShortcutsClose = document.getElementById('btn-shortcuts-close');

    const SHORTCUT_GROUPS = [
        {
            title: '文件与标签页',
            items: [
                { label: '新建标签页', kbd: '⌘T' },
                { label: '新建窗口', kbd: '⌘N' },
                { label: '打开文件...', kbd: '⌘O' },
                { label: '打开文件夹...', kbd: '⌥⌘O' },
                { label: '快速打开文件', kbd: '⌘⇧O' },
                { label: '保存文档', kbd: '⌘S' },
                { label: '另存为...', kbd: '⌘⇧S' },
                { label: '关闭标签页', kbd: '⌘W' },
                { label: '切换到下一个标签页', kbd: '⌃Tab / ⌘⇧]' },
                { label: '切换到上一个标签页', kbd: '⌃⇧Tab / ⌘⇧[' }
            ]
        },
        {
            title: '视图与外观',
            items: [
                { label: '切换左侧边栏', kbd: '⌘⇧L' },
                { label: '切换只读阅读模式', kbd: '⌘⇧R' },
                { label: '切换源代码模式', kbd: '⌘/' },
                { label: '切换专注模式', kbd: 'F8' },
                { label: '切换打字机模式', kbd: 'F9' },
                { label: '放大 / 缩小字号', kbd: '⌘+ / ⌘-' },
                { label: '重置字号（16px）', kbd: '⌥⌘0' },
                { label: '打开应用设置', kbd: '⌘,' }
            ]
        },
        {
            title: '编辑与格式',
            items: [
                { label: '加粗 / 倾斜 / 下划线', kbd: '⌘B / ⌘I / ⌘U' },
                { label: '删除线 / 文本高亮', kbd: '⌘⇧X / ⌘⇧H' },
                { label: '行内代码 / 插入链接', kbd: '⌘` / ⌘K' },
                { label: '设置 1–6 级标题', kbd: '⌘1 .. ⌘6' },
                { label: '恢复为普通段落', kbd: '⌘0' },
                { label: '粘贴剪贴板截图为本地图片', kbd: '⌘V (剪贴板图片)' }
            ]
        },
        {
            title: '搜索与 AI 辅助',
            items: [
                { label: '文内查找', kbd: '⌘F' },
                { label: '文内查找并替换', kbd: '⌥⌘F' },
                { label: '在文件夹中全文搜索', kbd: '⌘⇧F' },
                { label: '翻译当前选中文本', kbd: '⌥T' },
                { label: 'AI 询问选中内容', kbd: '⌥A' },
                { label: '开关沉浸式双语对照', kbd: '⌃⌘T' }
            ]
        }
    ];

    function renderShortcutsList(filterText) {
        if (!shortcutsList) return;
        const q = (filterText || '').trim().toLowerCase();
        shortcutsList.innerHTML = '';
        let matchedCount = 0;

        for (const group of SHORTCUT_GROUPS) {
            const visibleItems = group.items.filter(item => {
                if (!q) return true;
                const kbdStr = formatShortcutText(item.kbd).toLowerCase();
                return item.label.toLowerCase().includes(q) || kbdStr.includes(q);
            });
            if (visibleItems.length === 0) continue;
            matchedCount += visibleItems.length;

            const h = document.createElement('div');
            h.className = 'shortcut-group-title';
            h.textContent = group.title;
            shortcutsList.appendChild(h);

            for (const item of visibleItems) {
                const row = document.createElement('div');
                row.className = 'shortcut-row';
                const labelEl = document.createElement('span');
                labelEl.className = 'shortcut-label';
                labelEl.textContent = item.label;
                const kbdEl = document.createElement('kbd');
                kbdEl.className = 'shortcut-kbd';
                kbdEl.textContent = formatShortcutText(item.kbd);
                row.appendChild(labelEl);
                row.appendChild(kbdEl);
                shortcutsList.appendChild(row);
            }
        }

        if (matchedCount === 0) {
            shortcutsList.innerHTML = '<div class="sidebar-empty">没有匹配的快捷键</div>';
        }
    }

    function openShortcutsModal() {
        if (!shortcutsOverlay) return;
        closePopovers();
        if (selectionToolbar) selectionToolbar.hide();
        if (shortcutsFilterInput) shortcutsFilterInput.value = '';
        renderShortcutsList('');
        shortcutsOverlay.classList.remove('hidden');
        if (shortcutsFilterInput) setTimeout(() => shortcutsFilterInput.focus(), 20);
    }

    function closeShortcutsModal() {
        if (shortcutsOverlay) shortcutsOverlay.classList.add('hidden');
    }

    if (btnShortcutsClose) btnShortcutsClose.addEventListener('click', closeShortcutsModal);
    if (shortcutsOverlay) {
        shortcutsOverlay.addEventListener('click', (e) => {
            if (e.target === shortcutsOverlay) closeShortcutsModal();
        });
    }
    if (shortcutsFilterInput) {
        shortcutsFilterInput.addEventListener('input', () => renderShortcutsList(shortcutsFilterInput.value));
    }
    if (btnOpenShortcuts) {
        btnOpenShortcuts.addEventListener('click', () => {
            closeSettings(false);
            openShortcutsModal();
        });
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && shortcutsOverlay && !shortcutsOverlay.classList.contains('hidden')) {
            e.preventDefault();
            closeShortcutsModal();
            return;
        }
        if (e.key === 'Escape' && el.lightboxOverlay && !el.lightboxOverlay.classList.contains('hidden')) {
            e.preventDefault();
            closeLightbox();
            return;
        }
        if (e.key === 'Escape' && promptOverlay && !promptOverlay.classList.contains('hidden')) {
            e.preventDefault();
            closePromptDialog(false);
            return;
        }
        if (e.key === 'Escape' && !settingsOverlay.classList.contains('hidden')) {
            e.preventDefault();
            closeSettings(false);
            return;
        }

        // Option+T / Alt+T -> Translate selected text; Option+A / Alt+A -> Ask AI about selected text
        if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyT') {
            e.preventDefault();
            if (selectionToolbar) selectionToolbar.triggerTranslateShortcut();
            return;
        }
        if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyA') {
            e.preventDefault();
            if (selectionToolbar) selectionToolbar.triggerAskShortcut();
            return;
        }

        // Ctrl+Cmd+T (macOS) or Ctrl+Alt+T (Windows) -> Toggle immersive bilingual mode
        const isBilingualShortcut = IS_WIN
            ? (e.ctrlKey && e.altKey && !e.metaKey && (e.key.toLowerCase() === 't' || e.code === 'KeyT'))
            : (e.metaKey && e.ctrlKey && e.key.toLowerCase() === 't');
        if (isBilingualShortcut) {
            e.preventDefault();
            toggleBilingualMode();
            return;
        }

        if (e.key === 'F8') { e.preventDefault(); toggleFocusMode(); return; }
        if (e.key === 'F9') { e.preventDefault(); toggleTypewriterMode(); return; }

        // Browser-standard Ctrl+Tab / Ctrl+Shift+Tab tab switching
        if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab') {
            e.preventDefault();
            sendToNative(e.shiftKey ? 'prevTab' : 'nextTab');
            return;
        }

        const primaryMod = IS_WIN ? (e.ctrlKey && !e.metaKey) : (e.metaKey && !e.ctrlKey);
        if (!primaryMod) return;
        const k = e.key.toLowerCase();

        if (k === ',' && !e.altKey && !e.shiftKey) { e.preventDefault(); openSettings('general'); }
        else if (k === '/' && !e.altKey) { e.preventDefault(); toggleSourceMode(); }
        else if (k === 't' && !e.shiftKey && !e.altKey) { e.preventDefault(); sendToNative('newTab'); }
        else if (k === '[' && e.shiftKey && !e.altKey) { e.preventDefault(); sendToNative('prevTab'); }
        else if (k === ']' && e.shiftKey && !e.altKey) { e.preventDefault(); sendToNative('nextTab'); }
        else if (k === 'l' && e.shiftKey && !e.altKey) { e.preventDefault(); setSidebarOpen(!state.sidebarOpen); }
        else if (k === 'r' && e.shiftKey && !e.altKey) { e.preventDefault(); toggleReadOnly(); }
        else if (k === 'o' && e.shiftKey && !e.altKey) { e.preventDefault(); openQuickOpen(); }
        else if (k === 'f' && e.shiftKey && !e.altKey) { e.preventDefault(); openWorkspaceSearch(); }
        else if (k === 'f' && e.altKey) { e.preventDefault(); openFindBar(true); }
        else if (IS_WIN && k === 'h' && !e.shiftKey && !e.altKey) { e.preventDefault(); openFindBar(true); }
        else if (k === 'f' && !e.shiftKey && !e.altKey) { e.preventDefault(); openFindBar(false); }
        else if (k === 'b' && !e.altKey) { e.preventDefault(); editor.formatInline('bold'); }
        else if (k === 'i' && !e.altKey) { e.preventDefault(); editor.formatInline('italic'); }
        else if (k === 'u' && !e.shiftKey && !e.altKey) { e.preventDefault(); editor.formatInline('underline'); }
        else if (k === 'k' && !e.altKey) { e.preventDefault(); editor.formatInline('link'); }
        else if ((k === '`' || (k === 'e' && e.shiftKey)) && !e.altKey) { e.preventDefault(); editor.formatInline('code'); }
        else if (k === 'x' && e.shiftKey && !e.altKey) { e.preventDefault(); editor.formatInline('strike'); }
        else if (k === 'h' && e.shiftKey && !e.altKey) { e.preventDefault(); editor.formatInline('highlight'); }
        else if (IS_WIN && k === 'y' && !e.shiftKey && !e.altKey) {
            const tag = document.activeElement && document.activeElement.tagName;
            if (tag !== 'TEXTAREA' && tag !== 'INPUT') {
                e.preventDefault();
                editor.redo();
            }
        }
        else if (k === 'z' && e.shiftKey && !e.altKey) {
            const tag = document.activeElement && document.activeElement.tagName;
            if (tag !== 'TEXTAREA' && tag !== 'INPUT') {
                e.preventDefault();
                editor.redo();
            }
        }
        else if (k === 'z' && !e.shiftKey && !e.altKey) {
            const tag = document.activeElement && document.activeElement.tagName;
            if (tag !== 'TEXTAREA' && tag !== 'INPUT') {
                e.preventDefault();
                editor.undo();
            }
        }
        else if (['1', '2', '3', '4', '5', '6'].includes(k) && !e.shiftKey && !e.altKey) {
            e.preventDefault();
            editor.setBlockType('h' + k);
        }
        else if (k === '0' && !e.altKey) { e.preventDefault(); editor.setBlockType('paragraph'); }
        else if (k === '0' && e.altKey) { e.preventDefault(); applyFontPx(16, true); }
        else if (k === '=' || k === '+') { e.preventDefault(); stepFontPx(1); }
        else if (k === '-') { e.preventDefault(); stepFontPx(-1); }
    });

    // ==================== Drag & Drop Visual Feedback ====================
    let dragDepth = 0;
    function isFileDrag(e) {
        if (draggedTabId) return false;
        const types = e.dataTransfer && e.dataTransfer.types ? Array.from(e.dataTransfer.types) : [];
        return types.includes('Files');
    }
    window.addEventListener('dragenter', (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dragDepth++;
        el.dropOverlay.classList.remove('hidden');
    });
    window.addEventListener('dragover', (e) => {
        if (isFileDrag(e)) e.preventDefault();
    });
    window.addEventListener('dragleave', (e) => {
        if (!isFileDrag(e)) return;
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) el.dropOverlay.classList.add('hidden');
    });
    window.addEventListener('drop', (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dragDepth = 0;
        el.dropOverlay.classList.add('hidden');
        if (IS_WIN && global.juiceBridge && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            const paths = Array.from(e.dataTransfer.files)
                .map(f => (typeof global.juiceBridge.getPathForFile === 'function' ? global.juiceBridge.getPathForFile(f) : f.path))
                .filter(Boolean);
            if (paths.length > 0) {
                sendToNative('openDroppedPaths', { paths });
            }
        }
    });

    let printRestoreTheme = null;

    // ==================== Public API Called from Native Swift ====================
    global.JuiceApp = {
        setTabs(tabs) {
            state.openTabs = Array.isArray(tabs) ? tabs : [];
            const active = state.openTabs.find(t => t.active);
            if (active) {
                state.tabId = active.id;
                state.title = active.title;
                state.dirty = Boolean(active.dirty);
            }
            renderTabBar();
        },

        loadDocument(payload) {
            state.tabId = payload.tabId || state.tabId;
            state.filePath = payload.path || null;
            state.baseDir = payload.baseDir || null;
            state.title = payload.title || '未命名.md';
            state.dirty = Boolean(payload.dirty);
            editor.loadMarkdown(payload.content || '', true);
            updateStats(payload.content || '');
            el.editorScroller.scrollTop = typeof payload.scrollTop === 'number' ? payload.scrollTop : 0;
            renderFileTree();
            if (bilingual) bilingual.onDocumentLoaded();
            if (payload.anchor) {
                requestAnimationFrame(() => {
                    editor.scrollToHeading(payload.anchor);
                });
            } else if (payload.lineJump && typeof payload.lineJump.line === 'number') {
                requestAnimationFrame(() => {
                    editor.scrollToLineAndHighlight(
                        payload.lineJump.line,
                        payload.lineJump.query || '',
                        payload.lineJump
                    );
                });
            }
        },

        receiveWorkspaceSearchResults(res) {
            if (res) renderWorkspaceSearchResults(res);
        },

        applySystemTheme(payload) {
            if (!payload) return;
            state.followSystemAppearance = Boolean(payload.followSystem);
            if (payload.theme) {
                applyTheme(payload.theme, false, true);
            } else {
                applyTheme(state.theme, false, true);
            }
        },

        prepareForPrint(opts) {
            if (opts && opts.forceLightTheme && DARK_THEMES.has(state.theme)) {
                printRestoreTheme = state.theme;
                const light = THEME_LABELS[opts.lightTheme] ? opts.lightTheme : (state.preferredLightTheme || 'github');
                document.documentElement.setAttribute('data-theme', light);
            } else {
                printRestoreTheme = null;
            }
            return editor.prepareForPrint();
        },

        finishPrint() {
            if (printRestoreTheme) {
                document.documentElement.setAttribute('data-theme', printRestoreTheme);
                printRestoreTheme = null;
            }
        },

        getTabSnapshot() {
            return {
                content: editor.getMarkdown(),
                scrollTop: el.editorScroller.scrollTop || 0
            };
        },

        scrollToAnchor(anchor) {
            if (!anchor) return;
            scrollSpyLockUntil = Date.now() + 600;
            editor.scrollToHeading(anchor);
        },

        receivePaste(text) {
            if (selectionToolbar) selectionToolbar.receivePaste(text);
        },

        receiveSettings(prefs) {
            if (!prefs) return;
            syncStateFromPrefs(prefs);
            if (!settingsOverlay.classList.contains('hidden')) {
                populateSettingsForm(prefs);
            }
        },

        receiveUpdateCheckResult(res) {
            if (!setUpdateStatus || !res) return;
            if (!res.ok) {
                lastUpdateUrl = '';
                setUpdateStatus.textContent = res.message || '检查更新失败';
                setUpdateStatus.className = 'settings-test-status is-err';
                if (btnDownloadUpdate) btnDownloadUpdate.classList.add('hidden');
                return;
            }
            lastUpdateUrl = res.url || '';
            if (res.hasUpdate) {
                setUpdateStatus.textContent = `发现新版本 ${res.latestVersion}（当前 v${res.currentVersion}）`;
                setUpdateStatus.className = 'settings-test-status is-ok';
                if (btnDownloadUpdate) btnDownloadUpdate.classList.toggle('hidden', !lastUpdateUrl);
            } else {
                setUpdateStatus.textContent = `已是最新版本（v${res.currentVersion}）`;
                setUpdateStatus.className = 'settings-test-status is-ok';
                if (btnDownloadUpdate) btnDownloadUpdate.classList.add('hidden');
            }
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
                const currentVal = readModelSelector(selectEl, customEl);
                const nextSelected = res.models.includes(currentVal) ? currentVal : (res.models[0] || currentVal);
                rebuildModelOptions(selectEl, customEl, res.models, nextSelected);
                if (isAsk) {
                    state.askConfig.cachedModels = res.models;
                } else {
                    state.translationConfig.cachedModels = res.models;
                    if (state.askConfig.reuseTranslationKey) {
                        state.askConfig.cachedModels = res.models;
                        const curAsk = readModelSelector(setAskModelSelect, setAskModelCustom);
                        rebuildModelOptions(setAskModelSelect, setAskModelCustom, res.models, res.models.includes(curAsk) ? curAsk : (res.models[0] || curAsk));
                    }
                }
                if (statusEl) {
                    statusEl.textContent = `已拉取并永久保存 ${res.models.length} 个模型`;
                    statusEl.className = 'settings-test-status is-ok';
                }
            } else if (statusEl) {
                statusEl.textContent = res.message || '拉取模型列表失败';
                statusEl.className = 'settings-test-status is-err';
            }
        },

        onAskDelta(payload) {
            if (selectionToolbar) selectionToolbar.onAskDelta(payload);
        },

        onAskDone(payload) {
            if (selectionToolbar) selectionToolbar.onAskDone(payload);
        },

        onAskError(payload) {
            if (selectionToolbar) selectionToolbar.onAskError(payload);
        },

        onSelectionTranslateDelta(payload) {
            if (selectionToolbar) selectionToolbar.onTranslateDelta(payload);
        },

        onSelectionTranslateDone(payload) {
            if (selectionToolbar) selectionToolbar.onTranslateDone(payload);
        },

        onSelectionTranslateError(payload) {
            if (selectionToolbar) selectionToolbar.onTranslateError(payload);
        },

        onBilingualBatchResult(payload) {
            if (bilingual) bilingual.onBatchResult(payload);
        },

        onBilingualBatchError(payload) {
            if (bilingual) bilingual.onBatchError(payload);
        },

        getContent() {
            return editor.getMarkdown();
        },

        markSaved(payload) {
            const prevPath = state.filePath;
            const isSilent = Boolean(payload && payload.silent);
            if (payload && payload.path) state.filePath = payload.path;
            if (payload && payload.baseDir) state.baseDir = payload.baseDir;
            if (payload && payload.title) state.title = payload.title;
            setDirty(false);
            if (!isSilent) {
                showToast('已保存');
            }
            if (!isSilent || prevPath !== state.filePath) {
                renderFileTree();
            }
        },

        updateDocumentMeta(payload) {
            if (!payload) return;
            if (payload.path) state.filePath = payload.path;
            if (payload.baseDir !== undefined) state.baseDir = payload.baseDir;
            if (payload.title) state.title = payload.title;
            if (payload.tabId) {
                const tab = state.openTabs.find(t => t.id === payload.tabId);
                if (tab) {
                    if (payload.path) tab.path = payload.path;
                    if (payload.title) tab.title = payload.title;
                }
            }
            renderTabBar();
            renderFileTree();
        },

        setWorkspace(payload) {
            state.workspaceRoot = payload.root || null;
            state.workspaceName = payload.name || null;
            state.workspaceTree = payload.tree || [];
            state.flatFiles = flattenFiles(state.workspaceTree);
            if (payload.recentFiles) state.recentFiles = payload.recentFiles;
            // Auto-expand first level folders
            state.workspaceTree.forEach(n => {
                if (n.isDirectory) state.expandedDirs.add(n.path);
            });
            renderFileTree();
            if (state.sidebarTab === 'search' && el.wsSearchInput && el.wsSearchInput.value) {
                triggerWorkspaceSearch(true);
            }
        },

        setRecentFiles(files) {
            state.recentFiles = files || [];
            renderRecentFiles();
        },

        applyPreferences(prefs) {
            if (!prefs) return;
            const prevSoftBreak = state.softBreakAsBr;
            const prevEmoji = state.enableEmoji;
            syncStateFromPrefs(prefs);
            if (prefs.theme) applyTheme(prefs.theme, false, true);
            if (prefs.zoom) applyZoom(prefs.zoom, false);
            if (prefs.pageWidth) applyPageWidth(prefs.pageWidth, false);
            if (typeof prefs.sidebarOpen === 'boolean') setSidebarOpen(prefs.sidebarOpen, false);
            if (prefs.sidebarWidth) {
                document.documentElement.style.setProperty('--sidebar-width', prefs.sidebarWidth + 'px');
            }
            if (typeof prefs.defaultReadOnly === 'boolean') {
                if (!state.initialPrefsApplied && prefs.defaultReadOnly) {
                    setReadOnlySilent(true);
                }
            }
            applyTypographyAndCSS(state);
            if (state.initialPrefsApplied && (prevSoftBreak !== state.softBreakAsBr || prevEmoji !== state.enableEmoji)) {
                editor.loadMarkdown(editor.getMarkdown(), !state.dirty);
            }
            if (!settingsOverlay.classList.contains('hidden')) {
                settingsPreviewBackup = captureAppearancePreviewSnapshot();
                populateSettingsForm(prefs);
            }
            state.initialPrefsApplied = true;
        },

        execCommand(cmd, arg) {
            switch (cmd) {
                case 'openSettings': openSettings(arg || 'general'); break;
                case 'showShortcuts': openShortcutsModal(); break;
                case 'toggleBilingualMode': toggleBilingualMode(); break;
                case 'toggleSidebar': setSidebarOpen(!state.sidebarOpen); break;
                case 'showFiles': setSidebarOpen(true); setSidebarTab('files'); break;
                case 'showOutline': setSidebarOpen(true); setSidebarTab('outline'); break;
                case 'showSearch': setSidebarOpen(true); setSidebarTab('search'); break;
                case 'openWorkspaceSearch': openWorkspaceSearch(); break;
                case 'toggleSourceMode': toggleSourceMode(); break;
                case 'toggleReadOnly': toggleReadOnly(); break;
                case 'toggleFocusMode': toggleFocusMode(); break;
                case 'toggleTypewriterMode': toggleTypewriterMode(); break;
                case 'find': openFindBar(false); break;
                case 'replace': openFindBar(true); break;
                case 'quickOpen': openQuickOpen(); break;
                case 'setTheme': applyTheme(arg); break;
                case 'setPageWidth': applyPageWidth(arg); break;
                case 'zoomIn': stepFontPx(1); break;
                case 'zoomOut': stepFontPx(-1); break;
                case 'zoomReset': applyFontPx(16, true); break;
                case 'undo': editor.undo(); break;
                case 'redo': editor.redo(); break;
                case 'format': editor.formatInline(arg); break;
                case 'block': editor.setBlockType(arg); break;
                case 'insertImage': editor.insertRawAtCursor(`![${arg.alt || 'image'}](${arg.src})`); break;
                case 'copyAsMarkdown':
                    editor._copyText(editor.getMarkdown());
                    showToast('已复制全文 Markdown');
                    break;
                case 'copyAsHtml': {
                    const res = global.CarbonMarkdown.renderDocument(editor.getMarkdown(), {
                        resolveAssetUrl,
                        softBreakAsBr: state.softBreakAsBr,
                        enableEmoji: state.enableEmoji
                    });
                    editor._copyText(res.html);
                    showToast('已复制渲染后的 HTML');
                    break;
                }
                case 'showToast': showToast(arg || ''); break;
            }
        },

        promptInput(opts) {
            openPromptDialog(opts);
        },

        exportStandaloneHTML() {
            const md = editor.getMarkdown();
            const res = global.CarbonMarkdown.renderDocument(md, {
                resolveAssetUrl: u => u,
                softBreakAsBr: state.softBreakAsBr,
                enableEmoji: state.enableEmoji
            });
            const computed = getComputedStyle(document.documentElement);
            const vars = [
                '--bg-color', '--text-color', '--heading-color', '--muted-color',
                '--accent-color', '--accent-soft', '--border-color', '--heading-border', '--code-bg',
                '--code-inline-bg', '--code-border', '--code-text', '--sidebar-active', '--blockquote-border',
                '--blockquote-bg', '--blockquote-text', '--table-border',
                '--table-header-bg', '--table-stripe', '--mark-bg', '--mark-text',
                '--font-body', '--font-heading', '--font-ui', '--font-mono', '--base-font-size', '--zoom-scale',
                '--line-height', '--content-max-width', '--page-width', '--hl-kw', '--hl-str',
                '--hl-num', '--hl-com', '--hl-fn', '--hl-type', '--hl-attr', '--hl-tag', '--hl-meta'
            ].map(v => `${v}: ${computed.getPropertyValue(v).trim()};`).filter(line => !line.endsWith(': ;')).join('\n');

            const wrapCss = state.codeBlockWrap ? 'pre, pre code { white-space: pre-wrap; word-break: break-word; }' : '';
            const safeCustomCss = (state.customCSS || '').replace(/<\/style/gi, '<\\/style');
            const customStyleTag = safeCustomCss.trim() ? `\n<style>\n${safeCustomCss}\n</style>` : '';
            const title = global.CarbonMarkdown.escapeHtml(state.title.replace(/\.md$/i, ''));
            return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title>
<style>
:root { ${vars} }
body { margin: 0; background: var(--bg-color); color: var(--text-color); font-family: var(--font-body); font-size: calc(var(--base-font-size) * var(--zoom-scale, 1)); line-height: var(--line-height); -webkit-font-smoothing: antialiased; }
article { max-width: var(--page-width, var(--content-max-width)); margin: 0 auto; padding: 48px 36px 80px; }
h1,h2,h3,h4,h5,h6 { font-family: var(--font-heading); color: var(--heading-color); margin: 1.35em 0 0.6em; }
h1 { font-size: 2em; border-bottom: 1px solid var(--heading-border); padding-bottom: 0.28em; }
h2 { font-size: 1.5em; border-bottom: 1px solid var(--heading-border); padding-bottom: 0.22em; }
a { color: var(--accent-color); text-decoration: none; }
code { font-family: var(--font-mono); font-size: 0.88em; background: var(--code-inline-bg); padding: 0.14em 0.36em; border-radius: 4px; }
pre { background: var(--code-bg); border: 1px solid var(--code-border); border-radius: 6px; padding: 14px; overflow-x: auto; }
pre code { background: transparent; padding: 0; }
${wrapCss}
blockquote { margin: 1em 0; padding: 0.3em 1.1em; border-left: 3.5px solid var(--blockquote-border); background: var(--blockquote-bg); color: var(--blockquote-text); }
blockquote.md-callout { padding: 0.7em 1.1em; border-radius: 0 6px 6px 0; color: var(--text-color); }
.md-callout-title { font-weight: 600; margin-bottom: 0.3em; display: flex; align-items: center; gap: 6px; }
table { width: 100%; border-collapse: collapse; margin: 1.1em 0; }
th, td { border: 1px solid var(--table-border); padding: 8px 12px; }
th { background: var(--table-header-bg); }
tbody tr:nth-child(even) { background: var(--table-stripe); }
img { max-width: 100%; border-radius: 6px; }
hr { border: none; border-top: 1.5px solid var(--border-color); margin: 1.8em 0; }
.md-fences-header, .md-code-gutter, .md-diagram-actions { display: none; }
.md-diagram-block { margin: 1em 0; padding: 12px 14px 16px; border: 1px solid var(--code-border); border-radius: 7px; background: var(--code-bg); text-align: center; overflow-x: auto; }
.md-diagram-badge { font-family: var(--font-mono); font-size: 10.5px; color: var(--muted-color); text-align: left; }
.carbon-mermaid-svg { max-width: 100%; height: auto; }
.cm-subgraph { fill: var(--bg-color); fill-opacity: 0.55; stroke: var(--border-color); stroke-width: 1.4; stroke-dasharray: 5,4; }
.cm-subgraph-title { fill: var(--muted-color); font-family: var(--font-ui); font-size: 11.5px; font-weight: 600; }
.cm-node { fill: var(--bg-color); stroke: var(--accent-color); stroke-width: 1.6; }
.cm-node-inner-line { stroke: var(--accent-color); stroke-width: 1.1; opacity: 0.7; }
.cm-node-diamond { fill: var(--accent-soft); }
.cm-node-text { fill: var(--text-color); font-family: var(--font-ui); font-size: 13px; font-weight: 500; }
.cm-edge { stroke: var(--muted-color); }
.cm-arrow-head { fill: var(--muted-color); }
.cm-lifeline { stroke: var(--border-color); stroke-width: 1.4; }
.cm-edge-label-bg { fill: var(--bg-color); }
.cm-edge-label { fill: var(--muted-color); font-family: var(--font-ui); font-size: 11.5px; }
.cm-note { fill: var(--accent-soft); stroke: var(--accent-color); stroke-width: 1.1; }
.cm-note-text { fill: var(--text-color); font-family: var(--font-ui); font-size: 11.5px; }
.cm-seq-frame { fill: none; stroke: var(--border-color); stroke-width: 1.3; }
.cm-seq-frame-tag { fill: var(--sidebar-active); stroke: var(--border-color); stroke-width: 1; }
.cm-seq-frame-label { fill: var(--text-color); font-family: var(--font-ui); font-size: 10.5px; font-weight: 600; }
.cm-seq-frame-div { stroke: var(--border-color); stroke-width: 1.1; }
.cm-diagram-title { fill: var(--heading-color); font-family: var(--font-ui); font-size: 14px; font-weight: 600; }
.cm-pie-slice { stroke: var(--bg-color); stroke-width: 1.5; }
.cm-pie-pct { fill: #fff; font-family: var(--font-ui); font-size: 11.5px; font-weight: 600; }
.cm-legend-text { fill: var(--text-color); font-family: var(--font-ui); font-size: 12px; }
.cm-state-start { fill: var(--accent-color); }
.cm-state-end-outer { fill: var(--bg-color); stroke: var(--accent-color); stroke-width: 1.8; }
.cm-class-title { fill: var(--heading-color); font-family: var(--font-ui); font-size: 13px; font-weight: 700; }
.cm-class-member { fill: var(--text-color); font-family: var(--font-mono); font-size: 11.5px; }
.cm-gantt-grid { stroke: var(--border-color); stroke-width: 1; stroke-dasharray: 3,3; }
.cm-gantt-label { fill: var(--text-color); font-family: var(--font-ui); font-size: 12px; }
.cm-gantt-bar { fill: var(--accent-color); }
.cm-gantt-done { fill: #10b981; }
.cm-gantt-active { fill: #3b82f6; }
.cm-gantt-crit { fill: #ef4444; }
.cm-gantt-milestone { fill: #f59e0b; }
.hl-keyword { color: var(--hl-kw); font-weight: 500; }
.hl-string { color: var(--hl-str); }
.hl-number { color: var(--hl-num); }
.hl-comment { color: var(--hl-com); font-style: italic; }
.hl-func { color: var(--hl-fn); }
.hl-type { color: var(--hl-type); }
.hl-attr { color: var(--hl-attr); }
.hl-tag { color: var(--hl-tag); }
</style>${customStyleTag}
</head>
<body><article>${res.html}</article></body>
</html>`;
        }
    };

    // Register Electron IPC native-call listener before signaling ready
    if (global.juiceBridge && typeof global.juiceBridge.onNativeCall === 'function') {
        global.juiceBridge.onNativeCall((fnName, args) => {
            if (global.JuiceApp && typeof global.JuiceApp[fnName] === 'function') {
                global.JuiceApp[fnName](...(Array.isArray(args) ? args : []));
            }
        });
    }

    // Signal native host that WebView DOM is ready
    sendToNative('ready');
})(window);
