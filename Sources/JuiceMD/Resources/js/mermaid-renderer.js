// JuiceMD Offline SVG Mermaid Diagram Renderer (Flowchart, Sequence, Pie)
(function (global) {
    'use strict';

    function esc(s) {
        return String(s || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function parseNodeSpec(token) {
        token = token.trim();
        let m;
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\(\((.+)\)\)$/))) return { id: m[1], label: m[2].replace(/^["']|["']$/g, ''), shape: 'circle' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\(\[(.+)\]\)$/))) return { id: m[1], label: m[2].replace(/^["']|["']$/g, ''), shape: 'stadium' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\[(.+)\]$/))) return { id: m[1], label: m[2].replace(/^["']|["']$/g, ''), shape: 'rect' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\((.+)\)$/))) return { id: m[1], label: m[2].replace(/^["']|["']$/g, ''), shape: 'round' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)\{(.+)\}$/))) return { id: m[1], label: m[2].replace(/^["']|["']$/g, ''), shape: 'diamond' };
        if ((m = token.match(/^([A-Za-z0-9_.-]+)$/))) return { id: m[1], label: m[1], shape: 'rect' };
        return null;
    }

    function renderFlowchart(lines, dir) {
        const nodes = new Map();
        const edges = [];

        function upsertNode(spec) {
            if (!spec) return null;
            const prev = nodes.get(spec.id);
            if (!prev) {
                nodes.set(spec.id, { id: spec.id, label: spec.label, shape: spec.shape });
            } else if (spec.label !== spec.id) {
                prev.label = spec.label;
                prev.shape = spec.shape;
            }
            return spec.id;
        }

        const edgeRegex = /^(.+?)\s*(-->|---|-\.->|==>|--\s+([^->]+?)\s+-->)\s*(?:\|([^|]+)\|)?\s*(.+)$/;
        for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim().replace(/;$/, '');
            if (!line || line.startsWith('%%') || line.startsWith('subgraph') || line === 'end' || line.startsWith('style ') || line.startsWith('classDef ')) continue;
            const m = line.match(edgeRegex);
            if (m) {
                const fromSpec = parseNodeSpec(m[1]);
                const toSpec = parseNodeSpec(m[5]);
                if (fromSpec && toSpec) {
                    const fromId = upsertNode(fromSpec);
                    const toId = upsertNode(toSpec);
                    const arrow = m[2];
                    const label = (m[3] || m[4] || '').trim();
                    const dashed = arrow.includes('.');
                    const thick = arrow.includes('=');
                    const noArrow = arrow === '---';
                    edges.push({ from: fromId, to: toId, label, dashed, thick, noArrow });
                }
            } else {
                const spec = parseNodeSpec(line);
                if (spec) upsertNode(spec);
            }
        }

        if (nodes.size === 0) return null;

        // Topological layering (BFS from roots)
        const inDeg = new Map();
        const adj = new Map();
        for (const id of nodes.keys()) {
            inDeg.set(id, 0);
            adj.set(id, []);
        }
        for (const e of edges) {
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
        while (queue.length > 0 && guard < 500) {
            guard++;
            const u = queue.shift();
            const r = rank.get(u);
            for (const v of adj.get(u) || []) {
                if (!rank.has(v) || rank.get(v) < r + 1) {
                    if ((rank.get(v) || 0) < nodes.size) {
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

        const isHorizontal = dir === 'LR' || dir === 'RL';
        const nodeH = 42;
        const gapX = isHorizontal ? 76 : 44;
        const gapY = isHorizontal ? 38 : 62;
        const pad = 28;

        for (const n of nodes.values()) {
            const charW = [...n.label].reduce((acc, ch) => acc + (/[\u4e00-\u9fff]/.test(ch) ? 14 : 8.5), 0);
            n.w = Math.max(88, Math.min(220, Math.ceil(charW + 34)));
            n.h = n.shape === 'diamond' ? 54 : nodeH;
        }

        let maxW = 0;
        let maxH = 0;
        if (!isHorizontal) {
            const layerWidths = layers.map(l => l.reduce((s, n) => s + n.w, 0) + Math.max(0, l.length - 1) * gapX);
            const totalW = Math.max(...layerWidths, 240);
            let y = pad;
            for (let li = 0; li < layers.length; li++) {
                const l = layers[li];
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
            const layerHeights = layers.map(l => l.reduce((s, n) => s + n.h, 0) + Math.max(0, l.length - 1) * gapY);
            const totalH = Math.max(...layerHeights, 140);
            let x = pad;
            for (let li = 0; li < layers.length; li++) {
                const l = layers[li];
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

        // Draw edges
        for (const e of edges) {
            const a = nodes.get(e.from);
            const b = nodes.get(e.to);
            if (!a || !b) continue;
            let x1, y1, x2, y2, pathD, lx, ly;
            if (!isHorizontal) {
                x1 = a.x + a.w / 2;
                y1 = a.y + a.h;
                x2 = b.x + b.w / 2;
                y2 = b.y;
                const midY = (y1 + y2) / 2;
                pathD = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
                lx = (x1 + x2) / 2;
                ly = midY;
            } else {
                x1 = a.x + a.w;
                y1 = a.y + a.h / 2;
                x2 = b.x;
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
                const lw = Math.max(26, e.label.length * 8 + 12);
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
            } else if (n.shape === 'circle') {
                const r = Math.min(n.w, n.h) / 2 + 4;
                svgParts.push(`<circle cx="${cx}" cy="${cy}" r="${r}" class="cm-node"/>`);
            } else {
                const rx = n.shape === 'stadium' ? n.h / 2 : (n.shape === 'round' ? 10 : 5);
                svgParts.push(`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${rx}" class="cm-node"/>`);
            }
            svgParts.push(`<text x="${cx}" y="${cy + 5}" text-anchor="middle" class="cm-node-text">${esc(n.label)}</text>`);
        }

        svgParts.push('</svg>');
        return svgParts.join('');
    }

    function renderSequence(lines) {
        const actors = [];
        const actorSet = new Set();
        const messages = [];

        function ensureActor(name) {
            if (!actorSet.has(name)) {
                actorSet.add(name);
                actors.push({ id: name, label: name });
            }
        }

        for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line || line.startsWith('%%')) continue;
            let m;
            if ((m = line.match(/^(?:participant|actor)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+(.+))?$/))) {
                if (!actorSet.has(m[1])) {
                    actorSet.add(m[1]);
                    actors.push({ id: m[1], label: (m[2] || m[1]).trim() });
                }
            } else if ((m = line.match(/^([A-Za-z0-9_.-]+)\s*(-->>|->>|-->|->)\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)$/))) {
                ensureActor(m[1]);
                ensureActor(m[3]);
                messages.push({ from: m[1], to: m[3], dashed: m[2].startsWith('--'), text: m[4].trim() });
            }
        }

        if (actors.length === 0) return null;

        const colW = 160;
        const pad = 28;
        const headerH = 38;
        const rowH = 44;
        const width = pad * 2 + actors.length * colW;
        const height = pad * 2 + headerH + Math.max(1, messages.length) * rowH + 24;

        const xOf = new Map();
        actors.forEach((a, idx) => xOf.set(a.id, pad + idx * colW + colW / 2));

        const svg = [
            `<svg class="carbon-mermaid-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">`,
            `<defs><marker id="cm-seq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" class="cm-arrow-head"/></marker></defs>`
        ];

        for (const a of actors) {
            const x = xOf.get(a.id);
            svg.push(`<line x1="${x}" y1="${pad + headerH}" x2="${x}" y2="${height - pad}" class="cm-lifeline" stroke-dasharray="4,4"/>`);
            svg.push(`<rect x="${x - 56}" y="${pad}" width="112" height="${headerH}" rx="6" class="cm-node"/>`);
            svg.push(`<text x="${x}" y="${pad + 24}" text-anchor="middle" class="cm-node-text">${esc(a.label)}</text>`);
        }

        messages.forEach((msg, idx) => {
            const y = pad + headerH + 28 + idx * rowH;
            const x1 = xOf.get(msg.from);
            const x2 = xOf.get(msg.to);
            const dash = msg.dashed ? ' stroke-dasharray="5,4"' : '';
            svg.push(`<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" class="cm-edge" stroke-width="1.6"${dash} marker-end="url(#cm-seq-arrow)"/>`);
            svg.push(`<text x="${(x1 + x2) / 2}" y="${y - 7}" text-anchor="middle" class="cm-edge-label">${esc(msg.text)}</text>`);
        });

        svg.push('</svg>');
        return svg.join('');
    }

    function render(source) {
        const lines = (source || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        if (lines.length === 0) return null;
        const head = lines[0];
        let m;
        if ((m = head.match(/^(?:flowchart|graph)\s*(TD|TB|LR|RL|BT)?/i))) {
            return renderFlowchart(lines, (m[1] || 'TD').toUpperCase());
        }
        if (/^sequenceDiagram\b/i.test(head)) {
            return renderSequence(lines);
        }
        return null;
    }

    global.CarbonMermaid = { render };
})(window);
