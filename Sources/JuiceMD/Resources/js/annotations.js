// JuiceMD Git-Clean Sidecar Reading Annotations Manager
// Stores highlights & notes outside the Markdown file (never dirties git status/diff).
(function (global) {
    'use strict';

    const COLOR_LABELS = {
        yellow: '黄',
        green: '绿',
        blue: '蓝',
        pink: '粉'
    };

    class AnnotationsManager {
        constructor(options) {
            this.writeEl = options.writeEl;
            this.scrollerEl = options.scrollerEl;
            this.listEl = options.listEl;
            this.countEl = options.countEl;
            this.sendToNative = options.sendToNative || (() => {});
            this.onToast = options.onToast || (() => {});
            this.onCopyText = options.onCopyText || (() => {});
            this.onExportMarkdown = options.onExportMarkdown || null;
            this.onRequestReadingView = options.onRequestReadingView || null;

            this.docKey = '';
            this.docTitle = '';
            this.items = [];
            this.colorFilter = 'all';
            this.orphanedIds = new Set();
            this.popoverEl = null;
            this.activeAnnId = null;

            this._createPopover();
            this._bindGlobalEvents();
        }

        _createPopover() {
            const el = document.createElement('div');
            el.id = 'annotation-popover';
            el.className = 'annotation-popover hidden';
            el.setAttribute('role', 'dialog');
            el.setAttribute('aria-label', '编辑高亮批注');
            el.innerHTML = [
                '<div class="ann-pop-top">',
                '  <div class="ann-color-dots">',
                '    <button type="button" class="ann-dot" data-color="yellow" title="黄色高亮"></button>',
                '    <button type="button" class="ann-dot" data-color="green" title="绿色高亮"></button>',
                '    <button type="button" class="ann-dot" data-color="blue" title="蓝色高亮"></button>',
                '    <button type="button" class="ann-dot" data-color="pink" title="粉色高亮"></button>',
                '  </div>',
                '  <div class="ann-pop-actions">',
                '    <button type="button" class="ann-mini-btn" id="ann-btn-copy" title="复制原文">复制</button>',
                '    <button type="button" class="ann-mini-btn ann-danger" id="ann-btn-delete" title="删除高亮">删除</button>',
                '  </div>',
                '</div>',
                '<div class="ann-pop-quote" id="ann-pop-quote"></div>',
                '<textarea class="ann-pop-note" id="ann-pop-note" rows="3" placeholder="写下你的批注（不会修改原 Markdown 文件）..."></textarea>',
                '<div class="ann-pop-footer">',
                '  <span class="ann-git-badge">Git 零污染 · 本地侧车存储</span>',
                '  <button type="button" class="ann-save-btn" id="ann-btn-save">保存批注</button>',
                '</div>'
            ].join('');
            document.body.appendChild(el);
            this.popoverEl = el;

            el.querySelectorAll('.ann-dot').forEach(btn => {
                btn.addEventListener('click', () => {
                    const item = this.items.find(a => a.id === this.activeAnnId);
                    if (!item) return;
                    item.color = btn.dataset.color;
                    this._updateDotSelection(item.color);
                    this.sendToNative('saveAnnotation', item);
                });
            });

            el.querySelector('#ann-btn-copy').addEventListener('click', () => {
                const item = this.items.find(a => a.id === this.activeAnnId);
                if (!item) return;
                this.onCopyText(item.quote);
                this.onToast('已复制高亮原文');
            });

            el.querySelector('#ann-btn-delete').addEventListener('click', () => {
                if (!this.activeAnnId || !this.docKey) return;
                this.sendToNative('deleteAnnotation', { id: this.activeAnnId, docKey: this.docKey });
                this.hidePopover();
                this.onToast('已删除批注');
            });

            el.querySelector('#ann-btn-save').addEventListener('click', () => {
                const item = this.items.find(a => a.id === this.activeAnnId);
                if (!item) return;
                item.note = el.querySelector('#ann-pop-note').value;
                this.sendToNative('saveAnnotation', item);
                this.hidePopover();
                this.onToast('已保存批注（原文件未改动）');
            });

            el.querySelector('#ann-pop-note').addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    this.hidePopover();
                } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    el.querySelector('#ann-btn-save').click();
                }
            });
        }

        _updateDotSelection(color) {
            if (!this.popoverEl) return;
            this.popoverEl.querySelectorAll('.ann-dot').forEach(btn => {
                btn.classList.toggle('is-active', btn.dataset.color === color);
            });
        }

        _bindGlobalEvents() {
            if (this.writeEl) {
                this.writeEl.addEventListener('click', (e) => {
                    const mark = e.target.closest('mark.juice-annotation');
                    if (mark && mark.dataset.annId) {
                        e.stopPropagation();
                        this.openPopoverForId(mark.dataset.annId, mark);
                    }
                });
            }

            document.addEventListener('mousedown', (e) => {
                if (!this.popoverEl || this.popoverEl.classList.contains('hidden')) return;
                if (!this.popoverEl.contains(e.target) && !e.target.closest('mark.juice-annotation')) {
                    this.hidePopover();
                }
            });

            if (this.scrollerEl) {
                this.scrollerEl.addEventListener('scroll', () => this.hidePopover(), { passive: true });
            }
        }

        setDocument(docKey, docTitle) {
            this.docKey = docKey || '';
            this.docTitle = docTitle || '未命名.md';
            this.items = [];
            this.orphanedIds.clear();
            this.hidePopover();
            this.renderSidebar();
            if (this.docKey) {
                this.sendToNative('getAnnotations', { docKey: this.docKey });
            } else {
                this.clearMarks();
            }
        }

        updateDocKey(newDocKey, newDocTitle) {
            const nextKey = newDocKey || '';
            const nextTitle = newDocTitle || this.docTitle || '未命名.md';
            if (nextKey === this.docKey && nextTitle === this.docTitle) return;
            const prevKey = this.docKey;
            this.docKey = nextKey;
            this.docTitle = nextTitle;
            if (prevKey !== nextKey && nextKey) {
                this.items.forEach(item => { item.docKey = nextKey; });
                this.sendToNative('getAnnotations', { docKey: nextKey });
            } else {
                this.renderSidebar();
            }
        }

        receiveAnnotations(payload) {
            if (!payload) return;
            if (payload.docKey && this.docKey && payload.docKey !== this.docKey) return;
            this.items = Array.isArray(payload.annotations) ? payload.annotations : [];
            this.applyMarks();
            this.renderSidebar();
        }

        createFromSelection(color = 'yellow', openNote = false) {
            if (!this.docKey) {
                this.onToast('请先保存文件再添加持久批注');
                return false;
            }
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
                this.onToast('请先在阅读视图中选中一段文字');
                return false;
            }
            const range = sel.getRangeAt(0);
            if (!this.writeEl || !this.writeEl.contains(range.commonAncestorContainer)) {
                if (this.onRequestReadingView) {
                    this.onToast('请先切换到只读阅读模式 (⌘⇧R) 添加高亮批注');
                }
                return false;
            }
            const quote = sel.toString().trim();
            if (!quote) return false;

            const { prefix, suffix } = this._extractContext(quote, range);
            const id = (global.crypto && typeof global.crypto.randomUUID === 'function')
                ? global.crypto.randomUUID()
                : ('ann-' + Date.now() + '-' + Math.random().toString(16).slice(2, 8));

            const annotation = {
                id,
                docKey: this.docKey,
                quote,
                prefix,
                suffix,
                color,
                note: '',
                createdAt: Date.now() / 1000,
                updatedAt: Date.now() / 1000
            };
            this.items.push(annotation);
            this.applyMarks();
            this.renderSidebar();
            this.sendToNative('saveAnnotation', annotation);
            sel.removeAllRanges();
            this.onToast('已添加高亮批注（Git 零污染）');

            if (openNote) {
                requestAnimationFrame(() => {
                    const safeId = (global.CSS && typeof global.CSS.escape === 'function') ? global.CSS.escape(id) : id;
                    const mark = this.writeEl.querySelector(`mark.juice-annotation[data-ann-id="${safeId}"]`);
                    this.openPopoverForId(id, mark);
                });
            }
            return true;
        }

        _extractContext(quote, range) {
            try {
                const block = range.startContainer.parentElement
                    ? range.startContainer.parentElement.closest('.md-block, p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th')
                    : null;
                const full = block ? (block.textContent || '') : (this.writeEl.textContent || '');
                const idx = full.indexOf(quote);
                if (idx >= 0) {
                    return {
                        prefix: full.slice(Math.max(0, idx - 32), idx),
                        suffix: full.slice(idx + quote.length, idx + quote.length + 32)
                    };
                }
            } catch {}
            return { prefix: '', suffix: '' };
        }

        clearMarks() {
            if (!this.writeEl) return;
            const marks = this.writeEl.querySelectorAll('mark.juice-annotation');
            marks.forEach(mark => {
                const parent = mark.parentNode;
                if (!parent) return;
                while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
                parent.removeChild(mark);
                parent.normalize();
            });
        }

        applyMarks() {
            if (!this.writeEl) return;
            this.clearMarks();
            this.orphanedIds.clear();
            if (!this.items.length) return;

            for (const ann of this.items) {
                const ok = this._wrapQuoteInRoot(this.writeEl, ann);
                if (!ok) {
                    this.orphanedIds.add(ann.id);
                }
            }
        }

        _collectTextNodes(root) {
            const nodes = [];
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
                acceptNode(node) {
                    const p = node.parentElement;
                    if (!p) return NodeFilter.FILTER_REJECT;
                    if (p.closest('.juice-cjk-sp, .bilingual-translation, .md-code-header, script, style')) {
                        return NodeFilter.FILTER_REJECT;
                    }
                    return node.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
                }
            });
            let cur;
            let offset = 0;
            while ((cur = walker.nextNode())) {
                const len = cur.nodeValue.length;
                nodes.push({ node: cur, start: offset, end: offset + len });
                offset += len;
            }
            return { nodes, fullText: nodes.map(n => n.node.nodeValue).join('') };
        }

        _findQuoteOffset(fullText, ann) {
            const quote = ann.quote || '';
            if (!quote) return -1;
            const candidates = [];
            let from = 0;
            while (from <= fullText.length) {
                const idx = fullText.indexOf(quote, from);
                if (idx === -1) break;
                candidates.push(idx);
                from = idx + 1;
                if (candidates.length > 50) break;
            }
            if (candidates.length === 0) return -1;
            if (candidates.length === 1) return candidates[0];

            // Score by prefix + suffix context match (W3C TextQuoteSelector)
            let bestIdx = candidates[0];
            let bestScore = -1;
            const pre = ann.prefix || '';
            const suf = ann.suffix || '';
            for (const idx of candidates) {
                let score = 0;
                if (pre) {
                    const actualPre = fullText.slice(Math.max(0, idx - pre.length), idx);
                    for (let i = 1; i <= Math.min(pre.length, actualPre.length); i++) {
                        if (actualPre[actualPre.length - i] === pre[pre.length - i]) score++;
                        else break;
                    }
                }
                if (suf) {
                    const actualSuf = fullText.slice(idx + quote.length, idx + quote.length + suf.length);
                    for (let i = 0; i < Math.min(suf.length, actualSuf.length); i++) {
                        if (actualSuf[i] === suf[i]) score++;
                        else break;
                    }
                }
                if (score > bestScore) {
                    bestScore = score;
                    bestIdx = idx;
                }
            }
            return bestIdx;
        }

        _wrapQuoteInRoot(root, ann) {
            const { nodes, fullText } = this._collectTextNodes(root);
            const matchStart = this._findQuoteOffset(fullText, ann);
            if (matchStart < 0) return false;
            const matchEnd = matchStart + ann.quote.length;

            // Wrap each intersecting text slice in reverse order so offsets remain valid
            const slices = [];
            for (const entry of nodes) {
                if (entry.end <= matchStart || entry.start >= matchEnd) continue;
                slices.push({
                    node: entry.node,
                    localStart: Math.max(0, matchStart - entry.start),
                    localEnd: Math.min(entry.node.nodeValue.length, matchEnd - entry.start)
                });
            }
            if (!slices.length) return false;

            for (let i = slices.length - 1; i >= 0; i--) {
                const s = slices[i];
                if (s.localEnd <= s.localStart) continue;
                try {
                    const range = document.createRange();
                    range.setStart(s.node, s.localStart);
                    range.setEnd(s.node, s.localEnd);
                    const mark = document.createElement('mark');
                    mark.className = 'juice-annotation' + (ann.note ? ' has-note' : '');
                    mark.dataset.annId = ann.id;
                    mark.dataset.color = ann.color || 'yellow';
                    if (ann.note) mark.title = ann.note;
                    range.surroundContents(mark);
                } catch {}
            }
            return true;
        }

        openPopoverForId(id, anchorEl) {
            const item = this.items.find(a => a.id === id);
            if (!item || !this.popoverEl) return;
            this.activeAnnId = id;
            this._updateDotSelection(item.color || 'yellow');
            this.popoverEl.querySelector('#ann-pop-quote').textContent = item.quote;
            this.popoverEl.querySelector('#ann-pop-note').value = item.note || '';
            this.popoverEl.classList.remove('hidden');

            const popW = 320;
            const popH = 220;
            let left = (window.innerWidth - popW) / 2;
            let top = 120;
            if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
                const r = anchorEl.getBoundingClientRect();
                left = Math.max(12, Math.min(window.innerWidth - popW - 12, r.left));
                top = (r.bottom + 8 + popH < window.innerHeight - 20) ? (r.bottom + 8) : Math.max(56, r.top - popH - 8);
            }
            this.popoverEl.style.left = left + 'px';
            this.popoverEl.style.top = top + 'px';
            setTimeout(() => {
                const ta = this.popoverEl.querySelector('#ann-pop-note');
                if (ta) ta.focus();
            }, 20);
        }

        hidePopover() {
            if (this.popoverEl) this.popoverEl.classList.add('hidden');
            this.activeAnnId = null;
        }

        setFilter(color) {
            this.colorFilter = color || 'all';
            this.renderSidebar();
        }

        exportAllMarkdown() {
            if (!this.items.length) {
                this.onToast('当前文档暂无批注');
                return;
            }
            const lines = [`# 《${this.docTitle || '文档'}》阅读批注`, ''];
            const labels = { yellow: '黄色高亮', green: '绿色高亮', blue: '蓝色高亮', pink: '粉色高亮' };
            this.items.forEach((ann, idx) => {
                lines.push(`## ${idx + 1}. ${labels[ann.color] || '高亮'}`);
                lines.push('');
                String(ann.quote || '').split(/\r?\n/).forEach(l => lines.push(`> ${l}`));
                if (ann.note && ann.note.trim()) {
                    lines.push('');
                    lines.push(`**批注**：${ann.note.trim()}`);
                }
                lines.push('');
            });
            const md = lines.join('\n');
            if (this.onExportMarkdown) {
                this.onExportMarkdown(md);
            } else {
                this.onCopyText(md);
                this.onToast('已复制批注 Markdown');
            }
        }

        renderSidebar() {
            if (!this.listEl) return;
            if (this.countEl) {
                this.countEl.textContent = this.items.length ? String(this.items.length) : '';
            }
            const filtered = this.colorFilter === 'all'
                ? this.items
                : this.items.filter(a => a.color === this.colorFilter);

            this.listEl.innerHTML = '';
            if (!this.docKey) {
                this.listEl.innerHTML = '<div class="sidebar-empty">打开或保存文件后即可添加<br>Git 零污染高亮与阅读批注</div>';
                return;
            }
            if (!filtered.length) {
                this.listEl.innerHTML = '<div class="sidebar-empty">在阅读模式下选中文字<br>右键或点工具栏即可高亮批注</div>';
                return;
            }

            for (const ann of filtered) {
                const card = document.createElement('div');
                card.className = 'ann-card';
                card.dataset.color = ann.color || 'yellow';

                const top = document.createElement('div');
                top.className = 'ann-card-top';
                const badge = document.createElement('span');
                badge.className = 'ann-card-badge';
                badge.textContent = COLOR_LABELS[ann.color] || '黄';
                top.appendChild(badge);

                if (this.orphanedIds.has(ann.id)) {
                    const warn = document.createElement('span');
                    warn.className = 'ann-orphan-tag';
                    warn.textContent = '原文已变动';
                    top.appendChild(warn);
                }

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'ann-card-del';
                delBtn.textContent = '×';
                delBtn.title = '删除';
                delBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.sendToNative('deleteAnnotation', { id: ann.id, docKey: this.docKey });
                });
                top.appendChild(delBtn);

                const quoteEl = document.createElement('div');
                quoteEl.className = 'ann-card-quote';
                quoteEl.textContent = ann.quote;

                card.appendChild(top);
                card.appendChild(quoteEl);

                if (ann.note && ann.note.trim()) {
                    const noteEl = document.createElement('div');
                    noteEl.className = 'ann-card-note';
                    noteEl.textContent = ann.note;
                    card.appendChild(noteEl);
                }

                card.addEventListener('click', () => {
                    if (this.onRequestReadingView) this.onRequestReadingView();
                    requestAnimationFrame(() => {
                        const mark = this.writeEl && this.writeEl.querySelector(`mark.juice-annotation[data-ann-id="${ann.id}"]`);
                        if (mark) {
                            mark.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            mark.classList.remove('ann-flash');
                            void mark.offsetWidth;
                            mark.classList.add('ann-flash');
                        } else {
                            this.openPopoverForId(ann.id, card);
                        }
                    });
                });

                this.listEl.appendChild(card);
            }
        }
    }

    global.AnnotationsManager = AnnotationsManager;
})(typeof window !== 'undefined' ? window : globalThis);
