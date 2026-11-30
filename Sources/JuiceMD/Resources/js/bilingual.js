// JuiceMD Immersive Bilingual Reading Engine (Viewport Lazy-Loaded + Batched + Table Support)
(function (global) {
    'use strict';

    class BilingualManager {
        constructor(options) {
            this.editor = options.editor;
            this.writeEl = options.writeEl;
            this.scrollerEl = options.scrollerEl;
            this.sendToNative = options.sendToNative;
            this.resolveAssetUrl = options.resolveAssetUrl || (u => u);
            this.onToast = options.onToast || (() => {});
            this.onNeedApiKey = options.onNeedApiKey || (() => {});
            this.onStateChange = options.onStateChange || (() => {});

            this.enabled = false;
            this.translateTables = true;
            this.units = new Map(); // unitId -> { id, text, blockIndex, hostEl, transEl, kind, status }
            this.pendingQueue = [];
            this.inFlightBatches = new Map(); // batchID -> [unitId]
            this.maxConcurrent = 2;
            this.batchSeq = 0;
            this.flushTimer = null;
            this.observer = null;
        }

        setTranslateTables(enabled) {
            const next = Boolean(enabled);
            if (this.translateTables === next) return;
            this.translateTables = next;
            if (this.enabled) {
                this.rebuildAll();
            }
        }

        setEnabled(enabled) {
            const next = Boolean(enabled);
            if (this.enabled === next) return;
            this.enabled = next;
            document.body.classList.toggle('bilingual-mode', next);
            this.onStateChange(next, false);

            if (!next) {
                this._teardown();
                this.sendToNative('cancelBilingualTranslations');
            } else {
                this.rebuildAll();
            }
        }

        toggle() {
            this.setEnabled(!this.enabled);
        }

        onDocumentLoaded() {
            this._teardown();
            if (this.enabled) {
                this.rebuildAll();
            }
        }

        refreshBlock(blockIndex) {
            if (!this.enabled) return;
            const blockEl = this.writeEl.querySelector(`.md-block[data-index="${blockIndex}"]`);
            if (!blockEl) return;

            // Remove stale unit entries for this block
            for (const [id, unit] of this.units.entries()) {
                if (unit.blockIndex === blockIndex) {
                    this.units.delete(id);
                }
            }
            blockEl.querySelectorAll('.md-bilingual-trans, .md-bilingual-cell').forEach(n => n.remove());
            this._prepareBlock(blockEl, blockIndex);
            this._scheduleFlush();
        }

        rebuildAll() {
            this._teardown();
            if (!this.enabled || this.editor.sourceMode) return;

            this.observer = new IntersectionObserver((entries) => {
                let added = false;
                for (const entry of entries) {
                    if (!entry.isIntersecting) continue;
                    const blockEl = entry.target;
                    const idx = Number(blockEl.dataset.index);
                    if (Number.isNaN(idx)) continue;
                    this.observer.unobserve(blockEl);
                    if (this._prepareBlock(blockEl, idx)) {
                        added = true;
                    }
                }
                if (added) this._scheduleFlush();
            }, {
                root: this.scrollerEl,
                rootMargin: '420px 0px'
            });

            const blockEls = this.writeEl.querySelectorAll('.md-block');
            blockEls.forEach(blockEl => {
                const idx = Number(blockEl.dataset.index);
                const blk = this.editor.blocks[idx];
                if (blk && this._isTranslatableBlock(blk)) {
                    this.observer.observe(blockEl);
                }
            });
        }

        _teardown() {
            if (this.observer) {
                this.observer.disconnect();
                this.observer = null;
            }
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
            this.units.clear();
            this.pendingQueue = [];
            this.inFlightBatches.clear();
            this.writeEl.querySelectorAll('.md-bilingual-trans, .md-bilingual-cell').forEach(n => n.remove());
            this.onStateChange(this.enabled, false);
        }

        _isTranslatableBlock(blk) {
            if (!blk) return false;
            if (['heading', 'paragraph', 'blockquote', 'list'].includes(blk.type)) return true;
            if (blk.type === 'table' && this.translateTables) return true;
            return false;
        }

        _hasMeaningfulText(text) {
            const s = String(text || '')
                .replace(/`[^`]+`/g, '')
                .replace(/\$[^$\n]+\$/g, '')
                .replace(/https?:\/\/\S+/g, '')
                .replace(/[\d\s\-_|*#>~`.,:;!?()[\]{}/\\+=]+/g, '');
            return s.length > 0;
        }

        _prepareBlock(blockEl, idx) {
            const blk = this.editor.blocks[idx];
            if (!blk || !this._isTranslatableBlock(blk)) return false;
            if (blockEl.classList.contains('is-active')) return false;

            let addedAny = false;

            if (blk.type === 'heading' && this._hasMeaningfulText(blk.text)) {
                const transEl = this._createOverlayEl(`md-bilingual-trans is-heading is-h${blk.level}`);
                blockEl.appendChild(transEl);
                this._registerUnit(`b${idx}_h`, blk.text, idx, blockEl, transEl, 'heading');
                addedAny = true;
            } else if (blk.type === 'paragraph' && this._hasMeaningfulText(blk.text)) {
                const transEl = this._createOverlayEl('md-bilingual-trans is-paragraph');
                blockEl.appendChild(transEl);
                this._registerUnit(`b${idx}_p`, blk.text, idx, blockEl, transEl, 'paragraph');
                addedAny = true;
            } else if (blk.type === 'blockquote' && this._hasMeaningfulText(blk.content)) {
                const host = blockEl.querySelector('.md-callout-body') || blockEl.querySelector('blockquote') || blockEl;
                const transEl = this._createOverlayEl('md-bilingual-trans is-quote');
                host.appendChild(transEl);
                this._registerUnit(`b${idx}_q`, blk.content, idx, host, transEl, 'quote');
                addedAny = true;
            } else if (blk.type === 'list') {
                // Match each rendered <li> to its raw Markdown list line so inline syntax is preserved
                const liEls = Array.from(blockEl.querySelectorAll('li'));
                const rawItemLines = (blk.lines || [])
                    .map(l => l.match(/^\s*(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/))
                    .filter(Boolean)
                    .map(m => m[1].trim());

                liEls.forEach((li, liIdx) => {
                    const srcText = rawItemLines[liIdx] || (li.querySelector('.task-text') ? li.querySelector('.task-text').textContent : li.textContent);
                    if (!this._hasMeaningfulText(srcText)) return;
                    const transEl = this._createOverlayEl('md-bilingual-trans is-list-item');
                    const nestedList = li.querySelector(':scope > ul, :scope > ol');
                    if (nestedList) li.insertBefore(transEl, nestedList);
                    else li.appendChild(transEl);
                    this._registerUnit(`b${idx}_li${liIdx}`, srcText, idx, li, transEl, 'list');
                    addedAny = true;
                });
            } else if (blk.type === 'table' && this.translateTables) {
                const ths = Array.from(blockEl.querySelectorAll('thead th'));
                ths.forEach((th, ci) => {
                    const rawCell = (blk.headers && blk.headers[ci]) || th.textContent || '';
                    if (!this._hasMeaningfulText(rawCell)) return;
                    const cellEl = this._createOverlayEl('md-bilingual-cell');
                    th.appendChild(cellEl);
                    this._registerUnit(`b${idx}_th${ci}`, rawCell, idx, th, cellEl, 'table');
                    addedAny = true;
                });

                const trs = Array.from(blockEl.querySelectorAll('tbody tr'));
                trs.forEach((tr, ri) => {
                    const tds = Array.from(tr.querySelectorAll('td'));
                    tds.forEach((td, ci) => {
                        const rawCell = (blk.rows && blk.rows[ri] && blk.rows[ri][ci]) || td.textContent || '';
                        if (!this._hasMeaningfulText(rawCell)) return;
                        const cellEl = this._createOverlayEl('md-bilingual-cell');
                        td.appendChild(cellEl);
                        this._registerUnit(`b${idx}_td${ri}_${ci}`, rawCell, idx, td, cellEl, 'table');
                        addedAny = true;
                    });
                });
            }

            return addedAny;
        }

        _createOverlayEl(className) {
            const div = document.createElement('div');
            div.className = className + ' is-loading';
            div.textContent = '翻译中…';
            // Prevent clicking the translation overlay from opening raw block edit unexpectedly
            div.addEventListener('click', (e) => {
                if (e.target.closest('a.md-link')) return; // Allow clickable links inside translation!
                e.stopPropagation();
            });
            return div;
        }

        _registerUnit(id, text, blockIndex, hostEl, transEl, kind) {
            const unit = { id, text, blockIndex, hostEl, transEl, kind, status: 'queued', translation: '' };
            this.units.set(id, unit);
            this.pendingQueue.push(id);
        }

        _scheduleFlush() {
            clearTimeout(this.flushTimer);
            this.flushTimer = setTimeout(() => this._flushQueue(), 50);
        }

        _flushQueue() {
            if (!this.enabled) return;
            while (this.inFlightBatches.size < this.maxConcurrent && this.pendingQueue.length > 0) {
                const batchItems = [];
                const batchIds = [];
                let totalChars = 0;

                while (this.pendingQueue.length > 0) {
                    const uid = this.pendingQueue[0];
                    const unit = this.units.get(uid);
                    if (!unit || unit.status !== 'queued') {
                        this.pendingQueue.shift();
                        continue;
                    }
                    const maxItems = unit.kind === 'table' ? 12 : 4;
                    if (batchItems.length > 0 && (batchItems.length >= maxItems || totalChars + unit.text.length > 1400)) {
                        break;
                    }
                    this.pendingQueue.shift();
                    unit.status = 'loading';
                    batchItems.push({ id: unit.id, text: unit.text });
                    batchIds.push(unit.id);
                    totalChars += unit.text.length;
                }

                if (batchItems.length === 0) break;

                const batchID = `bg_${++this.batchSeq}`;
                this.inFlightBatches.set(batchID, batchIds);
                this.onStateChange(this.enabled, true);
                this.sendToNative('translateBilingualBatch', {
                    batchID,
                    items: batchItems,
                    bypassCache: false
                });
            }
            if (this.inFlightBatches.size === 0 && this.pendingQueue.length === 0) {
                this.onStateChange(this.enabled, false);
            }
        }

        onBatchResult(payload) {
            if (!this.enabled || !payload) return;
            const batchID = payload.batchID;
            const results = payload.results || {};
            const isFinal = payload.final !== false;
            const batchIds = this.inFlightBatches.get(batchID) || Object.keys(results);

            let resolvedAll = true;
            for (const uid of batchIds) {
                const unit = this.units.get(uid);
                if (!unit) continue;
                if (Object.prototype.hasOwnProperty.call(results, uid)) {
                    const translated = results[uid];
                    if (!translated) {
                        unit.transEl.remove();
                        unit.status = 'skipped';
                    } else {
                        this._renderUnitTranslation(unit, translated);
                    }
                } else if (unit.status === 'loading') {
                    if (isFinal) {
                        unit.status = 'error';
                        this._renderUnitError(unit, '未返回该段译文');
                    } else {
                        resolvedAll = false;
                    }
                }
            }

            if ((isFinal || resolvedAll) && batchID) {
                this.inFlightBatches.delete(batchID);
                this._flushQueue();
            }
        }

        onBatchError(payload) {
            if (!payload) return;
            const batchID = payload.batchID;
            const batchIds = this.inFlightBatches.get(batchID) || [];
            this.inFlightBatches.delete(batchID);

            if (payload.needApiKey) {
                this.setEnabled(false);
                this.onToast(payload.message || '请先配置 DeepSeek API Key');
                this.onNeedApiKey();
                return;
            }

            for (const uid of batchIds) {
                const unit = this.units.get(uid);
                if (!unit || unit.status === 'done') continue;
                unit.status = 'error';
                this._renderUnitError(unit, payload.message || '翻译失败');
            }
            this._flushQueue();
        }

        _renderUnitTranslation(unit, translated) {
            unit.status = 'done';
            unit.translation = translated;
            const el = unit.transEl;
            el.classList.remove('is-loading', 'is-error');

            // Render inline Markdown so `code`, $math$, **bold**, and [links](url) stay intact!
            const ctx = { resolveAssetUrl: this.resolveAssetUrl };
            const html = global.CarbonMarkdown.renderInline(translated, ctx);
            el.innerHTML = `<span class="md-bilingual-body">${html}</span>` +
                `<span class="md-bilingual-tools">` +
                `<button type="button" data-bi-act="retry" title="重新翻译">↻</button>` +
                `<button type="button" data-bi-act="copy" title="复制译文">复制</button>` +
                `</span>`;

            el.querySelector('[data-bi-act="retry"]').addEventListener('click', (e) => {
                e.stopPropagation();
                this._retranslateSingle(unit);
            });
            el.querySelector('[data-bi-act="copy"]').addEventListener('click', (e) => {
                e.stopPropagation();
                this.sendToNative('copyText', { text: unit.translation });
                this.onToast('已复制译文');
            });
        }

        _renderUnitError(unit, errMsg) {
            const el = unit.transEl;
            el.classList.remove('is-loading');
            el.classList.add('is-error');
            el.innerHTML = `<span>${global.CarbonMarkdown.escapeHtml(errMsg)}</span> ` +
                `<button type="button" class="link-reset-btn" data-bi-retry="1">重试</button>`;
            el.querySelector('[data-bi-retry]').addEventListener('click', (e) => {
                e.stopPropagation();
                this._retranslateSingle(unit);
            });
        }

        _retranslateSingle(unit) {
            unit.status = 'loading';
            unit.transEl.classList.remove('is-error');
            unit.transEl.classList.add('is-loading');
            unit.transEl.textContent = '重新翻译中…';
            const batchID = `bg_${++this.batchSeq}`;
            this.inFlightBatches.set(batchID, [unit.id]);
            this.onStateChange(this.enabled, true);
            this.sendToNative('translateBilingualBatch', {
                batchID,
                items: [{ id: unit.id, text: unit.text }],
                bypassCache: true
            });
        }
    }

    global.BilingualManager = BilingualManager;
})(window);
