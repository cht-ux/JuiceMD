// JuiceMD Floating Text Selection Toolbar & Smart Inline Style Engine
(function (global) {
    'use strict';

    // ==================== Pure Style & Formatting Helpers (Unit-Testable) ====================
    function parseStyleString(styleStr) {
        const map = new Map();
        if (!styleStr) return map;
        for (const part of String(styleStr).split(';')) {
            const idx = part.indexOf(':');
            if (idx === -1) continue;
            const k = part.slice(0, idx).trim().toLowerCase();
            const v = part.slice(idx + 1).trim();
            if (k && v) map.set(k, v);
        }
        return map;
    }

    function serializeStyleMap(map) {
        const parts = [];
        for (const [k, v] of map.entries()) {
            if (v !== '' && v !== null && v !== undefined) {
                parts.push(`${k}:${v}`);
            }
        }
        return parts.join(';');
    }

    function applySpanStyle(text, styleUpdates) {
        const src = String(text || '');
        const outerSpan = src.match(/^<span\s+style="([^"]*)">([\s\S]*)<\/span>$/i);
        let styleMap;
        let inner;

        if (outerSpan && !outerSpan[2].includes('<span')) {
            styleMap = parseStyleString(outerSpan[1]);
            inner = outerSpan[2];
        } else {
            styleMap = new Map();
            inner = src;
        }

        for (const [prop, val] of Object.entries(styleUpdates || {})) {
            const key = prop.toLowerCase();
            if (!val) {
                styleMap.delete(key);
                if (key === 'background-color') {
                    styleMap.delete('padding');
                    styleMap.delete('border-radius');
                }
            } else {
                styleMap.set(key, val);
                if (key === 'background-color') {
                    styleMap.set('padding', '0 3px');
                    styleMap.set('border-radius', '3px');
                }
            }
        }

        const css = serializeStyleMap(styleMap);
        return css ? `<span style="${css}">${inner}</span>` : inner;
    }

    function toggleWrap(text, pre, suf) {
        const s = String(text || '');
        if (s.startsWith(pre) && s.endsWith(suf) && s.length >= pre.length + suf.length) {
            return s.slice(pre.length, s.length - suf.length);
        }
        return pre + s + suf;
    }

    function clearFormatting(text) {
        let s = String(text || '');
        let prev;
        let guard = 0;
        do {
            prev = s;
            guard++;
            s = s
                .replace(/<span\b[^>]*>([\s\S]*?)<\/span>/gi, '$1')
                .replace(/<font\b[^>]*>([\s\S]*?)<\/font>/gi, '$1')
                .replace(/<(u|mark|strong|em|del|s|b|i|code)>([\s\S]*?)<\/\1>/gi, '$2')
                .replace(/\*\*\*([\s\S]+?)\*\*\*/g, '$1')
                .replace(/___([\s\S]+?)___/g, '$1')
                .replace(/\*\*([\s\S]+?)\*\*/g, '$1')
                .replace(/__([\s\S]+?)__/g, '$1')
                .replace(/~~([\s\S]+?)~~/g, '$1')
                .replace(/==([\s\S]+?)==/g, '$1')
                .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '$1')
                .replace(/`([^`\n]+)`/g, '$1')
                .replace(/^\$([^$\n]+)\$$/, '$1');
        } while (s !== prev && guard < 10);
        return s;
    }

    // Locate the N-th occurrence of `needle` inside `raw` and optionally expand to immediate inline wrappers
    function locateInBlockRaw(raw, needle, occurrenceIndex, expandMode) {
        if (!raw || !needle) return null;
        let searchFrom = 0;
        let foundAt = -1;
        let seen = 0;

        while (searchFrom <= raw.length) {
            const idx = raw.indexOf(needle, searchFrom);
            if (idx === -1) break;
            foundAt = idx;
            if (seen === occurrenceIndex) break;
            seen++;
            searchFrom = idx + Math.max(1, needle.length);
        }

        if (foundAt === -1) return null;
        let start = foundAt;
        let end = foundAt + needle.length;

        // Smart wrapper expansion so repeated styling merges cleanly and toggles unwrap cleanly
        if (expandMode === 'span') {
            const before = raw.slice(0, start);
            const after = raw.slice(end);
            const openMatch = before.match(/<span\s+style="[^"]*">$/i);
            if (openMatch && /^<\/span>/i.test(after)) {
                start -= openMatch[0].length;
                end += 7;
            }
        } else if (expandMode === 'all') {
            let expanded = true;
            let guard = 0;
            while (expanded && guard < 10) {
                expanded = false;
                guard++;
                const before = raw.slice(0, start);
                const after = raw.slice(end);
                const pairs = [
                    [/<span\s+style="[^"]*">$/i, /^<\/span>/i],
                    [/<font\b[^>]*>$/i, /^<\/font>/i],
                    [/<u>$/i, /^<\/u>/i],
                    [/<mark>$/i, /^<\/mark>/i],
                    [/\*\*\*$/, /^\*\*\*/],
                    [/\*\*$/, /^\*\*/],
                    [/~~$/, /^~~/],
                    [/==$/, /^==/],
                    [/\*$/, /^\*/],
                    [/`$/, /^`/],
                    [/\$$/, /^\$/]
                ];
                for (const [bRe, aRe] of pairs) {
                    const bm = before.match(bRe);
                    const am = after.match(aRe);
                    if (bm && am) {
                        start -= bm[0].length;
                        end += am[0].length;
                        expanded = true;
                        break;
                    }
                }
            }
        } else if (Array.isArray(expandMode) && expandMode.length === 2) {
            const [pre, suf] = expandMode;
            if (raw.slice(start - pre.length, start) === pre && raw.slice(end, end + suf.length) === suf) {
                start -= pre.length;
                end += suf.length;
            }
        }

        return { start, end, slice: raw.slice(start, end) };
    }

    global.CarbonStyle = {
        applySpanStyle,
        toggleWrap,
        clearFormatting,
        locateInBlockRaw
    };

    // ==================== Floating Selection Toolbar Controller ====================
    const TEXT_COLORS = [
        { label: '默认', value: '' },
        { label: '红色', value: '#e5484d' },
        { label: '橙色', value: '#f76b15' },
        { label: '琥珀', value: '#d97706' },
        { label: '绿色', value: '#2b9a66' },
        { label: '青色', value: '#0d9488' },
        { label: '蓝色', value: '#2563eb' },
        { label: '紫色', value: '#7c3aed' },
        { label: '粉色', value: '#db2777' },
        { label: '灰色', value: '#6b7280' }
    ];

    const FILL_COLORS = [
        { label: '无填充', value: '' },
        { label: '经典黄', value: '#fff3a3' },
        { label: '暖橙', value: '#ffe0b2' },
        { label: '柔粉', value: '#ffd6e7' },
        { label: '浅红', value: '#fecaca' },
        { label: '薄荷绿', value: '#bbf7d0' },
        { label: '天蓝', value: '#bae6fd' },
        { label: '淡紫', value: '#e9d5ff' },
        { label: '浅灰', value: '#e5e7eb' },
        { label: '荧光绿', value: '#d9f99d' }
    ];

    const FONT_FAMILIES = [
        { label: '默认字体', value: '' },
        { label: '苹方无衬线', value: "'PingFang SC', -apple-system, sans-serif" },
        { label: '宋体衬线', value: "'Songti SC', 'STSong', Georgia, serif" },
        { label: '楷体', value: "'Kaiti SC', 'STKaiti', serif" },
        { label: '圆体', value: "'Yuanti SC', 'STYuanti', sans-serif" },
        { label: '黑体', value: "'Heiti SC', 'STHeiti', sans-serif" },
        { label: '等宽代码体', value: "'SF Mono', Menlo, Monaco, monospace" },
        { label: 'Georgia 衬线', value: "Georgia, 'Times New Roman', serif" }
    ];

    const FONT_SIZES = [
        { label: '默认字号', value: '' },
        { label: '12px', value: '12px' },
        { label: '14px', value: '14px' },
        { label: '16px', value: '16px' },
        { label: '18px', value: '18px' },
        { label: '20px', value: '20px' },
        { label: '24px', value: '24px' },
        { label: '28px', value: '28px' },
        { label: '32px', value: '32px' }
    ];

    class SelectionToolbar {
        constructor(options) {
            this.toolbarEl = options.toolbarEl;
            this.editor = options.editor;
            this.writeEl = options.writeEl;
            this.sourceTextarea = options.sourceTextarea;
            this.sendToNative = options.sendToNative;
            this.onToast = options.onToast || (() => {});
            this.onFindText = options.onFindText || (() => {});
            this.onNeedApiKey = options.onNeedApiKey || (() => {});
            this.onNeedAskSettings = options.onNeedAskSettings || (() => {});
            this.getDefaultTargetLang = options.getDefaultTargetLang || (() => 'auto');
            this.getAskModelLabel = options.getAskModelLabel || (() => 'deepseek-chat');
            this.getDocTitle = options.getDocTitle || (() => '');

            this.currentTarget = null; // { kind: 'textarea' | 'rendered', ... }
            this.activeSubpanel = null;
            this.pendingPasteTarget = null;
            this.lastPointer = { x: 0, y: 0 };
            this._showTimer = null;

            // Streaming translation state
            this.transSeq = 0;
            this.activeTransReqId = null;
            this.activeTransResult = '';
            this.activeTransStreaming = false;
            this.activeTransLang = 'auto';
            this.transBodyEl = null;
            this.transStopBtn = null;
            this.transActionsEl = null;

            // Streaming Ask AI state (multi-turn per selection)
            this.askSeq = 0;
            this.activeAskReqId = null;
            this.activeAskStreaming = false;
            this.askHistory = []; // [{ role: 'user'|'assistant', content }]
            this.askCurrentContent = '';
            this.askCurrentReasoning = '';
            this.askChatEl = null;
            this.askActiveMsgEl = null;
            this.askSendBtn = null;
            this.askStopBtn = null;
            this.askInputEl = null;
            this.askActionsEl = null;
            this.askSelectedRaw = '';

            this._buildUI();
            this._bindEvents();
        }

        _fmtKey(text) {
            return (global.JuicePlatform && typeof global.JuicePlatform.formatShortcutText === 'function')
                ? global.JuicePlatform.formatShortcutText(text)
                : text;
        }

        _buildUI() {
            const el = this.toolbarEl;
            const k = (s) => this._fmtKey(s);
            el.innerHTML = `
                <div class="sel-tb-row">
                    <button type="button" class="sel-btn" data-act="copy" title="${k('复制 (⌘C)')}">复制</button>
                    <button type="button" class="sel-btn sel-edit-only" data-act="cut" title="${k('剪切 (⌘X)')}">剪切</button>
                    <button type="button" class="sel-btn sel-edit-only" data-act="paste" title="${k('粘贴替换 (⌘V)')}">粘贴</button>
                    <span class="sel-sep sel-edit-only"></span>
                    <button type="button" class="sel-btn sel-icon sel-edit-only" data-act="bold" title="${k('加粗 (⌘B)')}"><b>B</b></button>
                    <button type="button" class="sel-btn sel-icon sel-edit-only" data-act="italic" title="${k('倾斜 (⌘I)')}"><i>I</i></button>
                    <button type="button" class="sel-btn sel-icon sel-edit-only" data-act="underline" title="${k('下划线 (⌘U)')}"><u>U</u></button>
                    <button type="button" class="sel-btn sel-icon sel-edit-only" data-act="strike" title="${k('中划线 (⌘⇧X)')}"><s>S</s></button>
                    <button type="button" class="sel-btn sel-icon sel-edit-only" data-act="code" title="行内代码"><code>&lt;/&gt;</code></button>
                    <span class="sel-sep sel-edit-only"></span>
                    <button type="button" class="sel-btn sel-drop sel-edit-only" data-panel="font" title="修改字体">字体 ▾</button>
                    <button type="button" class="sel-btn sel-drop sel-edit-only" data-panel="size" title="修改字号">字号 ▾</button>
                    <button type="button" class="sel-btn sel-icon sel-color-btn sel-edit-only" data-panel="color" title="文字颜色">
                        <span class="sel-color-a">A</span><span class="sel-color-bar" id="sel-text-color-bar"></span>
                    </button>
                    <button type="button" class="sel-btn sel-icon sel-color-btn sel-edit-only" data-panel="fill" title="填充颜色 / 高亮背景">
                        <span class="sel-fill-swatch" id="sel-fill-color-bar">bg</span>
                    </button>
                    <span class="sel-sep sel-edit-only"></span>
                    <button type="button" class="sel-btn sel-icon sel-edit-only" data-panel="link" title="${k('添加超链接 (⌘K)')}">🔗</button>
                    <button type="button" class="sel-btn sel-icon sel-edit-only" data-act="math" title="转为行内公式 ($...$)">Σ</button>
                    <button type="button" class="sel-btn sel-icon sel-edit-only" data-act="clear" title="清除所有格式与样式">清除</button>
                    <span class="sel-sep"></span>
                    <button type="button" class="sel-btn sel-icon" data-panel="translate" title="${k('翻译选中文字 (⌥T)')}">译</button>
                    <button type="button" class="sel-btn sel-icon" data-panel="ask" title="${k('AI 询问选中文字 (⌥A)')}">问</button>
                    <button type="button" class="sel-btn sel-icon" data-act="find" title="在文档中查找所选文字">🔍</button>
                    <span class="sel-count" id="sel-char-count">0 字</span>
                </div>
                <div class="sel-subpanel hidden" id="sel-subpanel"></div>
            `;

            this.subpanelEl = el.querySelector('#sel-subpanel');
            this.charCountEl = el.querySelector('#sel-char-count');
            this.textColorBar = el.querySelector('#sel-text-color-bar');
            this.fillColorBar = el.querySelector('#sel-fill-color-bar');
        }

        _bindEvents() {
            // Keep selection alive when clicking toolbar buttons (allow focus inside subpanel inputs/selects)
            this.toolbarEl.addEventListener('mousedown', (e) => {
                if (e.target.closest('input, select')) return;
                e.preventDefault();
                e.stopPropagation();
            });

            this.toolbarEl.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelBtn = e.target.closest('[data-panel]');
                if (panelBtn) {
                    const name = panelBtn.dataset.panel;
                    if (this.activeSubpanel === name) this._closeSubpanel();
                    else this._openSubpanel(name);
                    return;
                }
                const actBtn = e.target.closest('[data-act]');
                if (actBtn) {
                    this._closeSubpanel();
                    this._executeAction(actBtn.dataset.act);
                }
            });

            // Track pointer release to position toolbar near textarea selections
            document.addEventListener('mouseup', (e) => {
                if (this.toolbarEl.contains(e.target)) return;
                this.lastPointer = { x: e.clientX, y: e.clientY };
                clearTimeout(this._showTimer);
                this._showTimer = setTimeout(() => this.refreshFromSelection(), 20);
            });

            document.addEventListener('keyup', (e) => {
                if (this.toolbarEl.contains(e.target)) return;
                if (e.key === 'Escape') {
                    this.hide();
                    return;
                }
                if (e.shiftKey || e.metaKey || e.ctrlKey) {
                    clearTimeout(this._showTimer);
                    this._showTimer = setTimeout(() => this.refreshFromSelection(), 40);
                }
            });

            // Hide when clicking outside or scrolling
            document.addEventListener('mousedown', (e) => {
                if (!this.toolbarEl.contains(e.target)) {
                    this.hide();
                }
            });

            if (this.editor.scrollerEl) {
                this.editor.scrollerEl.addEventListener('scroll', () => {
                    if (!this.toolbarEl.classList.contains('hidden')) this.hide();
                }, { passive: true });
            }
        }

        hide() {
            this._closeSubpanel();
            this.toolbarEl.classList.add('hidden');
            this.currentTarget = null;
        }

        _closeSubpanel() {
            if (this.activeTransStreaming) {
                this.sendToNative('cancelSelectionTranslation');
                this.activeTransStreaming = false;
                this.activeTransReqId = null;
            }
            if (this.activeAskStreaming) {
                this.sendToNative('cancelAskSelection');
                this.activeAskStreaming = false;
                this.activeAskReqId = null;
            }
            this.activeSubpanel = null;
            this.transBodyEl = null;
            this.transStopBtn = null;
            this.transActionsEl = null;
            this.askChatEl = null;
            this.askActiveMsgEl = null;
            this.askSendBtn = null;
            this.askStopBtn = null;
            this.askInputEl = null;
            this.askActionsEl = null;
            this.subpanelEl.classList.add('hidden');
            this.subpanelEl.innerHTML = '';
            this.toolbarEl.querySelectorAll('[data-panel]').forEach(b => b.classList.remove('is-active'));
        }

        triggerTranslateShortcut() {
            const target = this._captureSelection() || this.currentTarget;
            if (!target) {
                this.onToast('请先选中需要翻译的文字');
                return;
            }
            this.currentTarget = target;
            this.toolbarEl.classList.toggle('is-readonly', Boolean(this.editor.readOnly));
            const charLen = target.text.replace(/\s/g, '').length;
            this.charCountEl.textContent = `${charLen} 字`;
            this.toolbarEl.classList.remove('hidden');
            this._positionToolbar(target.rect);
            this._openSubpanel('translate');
        }

        triggerAskShortcut() {
            const target = this._captureSelection() || this.currentTarget;
            if (!target) {
                this.onToast('请先选中需要询问的文字');
                return;
            }
            this.currentTarget = target;
            this.toolbarEl.classList.toggle('is-readonly', Boolean(this.editor.readOnly));
            const charLen = target.text.replace(/\s/g, '').length;
            this.charCountEl.textContent = `${charLen} 字`;
            this.toolbarEl.classList.remove('hidden');
            this._positionToolbar(target.rect);
            this._openSubpanel('ask');
        }

        refreshFromSelection() {
            const target = this._captureSelection();
            if (!target) {
                this.hide();
                return;
            }
            this.currentTarget = target;
            this._closeSubpanel();

            const readOnly = Boolean(this.editor.readOnly);
            this.toolbarEl.classList.toggle('is-readonly', readOnly);

            const charLen = target.text.replace(/\s/g, '').length;
            this.charCountEl.textContent = `${charLen} 字`;

            this.toolbarEl.classList.remove('hidden');
            this._positionToolbar(target.rect);
        }

        _captureSelection() {
            const active = document.activeElement;

            // Case 1: Active block textarea OR source code textarea
            if (active && active.tagName === 'TEXTAREA' &&
                (active === this.sourceTextarea || this.writeEl.contains(active))) {
                const start = active.selectionStart;
                const end = active.selectionEnd;
                if (end <= start) return null;
                const text = active.value.slice(start, end);
                if (!text.trim()) return null;
                const taRect = active.getBoundingClientRect();
                const cx = this.lastPointer.x || (taRect.left + taRect.width / 2);
                const cy = this.lastPointer.y || (taRect.top + 36);
                return {
                    kind: 'textarea',
                    ta: active,
                    start,
                    end,
                    text,
                    rect: { left: cx - 40, right: cx + 40, top: cy - 18, bottom: cy + 12, width: 80, height: 30 }
                };
            }

            // Case 2: Rendered DOM selection inside #write
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
            const range = sel.getRangeAt(0);
            const text = sel.toString();
            if (!text || !text.trim()) return null;

            const container = range.commonAncestorContainer;
            const nodeEl = container.nodeType === 1 ? container : container.parentElement;
            if (!nodeEl || !this.writeEl.contains(nodeEl)) return null;

            const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
            const endEl = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
            const startBlock = startEl && startEl.closest('.md-block');
            const endBlock = endEl && endEl.closest('.md-block');
            if (!startBlock) return null;

            // Multi-block selection: allow Copy / Find; single-block selection allows full editing
            const sameBlock = Boolean(endBlock && startBlock === endBlock);
            const blockIndex = sameBlock ? Number(startBlock.dataset.index) : -1;

            let occurrenceIndex = 0;
            if (sameBlock) {
                try {
                    const prefixRange = document.createRange();
                    prefixRange.setStart(startBlock, 0);
                    prefixRange.setEnd(range.startContainer, range.startOffset);
                    const prefix = prefixRange.toString();
                    let pos = 0;
                    while ((pos = prefix.indexOf(text, pos)) !== -1) {
                        occurrenceIndex++;
                        pos += Math.max(1, text.length);
                    }
                } catch (_) {
                    occurrenceIndex = 0;
                }
            }

            const rect = range.getBoundingClientRect();
            if (!rect || (rect.width === 0 && rect.height === 0)) return null;

            return {
                kind: 'rendered',
                sameBlock,
                blockIndex,
                occurrenceIndex,
                text,
                rect
            };
        }

        _positionToolbar(rect) {
            const tb = this.toolbarEl;
            const tbRect = tb.getBoundingClientRect();
            const margin = 10;
            let left = rect.left + (rect.width / 2) - (tbRect.width / 2);
            left = Math.max(margin, Math.min(window.innerWidth - tbRect.width - margin, left));

            let top = rect.top - tbRect.height - 10;
            if (top < 46) {
                top = rect.bottom + 10;
            }
            top = Math.max(44, Math.min(window.innerHeight - tbRect.height - 38, top));

            tb.style.left = Math.round(left) + 'px';
            tb.style.top = Math.round(top) + 'px';
        }

        _openSubpanel(name) {
            this.activeSubpanel = name;
            this.toolbarEl.querySelectorAll('[data-panel]').forEach(b => {
                b.classList.toggle('is-active', b.dataset.panel === name);
            });
            const sp = this.subpanelEl;
            sp.innerHTML = '';

            if (name === 'font') {
                const list = document.createElement('div');
                list.className = 'sel-option-grid sel-font-grid';
                FONT_FAMILIES.forEach(f => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'sel-option-btn';
                    btn.textContent = f.label;
                    if (f.value) btn.style.fontFamily = f.value;
                    btn.addEventListener('click', () => {
                        this._applyStyle({ 'font-family': f.value });
                        this._closeSubpanel();
                    });
                    list.appendChild(btn);
                });
                sp.appendChild(list);
            } else if (name === 'size') {
                const list = document.createElement('div');
                list.className = 'sel-option-grid sel-size-grid';
                FONT_SIZES.forEach(sz => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'sel-option-btn';
                    btn.textContent = sz.label;
                    btn.addEventListener('click', () => {
                        this._applyStyle({ 'font-size': sz.value });
                        this._closeSubpanel();
                    });
                    list.appendChild(btn);
                });
                sp.appendChild(list);
            } else if (name === 'color' || name === 'fill') {
                const isFill = name === 'fill';
                const palette = isFill ? FILL_COLORS : TEXT_COLORS;
                const prop = isFill ? 'background-color' : 'color';

                const wrap = document.createElement('div');
                wrap.className = 'sel-swatch-wrap';
                palette.forEach(c => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'sel-swatch-btn' + (!c.value ? ' is-reset' : '');
                    btn.title = c.label;
                    if (c.value) {
                        btn.style.background = c.value;
                    } else {
                        btn.textContent = '⊘';
                    }
                    btn.addEventListener('click', () => {
                        if (!isFill && c.value) this.textColorBar.style.background = c.value;
                        if (isFill && c.value) this.fillColorBar.style.background = c.value;
                        this._applyStyle({ [prop]: c.value });
                        this._closeSubpanel();
                    });
                    wrap.appendChild(btn);
                });

                // Custom color picker input
                const customLabel = document.createElement('label');
                customLabel.className = 'sel-custom-color';
                customLabel.title = '自定义颜色';
                customLabel.innerHTML = `<span>自定义</span><input type="color" value="${isFill ? '#fff3a3' : '#2563eb'}">`;
                const colorInput = customLabel.querySelector('input');
                colorInput.addEventListener('change', () => {
                    const val = colorInput.value;
                    if (!isFill) this.textColorBar.style.background = val;
                    else this.fillColorBar.style.background = val;
                    this._applyStyle({ [prop]: val });
                    this._closeSubpanel();
                });

                sp.appendChild(wrap);
                sp.appendChild(customLabel);
            } else if (name === 'link') {
                const row = document.createElement('div');
                row.className = 'sel-link-row';
                row.innerHTML = `
                    <input type="text" class="sel-link-input" placeholder="输入链接地址 https://..." autocomplete="off" spellcheck="false">
                    <button type="button" class="sel-link-apply">应用</button>
                `;
                const input = row.querySelector('input');
                const applyBtn = row.querySelector('button');
                const commitLink = () => {
                    const url = input.value.trim();
                    if (!url) return;
                    this._transformSelection(sel => `[${sel}](${url})`, null);
                    this._closeSubpanel();
                };
                applyBtn.addEventListener('click', commitLink);
                input.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') { e.preventDefault(); commitLink(); }
                    else if (e.key === 'Escape') { this._closeSubpanel(); }
                });
                sp.appendChild(row);
                setTimeout(() => input.focus(), 10);
            } else if (name === 'translate') {
                this._renderTranslateSubpanel(sp, false);
            } else if (name === 'ask') {
                this._renderAskSubpanel(sp);
            }

            sp.classList.remove('hidden');
            // Re-clamp toolbar within viewport if subpanel extends beyond right/bottom edge
            const tbRect = this.toolbarEl.getBoundingClientRect();
            if (tbRect.right > window.innerWidth - 10) {
                this.toolbarEl.style.left = Math.max(10, Math.round(window.innerWidth - tbRect.width - 10)) + 'px';
            }
            if (tbRect.bottom > window.innerHeight - 36) {
                const newTop = Math.max(44, window.innerHeight - tbRect.height - 38);
                this.toolbarEl.style.top = Math.round(newTop) + 'px';
            }
        }

        _renderTranslateSubpanel(sp, bypassCache) {
            if (!this.currentTarget) return;
            this.activeTransLang = this.activeTransLang || this.getDefaultTargetLang() || 'auto';
            const readOnly = Boolean(this.editor.readOnly);

            const panel = document.createElement('div');
            panel.className = 'sel-trans-panel';
            panel.innerHTML = `
                <div class="sel-trans-header">
                    <select class="sel-trans-lang" aria-label="目标语言">
                        <option value="auto">自动互译 (外文 ↔ 中文)</option>
                        <option value="zh-CN">译为 简体中文</option>
                        <option value="en">译为 English</option>
                        <option value="ja">译为 日本語</option>
                        <option value="ko">译为 한국어</option>
                        <option value="fr">译为 Français</option>
                        <option value="de">译为 Deutsch</option>
                    </select>
                    <div class="sel-trans-head-btns">
                        <button type="button" class="sel-btn" data-tr-act="stop">停止</button>
                        <button type="button" class="sel-btn" data-tr-act="retry" title="跳过缓存重新翻译">↻ 重译</button>
                        <button type="button" class="sel-btn" data-tr-act="settings" title="翻译设置">⚙</button>
                    </div>
                </div>
                <div class="sel-trans-body"></div>
                <div class="sel-trans-actions hidden">
                    <button type="button" class="settings-sub-btn" data-tr-act="copy">复制译文</button>
                    ${readOnly ? '' : '<button type="button" class="settings-primary-btn" data-tr-act="replace">替换原文</button>'}
                </div>
            `;

            const langSelect = panel.querySelector('.sel-trans-lang');
            langSelect.value = this.activeTransLang;
            this.transBodyEl = panel.querySelector('.sel-trans-body');
            this.transStopBtn = panel.querySelector('[data-tr-act="stop"]');
            this.transActionsEl = panel.querySelector('.sel-trans-actions');

            langSelect.addEventListener('change', () => {
                this.activeTransLang = langSelect.value;
                this._startSelectionTranslation(false);
            });

            panel.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-tr-act]');
                if (!btn) return;
                const act = btn.dataset.trAct;
                if (act === 'stop') {
                    this.sendToNative('cancelSelectionTranslation');
                    this.activeTransStreaming = false;
                    this._finishTranslateUI();
                } else if (act === 'retry') {
                    this._startSelectionTranslation(true);
                } else if (act === 'settings') {
                    this.hide();
                    this.onNeedApiKey();
                } else if (act === 'copy') {
                    this._copyToClipboard(this.activeTransResult);
                    this.onToast('已复制译文');
                    this.hide();
                } else if (act === 'replace') {
                    if (!this.activeTransResult) return;
                    this._transformSelection(() => this.activeTransResult, null);
                    this.onToast('已替换为译文');
                    this.hide();
                }
            });

            sp.appendChild(panel);
            this._startSelectionTranslation(bypassCache);
        }

        _startSelectionTranslation(bypassCache) {
            if (!this.currentTarget || !this.transBodyEl) return;
            const reqId = `sel_${++this.transSeq}`;
            this.activeTransReqId = reqId;
            this.activeTransResult = '';
            this.activeTransStreaming = true;

            this.transBodyEl.classList.remove('is-error');
            this.transBodyEl.innerHTML = '<span class="sel-trans-text"></span><span class="sel-trans-cursor"></span>';
            if (this.transStopBtn) this.transStopBtn.classList.remove('hidden');
            if (this.transActionsEl) this.transActionsEl.classList.add('hidden');

            // Use raw Markdown slice when possible so inline code/math/links survive translation!
            let sourceText = this.currentTarget.text;
            if (this.currentTarget.kind === 'rendered' && this.currentTarget.sameBlock && this.currentTarget.blockIndex >= 0) {
                const blk = this.editor.blocks[this.currentTarget.blockIndex];
                if (blk) {
                    const loc = locateInBlockRaw(blk.raw, this.currentTarget.text, this.currentTarget.occurrenceIndex, 'all');
                    if (loc && loc.slice) sourceText = loc.slice;
                }
            }

            this.sendToNative('translateSelection', {
                requestID: reqId,
                text: sourceText,
                targetLang: this.activeTransLang,
                bypassCache: Boolean(bypassCache)
            });
        }

        onTranslateDelta(payload) {
            if (!payload || payload.requestID !== this.activeTransReqId || !this.transBodyEl) return;
            this.activeTransResult += payload.delta || '';
            const span = this.transBodyEl.querySelector('.sel-trans-text');
            if (span) span.textContent = this.activeTransResult;
            this.transBodyEl.scrollTop = this.transBodyEl.scrollHeight;
        }

        onTranslateDone(payload) {
            if (!payload || payload.requestID !== this.activeTransReqId || !this.transBodyEl) return;
            if (payload.result) this.activeTransResult = payload.result;
            this.activeTransStreaming = false;
            this._finishTranslateUI();
        }

        onTranslateError(payload) {
            if (!payload || payload.requestID !== this.activeTransReqId || !this.transBodyEl) return;
            this.activeTransStreaming = false;
            if (this.transStopBtn) this.transStopBtn.classList.add('hidden');
            this.transBodyEl.classList.add('is-error');
            this.transBodyEl.textContent = payload.message || '翻译失败';
            if (payload.needApiKey) {
                this.hide();
                this.onToast(payload.message || '请先配置 DeepSeek API Key');
                this.onNeedApiKey();
            }
        }

        _finishTranslateUI() {
            if (this.transStopBtn) this.transStopBtn.classList.add('hidden');
            if (this.transBodyEl) {
                const cursor = this.transBodyEl.querySelector('.sel-trans-cursor');
                if (cursor) cursor.remove();
                const span = this.transBodyEl.querySelector('.sel-trans-text');
                if (span) span.textContent = this.activeTransResult;
            }
            if (this.transActionsEl && this.activeTransResult) {
                this.transActionsEl.classList.remove('hidden');
            }
        }

        // ==================== Streaming Selection Ask AI (问) ====================
        _renderAskSubpanel(sp) {
            if (!this.currentTarget) return;
            const readOnly = Boolean(this.editor.readOnly);
            this.askHistory = [];
            this.askCurrentContent = '';
            this.askCurrentReasoning = '';
            this.askSelectedRaw = this.currentTarget.text;

            if (this.currentTarget.kind === 'rendered' && this.currentTarget.sameBlock && this.currentTarget.blockIndex >= 0) {
                const blk = this.editor.blocks[this.currentTarget.blockIndex];
                if (blk) {
                    const loc = locateInBlockRaw(blk.raw, this.currentTarget.text, this.currentTarget.occurrenceIndex, 'all');
                    if (loc && loc.slice) this.askSelectedRaw = loc.slice;
                }
            }

            const modelLabel = this.getAskModelLabel();
            const previewText = this.currentTarget.text.replace(/\s+/g, ' ').trim();

            const panel = document.createElement('div');
            panel.className = 'sel-ask-panel';
            panel.innerHTML = `
                <div class="sel-trans-header">
                    <span class="settings-key-status">AI 询问 · ${global.CarbonMarkdown.escapeHtml(modelLabel)}</span>
                    <div class="sel-trans-head-btns">
                        <button type="button" class="sel-btn hidden" data-ask-act="stop">停止</button>
                        <button type="button" class="sel-btn" data-ask-act="reset" title="清空当前对话">清空</button>
                        <button type="button" class="sel-btn" data-ask-act="settings" title="AI 问答设置">⚙</button>
                    </div>
                </div>
                <div class="sel-ask-quote"></div>
                <div class="sel-ask-chips">
                    <button type="button" class="sel-ask-chip" data-ask-preset="请用通俗易懂的方式解释这段内容的含义。">解释含义</button>
                    <button type="button" class="sel-ask-chip" data-ask-preset="请简明总结这段内容的核心要点。">总结要点</button>
                    <button type="button" class="sel-ask-chip" data-ask-preset="请举一个具体例子来说明这段内容。">举例说明</button>
                    <button type="button" class="sel-ask-chip" data-ask-preset="请帮我润色改写这段文字，使其更清晰专业，只输出改写结果。">润色改写</button>
                </div>
                <div class="sel-ask-chat hidden"></div>
                <div class="sel-ask-input-row">
                    <input type="text" class="sel-ask-input" placeholder="输入针对所选内容的问题，按回车发送…" autocomplete="off">
                    <button type="button" class="settings-primary-btn" data-ask-act="send">发送</button>
                </div>
                <div class="sel-trans-actions hidden">
                    <button type="button" class="settings-sub-btn" data-ask-act="copy">复制回答</button>
                    ${readOnly ? '' : '<button type="button" class="settings-primary-btn" data-ask-act="replace">替换原文</button>'}
                </div>
            `;

            panel.querySelector('.sel-ask-quote').textContent = previewText;
            this.askChatEl = panel.querySelector('.sel-ask-chat');
            this.askInputEl = panel.querySelector('.sel-ask-input');
            this.askSendBtn = panel.querySelector('[data-ask-act="send"]');
            this.askStopBtn = panel.querySelector('[data-ask-act="stop"]');
            this.askActionsEl = panel.querySelector('.sel-trans-actions');

            const submitQuestion = (qText) => {
                const q = (qText !== undefined ? qText : this.askInputEl.value).trim();
                if (!q || this.activeAskStreaming) return;
                this.askInputEl.value = '';
                this._startAskRequest(q);
            };

            this.askInputEl.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !e.isComposing) {
                    e.preventDefault();
                    submitQuestion();
                } else if (e.key === 'Escape') {
                    this._closeSubpanel();
                }
            });

            panel.addEventListener('click', (e) => {
                const chip = e.target.closest('[data-ask-preset]');
                if (chip) {
                    submitQuestion(chip.dataset.askPreset);
                    return;
                }
                const btn = e.target.closest('[data-ask-act]');
                if (!btn) return;
                const act = btn.dataset.askAct;
                if (act === 'send') {
                    submitQuestion();
                } else if (act === 'stop') {
                    this.sendToNative('cancelAskSelection');
                    this.activeAskStreaming = false;
                    this._finishAskUI();
                } else if (act === 'reset') {
                    if (this.activeAskStreaming) this.sendToNative('cancelAskSelection');
                    this.activeAskStreaming = false;
                    this.askHistory = [];
                    this.askCurrentContent = '';
                    this.askCurrentReasoning = '';
                    this.askChatEl.innerHTML = '';
                    this.askChatEl.classList.add('hidden');
                    this.askActionsEl.classList.add('hidden');
                    this.askStopBtn.classList.add('hidden');
                    this.askInputEl.focus();
                } else if (act === 'settings') {
                    this.hide();
                    this.onNeedAskSettings();
                } else if (act === 'copy') {
                    const lastAi = this.askCurrentContent || (this.askHistory.filter(m => m.role === 'assistant').pop() || {}).content || '';
                    if (lastAi) {
                        this._copyToClipboard(lastAi);
                        this.onToast('已复制 AI 回答');
                    }
                } else if (act === 'replace') {
                    const lastAi = this.askCurrentContent || (this.askHistory.filter(m => m.role === 'assistant').pop() || {}).content || '';
                    if (!lastAi) return;
                    this._transformSelection(() => lastAi, null);
                    this.onToast('已用 AI 回答替换原文');
                    this.hide();
                }
            });

            sp.appendChild(panel);
            setTimeout(() => this.askInputEl && this.askInputEl.focus(), 10);
        }

        _getSurroundingContext() {
            if (!this.currentTarget || this.currentTarget.kind !== 'rendered' || this.currentTarget.blockIndex < 0) {
                return '';
            }
            const idx = this.currentTarget.blockIndex;
            const from = Math.max(0, idx - 1);
            const to = Math.min(this.editor.blocks.length - 1, idx + 1);
            const parts = [];
            for (let i = from; i <= to; i++) {
                if (this.editor.blocks[i] && this.editor.blocks[i].raw) {
                    parts.push(this.editor.blocks[i].raw);
                }
            }
            return parts.join('\n\n');
        }

        _startAskRequest(question) {
            if (!this.askChatEl) return;
            const reqId = `ask_${++this.askSeq}`;
            this.activeAskReqId = reqId;
            this.activeAskStreaming = true;
            this.askCurrentContent = '';
            this.askCurrentReasoning = '';

            this.askChatEl.classList.remove('hidden');

            const userBubble = document.createElement('div');
            userBubble.className = 'sel-ask-msg is-user';
            userBubble.textContent = question;
            this.askChatEl.appendChild(userBubble);

            const aiBubble = document.createElement('div');
            aiBubble.className = 'sel-ask-msg is-ai';
            aiBubble.innerHTML = '<span class="sel-ask-answer"></span><span class="sel-trans-cursor"></span>';
            this.askChatEl.appendChild(aiBubble);
            this.askActiveMsgEl = aiBubble;
            this.askChatEl.scrollTop = this.askChatEl.scrollHeight;

            if (this.askStopBtn) this.askStopBtn.classList.remove('hidden');
            if (this.askActionsEl) this.askActionsEl.classList.add('hidden');

            const historyToSend = this.askHistory.slice(-8);
            this._pendingAskQuestion = question;

            this.sendToNative('askSelection', {
                requestID: reqId,
                selectedText: this.askSelectedRaw,
                question,
                history: historyToSend,
                docTitle: this.getDocTitle(),
                surroundingContext: this._getSurroundingContext()
            });

            this._reclampToolbar();
        }

        _reclampToolbar() {
            requestAnimationFrame(() => {
                const tbRect = this.toolbarEl.getBoundingClientRect();
                if (tbRect.bottom > window.innerHeight - 36) {
                    const newTop = Math.max(44, window.innerHeight - tbRect.height - 38);
                    this.toolbarEl.style.top = Math.round(newTop) + 'px';
                }
            });
        }

        onAskDelta(payload) {
            if (!payload || payload.requestID !== this.activeAskReqId || !this.askActiveMsgEl) return;
            if (payload.reasoning) this.askCurrentReasoning += payload.reasoning;
            if (payload.delta) this.askCurrentContent += payload.delta;
            this._renderStreamingAskBubble(true);
            if (this.askChatEl) this.askChatEl.scrollTop = this.askChatEl.scrollHeight;
            this._reclampToolbar();
        }

        onAskDone(payload) {
            if (!payload || payload.requestID !== this.activeAskReqId || !this.askActiveMsgEl) return;
            if (payload.result) this.askCurrentContent = payload.result;
            if (payload.reasoning) this.askCurrentReasoning = payload.reasoning;
            this.activeAskStreaming = false;

            if (this._pendingAskQuestion) {
                const userTurn = this.askHistory.length === 0
                    ? `选中的内容：\n${this.askSelectedRaw}\n\n问题：${this._pendingAskQuestion}`
                    : this._pendingAskQuestion;
                this.askHistory.push({ role: 'user', content: userTurn });
                this.askHistory.push({ role: 'assistant', content: this.askCurrentContent });
                this._pendingAskQuestion = null;
            }
            this._finishAskUI();
        }

        onAskError(payload) {
            if (!payload || payload.requestID !== this.activeAskReqId || !this.askActiveMsgEl) return;
            this.activeAskStreaming = false;
            if (this.askStopBtn) this.askStopBtn.classList.add('hidden');
            this.askActiveMsgEl.classList.add('is-error');
            this.askActiveMsgEl.textContent = payload.message || 'AI 问答请求失败';
            if (payload.needApiKey) {
                this.hide();
                this.onToast(payload.message || '请先配置 AI 问答 API Key');
                this.onNeedAskSettings();
            }
        }

        _renderStreamingAskBubble(streaming) {
            if (!this.askActiveMsgEl) return;
            let html = '';
            if (this.askCurrentReasoning) {
                html += `<details class="sel-ask-reasoning"${streaming && !this.askCurrentContent ? ' open' : ''}>` +
                    `<summary>深度思考过程</summary>` +
                    `<div class="sel-ask-reasoning-body">${global.CarbonMarkdown.escapeHtml(this.askCurrentReasoning)}</div></details>`;
            }
            if (this.askCurrentContent) {
                const rendered = global.CarbonMarkdown.renderDocument(this.askCurrentContent, {}).html;
                html += `<div class="sel-ask-answer">${rendered}</div>`;
            }
            if (streaming) {
                html += '<span class="sel-trans-cursor"></span>';
            }
            this.askActiveMsgEl.innerHTML = html;
        }

        _finishAskUI() {
            if (this.askStopBtn) this.askStopBtn.classList.add('hidden');
            this._renderStreamingAskBubble(false);
            if (this.askActionsEl && this.askCurrentContent) {
                this.askActionsEl.classList.remove('hidden');
            }
            if (this.askChatEl) this.askChatEl.scrollTop = this.askChatEl.scrollHeight;
            this._reclampToolbar();
            if (this.askInputEl) this.askInputEl.focus();
        }

        _executeAction(act) {
            if (!this.currentTarget) return;

            if (act === 'copy') {
                this._copyToClipboard(this.currentTarget.text);
                this.onToast('已复制选中内容');
                this.hide();
                return;
            }

            if (act === 'find') {
                const q = this.currentTarget.text.split('\n')[0].trim();
                this.hide();
                if (q) this.onFindText(q);
                return;
            }

            if (this.editor.readOnly) {
                this.onToast(this._fmtKey('当前处于只读阅读模式 (按 ⌘⇧R 解锁)'));
                return;
            }

            if (act === 'cut') {
                this._copyToClipboard(this.currentTarget.text);
                this._transformSelection(() => '', null);
                this.onToast('已剪切选中内容');
                this.hide();
                return;
            }

            if (act === 'paste') {
                this.pendingPasteTarget = this.currentTarget;
                this.sendToNative('requestPaste');
                return;
            }

            const wraps = {
                bold: ['**', '**'],
                italic: ['*', '*'],
                underline: ['<u>', '</u>'],
                strike: ['~~', '~~'],
                code: ['`', '`'],
                math: ['$', '$']
            };
            if (wraps[act]) {
                const [pre, suf] = wraps[act];
                this._transformSelection(s => toggleWrap(s, pre, suf), [pre, suf]);
                this.hide();
                return;
            }

            if (act === 'clear') {
                this._transformSelection(s => clearFormatting(s), 'all');
                this.onToast('已清除选中文字格式');
                this.hide();
            }
        }

        receivePaste(clipboardText) {
            const target = this.pendingPasteTarget || this.currentTarget;
            this.pendingPasteTarget = null;
            if (!target || this.editor.readOnly) return;
            this.currentTarget = target;
            this._transformSelection(() => String(clipboardText || ''), null);
            this.hide();
        }

        _applyStyle(styleUpdates) {
            if (!this.currentTarget || this.editor.readOnly) return;
            this._transformSelection(s => applySpanStyle(s, styleUpdates), 'span');
            this.hide();
        }

        _copyToClipboard(text) {
            this.sendToNative('copyText', { text });
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).catch(() => {});
            }
        }

        _transformSelection(transformer, expandMode) {
            const target = this.currentTarget;
            if (!target) return false;

            // Mode A: Textarea selection (active block or Source Code Mode)
            if (target.kind === 'textarea') {
                const ta = target.ta;
                let start = target.start;
                let end = target.end;
                let slice = ta.value.slice(start, end);

                if (expandMode === 'span') {
                    const before = ta.value.slice(0, start);
                    const after = ta.value.slice(end);
                    const m = before.match(/<span\s+style="[^"]*">$/i);
                    if (m && /^<\/span>/i.test(after)) {
                        start -= m[0].length;
                        end += 7;
                        slice = ta.value.slice(start, end);
                    }
                } else if (Array.isArray(expandMode)) {
                    const [pre, suf] = expandMode;
                    if (ta.value.slice(start - pre.length, start) === pre && ta.value.slice(end, end + suf.length) === suf) {
                        start -= pre.length;
                        end += suf.length;
                        slice = ta.value.slice(start, end);
                    }
                }

                const replaced = transformer(slice);
                ta.value = ta.value.slice(0, start) + replaced + ta.value.slice(end);
                ta.selectionStart = start;
                ta.selectionEnd = start + replaced.length;
                ta.focus();
                ta.dispatchEvent(new Event('input'));
                return true;
            }

            // Mode B: Rendered DOM selection in a single Markdown block
            if (target.kind === 'rendered') {
                if (!target.sameBlock || target.blockIndex < 0) {
                    this.onToast('暂仅支持对同一段落内的选中文字应用样式');
                    return false;
                }
                const blk = this.editor.blocks[target.blockIndex];
                if (!blk) return false;

                const loc = locateInBlockRaw(blk.raw, target.text, target.occurrenceIndex, expandMode);
                if (!loc) {
                    this.onToast('该选区跨越多层格式，请点击该段落进入源码编辑后修改');
                    return false;
                }
                const replaced = transformer(loc.slice);
                const updatedRaw = blk.raw.slice(0, loc.start) + replaced + blk.raw.slice(loc.end);
                this.editor.replaceBlockRaw(target.blockIndex, updatedRaw);
                const sel = window.getSelection();
                if (sel) sel.removeAllRanges();
                return true;
            }

            return false;
        }
    }

    global.SelectionToolbar = SelectionToolbar;
})(window);
