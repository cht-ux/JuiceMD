// JuiceMD Typora-Style Seamless Live-Preview Block Editor Engine
(function (global) {
    'use strict';

    class TyporaEditor {
        constructor(options) {
            this.writeEl = options.writeEl;
            this.scrollerEl = options.scrollerEl;
            this.sourceViewEl = options.sourceViewEl;
            this.sourceTextarea = options.sourceTextarea;
            this.sourceGutter = options.sourceGutter;

            this.onChange = options.onChange || (() => {});
            this.onOutlineChange = options.onOutlineChange || (() => {});
            this.onOpenLink = options.onOpenLink || (() => {});
            this.onToast = options.onToast || (() => {});
            this.onCopyText = options.onCopyText || null;
            this.onOpenLightbox = options.onOpenLightbox || null;
            this.onCopyDiagramSvg = options.onCopyDiagramSvg || null;
            this.onPasteImage = options.onPasteImage || null;
            this.shouldHandlePaste = options.shouldHandlePaste || null;
            this.onBlockRendered = options.onBlockRendered || (() => {});
            this.onDocumentRendered = options.onDocumentRendered || (() => {});
            this.resolveAssetUrl = options.resolveAssetUrl || (u => u);

            this.editorSettings = {
                autoPairBrackets: true,
                tabSize: 4,
                bulletMarker: '-',
                spellcheck: false,
                defaultCodeLang: '',
                softBreakAsBr: true,
                enableEmoji: true
            };

            this.blocks = [];
            this.outline = [];
            this.activeIndex = -1;
            this.sourceMode = false;
            this.readOnly = false;
            this.focusMode = false;
            this.typewriterMode = false;

            this.undoStack = [];
            this.redoStack = [];
            this._originalMarkdown = '';
            this._hasUserEdited = false;
            this._isApplyingHistory = false;
            this._historyTimer = null;
            this._blurTimer = null;
            this._scrollAnimId = null;

            // Find state
            this.findQuery = '';
            this.findOptions = { caseSensitive: false, regex: false };
            this.findMatches = [];
            this.findCurrent = -1;

            this._bindGlobalEvents();
        }

        _cancelSmoothScroll() {
            if (this._scrollAnimId !== null) {
                cancelAnimationFrame(this._scrollAnimId);
                this._scrollAnimId = null;
            }
        }

        smoothScrollTo(targetTop, duration) {
            this._cancelSmoothScroll();
            const scroller = this.scrollerEl;
            const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
            const clampedTarget = Math.max(0, Math.min(maxScroll, targetTop));
            const startTop = scroller.scrollTop;
            const delta = clampedTarget - startTop;
            if (Math.abs(delta) < 1) {
                scroller.scrollTop = clampedTarget;
                return;
            }

            const ms = duration || Math.max(200, Math.min(480, Math.round(180 + Math.abs(delta) * 0.14)));
            const startTime = performance.now();

            const step = (now) => {
                const t = Math.min(1, (now - startTime) / ms);
                // Cubic ease-out for silky ProMotion deceleration
                const eased = 1 - Math.pow(1 - t, 3);
                scroller.scrollTop = startTop + delta * eased;
                if (t < 1) {
                    this._scrollAnimId = requestAnimationFrame(step);
                } else {
                    scroller.scrollTop = clampedTarget;
                    this._scrollAnimId = null;
                }
            };
            this._scrollAnimId = requestAnimationFrame(step);
        }

        _flashElement(el) {
            if (!el) return;
            el.classList.remove('heading-jump-flash');
            void el.offsetWidth;
            el.classList.add('heading-jump-flash');
            setTimeout(() => el.classList.remove('heading-jump-flash'), 1000);
        }

        _bindGlobalEvents() {
            // Cancel programmatic smooth scroll immediately if user manually scrolls
            this.scrollerEl.addEventListener('wheel', () => this._cancelSmoothScroll(), { passive: true });
            this.scrollerEl.addEventListener('touchstart', () => this._cancelSmoothScroll(), { passive: true });

            // Clicking empty canvas BELOW the last block activates or creates a paragraph.
            // Clicking side padding or vertical gaps between blocks simply commits any active block without jumping!
            this.writeEl.addEventListener('mousedown', (e) => {
                if (this.readOnly) return;
                if (e.target !== this.writeEl) return;

                const lastBlockEl = this.writeEl.lastElementChild;
                const isBelowLastBlock = !lastBlockEl || e.clientY > (lastBlockEl.getBoundingClientRect().bottom + 8);

                if (!isBelowLastBlock) {
                    if (this.activeIndex !== -1) {
                        this.commitActiveBlock(true);
                    }
                    return;
                }

                e.preventDefault();
                if (this.blocks.length === 0) {
                    this.blocks.push({ type: 'paragraph', text: '', raw: '' });
                    this.renderAll();
                    this.activateBlock(0, 'end');
                } else {
                    const last = this.blocks[this.blocks.length - 1];
                    if (last.type === 'paragraph') {
                        this.activateBlock(this.blocks.length - 1, 'end');
                    } else {
                        this.blocks.push({ type: 'paragraph', text: '', raw: '' });
                        this.renderAll();
                        this.activateBlock(this.blocks.length - 1, 'end');
                        this._emitChange();
                    }
                }
            });

            // Delegate clicks inside rendered blocks
            this.writeEl.addEventListener('click', (e) => {
                // Copy code button
                const copyBtn = e.target.closest('.md-copy-btn');
                if (copyBtn) {
                    e.stopPropagation();
                    const idx = Number(copyBtn.dataset.copyCode);
                    const blk = this.blocks[idx];
                    if (blk && blk.code !== undefined) {
                        this._copyText(blk.code);
                        copyBtn.textContent = '已复制';
                        setTimeout(() => { copyBtn.textContent = '复制'; }, 1400);
                    }
                    return;
                }

                // Task list checkbox toggle
                const checkbox = e.target.closest('.md-task-checkbox');
                if (checkbox) {
                    e.stopPropagation();
                    const blkIdx = Number(checkbox.dataset.block);
                    const lineIdx = Number(checkbox.dataset.line);
                    this._toggleTaskCheckbox(blkIdx, lineIdx, checkbox.checked);
                    return;
                }

                // TOC jump link
                const tocLink = e.target.closest('.md-toc-item a');
                if (tocLink) {
                    e.preventDefault();
                    e.stopPropagation();
                    const bIdx = tocLink.dataset.blockIndex !== undefined ? Number(tocLink.dataset.blockIndex) : undefined;
                    this.scrollToHeading(tocLink.dataset.tocTarget || tocLink.dataset.headingId, bIdx);
                    return;
                }

                // Footnote jump
                const fnLink = e.target.closest('.md-fn-ref a');
                if (fnLink) {
                    e.preventDefault();
                    e.stopPropagation();
                    const fnId = fnLink.dataset.fn || '';
                    this._scrollToElement(this.writeEl.querySelector('#fn-' + CSS.escape(fnId)), 0.35);
                    return;
                }

                // Hyperlinks (rendered Markdown links or inline HTML <a> links)
                // Click opens/jumps directly! Hold Option (⌥+Click) in edit mode to edit the raw link block.
                const link = e.target.closest('a.md-link, .md-html-block a[href]');
                if (link) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!this.readOnly && e.altKey) {
                        const blkEl = link.closest('.md-block');
                        if (blkEl) this.activateBlock(Number(blkEl.dataset.index), 'end');
                        return;
                    }
                    const href = (link.dataset.href || link.getAttribute('href') || '').trim();
                    if (!href) return;
                    if (href.startsWith('#')) {
                        const ok = this.scrollToHeading(href.slice(1));
                        if (!ok) this.onToast('未找到目标锚点：' + href);
                    } else {
                        this.onOpenLink(href);
                    }
                    return;
                }

                // Mermaid diagram toolbar actions (Zoom / Copy SVG)
                const diagramBtn = e.target.closest('.md-diagram-btn');
                if (diagramBtn) {
                    e.preventDefault();
                    e.stopPropagation();
                    const diagramBox = diagramBtn.closest('.md-diagram-block');
                    const svgEl = diagramBox ? diagramBox.querySelector('.md-diagram-canvas svg') : null;
                    if (!svgEl) return;
                    const act = diagramBtn.dataset.diagramAct;
                    if (act === 'zoom' && typeof this.onOpenLightbox === 'function') {
                        this.onOpenLightbox({ type: 'svg', svgEl, title: 'Mermaid 图表预览' });
                    } else if (act === 'copy-svg' && typeof this.onCopyDiagramSvg === 'function') {
                        this.onCopyDiagramSvg(svgEl);
                    }
                    return;
                }

                // Clicking rendered Mermaid diagram canvas in read-only mode opens Lightbox directly
                const diagramCanvas = e.target.closest('.md-diagram-canvas');
                if (diagramCanvas && this.readOnly && typeof this.onOpenLightbox === 'function') {
                    const svgEl = diagramCanvas.querySelector('svg');
                    if (svgEl) {
                        e.preventDefault();
                        e.stopPropagation();
                        this.onOpenLightbox({ type: 'svg', svgEl, title: 'Mermaid 图表预览' });
                        return;
                    }
                }

                // Standalone image click -> open Lightbox (hold Option/Alt in edit mode to edit raw image Markdown)
                const clickedImg = e.target.closest('img.md-image, .md-html-block img');
                if (clickedImg && !clickedImg.closest('a[href]')) {
                    if (!this.readOnly && e.altKey) {
                        // Fall through to block activation for raw editing
                    } else if (typeof this.onOpenLightbox === 'function') {
                        e.preventDefault();
                        e.stopPropagation();
                        this.onOpenLightbox({
                            type: 'image',
                            src: clickedImg.currentSrc || clickedImg.getAttribute('src') || '',
                            alt: clickedImg.getAttribute('alt') || clickedImg.getAttribute('title') || '图片预览'
                        });
                        return;
                    }
                }

                // Activate block for seamless editing
                if (this.readOnly) return;
                const blockEl = e.target.closest('.md-block');
                if (!blockEl) return;
                const idx = Number(blockEl.dataset.index);
                if (idx === this.activeIndex) return;

                // Don't hijack drag text selection
                const sel = window.getSelection();
                if (sel && sel.toString().length > 0) return;

                this.activateBlock(idx, 'end');
            });

            // Source textarea events
            this.sourceTextarea.addEventListener('input', () => {
                this._hasUserEdited = true;
                this._updateSourceGutter();
                this._scheduleHistoryPush();
                this.onChange(this.sourceTextarea.value, true);
                this._syncOutlineFromRaw(this.sourceTextarea.value);
            });

            this.sourceTextarea.addEventListener('scroll', () => {
                this.sourceGutter.scrollTop = this.sourceTextarea.scrollTop;
            });

            this.sourceTextarea.addEventListener('keydown', (e) => {
                if (this._handleAutoPairKeydown(e, this.sourceTextarea)) return;
                if (e.key === 'Tab') {
                    e.preventDefault();
                    const ta = this.sourceTextarea;
                    const start = ta.selectionStart;
                    const end = ta.selectionEnd;
                    const spaces = ' '.repeat(this.editorSettings.tabSize === 2 ? 2 : 4);
                    ta.value = ta.value.slice(0, start) + spaces + ta.value.slice(end);
                    ta.selectionStart = ta.selectionEnd = start + spaces.length;
                    this._updateSourceGutter();
                    this.onChange(ta.value, true);
                }
            });

            // Clipboard image paste handling (⌘V / Ctrl+V)
            document.addEventListener('paste', (e) => {
                if (this.readOnly || typeof this.onPasteImage !== 'function') return;
                if (typeof this.shouldHandlePaste === 'function' && !this.shouldHandlePaste()) return;
                const activeTag = document.activeElement && document.activeElement.tagName;
                if (activeTag === 'INPUT' || activeTag === 'SELECT') return;
                if (document.activeElement && document.activeElement.closest('.modal-overlay, .find-bar, .sel-ask-panel, .sel-card')) return;
                const cd = e.clipboardData;
                if (!cd || !cd.items) return;
                for (const item of Array.from(cd.items)) {
                    if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
                        const file = item.getAsFile();
                        if (!file) continue;
                        e.preventDefault();
                        const ext = (item.type.split('/')[1] || 'png').replace(/jpeg/i, 'jpg').replace(/[^a-z0-9]/gi, '') || 'png';
                        const reader = new FileReader();
                        reader.onload = () => {
                            const dataUrl = String(reader.result || '');
                            const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
                            if (base64) {
                                this.onPasteImage({ base64, ext });
                            }
                        };
                        reader.readAsDataURL(file);
                        return;
                    }
                }
            });
        }

        updateEditorSettings(next = {}) {
            const prevSoft = this.editorSettings.softBreakAsBr;
            const prevEmoji = this.editorSettings.enableEmoji;
            Object.assign(this.editorSettings, next);
            this.sourceTextarea.spellcheck = Boolean(this.editorSettings.spellcheck);
            document.documentElement.style.setProperty('--tab-size', String(this.editorSettings.tabSize === 2 ? 2 : 4));
            const activeTa = this.writeEl.querySelector('.md-block-input');
            if (activeTa) activeTa.spellcheck = Boolean(this.editorSettings.spellcheck);
            this.writeEl.querySelectorAll('.md-table-editor th[contenteditable], .md-table-editor td[contenteditable]').forEach(cell => {
                cell.spellcheck = Boolean(this.editorSettings.spellcheck);
            });
            if ((prevSoft !== this.editorSettings.softBreakAsBr || prevEmoji !== this.editorSettings.enableEmoji) && !this.sourceMode) {
                this.renderAll();
            }
        }

        static computeAutoPairEdit({ value, selectionStart, selectionEnd, key }) {
            const val = String(value || '');
            const start = Math.max(0, Math.min(val.length, Number(selectionStart) || 0));
            const end = Math.max(start, Math.min(val.length, Number(selectionEnd) || 0));
            const pairs = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`', '*': '*' };
            const wordRe = /[A-Za-z0-9_\u4e00-\u9fff]/;

            if (key === 'Backspace' && start === end && start > 0 && start < val.length) {
                const prev = val[start - 1];
                const next = val[start];
                if (prev === '`' && next === '`') {
                    const beforePrev = start >= 2 ? val[start - 2] : '';
                    if (beforePrev === '`') return null;
                }
                if (prev === '*' && next === '*') {
                    // Delete **|** pair cleanly when empty inside
                    if (start >= 2 && val[start - 2] === '*' && val[start + 1] === '*') {
                        return {
                            value: val.slice(0, start - 2) + val.slice(start + 2),
                            selectionStart: start - 2,
                            selectionEnd: start - 2
                        };
                    }
                }
                if (pairs[prev] === next) {
                    return {
                        value: val.slice(0, start - 1) + val.slice(start + 1),
                        selectionStart: start - 1,
                        selectionEnd: start - 1
                    };
                }
                return null;
            }

            if (!pairs[key] && !['(', ')', '[', ']', '{', '}'].includes(key)) {
                return null;
            }

            // Selection wrapping works for all pair delimiters including ` and *
            if (start !== end && pairs[key]) {
                const close = pairs[key];
                const selected = val.slice(start, end);
                return {
                    value: val.slice(0, start) + key + selected + close + val.slice(end),
                    selectionStart: start + 1,
                    selectionEnd: end + 1
                };
            }

            // Asymmetric brackets: ( ) [ ] { }
            if (key === ')' || key === ']' || key === '}') {
                if (val[start] === key) {
                    return { value: val, selectionStart: start + 1, selectionEnd: start + 1 };
                }
                return null;
            }
            if (key === '(' || key === '[' || key === '{') {
                const next = val[start] || '';
                if (wordRe.test(next)) return null;
                return {
                    value: val.slice(0, start) + key + pairs[key] + val.slice(end),
                    selectionStart: start + 1,
                    selectionEnd: start + 1
                };
            }

            // Markdown-aware Backtick (`): never double into 4 ticks when typing ```
            if (key === '`') {
                let beforeTicks = 0;
                for (let i = start - 1; i >= 0 && val[i] === '`'; i--) beforeTicks++;
                let afterTicks = 0;
                for (let i = start; i < val.length && val[i] === '`'; i++) afterTicks++;

                if (afterTicks >= 1 && (beforeTicks === 0 || (beforeTicks === 1 && afterTicks === 1))) {
                    return { value: val, selectionStart: start + 1, selectionEnd: start + 1 };
                }
                if (beforeTicks >= 1) {
                    return null;
                }
                const prev = start > 0 ? val[start - 1] : '';
                const next = val[start] || '';
                if (wordRe.test(prev) || wordRe.test(next)) return null;
                return {
                    value: val.slice(0, start) + '``' + val.slice(end),
                    selectionStart: start + 1,
                    selectionEnd: start + 1
                };
            }

            // Markdown-aware Asterisk (*): single * stays literal for bullets/math; ** pairs cleanly for bold
            if (key === '*') {
                let beforeStars = 0;
                for (let i = start - 1; i >= 0 && val[i] === '*'; i--) beforeStars++;
                let afterStars = 0;
                for (let i = start; i < val.length && val[i] === '*'; i++) afterStars++;

                if (beforeStars === 2 && afterStars === 2) {
                    return {
                        value: val.slice(0, start) + '**' + val.slice(start),
                        selectionStart: start + 1,
                        selectionEnd: start + 1
                    };
                }
                if (afterStars >= 1) {
                    return { value: val, selectionStart: start + 1, selectionEnd: start + 1 };
                }
                if (beforeStars === 1 && afterStars === 0) {
                    return {
                        value: val.slice(0, start) + '***' + val.slice(start),
                        selectionStart: start + 1,
                        selectionEnd: start + 1
                    };
                }
                return null;
            }

            // Quotes: " and '
            if (key === '"' || key === "'") {
                if (val[start] === key) {
                    return { value: val, selectionStart: start + 1, selectionEnd: start + 1 };
                }
                const prev = start > 0 ? val[start - 1] : '';
                const next = val[start] || '';
                if (wordRe.test(prev) || prev === key || wordRe.test(next)) return null;
                return {
                    value: val.slice(0, start) + key + key + val.slice(end),
                    selectionStart: start + 1,
                    selectionEnd: start + 1
                };
            }

            return null;
        }

        _handleAutoPairKeydown(e, ta) {
            if (!this.editorSettings.autoPairBrackets || this.readOnly) return false;
            if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return false;

            const edit = TyporaEditor.computeAutoPairEdit({
                value: ta.value,
                selectionStart: ta.selectionStart,
                selectionEnd: ta.selectionEnd,
                key: e.key
            });
            if (!edit) return false;

            e.preventDefault();
            const valueChanged = edit.value !== ta.value;
            if (valueChanged) ta.value = edit.value;
            ta.selectionStart = edit.selectionStart;
            ta.selectionEnd = edit.selectionEnd;
            if (valueChanged) ta.dispatchEvent(new Event('input'));
            return true;
        }

        _copyText(text) {
            if (typeof this.onCopyText === 'function') {
                this.onCopyText(text);
            }
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).catch(() => {});
            } else if (typeof this.onCopyText !== 'function') {
                const ta = document.createElement('textarea');
                ta.value = text;
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                document.body.removeChild(ta);
            }
            this.onToast('代码已复制到剪贴板');
        }

        loadMarkdown(markdown, resetHistory = true) {
            this.activeIndex = -1;
            const raw = String(markdown || '');
            this.blocks = global.CarbonMarkdown.parseBlocks(raw);
            if (this.blocks.length === 0) {
                this.blocks.push({ type: 'paragraph', text: '', raw: '' });
            }
            this.outline = global.CarbonMarkdown.extractOutline(this.blocks);
            this.onOutlineChange(this.outline);

            if (resetHistory) {
                this._originalMarkdown = raw;
                this._hasUserEdited = false;
                this.undoStack = [raw];
                this.redoStack = [];
            }

            if (this.sourceMode) {
                this.sourceTextarea.value = raw;
                this._updateSourceGutter();
            } else {
                this.renderAll();
            }
        }

        getMarkdown() {
            if (this.sourceMode) {
                return this.sourceTextarea.value;
            }
            if (!this._hasUserEdited && this.activeIndex === -1) {
                return this._originalMarkdown;
            }
            this._commitActiveEditorSilent();
            if (!this._hasUserEdited) {
                return this._originalMarkdown;
            }
            return this.blocks.map(b => b.raw).join('\n\n');
        }

        isDirty() {
            return Boolean(this._hasUserEdited);
        }

        markClean() {
            this._originalMarkdown = this.getMarkdown();
            this._hasUserEdited = false;
        }

        setDirtyFlag(dirty) {
            this._hasUserEdited = Boolean(dirty);
        }

        _syncOutlineFromRaw(raw) {
            const parsed = global.CarbonMarkdown.parseBlocks(raw);
            this.outline = global.CarbonMarkdown.extractOutline(parsed);
            this.onOutlineChange(this.outline);
        }

        _ctx() {
            return {
                outline: this.outline,
                linkRefs: global.CarbonMarkdown.extractLinkRefs ? global.CarbonMarkdown.extractLinkRefs(this.blocks) : {},
                resolveAssetUrl: this.resolveAssetUrl,
                softBreakAsBr: this.editorSettings.softBreakAsBr,
                enableEmoji: this.editorSettings.enableEmoji
            };
        }

        renderAll() {
            this.outline = global.CarbonMarkdown.extractOutline(this.blocks);
            this.onOutlineChange(this.outline);
            const ctx = this._ctx();
            this.writeEl.innerHTML = '';

            this.blocks.forEach((block, idx) => {
                const wrapper = document.createElement('div');
                wrapper.className = 'md-block md-type-' + block.type;
                wrapper.dataset.index = String(idx);
                if (idx === this.activeIndex && !this.readOnly) {
                    wrapper.classList.add('is-active');
                    this._mountBlockEditor(wrapper, block, idx);
                } else {
                    wrapper.innerHTML = global.CarbonMarkdown.renderBlock(block, ctx, idx);
                }
                this.writeEl.appendChild(wrapper);
            });

            if (this.findQuery) {
                this._applyFindHighlights();
            }
        }

        _rerenderBlock(idx) {
            const el = this.writeEl.querySelector(`.md-block[data-index="${idx}"]`);
            if (!el || !this.blocks[idx]) return;
            el.className = 'md-block md-type-' + this.blocks[idx].type;
            el.innerHTML = global.CarbonMarkdown.renderBlock(this.blocks[idx], this._ctx(), idx);
        }

        activateBlock(idx, caretPos = 'end') {
            if (this.readOnly || this.sourceMode) return;
            if (idx < 0 || idx >= this.blocks.length) return;

            const prevIdx = this.activeIndex;
            if (prevIdx !== -1 && prevIdx !== idx) {
                this.commitActiveBlock(false);
                // Re-index may shift if committing split/merged blocks
                if (idx >= this.blocks.length) idx = this.blocks.length - 1;
            }

            this.activeIndex = idx;
            const block = this.blocks[idx];
            this._activeOriginalRaw = block.raw;
            const el = this.writeEl.querySelector(`.md-block[data-index="${idx}"]`);
            if (!el) {
                this.renderAll();
                return;
            }

            el.classList.add('is-active');
            this._mountBlockEditor(el, block, idx, caretPos);

            if (this.typewriterMode) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }

        deactivateBlock() {
            if (this.activeIndex === -1) return;
            this.commitActiveBlock(true);
        }

        _commitActiveEditorSilent() {
            if (this.activeIndex === -1 || !this.blocks[this.activeIndex]) return;
            const el = this.writeEl.querySelector(`.md-block[data-index="${this.activeIndex}"]`);
            if (!el) return;
            const blk = this.blocks[this.activeIndex];
            if (blk.type === 'table' && el.querySelector('.md-table-editor')) {
                this._syncTableFromDom(el, blk);
                return;
            }
            const input = el.querySelector('.md-block-input, .md-code-ta, .md-math-ta');
            if (!input) return;
            if (blk.type === 'code') {
                const langInput = el.querySelector('.md-lang-input');
                const lang = langInput ? langInput.value.trim() : (blk.lang || '');
                const fence = blk.fence || '```';
                blk.lang = lang;
                blk.code = input.value;
                blk.raw = `${fence}${lang}\n${blk.code}\n${fence}`;
            } else if (blk.type === 'math') {
                blk.tex = input.value.trim();
                blk.raw = `$$\n${blk.tex}\n$$`;
            } else {
                blk.raw = input.value;
            }
        }

        commitActiveBlock(shouldRerender = true) {
            clearTimeout(this._blurTimer);
            this._blurTimer = null;
            const idx = this.activeIndex;
            if (idx === -1 || !this.blocks[idx]) return;
            const el = this.writeEl.querySelector(`.md-block[data-index="${idx}"]`);
            this.activeIndex = -1;

            if (!el) {
                if (shouldRerender) this.renderAll();
                return;
            }

            const blk = this.blocks[idx];
            if (blk.type === 'table' && el.querySelector('.md-table-editor')) {
                this._syncTableFromDom(el, blk);
                const origRaw = this._activeOriginalRaw !== undefined ? this._activeOriginalRaw : blk.raw;
                this._activeOriginalRaw = undefined;
                if (shouldRerender) {
                    this._rerenderBlock(idx);
                    this.onBlockRendered(idx);
                }
                if (blk.raw !== origRaw) {
                    this._emitChange(true);
                }
                return;
            }

            const input = el.querySelector('.md-block-input, .md-code-ta, .md-math-ta');
            if (!input) {
                if (shouldRerender) this.renderAll();
                return;
            }

            let newRaw;
            if (blk.type === 'code') {
                const langInput = el.querySelector('.md-lang-input');
                const lang = langInput ? langInput.value.trim() : (blk.lang || '');
                const fence = blk.fence || '```';
                newRaw = `${fence}${lang}\n${input.value}\n${fence}`;
            } else if (blk.type === 'math') {
                newRaw = `$$\n${input.value.trim()}\n$$`;
            } else {
                newRaw = input.value;
            }

            if (newRaw.trim() === '' && this.blocks.length > 1) {
                this.blocks.splice(idx, 1);
                if (shouldRerender) this.renderAll();
                this._emitChange();
                return;
            }

            // Reparse the edited block in case user typed `# `, `> `, ```` ``` ````, `---`, etc.
            const prevType = blk.type;
            const origRaw = this._activeOriginalRaw !== undefined ? this._activeOriginalRaw : blk.raw;
            this._activeOriginalRaw = undefined;
            const reparsed = global.CarbonMarkdown.parseBlocks(newRaw);
            const didChange = newRaw !== origRaw;
            const structuralChange = didChange && (
                reparsed.length !== 1 ||
                reparsed[0].type !== prevType ||
                prevType === 'heading' ||
                prevType === 'linkref' ||
                (reparsed[0] && (reparsed[0].type === 'heading' || reparsed[0].type === 'linkref'))
            );

            if (reparsed.length > 0) {
                this.blocks.splice(idx, 1, ...reparsed);
            } else {
                this.blocks[idx] = { type: 'paragraph', text: '', raw: '' };
            }

            if (shouldRerender) {
                if (!structuralChange) {
                    // Only re-render this single block so clicks on links/TOC in other blocks are never interrupted
                    this._rerenderBlock(idx);
                    this.onBlockRendered(idx);
                } else {
                    this.renderAll();
                    this.onDocumentRendered();
                }
            }
            if (didChange) {
                this._emitChange();
            }
        }

        _autoResize(ta) {
            ta.style.height = 'auto';
            ta.style.height = Math.max(24, ta.scrollHeight) + 'px';
        }

        _mountBlockEditor(wrapper, block, idx, caretPos = 'end') {
            wrapper.innerHTML = '';

            // 1. Table Interactive Editor with Typora Floating Toolbar
            if (block.type === 'table') {
                this._mountTableEditor(wrapper, block, idx);
                return;
            }

            // 2. Code Block Editor (with language selector + live Mermaid SVG preview)
            if (block.type === 'code') {
                const box = document.createElement('div');
                box.className = 'md-code-editor-box';

                const ta = document.createElement('textarea');
                ta.className = 'md-code-ta';
                ta.value = block.code || '';
                ta.spellcheck = false;

                const footer = document.createElement('div');
                footer.className = 'md-code-editor-footer';
                footer.innerHTML = '<span>代码块 · 按 <kbd>Esc</kbd> 或点击外部完成编辑</span>';

                const langInput = document.createElement('input');
                langInput.type = 'text';
                langInput.className = 'md-lang-input';
                langInput.placeholder = '语言 (如 swift, py)';
                langInput.value = block.lang || '';
                footer.appendChild(langInput);

                box.appendChild(ta);
                box.appendChild(footer);

                let diagramPreview = null;
                const updateMermaidPreview = () => {
                    if (langInput.value.trim().toLowerCase() === 'mermaid' && global.CarbonMermaid) {
                        if (!diagramPreview) {
                            diagramPreview = document.createElement('div');
                            diagramPreview.className = 'md-math-live-preview';
                            box.appendChild(diagramPreview);
                        }
                        const svg = global.CarbonMermaid.render(ta.value);
                        diagramPreview.innerHTML = svg || '<span style="color:var(--muted-color);font-size:12px;">输入 flowchart TD / sequenceDiagram 语法实时预览</span>';
                    } else if (diagramPreview) {
                        diagramPreview.remove();
                        diagramPreview = null;
                    }
                };
                updateMermaidPreview();

                wrapper.appendChild(box);
                this._autoResize(ta);

                ta.addEventListener('input', () => {
                    this._autoResize(ta);
                    block.code = ta.value;
                    block.raw = `${block.fence || '```'}${langInput.value.trim()}\n${ta.value}\n${block.fence || '```'}`;
                    updateMermaidPreview();
                    this._emitChange(false);
                });

                langInput.addEventListener('input', () => {
                    block.lang = langInput.value.trim();
                    block.raw = `${block.fence || '```'}${block.lang}\n${ta.value}\n${block.fence || '```'}`;
                    updateMermaidPreview();
                    this._emitChange(false);
                });

                ta.addEventListener('keydown', (e) => {
                    if (this._handleAutoPairKeydown(e, ta)) return;
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        this.commitActiveBlock(true);
                    } else if (e.key === 'Tab') {
                        e.preventDefault();
                        const s = ta.selectionStart, en = ta.selectionEnd;
                        const spaces = ' '.repeat(this.editorSettings.tabSize === 2 ? 2 : 4);
                        ta.value = ta.value.slice(0, s) + spaces + ta.value.slice(en);
                        ta.selectionStart = ta.selectionEnd = s + spaces.length;
                        ta.dispatchEvent(new Event('input'));
                    } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        this._insertParagraphAfter(idx);
                    }
                });

                box.addEventListener('focusout', (e) => {
                    if (!box.contains(e.relatedTarget)) {
                        this.commitActiveBlock(true);
                    }
                });

                this._focusWithoutJump(ta, caretPos);
                return;
            }

            // 3. Math Block Split Live Editor (Typora Signature)
            if (block.type === 'math') {
                const box = document.createElement('div');
                box.className = 'md-math-editor-box';

                const ta = document.createElement('textarea');
                ta.className = 'md-math-ta';
                ta.value = block.tex || '';
                ta.placeholder = '输入 LaTeX 公式，例如 E = mc^2';
                ta.spellcheck = false;

                const preview = document.createElement('div');
                preview.className = 'md-math-live-preview';
                preview.innerHTML = global.CarbonMath ? global.CarbonMath.render(ta.value, true) : ta.value;

                box.appendChild(ta);
                box.appendChild(preview);
                wrapper.appendChild(box);
                this._autoResize(ta);

                ta.addEventListener('input', () => {
                    this._autoResize(ta);
                    block.tex = ta.value;
                    block.raw = `$$\n${ta.value.trim()}\n$$`;
                    preview.innerHTML = global.CarbonMath ? global.CarbonMath.render(ta.value, true) : ta.value;
                    this._emitChange(false);
                });

                ta.addEventListener('keydown', (e) => {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        this.commitActiveBlock(true);
                    } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        this._insertParagraphAfter(idx);
                    }
                });

                box.addEventListener('focusout', (e) => {
                    if (!box.contains(e.relatedTarget)) {
                        this.commitActiveBlock(true);
                    }
                });

                this._focusWithoutJump(ta, caretPos);
                return;
            }

            // 4. Seamless Text Block Editor (Heading / Paragraph / List / Blockquote / YAML / HR / TOC / Footnote)
            const wrap = document.createElement('div');
            wrap.className = 'md-block-editor-wrap';

            const ta = document.createElement('textarea');
            ta.className = 'md-block-input';
            if (block.type === 'heading') ta.classList.add('edit-h' + block.level);
            else if (block.type === 'blockquote') ta.classList.add('edit-blockquote');
            else if (block.type === 'yaml') ta.classList.add('edit-yaml');

            ta.rows = 1;
            ta.value = block.raw;
            ta.spellcheck = Boolean(this.editorSettings.spellcheck);
            wrap.appendChild(ta);
            wrapper.appendChild(wrap);
            this._autoResize(ta);

            ta.addEventListener('input', () => {
                this._autoResize(ta);
                block.raw = ta.value;

                // Dynamic live heading styling while typing `# `
                ta.classList.remove('edit-h1', 'edit-h2', 'edit-h3', 'edit-h4', 'edit-h5', 'edit-h6', 'edit-blockquote');
                const hm = ta.value.match(/^(#{1,6})\s/);
                if (hm) ta.classList.add('edit-h' + hm[1].length);
                else if (/^\s*>\s?/.test(ta.value)) ta.classList.add('edit-blockquote');

                this._emitChange(false);
            });

            ta.addEventListener('keydown', (e) => {
                this._handleTextBlockKeydown(e, ta, idx);
            });

            ta.addEventListener('blur', () => {
                // Slight delay to allow toolbar/menu clicks; cancelled if commitActiveBlock runs earlier
                clearTimeout(this._blurTimer);
                this._blurTimer = setTimeout(() => {
                    this._blurTimer = null;
                    if (this.activeIndex === idx && document.activeElement !== ta) {
                        this.commitActiveBlock(true);
                    }
                }, 40);
            });

            this._focusWithoutJump(ta, caretPos);
        }

        _focusWithoutJump(ta, caretPos) {
            const savedScrollTop = this.scrollerEl.scrollTop;
            try {
                ta.focus({ preventScroll: true });
            } catch (_) {
                ta.focus();
            }
            this._setCaret(ta, caretPos);
            if (!this.typewriterMode && Math.abs(this.scrollerEl.scrollTop - savedScrollTop) > 2) {
                this.scrollerEl.scrollTop = savedScrollTop;
            }
        }

        _mountTableEditor(wrapper, block, idx) {
            const container = document.createElement('div');
            container.className = 'md-table-editor';

            const toolbar = document.createElement('div');
            toolbar.className = 'md-table-toolbar';
            toolbar.innerHTML = `
                <button type="button" data-act="align-left" title="左对齐">左对齐</button>
                <button type="button" data-act="align-center" title="居中">居中</button>
                <button type="button" data-act="align-right" title="右对齐">右对齐</button>
                <span class="tb-sep"></span>
                <button type="button" data-act="add-row" title="添加行">+ 行</button>
                <button type="button" data-act="del-row" title="删除行">- 行</button>
                <button type="button" data-act="add-col" title="添加列">+ 列</button>
                <button type="button" data-act="del-col" title="删除列">- 列</button>
                <span class="tb-sep"></span>
                <button type="button" data-act="done" title="完成编辑 (Esc)">完成</button>
            `;

            let activeRow = 0;
            let activeCol = 0;

            const wrap = document.createElement('div');
            wrap.className = 'md-table-wrap';
            const table = document.createElement('table');

            const buildTableDom = () => {
                table.innerHTML = '';
                const thead = document.createElement('thead');
                const htr = document.createElement('tr');
                block.headers.forEach((h, ci) => {
                    const th = document.createElement('th');
                    th.contentEditable = 'true';
                    th.spellcheck = Boolean(this.editorSettings.spellcheck);
                    th.textContent = h;
                    th.style.textAlign = block.alignments[ci] || 'left';
                    th.dataset.row = '-1';
                    th.dataset.col = String(ci);
                    th.addEventListener('focus', () => { activeRow = -1; activeCol = ci; });
                    th.addEventListener('input', () => {
                        block.headers[ci] = th.textContent;
                        block.raw = global.CarbonMarkdown.serializeTable(block.headers, block.alignments, block.rows);
                        this._emitChange(true);
                    });
                    htr.appendChild(th);
                });
                thead.appendChild(htr);
                table.appendChild(thead);

                const tbody = document.createElement('tbody');
                block.rows.forEach((row, ri) => {
                    const tr = document.createElement('tr');
                    row.forEach((cell, ci) => {
                        const td = document.createElement('td');
                        td.contentEditable = 'true';
                        td.spellcheck = Boolean(this.editorSettings.spellcheck);
                        td.textContent = cell;
                        td.style.textAlign = block.alignments[ci] || 'left';
                        td.dataset.row = String(ri);
                        td.dataset.col = String(ci);
                        td.addEventListener('focus', () => { activeRow = ri; activeCol = ci; });
                        td.addEventListener('input', () => {
                            block.rows[ri][ci] = td.textContent;
                            block.raw = global.CarbonMarkdown.serializeTable(block.headers, block.alignments, block.rows);
                            this._emitChange(true);
                        });
                        tr.appendChild(td);
                    });
                    tbody.appendChild(tr);
                });
                table.appendChild(tbody);
            };

            buildTableDom();
            wrap.appendChild(table);
            container.appendChild(toolbar);
            container.appendChild(wrap);
            wrapper.appendChild(container);

            toolbar.addEventListener('mousedown', (e) => e.preventDefault());
            toolbar.addEventListener('click', (e) => {
                const btn = e.target.closest('button[data-act]');
                if (!btn) return;
                const act = btn.dataset.act;
                if (act === 'done') {
                    this.commitActiveBlock(true);
                    return;
                }
                if (act === 'align-left') block.alignments[activeCol] = 'left';
                if (act === 'align-center') block.alignments[activeCol] = 'center';
                if (act === 'align-right') block.alignments[activeCol] = 'right';
                if (act === 'add-row') {
                    const emptyRow = block.headers.map(() => '');
                    const insertAt = activeRow < 0 ? 0 : activeRow + 1;
                    block.rows.splice(insertAt, 0, emptyRow);
                }
                if (act === 'del-row' && block.rows.length > 1) {
                    const delAt = Math.max(0, activeRow);
                    block.rows.splice(delAt, 1);
                }
                if (act === 'add-col') {
                    const colAt = activeCol + 1;
                    block.headers.splice(colAt, 0, '列');
                    block.alignments.splice(colAt, 0, 'left');
                    block.rows.forEach(r => r.splice(colAt, 0, ''));
                }
                if (act === 'del-col' && block.headers.length > 1) {
                    block.headers.splice(activeCol, 1);
                    block.alignments.splice(activeCol, 1);
                    block.rows.forEach(r => r.splice(activeCol, 1));
                    activeCol = Math.max(0, activeCol - 1);
                }
                block.raw = global.CarbonMarkdown.serializeTable(block.headers, block.alignments, block.rows);
                buildTableDom();
                this._emitChange();
            });

            table.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    this.commitActiveBlock(true);
                }
            });

            container.addEventListener('focusout', (e) => {
                if (!container.contains(e.relatedTarget)) {
                    this.commitActiveBlock(true);
                }
            });

            const firstCell = table.querySelector('th, td');
            if (firstCell) firstCell.focus();
        }

        _syncTableFromDom(el, block) {
            const ths = Array.from(el.querySelectorAll('thead th'));
            if (ths.length) block.headers = ths.map(t => t.textContent);
            const trs = Array.from(el.querySelectorAll('tbody tr'));
            block.rows = trs.map(tr => Array.from(tr.querySelectorAll('td')).map(td => td.textContent));
            block.raw = global.CarbonMarkdown.serializeTable(block.headers, block.alignments, block.rows);
        }

        _handleTextBlockKeydown(e, ta, idx) {
            const val = ta.value;
            const start = ta.selectionStart;
            const end = ta.selectionEnd;

            // Auto-pair brackets & Markdown delimiters
            if (this._handleAutoPairKeydown(e, ta)) return;

            // Escape commits and returns to pure rendered view
            if (e.key === 'Escape') {
                e.preventDefault();
                this.commitActiveBlock(true);
                return;
            }

            // Tab indent/outdent in lists & paragraphs
            if (e.key === 'Tab') {
                e.preventDefault();
                const tabWidth = this.editorSettings.tabSize === 2 ? 2 : 4;
                const spaces = ' '.repeat(tabWidth);
                const lineStart = val.lastIndexOf('\n', start - 1) + 1;
                if (e.shiftKey) {
                    const leading = val.slice(lineStart, lineStart + tabWidth).match(/^ */)[0].length;
                    const rem = Math.min(tabWidth, leading);
                    if (rem > 0) {
                        ta.value = val.slice(0, lineStart) + val.slice(lineStart + rem);
                        ta.selectionStart = ta.selectionEnd = Math.max(lineStart, start - rem);
                    }
                } else {
                    ta.value = val.slice(0, lineStart) + spaces + val.slice(lineStart);
                    ta.selectionStart = ta.selectionEnd = start + tabWidth;
                }
                ta.dispatchEvent(new Event('input'));
                return;
            }

            // ArrowUp at very first line -> jump to previous block
            if (e.key === 'ArrowUp' && !e.shiftKey && start === end) {
                const before = val.slice(0, start);
                if (!before.includes('\n') && idx > 0) {
                    e.preventDefault();
                    this.activateBlock(idx - 1, 'end');
                    return;
                }
            }

            // ArrowDown at very last line -> jump to next block
            if (e.key === 'ArrowDown' && !e.shiftKey && start === end) {
                const after = val.slice(end);
                if (!after.includes('\n') && idx < this.blocks.length - 1) {
                    e.preventDefault();
                    this.activateBlock(idx + 1, 'start');
                    return;
                }
            }

            // Backspace at start of block -> delete empty block or merge with previous
            if (e.key === 'Backspace' && start === 0 && end === 0 && idx > 0) {
                e.preventDefault();
                if (val.trim() === '') {
                    this.blocks.splice(idx, 1);
                    this.activeIndex = -1;
                    this.renderAll();
                    this.activateBlock(idx - 1, 'end');
                    this._emitChange();
                } else if (this.blocks[idx - 1].type === 'paragraph') {
                    const prev = this.blocks[idx - 1];
                    const joinPos = prev.raw.length;
                    prev.raw = prev.raw + val;
                    prev.text = prev.raw;
                    this.blocks.splice(idx, 1);
                    this.activeIndex = -1;
                    this.renderAll();
                    this.activateBlock(idx - 1, joinPos);
                    this._emitChange();
                }
                return;
            }

            // Enter behavior (Typora smart Enter)
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                const blk = this.blocks[idx];

                // Heading: Enter splits into a new paragraph below
                if (blk.type === 'heading' || /^#{1,6}\s/.test(val)) {
                    e.preventDefault();
                    const headPart = val.slice(0, start);
                    const nextPart = val.slice(end).trimStart();
                    this.blocks[idx].raw = headPart;
                    const reparsed = global.CarbonMarkdown.parseBlocks(headPart);
                    const replacement = reparsed.length ? reparsed : [{ type: 'paragraph', text: '', raw: '' }];
                    const newBlock = { type: 'paragraph', text: nextPart, raw: nextPart };
                    this.blocks.splice(idx, 1, ...replacement, newBlock);
                    this.activeIndex = -1;
                    this.renderAll();
                    this.activateBlock(idx + replacement.length, 'start');
                    this._emitChange();
                    return;
                }

                // List: auto-continue list item, or exit on empty list marker
                const lineStart = val.lastIndexOf('\n', start - 1) + 1;
                const currentLine = val.slice(lineStart, start);
                const listMatch = currentLine.match(/^(\s*)([-+*]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)$/);
                if (listMatch) {
                    e.preventDefault();
                    const indent = listMatch[1];
                    const marker = listMatch[2];
                    const task = listMatch[3];
                    const body = listMatch[4];

                    if (body.trim() === '' && val.slice(end).trim() === '') {
                        // Exit list cleanly
                        const trimmed = val.slice(0, lineStart).replace(/\n$/, '');
                        if (trimmed) {
                            this.blocks[idx].raw = trimmed;
                            const reparsed = global.CarbonMarkdown.parseBlocks(trimmed);
                            this.blocks.splice(idx, 1, ...reparsed, { type: 'paragraph', text: '', raw: '' });
                            this.activeIndex = -1;
                            this.renderAll();
                            this.activateBlock(idx + reparsed.length, 'start');
                        } else {
                            this.blocks[idx] = { type: 'paragraph', text: '', raw: '' };
                            this.activeIndex = -1;
                            this.renderAll();
                            this.activateBlock(idx, 'start');
                        }
                        this._emitChange();
                        return;
                    }

                    let nextMarker = marker;
                    if (/^\d+/.test(marker)) {
                        const num = parseInt(marker, 10) + 1;
                        const sep = marker.endsWith(')') ? ')' : '.';
                        nextMarker = num + sep;
                    }
                    const nextPrefix = `\n${indent}${nextMarker} ${task ? '[ ] ' : ''}`;
                    ta.value = val.slice(0, start) + nextPrefix + val.slice(end);
                    ta.selectionStart = ta.selectionEnd = start + nextPrefix.length;
                    ta.dispatchEvent(new Event('input'));
                    return;
                }

                // Blockquote: continue `> ` or exit on empty `> `
                const quoteMatch = currentLine.match(/^(\s*>\s?)(.*)$/);
                if (quoteMatch) {
                    e.preventDefault();
                    if (quoteMatch[2].trim() === '' && val.slice(end).trim() === '') {
                        const trimmed = val.slice(0, lineStart).replace(/\n$/, '');
                        this.blocks[idx].raw = trimmed || '> ';
                        const reparsed = global.CarbonMarkdown.parseBlocks(trimmed);
                        const rep = reparsed.length ? reparsed : [];
                        this.blocks.splice(idx, 1, ...rep, { type: 'paragraph', text: '', raw: '' });
                        this.activeIndex = -1;
                        this.renderAll();
                        this.activateBlock(idx + rep.length, 'start');
                        this._emitChange();
                        return;
                    }
                    const nextPrefix = '\n> ';
                    ta.value = val.slice(0, start) + nextPrefix + val.slice(end);
                    ta.selectionStart = ta.selectionEnd = start + nextPrefix.length;
                    ta.dispatchEvent(new Event('input'));
                    return;
                }

                // Paragraph: Enter creates a clean new paragraph block (Typora behavior!)
                if (blk.type === 'paragraph') {
                    // Check if user just typed ```lang or ~~~lang to turn into fenced code / math block
                    const fenceTrigger = val.trim().match(/^(```|~~~)([a-zA-Z0-9_+-]*)$/);
                    if (fenceTrigger && start === val.length) {
                        e.preventDefault();
                        const fence = fenceTrigger[1];
                        const lang = fenceTrigger[2] || this.editorSettings.defaultCodeLang || '';
                        this.blocks[idx] = { type: 'code', lang, code: '', fence, raw: `${fence}${lang}\n\n${fence}` };
                        this.activeIndex = -1;
                        this.renderAll();
                        this.activateBlock(idx, 'start');
                        this._emitChange();
                        return;
                    }
                    if (val.trim() === '$$' && start === val.length) {
                        e.preventDefault();
                        this.blocks[idx] = { type: 'math', tex: '', raw: '$$\n\n$$' };
                        this.activeIndex = -1;
                        this.renderAll();
                        this.activateBlock(idx, 'start');
                        this._emitChange();
                        return;
                    }

                    e.preventDefault();
                    const firstPart = val.slice(0, start);
                    const secondPart = val.slice(end);
                    const reparsed = firstPart.trim()
                        ? global.CarbonMarkdown.parseBlocks(firstPart)
                        : [{ type: 'paragraph', text: '', raw: '' }];
                    const newPara = { type: 'paragraph', text: secondPart, raw: secondPart };
                    this.blocks.splice(idx, 1, ...reparsed, newPara);
                    this.activeIndex = -1;
                    this.renderAll();
                    this.activateBlock(idx + reparsed.length, 'start');
                    this._emitChange();
                }
            }
        }

        _insertParagraphAfter(idx) {
            this.commitActiveBlock(false);
            const insertAt = Math.min(idx + 1, this.blocks.length);
            this.blocks.splice(insertAt, 0, { type: 'paragraph', text: '', raw: '' });
            this.renderAll();
            this.activateBlock(insertAt, 'start');
            this._emitChange();
        }

        _setCaret(ta, pos) {
            if (pos === 'start') {
                ta.selectionStart = ta.selectionEnd = 0;
            } else if (pos === 'end') {
                ta.selectionStart = ta.selectionEnd = ta.value.length;
            } else if (typeof pos === 'number') {
                const clamped = Math.max(0, Math.min(pos, ta.value.length));
                ta.selectionStart = ta.selectionEnd = clamped;
            }
        }

        _toggleTaskCheckbox(blockIndex, lineIndex, checked) {
            const blk = this.blocks[blockIndex];
            if (!blk || blk.type !== 'list') return;
            const lines = blk.raw.split('\n');
            if (!lines[lineIndex]) return;
            lines[lineIndex] = lines[lineIndex].replace(/\[([ xX])\]/, checked ? '[x]' : '[ ]');
            blk.raw = lines.join('\n');
            blk.lines = lines;
            this._rerenderBlock(blockIndex);
            this._emitChange();
        }

        // ==================== Formatting & Insert Commands ====================
        formatInline(kind) {
            if (this.readOnly) {
                const msg = (global.JuicePlatform && global.JuicePlatform.formatShortcutText)
                    ? global.JuicePlatform.formatShortcutText('当前处于只读阅读模式 (按 ⌘⇧R 解锁)')
                    : '当前处于只读阅读模式 (按 ⌘⇧R 解锁)';
                this.onToast(msg);
                return;
            }
            const wrappers = {
                bold: ['**', '**', '加粗文本'],
                italic: ['*', '*', '斜体文本'],
                underline: ['<u>', '</u>', '下划线文本'],
                strike: ['~~', '~~', '删除线'],
                code: ['`', '`', 'code'],
                highlight: ['==', '==', '高亮文本'],
                math: ['$', '$', 'x^2'],
                link: ['[', '](https://)', '链接文字'],
                image: ['![', '](image.png)', '图片描述']
            };
            const spec = wrappers[kind];
            if (!spec) return;

            const ta = this.sourceMode
                ? this.sourceTextarea
                : this.writeEl.querySelector('.md-block.is-active textarea');

            if (!ta) {
                // Activate first or last block
                const targetIdx = this.blocks.length - 1;
                this.activateBlock(Math.max(0, targetIdx), 'end');
                setTimeout(() => this.formatInline(kind), 20);
                return;
            }

            const [pre, suf, placeholder] = spec;
            const start = ta.selectionStart;
            const end = ta.selectionEnd;
            const selected = ta.value.slice(start, end);

            if (selected.startsWith(pre) && selected.endsWith(suf) && selected.length >= pre.length + suf.length) {
                const unwrapped = selected.slice(pre.length, -suf.length);
                ta.value = ta.value.slice(0, start) + unwrapped + ta.value.slice(end);
                ta.selectionStart = start;
                ta.selectionEnd = start + unwrapped.length;
            } else {
                const inner = selected || placeholder;
                ta.value = ta.value.slice(0, start) + pre + inner + suf + ta.value.slice(end);
                ta.selectionStart = start + pre.length;
                ta.selectionEnd = start + pre.length + inner.length;
            }
            ta.focus();
            ta.dispatchEvent(new Event('input'));
        }

        setBlockType(kind) {
            if (this.readOnly) {
                const msg = (global.JuicePlatform && global.JuicePlatform.formatShortcutText)
                    ? global.JuicePlatform.formatShortcutText('当前处于只读阅读模式 (按 ⌘⇧R 解锁)')
                    : '当前处于只读阅读模式 (按 ⌘⇧R 解锁)';
                this.onToast(msg);
                return;
            }
            const bm = this.editorSettings.bulletMarker || '-';
            const defLang = this.editorSettings.defaultCodeLang || '';
            if (this.sourceMode) {
                const inserts = {
                    h1: '# ', h2: '## ', h3: '### ', h4: '#### ', h5: '##### ', h6: '###### ',
                    paragraph: '', blockquote: '> ', ul: `${bm} `, ol: '1. ', task: `${bm} [ ] `,
                    code: `\`\`\`${defLang}\n\n\`\`\``, math: '$$\n\n$$',
                    table: '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |',
                    hr: '---', toc: '[TOC]'
                };
                const ins = inserts[kind];
                if (ins === undefined) return;
                const ta = this.sourceTextarea;
                const pos = ta.selectionStart;
                ta.value = ta.value.slice(0, pos) + '\n' + ins + '\n' + ta.value.slice(ta.selectionEnd);
                ta.selectionStart = ta.selectionEnd = pos + ins.length + 1;
                ta.focus();
                ta.dispatchEvent(new Event('input'));
                return;
            }

            const idx = this.activeIndex !== -1 ? this.activeIndex : this.blocks.length - 1;
            if (idx < 0) return;

            if (['code', 'math', 'table', 'hr', 'toc'].includes(kind)) {
                this.commitActiveBlock(false);
                const insertAt = Math.min(idx + 1, this.blocks.length);
                let newBlk;
                if (kind === 'code') newBlk = { type: 'code', lang: defLang, code: '', fence: '```', raw: `\`\`\`${defLang}\n\n\`\`\`` };
                else if (kind === 'math') newBlk = { type: 'math', tex: 'E = mc^2', raw: '$$\nE = mc^2\n$$' };
                else if (kind === 'table') {
                    newBlk = {
                        type: 'table',
                        headers: ['列 1', '列 2', '列 3'],
                        alignments: ['left', 'left', 'left'],
                        rows: [['', '', ''], ['', '', '']],
                        raw: '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |'
                    };
                } else if (kind === 'hr') newBlk = { type: 'hr', raw: '---' };
                else if (kind === 'toc') newBlk = { type: 'toc', raw: '[TOC]' };

                this.blocks.splice(insertAt, 0, newBlk);
                this.renderAll();
                if (kind !== 'hr' && kind !== 'toc') this.activateBlock(insertAt, 'start');
                this._emitChange();
                return;
            }

            const blk = this.blocks[idx];
            const cleanBody = blk.raw
                .replace(/^#{1,6}\s+/, '')
                .replace(/^\s*>\s?/, '')
                .replace(/^\s*(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '');

            const prefixes = {
                h1: '# ', h2: '## ', h3: '### ', h4: '#### ', h5: '##### ', h6: '###### ',
                paragraph: '', blockquote: '> ', ul: `${bm} `, ol: '1. ', task: `${bm} [ ] `
            };
            const prefix = prefixes[kind];
            if (prefix === undefined) return;

            const updatedRaw = prefix + cleanBody;
            const reparsed = global.CarbonMarkdown.parseBlocks(updatedRaw);
            if (reparsed.length) {
                this.blocks.splice(idx, 1, ...reparsed);
            }
            this.activeIndex = -1;
            this.renderAll();
            this.activateBlock(idx, 'end');
            this._emitChange();
        }

        replaceBlockRaw(idx, newRaw) {
            if (this.readOnly || idx < 0 || idx >= this.blocks.length) return false;
            const prev = this.blocks[idx];
            if (!prev || prev.raw === newRaw) return false;
            const reparsed = global.CarbonMarkdown.parseBlocks(newRaw);
            const structural = reparsed.length !== 1 ||
                reparsed[0].type !== prev.type ||
                prev.type === 'heading' ||
                (reparsed[0] && reparsed[0].type === 'heading');

            if (reparsed.length > 0) {
                this.blocks.splice(idx, 1, ...reparsed);
            } else if (this.blocks.length > 1) {
                this.blocks.splice(idx, 1);
            } else {
                this.blocks[idx] = { type: 'paragraph', text: '', raw: '' };
            }

            if (structural) {
                this.renderAll();
            } else {
                this._rerenderBlock(idx);
            }
            this._emitChange(true);
            return true;
        }

        insertRawAtCursor(text) {
            if (this.readOnly) return;
            if (this.sourceMode) {
                const ta = this.sourceTextarea;
                const s = ta.selectionStart;
                ta.value = ta.value.slice(0, s) + text + ta.value.slice(ta.selectionEnd);
                ta.selectionStart = ta.selectionEnd = s + text.length;
                ta.dispatchEvent(new Event('input'));
                return;
            }
            const ta = this.writeEl.querySelector('.md-block.is-active textarea');
            if (ta) {
                const s = ta.selectionStart;
                ta.value = ta.value.slice(0, s) + text + ta.value.slice(ta.selectionEnd);
                ta.selectionStart = ta.selectionEnd = s + text.length;
                ta.dispatchEvent(new Event('input'));
            } else {
                const parsed = global.CarbonMarkdown.parseBlocks(text);
                this.blocks.push(...(parsed.length ? parsed : [{ type: 'paragraph', text, raw: text }]));
                this.renderAll();
                this._emitChange();
            }
        }

        // ==================== Modes & Navigation ====================
        setSourceMode(enabled) {
            if (this.sourceMode === enabled) return;
            const currentMd = this.getMarkdown();
            this.sourceMode = enabled;
            document.body.classList.toggle('source-mode', enabled);

            if (enabled) {
                this.scrollerEl.classList.add('hidden');
                this.sourceViewEl.classList.remove('hidden');
                this.sourceTextarea.value = currentMd;
                this.sourceTextarea.readOnly = this.readOnly;
                this._updateSourceGutter();
                this.sourceTextarea.focus();
            } else {
                this.sourceViewEl.classList.add('hidden');
                this.scrollerEl.classList.remove('hidden');
                this.loadMarkdown(currentMd, false);
            }
        }

        setReadOnly(enabled) {
            this.readOnly = enabled;
            document.body.classList.toggle('readonly-mode', enabled);
            this.sourceTextarea.readOnly = enabled;
            if (enabled && this.activeIndex !== -1) {
                this.commitActiveBlock(true);
            }
        }

        setFocusMode(enabled) {
            this.focusMode = enabled;
            document.body.classList.toggle('focus-mode', enabled);
        }

        setTypewriterMode(enabled) {
            this.typewriterMode = enabled;
            document.body.classList.toggle('typewriter-mode', enabled);
        }

        _updateSourceGutter() {
            const count = this.sourceTextarea.value.split('\n').length;
            const lines = [];
            for (let i = 1; i <= count; i++) lines.push(`<div>${i}</div>`);
            this.sourceGutter.innerHTML = lines.join('');
        }

        _scrollToElement(el, viewportOffsetRatio = 0) {
            if (!el) return false;
            const scroller = this.scrollerEl;
            const scrollerRect = scroller.getBoundingClientRect();
            const elRect = el.getBoundingClientRect();
            const offset = viewportOffsetRatio > 0
                ? scroller.clientHeight * viewportOffsetRatio
                : 24;
            const targetTop = scroller.scrollTop + (elRect.top - scrollerRect.top) - offset;
            this.smoothScrollTo(targetTop);
            this._flashElement(el);
            return true;
        }

        _resolveAnchorElement(targetId, blockIndex) {
            const raw = String(targetId || '').replace(/^#/, '').trim();
            let decoded = raw;
            try { decoded = decodeURIComponent(raw); } catch (_) {}

            // 1. Direct blockIndex match first (infallible for Outline & [TOC] clicks — never collides with TOC links)
            if (typeof blockIndex === 'number' && !Number.isNaN(blockIndex) && blockIndex >= 0) {
                const blk = this.writeEl.querySelector(`.md-block[data-index="${blockIndex}"]`);
                if (blk && !blk.classList.contains('md-type-toc')) {
                    return blk.querySelector('h1, h2, h3, h4, h5, h6') || blk;
                }
            }

            // 2. Direct exact heading / id / HTML anchor match (explicitly excluding links inside .md-toc)
            const candidates = raw === decoded ? [raw] : [raw, decoded];
            for (const c of candidates) {
                if (!c) continue;
                const esc = CSS.escape(c);
                const matches = this.writeEl.querySelectorAll(
                    `h1[data-heading-id="${esc}"], h2[data-heading-id="${esc}"], h3[data-heading-id="${esc}"], ` +
                    `h4[data-heading-id="${esc}"], h5[data-heading-id="${esc}"], h6[data-heading-id="${esc}"], ` +
                    `[id="${esc}"], a[name="${esc}"]`
                );
                for (const m of matches) {
                    if (!m.closest('.md-toc')) return m;
                }
            }

            // 3. Normalized slug match (handles GitHub/Typora slug differences like `#1.-标题` vs `#1-标题`)
            const headings = Array.from(this.writeEl.querySelectorAll('h1, h2, h3, h4, h5, h6'))
                .filter(h => !h.closest('.md-toc'));
            const slugify = global.CarbonMarkdown.slugify;
            const normTarget = slugify(decoded);
            for (const h of headings) {
                const hid = (h.dataset.headingId || h.id || '').toLowerCase();
                if (hid === decoded.toLowerCase() || hid === normTarget) return h;
                if (slugify(h.textContent || '') === normTarget) return h;
            }

            // 4. Loose alphanumeric + CJK match (ignores dots, dashes, spaces, punctuation, case)
            const stripLoose = s => String(s || '')
                .toLowerCase()
                .replace(/[^\w\u4e00-\u9fff]/g, '')
                .replace(/_/g, '');
            const looseTarget = stripLoose(decoded);
            if (looseTarget) {
                for (const h of headings) {
                    const looseHeading = stripLoose(h.textContent || '');
                    if (looseHeading === looseTarget || looseHeading.endsWith(looseTarget)) {
                        return h;
                    }
                }
            }

            // 5. Fallback: footnote id (#fn-1 or #1)
            const fnMatch = this.writeEl.querySelector('#fn-' + CSS.escape(decoded.replace(/^fn-/, '')));
            if (fnMatch) return fnMatch;

            return null;
        }

        scrollToHeading(id, blockIndex) {
            if (this.sourceMode) {
                const item = this.outline.find(h =>
                    (typeof blockIndex === 'number' && h.blockIndex === blockIndex) || h.id === id
                );
                const searchText = item ? item.text : String(id || '');
                const src = this.sourceTextarea.value;
                const lines = src.split('\n');
                let targetLine = -1;
                let charOffset = 0;
                for (let li = 0; li < lines.length; li++) {
                    if (/^#{1,6}\s+/.test(lines[li])) {
                        const headingText = lines[li].replace(/^#{1,6}\s+/, '').replace(/[*_`~]/g, '').trim();
                        if (headingText === searchText || global.CarbonMarkdown.slugify(headingText) === global.CarbonMarkdown.slugify(searchText)) {
                            targetLine = li;
                            break;
                        }
                    }
                    charOffset += lines[li].length + 1;
                }
                if (targetLine !== -1) {
                    const lineHeight = parseFloat(getComputedStyle(this.sourceTextarea).lineHeight) || 24;
                    const targetTop = Math.max(0, targetLine * lineHeight - 24);
                    this.sourceTextarea.focus();
                    this.sourceTextarea.setSelectionRange(charOffset, charOffset + lines[targetLine].length);
                    this.sourceTextarea.scrollTop = targetTop;
                    this.sourceGutter.scrollTop = targetTop;
                    return true;
                }
                return false;
            }

            // Synchronously commit any active block FIRST so delayed blur never cancels scroll
            clearTimeout(this._blurTimer);
            this._blurTimer = null;
            if (this.activeIndex !== -1) {
                this.commitActiveBlock(true);
            }

            const el = this._resolveAnchorElement(id, blockIndex);
            if (el) {
                return this._scrollToElement(el, 0);
            }
            return false;
        }

        scrollToLineAndHighlight(lineNumber, query = '', opts = {}) {
            const targetLine = Math.max(1, Number(lineNumber) || 1);
            if (this.sourceMode) {
                const lines = this.sourceTextarea.value.split('\n');
                const clampedLine = Math.min(targetLine - 1, Math.max(0, lines.length - 1));
                let offset = 0;
                for (let li = 0; li < clampedLine; li++) {
                    offset += lines[li].length + 1;
                }
                const lineText = lines[clampedLine] || '';
                let selStart = offset;
                let selEnd = offset + lineText.length;
                if (query) {
                    try {
                        const flags = opts.caseSensitive ? '' : 'i';
                        const src = opts.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                        const m = new RegExp(src, flags).exec(lineText);
                        if (m && m[0].length > 0) {
                            selStart = offset + m.index;
                            selEnd = selStart + m[0].length;
                        }
                    } catch {}
                }
                const lineHeight = parseFloat(getComputedStyle(this.sourceTextarea).lineHeight) || 24;
                const targetTop = Math.max(0, clampedLine * lineHeight - 60);
                this.sourceTextarea.focus();
                this.sourceTextarea.setSelectionRange(selStart, selEnd);
                this.sourceTextarea.scrollTop = targetTop;
                this.sourceGutter.scrollTop = targetTop;
                return true;
            }

            clearTimeout(this._blurTimer);
            this._blurTimer = null;
            if (this.activeIndex !== -1) {
                this.commitActiveBlock(true);
            }

            let targetIdx = -1;
            for (let idx = 0; idx < this.blocks.length; idx++) {
                const b = this.blocks[idx];
                const s = b.startLine || 1;
                const e = b.endLine || s;
                if (targetLine >= s && targetLine <= e) {
                    targetIdx = idx;
                    break;
                }
                if (s <= targetLine) {
                    targetIdx = idx;
                }
            }
            if (targetIdx < 0 && this.blocks.length > 0) targetIdx = 0;
            const blkEl = targetIdx >= 0 ? this.writeEl.querySelector(`.md-block[data-index="${targetIdx}"]`) : null;
            if (!blkEl) return false;

            this._scrollToElement(blkEl, 0.25);

            // Briefly highlight matching query text inside target block if provided
            if (query) {
                try {
                    const flags = 'g' + (opts.caseSensitive ? '' : 'i');
                    const src = opts.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    const re = new RegExp(src, flags);
                    const walker = document.createTreeWalker(blkEl, NodeFilter.SHOW_TEXT);
                    const nodes = [];
                    let tn;
                    while ((tn = walker.nextNode())) {
                        if (tn.parentElement && tn.parentElement.closest('textarea, button, .md-code-gutter')) continue;
                        nodes.push(tn);
                    }
                    const createdMarks = [];
                    for (const node of nodes) {
                        const text = node.nodeValue;
                        re.lastIndex = 0;
                        if (!re.test(text)) continue;
                        re.lastIndex = 0;
                        const frag = document.createDocumentFragment();
                        let last = 0;
                        let m;
                        while ((m = re.exec(text)) !== null) {
                            if (m[0].length === 0) { re.lastIndex++; continue; }
                            if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
                            const mark = document.createElement('mark');
                            mark.className = 'ws-jump-mark';
                            mark.textContent = m[0];
                            frag.appendChild(mark);
                            createdMarks.push(mark);
                            last = m.index + m[0].length;
                        }
                        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
                        node.parentNode.replaceChild(frag, node);
                    }
                    if (createdMarks.length > 0) {
                        setTimeout(() => {
                            for (const mark of createdMarks) {
                                const p = mark.parentNode;
                                if (p) {
                                    p.replaceChild(document.createTextNode(mark.textContent), mark);
                                    p.normalize();
                                }
                            }
                        }, 2600);
                    }
                } catch {}
            }
            return true;
        }

        prepareForPrint() {
            if (this.sourceMode) {
                const raw = this.sourceTextarea.value || '';
                this.blocks = global.CarbonMarkdown.parseBlocks(raw);
                if (this.blocks.length === 0) {
                    this.blocks.push({ type: 'paragraph', text: '', raw: '' });
                }
                this.renderAll();
                return true;
            }
            clearTimeout(this._blurTimer);
            this._blurTimer = null;
            if (this.activeIndex !== -1) {
                this.commitActiveBlock(true);
            }
            return true;
        }

        // ==================== Undo / Redo ====================
        _scheduleHistoryPush() {
            clearTimeout(this._historyTimer);
            this._historyTimer = setTimeout(() => {
                if (this._isApplyingHistory) return;
                const snap = this.getMarkdown();
                if (this.undoStack[this.undoStack.length - 1] !== snap) {
                    this.undoStack.push(snap);
                    if (this.undoStack.length > 120) this.undoStack.shift();
                    this.redoStack = [];
                }
            }, 350);
        }

        undo() {
            if (this.readOnly) return;
            clearTimeout(this._historyTimer);
            this._historyTimer = null;
            const live = this.getMarkdown();
            if (this.undoStack[this.undoStack.length - 1] !== live) {
                this.undoStack.push(live);
                if (this.undoStack.length > 120) this.undoStack.shift();
                this.redoStack = [];
            }
            if (this.undoStack.length <= 1) return;
            this._isApplyingHistory = true;
            const current = this.undoStack.pop();
            this.redoStack.push(current);
            const prev = this.undoStack[this.undoStack.length - 1];
            this._hasUserEdited = (prev !== this._originalMarkdown);
            this.loadMarkdown(prev, false);
            this.onChange(prev, this._hasUserEdited);
            this._isApplyingHistory = false;
        }

        redo() {
            if (this.readOnly || this.redoStack.length === 0) return;
            this._isApplyingHistory = true;
            const next = this.redoStack.pop();
            this.undoStack.push(next);
            this._hasUserEdited = (next !== this._originalMarkdown);
            this.loadMarkdown(next, false);
            this.onChange(next, this._hasUserEdited);
            this._isApplyingHistory = false;
        }

        _emitChange(pushHistory = true) {
            this._hasUserEdited = true;
            const md = this.getMarkdown();
            if (pushHistory) this._scheduleHistoryPush();
            this.onChange(md, true);
        }

        // ==================== Find & Replace ====================
        find(query, opts) {
            this.findQuery = query || '';
            if (opts) this.findOptions = Object.assign(this.findOptions, opts);
            this.findMatches = [];
            this.findCurrent = -1;

            if (!this.sourceMode) {
                this._clearFindHighlights();
            }
            if (!this.findQuery) return { current: 0, total: 0 };

            if (this.sourceMode) {
                const re = this._buildFindRegex();
                if (!re) return { current: 0, total: 0 };
                const text = this.sourceTextarea.value;
                let m;
                while ((m = re.exec(text)) !== null) {
                    if (m[0].length === 0) { re.lastIndex++; continue; }
                    this.findMatches.push({ start: m.index, end: m.index + m[0].length });
                }
                if (this.findMatches.length > 0) {
                    this.findCurrent = 0;
                    this._selectSourceMatch();
                }
                return { current: this.findMatches.length ? 1 : 0, total: this.findMatches.length };
            }

            this._applyFindHighlights();
            if (this.findMatches.length > 0) {
                this.findCurrent = 0;
                this._focusDomMatch();
            }
            return { current: this.findMatches.length ? 1 : 0, total: this.findMatches.length };
        }

        findStep(delta) {
            if (this.findMatches.length === 0) return { current: 0, total: 0 };
            this.findCurrent = (this.findCurrent + delta + this.findMatches.length) % this.findMatches.length;
            if (this.sourceMode) this._selectSourceMatch();
            else this._focusDomMatch();
            return { current: this.findCurrent + 1, total: this.findMatches.length };
        }

        replaceCurrent(replacement) {
            if (this.readOnly || !this.findQuery) return { current: 0, total: 0 };
            const re = this._buildFindRegex(false);
            if (!re) return { current: 0, total: 0 };
            const md = this.getMarkdown();
            let count = 0;
            const target = Math.max(0, this.findCurrent);
            const gRe = this._buildFindRegex(true);
            const replaced = md.replace(gRe, (match) => {
                const out = (count === target) ? replacement : match;
                count++;
                return out;
            });
            this.loadMarkdown(replaced, false);
            this._emitChange();
            return this.find(this.findQuery);
        }

        replaceAll(replacement) {
            if (this.readOnly || !this.findQuery) return { current: 0, total: 0 };
            const gRe = this._buildFindRegex(true);
            if (!gRe) return { current: 0, total: 0 };
            const replaced = this.getMarkdown().replace(gRe, replacement);
            this.loadMarkdown(replaced, false);
            this._emitChange();
            return this.find(this.findQuery);
        }

        clearFind() {
            this.findQuery = '';
            this.findMatches = [];
            this.findCurrent = -1;
            this._clearFindHighlights();
        }

        _buildFindRegex(globalFlag = true) {
            try {
                const flags = (globalFlag ? 'g' : '') + (this.findOptions.caseSensitive ? '' : 'i');
                const src = this.findOptions.regex
                    ? this.findQuery
                    : this.findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                return new RegExp(src, flags);
            } catch (_) {
                return null;
            }
        }

        _clearFindHighlights() {
            const marks = this.writeEl.querySelectorAll('mark.find-match');
            marks.forEach(m => {
                const parent = m.parentNode;
                if (parent) {
                    parent.replaceChild(document.createTextNode(m.textContent), m);
                    parent.normalize();
                }
            });
        }

        _applyFindHighlights() {
            this._clearFindHighlights();
            this.findMatches = [];
            const re = this._buildFindRegex(true);
            if (!re) return;

            const walker = document.createTreeWalker(this.writeEl, NodeFilter.SHOW_TEXT);
            const textNodes = [];
            let node;
            while ((node = walker.nextNode())) {
                if (node.parentElement && node.parentElement.closest('textarea, button, .md-code-gutter')) continue;
                textNodes.push(node);
            }

            for (const tn of textNodes) {
                const text = tn.nodeValue;
                re.lastIndex = 0;
                if (!re.test(text)) continue;
                re.lastIndex = 0;
                const frag = document.createDocumentFragment();
                let last = 0;
                let m;
                while ((m = re.exec(text)) !== null) {
                    if (m[0].length === 0) { re.lastIndex++; continue; }
                    if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
                    const mark = document.createElement('mark');
                    mark.className = 'find-match';
                    mark.textContent = m[0];
                    frag.appendChild(mark);
                    this.findMatches.push(mark);
                    last = m.index + m[0].length;
                }
                if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
                tn.parentNode.replaceChild(frag, tn);
            }
        }

        _focusDomMatch() {
            this.findMatches.forEach(m => m.classList.remove('find-current'));
            const cur = this.findMatches[this.findCurrent];
            if (cur) {
                cur.classList.add('find-current');
                cur.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }

        _selectSourceMatch() {
            const cur = this.findMatches[this.findCurrent];
            if (cur) {
                this.sourceTextarea.focus();
                this.sourceTextarea.setSelectionRange(cur.start, cur.end);
            }
        }
    }

    global.TyporaEditor = TyporaEditor;
})(window);
