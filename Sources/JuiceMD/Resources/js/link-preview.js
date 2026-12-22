// JuiceMD Hover Link Preview Card (Internal anchors, sandboxed local Markdown peeks, privacy-safe external links)
(function (global) {
    'use strict';

    class LinkPreviewManager {
        constructor(options) {
            this.getBaseDir = options.getBaseDir || (() => '');
            this.getOutline = options.getOutline || (() => []);
            this.getWriteEl = options.getWriteEl || (() => null);
            this.sendToNative = options.sendToNative || (() => {});
            this.onOpenLink = options.onOpenLink || (() => {});
            this.onOpenSplit = options.onOpenSplit || null;
            this.onScrollAnchor = options.onScrollAnchor || (() => {});

            this.cardEl = null;
            this.showTimer = null;
            this.hideTimer = null;
            this.activeHref = '';
            this.pendingReqId = 0;
            this.activeAnchorRect = null;
            this.isHoveringCard = false;

            this._createCard();
            this._bindEvents();
        }

        _createCard() {
            const el = document.createElement('div');
            el.id = 'link-preview-card';
            el.className = 'link-preview-card hidden';
            el.setAttribute('role', 'tooltip');
            el.addEventListener('mouseenter', () => {
                this.isHoveringCard = true;
                clearTimeout(this.hideTimer);
            });
            el.addEventListener('mouseleave', () => {
                this.isHoveringCard = false;
                this._scheduleHide();
            });
            document.body.appendChild(el);
            this.cardEl = el;
        }

        _bindEvents() {
            document.addEventListener('mouseover', (e) => {
                const link = e.target && e.target.closest ? e.target.closest('a.md-link, .cm-md-link') : null;
                if (!link) return;
                const href = link.getAttribute('href') || link.getAttribute('data-href') || '';
                if (!href) return;
                clearTimeout(this.hideTimer);
                if (this.activeHref === href && !this.cardEl.classList.contains('hidden')) return;
                clearTimeout(this.showTimer);
                this.showTimer = setTimeout(() => {
                    this.activeHref = href;
                    this.activeAnchorRect = link.getBoundingClientRect();
                    this._showForHref(href);
                }, 260);
            });

            document.addEventListener('mouseout', (e) => {
                const link = e.target && e.target.closest ? e.target.closest('a.md-link, .cm-md-link') : null;
                if (!link) return;
                if (e.relatedTarget && link.contains(e.relatedTarget)) return;
                clearTimeout(this.showTimer);
                this._scheduleHide();
            });

            document.addEventListener('scroll', () => this.hide(), true);
        }

        _scheduleHide() {
            clearTimeout(this.hideTimer);
            this.hideTimer = setTimeout(() => {
                if (!this.isHoveringCard) this.hide();
            }, 180);
        }

        hide() {
            clearTimeout(this.showTimer);
            clearTimeout(this.hideTimer);
            this.activeHref = '';
            if (this.cardEl) this.cardEl.classList.add('hidden');
        }

        _showForHref(href) {
            if (href.startsWith('#')) {
                const anchor = href.slice(1);
                this._renderAnchorPreview(anchor);
                return;
            }
            if (/^(https?:|mailto:)/i.test(href)) {
                this._renderExternalPreview(href);
                return;
            }
            const reqId = String(++this.pendingReqId);
            this._renderLoading(href);
            this.sendToNative('peekLocalMarkdown', {
                requestId: reqId,
                href,
                baseDir: this.getBaseDir() || ''
            });
        }

        receiveLocalPeek(payload) {
            if (!payload || String(payload.requestId) !== String(this.pendingReqId)) return;
            if (!this.activeHref || this.cardEl.classList.contains('hidden')) return;
            if (!payload.ok) {
                this.cardEl.innerHTML = '';
                this._appendHeader('本地文件', payload.title || this.activeHref);
                const msg = document.createElement('div');
                msg.className = 'lp-excerpt';
                msg.textContent = payload.message || '未找到目标 Markdown 文件或无权限读取';
                this.cardEl.appendChild(msg);
                this._position();
                return;
            }

            this.cardEl.innerHTML = '';
            this._appendHeader(payload.wordCount ? `${payload.wordCount} 词` : '本地文档', payload.title || 'Markdown');
            if (payload.excerpt) {
                const ex = document.createElement('div');
                ex.className = 'lp-excerpt';
                ex.textContent = payload.excerpt;
                this.cardEl.appendChild(ex);
            }
            if (Array.isArray(payload.headings) && payload.headings.length) {
                const list = document.createElement('div');
                list.className = 'lp-headings';
                payload.headings.slice(0, 4).forEach(h => {
                    const row = document.createElement('div');
                    row.className = 'lp-heading-row';
                    row.textContent = h;
                    list.appendChild(row);
                });
                this.cardEl.appendChild(list);
            }
            const foot = document.createElement('div');
            foot.className = 'lp-footer';
            const openBtn = document.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'lp-btn';
            openBtn.textContent = '打开文档';
            openBtn.addEventListener('click', () => {
                const h = this.activeHref;
                this.hide();
                this.onOpenLink(h);
            });
            foot.appendChild(openBtn);
            if (this.onOpenSplit && payload.path) {
                const splitBtn = document.createElement('button');
                splitBtn.type = 'button';
                splitBtn.className = 'lp-btn';
                splitBtn.textContent = '右侧分屏';
                splitBtn.addEventListener('click', () => {
                    this.hide();
                    this.onOpenSplit(payload.path);
                });
                foot.appendChild(splitBtn);
            }
            this.cardEl.appendChild(foot);
            this._position();
        }

        _renderAnchorPreview(anchor) {
            const writeEl = this.getWriteEl();
            let targetId = anchor || '';
            try { targetId = decodeURIComponent(anchor || ''); } catch {}
            let headingEl = null;
            if (writeEl && !writeEl.closest('.hidden')) {
                try {
                    const esc = (global.CSS && typeof global.CSS.escape === 'function') ? global.CSS.escape(targetId) : targetId;
                    headingEl = writeEl.querySelector(`[id="${esc}"]`)
                        || Array.from(writeEl.querySelectorAll('h1,h2,h3,h4,h5,h6')).find(h => h.textContent.trim().toLowerCase() === targetId.toLowerCase());
                } catch {}
            }
            const outline = this.getOutline() || [];
            const outlineHit = !headingEl
                ? outline.find(h => (h.id && h.id === targetId) || (h.text && h.text.trim().toLowerCase() === targetId.toLowerCase()))
                : null;
            this.cardEl.innerHTML = '';
            this._appendHeader('页内锚点', headingEl ? headingEl.textContent.trim() : (outlineHit ? outlineHit.text : `#${targetId}`));
            if (headingEl) {
                const excerptParts = [];
                let cur = headingEl.closest('.md-block') ? headingEl.closest('.md-block').nextElementSibling : headingEl.nextElementSibling;
                let guard = 0;
                while (cur && guard < 3) {
                    const txt = (cur.textContent || '').trim();
                    if (txt) excerptParts.push(txt.slice(0, 140));
                    cur = cur.nextElementSibling;
                    guard++;
                }
                const ex = document.createElement('div');
                ex.className = 'lp-excerpt';
                ex.textContent = excerptParts.join(' ') || '点击跳转至该标题位置';
                this.cardEl.appendChild(ex);
            } else if (outlineHit) {
                const ex = document.createElement('div');
                ex.className = 'lp-excerpt';
                ex.textContent = `H${outlineHit.level || 1} 标题 · 点击直接定位至此节`;
                this.cardEl.appendChild(ex);
            } else {
                const ex = document.createElement('div');
                ex.className = 'lp-excerpt';
                ex.textContent = '点击尝试跳转至该锚点位置';
                this.cardEl.appendChild(ex);
            }
            const foot = document.createElement('div');
            foot.className = 'lp-footer';
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'lp-btn';
            btn.textContent = '跳转至此节';
            btn.addEventListener('click', () => {
                this.hide();
                this.onScrollAnchor(targetId);
            });
            foot.appendChild(btn);
            this.cardEl.appendChild(foot);
            this._position();
        }

        _renderExternalPreview(href) {
            this.cardEl.innerHTML = '';
            let host = href;
            let badge = '外部链接';
            try {
                if (/^mailto:/i.test(href)) {
                    badge = '邮件链接';
                    host = href.replace(/^mailto:/i, '');
                } else {
                    const u = new URL(href);
                    host = u.hostname;
                    badge = u.protocol === 'https:' ? 'HTTPS 安全链接' : 'HTTP 链接';
                }
            } catch {}
            this._appendHeader(badge, host);
            const urlEl = document.createElement('div');
            urlEl.className = 'lp-url';
            urlEl.textContent = href;
            this.cardEl.appendChild(urlEl);

            const foot = document.createElement('div');
            foot.className = 'lp-footer';
            const hint = document.createElement('span');
            hint.className = 'lp-hint';
            hint.textContent = '不主动发起网络请求（保护隐私）';
            foot.appendChild(hint);
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'lp-btn';
            btn.textContent = '浏览器打开';
            btn.addEventListener('click', () => {
                const h = this.activeHref;
                this.hide();
                this.onOpenLink(h);
            });
            foot.appendChild(btn);
            this.cardEl.appendChild(foot);
            this._position();
        }

        _renderLoading(href) {
            this.cardEl.innerHTML = '';
            this._appendHeader('读取本地文档…', href);
            this._position();
        }

        _appendHeader(badgeText, titleText) {
            const head = document.createElement('div');
            head.className = 'lp-header';
            const title = document.createElement('div');
            title.className = 'lp-title';
            title.textContent = titleText;
            const badge = document.createElement('span');
            badge.className = 'lp-badge';
            badge.textContent = badgeText;
            head.appendChild(title);
            head.appendChild(badge);
            this.cardEl.appendChild(head);
        }

        _position() {
            if (!this.cardEl) return;
            this.cardEl.classList.remove('hidden');
            const r = this.activeAnchorRect;
            const w = 320;
            const h = this.cardEl.offsetHeight || 120;
            let left = 24;
            let top = 80;
            if (r) {
                left = Math.max(12, Math.min(window.innerWidth - w - 12, r.left));
                top = (r.bottom + 8 + h < window.innerHeight - 20) ? (r.bottom + 8) : Math.max(56, r.top - h - 8);
            }
            this.cardEl.style.left = left + 'px';
            this.cardEl.style.top = top + 'px';
        }
    }

    global.LinkPreviewManager = LinkPreviewManager;
})(typeof window !== 'undefined' ? window : globalThis);
