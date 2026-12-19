'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL, fileURLToPath } = require('node:url');

function normalizePathForCompare(p) {
    if (!p) return '';
    const resolved = path.resolve(p);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

class DocumentModel {
    constructor(filePath = null, content = '') {
        this.filePath = filePath ? path.resolve(filePath) : null;
        this.content = content;
        this.customTitle = null;
        this.isDirty = false;
        this.detectedLineEnding = '\n';
        this.selfSaveIgnoreMs = 900;
        this._watcher = null;
        this._debounceTimer = null;
        this._externalChangeHandler = null;
        this._lastSelfSaveTime = 0;
    }

    /** Updates the backing file path (e.g. after file or parent-folder rename) without modifying content or dirty state. */
    updateFilePath(newPath) {
        this.filePath = path.resolve(newPath);
        if (this._externalChangeHandler) {
            this._attachWatcher();
        }
    }

    get title() {
        return this.filePath ? path.basename(this.filePath) : (this.customTitle || '未命名.md');
    }

    get baseDirectoryPath() {
        return this.filePath ? path.dirname(this.filePath) : '';
    }

    static decodeBuffer(buf) {
        if (!buf || !buf.length) return '';
        let text;
        if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
            text = buf.slice(2).toString('utf16le');
        } else if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
            const swapped = Buffer.allocUnsafe(buf.length - 2);
            for (let i = 2; i + 1 < buf.length; i += 2) {
                swapped[i - 2] = buf[i + 1];
                swapped[i - 1] = buf[i];
            }
            text = swapped.toString('utf16le');
        } else {
            text = buf.toString('utf8');
        }
        if (text.charCodeAt(0) === 0xfeff) {
            text = text.slice(1);
        }
        return text;
    }

    static readText(filePath) {
        const target = path.resolve(filePath);
        return DocumentModel.decodeBuffer(fs.readFileSync(target));
    }

    load(filePath) {
        const target = path.resolve(filePath);
        const text = DocumentModel.readText(target);
        this.detectedLineEnding = text.includes('\r\n') ? '\r\n' : '\n';
        this.filePath = target;
        this.content = text;
        this.isDirty = false;
        if (this._externalChangeHandler) {
            this._attachWatcher();
        }
        return text;
    }

    static applyLineEnding(content, preference = 'preserve', original = '\n') {
        const normalized = String(content || '').replace(/\r\n?/g, '\n');
        const pref = String(preference || 'preserve').toLowerCase();
        if (pref === 'crlf') return normalized.replace(/\n/g, '\r\n');
        if (pref === 'lf') return normalized;
        return original === '\r\n' ? normalized.replace(/\n/g, '\r\n') : normalized;
    }

    save(newContent, targetPath = null, lineEnding = 'preserve') {
        const dest = targetPath ? path.resolve(targetPath) : this.filePath;
        if (!dest) {
            throw new Error('未指定保存路径');
        }
        const formatted = DocumentModel.applyLineEnding(newContent, lineEnding, this.detectedLineEnding);
        this._lastSelfSaveTime = Date.now();
        const dir = path.dirname(dest);
        fs.mkdirSync(dir, { recursive: true });
        const tmp = path.join(dir, `.juicemd-${process.pid}-${Date.now()}.tmp`);
        try {
            fs.writeFileSync(tmp, formatted, 'utf8');
            fs.renameSync(tmp, dest);
        } catch {
            try { fs.unlinkSync(tmp); } catch {}
            fs.writeFileSync(dest, formatted, 'utf8');
        }
        this.filePath = dest;
        this.content = formatted;
        this.detectedLineEnding = formatted.includes('\r\n') ? '\r\n' : '\n';
        this.isDirty = false;
        if (this._externalChangeHandler) {
            this._attachWatcher();
        }
        return dest;
    }

    startWatching(onExternalChange) {
        this._externalChangeHandler = onExternalChange;
        this._attachWatcher();
    }

    _attachWatcher() {
        this._detachWatcher();
        if (!this.filePath || !this._externalChangeHandler || !fs.existsSync(this.filePath)) return;
        const handler = this._externalChangeHandler;
        try {
            this._watcher = fs.watch(this.filePath, { persistent: false }, (eventType) => {
                const isRename = eventType === 'rename';
                const isSelfSave = Date.now() - this._lastSelfSaveTime < this.selfSaveIgnoreMs;
                clearTimeout(this._debounceTimer);
                this._debounceTimer = setTimeout(() => {
                    if (isRename && this._externalChangeHandler) {
                        this._attachWatcher();
                    }
                    if (!isSelfSave && Date.now() - this._lastSelfSaveTime >= this.selfSaveIgnoreMs) {
                        handler();
                    }
                }, 140);
            });
        } catch {
            this._watcher = null;
        }
    }

    _detachWatcher() {
        clearTimeout(this._debounceTimer);
        this._debounceTimer = null;
        if (this._watcher) {
            try { this._watcher.close(); } catch {}
            this._watcher = null;
        }
    }

    stopWatching() {
        this._externalChangeHandler = null;
        this._detachWatcher();
    }

    static resolveLocalAssetURL(src, baseDir) {
        const trimmed = String(src || '').trim();
        if (!trimmed) return null;

        const noHash = trimmed.split('#')[0];
        const cleanPath = noHash.split('?')[0];
        let decoded = cleanPath;
        try {
            decoded = decodeURIComponent(cleanPath);
        } catch {
            decoded = cleanPath;
        }

        let candidate = null;
        if (/^file:\/\//i.test(decoded)) {
            try {
                candidate = fileURLToPath(decoded);
            } catch {
                return null;
            }
        } else if (/^[A-Za-z]:[/\\]/.test(decoded) || decoded.startsWith('\\\\')) {
            candidate = decoded;
        } else if (decoded.startsWith('~/') || decoded.startsWith('~\\')) {
            candidate = path.join(os.homedir(), decoded.slice(2));
        } else if (decoded.startsWith('/')) {
            // POSIX root path or /C:/... style from URLs
            if (process.platform === 'win32' && /^\/[A-Za-z]:[/\\]/.test(decoded)) {
                candidate = decoded.slice(1);
            } else {
                candidate = decoded;
            }
        } else if (baseDir) {
            candidate = path.resolve(baseDir, decoded);
        } else {
            return null;
        }

        const resolved = path.resolve(candidate);
        try {
            const stat = fs.statSync(resolved);
            if (!stat.isFile() && !stat.isDirectory()) return null;
            return resolved;
        } catch {
            return null;
        }
    }
}

class EditorTab {
    constructor({ id = crypto.randomUUID(), doc = new DocumentModel(), scrollTop = 0, isWelcomePlaceholder = false } = {}) {
        this.id = id;
        this.doc = doc;
        this.scrollTop = scrollTop;
        this.isWelcomePlaceholder = isWelcomePlaceholder;
    }
}

class TabManager {
    constructor() {
        this.tabs = [];
        this.activeTabID = null;
    }

    get activeTab() {
        if (!this.activeTabID) return this.tabs[0] || null;
        return this.tabs.find(t => t.id === this.activeTabID) || this.tabs[0] || null;
    }

    get activeIndex() {
        if (!this.activeTabID) return this.tabs.length ? 0 : -1;
        return this.tabs.findIndex(t => t.id === this.activeTabID);
    }

    get hasDirtyTabs() {
        return this.tabs.some(t => t.doc.isDirty);
    }

    get dirtyTabs() {
        return this.tabs.filter(t => t.doc.isDirty);
    }

    tabWithID(id) {
        return this.tabs.find(t => t.id === id) || null;
    }

    tabForFilePath(filePath) {
        const target = normalizePathForCompare(filePath);
        if (!target) return null;
        return this.tabs.find(t => normalizePathForCompare(t.doc.filePath) === target) || null;
    }

    newUntitledTab(content = '', isWelcomePlaceholder = false) {
        const doc = new DocumentModel(null, content);
        const tab = new EditorTab({ doc, isWelcomePlaceholder });
        this.tabs.push(tab);
        this.activeTabID = tab.id;
        return tab;
    }

    openFileTab(filePath, loadedDoc) {
        const existing = this.tabForFilePath(filePath);
        if (existing) {
            this.activeTabID = existing.id;
            return { tab: existing, reusedExisting: true };
        }

        if (
            this.tabs.length === 1 &&
            this.tabs[0].isWelcomePlaceholder &&
            !this.tabs[0].doc.filePath &&
            !this.tabs[0].doc.isDirty
        ) {
            const only = this.tabs[0];
            only.doc.stopWatching();
            const replacement = new EditorTab({
                id: only.id,
                doc: loadedDoc,
                scrollTop: 0,
                isWelcomePlaceholder: false
            });
            this.tabs[0] = replacement;
            this.activeTabID = replacement.id;
            return { tab: replacement, reusedExisting: false };
        }

        const newTab = new EditorTab({ doc: loadedDoc, scrollTop: 0, isWelcomePlaceholder: false });
        this.tabs.push(newTab);
        this.activeTabID = newTab.id;
        return { tab: newTab, reusedExisting: false };
    }

    selectTab(id) {
        const target = this.tabWithID(id);
        if (!target) return null;
        this.activeTabID = target.id;
        return target;
    }

    selectRelative(offset) {
        if (this.tabs.length <= 1 || this.activeIndex < 0) return this.activeTab;
        const count = this.tabs.length;
        const nextIdx = ((this.activeIndex + offset) % count + count) % count;
        this.activeTabID = this.tabs[nextIdx].id;
        return this.tabs[nextIdx];
    }

    closeTab(id) {
        const idx = this.tabs.findIndex(t => t.id === id);
        if (idx < 0) return this.activeTab;
        const [removed] = this.tabs.splice(idx, 1);
        removed.doc.stopWatching();

        if (this.tabs.length === 0) {
            this.activeTabID = null;
            return null;
        }
        if (this.activeTabID === id) {
            const nextIdx = Math.min(idx, this.tabs.length - 1);
            this.activeTabID = this.tabs[nextIdx].id;
        }
        return this.activeTab;
    }

    reorderTab(fromID, toIndex) {
        const fromIdx = this.tabs.findIndex(t => t.id === fromID);
        if (fromIdx < 0) return;
        const clamped = Math.max(0, Math.min(toIndex, this.tabs.length - 1));
        if (fromIdx === clamped) return;
        const [item] = this.tabs.splice(fromIdx, 1);
        this.tabs.splice(clamped, 0, item);
    }

    otherTabIDs(keepingID) {
        return this.tabs.filter(t => t.id !== keepingID).map(t => t.id);
    }

    rightTabIDs(ofID) {
        const idx = this.tabs.findIndex(t => t.id === ofID);
        if (idx < 0 || idx + 1 >= this.tabs.length) return [];
        return this.tabs.slice(idx + 1).map(t => t.id);
    }

    /** Remaps open tab file paths after a file or parent-folder rename without losing unsaved edits. */
    remapPaths(oldPath, newPath) {
        const oldResolved = path.resolve(oldPath);
        const newResolved = path.resolve(newPath);
        const oldNorm = normalizePathForCompare(oldResolved);
        const oldPrefix = oldNorm.endsWith(path.sep) ? oldNorm : oldNorm + path.sep;
        const affected = [];

        for (const tab of this.tabs) {
            if (!tab.doc.filePath) continue;
            const curNorm = normalizePathForCompare(tab.doc.filePath);
            if (curNorm === oldNorm) {
                tab.doc.updateFilePath(newResolved);
                affected.push(tab);
            } else if (curNorm.startsWith(oldPrefix)) {
                const rel = path.relative(oldResolved, tab.doc.filePath);
                const mapped = path.resolve(newResolved, rel);
                tab.doc.updateFilePath(mapped);
                affected.push(tab);
            }
        }
        return affected;
    }

    descriptors() {
        const titleCounts = {};
        for (const t of this.tabs) {
            titleCounts[t.doc.title] = (titleCounts[t.doc.title] || 0) + 1;
        }
        return this.tabs.map(t => {
            const needsDisambig = (titleCounts[t.doc.title] || 0) > 1;
            const parentName = (needsDisambig && t.doc.filePath)
                ? path.basename(path.dirname(t.doc.filePath))
                : null;
            return {
                id: t.id,
                title: t.doc.title,
                path: t.doc.filePath || null,
                disambiguator: parentName || null,
                dirty: t.doc.isDirty,
                active: t.id === this.activeTabID
            };
        });
    }
}

class WorkspaceModel {
    static markdownExtensions = new Set(['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdwn', 'mdx', 'txt']);
    static ignoredDirectoryNames = new Set([
        '.git', '.svn', '.hg', '.build', '.swiftpm', 'node_modules',
        'DerivedData', 'Pods', '.DS_Store', 'System Volume Information',
        '$RECYCLE.BIN', '__pycache__', '.venv', 'venv'
    ]);

    constructor(rootPath = null) {
        this.rootPath = rootPath ? path.resolve(rootPath) : null;
    }

    setRoot(rootPath) {
        this.rootPath = rootPath ? path.resolve(rootPath) : null;
    }

    scanTree() {
        if (!this.rootPath || !fs.existsSync(this.rootPath)) return [];
        const counter = { count: 0 };
        return this._scanDirectory(this.rootPath, this.rootPath, 0, counter);
    }

    _scanDirectory(dirPath, rootPath, depth, counter) {
        if (depth > 10 || counter.count > 2500) return [];
        let entries;
        try {
            entries = fs.readdirSync(dirPath, { withFileTypes: true });
        } catch {
            return [];
        }

        const dirs = [];
        const files = [];

        for (const entry of entries) {
            if (counter.count > 2500) break;
            const name = entry.name;
            if (name.startsWith('.') || WorkspaceModel.ignoredDirectoryNames.has(name)) continue;

            const fullPath = path.join(dirPath, name);
            const relPath = path.relative(rootPath, fullPath).split(path.sep).join('/');

            let isDir = entry.isDirectory();
            if (entry.isSymbolicLink()) {
                try {
                    isDir = fs.statSync(fullPath).isDirectory();
                } catch {
                    continue;
                }
            }

            if (isDir) {
                counter.count += 1;
                const children = this._scanDirectory(fullPath, rootPath, depth + 1, counter);
                if (children.length > 0 || depth === 0) {
                    dirs.push({
                        name,
                        path: fullPath,
                        relativePath: relPath,
                        isDirectory: true,
                        children
                    });
                }
            } else {
                const ext = path.extname(name).replace(/^\./, '').toLowerCase();
                if (WorkspaceModel.markdownExtensions.has(ext)) {
                    counter.count += 1;
                    files.push({
                        name,
                        path: fullPath,
                        relativePath: relPath,
                        isDirectory: false,
                        children: null
                    });
                }
            }
        }

        const naturalCmp = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
        dirs.sort(naturalCmp);
        files.sort(naturalCmp);
        return dirs.concat(files);
    }

    static createMarkdownFile(dirPath, name, defaultExtension = '.md') {
        const ext = String(defaultExtension || '').toLowerCase() === '.markdown' ? '.markdown' : '.md';
        let clean = String(name || '').trim();
        if (!clean) clean = `新建文档${ext}`;
        if (!clean.toLowerCase().endsWith('.md') && !clean.toLowerCase().endsWith('.markdown')) {
            clean += ext;
        }
        const target = path.join(dirPath, clean);
        if (!fs.existsSync(target)) {
            const stem = path.basename(target, path.extname(target));
            fs.writeFileSync(target, `# ${stem}\n\n`, 'utf8');
        }
        return target;
    }

    static createFolder(dirPath, name) {
        const clean = String(name || '').trim() || '新建文件夹';
        const target = path.join(dirPath, clean);
        fs.mkdirSync(target, { recursive: true });
        return target;
    }

    static renameItem(itemPath, newName) {
        const clean = String(newName || '').trim();
        if (!clean) return itemPath;
        const dest = path.join(path.dirname(itemPath), clean);
        fs.renameSync(itemPath, dest);
        return dest;
    }

    _flattenFiles(nodes) {
        const result = [];
        for (const node of nodes || []) {
            if (node.isDirectory) {
                if (node.children) result.push(...this._flattenFiles(node.children));
            } else {
                result.push(node);
            }
        }
        return result;
    }

    searchContent(query, { caseSensitive = false, isRegex = false, openDirtyOverrides = {}, extraOpenFiles = [], maxMatches = 500 } = {}) {
        const rawQuery = String(query || '');
        if (!rawQuery) {
            return { query: rawQuery, totalMatches: 0, totalFiles: 0, truncated: false, error: null, results: [] };
        }

        let matcher;
        try {
            const pattern = isRegex ? rawQuery : rawQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            matcher = new RegExp(pattern, caseSensitive ? 'g' : 'gi');
        } catch {
            return { query: rawQuery, totalMatches: 0, totalFiles: 0, truncated: false, error: '正则表达式语法无效', results: [] };
        }

        const normalizedOverrides = {};
        for (const [k, v] of Object.entries(openDirtyOverrides || {})) {
            normalizedOverrides[normalizePathForCompare(k)] = v;
        }

        const candidates = this.rootPath ? this._flattenFiles(this.scanTree()) : [];
        const seen = new Set(candidates.map(f => normalizePathForCompare(f.path)));
        for (const extra of extraOpenFiles || []) {
            if (!extra || !extra.path) continue;
            const norm = normalizePathForCompare(extra.path);
            if (!seen.has(norm)) {
                seen.add(norm);
                candidates.push({
                    name: extra.name || path.basename(extra.path),
                    path: extra.path,
                    relativePath: extra.name || path.basename(extra.path)
                });
            }
        }

        const results = [];
        let totalMatches = 0;
        let truncated = false;
        const maxFileSize = 5 * 1024 * 1024;
        const perFileLimit = 50;

        for (const file of candidates) {
            if (totalMatches >= maxMatches) {
                truncated = true;
                break;
            }
            const normPath = normalizePathForCompare(file.path);
            let contentText;
            if (Object.prototype.hasOwnProperty.call(normalizedOverrides, normPath)) {
                contentText = normalizedOverrides[normPath];
            } else {
                try {
                    const stat = fs.statSync(file.path);
                    if (stat.size > maxFileSize) continue;
                    contentText = DocumentModel.readText(file.path);
                } catch {
                    continue;
                }
            }

            const lines = String(contentText).replace(/\r\n?/g, '\n').split('\n');
            const fileMatches = [];

            for (let idx = 0; idx < lines.length; idx++) {
                if (totalMatches >= maxMatches || fileMatches.length >= perFileLimit) {
                    if (totalMatches >= maxMatches) truncated = true;
                    break;
                }
                const lineText = lines[idx];
                matcher.lastIndex = 0;
                let handledZero = false;
                let m;
                while ((m = matcher.exec(lineText)) !== null) {
                    if (totalMatches >= maxMatches || fileMatches.length >= perFileLimit) {
                        if (totalMatches >= maxMatches) truncated = true;
                        break;
                    }
                    const matchLen = m[0].length;
                    if (matchLen === 0) {
                        if (handledZero) break;
                        handledZero = true;
                        matcher.lastIndex = m.index + 1;
                    }

                    const lineLen = lineText.length;
                    const clipStart = lineLen > 140 ? Math.max(0, m.index - 40) : 0;
                    const clipEnd = lineLen > 140 ? Math.min(lineLen, Math.max(clipStart + 130, m.index + matchLen + 60)) : lineLen;
                    const slice = lineText.slice(clipStart, clipEnd);
                    const prefix = clipStart > 0 ? '…' : '';
                    const suffix = clipEnd < lineLen ? '…' : '';
                    const preview = prefix + slice + suffix;
                    const matchStart = prefix.length + (m.index - clipStart);
                    const clippedMatchLen = Math.min(matchLen, Math.max(0, slice.length - (m.index - clipStart)));

                    fileMatches.push({
                        line: idx + 1,
                        preview,
                        matchStart,
                        matchLength: clippedMatchLen
                    });
                    totalMatches += 1;
                }
            }

            if (fileMatches.length > 0) {
                results.push({
                    name: file.name,
                    path: file.path,
                    relativePath: file.relativePath,
                    matches: fileMatches
                });
            }
        }

        return {
            query: rawQuery,
            totalMatches,
            totalFiles: results.length,
            truncated,
            error: null,
            results
        };
    }
}

class SessionStore {
    constructor(filePath = null) {
        this.filePath = filePath || path.join(TranslationCache.defaultDataDir(), 'session.json');
    }

    save(snapshot) {
        try {
            const dir = path.dirname(this.filePath);
            fs.mkdirSync(dir, { recursive: true });
            const tmp = path.join(dir, `.session-${process.pid}-${Date.now()}.tmp`);
            const data = JSON.stringify(snapshot, null, 2);
            try {
                fs.writeFileSync(tmp, data, 'utf8');
                fs.renameSync(tmp, this.filePath);
            } catch {
                try { fs.unlinkSync(tmp); } catch {}
                fs.writeFileSync(this.filePath, data, 'utf8');
            }
        } catch {}
    }

    load() {
        try {
            if (!fs.existsSync(this.filePath)) return null;
            const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            if (!parsed || !Array.isArray(parsed.tabs)) return null;
            return {
                version: parsed.version || 1,
                activeIndex: Number.isInteger(parsed.activeIndex) ? parsed.activeIndex : 0,
                tabs: parsed.tabs
            };
        } catch {
            return null;
        }
    }

    clear() {
        try {
            if (fs.existsSync(this.filePath)) fs.unlinkSync(this.filePath);
        } catch {}
    }

    static buildSnapshot(tabManager, discardedUntitledIDs = new Set()) {
        const entries = [];
        let activeIdx = 0;

        for (const tab of tabManager.tabs) {
            if (!tab.doc.filePath) {
                if (tab.isWelcomePlaceholder && !tab.doc.isDirty) continue;
                if (discardedUntitledIDs.has(tab.id)) continue;
                if (!tab.doc.isDirty && !String(tab.doc.content || '').trim()) continue;
            }
            if (tab.id === tabManager.activeTabID) {
                activeIdx = entries.length;
            }
            entries.push({
                path: tab.doc.filePath || null,
                title: tab.doc.title,
                scrollTop: Math.max(0, Number(tab.scrollTop) || 0),
                dirty: Boolean(tab.doc.isDirty),
                draftContent: tab.doc.isDirty ? tab.doc.content : null
            });
        }

        activeIdx = entries.length === 0 ? 0 : Math.max(0, Math.min(activeIdx, entries.length - 1));
        return { version: 1, activeIndex: activeIdx, tabs: entries };
    }

    /** Merges session snapshots from multiple windows, deduplicating file-backed tabs (preferring dirty buffers). */
    static mergeSnapshots(snapshots, preferredSnapshotIndex = 0) {
        const list = Array.isArray(snapshots) ? snapshots : [];
        const merged = [];
        const indexByPath = new Map();
        const safePref = (preferredSnapshotIndex >= 0 && preferredSnapshotIndex < list.length) ? preferredSnapshotIndex : 0;
        let preferredActivePath = null;
        let preferredActiveUntitledOffset = null;

        list.forEach((snap, snapIdx) => {
            if (!snap || !Array.isArray(snap.tabs)) return;
            const safeActive = (snap.activeIndex >= 0 && snap.activeIndex < snap.tabs.length) ? snap.activeIndex : -1;
            snap.tabs.forEach((entry, tabIdx) => {
                if (!entry) return;
                if (entry.path) {
                    const key = normalizePathForCompare(entry.path);
                    if (indexByPath.has(key)) {
                        const existingIdx = indexByPath.get(key);
                        if (entry.dirty && !merged[existingIdx].dirty) {
                            merged[existingIdx] = entry;
                        }
                    } else {
                        indexByPath.set(key, merged.length);
                        merged.push(entry);
                    }
                    if (snapIdx === safePref && tabIdx === safeActive) {
                        preferredActivePath = key;
                    }
                } else {
                    if (snapIdx === safePref && tabIdx === safeActive) {
                        preferredActiveUntitledOffset = merged.length;
                    }
                    merged.push(entry);
                }
            });
        });

        let activeIndex = 0;
        if (preferredActivePath && indexByPath.has(preferredActivePath)) {
            activeIndex = indexByPath.get(preferredActivePath);
        } else if (preferredActiveUntitledOffset !== null && preferredActiveUntitledOffset < merged.length) {
            activeIndex = preferredActiveUntitledOffset;
        }
        return { version: 1, activeIndex, tabs: merged };
    }
}

class TranslationCache {
    constructor(filePath = null, maxEntries = 5000) {
        this.maxEntries = maxEntries;
        this.filePath = filePath || path.join(TranslationCache.defaultDataDir(), 'translation_cache.json');
        this.store = {};
        this._loadFromDisk();
    }

    static defaultDataDir() {
        if (process.platform === 'win32') {
            return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'JuiceMD');
        }
        if (process.platform === 'darwin') {
            return path.join(os.homedir(), 'Library', 'Application Support', 'JuiceMD');
        }
        return path.join(os.homedir(), '.config', 'JuiceMD');
    }

    static makeKey(text, targetLang, style, model, customPrompt = '') {
        const payload = `${model}\0${style}\0${targetLang}\0${customPrompt}\0${text}`;
        return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
    }

    get count() {
        return Object.keys(this.store).length;
    }

    get(text, targetLang, style, model, customPrompt = '') {
        const key = TranslationCache.makeKey(text, targetLang, style, model, customPrompt);
        const entry = this.store[key];
        if (!entry) return null;
        entry.timestamp = Date.now() / 1000;
        return entry.translation;
    }

    set(text, translation, targetLang, style, model, customPrompt = '') {
        const key = TranslationCache.makeKey(text, targetLang, style, model, customPrompt);
        this.store[key] = { translation, timestamp: Date.now() / 1000 };
        this._prune();
        this._saveToDisk();
    }

    setMany(pairs, targetLang, style, model, customPrompt = '') {
        if (!pairs || pairs.length === 0) return;
        const now = Date.now() / 1000;
        for (const item of pairs) {
            const key = TranslationCache.makeKey(item.text, targetLang, style, model, customPrompt);
            this.store[key] = { translation: item.translation, timestamp: now };
        }
        this._prune();
        this._saveToDisk();
    }

    clear() {
        this.store = {};
        try {
            if (fs.existsSync(this.filePath)) fs.unlinkSync(this.filePath);
        } catch {}
    }

    _prune() {
        const keys = Object.keys(this.store);
        if (keys.length <= this.maxEntries) return;
        const overflow = keys.length - this.maxEntries;
        keys.sort((a, b) => (this.store[a].timestamp || 0) - (this.store[b].timestamp || 0));
        for (let i = 0; i < overflow; i++) {
            delete this.store[keys[i]];
        }
    }

    _loadFromDisk() {
        try {
            if (!fs.existsSync(this.filePath)) return;
            const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            if (parsed && typeof parsed === 'object') this.store = parsed;
        } catch {
            this.store = {};
        }
    }

    _saveToDisk() {
        try {
            fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
            fs.writeFileSync(this.filePath, JSON.stringify(this.store), 'utf8');
        } catch {}
    }
}

const TranslationPromptBuilder = {
    detectAutoTargetLanguage(text) {
        let cjkCount = 0;
        let latinCount = 0;
        for (const ch of String(text || '')) {
            const cp = ch.codePointAt(0);
            if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf)) {
                cjkCount += 1;
            } else if ((cp >= 0x0041 && cp <= 0x005a) || (cp >= 0x0061 && cp <= 0x007a)) {
                latinCount += 1;
            }
        }
        if (cjkCount > 0 && cjkCount >= (cjkCount + latinCount) * 0.35) {
            return 'English';
        }
        return '简体中文';
    },

    resolvedTargetLabel(code, sampleText) {
        switch (String(code || '').toLowerCase()) {
            case 'auto':
            case '':
                return TranslationPromptBuilder.detectAutoTargetLanguage(sampleText);
            case 'zh-cn':
            case 'zh':
                return '简体中文';
            case 'en':
                return 'English';
            case 'ja':
                return '日本語';
            case 'ko':
                return '한국어';
            case 'fr':
                return 'Français';
            case 'de':
                return 'Deutsch';
            default:
                return code;
        }
    },

    styleInstruction(style) {
        switch (String(style || '').toLowerCase()) {
            case 'general':
                return '译文要求自然流畅、忠实原意，符合目标语言阅读习惯。';
            case 'academic':
                return '译文要求严谨、准确、书面化，保留专业学术术语的规范译法与常见英文缩写。';
            default:
                return '译文面向技术文档阅读场景，要求精准简洁；常见英文技术缩写与专有术语（如 API、SDK、HTTP、JSON、SQL、CPU、GPU、URL、CLI、UI、LLM、RAG、DOM、Git、Windows、macOS、Swift 等）请直接保留英文，不要强行直译。';
        }
    },

    shouldSkipTranslation(text) {
        const trimmed = String(text || '').trim();
        if (!trimmed) return true;
        const stripped = trimmed
            .replace(/`[^`]+`/g, '')
            .replace(/\$[^$\n]+\$/g, '')
            .replace(/https?:\/\/\S+/g, '')
            .replace(/<[^>]+>/g, '')
            .replace(/[\d\s\p{P}\p{S}]+/gu, '')
            .trim();
        return stripped.length === 0;
    },

    buildSelectionMessages(text, targetLang, style, customPrompt = '') {
        const target = TranslationPromptBuilder.resolvedTargetLabel(targetLang, text);
        const styleNote = TranslationPromptBuilder.styleInstruction(style);
        const extra = String(customPrompt || '').trim();
        const extraSection = extra ? `\n5. 用户补充要求：${extra}` : '';
        const system = [
            `你是一名专业的 Markdown 文档翻译助手。请将用户提供的文本直接翻译为${target}。`,
            '核心规则：',
            '1. 只输出最终译文，不要添加任何解释、前言、引号或额外说明。',
            '2. 严格保留原文中的所有 Markdown 行内语法，包括 `行内代码`、$数学公式$、**加粗**、*斜体*、~~删除线~~、<u>下划线</u>、==高亮==、以及 [链接文字](url) 中的 URL 路径不变。',
            '3. 保留英文缩写、专有名词、产品名、命令、代码标识符与文件路径不翻译。',
            `4. ${styleNote}${extraSection}`
        ].join('\n');
        return { system, user: text };
    },

    buildBatchMessages(items, targetLang, style, customPrompt = '') {
        const combinedSample = items.map(i => i.text).join(' ');
        const target = TranslationPromptBuilder.resolvedTargetLabel(targetLang, combinedSample);
        const styleNote = TranslationPromptBuilder.styleInstruction(style);
        const extra = String(customPrompt || '').trim();
        const extraSection = extra ? `\n5. 用户补充要求：${extra}` : '';
        const system = [
            `你是一名专业的 Markdown 文档翻译引擎。用户会提供若干个用 <<<ID>>> 标记分隔的文本片段，请将每个片段翻译为${target}。`,
            '必须严格遵守以下输出格式与规则：',
            '1. 对每个输入片段，原样保留 <<<ID>>> 标记独占一行，紧接其后输出该片段对应的译文，不要遗漏任何 ID，不要合并或调换顺序，不要添加任何额外说明或代码块围栏。',
            '2. 严格保留原文中的所有 Markdown 行内语法：`行内代码`、$数学公式$、**加粗**、*斜体*、~~删除线~~、==高亮==、<u>下划线</u>，以及 [链接文字](url) 中的 URL 地址原样保留。',
            '3. 保留英文简写/缩写（如 API、SDK、JSON、URL、LLM、CPU、GPU、UI、CLI、PDF、GFM 等）、代码标识符、路径与产品名。',
            `4. ${styleNote}${extraSection}`
        ].join('\n');
        const user = items.map(item => `<<<${item.id}>>>\n${item.text}`).join('\n\n');
        return { system, user };
    },

    parseBatchResponse(raw, expectedIDs) {
        let cleaned = String(raw || '').trim();
        if (cleaned.startsWith('```')) {
            const lines = cleaned.split('\n');
            if (lines.length >= 3 && lines[lines.length - 1].trim().startsWith('```')) {
                cleaned = lines.slice(1, -1).join('\n');
            }
        }
        const regex = /<<<([^>\n]+)>>>/g;
        const matches = [...cleaned.matchAll(regex)];
        if (matches.length === 0) {
            if (expectedIDs.length === 1 && cleaned) {
                return { [expectedIDs[0]]: cleaned };
            }
            return {};
        }
        const result = {};
        for (let i = 0; i < matches.length; i++) {
            const id = matches[i][1].trim();
            const contentStart = matches[i].index + matches[i][0].length;
            const contentEnd = (i + 1 < matches.length) ? matches[i + 1].index : cleaned.length;
            const val = cleaned.slice(contentStart, contentEnd).trim();
            if (id && val) result[id] = val;
        }
        return result;
    }
};

const AskPromptBuilder = {
    defaultSystemPrompt: '你是一名嵌入在 Markdown 阅读器 JuiceMD 中的智能阅读助手。请结合用户选中的文档片段，清晰、简洁、准确地回答用户问题；默认使用中文回答，保留专业英文术语、缩写和 Markdown / 代码格式。',

    buildMessages({ selectedText, question, history = [], systemPrompt = '', docTitle = null, surroundingContext = null }) {
        const sys = String(systemPrompt || '').trim() || AskPromptBuilder.defaultSystemPrompt;
        const messages = [{ role: 'system', content: sys }];

        if (!history || history.length === 0) {
            const parts = [];
            if (docTitle) parts.push(`当前文档：${docTitle}`);
            if (surroundingContext && String(surroundingContext).trim()) {
                parts.push(`周边上下文：\n${String(surroundingContext).slice(0, 800)}`);
            }
            parts.push(`用户选中的内容：\n\`\`\`\n${selectedText}\n\`\`\``);
            parts.push(`用户问题：${question}`);
            messages.push({ role: 'user', content: parts.join('\n\n') });
        } else {
            for (const msg of history) {
                if (msg && (msg.role === 'user' || msg.role === 'assistant') && typeof msg.content === 'string') {
                    messages.push({ role: msg.role, content: msg.content });
                }
            }
            messages.push({ role: 'user', content: question });
        }
        return messages;
    }
};

const MediaExportUtils = {
    mimeMap: {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        gif: 'image/gif',
        webp: 'image/webp',
        svg: 'image/svg+xml',
        bmp: 'image/bmp',
        ico: 'image/x-icon',
        avif: 'image/avif'
    },

    compareVersions(lhs, rhs) {
        const parse = (raw) => String(raw || '0')
            .trim()
            .replace(/^[vV]/, '')
            .split('-')[0]
            .split('.')
            .map(n => parseInt(n, 10) || 0);
        const a = parse(lhs);
        const b = parse(rhs);
        const maxLen = Math.max(a.length, b.length);
        for (let i = 0; i < maxLen; i++) {
            const va = i < a.length ? a[i] : 0;
            const vb = i < b.length ? b[i] : 0;
            if (va > vb) return 1;
            if (va < vb) return -1;
        }
        return 0;
    },

    isNewerVersion(latest, current) {
        return MediaExportUtils.compareVersions(latest, current) > 0;
    },

    sanitizeRelativeSubfolder(customFolder) {
        const clean = String(customFolder || '')
            .trim()
            .replace(/\\/g, '/')
            .replace(/^\/+|\/+$/g, '');
        if (!clean || clean.includes('..')) return 'assets';
        return clean;
    },

    targetAssetDirectory(baseDir, documentTitle, action, customFolder = 'assets') {
        if (!baseDir) return null;
        let relPrefix = 'assets';
        if (action === 'copy_filename_assets') {
            const stem = path.basename(String(documentTitle || 'document'), path.extname(String(documentTitle || '')));
            relPrefix = `${stem.trim() || 'document'}.assets`;
        } else if (action === 'copy_custom') {
            relPrefix = MediaExportUtils.sanitizeRelativeSubfolder(customFolder);
        }
        return {
            dirPath: path.resolve(baseDir, relPrefix),
            relPrefix
        };
    },

    formatAssetPath(rawRelativePath, encodePath = false) {
        if (!encodePath) return rawRelativePath;
        return String(rawRelativePath || '')
            .split('/')
            .map(seg => encodeURIComponent(seg))
            .join('/');
    },

    _uniqueDest(dirPath, fileName) {
        const ext = path.extname(fileName);
        const stem = path.basename(fileName, ext);
        let candidateName = fileName;
        let candidatePath = path.join(dirPath, candidateName);
        let counter = 1;
        while (fs.existsSync(candidatePath)) {
            candidateName = ext ? `${stem}-${counter}${ext}` : `${stem}-${counter}`;
            candidatePath = path.join(dirPath, candidateName);
            counter += 1;
        }
        return { filePath: candidatePath, name: candidateName };
    },

    saveImageData(buffer, ext, docBaseDir, docTitle, action, customFolder = 'assets', encodePath = false) {
        const target = MediaExportUtils.targetAssetDirectory(docBaseDir, docTitle, action, customFolder);
        if (!target) {
            throw new Error('未指定有效的文档保存目录');
        }
        fs.mkdirSync(target.dirPath, { recursive: true });
        let safeExt = String(ext || 'png').toLowerCase().replace(/jpeg/, 'jpg');
        if (!safeExt) safeExt = 'png';
        const d = new Date();
        const pad = n => String(n).padStart(2, '0');
        const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
        const suffix = crypto.randomUUID().slice(0, 4);
        const baseName = `image-${stamp}-${suffix}.${safeExt}`;
        const unique = MediaExportUtils._uniqueDest(target.dirPath, baseName);
        fs.writeFileSync(unique.filePath, buffer);
        const rel = `${target.relPrefix}/${unique.name}`;
        return MediaExportUtils.formatAssetPath(rel, encodePath);
    },

    copyOrReferenceImage(sourcePath, docBaseDir, docTitle, action, customFolder = 'assets', encodePath = false) {
        const stdSource = path.resolve(sourcePath);
        if (!docBaseDir) {
            return MediaExportUtils.formatAssetPath(stdSource.split(path.sep).join('/'), encodePath);
        }
        const stdBase = path.resolve(docBaseDir);
        const normBase = normalizePathForCompare(stdBase);
        const normSrc = normalizePathForCompare(stdSource);
        const normPrefix = normBase.endsWith(path.sep) ? normBase : normBase + path.sep;

        if (action === 'relative' || !String(action || '').startsWith('copy_')) {
            if (normSrc.startsWith(normPrefix)) {
                const rel = path.relative(stdBase, stdSource).split(path.sep).join('/');
                return MediaExportUtils.formatAssetPath(rel, encodePath);
            }
            return MediaExportUtils.formatAssetPath(stdSource.split(path.sep).join('/'), encodePath);
        }

        const target = MediaExportUtils.targetAssetDirectory(docBaseDir, docTitle, action, customFolder);
        if (!target) {
            return MediaExportUtils.formatAssetPath(stdSource.split(path.sep).join('/'), encodePath);
        }
        const normTarget = normalizePathForCompare(target.dirPath);
        const normTargetPrefix = normTarget.endsWith(path.sep) ? normTarget : normTarget + path.sep;
        if (normSrc.startsWith(normTargetPrefix)) {
            const subRel = path.relative(target.dirPath, stdSource).split(path.sep).join('/');
            return MediaExportUtils.formatAssetPath(`${target.relPrefix}/${subRel}`, encodePath);
        }

        fs.mkdirSync(target.dirPath, { recursive: true });
        const unique = MediaExportUtils._uniqueDest(target.dirPath, path.basename(stdSource));
        fs.copyFileSync(stdSource, unique.filePath);
        return MediaExportUtils.formatAssetPath(`${target.relPrefix}/${unique.name}`, encodePath);
    },

    embedLocalImagesInHTML(html, baseDir) {
        const maxEmbedBytes = 10 * 1024 * 1024;
        return String(html || '').replace(/(<img\b[^>]*\bsrc=)(["'])([^"']+)\2/gi, (full, prefix, quote, src) => {
            const low = String(src || '').trim().toLowerCase();
            if (/^(https?:|data:|blob:)/.test(low)) return full;

            let resolvedPath = null;
            if (low.startsWith('juicemd-local://')) {
                try {
                    const u = new URL(src);
                    const rawSrc = u.searchParams.get('src') || '';
                    const rawBase = u.searchParams.get('base') || baseDir || '';
                    resolvedPath = DocumentModel.resolveLocalAssetURL(rawSrc, rawBase);
                } catch {
                    resolvedPath = null;
                }
            } else {
                resolvedPath = DocumentModel.resolveLocalAssetURL(src, baseDir || '');
            }

            if (!resolvedPath) return full;
            try {
                const stat = fs.statSync(resolvedPath);
                if (!stat.isFile() || stat.size > maxEmbedBytes) return full;
                const data = fs.readFileSync(resolvedPath);
                const ext = path.extname(resolvedPath).replace(/^\./, '').toLowerCase();
                const mime = MediaExportUtils.mimeMap[ext] || 'application/octet-stream';
                return `${prefix}${quote}data:${mime};base64,${data.toString('base64')}${quote}`;
            } catch {
                return full;
            }
        });
    },

    defaultUnsavedStagingDir() {
        return path.join(TranslationCache.defaultDataDir(), 'unsaved-assets');
    },

    saveStagedImageData(buffer, ext, stagedDirPath = null) {
        const dir = stagedDirPath ? path.resolve(stagedDirPath) : MediaExportUtils.defaultUnsavedStagingDir();
        fs.mkdirSync(dir, { recursive: true });
        let safeExt = String(ext || 'png').toLowerCase().replace(/jpeg/, 'jpg');
        if (!safeExt) safeExt = 'png';
        const d = new Date();
        const pad = n => String(n).padStart(2, '0');
        const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
        const suffix = crypto.randomUUID().slice(0, 4);
        const baseName = `image-${stamp}-${suffix}.${safeExt}`;
        const unique = MediaExportUtils._uniqueDest(dir, baseName);
        fs.writeFileSync(unique.filePath, buffer);
        return unique.filePath;
    },

    relocateStagedImagesInMarkdown(markdown, stagedDirPath, destDocPath, action, customFolder = 'assets', encodePath = false) {
        const pattern = /(!\[[^\]]*\]\()(<[^>]+>|(?:[^()\n]|\([^()\n]*\))+?)((?:\s+"[^"]*")?\))/g;
        const normStaged = normalizePathForCompare(stagedDirPath);
        const stagedPrefix = normStaged.endsWith(path.sep) ? normStaged : normStaged + path.sep;
        const destBaseDir = path.dirname(path.resolve(destDocPath));
        const destTitle = path.basename(destDocPath);
        const effectiveAction = action === 'relative' ? 'copy_assets' : action;

        const relocatedMap = new Map();
        const stagedToDelete = [];

        const updated = String(markdown || '').replace(pattern, (full, prefix, rawToken, suffix) => {
            const inner = (rawToken.startsWith('<') && rawToken.endsWith('>'))
                ? rawToken.slice(1, -1).trim()
                : rawToken.trim();
            const resolved = DocumentModel.resolveLocalAssetURL(inner, '');
            if (!resolved) return full;
            const normResolved = normalizePathForCompare(resolved);
            if (!normResolved.startsWith(stagedPrefix)) return full;

            let relPath;
            if (relocatedMap.has(normResolved)) {
                relPath = relocatedMap.get(normResolved);
            } else {
                try {
                    relPath = MediaExportUtils.copyOrReferenceImage(
                        resolved,
                        destBaseDir,
                        destTitle,
                        effectiveAction,
                        customFolder,
                        encodePath
                    );
                    relocatedMap.set(normResolved, relPath);
                    stagedToDelete.push(resolved);
                } catch {
                    return full;
                }
            }
            return `${prefix}${relPath}${suffix}`;
        });

        for (const f of stagedToDelete) {
            try { fs.unlinkSync(f); } catch {}
        }
        return updated;
    }
};

/**
 * Returns true when running on Windows 11 Build 22621 (22H2) or newer,
 * where Electron's `backgroundMaterial: 'mica'` is natively supported.
 */
function isWindows11MicaSupported(platform, release) {
    if (platform !== 'win32') return false;
    const parts = String(release || '').split('.').map(n => parseInt(n, 10) || 0);
    const major = parts[0] || 0;
    const build = parts[2] || 0;
    return major > 10 || (major === 10 && build >= 22621);
}

/**
 * Parses `juicemd://open?path=...&line=42&stdin=...&title=...&newWindow=1`.
 */
function parseJuiceURL(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return null;
    }
    if (parsed.protocol !== 'juicemd:') return null;
    const host = (parsed.hostname || '').toLowerCase();
    const pathname = (parsed.pathname || '').replace(/^\/+|\/+$/g, '').toLowerCase();
    if (host !== 'open' && !(host === '' && pathname === 'open')) return null;

    const newWindowRaw = (parsed.searchParams.get('newWindow') || '').toLowerCase();
    const newWindow = newWindowRaw === '1' || newWindowRaw === 'true';

    const stdinPath = (parsed.searchParams.get('stdin') || '').trim();
    if (stdinPath) {
        const title = (parsed.searchParams.get('title') || '').trim() || null;
        return { kind: 'stdin', tempPath: stdinPath, title, newWindow };
    }

    const targetPath = (parsed.searchParams.get('path') || '').trim();
    if (targetPath) {
        const lineRaw = parseInt(parsed.searchParams.get('line') || '', 10);
        const line = Number.isFinite(lineRaw) && lineRaw > 0 ? lineRaw : null;
        return { kind: 'path', path: targetPath, line, newWindow };
    }

    return null;
}

/**
 * Splits optional trailing `:line` without breaking Windows drive letters like `C:\a\b.md`.
 */
function parseFilePathWithLine(rawArg, fileExists = (p) => fs.existsSync(p)) {
    const str = String(rawArg || '');
    if (!str) return { path: '', line: null };
    if (fileExists(str)) return { path: str, line: null };

    const m = str.match(/^(.+):([1-9][0-9]*)$/);
    if (!m) return { path: str, line: null };
    const base = m[1];
    // Reject single-char drive letter match like "C" in "C:123"
    if (base.length <= 1) return { path: str, line: null };
    return { path: base, line: parseInt(m[2], 10) };
}

module.exports = {
    normalizePathForCompare,
    isWindows11MicaSupported,
    parseJuiceURL,
    parseFilePathWithLine,
    DocumentModel,
    EditorTab,
    TabManager,
    WorkspaceModel,
    SessionStore,
    MediaExportUtils,
    TranslationCache,
    TranslationPromptBuilder,
    AskPromptBuilder,
    pathToFileURL
};
