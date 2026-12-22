'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { TranslationCache } = require('./core');

const VALID_COLORS = new Set(['yellow', 'green', 'blue', 'pink']);

function normalizeColor(raw) {
    const c = String(raw || '').toLowerCase();
    return VALID_COLORS.has(c) ? c : 'yellow';
}

function normalizeDocKey(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    return path.isAbsolute(trimmed) ? path.normalize(trimmed) : trimmed;
}

class AnnotationStore {
    constructor(filePath = null) {
        this.filePath = filePath || path.join(TranslationCache.defaultDataDir(), 'annotations.json');
        this.itemsByDoc = {};
        this.load();
    }

    annotations(docKey) {
        const key = normalizeDocKey(docKey);
        if (!key) return [];
        const list = this.itemsByDoc[key] || [];
        return list.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    }

    upsert(raw) {
        if (!raw || typeof raw !== 'object') return [];
        const key = normalizeDocKey(raw.docKey);
        const quote = String(raw.quote || '');
        if (!key || !quote.trim()) return this.annotations(key);

        const now = Date.now() / 1000;
        const id = raw.id ? String(raw.id) : crypto.randomUUID();
        const entry = {
            id,
            docKey: key,
            quote,
            prefix: String(raw.prefix || '').slice(-48),
            suffix: String(raw.suffix || '').slice(0, 48),
            color: normalizeColor(raw.color),
            note: String(raw.note || ''),
            createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
            updatedAt: now
        };

        const list = this.itemsByDoc[key] ? this.itemsByDoc[key].slice() : [];
        const idx = list.findIndex(item => item.id === id);
        if (idx >= 0) {
            entry.createdAt = list[idx].createdAt || entry.createdAt;
            list[idx] = entry;
        } else {
            list.push(entry);
        }
        this.itemsByDoc[key] = list;
        this.save();
        return this.annotations(key);
    }

    delete(id, docKey) {
        const key = normalizeDocKey(docKey);
        const list = this.itemsByDoc[key];
        if (!list) return [];
        const next = list.filter(item => item.id !== id);
        if (next.length === 0) {
            delete this.itemsByDoc[key];
        } else {
            this.itemsByDoc[key] = next;
        }
        this.save();
        return this.annotations(key);
    }

    remapPaths(oldPath, newPath) {
        const oldKey = normalizeDocKey(oldPath);
        const newKey = normalizeDocKey(newPath);
        if (!oldKey || !newKey || oldKey === newKey) return;

        let changed = false;
        const updated = {};
        for (const [key, list] of Object.entries(this.itemsByDoc)) {
            let targetKey = key;
            if (key === oldKey) {
                targetKey = newKey;
            } else if (key.startsWith(oldKey + path.sep)) {
                targetKey = newKey + key.slice(oldKey.length);
            }
            if (targetKey !== key) {
                changed = true;
                const mapped = list.map(it => ({ ...it, docKey: targetKey }));
                updated[targetKey] = (updated[targetKey] || []).concat(mapped);
            } else {
                updated[key] = (updated[key] || []).concat(list);
            }
        }
        if (changed) {
            this.itemsByDoc = updated;
            this.save();
        }
    }

    static exportMarkdown(docTitle, annotations) {
        const title = docTitle || '文档';
        const colorLabels = {
            yellow: '黄色高亮',
            green: '绿色高亮',
            blue: '蓝色高亮',
            pink: '粉色高亮'
        };
        const lines = [`# 《${title}》阅读批注`, ''];
        if (!Array.isArray(annotations) || annotations.length === 0) {
            lines.push('_暂无高亮或批注_');
            return lines.join('\n') + '\n';
        }
        annotations.forEach((ann, idx) => {
            lines.push(`## ${idx + 1}. ${colorLabels[ann.color] || '高亮'}`);
            lines.push('');
            String(ann.quote || '').split(/\r?\n/).forEach(l => lines.push(`> ${l}`));
            const note = String(ann.note || '').trim();
            if (note) {
                lines.push('');
                lines.push(`**批注**：${note}`);
            }
            lines.push('');
        });
        return lines.join('\n');
    }

    load() {
        try {
            if (!fs.existsSync(this.filePath)) {
                this.itemsByDoc = {};
                return;
            }
            const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            this.itemsByDoc = (parsed && typeof parsed === 'object') ? parsed : {};
        } catch {
            this.itemsByDoc = {};
        }
    }

    save() {
        try {
            fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
            const tmp = `${this.filePath}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(this.itemsByDoc, null, 2), 'utf8');
            fs.renameSync(tmp, this.filePath);
        } catch {}
    }
}

module.exports = { AnnotationStore, normalizeColor, normalizeDocKey };
