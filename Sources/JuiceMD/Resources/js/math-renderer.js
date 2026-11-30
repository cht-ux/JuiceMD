// JuiceMD Offline LaTeX-to-HTML Math Renderer
(function (global) {
    'use strict';

    function esc(s) {
        return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    const SYMBOLS = {
        // Greek lowercase
        alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε',
        zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
        lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ',
        varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'ϕ',
        varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
        // Greek uppercase
        Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
        Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
        // Binary ops & relations
        pm: '±', mp: '∓', times: '×', div: '÷', cdot: '·', ast: '∗', star: '⋆',
        circ: '∘', bullet: '•', oplus: '⊕', otimes: '⊗', odot: '⊙',
        leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠',
        approx: '≈', equiv: '≡', sim: '∼', simeq: '≃', cong: '≅', propto: '∝',
        ll: '≪', gg: '≫', prec: '≺', succ: '≻',
        subset: '⊂', supset: '⊃', subseteq: '⊆', supseteq: '⊇',
        in: '∈', notin: '∉', ni: '∋', cup: '∪', cap: '∩', setminus: '∖',
        emptyset: '∅', varnothing: '∅',
        // Logic & arrows
        forall: '∀', exists: '∃', nexists: '∄', neg: '¬', lnot: '¬',
        land: '∧', wedge: '∧', lor: '∨', vee: '∨', top: '⊤', bot: '⊥',
        implies: '⟹', iff: '⟺', therefore: '∴', because: '∵',
        to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔',
        Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔',
        mapsto: '↦', longrightarrow: '⟶', longleftarrow: '⟵',
        uparrow: '↑', downarrow: '↓', nearrow: '↗', searrow: '↘',
        // Misc symbols
        infty: '∞', partial: '∂', nabla: '∇', hbar: 'ℏ', ell: 'ℓ',
        Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ', wp: '℘',
        angle: '∠', perp: '⊥', parallel: '∥', triangle: '△',
        ldots: '…', dots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱',
        prime: '′', degree: '°', checkmark: '✓',
        langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉',
        mid: '∣', Vert: '‖', vert: '|',
        // Spacing
        ',': '\u2009', ';': '\u2004', ':': '\u2005', '!': '', ' ': '\u00A0',
        quad: '\u2001', qquad: '\u2001\u2001',
        // Escaped punctuation
        '{': '{', '}': '}', '%': '%', '&': '&', '#': '#', '_': '_', '$': '$'
    };

    const BIG_OPS = {
        sum: '∑', prod: '∏', coprod: '∐',
        int: '∫', iint: '∬', iiint: '∭', oint: '∮',
        bigcup: '⋃', bigcap: '⋂', bigoplus: '⨁', bigotimes: '⨂',
        bigvee: '⋁', bigwedge: '⋀', lim: 'lim', sup: 'sup', inf: 'inf',
        max: 'max', min: 'min', argmax: 'arg max', argmin: 'arg min'
    };

    const FUNCS = new Set([
        'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
        'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp', 'det', 'dim', 'ker',
        'gcd', 'lcm', 'hom', 'deg', 'Pr', 'mod', 'bmod', 'pmod', 'arg'
    ]);

    const BLACKBOARD = {
        R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', H: 'ℍ', P: 'ℙ', E: '𝔼', F: '𝔽', K: '𝕂', '1': '𝟙'
    };

    function tokenize(input) {
        const tokens = [];
        let i = 0;
        const n = input.length;
        while (i < n) {
            const ch = input[i];
            if (/\s/.test(ch)) {
                i++;
                continue;
            }
            if (ch === '\\') {
                if (i + 1 < n && input[i + 1] === '\\') {
                    tokens.push({ type: 'newline', value: '\\\\' });
                    i += 2;
                    continue;
                }
                let j = i + 1;
                if (j < n && /[A-Za-z]/.test(input[j])) {
                    while (j < n && /[A-Za-z]/.test(input[j])) j++;
                    tokens.push({ type: 'cmd', value: input.slice(i + 1, j) });
                    i = j;
                } else if (j < n) {
                    tokens.push({ type: 'cmd', value: input[j] });
                    i = j + 1;
                } else {
                    i++;
                }
                continue;
            }
            if (ch === '{' || ch === '}' || ch === '^' || ch === '_' || ch === '&') {
                tokens.push({ type: ch, value: ch });
                i++;
                continue;
            }
            tokens.push({ type: 'char', value: ch });
            i++;
        }
        return tokens;
    }

    function render(tex, displayMode) {
        try {
            const tokens = tokenize((tex || '').trim());
            let pos = 0;

            function peek() { return tokens[pos]; }
            function next() { return tokens[pos++]; }

            function readGroupText() {
                if (!peek()) return '';
                if (peek().type === '{') {
                    next();
                    let s = '';
                    let depth = 1;
                    while (pos < tokens.length && depth > 0) {
                        const t = next();
                        if (t.type === '{') { depth++; s += '{'; }
                        else if (t.type === '}') { depth--; if (depth > 0) s += '}'; }
                        else if (t.type === 'cmd') s += (SYMBOLS[t.value] || t.value);
                        else s += t.value;
                    }
                    return s;
                }
                const t = next();
                return t ? t.value : '';
            }

            function parseAtom() {
                const t = peek();
                if (!t) return '';
                if (t.type === '{') {
                    next();
                    const inner = parseSeq('}');
                    if (peek() && peek().type === '}') next();
                    return '<span class="m-group">' + inner + '</span>';
                }
                if (t.type === 'cmd') {
                    next();
                    const cmd = t.value;
                    if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
                        const num = parseAtom();
                        const den = parseAtom();
                        return '<span class="m-frac"><span class="m-num">' + num + '</span><span class="m-den">' + den + '</span></span>';
                    }
                    if (cmd === 'sqrt') {
                        let rootIdx = '';
                        if (peek() && peek().type === 'char' && peek().value === '[') {
                            next();
                            let idxHtml = '';
                            while (peek() && !(peek().type === 'char' && peek().value === ']')) {
                                idxHtml += parseAtom();
                            }
                            if (peek()) next();
                            rootIdx = '<sup class="m-root-idx">' + idxHtml + '</sup>';
                        }
                        const body = parseAtom();
                        return '<span class="m-sqrt">' + rootIdx + '<span class="m-radical">√</span><span class="m-sqrt-body">' + body + '</span></span>';
                    }
                    if (cmd === 'text' || cmd === 'textrm' || cmd === 'mbox') {
                        return '<span class="m-text">' + esc(readGroupText()) + '</span>';
                    }
                    if (cmd === 'mathrm' || cmd === 'operatorname') {
                        return '<span class="m-rm">' + parseAtom() + '</span>';
                    }
                    if (cmd === 'mathbf' || cmd === 'boldsymbol' || cmd === 'bm') {
                        return '<span class="m-bf">' + parseAtom() + '</span>';
                    }
                    if (cmd === 'mathit') {
                        return '<span class="m-it">' + parseAtom() + '</span>';
                    }
                    if (cmd === 'mathcal') {
                        return '<span class="m-cal">' + parseAtom() + '</span>';
                    }
                    if (cmd === 'mathbb') {
                        const txt = readGroupText();
                        const mapped = txt.split('').map(c => BLACKBOARD[c] || c).join('');
                        return '<span class="m-bb">' + esc(mapped) + '</span>';
                    }
                    if (cmd === 'hat' || cmd === 'widehat') {
                        return '<span class="m-accent"><span class="m-accent-mark">ˆ</span>' + parseAtom() + '</span>';
                    }
                    if (cmd === 'bar' || cmd === 'overline') {
                        return '<span class="m-overline">' + parseAtom() + '</span>';
                    }
                    if (cmd === 'underline') {
                        return '<span class="m-underline">' + parseAtom() + '</span>';
                    }
                    if (cmd === 'vec') {
                        return '<span class="m-accent"><span class="m-accent-mark">→</span>' + parseAtom() + '</span>';
                    }
                    if (cmd === 'tilde' || cmd === 'widetilde') {
                        return '<span class="m-accent"><span class="m-accent-mark">˜</span>' + parseAtom() + '</span>';
                    }
                    if (cmd === 'dot') {
                        return '<span class="m-accent"><span class="m-accent-mark">˙</span>' + parseAtom() + '</span>';
                    }
                    if (cmd === 'ddot') {
                        return '<span class="m-accent"><span class="m-accent-mark">¨</span>' + parseAtom() + '</span>';
                    }
                    if (cmd === 'left' || cmd === 'right' || cmd === 'big' || cmd === 'Big' || cmd === 'bigg') {
                        const d = next();
                        if (!d || (d.type === 'char' && d.value === '.')) return '';
                        const sym = d.type === 'cmd' ? (SYMBOLS[d.value] || d.value) : d.value;
                        return '<span class="m-delim">' + esc(sym) + '</span>';
                    }
                    if (cmd === 'begin') {
                        const env = readGroupText();
                        return parseEnv(env);
                    }
                    if (cmd === 'binom' || cmd === 'dbinom') {
                        const a = parseAtom();
                        const b = parseAtom();
                        return '<span class="m-delim">(</span><span class="m-binom"><span class="m-binom-top">' + a + '</span><span class="m-binom-bot">' + b + '</span></span><span class="m-delim">)</span>';
                    }
                    if (BIG_OPS[cmd]) {
                        return { bigOp: BIG_OPS[cmd], isWord: /^[a-z]/.test(BIG_OPS[cmd]) };
                    }
                    if (FUNCS.has(cmd)) {
                        return '<span class="m-func">' + esc(cmd) + '</span>';
                    }
                    if (SYMBOLS[cmd] !== undefined) {
                        const s = SYMBOLS[cmd];
                        const isRel = /[=<>≤≥≠≈≡∼∈∉⊂⊃⊆⊇→←↔⇒⇐⇔↦±×÷·]/.test(s);
                        return isRel ? '<span class="m-op">' + esc(s) + '</span>' : '<span class="m-sym">' + esc(s) + '</span>';
                    }
                    return '<span class="m-rm">' + esc(cmd) + '</span>';
                }
                if (t.type === 'char') {
                    next();
                    const ch = t.value;
                    if (/[A-Za-z]/.test(ch)) return '<var class="m-var">' + esc(ch) + '</var>';
                    if (/[0-9]/.test(ch)) return '<span class="m-num-lit">' + esc(ch) + '</span>';
                    if (/[+\-=<>]/.test(ch)) return '<span class="m-op">' + (ch === '-' ? '−' : esc(ch)) + '</span>';
                    return '<span class="m-punct">' + esc(ch) + '</span>';
                }
                next();
                return '';
            }

            function parseEnv(env) {
                const rows = [];
                let currentRow = [];
                let currentCell = '';
                while (pos < tokens.length) {
                    const t = peek();
                    if (t.type === 'cmd' && t.value === 'end') {
                        next();
                        readGroupText();
                        break;
                    }
                    if (t.type === '&') {
                        next();
                        currentRow.push(currentCell);
                        currentCell = '';
                        continue;
                    }
                    if (t.type === 'newline') {
                        next();
                        currentRow.push(currentCell);
                        rows.push(currentRow);
                        currentRow = [];
                        currentCell = '';
                        continue;
                    }
                    currentCell += parseElement();
                }
                if (currentCell || currentRow.length > 0) {
                    currentRow.push(currentCell);
                    rows.push(currentRow);
                }
                const tableHtml = '<span class="m-matrix-grid">' + rows.map(r =>
                    '<span class="m-matrix-row">' + r.map(c => '<span class="m-matrix-cell">' + c + '</span>').join('') + '</span>'
                ).join('') + '</span>';

                if (env === 'pmatrix') return '<span class="m-matrix m-pmatrix">' + tableHtml + '</span>';
                if (env === 'bmatrix') return '<span class="m-matrix m-bmatrix">' + tableHtml + '</span>';
                if (env === 'Bmatrix') return '<span class="m-matrix m-Bmatrix">' + tableHtml + '</span>';
                if (env === 'vmatrix') return '<span class="m-matrix m-vmatrix">' + tableHtml + '</span>';
                if (env === 'cases') return '<span class="m-matrix m-cases">' + tableHtml + '</span>';
                return '<span class="m-matrix m-aligned">' + tableHtml + '</span>';
            }

            function parseElement() {
                const atom = parseAtom();
                let sup = null;
                let sub = null;
                while (peek() && (peek().type === '^' || peek().type === '_')) {
                    const kind = next().type;
                    const scriptAtom = parseAtom();
                    const html = typeof scriptAtom === 'string' ? scriptAtom : '<span class="m-bigop">' + esc(scriptAtom.bigOp) + '</span>';
                    if (kind === '^') sup = html;
                    else sub = html;
                }
                if (atom && typeof atom === 'object' && atom.bigOp) {
                    const cls = atom.isWord ? 'm-bigop-word' : 'm-bigop-sym';
                    if (displayMode && (sup || sub)) {
                        return '<span class="m-limits">' +
                            '<span class="m-lim-sup">' + (sup || '&nbsp;') + '</span>' +
                            '<span class="' + cls + '">' + esc(atom.bigOp) + '</span>' +
                            '<span class="m-lim-sub">' + (sub || '&nbsp;') + '</span>' +
                            '</span>';
                    }
                    let out = '<span class="' + cls + '">' + esc(atom.bigOp) + '</span>';
                    if (sup && sub) out += '<span class="m-subsup"><sup class="m-sup">' + sup + '</sup><sub class="m-sub">' + sub + '</sub></span>';
                    else if (sup) out += '<sup class="m-sup">' + sup + '</sup>';
                    else if (sub) out += '<sub class="m-sub">' + sub + '</sub>';
                    return out;
                }
                let base = typeof atom === 'string' ? atom : '';
                if (sup && sub) {
                    return base + '<span class="m-subsup"><sup class="m-sup">' + sup + '</sup><sub class="m-sub">' + sub + '</sub></span>';
                }
                if (sup) return base + '<sup class="m-sup">' + sup + '</sup>';
                if (sub) return base + '<sub class="m-sub">' + sub + '</sub>';
                return base;
            }

            function parseSeq(stopType) {
                let html = '';
                while (pos < tokens.length) {
                    const t = peek();
                    if (stopType && t.type === stopType) break;
                    if (t.type === 'newline') {
                        next();
                        html += '<br>';
                        continue;
                    }
                    if (t.type === '&') {
                        next();
                        html += '<span class="m-align-gap"></span>';
                        continue;
                    }
                    html += parseElement();
                }
                return html;
            }

            const rendered = parseSeq(null);
            return '<span class="carbon-math ' + (displayMode ? 'carbon-math-display' : 'carbon-math-inline') + '">' + rendered + '</span>';
        } catch (err) {
            return '<code class="carbon-math-error">' + esc(tex || '') + '</code>';
        }
    }

    global.CarbonMath = { render };
})(window);
