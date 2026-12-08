'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const {
    DocumentModel,
    TabManager,
    WorkspaceModel,
    SessionStore,
    MediaExportUtils,
    TranslationCache,
    TranslationPromptBuilder,
    AskPromptBuilder
} = require('../src/core');
const { Preferences } = require('../src/preferences');
const { SecretStore } = require('../src/secret-store');
const { endpointURL, modelsURL } = require('../src/translation-service');
const { buildMenuTemplate } = require('../src/menu-builder');

function withTempDir(fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'juicemd-win-test-'));
    try {
        return fn(dir);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

function makeFrontendVM() {
    const ctx = { console };
    ctx.window = ctx;
    vm.createContext(ctx);
    const jsDir = path.resolve(__dirname, '..', '..', 'Sources', 'JuiceMD', 'Resources', 'js');
    for (const file of [
        'syntax-highlight.js',
        'math-renderer.js',
        'mermaid-renderer.js',
        'markdown-parser.js',
        'selection-toolbar.js'
    ]) {
        const src = fs.readFileSync(path.join(jsDir, file), 'utf8');
        vm.runInContext(src, ctx, { filename: file });
    }
    return ctx;
}

test('DocumentModel loads UTF-8 / UTF-16LE / UTF-8 BOM and saves atomically', () => {
    withTempDir((tempDir) => {
        const filePath = path.join(tempDir, 'note.md');
        fs.writeFileSync(filePath, '\uFEFF# 你好 JuiceMD\n\n测试正文', 'utf8');

        const doc = new DocumentModel();
        const loaded = doc.load(filePath);
        assert.equal(loaded, '# 你好 JuiceMD\n\n测试正文');
        assert.equal(doc.title, 'note.md');
        assert.equal(doc.isDirty, false);

        const updated = '# 更新后的标题\n\n新段落';
        const savedPath = doc.save(updated);
        assert.equal(savedPath, path.resolve(filePath));
        assert.equal(fs.readFileSync(filePath, 'utf8'), updated);

        // UTF-16 LE BOM file (common from Windows Notepad/PowerShell)
        const utf16Path = path.join(tempDir, 'win-utf16.md');
        const bom16 = Buffer.from([0xff, 0xfe]);
        const body16 = Buffer.from('# Windows UTF16\r\n内容', 'utf16le');
        fs.writeFileSync(utf16Path, Buffer.concat([bom16, body16]));
        const doc16 = new DocumentModel();
        assert.equal(doc16.load(utf16Path), '# Windows UTF16\r\n内容');
    });
});

test('DocumentModel resolves relative, encoded, and file:// asset paths', () => {
    withTempDir((tempDir) => {
        const imgDir = path.join(tempDir, 'images');
        fs.mkdirSync(imgDir, { recursive: true });
        const imgFile = path.join(imgDir, 'diagram 1.png');
        fs.writeFileSync(imgFile, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

        const resolvedRel = DocumentModel.resolveLocalAssetURL('./images/diagram%201.png?v=1#top', tempDir);
        assert.equal(resolvedRel, path.resolve(imgFile));

        const resolvedAbs = DocumentModel.resolveLocalAssetURL(imgFile, '');
        assert.equal(resolvedAbs, path.resolve(imgFile));

        const missing = DocumentModel.resolveLocalAssetURL('./images/missing.png', tempDir);
        assert.equal(missing, null);
    });
});

test('WorkspaceModel scans Markdown files cleanly and ignores dotfiles / node_modules', () => {
    withTempDir((tempDir) => {
        const sub = path.join(tempDir, 'docs');
        const git = path.join(tempDir, '.git');
        const nm = path.join(tempDir, 'node_modules');
        fs.mkdirSync(sub, { recursive: true });
        fs.mkdirSync(git, { recursive: true });
        fs.mkdirSync(nm, { recursive: true });

        fs.writeFileSync(path.join(tempDir, 'README.md'), '# Root', 'utf8');
        fs.writeFileSync(path.join(sub, 'guide.markdown'), '# Nested', 'utf8');
        fs.writeFileSync(path.join(tempDir, 'binary.bin'), 'ignored', 'utf8');
        fs.writeFileSync(path.join(git, 'secret.md'), 'hidden', 'utf8');
        fs.writeFileSync(path.join(nm, 'pkg.md'), 'hidden', 'utf8');

        const ws = new WorkspaceModel(tempDir);
        const tree = ws.scanTree();
        assert.equal(tree.length, 2);
        assert.equal(tree[0].isDirectory, true);
        assert.equal(tree[0].name, 'docs');
        assert.deepEqual(tree[0].children.map(c => c.name), ['guide.markdown']);
        assert.equal(tree[0].children[0].relativePath, 'docs/guide.markdown');
        assert.equal(tree[1].isDirectory, false);
        assert.equal(tree[1].name, 'README.md');
    });
});

test('WorkspaceModel creates, renames, and creates folders cleanly', () => {
    withTempDir((tempDir) => {
        const created = WorkspaceModel.createMarkdownFile(tempDir, '架构笔记');
        assert.equal(path.basename(created), '架构笔记.md');
        assert.ok(fs.existsSync(created));
        assert.ok(fs.readFileSync(created, 'utf8').startsWith('# 架构笔记'));

        const renamed = WorkspaceModel.renameItem(created, '系统设计.md');
        assert.equal(path.basename(renamed), '系统设计.md');
        assert.ok(fs.existsSync(renamed));
        assert.ok(!fs.existsSync(created));

        const sub = WorkspaceModel.createFolder(tempDir, '子目录');
        assert.ok(fs.statSync(sub).isDirectory());
    });
});

test('TabManager handles welcome placeholder reuse, duplicate filename disambiguation, reorder, and closing', () => {
    withTempDir((tempDir) => {
        const tm = new TabManager();
        const welcome = tm.newUntitledTab('# Welcome', true);
        assert.equal(tm.tabs.length, 1);
        assert.equal(tm.activeTabID, welcome.id);

        const dirA = path.join(tempDir, 'alpha');
        const dirB = path.join(tempDir, 'beta');
        fs.mkdirSync(dirA, { recursive: true });
        fs.mkdirSync(dirB, { recursive: true });
        const fileA = path.join(dirA, 'README.md');
        const fileB = path.join(dirB, 'README.md');
        fs.writeFileSync(fileA, '# Alpha', 'utf8');
        fs.writeFileSync(fileB, '# Beta', 'utf8');

        const docA = new DocumentModel();
        docA.load(fileA);
        const resA = tm.openFileTab(fileA, docA);
        assert.equal(resA.reusedExisting, false);
        assert.equal(tm.tabs.length, 1);

        const docB = new DocumentModel();
        docB.load(fileB);
        const resB = tm.openFileTab(fileB, docB);
        assert.equal(resB.reusedExisting, false);
        assert.equal(tm.tabs.length, 2);
        assert.equal(tm.activeTabID, resB.tab.id);

        const descs = tm.descriptors();
        assert.equal(descs[0].disambiguator, 'alpha');
        assert.equal(descs[1].disambiguator, 'beta');

        const docA2 = new DocumentModel();
        docA2.load(fileA);
        const resA2 = tm.openFileTab(fileA, docA2);
        assert.equal(resA2.reusedExisting, true);
        assert.equal(tm.tabs.length, 2);
        assert.equal(tm.activeTabID, resA.tab.id);

        tm.reorderTab(resB.tab.id, 0);
        assert.deepEqual(tm.tabs.map(t => t.id), [resB.tab.id, resA.tab.id]);
        tm.selectRelative(1);
        assert.equal(tm.activeTabID, resB.tab.id);

        const remaining = tm.closeTab(resB.tab.id);
        assert.equal(remaining.id, resA.tab.id);
        assert.equal(tm.tabs.length, 1);
    });
});

test('TranslationCache, PromptBuilders, Preferences, SecretStore & URL helpers work cohesively', () => {
    withTempDir((tempDir) => {
        const cacheFile = path.join(tempDir, 'cache.json');
        const cache = new TranslationCache(cacheFile, 3);
        cache.set('Hello world', '你好世界', 'zh-CN', 'technical', 'deepseek-chat');
        assert.equal(cache.get('Hello world', 'zh-CN', 'technical', 'deepseek-chat'), '你好世界');
        assert.equal(cache.count, 1);

        const cache2 = new TranslationCache(cacheFile, 3);
        assert.equal(cache2.get('Hello world', 'zh-CN', 'technical', 'deepseek-chat'), '你好世界');
        cache2.clear();
        assert.equal(cache2.count, 0);

        assert.equal(TranslationPromptBuilder.detectAutoTargetLanguage('Use `API` with JSON'), '简体中文');
        assert.equal(TranslationPromptBuilder.detectAutoTargetLanguage('这是一个测试段落'), 'English');
        assert.equal(TranslationPromptBuilder.shouldSkipTranslation('`let x = 1`'), true);
        assert.equal(TranslationPromptBuilder.shouldSkipTranslation('12345'), true);
        assert.equal(TranslationPromptBuilder.shouldSkipTranslation('Use `API` for **fast** rendering'), false);

        const items = [
            { id: 'b0_p', text: 'Use `API` and $E=mc^2$.' },
            { id: 'b1_td0_0', text: '**Fast** [docs](https://example.com)' }
        ];
        const { system, user } = TranslationPromptBuilder.buildBatchMessages(items, 'auto', 'technical');
        assert.ok(system.includes('行内代码'));
        assert.ok(user.includes('<<<b0_p>>>'));

        const simulated = [
            '```',
            '<<<b0_p>>>',
            '使用 `API` 与 $E=mc^2$。',
            '',
            '<<<b1_td0_0>>>',
            '**快速** [文档](https://example.com)',
            '```'
        ].join('\n');
        const parsed = TranslationPromptBuilder.parseBatchResponse(simulated, ['b0_p', 'b1_td0_0']);
        assert.equal(parsed.b0_p, '使用 `API` 与 $E=mc^2$。');
        assert.equal(parsed.b1_td0_0, '**快速** [文档](https://example.com)');

        const k1 = TranslationCache.makeKey('Agent', 'zh-CN', 'technical', 'deepseek-chat', '');
        const k2 = TranslationCache.makeKey('Agent', 'zh-CN', 'technical', 'deepseek-chat', '把 Agent 译为智能体');
        assert.notEqual(k1, k2);

        const firstTurn = AskPromptBuilder.buildMessages({
            selectedText: 'let x = 1',
            question: '解释这行代码',
            history: [],
            systemPrompt: '用极简风格回答',
            docTitle: 'Swift.md',
            surroundingContext: '变量声明示例'
        });
        assert.equal(firstTurn.length, 2);
        assert.equal(firstTurn[0].content, '用极简风格回答');
        assert.ok(firstTurn[1].content.includes('Swift.md'));

        // SecretStore encrypted + masked flow
        const mockSafeStorage = {
            isEncryptionAvailable: () => true,
            encryptString: (s) => Buffer.from(`ENC:${s}`, 'utf8'),
            decryptString: (b) => b.toString('utf8').replace(/^ENC:/, '')
        };
        const secrets = new SecretStore(path.join(tempDir, '.secrets.json'), mockSafeStorage);
        secrets.deepSeekAPIKey = 'sk-1234567890abcdef';
        assert.equal(secrets.deepSeekAPIKey, 'sk-1234567890abcdef');
        assert.equal(secrets.maskedAPIKey, 'sk-1••••••••cdef');

        const prefs = new Preferences(path.join(tempDir, 'prefs.json'));
        prefs.theme = 'carbon';
        prefs.pageWidth = '1120';
        prefs.followSystemAppearance = true;
        prefs.preferredLightTheme = 'newsprint';
        prefs.preferredDarkTheme = 'night';
        assert.equal(prefs.effectiveTheme(false), 'newsprint');
        assert.equal(prefs.effectiveTheme(true), 'night');
        prefs.restoreSession = false;
        assert.equal(prefs.restoreSession, false);
        const dict = prefs.toDictionary(secrets, { cache: cache2, sessionTokens: 0, sessionTranslatedUnits: 0 }, true);
        assert.equal(dict.theme, 'night');
        assert.equal(dict.followSystemAppearance, true);
        assert.equal(dict.pageWidth, '1120');
        assert.equal(dict.translation.hasApiKey, true);

        assert.equal(endpointURL('https://api.deepseek.com'), 'https://api.deepseek.com/v1/chat/completions');
        assert.equal(modelsURL('https://api.openai.com/v1/'), 'https://api.openai.com/v1/models');
    });
});

test('Shared frontend Markdown/Math/Mermaid/Syntax/Style engines & Windows menu build cleanly', () => {
    const ctx = makeFrontendVM();
    const sample = [
        '---',
        'title: Windows Parity',
        '---',
        '',
        '# 主标题',
        '',
        '[TOC]',
        '',
        '这是 **加粗**、==高亮==、`code` 和 $x^2 + y^2 = z^2$。',
        '',
        '```mermaid',
        'flowchart TD',
        '    A[开始] --> B[完成]',
        '```'
    ].join('\n');
    ctx.SAMPLE = sample;
    const res = vm.runInContext('CarbonMarkdown.renderDocument(SAMPLE, {})', ctx);
    assert.equal(res.outline.length, 1);
    assert.ok(res.html.includes('md-meta-block'));
    assert.ok(res.html.includes('data-toc-target="主标题"'));
    assert.ok(res.html.includes('<mark>高亮</mark>'));
    assert.ok(res.html.includes('m-sup'));
    assert.ok(res.html.includes('carbon-mermaid-svg'));

    const safe = vm.runInContext('CarbonMarkdown.renderInline("[x](javascript:alert(1)) <script>1</script> **ok**", {})', ctx);
    assert.ok(!safe.includes('javascript:'));
    assert.ok(!safe.includes('<script>'));
    assert.ok(safe.includes('<strong>ok</strong>'));

    const styled = vm.runInContext('CarbonStyle.applySpanStyle("重点", { color: "#e5484d" })', ctx);
    assert.equal(styled, '<span style="color:#e5484d">重点</span>');

    // Verify expanded offline Mermaid diagrams & block line numbers
    assert.ok(res.blocks.every(b => b.startLine >= 1 && b.endLine >= b.startLine));
    assert.ok(res.html.includes('data-diagram-act="zoom"'));

    const diagrams = [
        'flowchart BT\n    subgraph SG[Core]\n        A[(DB)] --> B[[Worker]]\n    end\n    B --> C{{Done}}',
        'sequenceDiagram\n    Alice->>Alice: SelfCheck\n    Note right of Alice: NoteText\n    loop Retry\n        Alice->>Bob: Ping\n    end',
        'pie showData\n    title Stats\n    "A" : 40\n    "B" : 60',
        'stateDiagram-v2\n    [*] --> Idle\n    Idle --> Running : start\n    Running --> [*]',
        'classDiagram\n    class Doc {\n        +String title\n        +save()\n    }\n    Doc --> Tab : owns',
        'gantt\n    title Plan\n    section S1\n    Task1 :done, t1, 2026-01-01, 3d\n    Task2 :active, t2, after t1, 2d'
    ];
    for (const d of diagrams) {
        ctx.DIAG = d;
        const svg = vm.runInContext('CarbonMermaid.render(DIAG)', ctx);
        assert.ok(svg && svg.includes('<svg') && svg.includes('</svg>'), `Mermaid failed for: ${d.split('\n')[0]}`);
    }

    // Verify Windows menu template structure builds cleanly without macOS glyphs
    const dummyHandlers = new Proxy({}, { get: () => () => {} });
    const template = buildMenuTemplate(dummyHandlers, 'carbon', true);
    assert.equal(template.length, 8);
    assert.ok(!JSON.stringify(template).includes('⌘'));
    assert.ok(JSON.stringify(template).includes('在文件夹中搜索...'));
    assert.ok(JSON.stringify(template).includes('跟随系统深浅色'));

    // Guard regression: closed handler must use cached webContentsId, never destroyed win.webContents
    const mainSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'main.js'), 'utf8');
    const closedMatch = mainSrc.match(/this\.win\.on\('closed',\s*\(\)\s*=>\s*\{([\s\S]*?)\n\s*\}\);/);
    assert.ok(closedMatch, 'closed handler must exist in main.js');
    assert.ok(!closedMatch[1].includes('this.win.webContents'), 'closed handler must not dereference destroyed webContents');
    assert.ok(closedMatch[1].includes('this.webContentsId'), 'closed handler must use cached webContentsId');
});

test('WorkspaceModel.searchContent and SessionStore round-trip correctly', () => {
    withTempDir((tempDir) => {
        const sub = path.join(tempDir, 'sub');
        fs.mkdirSync(sub, { recursive: true });
        const f1 = path.join(tempDir, 'note.md');
        fs.writeFileSync(f1, '# Title\nAlpha line\nSearchNeedle here', 'utf8');

        const f2 = path.join(sub, 'wide.md');
        const bom = Buffer.from([0xff, 0xfe]);
        const body = Buffer.from('Line1\nSearchNeedle in UTF16', 'utf16le');
        fs.writeFileSync(f2, Buffer.concat([bom, body]));

        const ws = new WorkspaceModel(tempDir);
        const r1 = ws.searchContent('searchneedle', { caseSensitive: false });
        assert.equal(r1.error, null);
        assert.equal(r1.totalFiles, 2);
        assert.equal(r1.totalMatches, 2);

        const r2 = ws.searchContent('searchneedle', { caseSensitive: true });
        assert.equal(r2.totalMatches, 0);

        const bad = ws.searchContent('[broken', { isRegex: true });
        assert.ok(bad.error);

        const rOverride = ws.searchContent('LiveDirtyHit', {
            openDirtyOverrides: { [f1]: 'First\nLiveDirtyHit line' }
        });
        assert.equal(rOverride.totalFiles, 1);
        assert.equal(rOverride.results[0].matches[0].line, 2);

        // SessionStore buildSnapshot + save/load
        const tm = new TabManager();
        tm.newUntitledTab('# Welcome', true);
        const doc1 = new DocumentModel();
        doc1.load(f1);
        doc1.content = 'Modified';
        doc1.isDirty = true;
        const { tab } = tm.openFileTab(f1, doc1);
        tab.scrollTop = 180;

        const draft = tm.newUntitledTab('Draft content', false);
        draft.doc.isDirty = true;
        const discarded = tm.newUntitledTab('Drop me', false);
        discarded.doc.isDirty = true;
        tm.selectTab(draft.id);

        const snap = SessionStore.buildSnapshot(tm, new Set([discarded.id]));
        assert.equal(snap.tabs.length, 2);
        assert.equal(snap.activeIndex, 1);
        assert.equal(snap.tabs[0].scrollTop, 180);
        assert.equal(snap.tabs[1].path, null);
        assert.equal(snap.tabs[1].draftContent, 'Draft content');

        const store = new SessionStore(path.join(tempDir, 'session.json'));
        store.save(snap);
        assert.deepEqual(store.load(), snap);
        store.clear();
        assert.equal(store.load(), null);
    });
});

test('v2.0.0 line endings, default extension, MediaExportUtils, portable Preferences & Emoji/SoftBreak', () => {
    withTempDir((tempDir) => {
        // 1. Line endings & .markdown default extension
        const crlfFile = path.join(tempDir, 'win.md');
        fs.writeFileSync(crlfFile, 'Alpha\r\nBeta\r\n', 'utf8');
        const doc = new DocumentModel();
        doc.load(crlfFile);
        assert.equal(doc.detectedLineEnding, '\r\n');

        doc.save('One\nTwo\n', null, 'preserve');
        assert.equal(fs.readFileSync(crlfFile, 'utf8'), 'One\r\nTwo\r\n');

        doc.save('One\r\nTwo\r\n', null, 'lf');
        assert.equal(fs.readFileSync(crlfFile, 'utf8'), 'One\nTwo\n');

        doc.save('One\nTwo\n', null, 'crlf');
        assert.equal(fs.readFileSync(crlfFile, 'utf8'), 'One\r\nTwo\r\n');

        const createdPath = WorkspaceModel.createMarkdownFile(tempDir, 'changelog', '.markdown');
        assert.equal(path.basename(createdPath), 'changelog.markdown');

        // 2. MediaExportUtils & semantic version checks
        assert.equal(MediaExportUtils.isNewerVersion('v2.0.0', '1.1.2'), true);
        assert.equal(MediaExportUtils.isNewerVersion('2.0.0', '2.0.0'), false);
        assert.equal(MediaExportUtils.isNewerVersion('1.9.0', '2.0.0'), false);

        const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const rel1 = MediaExportUtils.saveImageData(fakePng, 'png', tempDir, 'My Note.md', 'copy_assets', 'assets', false);
        assert.ok(rel1.startsWith('assets/image-'));
        assert.equal(fs.existsSync(path.join(tempDir, rel1)), true);

        const rel2 = MediaExportUtils.saveImageData(fakePng, 'png', tempDir, 'My Note.md', 'copy_filename_assets', 'assets', true);
        assert.ok(rel2.startsWith('My%20Note.assets/image-'));

        const srcPic = path.join(tempDir, 'sample.png');
        fs.writeFileSync(srcPic, fakePng);
        const relCopied = MediaExportUtils.copyOrReferenceImage(srcPic, tempDir, 'My Note.md', 'copy_custom', 'media/sub', false);
        assert.equal(relCopied, 'media/sub/sample.png');
        assert.equal(fs.existsSync(path.join(tempDir, 'media/sub/sample.png')), true);

        const embedded = MediaExportUtils.embedLocalImagesInHTML(
            '<img src="media/sub/sample.png"><img src="https://example.com/r.png">',
            tempDir
        );
        assert.ok(embedded.includes('data:image/png;base64,'));
        assert.ok(embedded.includes('https://example.com/r.png'));

        // 3. Preferences portable export/import & reset preserving SecretStore
        const mockSafeStorage = {
            isEncryptionAvailable: () => true,
            encryptString: (s) => Buffer.from('ENC:' + s, 'utf8'),
            decryptString: (b) => b.toString('utf8').replace(/^ENC:/, '')
        };
        const secrets = new SecretStore(path.join(tempDir, '.secrets.json'), mockSafeStorage);
        secrets.deepSeekAPIKey = 'sk-secret-keep-me';

        const prefs = new Preferences(path.join(tempDir, 'prefs.json'));
        prefs.autoSave = true;
        prefs.autoSaveDelay = 5;
        prefs.lineHeight = 1.85;
        prefs.customCSS = '.typora-write { color: #222; }';
        prefs.enableEmoji = false;

        const exported = prefs.exportPortableDictionary();
        assert.equal(exported.autoSave, true);
        assert.equal(exported.autoSaveDelay, 5);
        assert.equal(exported.lineHeight, 1.85);
        assert.equal(exported.translation.apiKey, undefined);
        assert.equal(exported.ask.apiKey, undefined);
        assert.equal(exported.lastFolderPath, undefined);

        prefs.resetToDefaults();
        assert.equal(prefs.autoSave, false);
        assert.equal(prefs.enableEmoji, true);
        assert.equal(secrets.deepSeekAPIKey, 'sk-secret-keep-me');

        prefs.importPortableDictionary(exported);
        assert.equal(prefs.autoSave, true);
        assert.equal(prefs.autoSaveDelay, 5);
        assert.equal(prefs.lineHeight, 1.85);
        assert.equal(prefs.customCSS, '.typora-write { color: #222; }');
        assert.equal(prefs.enableEmoji, false);

        // 4. Shared Markdown Emoji & SoftBreak toggles
        const ctx = makeFrontendVM();
        ctx.MD_IN = ':rocket: line1\nline2';
        const htmlOn = vm.runInContext('CarbonMarkdown.renderDocument(MD_IN, { enableEmoji: true, softBreakAsBr: true }).html', ctx);
        assert.ok(htmlOn.includes('🚀'));
        assert.ok(htmlOn.includes('<br>'));

        const htmlOff = vm.runInContext('CarbonMarkdown.renderDocument(MD_IN, { enableEmoji: false, softBreakAsBr: false }).html', ctx);
        assert.ok(!htmlOff.includes('🚀'));
        assert.ok(htmlOff.includes(':rocket:'));
        assert.ok(!htmlOff.includes('<br>'));

        // 5. Windows Help menu has update check & shortcuts reference
        const dummyHandlers = new Proxy({}, { get: () => () => {} });
        const template = buildMenuTemplate(dummyHandlers, 'github', false);
        const json = JSON.stringify(template);
        assert.ok(json.includes('快捷键一览'));
        assert.ok(json.includes('检查更新...'));
    });
});
