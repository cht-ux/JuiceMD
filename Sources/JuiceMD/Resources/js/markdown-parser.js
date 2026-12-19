// JuiceMD Full GFM + Typora Extensions Markdown Parser & Renderer
(function (global) {
    'use strict';

    function escapeHtml(s) {
        return String(s || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function slugify(text) {
        return String(text || '')
            .toLowerCase()
            .replace(/<[^>]+>/g, '')
            .replace(/[^\w\u4e00-\u9fff\s-]/g, '')
            .trim()
            .replace(/\s+/g, '-') || 'section';
    }

    function decodeHtmlEntitiesForUrlCheck(str) {
        return String(str || '')
            .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
                const cp = parseInt(hex, 16);
                return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
            })
            .replace(/&#(\d+);?/g, (_, dec) => {
                const cp = parseInt(dec, 10);
                return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
            })
            .replace(/&colon;/gi, ':')
            .replace(/&tab;/gi, '\t')
            .replace(/&newline;/gi, '\n')
            .replace(/&amp;/gi, '&');
    }

    function isSafeUrl(url) {
        const trimmed = String(url || '').trim();
        if (!trimmed) return false;
        const decoded = decodeHtmlEntitiesForUrlCheck(trimmed).replace(/[\u0000-\u0020]+/g, '');
        if (!decoded) return false;
        const schemeMatch = decoded.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
        if (schemeMatch) {
            const scheme = schemeMatch[1].toLowerCase();
            if (scheme === 'http' || scheme === 'https' || scheme === 'mailto' || scheme === 'juicemd-local') {
                return true;
            }
            if (scheme === 'data') {
                return /^data:image\/(?:png|jpe?g|gif|webp|bmp|ico|avif);base64,[a-z0-9+/=]+$/i.test(decoded);
            }
            return false;
        }
        return true;
    }

    const EMOJI_MAP = {
        smile: '😄', grin: '😁', joy: '😂', wink: '😉', blush: '😊',
        thinking: '🤔', sunglasses: '😎', heart_eyes: '😍', sob: '😭', scream: '😱',
        thumbsup: '👍', '+1': '👍', thumbsdown: '👎', '-1': '👎', ok_hand: '👌',
        clap: '👏', pray: '🙏', wave: '👋', eyes: '👀', point_right: '👉',
        arrow_right: '➡️', heart: '❤️', star: '⭐', sparkles: '✨', fire: '🔥',
        zap: '⚡', rocket: '🚀', tada: '🎉', party_popper: '🎉', bulb: '💡',
        memo: '📝', pencil: '✏️', books: '📚', bookmark: '🔖', folder: '📁',
        page_facing_up: '📄', link: '🔗', mag: '🔍', lock: '🔒', key: '🔑',
        gear: '⚙️', wrench: '🔧', package: '📦', bug: '🐛', shield: '🛡️',
        bell: '🔔', loudspeaker: '📢', speech_balloon: '💬', thought_balloon: '💭',
        calendar: '📅', clock1: '🕐', hourglass: '⏳', chart_with_upwards_trend: '📈',
        white_check_mark: '✅', check: '✔️', x: '❌', warning: '⚠️', info: 'ℹ️',
        question: '❓', exclamation: '❗', '100': '💯', trophy: '🏆', medal: '🏅',
        crown: '👑', gem: '💎', rainbow: '🌈', sun: '☀️', moon: '🌙',
        cloud: '☁️', umbrella: '☂️', snowflake: '❄️', leaf: '🍃', seedling: '🌱',
        herb: '🌿', orange: '🍊', tangerine: '🍊', apple: '🍎', lemon: '🍋',
        strawberry: '🍓', peach: '🍑', grapes: '🍇', watermelon: '🍉', coffee: '☕',
        computer: '💻', keyboard: '⌨️', desktop_computer: '🖥️', iphone: '📱',
        globe_with_meridians: '🌐', earth_asia: '🌏'
    };

    // Parse a Markdown document into lossless structured blocks
    function parseBlocks(markdown) {
        const normalized = String(markdown || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        const lines = normalized.split('\n');
        const blocks = [];
        let i = 0;
        const n = lines.length;
        const slugCounts = {};

        function nextSlug(text) {
            const base = slugify(text);
            const count = slugCounts[base] || 0;
            slugCounts[base] = count + 1;
            return count === 0 ? base : `${base}-${count}`;
        }

        function pushBlock(blk, startIdx, endIdxExclusive) {
            blk.startLine = startIdx + 1;
            blk.endLine = Math.max(startIdx + 1, endIdxExclusive);
            blocks.push(blk);
        }

        // 1. YAML Front Matter (only at very start)
        if (n >= 3 && lines[0].trim() === '---') {
            let endIdx = -1;
            for (let j = 1; j < n; j++) {
                if (lines[j].trim() === '---' || lines[j].trim() === '...') {
                    endIdx = j;
                    break;
                }
            }
            if (endIdx !== -1) {
                const content = lines.slice(1, endIdx).join('\n');
                const raw = lines.slice(0, endIdx + 1).join('\n');
                pushBlock({ type: 'yaml', content, raw }, 0, endIdx + 1);
                i = endIdx + 1;
            }
        }

        function isTableDivider(line) {
            if (!line || !line.includes('|')) return false;
            const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
            const cells = trimmed.split('|');
            return cells.length >= 1 && cells.every(c => /^\s*:?-{2,}:?\s*$/.test(c));
        }

        function splitTableRow(line) {
            let s = line.trim();
            if (s.startsWith('|')) s = s.slice(1);
            if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
            const cells = [];
            let cur = '';
            for (let k = 0; k < s.length; k++) {
                if (s[k] === '\\' && s[k + 1] === '|') {
                    cur += '|';
                    k++;
                } else if (s[k] === '|') {
                    cells.push(cur.trim());
                    cur = '';
                } else {
                    cur += s[k];
                }
            }
            cells.push(cur.trim());
            return cells;
        }

        function isBlockStart(idx) {
            if (idx >= n) return true;
            const l = lines[idx];
            if (l.trim() === '') return true;
            if (/^#{1,6}(\s|$)/.test(l)) return true;
            if (/^(\s*)(```|~~~)/.test(l)) return true;
            if (/^\$\$/.test(l.trim())) return true;
            if (/^(\s*)([-*_])(\s*\2){2,}\s*$/.test(l)) return true;
            if (/^\s*>\s?/.test(l)) return true;
            if (/^\s*(?:[-+*]|\d+[.)])\s+/.test(l)) return true;
            if (/^\[TOC\]$/i.test(l.trim())) return true;
            if (/^\[\^[^\]]+\]:/.test(l)) return true;
            if (idx + 1 < n && l.includes('|') && isTableDivider(lines[idx + 1])) return true;
            return false;
        }

        while (i < n) {
            const line = lines[i];

            // Skip blank lines
            if (line.trim() === '') {
                i++;
                continue;
            }

            // [TOC]
            if (/^\[TOC\]$/i.test(line.trim())) {
                pushBlock({ type: 'toc', raw: line.trim() }, i, i + 1);
                i++;
                continue;
            }

            // Fenced code block (``` or ~~~)
            const fenceMatch = line.match(/^(\s*)(`{3,}|~{3,})(.*)$/);
            if (fenceMatch) {
                const fenceChar = fenceMatch[2][0];
                const fenceLen = fenceMatch[2].length;
                const lang = fenceMatch[3].trim().split(/\s+/)[0] || '';
                const start = i;
                i++;
                const codeLines = [];
                while (i < n) {
                    const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
                    if (closeRe.test(lines[i])) {
                        i++;
                        break;
                    }
                    codeLines.push(lines[i]);
                    i++;
                }
                pushBlock({
                    type: 'code',
                    lang,
                    code: codeLines.join('\n'),
                    fence: fenceMatch[2],
                    raw: lines.slice(start, i).join('\n')
                }, start, i);
                continue;
            }

            // Display Math Block ($$ ... $$)
            if (line.trim().startsWith('$$')) {
                const start = i;
                const trimmed = line.trim();
                if (trimmed.length > 4 && trimmed.endsWith('$$')) {
                    const tex = trimmed.slice(2, -2).trim();
                    pushBlock({ type: 'math', tex, raw: line }, start, i + 1);
                    i++;
                    continue;
                }
                const mathLines = [];
                const rest = trimmed.slice(2).trim();
                if (rest) mathLines.push(rest);
                i++;
                while (i < n) {
                    if (lines[i].trim().endsWith('$$')) {
                        const before = lines[i].trim().slice(0, -2).trim();
                        if (before) mathLines.push(before);
                        i++;
                        break;
                    }
                    mathLines.push(lines[i]);
                    i++;
                }
                pushBlock({
                    type: 'math',
                    tex: mathLines.join('\n'),
                    raw: lines.slice(start, i).join('\n')
                }, start, i);
                continue;
            }

            // ATX Heading (# to ######)
            const hMatch = line.match(/^(#{1,6})(?:\s+(.*?))?\s*#*$/);
            if (hMatch) {
                const level = hMatch[1].length;
                const text = (hMatch[2] || '').trim();
                pushBlock({
                    type: 'heading',
                    level,
                    text,
                    id: nextSlug(text),
                    raw: line
                }, i, i + 1);
                i++;
                continue;
            }

            // Horizontal Rule
            if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
                pushBlock({ type: 'hr', raw: line.trim() }, i, i + 1);
                i++;
                continue;
            }

            // GFM Table
            if (i + 1 < n && line.includes('|') && isTableDivider(lines[i + 1])) {
                const start = i;
                const headers = splitTableRow(line);
                const dividerCells = splitTableRow(lines[i + 1]);
                const alignments = dividerCells.map(c => {
                    const t = c.trim();
                    if (t.startsWith(':') && t.endsWith(':')) return 'center';
                    if (t.endsWith(':')) return 'right';
                    return 'left';
                });
                i += 2;
                const rows = [];
                while (i < n && lines[i].trim() !== '' && lines[i].includes('|')) {
                    const row = splitTableRow(lines[i]);
                    while (row.length < headers.length) row.push('');
                    rows.push(row.slice(0, headers.length));
                    i++;
                }
                pushBlock({
                    type: 'table',
                    headers,
                    alignments,
                    rows,
                    raw: lines.slice(start, i).join('\n')
                }, start, i);
                continue;
            }

            // Blockquote & GitHub Callout Alerts
            if (/^\s*>\s?/.test(line)) {
                const start = i;
                const quoteLines = [];
                while (i < n && /^\s*>\s?/.test(lines[i])) {
                    quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
                    i++;
                }
                let calloutType = null;
                let contentLines = quoteLines;
                const firstLine = (quoteLines[0] || '').trim();
                const alertMatch = firstLine.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/i);
                if (alertMatch) {
                    calloutType = alertMatch[1].toLowerCase();
                    contentLines = quoteLines.slice(1);
                }
                pushBlock({
                    type: 'blockquote',
                    calloutType,
                    content: contentLines.join('\n'),
                    raw: lines.slice(start, i).join('\n')
                }, start, i);
                continue;
            }

            // Lists (unordered, ordered, GFM task lists)
            if (/^\s*(?:[-+*]|\d+[.)])\s+/.test(line)) {
                const start = i;
                const listLines = [];
                while (i < n) {
                    if (lines[i].trim() === '') {
                        if (i + 1 < n && /^\s*(?:[-+*]|\d+[.)])\s+/.test(lines[i + 1])) {
                            listLines.push(lines[i]);
                            i++;
                            continue;
                        }
                        break;
                    }
                    if (/^\s*(?:[-+*]|\d+[.)])\s+/.test(lines[i]) || /^\s{2,}/.test(lines[i])) {
                        listLines.push(lines[i]);
                        i++;
                    } else {
                        break;
                    }
                }
                pushBlock({
                    type: 'list',
                    lines: listLines,
                    raw: lines.slice(start, i).join('\n')
                }, start, i);
                continue;
            }

            // Footnote definition
            const fnMatch = line.match(/^\[\^([^\]]+)\]:\s*(.*)$/);
            if (fnMatch) {
                const start = i;
                const content = [fnMatch[2]];
                i++;
                while (i < n && /^\s{2,}/.test(lines[i])) {
                    content.push(lines[i].trim());
                    i++;
                }
                pushBlock({
                    type: 'footnote',
                    id: fnMatch[1],
                    content: content.join(' '),
                    raw: lines.slice(start, i).join('\n')
                }, start, i);
                continue;
            }

            // Link reference definition: [id]: url "optional title"
            const refDefMatch = line.match(/^\s*\[([^\]]+)\]:\s*<?([^\s>]+)>?(?:\s+["'(]([^"')]+)["')])?\s*$/);
            if (refDefMatch && !refDefMatch[1].startsWith('^')) {
                pushBlock({
                    type: 'linkref',
                    id: refDefMatch[1].trim().toLowerCase(),
                    url: refDefMatch[2].trim(),
                    title: refDefMatch[3] || '',
                    raw: line
                }, i, i + 1);
                i++;
                continue;
            }

            // HTML block (e.g. <details>, <div align="center">, <p align="center">)
            if (/^\s*<(?:details|summary|div|p|table|figure|hr|br|img|center|blockquote)\b/i.test(line)) {
                const start = i;
                const htmlLines = [line];
                i++;
                while (i < n && lines[i].trim() !== '') {
                    htmlLines.push(lines[i]);
                    i++;
                }
                pushBlock({
                    type: 'html',
                    html: htmlLines.join('\n'),
                    raw: lines.slice(start, i).join('\n')
                }, start, i);
                continue;
            }

            // Paragraph (and Setext heading check)
            const start = i;
            const paraLines = [line];
            i++;
            if (i < n && /^={2,}\s*$/.test(lines[i])) {
                const text = line.trim();
                pushBlock({
                    type: 'heading',
                    level: 1,
                    text,
                    id: nextSlug(text),
                    raw: lines[start] + '\n' + lines[i]
                }, start, i + 1);
                i++;
                continue;
            }
            if (i < n && /^-{2,}\s*$/.test(lines[i]) && !line.includes('|')) {
                const text = line.trim();
                pushBlock({
                    type: 'heading',
                    level: 2,
                    text,
                    id: nextSlug(text),
                    raw: lines[start] + '\n' + lines[i]
                }, start, i + 1);
                i++;
                continue;
            }
            while (i < n && !isBlockStart(i)) {
                paraLines.push(lines[i]);
                i++;
            }
            pushBlock({
                type: 'paragraph',
                text: paraLines.join('\n'),
                raw: lines.slice(start, i).join('\n')
            }, start, i);
        }

        return blocks;
    }

    const ALLOWED_CSS_PROPS = new Set([
        'color', 'background', 'background-color', 'font-size', 'font-family',
        'font-weight', 'font-style', 'text-decoration', 'padding', 'border-radius'
    ]);

    function sanitizeStyleValue(styleText) {
        if (!styleText) return '';
        const safeParts = [];
        for (const decl of styleText.split(';')) {
            const colon = decl.indexOf(':');
            if (colon === -1) continue;
            const prop = decl.slice(0, colon).trim().toLowerCase();
            const val = decl.slice(colon + 1).trim();
            if (!ALLOWED_CSS_PROPS.has(prop)) continue;
            if (!val || /url\s*\(|expression\s*\(|javascript:|import/i.test(val)) continue;
            safeParts.push(`${prop}:${val}`);
        }
        return safeParts.join(';');
    }

    const ALLOWED_HTML_TAGS = new Set([
        'div', 'p', 'span', 'br', 'hr', 'details', 'summary', 'blockquote', 'center',
        'figure', 'figcaption', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
        'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'b', 'strong', 'i', 'em', 'u', 's', 'del',
        'ins', 'mark', 'kbd', 'sup', 'sub', 'small', 'abbr', 'code', 'pre', 'font',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'img'
    ]);
    const VOID_HTML_TAGS = new Set(['br', 'hr', 'img']);
    const GLOBAL_HTML_ATTRS = new Set(['id', 'title', 'align', 'dir', 'lang', 'style']);
    const TAG_HTML_ATTRS = {
        a: new Set(['href', 'name']),
        img: new Set(['src', 'alt', 'width', 'height', 'loading']),
        font: new Set(['color', 'size', 'face']),
        td: new Set(['colspan', 'rowspan', 'valign', 'width']),
        th: new Set(['colspan', 'rowspan', 'valign', 'width']),
        ol: new Set(['start', 'type']),
        details: new Set(['open'])
    };

    function sanitizeInlineHtml(html, ctx) {
        if (!html) return '';
        let cleaned = String(html)
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(/<(script|style|iframe|object|embed|applet|svg|math|form|base|meta|link|template)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
            .replace(/<(embed|base|meta|link|input|button|textarea|select)\b[^>]*\/?>/gi, '');

        return cleaned.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)([\s\S]*?)>/g, (full, slash, rawTag, attrText) => {
            const tag = rawTag.toLowerCase();
            if (!ALLOWED_HTML_TAGS.has(tag)) {
                return escapeHtml(full);
            }
            if (slash) {
                return VOID_HTML_TAGS.has(tag) ? '' : `</${tag}>`;
            }

            const allowedForTag = TAG_HTML_ATTRS[tag];
            const outAttrs = [];
            const attrRe = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
            let m;
            let hasHref = false;
            while ((m = attrRe.exec(attrText)) !== null) {
                const name = m[1].toLowerCase();
                if (name.startsWith('on')) continue;
                const rawVal = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
                const isAllowed = GLOBAL_HTML_ATTRS.has(name) || (allowedForTag && allowedForTag.has(name));
                if (!isAllowed) continue;

                if (name === 'style') {
                    const safeStyle = sanitizeStyleValue(rawVal);
                    if (safeStyle) outAttrs.push(`style="${escapeHtml(safeStyle)}"`);
                } else if (tag === 'a' && name === 'href') {
                    if (isSafeUrl(rawVal)) {
                        hasHref = true;
                        outAttrs.push(`class="md-link" data-href="${escapeHtml(rawVal)}" href="${escapeHtml(rawVal)}"`);
                    }
                } else if (tag === 'img' && name === 'src') {
                    if (isSafeUrl(rawVal)) {
                        const resolved = ctx && ctx.resolveAssetUrl ? ctx.resolveAssetUrl(rawVal) : rawVal;
                        outAttrs.push(`src="${escapeHtml(resolved)}"`);
                    }
                } else if (tag === 'font') {
                    if (/^[#a-zA-Z0-9\u4e00-\u9fff\s,._+-]+$/.test(rawVal)) {
                        outAttrs.push(`${name}="${escapeHtml(rawVal)}"`);
                    }
                } else if (name === 'open' && tag === 'details') {
                    outAttrs.push('open');
                } else if (name === 'colspan' || name === 'rowspan' || name === 'start') {
                    if (/^-?\d+$/.test(rawVal)) outAttrs.push(`${name}="${escapeHtml(rawVal)}"`);
                } else if (name === 'width' || name === 'height') {
                    if (/^\d+(?:%|px)?$/i.test(rawVal)) outAttrs.push(`${name}="${escapeHtml(rawVal)}"`);
                } else {
                    outAttrs.push(`${name}="${escapeHtml(rawVal)}"`);
                }
            }

            if (tag === 'a' && !hasHref) {
                return outAttrs.length ? `<a ${outAttrs.join(' ')}>` : '<a>';
            }
            return outAttrs.length ? `<${tag} ${outAttrs.join(' ')}>` : `<${tag}>`;
        });
    }

    function renderInline(text, ctx) {
        if (!text) return '';
        const placeholders = [];
        function hold(html) {
            const idx = placeholders.length;
            placeholders.push(html);
            return `\u0000PH${idx}\u0000`;
        }

        let s = String(text);

        // 1. Protect escaped characters
        s = s.replace(/\\([\\`*_{}[\]()#+\-.!~^=|])/g, (_, ch) => hold(escapeHtml(ch)));

        // 2. Inline code spans (``code`` or `code`)
        s = s.replace(/(`+)([\s\S]*?)\1/g, (_, ticks, inner) => {
            return hold('<code>' + escapeHtml(inner.trim()) + '</code>');
        });

        // 3. Inline Math ($...$)
        s = s.replace(/(?<!\$)\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\$)/g, (_, tex) => {
            const rendered = global.CarbonMath ? global.CarbonMath.render(tex, false) : ('<code>' + escapeHtml(tex) + '</code>');
            return hold(rendered);
        });

        // 4. Safe inline HTML tags (<kbd>, <br>, <u>, <mark>, <sup>, <sub>, <span ...>, <font ...>, <img ...>, <a ...>)
        s = s.replace(/<(?:br\s*\/?|\/?(?:kbd|u|mark|sup|sub|del|ins|small|abbr|a(?:\s+[^>]+)?|span(?:\s+[^>]+)?|font(?:\s+[^>]+)?)|img\s+[^>]+)\s*>/gi, (tag) => {
            return hold(sanitizeInlineHtml(tag, ctx));
        });

        // 5. Images ![alt](url "title") — supports spaces inside <...> or balanced parens
        s = s.replace(/!\[([^\]]*)\]\((<[^>]+>|(?:[^()\n]|\([^()\n]*\))+?)(?:\s+"([^"]*)")?\)/g, (_, alt, rawUrl, title) => {
            const url = rawUrl.startsWith('<') && rawUrl.endsWith('>') ? rawUrl.slice(1, -1).trim() : rawUrl.trim();
            if (!isSafeUrl(url)) return escapeHtml(alt);
            const resolved = ctx && ctx.resolveAssetUrl ? ctx.resolveAssetUrl(url) : url;
            const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
            return hold(`<img src="${escapeHtml(resolved)}" alt="${escapeHtml(alt)}"${titleAttr} loading="lazy" class="md-image">`);
        });

        // 6. Links [text](url "title") — supports anchor spaces (#1. title), <url>, and balanced parens
        s = s.replace(/\[([^\]]+)\]\((<[^>]+>|(?:[^()\n]|\([^()\n]*\))+?)(?:\s+"([^"]*)")?\)/g, (_, label, rawUrl, title) => {
            const url = rawUrl.startsWith('<') && rawUrl.endsWith('>') ? rawUrl.slice(1, -1).trim() : rawUrl.trim();
            if (!isSafeUrl(url)) return escapeHtml(label);
            const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
            const inner = renderInline(label, ctx);
            return hold(`<a href="${escapeHtml(url)}" data-href="${escapeHtml(url)}"${titleAttr} class="md-link">${inner}</a>`);
        });

        // 6b. Reference links [text][ref] or [ref][]
        if (ctx && ctx.linkRefs) {
            s = s.replace(/\[([^\]]+)\]\[([^\]]*)\]/g, (full, label, refId) => {
                const key = (refId || label).trim().toLowerCase();
                const def = ctx.linkRefs[key];
                if (!def || !isSafeUrl(def.url)) return full;
                const titleAttr = def.title ? ` title="${escapeHtml(def.title)}"` : '';
                const inner = renderInline(label, ctx);
                return hold(`<a href="${escapeHtml(def.url)}" data-href="${escapeHtml(def.url)}"${titleAttr} class="md-link">${inner}</a>`);
            });
        }

        // 7. Footnote references [^id]
        s = s.replace(/\[\^([^\]]+)\]/g, (_, id) => {
            return hold(`<sup class="md-fn-ref"><a href="#fn-${escapeHtml(id)}" data-fn="${escapeHtml(id)}">[${escapeHtml(id)}]</a></sup>`);
        });

        // 8. Autolinks <https://...>
        s = s.replace(/<(https?:\/\/[^\s<>]+)>/g, (_, url) => {
            return hold(`<a href="${escapeHtml(url)}" data-href="${escapeHtml(url)}" class="md-link">${escapeHtml(url)}</a>`);
        });

        // 8b. Bare GFM URLs (https://... or http://...), supporting balanced parens & CJK punctuation
        s = s.replace(/(^|[\s(（【：:，,。；;、])((?:https?:\/\/)[^\s<>\u0000\]}）】]+)/g, (_, lead, rawUrl) => {
            let url = rawUrl.replace(/[.,;:!?。，；：！？]+$/, '');
            // Trim unbalanced trailing ')' (e.g. "(see https://a.com)") while preserving balanced parens (e.g. "docs_(v2)")
            while (url.endsWith(')')) {
                const opens = (url.match(/\(/g) || []).length;
                const closes = (url.match(/\)/g) || []).length;
                if (closes > opens) url = url.slice(0, -1);
                else break;
            }
            const trail = rawUrl.slice(url.length);
            return lead + hold(`<a href="${escapeHtml(url)}" data-href="${escapeHtml(url)}" class="md-link">${escapeHtml(url)}</a>`) + trail;
        });

        // Escape remaining HTML
        s = escapeHtml(s);

        // 9. Bold + Italic, Bold, Italic, Strikethrough, Highlight, Superscript, Subscript
        s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
        s = s.replace(/___([^_]+)___/g, '<strong><em>$1</em></strong>');
        s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
        s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
        s = s.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
        s = s.replace(/(?<![\w])_([^_\n]+)_(?![\w])/g, '<em>$1</em>');
        s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
        s = s.replace(/==([^=\n]+)==/g, '<mark>$1</mark>');
        s = s.replace(/\^([^\s^\n]+)\^/g, '<sup>$1</sup>');
        s = s.replace(/(?<!~)~([^\s~\n]+)~(?!~)/g, '<sub>$1</sub>');

        // Emoji shortcodes (:rocket:, :orange:, etc.) when enabled
        if (!ctx || ctx.enableEmoji !== false) {
            s = s.replace(/:([a-z0-9_+-]+):/gi, (full, code) => {
                const em = EMOJI_MAP[code.toLowerCase()];
                return em ? em : full;
            });
        }

        // Line breaks (GFM soft break vs strict CommonMark)
        if (ctx && ctx.softBreakAsBr === false) {
            s = s.replace(/(?:  |\\)\n/g, '<br>').replace(/\n/g, ' ');
        } else {
            s = s.replace(/  \n/g, '<br>').replace(/\n/g, '<br>');
        }

        // Restore placeholders
        s = s.replace(/\u0000PH(\d+)\u0000/g, (_, idx) => placeholders[Number(idx)] || '');
        return s;
    }

    function renderListLines(lines, ctx, blockIndex) {
        // Build nested list HTML with interactive task list checkboxes
        let html = '';
        const stack = []; // [{ indent, tag }]
        let taskCounter = 0;

        for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
            const rawLine = lines[lineIdx];
            if (rawLine.trim() === '') continue;
            const m = rawLine.match(/^(\s*)([-+*]|\d+[.)])\s+(.*)$/);
            if (!m) {
                // Continuation line
                if (html.endsWith('</li>')) {
                    html = html.slice(0, -5) + '<br>' + renderInline(rawLine.trim(), ctx) + '</li>';
                }
                continue;
            }
            const indent = m[1].replace(/\t/g, '    ').length;
            const isOrdered = /^\d/.test(m[2]);
            const tag = isOrdered ? 'ol' : 'ul';
            let itemText = m[3];

            while (stack.length > 0 && indent < stack[stack.length - 1].indent) {
                html += '</' + stack.pop().tag + '>';
            }
            if (stack.length === 0 || indent > stack[stack.length - 1].indent) {
                const startAttr = isOrdered ? (() => {
                    const num = parseInt(m[2], 10);
                    return num !== 1 ? ` start="${num}"` : '';
                })() : '';
                html += `<${tag}${startAttr}>`;
                stack.push({ indent, tag });
            } else if (stack[stack.length - 1].tag !== tag) {
                html += '</' + stack.pop().tag + '>';
                html += `<${tag}>`;
                stack.push({ indent, tag });
            }

            const taskMatch = itemText.match(/^\[([ xX])\]\s+(.*)$/);
            if (taskMatch) {
                const checked = taskMatch[1].toLowerCase() === 'x';
                const thisLineIdx = lineIdx;
                const tid = taskCounter++;
                html += `<li class="task-list-item${checked ? ' is-checked' : ''}"><input type="checkbox" class="md-task-checkbox" data-block="${blockIndex}" data-line="${thisLineIdx}" data-task="${tid}"${checked ? ' checked' : ''}><span class="task-text">${renderInline(taskMatch[2], ctx)}</span></li>`;
            } else {
                html += `<li>${renderInline(itemText, ctx)}</li>`;
            }
        }

        while (stack.length > 0) {
            html += '</' + stack.pop().tag + '>';
        }
        return html;
    }

    const CALLOUT_META = {
        note: { label: 'Note', icon: 'ℹ' },
        tip: { label: 'Tip', icon: '✦' },
        important: { label: 'Important', icon: '★' },
        warning: { label: 'Warning', icon: '⚠' },
        caution: { label: 'Caution', icon: '⊘' }
    };

    function renderToc(outline) {
        if (!outline || outline.length === 0) {
            return '<div class="md-toc md-toc-empty"><div class="md-toc-title">目录</div><div class="md-toc-placeholder">当前文档暂无标题</div></div>';
        }
        const minLevel = Math.min(...outline.map(h => h.level));
        const items = outline.map(h => {
            const depth = Math.max(0, h.level - minLevel);
            return `<div class="md-toc-item" style="padding-left:${depth * 18}px"><a href="#${escapeHtml(h.id)}" data-toc-target="${escapeHtml(h.id)}" data-block-index="${h.blockIndex}">${escapeHtml(h.text)}</a></div>`;
        }).join('');
        return `<nav class="md-toc"><div class="md-toc-title">目录</div>${items}</nav>`;
    }

    function renderBlock(block, ctx, blockIndex) {
        switch (block.type) {
            case 'yaml':
                return `<pre class="md-meta-block"><code>${escapeHtml(block.content)}</code></pre>`;

            case 'heading': {
                const tag = 'h' + block.level;
                return `<${tag} id="${escapeHtml(block.id)}" data-heading-id="${escapeHtml(block.id)}" data-block-index="${blockIndex}">${renderInline(block.text, ctx)}</${tag}>`;
            }

            case 'paragraph':
                return `<p>${renderInline(block.text, ctx)}</p>`;

            case 'hr':
                return '<hr>';

            case 'toc':
                return renderToc(ctx && ctx.outline ? ctx.outline : []);

            case 'blockquote': {
                const innerBlocks = parseBlocks(block.content);
                const innerHtml = innerBlocks.map((b, idx) => renderBlock(b, ctx, idx)).join('');
                if (block.calloutType && CALLOUT_META[block.calloutType]) {
                    const meta = CALLOUT_META[block.calloutType];
                    return `<blockquote class="md-callout md-callout-${block.calloutType}"><div class="md-callout-title"><span class="md-callout-icon">${meta.icon}</span>${meta.label}</div><div class="md-callout-body">${innerHtml}</div></blockquote>`;
                }
                return `<blockquote>${innerHtml}</blockquote>`;
            }

            case 'list':
                return renderListLines(block.lines, ctx, blockIndex);

            case 'code': {
                const lang = (block.lang || '').toLowerCase();
                if (lang === 'mermaid' && global.CarbonMermaid) {
                    const svg = global.CarbonMermaid.render(block.code);
                    if (svg) {
                        return `<div class="md-diagram-block" data-diagram-index="${blockIndex}">` +
                            `<div class="md-diagram-header">` +
                            `<span class="md-diagram-badge">mermaid</span>` +
                            `<div class="md-diagram-actions">` +
                            `<button type="button" class="md-diagram-btn" data-diagram-act="zoom" data-diagram-block="${blockIndex}" title="放大查看图表">放大</button>` +
                            `<button type="button" class="md-diagram-btn" data-diagram-act="copy-svg" data-diagram-block="${blockIndex}" title="复制 SVG">复制 SVG</button>` +
                            `</div></div>` +
                            `<div class="md-diagram-canvas">${svg}</div>` +
                            `</div>`;
                    }
                }
                const highlighted = global.CarbonHighlight
                    ? global.CarbonHighlight.highlight(block.code, lang)
                    : escapeHtml(block.code);
                const linesCount = block.code.split('\n').length;
                const gutter = Array.from({ length: linesCount }, (_, idx) => `<span>${idx + 1}</span>`).join('');
                return `<div class="md-fences" data-lang="${escapeHtml(lang)}">` +
                    `<div class="md-fences-header">` +
                    `<span class="md-lang-badge">${escapeHtml(lang || 'plain')}</span>` +
                    `<button type="button" class="md-copy-btn" data-copy-code="${blockIndex}" title="复制代码">复制</button>` +
                    `</div>` +
                    `<div class="md-fences-body">` +
                    `<div class="md-code-gutter" aria-hidden="true">${gutter}</div>` +
                    `<pre><code class="lang-${escapeHtml(lang || 'plain')}">${highlighted}</code></pre>` +
                    `</div></div>`;
            }

            case 'math': {
                const rendered = global.CarbonMath
                    ? global.CarbonMath.render(block.tex, true)
                    : ('<code>' + escapeHtml(block.tex) + '</code>');
                return `<div class="md-math-block">${rendered}</div>`;
            }

            case 'table': {
                const thead = '<thead><tr>' + block.headers.map((h, ci) => {
                    const align = block.alignments[ci] || 'left';
                    return `<th style="text-align:${align}">${renderInline(h, ctx)}</th>`;
                }).join('') + '</tr></thead>';
                const tbody = '<tbody>' + block.rows.map(row =>
                    '<tr>' + row.map((cell, ci) => {
                        const align = block.alignments[ci] || 'left';
                        return `<td style="text-align:${align}">${renderInline(cell, ctx)}</td>`;
                    }).join('') + '</tr>'
                ).join('') + '</tbody>';
                return `<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`;
            }

            case 'footnote':
                return `<div class="md-footnote-def" id="fn-${escapeHtml(block.id)}"><span class="md-fn-label">[^${escapeHtml(block.id)}]</span> <span>${renderInline(block.content, ctx)}</span></div>`;

            case 'linkref':
                return '';

            case 'html':
                return `<div class="md-html-block">${sanitizeInlineHtml(block.html, ctx)}</div>`;

            default:
                return `<p>${escapeHtml(block.raw)}</p>`;
        }
    }

    function extractLinkRefs(blocks) {
        const refs = {};
        (blocks || []).forEach(b => {
            if (b.type === 'linkref') {
                refs[b.id] = { url: b.url, title: b.title };
            }
        });
        return refs;
    }

    function extractOutline(blocks) {
        const outline = [];
        blocks.forEach((b, idx) => {
            if (b.type === 'heading') {
                outline.push({
                    level: b.level,
                    text: b.text.replace(/[*_`~]/g, ''),
                    id: b.id,
                    blockIndex: idx
                });
            }
        });
        return outline;
    }

    function renderDocument(markdown, ctx) {
        const blocks = parseBlocks(markdown);
        const outline = extractOutline(blocks);
        const linkRefs = extractLinkRefs(blocks);
        const fullCtx = Object.assign({}, ctx || {}, { outline, linkRefs });
        const html = blocks.map((b, idx) => renderBlock(b, fullCtx, idx)).join('\n');
        return { html, blocks, outline };
    }

    function serializeTable(headers, alignments, rows) {
        const cleanCell = c => String(c || '').replace(/\|/g, '\\|').replace(/\n/g, ' ').trim();
        const hLine = '| ' + headers.map(cleanCell).join(' | ') + ' |';
        const aLine = '| ' + alignments.map(a => {
            if (a === 'center') return ':---:';
            if (a === 'right') return '---:';
            return '---';
        }).join(' | ') + ' |';
        const rLines = rows.map(r => '| ' + r.map(cleanCell).join(' | ') + ' |');
        return [hLine, aLine, ...rLines].join('\n');
    }

    function computeStats(markdown) {
        const text = String(markdown || '');
        const lines = text.length === 0 ? 0 : text.split(/\r?\n/).length;
        const paragraphs = text.trim() ? text.trim().split(/\r?\n\s*\r?\n/).length : 0;
        const charsWithSpaces = text.length;
        const charsNoSpaces = text.replace(/\s/g, '').length;

        // Typora-style smart CJK + Latin word counter
        const stripped = text
            .replace(/```[\s\S]*?```/g, ' ')
            .replace(/`[^`]+`/g, ' ')
            .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
            .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
            .replace(/[#>*_~=-]/g, ' ');
        const cjkMatches = stripped.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || [];
        const nonCjk = stripped.replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, ' ');
        const latinWords = nonCjk.trim() ? nonCjk.trim().split(/\s+/).filter(w => /[A-Za-z0-9]/.test(w)) : [];
        const words = cjkMatches.length + latinWords.length;
        const readMinutes = Math.max(1, Math.ceil(words / 260));

        return { words, charsWithSpaces, charsNoSpaces, lines, paragraphs, readMinutes };
    }

    global.CarbonMarkdown = {
        parseBlocks,
        renderInline,
        renderBlock,
        renderDocument,
        extractOutline,
        extractLinkRefs,
        serializeTable,
        computeStats,
        slugify,
        escapeHtml
    };
})(window);
