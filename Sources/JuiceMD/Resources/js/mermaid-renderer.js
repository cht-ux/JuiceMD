// JuiceMD Offline SVG Mermaid Diagram Renderer
// Supports: flowchart/graph (TD/TB/BT/LR/RL + subgraph + rich shapes), sequenceDiagram (self/note/loop/alt), pie, stateDiagram, classDiagram, gantt
(function (global) {
    'use strict';

    function esc(s) {
        return String(s || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function measureTextWidth(text, cjkPx = 14, latinPx = 8.4) {
        let w = 0;
        for (const ch of String(text || '')) {
            w += /[\u4e00-\u9fff\u3000-\u30ff\uac00-\ud7af]/.test(ch) ? cjkPx : latinPx;
        }
        return w;
    }

    function stripQuotes(s) {
        return String(s || '').trim().replace(/^["']|["']$/g, '');
    }

    // ==================== Flowchart / Graph ====================
    function parseFlowNodeSpec(token) {
        token = String(token || '').trim();
        if (!token) return null;
        // Strip optional class annotation :::cls
        token = token.replace(/:::[A-Za-z0-9_-]+$/, '').trim();
        let m;
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\(\(\((.+)\)\)\)$/))) return { id: m[1], label: stripQuotes(m[2]), shape: 'doublecircle' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\(\((.+)\)\)$/))) return { id: m[1], label: stripQuotes(m[2]), shape: 'circle' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\(\[(.+)\]\)$/))) return { id: m[1], label: stripQuotes(m[2]), shape: 'stadium' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\[\[(.+)\]\]$/))) return { id: m[1], label: stripQuotes(m[2]), shape: 'subroutine' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\[\((.+)\)\]$/))) return { id: m[1], label: stripQuotes(m[2]), shape: 'cylinder' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\{\{(.+)\}\}$/))) return { id: m[1], label: stripQuotes(m[2]), shape: 'hexagon' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\[(.+)\]$/))) return { id: m[1], label: stripQuotes(m[2]), shape: 'rect' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\((.+)\)$/))) return { id: m[1], label: stripQuotes(m[2]), shape: 'round' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\{(.+)\}$/))) return { id: m[1], label: stripQuotes(m[2]), shape: 'diamond' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)>([^\]]+)\]$/))) return { id: m[1], label: stripQuotes(m[2]), shape: 'asymmetric' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)$/))) return { id: m[1], label: m[1], shape: 'rect' };
        return null;
    }

    function splitEdgeChain(line) {
        // Supports standard single/chained arrows: A --> B --> C, A -->|label| B, A -- text --> B, A & B --> C
        const opRe = /(\s*(?:==>|-\.->|-->|---|-\.-|==|\-\-\s+[^->\n]+?\s+-->)\s*(?:\|[^|]+\|)?\s*)/;
        const segments = [];
        let rest = line;
        while (true) {
            const m = rest.match(opRe);
            if (!m) {
                segments.push({ token: rest.trim() });
                break;
            }
            const idx = m.index;
            const left = rest.slice(0, idx).trim();
            const op = m[1];
            segments.push({ token: left, op });
            rest = rest.slice(idx + m[1].length);
        }
        return segments;
    }

    function parseEdgeOp(op) {
        const clean = String(op || '').trim();
        let label = '';
        const pipeM = clean.match(/\|([^|]+)\|$/);
        if (pipeM) label = pipeM[1].trim();
        const midM = clean.match(/^--\s+(.+?)\s+-->$/);
        if (midM) label = midM[1].trim();
        const dashed = clean.includes('.');
        const thick = clean.includes('=');
        const noArrow = /^---/.test(clean) || /^-\.-$/.test(clean) || /^==$/.test(clean);
        return { label, dashed, thick, noArrow };
    }

    function renderFlowchart(lines, dir) {
        const nodes = new Map();
        const edges = [];
        const subgraphs = [];
        const subgraphStack = [];
        const nodeToSubgraph = new Map();

        function upsertNode(spec) {
            if (!spec) return null;
            const prev = nodes.get(spec.id);
            if (!prev) {
                nodes.set(spec.id, { id: spec.id, label: spec.label, shape: spec.shape });
            } else if (spec.label !== spec.id) {
                prev.label = spec.label;
                prev.shape = spec.shape;
            }
            if (subgraphStack.length > 0 && !nodeToSubgraph.has(spec.id)) {
                const top = subgraphStack[subgraphStack.length - 1];
                top.nodeIds.add(spec.id);
                nodeToSubgraph.set(spec.id, top.id);
            }
            return spec.id;
        }

        for (let i = 1; i < lines.length; i++) {
            const rawLine = lines[i].trim().replace(/;$/, '');
            if (!rawLine || rawLine.startsWith('%%') || rawLine.startsWith('style ') || rawLine.startsWith('classDef ') || rawLine.startsWith('linkStyle ') || rawLine.startsWith('class ') || rawLine.startsWith('click ')) {
                continue;
            }

            if (/^subgraph\b/i.test(rawLine)) {
                const body = rawLine.replace(/^subgraph\b/i, '').trim();
                let sgId = `sg_${subgraphs.length + 1}`;
                let sgTitle = body || `Subgraph ${subgraphs.length + 1}`;
                const bracketM = body.match(/^([A-Za-z0-9_.-]+)\s*\[(.+)\]$/);
                if (bracketM) {
                    sgId = bracketM[1];
                    sgTitle = stripQuotes(bracketM[2]);
                } else {
                    const spaceM = body.match(/^([A-Za-z0-9_.-]+)\s+(.+)$/);
                    if (spaceM && /^["']/.test(spaceM[2])) {
                        sgId = spaceM[1];
                        sgTitle = stripQuotes(spaceM[2]);
                    } else if (body) {
                        sgTitle = stripQuotes(body);
                        sgId = body.replace(/[^A-Za-z0-9_.-]/g, '_') || sgId;
                    }
                }
                const sg = { id: sgId, title: sgTitle, nodeIds: new Set() };
                subgraphs.push(sg);
                subgraphStack.push(sg);
                continue;
            }

            if (/^end\b/i.test(rawLine)) {
                if (subgraphStack.length > 0) subgraphStack.pop();
                continue;
            }

            if (/^direction\s+(TD|TB|LR|RL|BT)$/i.test(rawLine)) {
                continue;
            }

            const segs = splitEdgeChain(rawLine);
            if (segs.length > 1) {
                for (let s = 0; s < segs.length - 1; s++) {
                    const leftParts = segs[s].token.split(/\s*&\s*/).map(t => upsertNode(parseFlowNodeSpec(t))).filter(Boolean);
                    const rightParts = segs[s + 1].token.split(/\s*&\s*/).map(t => upsertNode(parseFlowNodeSpec(t))).filter(Boolean);
                    const meta = parseEdgeOp(segs[s].op);
                    for (const fromId of leftParts) {
                        for (const toId of rightParts) {
                            edges.push({ from: fromId, to: toId, ...meta });
                        }
                    }
                }
            } else {
                const parts = rawLine.split(/\s*&\s*/);
                for (const p of parts) {
                    const spec = parseFlowNodeSpec(p);
                    if (spec) upsertNode(spec);
                }
            }
        }

        if (nodes.size === 0) return null;

        // Topological layering
        const inDeg = new Map();
        const adj = new Map();
        for (const id of nodes.keys()) {
            inDeg.set(id, 0);
            adj.set(id, []);
        }
        for (const e of edges) {
            if (!adj.has(e.from) || !adj.has(e.to)) continue;
            adj.get(e.from).push(e.to);
            inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
        }

        const rank = new Map();
        const queue = [];
        for (const [id, deg] of inDeg.entries()) {
            if (deg === 0) {
                rank.set(id, 0);
                queue.push(id);
            }
        }
        if (queue.length === 0) {
            const first = nodes.keys().next().value;
            rank.set(first, 0);
            queue.push(first);
        }
        let guard = 0;
        while (queue.length > 0 && guard < 800) {
            guard++;
            const u = queue.shift();
            const r = rank.get(u);
            for (const v of adj.get(u) || []) {
                if (!rank.has(v) || rank.get(v) < r + 1) {
                    if (r + 1 < nodes.size + 2) {
                        rank.set(v, r + 1);
                        queue.push(v);
                    }
                }
            }
        }
        for (const id of nodes.keys()) {
            if (!rank.has(id)) rank.set(id, 0);
        }

        const layers = [];
        for (const [id, r] of rank.entries()) {
            if (!layers[r]) layers[r] = [];
            layers[r].push(nodes.get(id));
        }

        // Remove empty sparse layers if any and cluster nodes by subgraph inside each layer
        const compactLayers = layers.filter(Boolean).map(layer => {
            if (subgraphs.length === 0) return layer;
            return [...layer].sort((a, b) => {
                const sa = nodeToSubgraph.get(a.id) || '';
                const sb = nodeToSubgraph.get(b.id) || '';
                if (sa === sb) return 0;
                return sa.localeCompare(sb);
            });
        });

        const isReversed = dir === 'BT' || dir === 'RL';
        const isHorizontal = dir === 'LR' || dir === 'RL';
        const orderedLayers = isReversed ? [...compactLayers].reverse() : compactLayers;

        const hasSubgraphs = subgraphs.some(sg => sg.nodeIds.size > 0);
        const nodeH = 42;
        const gapX = isHorizontal ? (hasSubgraphs ? 92 : 76) : (hasSubgraphs ? 54 : 44);
        const gapY = isHorizontal ? (hasSubgraphs ? 46 : 38) : (hasSubgraphs ? 72 : 62);
        const pad = hasSubgraphs ? 44 : 28;

        for (const n of nodes.values()) {
            const cw = measureTextWidth(n.label, 14, 8.5);
            n.w = Math.max(88, Math.min(240, Math.ceil(cw + 36)));
            if (n.shape === 'diamond') n.h = 56;
            else if (n.shape === 'cylinder') n.h = 50;
            else if (n.shape === 'circle' || n.shape === 'doublecircle') {
                const d = Math.max(52, Math.min(96, n.w * 0.72));
                n.w = d;
                n.h = d;
            } else {
                n.h = nodeH;
            }
        }

        let maxW = 0;
        let maxH = 0;
        if (!isHorizontal) {
            const layerWidths = orderedLayers.map(l => l.reduce((s, n) => s + n.w, 0) + Math.max(0, l.length - 1) * gapX);
            const totalW = Math.max(...layerWidths, 240);
            let y = pad;
            for (let li = 0; li < orderedLayers.length; li++) {
                const l = orderedLayers[li];
                const lw = layerWidths[li];
                let x = pad + (totalW - lw) / 2;
                let rowH = 0;
                for (const n of l) {
                    n.x = x;
                    n.y = y;
                    x += n.w + gapX;
                    rowH = Math.max(rowH, n.h);
                }
                y += rowH + gapY;
            }
            maxW = totalW + pad * 2;
            maxH = y - gapY + pad;
        } else {
            const layerHeights = orderedLayers.map(l => l.reduce((s, n) => s + n.h, 0) + Math.max(0, l.length - 1) * gapY);
            const totalH = Math.max(...layerHeights, 140);
            let x = pad;
            for (let li = 0; li < orderedLayers.length; li++) {
                const l = orderedLayers[li];
                const lh = layerHeights[li];
                let y = pad + (totalH - lh) / 2;
                let colW = 0;
                for (const n of l) {
                    n.x = x;
                    n.y = y;
                    y += n.h + gapY;
                    colW = Math.max(colW, n.w);
                }
                x += colW + gapX;
            }
            maxW = x - gapX + pad;
            maxH = totalH + pad * 2;
        }

        const svgParts = [
            `<svg class="carbon-mermaid-svg" viewBox="0 0 ${Math.ceil(maxW)} ${Math.ceil(maxH)}" width="${Math.ceil(maxW)}" height="${Math.ceil(maxH)}" xmlns="http://www.w3.org/2000/svg">`,
            `<defs><marker id="cm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" class="cm-arrow-head"/></marker></defs>`
        ];

        // Subgraphs rendered behind edges and nodes
        for (const sg of subgraphs) {
            const members = [...sg.nodeIds].map(id => nodes.get(id)).filter(Boolean);
            if (members.length === 0) continue;
            const minX = Math.min(...members.map(n => n.x)) - 18;
            const minY = Math.min(...members.map(n => n.y)) - 30;
            const maxX = Math.max(...members.map(n => n.x + n.w)) + 18;
            const maxY = Math.max(...members.map(n => n.y + n.h)) + 16;
            const sgW = Math.max(110, maxX - minX);
            const sgH = Math.max(70, maxY - minY);
            svgParts.push(`<g class="cm-subgraph-group">`);
            svgParts.push(`<rect x="${minX}" y="${minY}" width="${sgW}" height="${sgH}" rx="8" class="cm-subgraph"/>`);
            svgParts.push(`<text x="${minX + 12}" y="${minY + 19}" class="cm-subgraph-title">${esc(sg.title)}</text>`);
            svgParts.push(`</g>`);
        }

        // Draw edges (aware of BT/RL and back-edges)
        for (const e of edges) {
            const a = nodes.get(e.from);
            const b = nodes.get(e.to);
            if (!a || !b) continue;
            let x1, y1, x2, y2, pathD, lx, ly;
            if (a === b) {
                x1 = a.x + a.w;
                y1 = a.y + a.h * 0.3;
                x2 = a.x + a.w;
                y2 = a.y + a.h * 0.7;
                pathD = `M ${x1} ${y1} C ${x1 + 36} ${y1 - 12}, ${x2 + 36} ${y2 + 12}, ${x2} ${y2}`;
                lx = x1 + 32;
                ly = (y1 + y2) / 2;
            } else if (!isHorizontal) {
                const goesDown = b.y >= a.y;
                x1 = a.x + a.w / 2;
                y1 = goesDown ? a.y + a.h : a.y;
                x2 = b.x + b.w / 2;
                y2 = goesDown ? b.y : b.y + b.h;
                const midY = (y1 + y2) / 2;
                pathD = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
                lx = (x1 + x2) / 2;
                ly = midY;
            } else {
                const goesRight = b.x >= a.x;
                x1 = goesRight ? a.x + a.w : a.x;
                y1 = a.y + a.h / 2;
                x2 = goesRight ? b.x : b.x + b.w;
                y2 = b.y + b.h / 2;
                const midX = (x1 + x2) / 2;
                pathD = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
                lx = midX;
                ly = (y1 + y2) / 2 - 6;
            }
            const dashAttr = e.dashed ? ' stroke-dasharray="5,4"' : '';
            const strokeW = e.thick ? '2.6' : '1.6';
            const markerAttr = e.noArrow ? '' : ' marker-end="url(#cm-arrow)"';
            svgParts.push(`<path d="${pathD}" class="cm-edge" stroke-width="${strokeW}"${dashAttr}${markerAttr} fill="none"/>`);
            if (e.label) {
                const lw = Math.max(26, measureTextWidth(e.label, 12, 7.5) + 14);
                svgParts.push(`<rect x="${lx - lw / 2}" y="${ly - 10}" width="${lw}" height="20" rx="4" class="cm-edge-label-bg"/>`);
                svgParts.push(`<text x="${lx}" y="${ly + 4}" text-anchor="middle" class="cm-edge-label">${esc(e.label)}</text>`);
            }
        }

        // Draw nodes
        for (const n of nodes.values()) {
            const cx = n.x + n.w / 2;
            const cy = n.y + n.h / 2;
            if (n.shape === 'diamond') {
                const pts = `${cx},${n.y} ${n.x + n.w},${cy} ${cx},${n.y + n.h} ${n.x},${cy}`;
                svgParts.push(`<polygon points="${pts}" class="cm-node cm-node-diamond"/>`);
            } else if (n.shape === 'circle' || n.shape === 'doublecircle') {
                const r = Math.min(n.w, n.h) / 2;
                svgParts.push(`<circle cx="${cx}" cy="${cy}" r="${r}" class="cm-node"/>`);
                if (n.shape === 'doublecircle') {
                    svgParts.push(`<circle cx="${cx}" cy="${cy}" r="${Math.max(8, r - 4.5)}" class="cm-node"/>`);
                }
            } else if (n.shape === 'cylinder') {
                const ry = 7;
                const x = n.x;
                const y = n.y + ry;
                const h = n.h - ry * 2;
                const w = n.w;
                svgParts.push(`<path d="M ${x} ${y} L ${x} ${y + h} A ${w / 2} ${ry} 0 0 0 ${x + w} ${y + h} L ${x + w} ${y} A ${w / 2} ${ry} 0 0 1 ${x} ${y} Z" class="cm-node"/>`);
                svgParts.push(`<ellipse cx="${cx}" cy="${y}" rx="${w / 2}" ry="${ry}" class="cm-node"/>`);
            } else if (n.shape === 'subroutine') {
                svgParts.push(`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="4" class="cm-node"/>`);
                svgParts.push(`<line x1="${n.x + 8}" y1="${n.y}" x2="${n.x + 8}" y2="${n.y + n.h}" class="cm-node-inner-line"/>`);
                svgParts.push(`<line x1="${n.x + n.w - 8}" y1="${n.y}" x2="${n.x + n.w - 8}" y2="${n.y + n.h}" class="cm-node-inner-line"/>`);
            } else if (n.shape === 'hexagon') {
                const inset = 12;
                const pts = `${n.x + inset},${n.y} ${n.x + n.w - inset},${n.y} ${n.x + n.w},${cy} ${n.x + n.w - inset},${n.y + n.h} ${n.x + inset},${n.y + n.h} ${n.x},${cy}`;
                svgParts.push(`<polygon points="${pts}" class="cm-node"/>`);
            } else if (n.shape === 'asymmetric') {
                const pts = `${n.x},${n.y} ${n.x + n.w - 10},${n.y} ${n.x + n.w},${cy} ${n.x + n.w - 10},${n.y + n.h} ${n.x},${n.y + n.h} ${n.x + 8},${cy}`;
                svgParts.push(`<polygon points="${pts}" class="cm-node"/>`);
            } else {
                const rx = n.shape === 'stadium' ? n.h / 2 : (n.shape === 'round' ? 10 : 5);
                svgParts.push(`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${rx}" class="cm-node"/>`);
            }
            svgParts.push(`<text x="${cx}" y="${cy + 5}" text-anchor="middle" class="cm-node-text">${esc(n.label)}</text>`);
        }

        svgParts.push('</svg>');
        return svgParts.join('');
    }

    // ==================== Sequence Diagram ====================
    function renderSequence(lines) {
        const actors = [];
        const actorSet = new Set();
        const events = []; // { type: 'msg'|'note'|'frameStart'|'frameElse'|'frameEnd', ... }

        function ensureActor(name) {
            if (!actorSet.has(name)) {
                actorSet.add(name);
                actors.push({ id: name, label: name });
            }
        }

        for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line || line.startsWith('%%') || line === 'autonumber') continue;
            let m;
            if ((m = line.match(/^(?:participant|actor)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+(.+))?$/i))) {
                if (!actorSet.has(m[1])) {
                    actorSet.add(m[1]);
                    actors.push({ id: m[1], label: stripQuotes(m[2] || m[1]) });
                }
            } else if ((m = line.match(/^(loop|alt|opt|par|critical|break)\s*(.*)$/i))) {
                events.push({ type: 'frameStart', kind: m[1].toLowerCase(), label: m[2].trim() });
            } else if ((m = line.match(/^else\s*(.*)$/i))) {
                events.push({ type: 'frameElse', label: m[1].trim() });
            } else if (/^end$/i.test(line)) {
                events.push({ type: 'frameEnd' });
            } else if ((m = line.match(/^Note\s+(left of|right of|over)\s+([^:]+):\s*(.*)$/i))) {
                const targets = m[2].split(',').map(s => s.trim()).filter(Boolean);
                targets.forEach(ensureActor);
                events.push({ type: 'note', pos: m[1].toLowerCase(), actors: targets, text: m[3].trim() });
            } else if ((m = line.match(/^([A-Za-z0-9_.-]+)\s*(-->>|->>|-->|->)\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)$/))) {
                ensureActor(m[1]);
                ensureActor(m[3]);
                events.push({ type: 'msg', from: m[1], to: m[3], dashed: m[2].startsWith('--'), text: m[4].trim() });
            }
        }

        if (actors.length === 0) return null;

        const colW = 165;
        const pad = 32;
        const headerH = 38;
        const rowH = 44;
        const width = pad * 2 + actors.length * colW;

        let cursorY = pad + headerH + 26;
        const frameStack = [];
        const frames = [];
        const positionedEvents = [];

        for (const ev of events) {
            if (ev.type === 'frameStart') {
                frameStack.push({ kind: ev.kind, label: ev.label, startY: cursorY - 10, divides: [] });
                cursorY += 24;
            } else if (ev.type === 'frameElse') {
                if (frameStack.length > 0) {
                    frameStack[frameStack.length - 1].divides.push({ y: cursorY - 6, label: ev.label });
                    cursorY += 20;
                }
            } else if (ev.type === 'frameEnd') {
                if (frameStack.length > 0) {
                    const fr = frameStack.pop();
                    fr.endY = cursorY + 4;
                    frames.push(fr);
                    cursorY += 16;
                }
            } else if (ev.type === 'note') {
                positionedEvents.push({ ...ev, y: cursorY });
                cursorY += rowH;
            } else if (ev.type === 'msg') {
                positionedEvents.push({ ...ev, y: cursorY });
                cursorY += ev.from === ev.to ? rowH + 14 : rowH;
            }
        }

        const height = Math.max(pad * 2 + headerH + 64, cursorY + pad);
        const xOf = new Map();
        actors.forEach((a, idx) => xOf.set(a.id, pad + idx * colW + colW / 2));

        const svg = [
            `<svg class="carbon-mermaid-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">`,
            `<defs><marker id="cm-seq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" class="cm-arrow-head"/></marker></defs>`
        ];

        for (const fr of frames) {
            const fx = pad + 8;
            const fw = width - pad * 2 - 16;
            const fh = Math.max(36, fr.endY - fr.startY);
            const tagText = fr.kind + (fr.label ? `: ${fr.label}` : '');
            const tagW = Math.max(54, measureTextWidth(tagText, 11, 7) + 18);
            svg.push(`<rect x="${fx}" y="${fr.startY}" width="${fw}" height="${fh}" rx="6" class="cm-seq-frame"/>`);
            svg.push(`<rect x="${fx}" y="${fr.startY}" width="${Math.min(fw, tagW)}" height="20" rx="4" class="cm-seq-frame-tag"/>`);
            svg.push(`<text x="${fx + 8}" y="${fr.startY + 14}" class="cm-seq-frame-label">${esc(tagText)}</text>`);
            for (const div of fr.divides) {
                svg.push(`<line x1="${fx}" y1="${div.y}" x2="${fx + fw}" y2="${div.y}" class="cm-seq-frame-div" stroke-dasharray="4,3"/>`);
                if (div.label) {
                    svg.push(`<text x="${fx + 10}" y="${div.y + 14}" class="cm-seq-frame-label">[${esc(div.label)}]</text>`);
                }
            }
        }

        for (const a of actors) {
            const x = xOf.get(a.id);
            svg.push(`<line x1="${x}" y1="${pad + headerH}" x2="${x}" y2="${height - pad}" class="cm-lifeline" stroke-dasharray="4,4"/>`);
            svg.push(`<rect x="${x - 58}" y="${pad}" width="116" height="${headerH}" rx="6" class="cm-node"/>`);
            svg.push(`<text x="${x}" y="${pad + 24}" text-anchor="middle" class="cm-node-text">${esc(a.label)}</text>`);
        }

        for (const ev of positionedEvents) {
            if (ev.type === 'note') {
                const nw = Math.max(88, Math.min(200, measureTextWidth(ev.text, 12, 7.2) + 22));
                const nh = 28;
                let nx;
                if (ev.pos === 'left of') {
                    nx = xOf.get(ev.actors[0]) - nw - 10;
                } else if (ev.pos === 'right of') {
                    nx = xOf.get(ev.actors[0]) + 10;
                } else {
                    const xs = ev.actors.map(id => xOf.get(id));
                    const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
                    nx = mid - nw / 2;
                }
                nx = Math.max(8, Math.min(width - nw - 8, nx));
                svg.push(`<rect x="${nx}" y="${ev.y - 10}" width="${nw}" height="${nh}" rx="4" class="cm-note"/>`);
                svg.push(`<text x="${nx + nw / 2}" y="${ev.y + 8}" text-anchor="middle" class="cm-note-text">${esc(ev.text)}</text>`);
            } else if (ev.type === 'msg') {
                const x1 = xOf.get(ev.from);
                const x2 = xOf.get(ev.to);
                const dash = ev.dashed ? ' stroke-dasharray="5,4"' : '';
                if (ev.from === ev.to) {
                    const loopPath = `M ${x1} ${ev.y} L ${x1 + 38} ${ev.y} L ${x1 + 38} ${ev.y + 24} L ${x1} ${ev.y + 24}`;
                    svg.push(`<path d="${loopPath}" class="cm-edge" stroke-width="1.6"${dash} fill="none" marker-end="url(#cm-seq-arrow)"/>`);
                    svg.push(`<text x="${x1 + 44}" y="${ev.y + 16}" class="cm-edge-label">${esc(ev.text)}</text>`);
                } else {
                    svg.push(`<line x1="${x1}" y1="${ev.y}" x2="${x2}" y2="${ev.y}" class="cm-edge" stroke-width="1.6"${dash} marker-end="url(#cm-seq-arrow)"/>`);
                    svg.push(`<text x="${(x1 + x2) / 2}" y="${ev.y - 7}" text-anchor="middle" class="cm-edge-label">${esc(ev.text)}</text>`);
                }
            }
        }

        svg.push('</svg>');
        return svg.join('');
    }

    // ==================== Pie Chart ====================
    const PIE_COLORS = ['#fb923c', '#3b82f6', '#10b981', '#8b5cf6', '#f43f5e', '#eab308', '#06b6d4', '#ec4899'];

    function renderPie(lines) {
        let title = '';
        let showData = /showData/i.test(lines[0]);
        const slices = [];

        for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line || line.startsWith('%%')) continue;
            if (/^title\s+/i.test(line)) {
                title = line.replace(/^title\s+/i, '').trim();
                continue;
            }
            const m = line.match(/^["'](.+?)["']\s*:\s*([0-9]+(?:\.[0-9]+)?)$/);
            if (m) {
                const val = parseFloat(m[2]);
                if (val > 0) slices.push({ label: m[1], value: val });
            }
        }

        const total = slices.reduce((s, x) => s + x.value, 0);
        if (slices.length === 0 || total <= 0) return null;

        const r = 104;
        const cx = 148;
        const topPad = title ? 46 : 24;
        const cy = topPad + r;
        const legendX = cx + r + 42;
        const maxLabelW = Math.max(...slices.map(s => measureTextWidth(s.label + (showData ? ` (${s.value})` : ' 100%'), 12, 7.5)), 120);
        const width = Math.ceil(legendX + maxLabelW + 44);
        const height = Math.max(cy + r + 28, topPad + slices.length * 28 + 32);

        const svg = [
            `<svg class="carbon-mermaid-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">`
        ];

        if (title) {
            svg.push(`<text x="${width / 2}" y="28" text-anchor="middle" class="cm-diagram-title">${esc(title)}</text>`);
        }

        let angle = -Math.PI / 2;
        slices.forEach((sl, idx) => {
            const color = PIE_COLORS[idx % PIE_COLORS.length];
            const ratio = sl.value / total;
            const sweep = ratio * Math.PI * 2;
            const endAngle = angle + sweep;

            if (slices.length === 1) {
                svg.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" class="cm-pie-slice"/>`);
            } else {
                const x1 = cx + r * Math.cos(angle);
                const y1 = cy + r * Math.sin(angle);
                const x2 = cx + r * Math.cos(endAngle);
                const y2 = cy + r * Math.sin(endAngle);
                const largeArc = sweep > Math.PI ? 1 : 0;
                const d = `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
                svg.push(`<path d="${d}" fill="${color}" class="cm-pie-slice"/>`);
            }

            if (ratio >= 0.06) {
                const mid = angle + sweep / 2;
                const lx = cx + r * 0.62 * Math.cos(mid);
                const ly = cy + r * 0.62 * Math.sin(mid) + 4;
                svg.push(`<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" class="cm-pie-pct">${Math.round(ratio * 100)}%</text>`);
            }

            const ly = topPad + 24 + idx * 28;
            svg.push(`<rect x="${legendX}" y="${ly - 11}" width="13" height="13" rx="3" fill="${color}"/>`);
            const legText = showData
                ? `${sl.label} (${sl.value} · ${Math.round(ratio * 100)}%)`
                : `${sl.label} (${Math.round(ratio * 100)}%)`;
            svg.push(`<text x="${legendX + 20}" y="${ly}" class="cm-legend-text">${esc(legText)}</text>`);
            angle = endAngle;
        });

        svg.push('</svg>');
        return svg.join('');
    }

    // ==================== State Diagram ====================
    function renderStateDiagram(lines) {
        const states = new Map();
        const transitions = [];

        function ensureState(rawToken) {
            const tok = rawToken.trim();
            if (!tok) return null;
            if (!states.has(tok)) {
                states.set(tok, {
                    id: tok,
                    label: tok,
                    desc: '',
                    kind: tok === '[*]' ? 'terminal' : 'state'
                });
            }
            return tok;
        }

        let termSeq = 0;
        for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line || line.startsWith('%%') || /^direction\b/i.test(line) || line === '{' || line === '}') continue;
            let m;
            if ((m = line.match(/^state\s+([A-Za-z0-9_.-]+)\s*<<(choice|fork|join)>>$/i))) {
                const id = ensureState(m[1]);
                states.get(id).kind = m[2].toLowerCase();
            } else if ((m = line.match(/^state\s+"([^"]+)"\s+as\s+([A-Za-z0-9_.-]+)$/i))) {
                const id = ensureState(m[2]);
                states.get(id).label = m[1];
            } else if ((m = line.match(/^(.+?)\s*-->\s*(.+?)(?:\s*:\s*(.*))?$/))) {
                let fromTok = m[1].trim();
                let toTok = m[2].trim();
                if (fromTok === '[*]') {
                    fromTok = `__start_${++termSeq}`;
                    states.set(fromTok, { id: fromTok, label: '', desc: '', kind: 'start' });
                } else {
                    ensureState(fromTok);
                }
                if (toTok === '[*]') {
                    toTok = `__end_${++termSeq}`;
                    states.set(toTok, { id: toTok, label: '', desc: '', kind: 'end' });
                } else {
                    ensureState(toTok);
                }
                transitions.push({ from: fromTok, to: toTok, label: (m[3] || '').trim() });
            } else if ((m = line.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.+)$/))) {
                const id = ensureState(m[1]);
                const st = states.get(id);
                st.desc = st.desc ? `${st.desc} · ${m[2].trim()}` : m[2].trim();
            }
        }

        if (states.size === 0) return null;

        // Topological rank
        const rank = new Map();
        const inDeg = new Map();
        const adj = new Map();
        for (const id of states.keys()) { inDeg.set(id, 0); adj.set(id, []); }
        for (const t of transitions) { adj.get(t.from).push(t.to); inDeg.set(t.to, (inDeg.get(t.to) || 0) + 1); }

        const q = [];
        for (const [id, d] of inDeg.entries()) {
            if (d === 0) { rank.set(id, 0); q.push(id); }
        }
        if (q.length === 0) {
            const first = states.keys().next().value;
            rank.set(first, 0);
            q.push(first);
        }
        let guard = 0;
        while (q.length > 0 && guard++ < 600) {
            const u = q.shift();
            const r = rank.get(u);
            for (const v of adj.get(u) || []) {
                if (!rank.has(v) || (rank.get(v) < r + 1 && r + 1 < states.size + 2)) {
                    rank.set(v, r + 1);
                    q.push(v);
                }
            }
        }
        for (const id of states.keys()) if (!rank.has(id)) rank.set(id, 0);

        const layers = [];
        for (const [id, r] of rank.entries()) {
            if (!layers[r]) layers[r] = [];
            layers[r].push(states.get(id));
        }

        for (const st of states.values()) {
            if (st.kind === 'start' || st.kind === 'end') {
                st.w = 24;
                st.h = 24;
            } else if (st.kind === 'choice') {
                st.w = 34;
                st.h = 34;
            } else {
                const lw = Math.max(measureTextWidth(st.label, 14, 8.5), measureTextWidth(st.desc, 12, 7.2));
                st.w = Math.max(96, Math.min(240, Math.ceil(lw + 32)));
                st.h = st.desc ? 58 : 40;
            }
        }

        const pad = 28;
        const gapX = 52;
        const gapY = 58;
        const layerWidths = layers.filter(Boolean).map(l => l.reduce((s, n) => s + n.w, 0) + Math.max(0, l.length - 1) * gapX);
        const totalW = Math.max(...layerWidths, 220);
        let y = pad;
        for (const l of layers.filter(Boolean)) {
            const lw = l.reduce((s, n) => s + n.w, 0) + Math.max(0, l.length - 1) * gapX;
            let x = pad + (totalW - lw) / 2;
            let rowH = 0;
            for (const st of l) {
                st.x = x;
                st.y = y;
                x += st.w + gapX;
                rowH = Math.max(rowH, st.h);
            }
            y += rowH + gapY;
        }

        const width = Math.ceil(totalW + pad * 2);
        const height = Math.ceil(y - gapY + pad);
        const svg = [
            `<svg class="carbon-mermaid-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">`,
            `<defs><marker id="cm-state-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" class="cm-arrow-head"/></marker></defs>`
        ];

        for (const t of transitions) {
            const a = states.get(t.from);
            const b = states.get(t.to);
            if (!a || !b) continue;
            const goesDown = b.y >= a.y;
            const x1 = a.x + a.w / 2;
            const y1 = goesDown ? a.y + a.h : a.y;
            const x2 = b.x + b.w / 2;
            const y2 = goesDown ? b.y : b.y + b.h;
            const midY = (y1 + y2) / 2;
            const d = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
            svg.push(`<path d="${d}" class="cm-edge" stroke-width="1.6" fill="none" marker-end="url(#cm-state-arrow)"/>`);
            if (t.label) {
                const lw = Math.max(26, measureTextWidth(t.label, 12, 7.5) + 12);
                const lx = (x1 + x2) / 2;
                svg.push(`<rect x="${lx - lw / 2}" y="${midY - 10}" width="${lw}" height="20" rx="4" class="cm-edge-label-bg"/>`);
                svg.push(`<text x="${lx}" y="${midY + 4}" text-anchor="middle" class="cm-edge-label">${esc(t.label)}</text>`);
            }
        }

        for (const st of states.values()) {
            const cx = st.x + st.w / 2;
            const cy = st.y + st.h / 2;
            if (st.kind === 'start') {
                svg.push(`<circle cx="${cx}" cy="${cy}" r="9" class="cm-state-start"/>`);
            } else if (st.kind === 'end') {
                svg.push(`<circle cx="${cx}" cy="${cy}" r="11" class="cm-state-end-outer"/>`);
                svg.push(`<circle cx="${cx}" cy="${cy}" r="6.5" class="cm-state-start"/>`);
            } else if (st.kind === 'choice') {
                const pts = `${cx},${st.y} ${st.x + st.w},${cy} ${cx},${st.y + st.h} ${st.x},${cy}`;
                svg.push(`<polygon points="${pts}" class="cm-node"/>`);
            } else {
                svg.push(`<rect x="${st.x}" y="${st.y}" width="${st.w}" height="${st.h}" rx="10" class="cm-node"/>`);
                if (st.desc) {
                    svg.push(`<text x="${cx}" y="${st.y + 20}" text-anchor="middle" class="cm-class-title">${esc(st.label)}</text>`);
                    svg.push(`<line x1="${st.x}" y1="${st.y + 28}" x2="${st.x + st.w}" y2="${st.y + 28}" class="cm-node-inner-line"/>`);
                    svg.push(`<text x="${cx}" y="${st.y + 45}" text-anchor="middle" class="cm-edge-label">${esc(st.desc)}</text>`);
                } else {
                    svg.push(`<text x="${cx}" y="${cy + 5}" text-anchor="middle" class="cm-node-text">${esc(st.label)}</text>`);
                }
            }
        }

        svg.push('</svg>');
        return svg.join('');
    }

    // ==================== Class Diagram ====================
    function renderClassDiagram(lines) {
        const classes = new Map();
        const relations = [];
        let activeClass = null;

        function ensureClass(name) {
            const clean = String(name || '').trim();
            if (!clean) return null;
            if (!classes.has(clean)) {
                classes.set(clean, { name: clean, stereotype: '', fields: [], methods: [] });
            }
            return classes.get(clean);
        }

        const relRe = /^([A-Za-z0-9_.-]+)\s*(<\|--|--\|>|\*--|--\*|o--|--o|-->|<--|\.\.>|\<\.\.|\.\.\|>|\<\|\.\.|--|\.\.)\s*([A-Za-z0-9_.-]+)(?:\s*:\s*(.*))?$/;

        for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line || line.startsWith('%%')) continue;
            if (activeClass) {
                if (line === '}') {
                    activeClass = null;
                    continue;
                }
                const stereoM = line.match(/^<<(.+)>>$/);
                if (stereoM) {
                    activeClass.stereotype = stereoM[1].trim();
                } else if (/\(.*\)/.test(line)) {
                    activeClass.methods.push(line);
                } else {
                    activeClass.fields.push(line);
                }
                continue;
            }
            let m;
            if ((m = line.match(/^class\s+([A-Za-z0-9_.-]+)\s*\{$/))) {
                activeClass = ensureClass(m[1]);
            } else if ((m = line.match(/^class\s+([A-Za-z0-9_.-]+)$/))) {
                ensureClass(m[1]);
            } else if ((m = line.match(relRe))) {
                ensureClass(m[1]);
                ensureClass(m[3]);
                relations.push({ from: m[1], op: m[2], to: m[3], label: (m[4] || '').trim() });
            } else if ((m = line.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.+)$/))) {
                const cls = ensureClass(m[1]);
                const member = m[2].trim();
                if (/^<<(.+)>>$/.test(member)) {
                    cls.stereotype = member.replace(/^<<|>>$/g, '').trim();
                } else if (/\(.*\)/.test(member)) {
                    cls.methods.push(member);
                } else {
                    cls.fields.push(member);
                }
            }
        }

        if (classes.size === 0) return null;

        // Sizing
        for (const c of classes.values()) {
            const linesAll = [c.name, c.stereotype ? `«${c.stereotype}»` : '', ...c.fields, ...c.methods].filter(Boolean);
            const maxLineW = Math.max(...linesAll.map(t => measureTextWidth(t, 13, 7.8)), 70);
            c.w = Math.max(132, Math.min(280, Math.ceil(maxLineW + 28)));
            c.headerH = c.stereotype ? 44 : 30;
            c.fieldsH = c.fields.length > 0 ? c.fields.length * 19 + 12 : 0;
            c.methodsH = c.methods.length > 0 ? c.methods.length * 19 + 12 : 0;
            c.h = c.headerH + c.fieldsH + c.methodsH;
        }

        // Layer by relations
        const list = [...classes.values()];
        const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(list.length))));
        const pad = 28;
        const gapX = 56;
        const gapY = 58;

        let maxW = 0;
        let curY = pad;
        for (let r = 0; r < list.length; r += cols) {
            const row = list.slice(r, r + cols);
            let curX = pad;
            let rowH = 0;
            for (const c of row) {
                c.x = curX;
                c.y = curY;
                curX += c.w + gapX;
                rowH = Math.max(rowH, c.h);
            }
            maxW = Math.max(maxW, curX - gapX + pad);
            curY += rowH + gapY;
        }
        const height = curY - gapY + pad;
        const width = Math.max(maxW, 240);

        const svg = [
            `<svg class="carbon-mermaid-svg" viewBox="0 0 ${Math.ceil(width)} ${Math.ceil(height)}" width="${Math.ceil(width)}" height="${Math.ceil(height)}" xmlns="http://www.w3.org/2000/svg">`,
            `<defs><marker id="cm-cls-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" class="cm-arrow-head"/></marker></defs>`
        ];

        for (const rel of relations) {
            const a = classes.get(rel.from);
            const b = classes.get(rel.to);
            if (!a || !b) continue;
            const x1 = a.x + a.w / 2;
            const y1 = b.y > a.y + a.h ? a.y + a.h : (b.y + b.h < a.y ? a.y : a.y + a.h / 2);
            const x2 = b.x + b.w / 2;
            const y2 = b.y > a.y + a.h ? b.y : (b.y + b.h < a.y ? b.y + b.h : b.y + b.h / 2);
            const dash = rel.op.includes('..') ? ' stroke-dasharray="5,4"' : '';
            svg.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="cm-edge" stroke-width="1.5"${dash} marker-end="url(#cm-cls-arrow)"/>`);
            if (rel.label) {
                const lx = (x1 + x2) / 2;
                const ly = (y1 + y2) / 2;
                const lw = Math.max(28, measureTextWidth(rel.label, 12, 7.2) + 12);
                svg.push(`<rect x="${lx - lw / 2}" y="${ly - 10}" width="${lw}" height="18" rx="4" class="cm-edge-label-bg"/>`);
                svg.push(`<text x="${lx}" y="${ly + 3}" text-anchor="middle" class="cm-edge-label">${esc(rel.label)}</text>`);
            }
        }

        for (const c of list) {
            svg.push(`<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="6" class="cm-node"/>`);
            const cx = c.x + c.w / 2;
            if (c.stereotype) {
                svg.push(`<text x="${cx}" y="${c.y + 16}" text-anchor="middle" class="cm-edge-label">«${esc(c.stereotype)}»</text>`);
                svg.push(`<text x="${cx}" y="${c.y + 34}" text-anchor="middle" class="cm-class-title">${esc(c.name)}</text>`);
            } else {
                svg.push(`<text x="${cx}" y="${c.y + 20}" text-anchor="middle" class="cm-class-title">${esc(c.name)}</text>`);
            }
            let yOff = c.y + c.headerH;
            if (c.fields.length > 0) {
                svg.push(`<line x1="${c.x}" y1="${yOff}" x2="${c.x + c.w}" y2="${yOff}" class="cm-node-inner-line"/>`);
                c.fields.forEach((f, idx) => {
                    svg.push(`<text x="${c.x + 10}" y="${yOff + 18 + idx * 19}" class="cm-class-member">${esc(f)}</text>`);
                });
                yOff += c.fieldsH;
            }
            if (c.methods.length > 0) {
                svg.push(`<line x1="${c.x}" y1="${yOff}" x2="${c.x + c.w}" y2="${yOff}" class="cm-node-inner-line"/>`);
                c.methods.forEach((m, idx) => {
                    svg.push(`<text x="${c.x + 10}" y="${yOff + 18 + idx * 19}" class="cm-class-member">${esc(m)}</text>`);
                });
            }
        }

        svg.push('</svg>');
        return svg.join('');
    }

    // ==================== Gantt Chart ====================
    function parseGanttDurationDays(token) {
        const m = String(token || '').trim().match(/^(\d+(?:\.\d+)?)\s*(d|h|w|m)?$/i);
        if (!m) return null;
        const val = parseFloat(m[1]);
        const unit = (m[2] || 'd').toLowerCase();
        if (unit === 'w') return val * 7;
        if (unit === 'h') return Math.max(0.25, val / 24);
        if (unit === 'm') return val * 30;
        return val;
    }

    function parseDayNumber(token) {
        const m = String(token || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return null;
        const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        return t / 86400000;
    }

    function renderGantt(lines) {
        let title = '';
        let currentSection = '默认阶段';
        const tasks = [];
        const byId = new Map();
        let autoCursor = 0;

        for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line || line.startsWith('%%') || /^(?:dateFormat|axisFormat|excludes|todayMarker)\b/i.test(line)) continue;
            if (/^title\s+/i.test(line)) {
                title = line.replace(/^title\s+/i, '').trim();
                continue;
            }
            if (/^section\s+/i.test(line)) {
                currentSection = line.replace(/^section\s+/i, '').trim() || currentSection;
                continue;
            }
            const colonIdx = line.indexOf(':');
            if (colonIdx <= 0) continue;
            const taskLabel = line.slice(0, colonIdx).trim();
            const specs = line.slice(colonIdx + 1).split(',').map(s => s.trim()).filter(Boolean);
            let status = 'normal';
            let id = '';
            const rest = [];
            for (const sp of specs) {
                const low = sp.toLowerCase();
                if (['done', 'active', 'crit', 'milestone'].includes(low)) {
                    status = low;
                } else if (!id && !/^after\s+/i.test(sp) && !parseDayNumber(sp) && parseGanttDurationDays(sp) === null) {
                    id = sp;
                } else {
                    rest.push(sp);
                }
            }

            let startVal = autoCursor;
            let durDays = 3;
            if (rest.length >= 1) {
                const first = rest[0];
                const afterM = first.match(/^after\s+([A-Za-z0-9_.-]+)$/i);
                const dNum = parseDayNumber(first);
                const directDur = parseGanttDurationDays(first);
                if (afterM && byId.has(afterM[1])) {
                    startVal = byId.get(afterM[1]).end;
                } else if (dNum !== null) {
                    startVal = dNum;
                } else if (directDur !== null && rest.length === 1) {
                    durDays = directDur;
                }
                if (rest.length >= 2) {
                    const second = rest[1];
                    const endDate = parseDayNumber(second);
                    const sDur = parseGanttDurationDays(second);
                    if (endDate !== null) durDays = Math.max(0.5, endDate - startVal);
                    else if (sDur !== null) durDays = Math.max(0.5, sDur);
                }
            }
            const endVal = startVal + durDays;
            autoCursor = endVal;
            const task = { label: taskLabel, section: currentSection, status, id, start: startVal, end: endVal };
            tasks.push(task);
            if (id) byId.set(id, task);
        }

        if (tasks.length === 0) return null;

        const minStart = Math.min(...tasks.map(t => t.start));
        const maxEnd = Math.max(...tasks.map(t => t.end), minStart + 1);
        const span = Math.max(1, maxEnd - minStart);

        const labelColW = Math.min(200, Math.max(120, Math.max(...tasks.map(t => measureTextWidth(t.label, 12, 7.2) + 22))));
        const chartW = 460;
        const padR = 26;
        const topPad = title ? 54 : 32;
        const rowH = 30;
        const width = labelColW + chartW + padR;
        const height = topPad + tasks.length * rowH + 26;

        const svg = [
            `<svg class="carbon-mermaid-svg" viewBox="0 0 ${Math.ceil(width)} ${Math.ceil(height)}" width="${Math.ceil(width)}" height="${Math.ceil(height)}" xmlns="http://www.w3.org/2000/svg">`
        ];
        if (title) {
            svg.push(`<text x="${width / 2}" y="26" text-anchor="middle" class="cm-diagram-title">${esc(title)}</text>`);
        }

        // Grid columns
        for (let g = 0; g <= 5; g++) {
            const gx = labelColW + (chartW * g) / 5;
            svg.push(`<line x1="${gx.toFixed(1)}" y1="${topPad - 6}" x2="${gx.toFixed(1)}" y2="${height - 16}" class="cm-gantt-grid"/>`);
        }

        tasks.forEach((t, idx) => {
            const ry = topPad + idx * rowH;
            svg.push(`<rect x="8" y="${ry}" width="${width - 16}" height="${rowH - 4}" rx="4" class="cm-gantt-row${idx % 2 === 1 ? ' is-alt' : ''}"/>`);
            svg.push(`<text x="${labelColW - 10}" y="${ry + 18}" text-anchor="end" class="cm-gantt-label">${esc(t.label)}</text>`);
            const bx = labelColW + ((t.start - minStart) / span) * chartW;
            const bw = Math.max(12, ((t.end - t.start) / span) * chartW);
            svg.push(`<rect x="${bx.toFixed(1)}" y="${ry + 4}" width="${bw.toFixed(1)}" height="${rowH - 12}" rx="5" class="cm-gantt-bar cm-gantt-${t.status}"/>`);
        });

        svg.push('</svg>');
        return svg.join('');
    }

    function render(source) {
        const lines = String(source || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        if (lines.length === 0) return null;
        const head = lines[0];
        let m;
        if ((m = head.match(/^(?:flowchart|graph)\s*(TD|TB|LR|RL|BT)?/i))) {
            return renderFlowchart(lines, (m[1] || 'TD').toUpperCase());
        }
        if (/^sequenceDiagram\b/i.test(head)) {
            return renderSequence(lines);
        }
        if (/^pie\b/i.test(head)) {
            return renderPie(lines);
        }
        if (/^stateDiagram(?:-v2)?\b/i.test(head)) {
            return renderStateDiagram(lines);
        }
        if (/^classDiagram\b/i.test(head)) {
            return renderClassDiagram(lines);
        }
        if (/^gantt\b/i.test(head)) {
            return renderGantt(lines);
        }
        return null;
    }

    global.CarbonMermaid = { render };
})(window);
