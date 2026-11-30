// JuiceMD Lightweight Zero-Dependency Syntax Highlighter
(function (global) {
    'use strict';

    function escapeHtml(str) {
        return str
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    const LANG_ALIASES = {
        js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
        ts: 'typescript', tsx: 'typescript',
        py: 'python', py3: 'python',
        sh: 'bash', zsh: 'bash', shell: 'bash', console: 'bash',
        rb: 'ruby',
        rs: 'rust',
        cpp: 'c', 'c++': 'c', cc: 'c', h: 'c', hpp: 'c', objc: 'c', 'objective-c': 'c',
        kt: 'java', kotlin: 'java',
        xml: 'html', svg: 'html', vue: 'html',
        scss: 'css', less: 'css',
        yml: 'yaml',
        md: 'markdown',
        patch: 'diff'
    };

    const KEYWORDS = {
        swift: new Set([
            'import', 'class', 'struct', 'enum', 'protocol', 'extension', 'func', 'var', 'let',
            'if', 'else', 'guard', 'switch', 'case', 'default', 'for', 'in', 'while', 'repeat',
            'return', 'break', 'continue', 'throw', 'throws', 'rethrows', 'try', 'catch', 'do',
            'defer', 'async', 'await', 'actor', 'nonisolated', 'isolated', 'public', 'private',
            'fileprivate', 'internal', 'open', 'static', 'final', 'override', 'mutating',
            'nonmutating', 'lazy', 'weak', 'unowned', 'init', 'deinit', 'subscript', 'typealias',
            'associatedtype', 'where', 'as', 'is', 'self', 'Self', 'super', 'nil', 'true', 'false',
            'some', 'any', 'inout', 'convenience', 'required', 'optional', 'indirect', 'consuming'
        ]),
        javascript: new Set([
            'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do',
            'switch', 'case', 'default', 'break', 'continue', 'try', 'catch', 'finally', 'throw',
            'new', 'delete', 'typeof', 'instanceof', 'in', 'of', 'void', 'this', 'super', 'class',
            'extends', 'static', 'get', 'set', 'import', 'export', 'from', 'as', 'async', 'await',
            'yield', 'true', 'false', 'null', 'undefined', 'NaN', 'Infinity', 'debugger'
        ]),
        typescript: new Set([
            'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do',
            'switch', 'case', 'default', 'break', 'continue', 'try', 'catch', 'finally', 'throw',
            'new', 'delete', 'typeof', 'instanceof', 'in', 'of', 'void', 'this', 'super', 'class',
            'extends', 'implements', 'interface', 'type', 'enum', 'namespace', 'declare', 'readonly',
            'abstract', 'private', 'protected', 'public', 'static', 'get', 'set', 'import', 'export',
            'from', 'as', 'async', 'await', 'yield', 'keyof', 'infer', 'never', 'unknown', 'any',
            'string', 'number', 'boolean', 'symbol', 'bigint', 'object', 'true', 'false', 'null', 'undefined'
        ]),
        python: new Set([
            'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'in', 'while', 'break',
            'continue', 'pass', 'try', 'except', 'finally', 'raise', 'with', 'as', 'import',
            'from', 'yield', 'lambda', 'global', 'nonlocal', 'assert', 'del', 'and', 'or', 'not',
            'is', 'async', 'await', 'match', 'case', 'True', 'False', 'None', 'self', 'cls'
        ]),
        rust: new Set([
            'fn', 'let', 'mut', 'const', 'static', 'struct', 'enum', 'trait', 'impl', 'for', 'in',
            'while', 'loop', 'if', 'else', 'match', 'return', 'break', 'continue', 'pub', 'crate',
            'mod', 'use', 'as', 'where', 'type', 'unsafe', 'async', 'await', 'move', 'ref', 'self',
            'Self', 'super', 'extern', 'dyn', 'true', 'false', 'Some', 'None', 'Ok', 'Err'
        ]),
        go: new Set([
            'package', 'import', 'func', 'var', 'const', 'type', 'struct', 'interface', 'map',
            'chan', 'if', 'else', 'for', 'range', 'switch', 'case', 'default', 'select', 'go',
            'defer', 'return', 'break', 'continue', 'fallthrough', 'goto', 'true', 'false', 'nil', 'iota'
        ]),
        c: new Set([
            'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else',
            'enum', 'extern', 'float', 'for', 'goto', 'if', 'inline', 'int', 'long', 'register',
            'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch', 'typedef', 'union',
            'unsigned', 'void', 'volatile', 'while', 'class', 'namespace', 'template', 'typename',
            'public', 'private', 'protected', 'virtual', 'override', 'final', 'new', 'delete',
            'try', 'catch', 'throw', 'nullptr', 'true', 'false', 'bool', 'constexpr', 'using', 'NULL'
        ]),
        java: new Set([
            'package', 'import', 'public', 'private', 'protected', 'class', 'interface', 'enum',
            'extends', 'implements', 'static', 'final', 'abstract', 'synchronized', 'volatile',
            'transient', 'native', 'void', 'boolean', 'byte', 'char', 'short', 'int', 'long',
            'float', 'double', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default',
            'break', 'continue', 'return', 'try', 'catch', 'finally', 'throw', 'throws', 'new',
            'this', 'super', 'instanceof', 'true', 'false', 'null', 'var', 'val', 'fun', 'when', 'object', 'data'
        ]),
        bash: new Set([
            'if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while', 'until',
            'case', 'esac', 'function', 'return', 'local', 'export', 'readonly', 'declare',
            'unset', 'set', 'shift', 'exit', 'echo', 'printf', 'cd', 'pwd', 'ls', 'cp', 'mv',
            'rm', 'mkdir', 'cat', 'grep', 'sed', 'awk', 'find', 'chmod', 'chown', 'sudo', 'true', 'false'
        ]),
        sql: new Set([
            'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE',
            'CREATE', 'TABLE', 'INDEX', 'VIEW', 'DROP', 'ALTER', 'ADD', 'JOIN', 'INNER', 'LEFT',
            'RIGHT', 'OUTER', 'FULL', 'ON', 'AS', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'LIKE',
            'BETWEEN', 'ORDER', 'BY', 'GROUP', 'HAVING', 'LIMIT', 'OFFSET', 'DISTINCT', 'UNION',
            'ALL', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES',
            'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'ASC', 'DESC', 'EXISTS', 'DEFAULT', 'CONSTRAINT'
        ]),
        ruby: new Set([
            'def', 'end', 'class', 'module', 'if', 'elsif', 'else', 'unless', 'case', 'when',
            'while', 'until', 'for', 'in', 'do', 'begin', 'rescue', 'ensure', 'raise', 'return',
            'yield', 'break', 'next', 'require', 'include', 'extend', 'attr_reader', 'attr_writer',
            'attr_accessor', 'true', 'false', 'nil', 'self', 'super', 'and', 'or', 'not'
        ])
    };

    function highlightDiff(code) {
        return code.split('\n').map(line => {
            const esc = escapeHtml(line);
            if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) {
                return '<span class="hl-meta">' + esc + '</span>';
            }
            if (line.startsWith('+')) return '<span class="hl-addition">' + esc + '</span>';
            if (line.startsWith('-')) return '<span class="hl-deletion">' + esc + '</span>';
            return esc;
        }).join('\n');
    }

    function highlightHtml(code) {
        let out = '';
        let i = 0;
        const len = code.length;
        while (i < len) {
            if (code.startsWith('<!--', i)) {
                const end = code.indexOf('-->', i + 4);
                const slice = end === -1 ? code.slice(i) : code.slice(i, end + 3);
                out += '<span class="hl-comment">' + escapeHtml(slice) + '</span>';
                i += slice.length;
            } else if (code[i] === '<') {
                const end = code.indexOf('>', i + 1);
                if (end === -1) {
                    out += escapeHtml(code.slice(i));
                    break;
                }
                const tagContent = code.slice(i + 1, end);
                const m = tagContent.match(/^(\/?[A-Za-z0-9:_-]+)([\s\S]*)$/);
                if (m) {
                    const tagName = m[1];
                    const attrs = m[2].replace(/([A-Za-z_:][A-Za-z0-9_.:-]*)(\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/g, (_, k, eq, v) => {
                        return '<span class="hl-attr">' + escapeHtml(k) + '</span>' + escapeHtml(eq) + '<span class="hl-string">' + escapeHtml(v) + '</span>';
                    });
                    out += '<span class="hl-punct">&lt;</span><span class="hl-tag">' + escapeHtml(tagName) + '</span>' + attrs + '<span class="hl-punct">&gt;</span>';
                } else {
                    out += '<span class="hl-tag">' + escapeHtml(code.slice(i, end + 1)) + '</span>';
                }
                i = end + 1;
            } else {
                const next = code.indexOf('<', i);
                const slice = next === -1 ? code.slice(i) : code.slice(i, next);
                out += escapeHtml(slice);
                i += slice.length;
            }
        }
        return out;
    }

    function highlightCss(code) {
        const re = /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(#[0-9a-fA-F]{3,8}\b)|(\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?\b)|(@[a-z-]+)|([a-z-]+(?=\s*:))|([.#][A-Za-z_-][A-Za-z0-9_-]*)/g;
        let out = '';
        let last = 0;
        let m;
        while ((m = re.exec(code)) !== null) {
            if (m.index > last) out += escapeHtml(code.slice(last, m.index));
            const tok = escapeHtml(m[0]);
            if (m[1]) out += '<span class="hl-comment">' + tok + '</span>';
            else if (m[2]) out += '<span class="hl-string">' + tok + '</span>';
            else if (m[3] || m[4]) out += '<span class="hl-number">' + tok + '</span>';
            else if (m[5]) out += '<span class="hl-keyword">' + tok + '</span>';
            else if (m[6]) out += '<span class="hl-attr">' + tok + '</span>';
            else if (m[7]) out += '<span class="hl-type">' + tok + '</span>';
            last = re.lastIndex;
        }
        if (last < code.length) out += escapeHtml(code.slice(last));
        return out;
    }

    function highlightJson(code) {
        const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
        let out = '';
        let last = 0;
        let m;
        while ((m = re.exec(code)) !== null) {
            if (m.index > last) out += escapeHtml(code.slice(last, m.index));
            if (m[1] && m[2]) {
                out += '<span class="hl-attr">' + escapeHtml(m[1]) + '</span>' + escapeHtml(m[2]);
            } else if (m[1]) {
                out += '<span class="hl-string">' + escapeHtml(m[1]) + '</span>';
            } else if (m[3]) {
                out += '<span class="hl-keyword">' + escapeHtml(m[3]) + '</span>';
            } else if (m[4]) {
                out += '<span class="hl-number">' + escapeHtml(m[4]) + '</span>';
            }
            last = re.lastIndex;
        }
        if (last < code.length) out += escapeHtml(code.slice(last));
        return out;
    }

    function highlightYaml(code) {
        return code.split('\n').map(line => {
            if (/^\s*#/.test(line)) return '<span class="hl-comment">' + escapeHtml(line) + '</span>';
            if (/^---\s*$/.test(line) || /^\.\.\.\s*$/.test(line)) return '<span class="hl-meta">' + escapeHtml(line) + '</span>';
            const m = line.match(/^(\s*(?:-\s+)?)([A-Za-z0-9_.-]+)(\s*:\s*)(.*)$/);
            if (m) {
                const val = m[4];
                let valHtml = escapeHtml(val);
                if (/^(true|false|null|~)$/i.test(val.trim())) {
                    valHtml = '<span class="hl-keyword">' + valHtml + '</span>';
                } else if (/^-?\d+(\.\d+)?$/.test(val.trim())) {
                    valHtml = '<span class="hl-number">' + valHtml + '</span>';
                } else if (/^["']/.test(val.trim())) {
                    valHtml = '<span class="hl-string">' + valHtml + '</span>';
                }
                return escapeHtml(m[1]) + '<span class="hl-attr">' + escapeHtml(m[2]) + '</span>' + escapeHtml(m[3]) + valHtml;
            }
            return escapeHtml(line);
        }).join('\n');
    }

    function highlightMarkdown(code) {
        return code.split('\n').map(line => {
            const esc = escapeHtml(line);
            if (/^#{1,6}\s/.test(line)) return '<span class="hl-keyword">' + esc + '</span>';
            if (/^\s*>\s?/.test(line)) return '<span class="hl-comment">' + esc + '</span>';
            if (/^\s*```/.test(line)) return '<span class="hl-meta">' + esc + '</span>';
            return esc
                .replace(/(`[^`]+`)/g, '<span class="hl-string">$1</span>')
                .replace(/(\*\*[^*]+\*\*)/g, '<span class="hl-type">$1</span>');
        }).join('\n');
    }

    function highlightGeneric(code, lang) {
        const kw = KEYWORDS[lang] || KEYWORDS.javascript;
        const isHashComment = lang === 'python' || lang === 'bash' || lang === 'ruby';
        const isSql = lang === 'sql';

        // Single-pass master tokenizer regex
        let pattern;
        if (isHashComment) {
            pattern = /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(@[A-Za-z_][A-Za-z0-9_]*|\$[A-Za-z_{][A-Za-z0-9_}]*)|(\b0x[0-9a-fA-F_]+\b|\b\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
        } else if (isSql) {
            pattern = /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:''|[^'])*'|"(?:\\.|[^"\\])*")|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
        } else {
            pattern = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("""[\s\S]*?"""|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(@[A-Za-z_][A-Za-z0-9_]*|#[a-zA-Z_][A-Za-z0-9_]*)|(\b0x[0-9a-fA-F_]+\b|\b\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
        }

        let out = '';
        let last = 0;
        let m;
        while ((m = pattern.exec(code)) !== null) {
            if (m.index > last) out += escapeHtml(code.slice(last, m.index));
            const raw = m[0];
            const esc = escapeHtml(raw);
            if (isSql) {
                if (m[1]) out += '<span class="hl-comment">' + esc + '</span>';
                else if (m[2]) out += '<span class="hl-string">' + esc + '</span>';
                else if (m[3]) out += '<span class="hl-number">' + esc + '</span>';
                else if (m[4]) {
                    if (kw.has(raw.toUpperCase())) out += '<span class="hl-keyword">' + esc + '</span>';
                    else out += esc;
                }
            } else {
                if (m[1]) out += '<span class="hl-comment">' + esc + '</span>';
                else if (m[2]) out += '<span class="hl-string">' + esc + '</span>';
                else if (m[3]) out += '<span class="hl-meta">' + esc + '</span>';
                else if (m[4]) out += '<span class="hl-number">' + esc + '</span>';
                else if (m[5]) {
                    const nextChar = code[pattern.lastIndex];
                    if (kw.has(raw)) {
                        out += '<span class="hl-keyword">' + esc + '</span>';
                    } else if (/^[A-Z][A-Za-z0-9_]*$/.test(raw)) {
                        out += '<span class="hl-type">' + esc + '</span>';
                    } else if (nextChar === '(') {
                        out += '<span class="hl-func">' + esc + '</span>';
                    } else {
                        out += esc;
                    }
                }
            }
            last = pattern.lastIndex;
        }
        if (last < code.length) out += escapeHtml(code.slice(last));
        return out;
    }

    function highlight(code, lang) {
        if (!code) return '';
        const norm = (lang || '').trim().toLowerCase();
        const resolved = LANG_ALIASES[norm] || norm;
        if (!resolved || resolved === 'text' || resolved === 'plain' || resolved === 'plaintext') {
            return escapeHtml(code);
        }
        if (resolved === 'diff') return highlightDiff(code);
        if (resolved === 'html') return highlightHtml(code);
        if (resolved === 'css') return highlightCss(code);
        if (resolved === 'json') return highlightJson(code);
        if (resolved === 'yaml') return highlightYaml(code);
        if (resolved === 'markdown') return highlightMarkdown(code);
        return highlightGeneric(code, resolved);
    }

    global.CarbonHighlight = {
        highlight,
        escapeHtml,
        languages: [
            '', 'swift', 'javascript', 'typescript', 'python', 'html', 'css',
            'json', 'bash', 'rust', 'go', 'c', 'cpp', 'java', 'sql', 'yaml',
            'markdown', 'diff', 'mermaid', 'plaintext'
        ]
    };
})(window);
