import { EditorState, Compartment, RangeSetBuilder, StateField, StateEffect } from '@codemirror/state';
import {
    EditorView,
    Decoration,
    WidgetType,
    ViewPlugin,
    keymap,
    lineNumbers,
    highlightActiveLine,
    highlightActiveLineGutter,
    drawSelection
} from '@codemirror/view';
import {
    defaultKeymap,
    history,
    historyKeymap,
    indentWithTab,
    undo as cmUndo,
    redo as cmRedo
} from '@codemirror/commands';
import {
    HighlightStyle,
    syntaxHighlighting,
    syntaxTree,
    bracketMatching,
    indentUnit
} from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { GFM, Strikethrough, Table, TaskList, Autolink, Superscript, Subscript } from '@lezer/markdown';
import { tags as t } from '@lezer/highlight';
import {
    SearchQuery,
    setSearchQuery,
    search,
    findNext,
    findPrevious,
    replaceNext,
    replaceAll as cmReplaceAll
} from '@codemirror/search';

const mdExtensions = [GFM, Strikethrough, Table, TaskList, Autolink, Superscript, Subscript];

const toggleLiveModeEffect = StateEffect.define();

function selectionTouchesRange(state, from, to) {
    for (const r of state.selection.ranges) {
        if (r.from <= to && r.to >= from) return true;
    }
    return false;
}

function selectionTouchesLine(state, lineFrom, lineTo) {
    for (const r of state.selection.ranges) {
        if (r.from <= lineTo && r.to >= lineFrom) return true;
    }
    return false;
}

// JuiceMD CSS-variable HighlightStyle so all 6 themes + live settings preview stay synced automatically
const juiceHighlightStyle = HighlightStyle.define([
    { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword], color: 'var(--hl-kw)' },
    { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--hl-str)' },
    { tag: [t.number, t.integer, t.float, t.bool, t.atom], color: 'var(--hl-num)' },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--hl-com)', fontStyle: 'italic' },
    { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--hl-fn)' },
    { tag: [t.typeName, t.className, t.namespace], color: 'var(--hl-type)' },
    { tag: [t.attributeName, t.propertyName, t.variableName], color: 'var(--hl-attr)' },
    { tag: [t.tagName], color: 'var(--hl-tag)' },
    { tag: [t.meta, t.annotation, t.processingInstruction], color: 'var(--hl-meta)' },
    { tag: [t.inserted], color: 'var(--hl-add)' },
    { tag: [t.deleted], color: 'var(--hl-del)' },
    { tag: t.heading, color: 'var(--heading-color)', fontWeight: '600' },
    { tag: t.strong, fontWeight: '700' },
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.strikethrough, textDecoration: 'line-through' },
    { tag: t.link, color: 'var(--accent-color)', textDecoration: 'underline' },
    { tag: t.url, color: 'var(--muted-color)' },
    { tag: t.monospace, fontFamily: 'var(--font-mono)' },
    { tag: t.quote, color: 'var(--blockquote-text)' }
]);

// Base structural theme mapped strictly to JuiceMD CSS custom properties
const juiceBaseTheme = EditorView.theme({
    '&': {
        height: '100%',
        backgroundColor: 'var(--bg-color)',
        color: 'var(--text-color)',
        fontFamily: 'var(--font-body)'
    },
    '.cm-scroller': {
        overflow: 'auto',
        fontFamily: 'inherit',
        lineHeight: 'var(--line-height)'
    },
    '.cm-content': {
        caretColor: 'var(--accent-color)',
        padding: '0'
    },
    '.cm-focused': {
        outline: 'none'
    },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
        backgroundColor: 'var(--selection-bg) !important'
    },
    '.cm-cursor': {
        borderLeftColor: 'var(--accent-color)',
        borderLeftWidth: '1.8px'
    },
    '.cm-gutters': {
        backgroundColor: 'var(--sidebar-bg)',
        color: 'var(--muted-color)',
        borderRight: '1px solid var(--border-color)',
        fontFamily: 'var(--font-mono)',
        fontSize: 'calc(13px * var(--zoom-scale, 1))'
    },
    '.cm-activeLineGutter': {
        backgroundColor: 'var(--accent-soft)',
        color: 'var(--text-color)'
    },
    '.cm-activeLine': {
        backgroundColor: 'var(--active-block-bg)'
    },
    '.cm-searchMatch': {
        backgroundColor: 'rgba(255, 213, 79, 0.42)',
        borderRadius: '2px'
    },
    '.cm-searchMatch-selected': {
        backgroundColor: 'rgba(255, 145, 0, 0.68)',
        outline: '1px solid #ff9100',
        borderRadius: '2px'
    }
});

// ==================== Widgets ====================
class BulletWidget extends WidgetType {
    toDOM() {
        const span = document.createElement('span');
        span.className = 'cm-md-bullet';
        span.textContent = '•';
        return span;
    }
    ignoreEvent() { return true; }
}

class TaskCheckboxWidget extends WidgetType {
    constructor(checked, from, to) {
        super();
        this.checked = checked;
        this.from = from;
        this.to = to;
    }
    eq(other) {
        return other.checked === this.checked && other.from === this.from && other.to === this.to;
    }
    toDOM(view) {
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'cm-md-task-cb';
        cb.checked = this.checked;
        cb.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const next = this.checked ? '[ ]' : '[x]';
            view.dispatch({
                changes: { from: this.from, to: this.to, insert: next }
            });
        });
        return cb;
    }
    ignoreEvent() { return true; }
}

class HorizontalRuleWidget extends WidgetType {
    toDOM() {
        const hr = document.createElement('hr');
        hr.className = 'cm-md-hr';
        return hr;
    }
    ignoreEvent() { return false; }
}

class CodeLangBadgeWidget extends WidgetType {
    constructor(lang) {
        super();
        this.lang = lang || 'text';
    }
    eq(other) { return other.lang === this.lang; }
    toDOM() {
        const span = document.createElement('span');
        span.className = 'cm-md-code-lang';
        span.textContent = this.lang;
        return span;
    }
    ignoreEvent() { return true; }
}

class ImagePreviewWidget extends WidgetType {
    constructor(alt, src, resolvedSrc, lineFrom, onOpenLightbox) {
        super();
        this.alt = alt;
        this.src = src;
        this.resolvedSrc = resolvedSrc;
        this.lineFrom = lineFrom;
        this.onOpenLightbox = onOpenLightbox;
    }
    eq(other) {
        return other.alt === this.alt && other.src === this.src && other.resolvedSrc === this.resolvedSrc && other.lineFrom === this.lineFrom;
    }
    toDOM(view) {
        const wrap = document.createElement('div');
        wrap.className = 'cm-md-image-widget';
        const img = document.createElement('img');
        img.src = this.resolvedSrc;
        img.alt = this.alt || '';
        img.loading = 'lazy';
        img.addEventListener('error', () => {
            wrap.classList.add('is-broken');
            wrap.textContent = `![${this.alt || '图片'}](${this.src})`;
        });
        img.addEventListener('click', (e) => {
            if (e.metaKey || e.ctrlKey || e.detail === 2) {
                if (this.onOpenLightbox) {
                    this.onOpenLightbox({ type: 'image', src: this.resolvedSrc, caption: this.alt || this.src });
                    return;
                }
            }
            view.dispatch({ selection: { anchor: this.lineFrom }, scrollIntoView: true });
            view.focus();
        });
        wrap.appendChild(img);
        if (this.alt) {
            const cap = document.createElement('div');
            cap.className = 'cm-md-image-caption';
            cap.textContent = this.alt;
            wrap.appendChild(cap);
        }
        return wrap;
    }
    ignoreEvent(e) {
        return e.type === 'click';
    }
}

class MathBlockWidget extends WidgetType {
    constructor(tex, blockFrom) {
        super();
        this.tex = tex;
        this.blockFrom = blockFrom;
    }
    eq(other) { return other.tex === this.tex && other.blockFrom === this.blockFrom; }
    toDOM(view) {
        const wrap = document.createElement('div');
        wrap.className = 'cm-md-math-widget md-math-display';
        if (window.CarbonMath && typeof window.CarbonMath.render === 'function') {
            try {
                wrap.innerHTML = window.CarbonMath.render(this.tex, true);
            } catch {
                wrap.textContent = `$$\n${this.tex}\n$$`;
            }
        } else {
            wrap.textContent = `$$\n${this.tex}\n$$`;
        }
        wrap.title = '点击编辑公式源码';
        wrap.addEventListener('click', () => {
            view.dispatch({ selection: { anchor: this.blockFrom } });
            view.focus();
        });
        return wrap;
    }
    ignoreEvent(e) { return e.type === 'click'; }
}

class MermaidBlockWidget extends WidgetType {
    constructor(code, blockFrom, onOpenLightbox) {
        super();
        this.code = code;
        this.blockFrom = blockFrom;
        this.onOpenLightbox = onOpenLightbox;
    }
    eq(other) { return other.code === this.code && other.blockFrom === this.blockFrom; }
    toDOM(view) {
        const wrap = document.createElement('div');
        wrap.className = 'cm-md-mermaid-widget md-mermaid-block';
        let rendered = '';
        if (window.CarbonMermaid && typeof window.CarbonMermaid.render === 'function') {
            try {
                const out = window.CarbonMermaid.render(this.code);
                rendered = typeof out === 'string' ? out : (out && out.svg ? out.svg : '');
            } catch {
                rendered = '';
            }
        }
        if (rendered) {
            wrap.innerHTML = rendered;
        } else {
            const pre = document.createElement('pre');
            pre.textContent = this.code;
            wrap.appendChild(pre);
        }
        wrap.title = '点击编辑 Mermaid 源码（双击放大预览）';
        wrap.addEventListener('click', (e) => {
            if (e.detail === 2 && this.onOpenLightbox && rendered) {
                this.onOpenLightbox({ type: 'svg', svg: rendered, caption: 'Mermaid 图表' });
                return;
            }
            view.dispatch({ selection: { anchor: this.blockFrom } });
            view.focus();
        });
        return wrap;
    }
    ignoreEvent(e) { return e.type === 'click'; }
}

// ==================== Decoration Builders ====================
const lineClassDecos = {
    h1: Decoration.line({ class: 'cm-md-h cm-md-h1' }),
    h2: Decoration.line({ class: 'cm-md-h cm-md-h2' }),
    h3: Decoration.line({ class: 'cm-md-h cm-md-h3' }),
    h4: Decoration.line({ class: 'cm-md-h cm-md-h4' }),
    h5: Decoration.line({ class: 'cm-md-h cm-md-h5' }),
    h6: Decoration.line({ class: 'cm-md-h cm-md-h6' }),
    quote: Decoration.line({ class: 'cm-md-blockquote' }),
    codeLine: Decoration.line({ class: 'cm-md-code-line' }),
    codeStart: Decoration.line({ class: 'cm-md-code-line cm-md-code-start' }),
    codeEnd: Decoration.line({ class: 'cm-md-code-line cm-md-code-end' }),
    dimLine: Decoration.line({ class: 'cm-md-focus-dim' }),
    activeFocusLine: Decoration.line({ class: 'cm-md-focus-active' })
};

const hideDeco = Decoration.replace({});

function createLivePreviewPlugin(getOpts) {
    return ViewPlugin.fromClass(class {
        constructor(view) {
            this.decorations = this.build(view);
        }
        update(update) {
            if (
                update.docChanged ||
                update.viewportChanged ||
                update.selectionSet ||
                update.transactions.some(tr => tr.effects.some(e => e.is(toggleLiveModeEffect)))
            ) {
                this.decorations = this.build(update.view);
            }
        }
        build(view) {
            const opts = getOpts();
            if (!opts.live) return Decoration.none;

            const state = view.state;
            const doc = state.doc;
            const items = []; // { from, to, deco, side? }

            const push = (from, to, deco) => {
                if (from < 0 || to > doc.length || from > to) return;
                items.push({ from, to, deco });
            };

            const activeHead = state.selection.main.head;
            const activeLineNo = doc.lineAt(activeHead).number;

            const tree = syntaxTree(state);
            const seenCodeLines = new Set();

            for (const { from: vFrom, to: vTo } of view.visibleRanges) {
                // Focus Mode line dimming inside visible ranges
                if (opts.focusMode) {
                    let pos = vFrom;
                    while (pos <= vTo) {
                        const ln = doc.lineAt(pos);
                        if (ln.number === activeLineNo) {
                            push(ln.from, ln.from, lineClassDecos.activeFocusLine);
                        } else {
                            push(ln.from, ln.from, lineClassDecos.dimLine);
                        }
                        if (ln.to >= doc.length) break;
                        pos = ln.to + 1;
                    }
                }

                tree.iterate({
                    from: vFrom,
                    to: vTo,
                    enter(node) {
                        const name = node.name;
                        const nFrom = node.from;
                        const nTo = node.to;

                        if (name.startsWith('ATXHeading') && name.length === 11) {
                            const lvl = Number(name[10]);
                            const ln = doc.lineAt(nFrom);
                            push(ln.from, ln.from, lineClassDecos['h' + lvl] || lineClassDecos.h3);
                            if (!selectionTouchesLine(state, ln.from, ln.to)) {
                                const m = /^(#{1,6})\s+/.exec(ln.text);
                                if (m) push(ln.from, ln.from + m[0].length, hideDeco);
                            }
                            return;
                        }

                        if (name === 'Blockquote') {
                            let pos = Math.max(nFrom, vFrom);
                            const endPos = Math.min(nTo, vTo);
                            while (pos <= endPos) {
                                const ln = doc.lineAt(pos);
                                push(ln.from, ln.from, lineClassDecos.quote);
                                if (!selectionTouchesLine(state, ln.from, ln.to)) {
                                    const m = /^(\s*>\s?)/.exec(ln.text);
                                    if (m) push(ln.from, ln.from + m[1].length, hideDeco);
                                }
                                if (ln.to >= doc.length) break;
                                pos = ln.to + 1;
                            }
                            return;
                        }

                        if (name === 'FencedCode') {
                            const startLn = doc.lineAt(nFrom);
                            const endLn = doc.lineAt(Math.max(nFrom, nTo));
                            const touched = selectionTouchesRange(state, nFrom, nTo);
                            const openMatch = /^(`{3,}|~{3,})\s*([^\s`~]*)/.exec(startLn.text);
                            const lang = openMatch ? (openMatch[2] || '') : '';
                            for (let lnNo = startLn.number; lnNo <= endLn.number; lnNo++) {
                                if (lnNo < 1 || lnNo > doc.lines || seenCodeLines.has(lnNo)) continue;
                                seenCodeLines.add(lnNo);
                                const ln = doc.line(lnNo);
                                if (lnNo === startLn.number) {
                                    push(ln.from, ln.from, lineClassDecos.codeStart);
                                    if (!touched && openMatch) {
                                        push(ln.from, ln.to, Decoration.replace({
                                            widget: new CodeLangBadgeWidget(lang)
                                        }));
                                    }
                                } else if (lnNo === endLn.number && /^\s*(`{3,}|~{3,})\s*$/.test(ln.text)) {
                                    push(ln.from, ln.from, lineClassDecos.codeEnd);
                                    if (!touched) {
                                        push(ln.from, ln.to, hideDeco);
                                    }
                                } else {
                                    push(ln.from, ln.from, lineClassDecos.codeLine);
                                }
                            }
                            return false;
                        }

                        if (name === 'HorizontalRule') {
                            const ln = doc.lineAt(nFrom);
                            if (!selectionTouchesLine(state, ln.from, ln.to)) {
                                push(ln.from, ln.to, Decoration.replace({
                                    widget: new HorizontalRuleWidget()
                                }));
                            }
                            return false;
                        }

                        if (name === 'ListMark') {
                            const txt = doc.sliceString(nFrom, nTo);
                            if (txt === '-' || txt === '*' || txt === '+') {
                                const ln = doc.lineAt(nFrom);
                                // Check if this list item is a task item (skip replacing bullet before [ ])
                                const after = doc.sliceString(nTo, Math.min(doc.length, nTo + 5));
                                if (/^\s+\[[ xX]\]/.test(after)) {
                                    if (!selectionTouchesLine(state, ln.from, ln.to)) {
                                        push(nFrom, Math.min(doc.length, nTo + 1), hideDeco);
                                    }
                                } else if (!selectionTouchesLine(state, ln.from, ln.to)) {
                                    push(nFrom, nTo, Decoration.replace({ widget: new BulletWidget() }));
                                }
                            }
                            return;
                        }

                        if (name === 'TaskMarker') {
                            const txt = doc.sliceString(nFrom, nTo);
                            const checked = /x/i.test(txt);
                            push(nFrom, nTo, Decoration.replace({
                                widget: new TaskCheckboxWidget(checked, nFrom, nTo)
                            }));
                            return false;
                        }

                        if (name === 'StrongEmphasis') {
                            push(nFrom, nTo, Decoration.mark({ class: 'cm-md-strong' }));
                            if (!selectionTouchesRange(state, nFrom, nTo)) {
                                const s = doc.sliceString(nFrom, nTo);
                                const mLen = s.startsWith('__') ? 2 : (s.startsWith('**') ? 2 : 0);
                                if (mLen && nTo - nFrom > mLen * 2) {
                                    push(nFrom, nFrom + mLen, hideDeco);
                                    push(nTo - mLen, nTo, hideDeco);
                                }
                            }
                            return;
                        }

                        if (name === 'Emphasis') {
                            push(nFrom, nTo, Decoration.mark({ class: 'cm-md-em' }));
                            if (!selectionTouchesRange(state, nFrom, nTo)) {
                                const s = doc.sliceString(nFrom, nTo);
                                if ((s.startsWith('*') && s.endsWith('*')) || (s.startsWith('_') && s.endsWith('_'))) {
                                    if (nTo - nFrom > 2) {
                                        push(nFrom, nFrom + 1, hideDeco);
                                        push(nTo - 1, nTo, hideDeco);
                                    }
                                }
                            }
                            return;
                        }

                        if (name === 'Strikethrough') {
                            push(nFrom, nTo, Decoration.mark({ class: 'cm-md-strike' }));
                            if (!selectionTouchesRange(state, nFrom, nTo) && nTo - nFrom > 4) {
                                push(nFrom, nFrom + 2, hideDeco);
                                push(nTo - 2, nTo, hideDeco);
                            }
                            return;
                        }

                        if (name === 'InlineCode') {
                            push(nFrom, nTo, Decoration.mark({ class: 'cm-md-inline-code' }));
                            if (!selectionTouchesRange(state, nFrom, nTo)) {
                                const s = doc.sliceString(nFrom, nTo);
                                const openTick = /^`+/.exec(s);
                                const closeTick = /`+$/.exec(s);
                                if (openTick && closeTick && nTo - nFrom > openTick[0].length + closeTick[0].length) {
                                    push(nFrom, nFrom + openTick[0].length, hideDeco);
                                    push(nTo - closeTick[0].length, nTo, hideDeco);
                                }
                            }
                            return false;
                        }

                        if (name === 'Link') {
                            const raw = doc.sliceString(nFrom, nTo);
                            const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(raw);
                            if (m) {
                                const textStart = nFrom + 1;
                                const textEnd = textStart + m[1].length;
                                const href = m[2].trim().split(/\s+/)[0];
                                push(textStart, textEnd, Decoration.mark({
                                    class: 'cm-md-link md-link',
                                    attributes: { 'data-href': href, title: href }
                                }));
                                if (!selectionTouchesRange(state, nFrom, nTo)) {
                                    push(nFrom, nFrom + 1, hideDeco);
                                    push(textEnd, nTo, hideDeco);
                                }
                            }
                            return;
                        }

                        if (name === 'Image') {
                            const ln = doc.lineAt(nFrom);
                            const isStandalone = ln.text.trim() === doc.sliceString(nFrom, nTo).trim();
                            if (!isStandalone && !selectionTouchesRange(state, nFrom, nTo)) {
                                const raw = doc.sliceString(nFrom, nTo);
                                const m = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(raw);
                                if (m) {
                                    push(nFrom, nTo, Decoration.mark({ class: 'cm-md-image-inline' }));
                                }
                            }
                        }
                    }
                });
            }

            // RangeSetBuilder requires ascending (from, startSide, to)
            items.sort((a, b) => {
                if (a.from !== b.from) return a.from - b.from;
                const aLine = a.deco.spec && a.deco.spec.attributes === undefined && a.from === a.to && a.deco.startSide < 0 ? -1 : 0;
                const bLine = b.deco.spec && b.deco.spec.attributes === undefined && b.from === b.to && b.deco.startSide < 0 ? -1 : 0;
                if (aLine !== bLine) return aLine - bLine;
                return a.to - b.to;
            });

            const builder = new RangeSetBuilder();
            let lastFrom = -1;
            let lastTo = -1;
            let lastIsPoint = false;
            for (const it of items) {
                const isLine = it.deco.startSide < 0 && it.from === it.to;
                if (!isLine && it.from === it.to && !it.deco.spec?.widget) continue;
                if (!isLine && it.from < lastTo && !lastIsPoint && it.to > lastFrom) {
                    continue; // Avoid overlapping replace/mark crashes on nested nodes
                }
                if (isLine && it.from < lastFrom) continue;
                try {
                    builder.add(it.from, it.to, it.deco);
                    if (!isLine) {
                        lastFrom = it.from;
                        lastTo = Math.max(lastTo, it.to);
                        lastIsPoint = (it.from === it.to);
                    }
                } catch {}
            }
            return builder.finish();
        }
    }, {
        decorations: v => v.decorations
    });
}

// Block widgets (standalone images, $$ math $$, ```mermaid```) MUST live in a StateField per CM6 rules
function buildBlockWidgets(state, getOpts) {
    const opts = getOpts();
    if (!opts.live) return Decoration.none;

    const doc = state.doc;
    const widgets = [];
    const totalLines = doc.lines;
    let i = 1;

    while (i <= totalLines) {
        const ln = doc.line(i);
        const trimmed = ln.text.trim();

        // 1. Standalone image line: ![alt](src)
        const imgMatch = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/.exec(trimmed);
        if (imgMatch) {
            if (!selectionTouchesLine(state, ln.from, ln.to)) {
                const resolved = opts.resolveAssetUrl ? opts.resolveAssetUrl(imgMatch[2]) : imgMatch[2];
                widgets.push({
                    from: ln.from,
                    to: ln.to,
                    deco: Decoration.replace({
                        block: true,
                        widget: new ImagePreviewWidget(imgMatch[1], imgMatch[2], resolved, ln.from, opts.onOpenLightbox)
                    })
                });
            }
            i++;
            continue;
        }

        // 2. Display math block: $$ ... $$
        if (trimmed === '$$') {
            let endLine = -1;
            const body = [];
            for (let j = i + 1; j <= Math.min(totalLines, i + 120); j++) {
                const nextLn = doc.line(j);
                if (nextLn.text.trim() === '$$') {
                    endLine = j;
                    break;
                }
                body.push(nextLn.text);
            }
            if (endLine > i) {
                const endLn = doc.line(endLine);
                if (!selectionTouchesRange(state, ln.from, endLn.to)) {
                    widgets.push({
                        from: ln.from,
                        to: endLn.to,
                        deco: Decoration.replace({
                            block: true,
                            widget: new MathBlockWidget(body.join('\n'), ln.from)
                        })
                    });
                }
                i = endLine + 1;
                continue;
            }
        }

        // 3. Mermaid fenced code block: ```mermaid ... ```
        if (/^```mermaid\s*$/i.test(trimmed)) {
            let endLine = -1;
            const body = [];
            for (let j = i + 1; j <= Math.min(totalLines, i + 260); j++) {
                const nextLn = doc.line(j);
                if (/^```\s*$/.test(nextLn.text.trim())) {
                    endLine = j;
                    break;
                }
                body.push(nextLn.text);
            }
            if (endLine > i) {
                const endLn = doc.line(endLine);
                if (!selectionTouchesRange(state, ln.from, endLn.to)) {
                    widgets.push({
                        from: ln.from,
                        to: endLn.to,
                        deco: Decoration.replace({
                            block: true,
                            widget: new MermaidBlockWidget(body.join('\n'), ln.from, opts.onOpenLightbox)
                        })
                    });
                }
                i = endLine + 1;
                continue;
            }
        }

        i++;
    }

    const builder = new RangeSetBuilder();
    for (const w of widgets) {
        builder.add(w.from, w.to, w.deco);
    }
    return builder.finish();
}

function createBlockWidgetField(getOpts) {
    return StateField.define({
        create(state) {
            return buildBlockWidgets(state, getOpts);
        },
        update(value, tr) {
            if (tr.docChanged || tr.selection || tr.effects.some(e => e.is(toggleLiveModeEffect))) {
                return buildBlockWidgets(tr.state, getOpts);
            }
            return value;
        },
        provide: f => EditorView.decorations.from(f)
    });
}

// ==================== Main CM6MarkdownEditor Class ====================
export class CM6MarkdownEditor {
    constructor(options) {
        this.hostEl = options.hostEl;
        this.onChange = options.onChange || (() => {});
        this.onOutlineChange = options.onOutlineChange || (() => {});
        this.onOpenLink = options.onOpenLink || (() => {});
        this.onToast = options.onToast || (() => {});
        this.onCopyText = options.onCopyText || null;
        this.onOpenLightbox = options.onOpenLightbox || null;
        this.onPasteImage = options.onPasteImage || null;
        this.shouldHandlePaste = options.shouldHandlePaste || null;
        this.resolveAssetUrl = options.resolveAssetUrl || (u => u);

        this.editorSettings = {
            autoPairBrackets: true,
            tabSize: 4,
            bulletMarker: '-',
            spellcheck: false,
            codeBlockWrap: false,
            defaultCodeLang: '',
            softBreakAsBr: true,
            enableEmoji: true,
            showCodeLineNumbers: true,
            cjkSpacing: true
        };

        this.sourceMode = false;
        this.readOnly = false;
        this.focusMode = false;
        this.typewriterMode = false;
        this._originalMarkdown = '';
        this._hasUserEdited = false;
        this._isSettingDoc = false;
        this._outlineTimer = null;
        this.outline = [];

        this.findQuery = '';
        this.findOptions = { caseSensitive: false, regex: false };
        this.findMatches = [];
        this.findCurrent = -1;

        this.gutterComp = new Compartment();
        this.wrapComp = new Compartment();
        this.readOnlyComp = new Compartment();
        this.tabSizeComp = new Compartment();
        this.attrComp = new Compartment();
        this.activeLineComp = new Compartment();

        const getOpts = () => ({
            live: !this.sourceMode,
            focusMode: this.focusMode,
            resolveAssetUrl: this.resolveAssetUrl,
            onOpenLightbox: this.onOpenLightbox
        });

        const state = this._createState('', getOpts);
        this.view = new EditorView({
            state,
            parent: this.hostEl
        });
        this._syncHostClasses();
        this._bindEvents();
    }

    _createState(docText, getOpts) {
        return EditorState.create({
            doc: docText,
            extensions: [
                history(),
                drawSelection(),
                bracketMatching(),
                syntaxHighlighting(juiceHighlightStyle),
                markdown({ base: markdownLanguage, extensions: mdExtensions }),
                search(),
                juiceBaseTheme,
                this.gutterComp.of(this.sourceMode && this.editorSettings.showCodeLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []),
                this.activeLineComp.of(highlightActiveLine()),
                this.wrapComp.of(this._shouldWrap() ? EditorView.lineWrapping : []),
                this.readOnlyComp.of(EditorState.readOnly.of(this.readOnly)),
                this.tabSizeComp.of([
                    EditorState.tabSize.of(this.editorSettings.tabSize || 4),
                    indentUnit.of(' '.repeat(this.editorSettings.tabSize || 4))
                ]),
                this.attrComp.of(EditorView.contentAttributes.of({
                    spellcheck: this.editorSettings.spellcheck ? 'true' : 'false',
                    autocorrect: 'off',
                    autocapitalize: 'off',
                    class: 'cm-juice-content'
                })),
                createLivePreviewPlugin(getOpts),
                createBlockWidgetField(getOpts),
                keymap.of([
                    {
                        key: 'Mod-z',
                        run: (v) => cmUndo(v)
                    },
                    {
                        key: 'Mod-Shift-z',
                        run: (v) => cmRedo(v)
                    },
                    indentWithTab,
                    ...defaultKeymap,
                    ...historyKeymap
                ]),
                EditorView.updateListener.of((update) => this._handleUpdate(update))
            ]
        });
    }

    _shouldWrap() {
        return this.sourceMode ? Boolean(this.editorSettings.codeBlockWrap) : true;
    }

    _syncHostClasses() {
        if (!this.hostEl) return;
        this.hostEl.classList.toggle('cm6-mode-source', this.sourceMode);
        this.hostEl.classList.toggle('cm6-mode-live', !this.sourceMode);
        this.hostEl.classList.toggle('cm6-focus-mode', this.focusMode);
        this.hostEl.classList.toggle('cm6-readonly', this.readOnly);
    }

    _bindEvents() {
        this.hostEl.addEventListener('click', (e) => {
            const linkEl = e.target.closest('.cm-md-link');
            if (linkEl && (e.metaKey || e.ctrlKey || this.readOnly)) {
                const href = linkEl.getAttribute('data-href');
                if (href) {
                    e.preventDefault();
                    e.stopPropagation();
                    this.onOpenLink(href);
                }
            }
        });

        this.hostEl.addEventListener('paste', (e) => {
            if (this.readOnly || !this.onPasteImage) return;
            if (this.shouldHandlePaste && !this.shouldHandlePaste()) return;
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            for (const item of items) {
                if (item.kind === 'file' && /^image\//i.test(item.type)) {
                    const file = item.getAsFile();
                    if (file) {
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
            }
        });

        // Smart Markdown-aware auto-pair (reuses proven TyporaEditor.computeAutoPairEdit contract)
        this.view.dom.addEventListener('keydown', (e) => {
            if (this.readOnly || !this.editorSettings.autoPairBrackets || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
            if (typeof e.key !== 'string' || e.key.length !== 1) return;
            const pairs = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`', '*': '*' };
            if (!pairs[e.key]) return;
            const sel = this.view.state.selection.main;
            const docStr = this.view.state.doc.toString();
            if (window.TyporaEditor && typeof window.TyporaEditor.computeAutoPairEdit === 'function') {
                const edit = window.TyporaEditor.computeAutoPairEdit({
                    value: docStr,
                    selectionStart: sel.from,
                    selectionEnd: sel.to,
                    key: e.key
                });
                if (edit && typeof edit.value === 'string') {
                    e.preventDefault();
                    if (edit.value === docStr) {
                        this.view.dispatch({
                            selection: { anchor: edit.selectionStart, head: edit.selectionEnd }
                        });
                    } else {
                        // Compute minimal changed span so CM6 history stays crisp
                        let startDiff = 0;
                        while (startDiff < docStr.length && startDiff < edit.value.length && docStr[startDiff] === edit.value[startDiff]) {
                            startDiff++;
                        }
                        let oldEnd = docStr.length;
                        let newEnd = edit.value.length;
                        while (oldEnd > startDiff && newEnd > startDiff && docStr[oldEnd - 1] === edit.value[newEnd - 1]) {
                            oldEnd--;
                            newEnd--;
                        }
                        this.view.dispatch({
                            changes: { from: startDiff, to: oldEnd, insert: edit.value.slice(startDiff, newEnd) },
                            selection: { anchor: edit.selectionStart, head: edit.selectionEnd }
                        });
                    }
                    return;
                }
                return;
            }
            if (sel.empty) {
                const nextChar = this.view.state.doc.sliceString(sel.to, sel.to + 1);
                if (nextChar && /[A-Za-z0-9]/.test(nextChar)) return;
                e.preventDefault();
                this.view.dispatch({
                    changes: { from: sel.from, to: sel.to, insert: e.key + pairs[e.key] },
                    selection: { anchor: sel.from + 1 }
                });
            }
        });
    }

    _handleUpdate(update) {
        if (this._isSettingDoc) return;
        if (update.docChanged) {
            const currentText = update.state.doc.toString();
            this._hasUserEdited = (currentText !== this._originalMarkdown);
            this.onChange(currentText, this._hasUserEdited);
            this._scheduleOutlineRefresh();
        }
        if (this.typewriterMode && (update.selectionSet || update.docChanged)) {
            this._centerCursorLine();
        }
    }

    _centerCursorLine() {
        try {
            const coords = this.view.coordsAtPos(this.view.state.selection.main.head);
            if (!coords) return;
            const scroller = this.view.scrollDOM;
            const rect = scroller.getBoundingClientRect();
            const delta = (coords.top - rect.top) - rect.height * 0.44;
            if (Math.abs(delta) > 20) {
                scroller.scrollTop += delta;
            }
        } catch {}
    }

    _scheduleOutlineRefresh() {
        if (this._outlineTimer) clearTimeout(this._outlineTimer);
        this._outlineTimer = setTimeout(() => {
            this._outlineTimer = null;
            this._refreshOutline();
        }, 120);
    }

    _refreshOutline() {
        const raw = this.getMarkdown();
        if (window.CarbonMarkdown && typeof window.CarbonMarkdown.parseBlocks === 'function') {
            const blocks = window.CarbonMarkdown.parseBlocks(raw);
            this.outline = window.CarbonMarkdown.extractOutline(blocks);
        } else {
            const out = [];
            const lines = raw.split(/\r?\n/);
            lines.forEach((line, idx) => {
                const m = /^(#{1,6})\s+(.*)$/.exec(line);
                if (m) {
                    out.push({ level: m[1].length, text: m[2].trim(), blockIndex: idx, id: `h-${idx}` });
                }
            });
            this.outline = out;
        }
        this.onOutlineChange(this.outline);
    }

    // ==================== Public API (TyporaEditor Parity) ====================
    loadMarkdown(raw, resetHistory = true) {
        const text = typeof raw === 'string' ? raw : '';
        this._isSettingDoc = true;
        if (resetHistory) {
            this._originalMarkdown = text;
            this._hasUserEdited = false;
            const getOpts = () => ({
                live: !this.sourceMode,
                focusMode: this.focusMode,
                resolveAssetUrl: this.resolveAssetUrl,
                onOpenLightbox: this.onOpenLightbox
            });
            this.view.setState(this._createState(text, getOpts));
        } else {
            this.view.dispatch({
                changes: { from: 0, to: this.view.state.doc.length, insert: text }
            });
        }
        this._isSettingDoc = false;
        this._refreshOutline();
    }

    getMarkdown() {
        if (!this._hasUserEdited) {
            return this._originalMarkdown;
        }
        return this.view.state.doc.toString();
    }

    isDirty() {
        return Boolean(this._hasUserEdited);
    }

    markClean() {
        this._originalMarkdown = this.view.state.doc.toString();
        this._hasUserEdited = false;
    }

    setSourceMode(on) {
        const next = Boolean(on);
        if (this.sourceMode === next) return;
        this.sourceMode = next;
        this._syncHostClasses();
        this.view.dispatch({
            effects: [
                toggleLiveModeEffect.of(this.sourceMode),
                this.gutterComp.reconfigure(this.sourceMode && this.editorSettings.showCodeLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []),
                this.wrapComp.reconfigure(this._shouldWrap() ? EditorView.lineWrapping : [])
            ]
        });
    }

    setReadOnly(on) {
        this.readOnly = Boolean(on);
        this._syncHostClasses();
        this.view.dispatch({
            effects: this.readOnlyComp.reconfigure(EditorState.readOnly.of(this.readOnly))
        });
    }

    setFocusMode(on) {
        this.focusMode = Boolean(on);
        this._syncHostClasses();
        this.view.dispatch({
            effects: toggleLiveModeEffect.of(this.focusMode)
        });
    }

    setTypewriterMode(on) {
        this.typewriterMode = Boolean(on);
        if (this.typewriterMode) this._centerCursorLine();
    }

    updateEditorSettings(settings) {
        if (!settings) return;
        this.editorSettings = Object.assign({}, this.editorSettings, settings);
        const tabSz = Math.max(2, Math.min(8, Number(this.editorSettings.tabSize) || 4));
        this.view.dispatch({
            effects: [
                this.gutterComp.reconfigure(this.sourceMode && this.editorSettings.showCodeLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []),
                this.wrapComp.reconfigure(this._shouldWrap() ? EditorView.lineWrapping : []),
                this.tabSizeComp.reconfigure([
                    EditorState.tabSize.of(tabSz),
                    indentUnit.of(' '.repeat(tabSz))
                ]),
                this.attrComp.reconfigure(EditorView.contentAttributes.of({
                    spellcheck: this.editorSettings.spellcheck ? 'true' : 'false',
                    autocorrect: 'off',
                    autocapitalize: 'off',
                    class: 'cm-juice-content'
                }))
            ]
        });
    }

    undo() {
        cmUndo(this.view);
    }

    redo() {
        cmRedo(this.view);
    }

    formatInline(kind) {
        if (this.readOnly) return;
        const map = {
            bold: ['**', '**'],
            italic: ['*', '*'],
            strike: ['~~', '~~'],
            code: ['`', '`'],
            mark: ['==', '=='],
            underline: ['<u>', '</u>'],
            link: ['[', '](https://)']
        };
        const sel = this.view.state.selection.main;
        const selected = this.view.state.sliceDoc(sel.from, sel.to);
        if (kind === 'clear') {
            const stripped = selected
                .replace(/\*\*(.+?)\*\*/g, '$1')
                .replace(/__(.+?)__/g, '$1')
                .replace(/~~(.+?)~~/g, '$1')
                .replace(/==(.+?)==/g, '$1')
                .replace(/`([^`]+)`/g, '$1')
                .replace(/\*(.+?)\*/g, '$1')
                .replace(/_(.+?)_/g, '$1')
                .replace(/<\/?u>/gi, '');
            this.view.dispatch({
                changes: { from: sel.from, to: sel.to, insert: stripped },
                selection: { anchor: sel.from, head: sel.from + stripped.length }
            });
            this.view.focus();
            return;
        }
        const pair = map[kind];
        if (!pair) return;
        const [pre, post] = pair;
        if (kind !== 'link' && selected.startsWith(pre) && selected.endsWith(post) && selected.length >= pre.length + post.length) {
            const inner = selected.slice(pre.length, selected.length - post.length);
            this.view.dispatch({
                changes: { from: sel.from, to: sel.to, insert: inner },
                selection: { anchor: sel.from, head: sel.from + inner.length }
            });
        } else if (kind === 'link') {
            const label = selected || '链接文本';
            const insert = `[${label}](https://)`;
            this.view.dispatch({
                changes: { from: sel.from, to: sel.to, insert },
                selection: { anchor: sel.from + label.length + 3, head: sel.from + insert.length - 1 }
            });
        } else {
            const insert = pre + selected + post;
            this.view.dispatch({
                changes: { from: sel.from, to: sel.to, insert },
                selection: { anchor: sel.from + pre.length, head: sel.from + pre.length + selected.length }
            });
        }
        this.view.focus();
    }

    setBlockType(kind) {
        if (this.readOnly) return;
        const doc = this.view.state.doc;
        const sel = this.view.state.selection.main;
        const ln = doc.lineAt(sel.from);

        if (kind === 'hr') {
            this.view.dispatch({ changes: { from: sel.from, to: sel.to, insert: '\n---\n' } });
            this.view.focus();
            return;
        }
        if (kind === 'code') {
            const lang = this.editorSettings.defaultCodeLang || '';
            const selected = this.view.state.sliceDoc(sel.from, sel.to);
            const insert = `\`\`\`${lang}\n${selected}\n\`\`\``;
            this.view.dispatch({
                changes: { from: sel.from, to: sel.to, insert },
                selection: { anchor: sel.from + 3 + lang.length + 1 }
            });
            this.view.focus();
            return;
        }
        if (kind === 'math') {
            const selected = this.view.state.sliceDoc(sel.from, sel.to);
            const insert = `$$\n${selected}\n$$`;
            this.view.dispatch({
                changes: { from: sel.from, to: sel.to, insert },
                selection: { anchor: sel.from + 3 }
            });
            this.view.focus();
            return;
        }

        const bullet = this.editorSettings.bulletMarker || '-';
        const prefixes = {
            h1: '# ',
            h2: '## ',
            h3: '### ',
            h4: '#### ',
            h5: '##### ',
            h6: '###### ',
            p: '',
            quote: '> ',
            ul: `${bullet} `,
            ol: '1. ',
            task: '- [ ] '
        };
        const prefix = prefixes[kind];
        if (prefix === undefined) return;
        const stripped = ln.text.replace(/^(#{1,6}\s+|>\s*|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+\.\s+)/, '');
        const nextLine = prefix + stripped;
        this.view.dispatch({
            changes: { from: ln.from, to: ln.to, insert: nextLine },
            selection: { anchor: ln.from + nextLine.length }
        });
        this.view.focus();
    }

    insertRawAtCursor(text) {
        if (this.readOnly || typeof text !== 'string') return;
        const sel = this.view.state.selection.main;
        this.view.dispatch({
            changes: { from: sel.from, to: sel.to, insert: text },
            selection: { anchor: sel.from + text.length }
        });
        this.view.focus();
    }

    find(query, opts) {
        this.findQuery = query || '';
        this.findOptions = Object.assign({ caseSensitive: false, regex: false }, opts || {});
        if (!this.findQuery) {
            this.clearFind();
            return { total: 0, current: 0 };
        }
        try {
            const sq = new SearchQuery({
                search: this.findQuery,
                caseSensitive: Boolean(this.findOptions.caseSensitive),
                regexp: Boolean(this.findOptions.regex)
            });
            this.view.dispatch({ effects: setSearchQuery.of(sq) });
            const cursor = sq.getCursor(this.view.state.doc);
            let total = 0;
            let first = null;
            while (!cursor.next().done) {
                total++;
                if (!first) first = { from: cursor.value.from, to: cursor.value.to };
                if (total > 10000) break;
            }
            if (first) {
                this.findCurrent = 0;
                this.view.dispatch({
                    selection: { anchor: first.from, head: first.to },
                    scrollIntoView: true
                });
                return { total, current: 1 };
            }
            this.findCurrent = -1;
            return { total: 0, current: 0 };
        } catch {
            return { total: 0, current: 0 };
        }
    }

    findStep(delta) {
        if (!this.findQuery) return { total: 0, current: 0 };
        if (delta >= 0) findNext(this.view);
        else findPrevious(this.view);
        try {
            const sq = new SearchQuery({
                search: this.findQuery,
                caseSensitive: Boolean(this.findOptions.caseSensitive),
                regexp: Boolean(this.findOptions.regex)
            });
            const cursor = sq.getCursor(this.view.state.doc);
            const selFrom = this.view.state.selection.main.from;
            let total = 0;
            let current = 0;
            while (!cursor.next().done) {
                total++;
                if (cursor.value.from === selFrom) current = total;
                if (total > 10000) break;
            }
            return { total, current: current || (total > 0 ? 1 : 0) };
        } catch {
            return { total: 0, current: 0 };
        }
    }

    replaceCurrent(replacement) {
        if (this.readOnly || !this.findQuery) return { total: 0, current: 0 };
        const sq = new SearchQuery({
            search: this.findQuery,
            replace: replacement || '',
            caseSensitive: Boolean(this.findOptions.caseSensitive),
            regexp: Boolean(this.findOptions.regex)
        });
        this.view.dispatch({ effects: setSearchQuery.of(sq) });
        replaceNext(this.view);
        return this.find(this.findQuery, this.findOptions);
    }

    replaceAll(replacement) {
        if (this.readOnly || !this.findQuery) return 0;
        const before = this.find(this.findQuery, this.findOptions).total;
        const sq = new SearchQuery({
            search: this.findQuery,
            replace: replacement || '',
            caseSensitive: Boolean(this.findOptions.caseSensitive),
            regexp: Boolean(this.findOptions.regex)
        });
        this.view.dispatch({ effects: setSearchQuery.of(sq) });
        cmReplaceAll(this.view);
        return before;
    }

    clearFind() {
        this.findQuery = '';
        this.findCurrent = -1;
        this.view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: '' })) });
    }

    scrollToHeading(heading) {
        if (!heading) return;
        const doc = this.view.state.doc;
        const targetText = (typeof heading === 'string' ? heading : (heading.text || '')).trim().toLowerCase();
        const targetLevel = typeof heading === 'object' ? heading.level : null;
        for (let i = 1; i <= doc.lines; i++) {
            const ln = doc.line(i);
            const m = /^(#{1,6})\s+(.*)$/.exec(ln.text);
            if (!m) continue;
            if (targetLevel && m[1].length !== targetLevel) continue;
            if (m[2].trim().toLowerCase() === targetText) {
                this.view.dispatch({
                    selection: { anchor: ln.from },
                    effects: EditorView.scrollIntoView(ln.from, { y: 'start', yMargin: 84 })
                });
                return;
            }
        }
    }

    scrollToLineAndHighlight(lineNumber, query) {
        const doc = this.view.state.doc;
        const targetLnNo = Math.max(1, Math.min(doc.lines, Number(lineNumber) || 1));
        const ln = doc.line(targetLnNo);
        let anchor = ln.from;
        let head = ln.to;
        if (query) {
            const idx = ln.text.toLowerCase().indexOf(String(query).toLowerCase());
            if (idx >= 0) {
                anchor = ln.from + idx;
                head = anchor + String(query).length;
            }
        }
        this.view.dispatch({
            selection: { anchor, head },
            effects: EditorView.scrollIntoView(anchor, { y: 'center' })
        });
        this.view.focus();
    }

    getScrollTop() {
        return this.view.scrollDOM.scrollTop || 0;
    }

    setScrollTop(top) {
        this.view.scrollDOM.scrollTop = Math.max(0, Number(top) || 0);
    }

    focus() {
        this.view.focus();
    }

    destroy() {
        if (this._outlineTimer) clearTimeout(this._outlineTimer);
        this.view.destroy();
    }
}
