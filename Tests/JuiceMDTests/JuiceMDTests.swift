import JuiceMDCore
import Foundation
import JavaScriptCore
import PDFKit
import CoreGraphics
import XCTest

final class JuiceMDTests: XCTestCase {
    private var tempDir: URL!

    override func setUpWithError() throws {
        tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("JuiceMDTests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: tempDir)
    }

    // MARK: - Swift Core Tests
    func testDocumentLoadSaveAndBOMStripping() throws {
        let fileURL = tempDir.appendingPathComponent("note.md")
        let bomContent = "\u{FEFF}# 你好 JuiceMD\n\n测试正文"
        try bomContent.write(to: fileURL, atomically: true, encoding: .utf8)

        let doc = DocumentModel()
        let loaded = try doc.load(from: fileURL)
        XCTAssertEqual(loaded, "# 你好 JuiceMD\n\n测试正文")
        XCTAssertEqual(doc.title, "note.md")
        XCTAssertFalse(doc.isDirty)

        let updated = "# 更新后的标题\n\n新段落"
        let savedURL = try doc.save(content: updated)
        XCTAssertEqual(savedURL, fileURL)
        XCTAssertEqual(try String(contentsOf: fileURL, encoding: .utf8), updated)
    }

    func testResolveLocalAssetURL() throws {
        let imgDir = tempDir.appendingPathComponent("images")
        try FileManager.default.createDirectory(at: imgDir, withIntermediateDirectories: true)
        let imgFile = imgDir.appendingPathComponent("diagram 1.png")
        try Data([0x89, 0x50, 0x4E, 0x47]).write(to: imgFile)

        let resolvedRel = DocumentModel.resolveLocalAssetURL(src: "./images/diagram%201.png", baseDir: tempDir.path)
        XCTAssertEqual(resolvedRel?.standardizedFileURL, imgFile.standardizedFileURL)

        let resolvedAbs = DocumentModel.resolveLocalAssetURL(src: imgFile.path, baseDir: "")
        XCTAssertEqual(resolvedAbs?.standardizedFileURL, imgFile.standardizedFileURL)

        let missing = DocumentModel.resolveLocalAssetURL(src: "./images/missing.png", baseDir: tempDir.path)
        XCTAssertNil(missing)
    }

    func testWorkspaceTreeScanningAndFiltering() throws {
        let sub = tempDir.appendingPathComponent("docs")
        let hidden = tempDir.appendingPathComponent(".git")
        try FileManager.default.createDirectory(at: sub, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: hidden, withIntermediateDirectories: true)

        try "# Root".write(to: tempDir.appendingPathComponent("README.md"), atomically: true, encoding: .utf8)
        try "# Nested".write(to: sub.appendingPathComponent("guide.markdown"), atomically: true, encoding: .utf8)
        try "ignored".write(to: tempDir.appendingPathComponent("binary.bin"), atomically: true, encoding: .utf8)
        try "hidden".write(to: hidden.appendingPathComponent("secret.md"), atomically: true, encoding: .utf8)

        let ws = WorkspaceModel(rootURL: tempDir)
        let tree = ws.scanTree()

        // Expect 'docs' folder first, then 'README.md'; '.git' and 'binary.bin' excluded
        XCTAssertEqual(tree.count, 2)
        XCTAssertTrue(tree[0].isDirectory)
        XCTAssertEqual(tree[0].name, "docs")
        XCTAssertEqual(tree[0].children?.map(\.name), ["guide.markdown"])
        XCTAssertFalse(tree[1].isDirectory)
        XCTAssertEqual(tree[1].name, "README.md")
    }

    func testCreateAndRenameMarkdownFile() throws {
        let created = try WorkspaceModel.createMarkdownFile(in: tempDir, name: "架构笔记")
        XCTAssertEqual(created.lastPathComponent, "架构笔记.md")
        XCTAssertTrue(FileManager.default.fileExists(atPath: created.path))
        let content = try String(contentsOf: created, encoding: .utf8)
        XCTAssertTrue(content.hasPrefix("# 架构笔记"))

        let renamed = try WorkspaceModel.renameItem(at: created, newName: "系统设计.md")
        XCTAssertEqual(renamed.lastPathComponent, "系统设计.md")
        XCTAssertTrue(FileManager.default.fileExists(atPath: renamed.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: created.path))
    }

    // MARK: - JavaScriptCore Engine Tests (Markdown, Syntax, Math, Mermaid)
    private func makeJSContext() throws -> JSContext {
        let ctx = JSContext()!
        var jsError: String?
        ctx.exceptionHandler = { _, exc in
            jsError = exc?.toString()
        }
        ctx.evaluateScript("var window = this;")

        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // JuiceMDTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // project root
            .appendingPathComponent("Sources/JuiceMD/Resources/js")

        for file in ["syntax-highlight.js", "math-renderer.js", "mermaid-renderer.js", "markdown-parser.js", "typora-editor.js", "selection-toolbar.js"] {
            let src = try String(contentsOf: root.appendingPathComponent(file), encoding: .utf8)
            ctx.evaluateScript(src)
            if let err = jsError {
                XCTFail("JS load error in \(file): \(err)")
            }
        }
        return ctx
    }

    func testMarkdownParserAndTyporaExtensions() throws {
        let ctx = try makeJSContext()
        let sample = """
        ---
        title: Test
        ---

        # 主标题

        [TOC]

        这是 **加粗**、*斜体*、==高亮==、~~删除~~、`code` 和 $x^2 + y^2 = z^2$。

        > [!TIP]
        > 这是一条提示块。

        - [x] 已完成任务
        - [ ] 未完成任务

        | 列A | 列B |
        | :--- | ---: |
        | 1 | 2 |

        ```swift
        let x = 42
        ```

        $$
        \\frac{a+b}{c}
        $$

        ```mermaid
        flowchart TD
            A[开始] --> B{判断}
            B -->|是| C[结束]
        ```
        """

        ctx.setObject(sample, forKeyedSubscript: "SAMPLE" as NSString)
        let html = ctx.evaluateScript("CarbonMarkdown.renderDocument(SAMPLE, {}).html")!.toString()!
        let outlineCount = ctx.evaluateScript("CarbonMarkdown.renderDocument(SAMPLE, {}).outline.length")!.toInt32()
        let words = ctx.evaluateScript("CarbonMarkdown.computeStats(SAMPLE).words")!.toInt32()

        XCTAssertEqual(outlineCount, 1)
        XCTAssertGreaterThan(words, 20)
        XCTAssertTrue(html.contains("md-meta-block"), "YAML frontmatter should render")
        XCTAssertTrue(html.contains("<h1"), "Heading should render")
        XCTAssertTrue(html.contains("md-toc"), "TOC should render")
        XCTAssertTrue(html.contains("data-toc-target=\"主标题\""), "TOC links must use data-toc-target")
        XCTAssertFalse(html.contains("<a href=\"#主标题\" data-heading-id="), "TOC links must not collide with heading data-heading-id")
        XCTAssertTrue(html.contains("<strong>加粗</strong>"), "Bold should render")
        XCTAssertTrue(html.contains("<mark>高亮</mark>"), "Highlight should render")
        XCTAssertTrue(html.contains("md-callout-tip"), "Callout alert should render")
        XCTAssertTrue(html.contains("md-task-checkbox"), "Task checkboxes should render")
        XCTAssertTrue(html.contains("<table>"), "GFM table should render")
        XCTAssertTrue(html.contains("hl-keyword"), "Swift syntax highlight should render")
        XCTAssertTrue(html.contains("m-frac"), "LaTeX fraction should render")
        XCTAssertTrue(html.contains("carbon-mermaid-svg"), "Mermaid SVG flowchart should render")
    }

    func testSyntaxHighlighterAndXSSSanitization() throws {
        let ctx = try makeJSContext()
        let dangerous = "[click](javascript:alert(1)) and <script>alert(1)</script> and **ok**"
        ctx.setObject(dangerous, forKeyedSubscript: "DANGER" as NSString)
        let html = ctx.evaluateScript("CarbonMarkdown.renderInline(DANGER, {})")!.toString()!
        XCTAssertFalse(html.contains("javascript:"), "javascript: links must be blocked")
        XCTAssertFalse(html.contains("<script>"), "script tags must be escaped/stripped")
        XCTAssertTrue(html.contains("<strong>ok</strong>"))
    }

    func testLinksAnchorsReferenceLinksAndHTMLAnchors() throws {
        let ctx = try makeJSContext()
        let md = """
        # 1. 安装指南

        [跳到安装指南](#1. 安装指南)
        [参考链接][ref1]
        直接链接：https://example.com/docs_(v2)
        <a href="#1-安装指南">HTML 锚点</a>

        [ref1]: https://juicemd.dev "JuiceMD"
        """
        ctx.setObject(md, forKeyedSubscript: "MD_LINKS" as NSString)
        let html = ctx.evaluateScript("CarbonMarkdown.renderDocument(MD_LINKS, {}).html")!.toString()!

        XCTAssertTrue(html.contains("data-href=\"#1. 安装指南\""), "Anchor link with spaces should parse")
        XCTAssertTrue(html.contains("data-href=\"https://juicemd.dev\""), "Reference-style link should resolve")
        XCTAssertTrue(html.contains("data-href=\"https://example.com/docs_(v2)\""), "Bare URL with parens should autolink")
        XCTAssertTrue(html.contains("class=\"md-link\" data-href=\"#1-安装指南\""), "Inline HTML anchor should be preserved and tagged")
    }

    func testInlineStyleMergingToggleAndClearFormatting() throws {
        let ctx = try makeJSContext()

        // 1. Merge multiple styles into one clean <span> instead of nesting
        let s1 = ctx.evaluateScript("CarbonStyle.applySpanStyle('重点', { color: '#e5484d' })")!.toString()!
        XCTAssertEqual(s1, "<span style=\"color:#e5484d\">重点</span>")

        let s2 = ctx.evaluateScript("CarbonStyle.applySpanStyle('\(s1)', { 'background-color': '#fff3a3', 'font-size': '20px' })")!.toString()!
        XCTAssertTrue(s2.contains("color:#e5484d"))
        XCTAssertTrue(s2.contains("background-color:#fff3a3"))
        XCTAssertTrue(s2.contains("font-size:20px"))
        XCTAssertEqual(s2.components(separatedBy: "<span").count - 1, 1, "Must keep single merged <span>")

        // 2. Removing all properties cleanly unwraps <span>
        let s3 = ctx.evaluateScript("CarbonStyle.applySpanStyle(CarbonStyle.applySpanStyle('重点', { color: '#e5484d' }), { color: '' })")!.toString()!
        XCTAssertEqual(s3, "重点")

        // 3. Toggle wrap & clear formatting
        let boldOn = ctx.evaluateScript("CarbonStyle.toggleWrap('hello', '**', '**')")!.toString()!
        XCTAssertEqual(boldOn, "**hello**")
        let boldOff = ctx.evaluateScript("CarbonStyle.toggleWrap('**hello**', '**', '**')")!.toString()!
        XCTAssertEqual(boldOff, "hello")

        let cleared = ctx.evaluateScript("CarbonStyle.clearFormatting('<span style=\"color:#e5484d\"><u>**重要**</u></span>')")!.toString()!
        XCTAssertEqual(cleared, "重要")

        // 4. Smart wrapper expansion in locateInBlockRaw
        let locSlice = ctx.evaluateScript("CarbonStyle.locateInBlockRaw('前缀 <span style=\"color:#e5484d\">目标</span> 后缀', '目标', 0, 'span').slice")!.toString()!
        XCTAssertEqual(locSlice, "<span style=\"color:#e5484d\">目标</span>")

        // 5. CSS sanitizer keeps safe styles and strips dangerous url()/expression()
        let safeRender = ctx.evaluateScript("CarbonMarkdown.renderInline('<span style=\"color:#e5484d;background-image:url(x);font-size:20px\">测试</span>', {})")!.toString()!
        XCTAssertTrue(safeRender.contains("color:#e5484d"))
        XCTAssertTrue(safeRender.contains("font-size:20px"))
        XCTAssertFalse(safeRender.contains("url("))
    }

    func testTabManagerLifecycleDedupReorderAndDisambiguation() throws {
        let tm = TabManager()

        // 1. Welcome placeholder gets cleanly replaced by first opened file
        let welcome = tm.newUntitledTab(content: "# Welcome", isWelcomePlaceholder: true)
        XCTAssertEqual(tm.tabs.count, 1)
        XCTAssertEqual(tm.activeTabID, welcome.id)

        let dirA = tempDir.appendingPathComponent("alpha")
        let dirB = tempDir.appendingPathComponent("beta")
        try FileManager.default.createDirectory(at: dirA, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: dirB, withIntermediateDirectories: true)
        let fileA = dirA.appendingPathComponent("README.md")
        let fileB = dirB.appendingPathComponent("README.md")
        try "# Alpha".write(to: fileA, atomically: true, encoding: .utf8)
        try "# Beta".write(to: fileB, atomically: true, encoding: .utf8)

        let docA = DocumentModel()
        _ = try docA.load(from: fileA)
        let resA = tm.openFileTab(url: fileA, loadedDoc: docA)
        XCTAssertFalse(resA.reusedExisting)
        XCTAssertEqual(tm.tabs.count, 1, "Placeholder tab should be replaced cleanly")

        // 2. Opening second file appends a new browser tab
        let docB = DocumentModel()
        _ = try docB.load(from: fileB)
        let resB = tm.openFileTab(url: fileB, loadedDoc: docB)
        XCTAssertFalse(resB.reusedExisting)
        XCTAssertEqual(tm.tabs.count, 2)
        XCTAssertEqual(tm.activeTabID, resB.tab.id)

        // 3. Duplicate filenames auto-disambiguate with parent directory name
        let descs = tm.descriptors()
        XCTAssertEqual(descs[0].disambiguator, "alpha")
        XCTAssertEqual(descs[1].disambiguator, "beta")

        // 4. Re-opening fileA switches to existing tab without duplicating
        let docA2 = DocumentModel()
        _ = try docA2.load(from: fileA)
        let resA2 = tm.openFileTab(url: fileA, loadedDoc: docA2)
        XCTAssertTrue(resA2.reusedExisting)
        XCTAssertEqual(tm.tabs.count, 2)
        XCTAssertEqual(tm.activeTabID, resA.tab.id)

        // 5. Reordering tabs & relative cycling
        tm.reorderTab(fromID: resB.tab.id, toIndex: 0)
        XCTAssertEqual(tm.tabs.map(\.id), [resB.tab.id, resA.tab.id])
        _ = tm.selectRelative(offset: 1)
        XCTAssertEqual(tm.activeTabID, resB.tab.id)

        // 6. Closing active tab selects neighbor
        let remaining = tm.closeTab(id: resB.tab.id)
        XCTAssertEqual(remaining?.id, resA.tab.id)
        XCTAssertEqual(tm.tabs.count, 1)
    }

    func testTranslationCacheAndPromptBatchParsing() throws {
        // 1. Persistent cache store, lookup, and clear
        let cacheFile = tempDir.appendingPathComponent("cache.json")
        let cache = TranslationCache(fileURL: cacheFile, maxEntries: 3)
        cache.set(text: "Hello world", translation: "你好世界", targetLang: "zh-CN", style: "technical", model: "deepseek-chat")
        XCTAssertEqual(cache.get(text: "Hello world", targetLang: "zh-CN", style: "technical", model: "deepseek-chat"), "你好世界")
        XCTAssertEqual(cache.count, 1)

        // Reload from disk verifies persistence
        let cache2 = TranslationCache(fileURL: cacheFile, maxEntries: 3)
        XCTAssertEqual(cache2.get(text: "Hello world", targetLang: "zh-CN", style: "technical", model: "deepseek-chat"), "你好世界")

        cache2.clear()
        XCTAssertEqual(cache2.count, 0)

        // 2. Auto language detection & skip non-natural-language strings
        XCTAssertEqual(TranslationPromptBuilder.detectAutoTargetLanguage(for: "Use `API` with JSON"), "简体中文")
        XCTAssertEqual(TranslationPromptBuilder.detectAutoTargetLanguage(for: "这是一个测试段落"), "English")
        XCTAssertTrue(TranslationPromptBuilder.shouldSkipTranslation("`let x = 1`"))
        XCTAssertTrue(TranslationPromptBuilder.shouldSkipTranslation("12345"))
        XCTAssertFalse(TranslationPromptBuilder.shouldSkipTranslation("Use `API` for **fast** rendering"))

        // 3. Batch prompt preserves inline Markdown & acronyms and parses delimited output cleanly
        let items = [
            TranslationBatchItem(id: "b0_p", text: "Use `API` and $E=mc^2$."),
            TranslationBatchItem(id: "b1_td0_0", text: "**Fast** [docs](https://example.com)")
        ]
        let (sys, user) = TranslationPromptBuilder.buildBatchMessages(items: items, targetLang: "auto", style: "technical")
        XCTAssertTrue(sys.contains("行内代码"))
        XCTAssertTrue(sys.contains("英文简写"))
        XCTAssertTrue(user.contains("<<<b0_p>>>"))
        XCTAssertTrue(user.contains("<<<b1_td0_0>>>"))

        let simulatedResponse = """
        ```
        <<<b0_p>>>
        使用 `API` 与 $E=mc^2$。

        <<<b1_td0_0>>>
        **快速** [文档](https://example.com)
        ```
        """
        let parsed = TranslationPromptBuilder.parseBatchResponse(simulatedResponse, expectedIDs: ["b0_p", "b1_td0_0"])
        XCTAssertEqual(parsed["b0_p"], "使用 `API` 与 $E=mc^2$。")
        XCTAssertEqual(parsed["b1_td0_0"], "**快速** [文档](https://example.com)")

        // 4. Custom translation prompt affects both cache key & system prompt
        let k1 = TranslationCache.makeKey(text: "Agent", targetLang: "zh-CN", style: "technical", model: "deepseek-chat", customPrompt: "")
        let k2 = TranslationCache.makeKey(text: "Agent", targetLang: "zh-CN", style: "technical", model: "deepseek-chat", customPrompt: "把 Agent 译为智能体")
        XCTAssertNotEqual(k1, k2, "Changing custom prompt must generate a distinct cache key")
        let (selSys, _) = TranslationPromptBuilder.buildSelectionMessages(text: "Agent", targetLang: "zh-CN", style: "technical", customPrompt: "把 Agent 译为智能体")
        XCTAssertTrue(selSys.contains("把 Agent 译为智能体"))

        // 5. AskPromptBuilder supports custom system prompt, context, and multi-turn history
        let firstTurn = AskPromptBuilder.buildMessages(
            selectedText: "let x = 1",
            question: "解释这行代码",
            history: [],
            systemPrompt: "用极简风格回答",
            docTitle: "Swift.md",
            surroundingContext: "变量声明示例"
        )
        XCTAssertEqual(firstTurn.count, 2)
        XCTAssertEqual(firstTurn[0]["content"], "用极简风格回答")
        XCTAssertTrue(firstTurn[1]["content"]?.contains("Swift.md") == true)
        XCTAssertTrue(firstTurn[1]["content"]?.contains("let x = 1") == true)

        let followUp = AskPromptBuilder.buildMessages(
            selectedText: "let x = 1",
            question: "那 var 呢？",
            history: [
                ["role": "user", "content": "解释 let x = 1"],
                ["role": "assistant", "content": "定义常量 x"]
            ],
            systemPrompt: "",
            docTitle: nil,
            surroundingContext: nil
        )
        XCTAssertEqual(followUp.count, 4)
        XCTAssertEqual(followUp[0]["content"], AskPromptBuilder.defaultSystemPrompt)
        XCTAssertEqual(followUp[3]["content"], "那 var 呢？")
    }

    func testWorkspaceFullTextSearchAndOverrides() throws {
        let sub = tempDir.appendingPathComponent("docs")
        try FileManager.default.createDirectory(at: sub, withIntermediateDirectories: true)

        let f1 = tempDir.appendingPathComponent("guide.md")
        try "# JuiceMD Guide\n\nAlpha beta\nSearchToken line four".write(to: f1, atomically: true, encoding: .utf8)

        let f2 = sub.appendingPathComponent("utf16.md")
        let utf16Body = "# UTF16\n\nContains SearchToken in UTF16"
        var bomData = Data([0xFF, 0xFE])
        bomData.append(utf16Body.data(using: .utf16LittleEndian)!)
        try bomData.write(to: f2)

        let ws = WorkspaceModel(rootURL: tempDir)

        // 1. Case-insensitive literal search across root & nested UTF-16LE file
        let res1 = ws.searchContent(query: "searchtoken", caseSensitive: false, isRegex: false)
        XCTAssertNil(res1.error)
        XCTAssertEqual(res1.totalFiles, 2)
        XCTAssertEqual(res1.totalMatches, 2)

        // 2. Case-sensitive search matches only exact casing
        let res2 = ws.searchContent(query: "searchtoken", caseSensitive: true, isRegex: false)
        XCTAssertEqual(res2.totalMatches, 0)

        // 3. Regex search & invalid regex error reporting
        let res3 = ws.searchContent(query: "Search[A-Z][a-z]+", caseSensitive: true, isRegex: true)
        XCTAssertEqual(res3.totalMatches, 2)
        let badRegex = ws.searchContent(query: "[unclosed", caseSensitive: false, isRegex: true)
        XCTAssertNotNil(badRegex.error)

        // 4. Open dirty override supersedes on-disk content
        let overrideMap = [f1.standardizedFileURL.path: "# Replaced\nDirtyBufferHit here\nSearchToken removed"]
        let res4 = ws.searchContent(query: "DirtyBufferHit", openDirtyOverrides: overrideMap)
        XCTAssertEqual(res4.totalFiles, 1)
        XCTAssertEqual(res4.results.first?.matches.first?.line, 2)
    }

    func testSessionStoreAndDraftRecovery() throws {
        let f1 = tempDir.appendingPathComponent("saved.md")
        try "Initial disk content".write(to: f1, atomically: true, encoding: .utf8)

        let tm = TabManager()
        _ = tm.newUntitledTab(content: "# Welcome", isWelcomePlaceholder: true)
        let doc1 = DocumentModel()
        _ = try doc1.load(from: f1)
        doc1.content = "Edited unsaved content"
        doc1.isDirty = true
        let (tab1, _) = tm.openFileTab(url: f1, loadedDoc: doc1)
        tab1.scrollTop = 320

        let draftTab = tm.newUntitledTab(content: "Untitled draft text", isWelcomePlaceholder: false)
        draftTab.doc.isDirty = true
        draftTab.scrollTop = 90

        let discardedTab = tm.newUntitledTab(content: "Discarded text", isWelcomePlaceholder: false)
        discardedTab.doc.isDirty = true

        _ = tm.selectTab(id: draftTab.id)

        let snapshot = SessionStore.buildSnapshot(from: tm, discardedUntitledIDs: [discardedTab.id])
        XCTAssertEqual(snapshot.tabs.count, 2)
        XCTAssertEqual(snapshot.activeIndex, 1)
        XCTAssertEqual(snapshot.tabs[0].path, f1.path)
        XCTAssertEqual(snapshot.tabs[0].scrollTop, 320)
        XCTAssertEqual(snapshot.tabs[0].draftContent, "Edited unsaved content")
        XCTAssertNil(snapshot.tabs[1].path)
        XCTAssertTrue(snapshot.tabs[1].dirty)
        XCTAssertEqual(snapshot.tabs[1].draftContent, "Untitled draft text")

        let sessionFile = tempDir.appendingPathComponent("session.json")
        let store = SessionStore(fileURL: sessionFile)
        store.save(snapshot)

        let loaded = store.load()
        XCTAssertEqual(loaded, snapshot)

        store.clear()
        XCTAssertNil(store.load())
    }

    func testLineEndingsAndDefaultFileExtension() throws {
        let crlfFile = tempDir.appendingPathComponent("win-eol.md")
        try "Line 1\r\nLine 2\r\n".write(to: crlfFile, atomically: true, encoding: .utf8)

        let doc = DocumentModel()
        _ = try doc.load(from: crlfFile)
        XCTAssertEqual(doc.detectedLineEnding, "\r\n")

        // Preserve keeps CRLF even if edited content uses LF
        _ = try doc.save(content: "Edited 1\nEdited 2\n", lineEnding: "preserve")
        let preserved = try String(contentsOf: crlfFile, encoding: .utf8)
        XCTAssertEqual(preserved, "Edited 1\r\nEdited 2\r\n")

        // Force LF
        _ = try doc.save(content: "Force LF\r\nNext", lineEnding: "lf")
        let forcedLF = try String(contentsOf: crlfFile, encoding: .utf8)
        XCTAssertEqual(forcedLF, "Force LF\nNext")
        XCTAssertEqual(doc.detectedLineEnding, "\n")

        // Force CRLF
        _ = try doc.save(content: "Force CRLF\nNext", lineEnding: "crlf")
        let forcedCRLF = try String(contentsOf: crlfFile, encoding: .utf8)
        XCTAssertEqual(forcedCRLF, "Force CRLF\r\nNext")

        // Default file extension .markdown
        let created = try WorkspaceModel.createMarkdownFile(in: tempDir, name: "draft", defaultExtension: ".markdown")
        XCTAssertEqual(created.lastPathComponent, "draft.markdown")
    }

    func testMediaExportUtilsAndVersionComparison() throws {
        XCTAssertTrue(MediaExportUtils.isNewerVersion(latest: "v2.0.0", current: "1.1.2"))
        XCTAssertFalse(MediaExportUtils.isNewerVersion(latest: "2.0.0", current: "2.0.0"))
        XCTAssertFalse(MediaExportUtils.isNewerVersion(latest: "1.9.9", current: "2.0.0"))

        let imgData = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        let rel1 = try MediaExportUtils.saveImageData(
            imgData,
            ext: "png",
            docBaseDir: tempDir.path,
            docTitle: "My Note.md",
            action: "copy_assets",
            encodePath: false
        )
        XCTAssertTrue(rel1.hasPrefix("assets/image-"))
        XCTAssertTrue(FileManager.default.fileExists(atPath: tempDir.appendingPathComponent(rel1).path))

        let rel2 = try MediaExportUtils.saveImageData(
            imgData,
            ext: "png",
            docBaseDir: tempDir.path,
            docTitle: "My Note.md",
            action: "copy_filename_assets",
            encodePath: true
        )
        XCTAssertTrue(rel2.hasPrefix("My%20Note.assets/image-"))

        let srcImg = tempDir.appendingPathComponent("pic.png")
        try imgData.write(to: srcImg)
        let copied = try MediaExportUtils.copyOrReferenceImage(
            sourceURL: srcImg,
            docBaseDir: tempDir.path,
            docTitle: "My Note.md",
            action: "copy_custom",
            customFolder: "media/img"
        )
        XCTAssertEqual(copied, "media/img/pic.png")
        XCTAssertTrue(FileManager.default.fileExists(atPath: tempDir.appendingPathComponent("media/img/pic.png").path))

        let relOnly = try MediaExportUtils.copyOrReferenceImage(
            sourceURL: srcImg,
            docBaseDir: tempDir.path,
            docTitle: "My Note.md",
            action: "relative"
        )
        XCTAssertEqual(relOnly, "pic.png")

        let htmlIn = #"<p><img src="media/img/pic.png" alt="local"><img src="https://example.com/a.png" alt="remote"></p>"#
        let htmlOut = MediaExportUtils.embedLocalImagesInHTML(htmlIn, baseDir: tempDir.path)
        XCTAssertTrue(htmlOut.contains("data:image/png;base64,"))
        XCTAssertTrue(htmlOut.contains("https://example.com/a.png"))
    }

    func testEmojiShortcodesAndSoftBreakOptions() throws {
        let ctx = try makeJSContext()
        ctx.setObject(":rocket: hello\nworld", forKeyedSubscript: "MD_EMOJI" as NSString)

        let htmlEnabled = ctx.evaluateScript("CarbonMarkdown.renderDocument(MD_EMOJI, { enableEmoji: true, softBreakAsBr: true }).html")!.toString()!
        XCTAssertTrue(htmlEnabled.contains("🚀"))
        XCTAssertTrue(htmlEnabled.contains("<br>"))

        let htmlDisabled = ctx.evaluateScript("CarbonMarkdown.renderDocument(MD_EMOJI, { enableEmoji: false, softBreakAsBr: false }).html")!.toString()!
        XCTAssertFalse(htmlDisabled.contains("🚀"))
        XCTAssertTrue(htmlDisabled.contains(":rocket:"))
        XCTAssertFalse(htmlDisabled.contains("<br>"))
    }

    func testAutoPairMarkdownStateMachine() throws {
        let ctx = try makeJSContext()
        // 1. Typing 3 backticks produces "```" at caret 3 (never 4 backticks)
        let tick1 = ctx.evaluateScript("JSON.stringify(TyporaEditor.computeAutoPairEdit({ value: '', selectionStart: 0, selectionEnd: 0, key: '`' }))")!.toString()!
        XCTAssertTrue(tick1.contains("\"value\":\"``\""))
        XCTAssertTrue(tick1.contains("\"selectionStart\":1"))

        let tick2 = ctx.evaluateScript("JSON.stringify(TyporaEditor.computeAutoPairEdit({ value: '``', selectionStart: 1, selectionEnd: 1, key: '`' }))")!.toString()!
        XCTAssertTrue(tick2.contains("\"value\":\"``\""))
        XCTAssertTrue(tick2.contains("\"selectionStart\":2"))

        let tick3 = ctx.evaluateScript("TyporaEditor.computeAutoPairEdit({ value: '``', selectionStart: 2, selectionEnd: 2, key: '`' })")!
        XCTAssertTrue(tick3.isNull, "3rd backtick must fall through to insert literal ```")

        // 2. Inline code closing skips over
        let tickClose = ctx.evaluateScript("JSON.stringify(TyporaEditor.computeAutoPairEdit({ value: '`code`', selectionStart: 5, selectionEnd: 5, key: '`' }))")!.toString()!
        XCTAssertTrue(tickClose.contains("\"selectionStart\":6"))

        // 3. Single * stays literal; double * expands to **|** and skips on closing **
        let star1 = ctx.evaluateScript("TyporaEditor.computeAutoPairEdit({ value: '', selectionStart: 0, selectionEnd: 0, key: '*' })")!
        XCTAssertTrue(star1.isNull)

        let star2 = ctx.evaluateScript("JSON.stringify(TyporaEditor.computeAutoPairEdit({ value: '*', selectionStart: 1, selectionEnd: 1, key: '*' }))")!.toString()!
        XCTAssertTrue(star2.contains("\"value\":\"****\""))
        XCTAssertTrue(star2.contains("\"selectionStart\":2"))

        let starSkip1 = ctx.evaluateScript("JSON.stringify(TyporaEditor.computeAutoPairEdit({ value: '**bold**', selectionStart: 6, selectionEnd: 6, key: '*' }))")!.toString()!
        XCTAssertTrue(starSkip1.contains("\"selectionStart\":7"))

        let starSkip2 = ctx.evaluateScript("JSON.stringify(TyporaEditor.computeAutoPairEdit({ value: '**bold**', selectionStart: 7, selectionEnd: 7, key: '*' }))")!.toString()!
        XCTAssertTrue(starSkip2.contains("\"selectionStart\":8"))

        // 4. Selection wrapping with * twice produces **sel**
        let wrap1 = ctx.evaluateScript("JSON.stringify(TyporaEditor.computeAutoPairEdit({ value: 'sel', selectionStart: 0, selectionEnd: 3, key: '*' }))")!.toString()!
        XCTAssertTrue(wrap1.contains("\"value\":\"*sel*\""))
        let wrap2 = ctx.evaluateScript("JSON.stringify(TyporaEditor.computeAutoPairEdit({ value: '*sel*', selectionStart: 1, selectionEnd: 4, key: '*' }))")!.toString()!
        XCTAssertTrue(wrap2.contains("\"value\":\"**sel**\""))
    }

    func testStrictHTMLAllowlistSanitizerBlocksXSSBypasses() throws {
        let ctx = try makeJSContext()
        let xssBlock = """
        <div>
        <img/src=x/onerror=alert(1)>
        <iframe srcdoc="<script>alert(1)</script>"></iframe>
        <svg onload=alert(1)><circle/></svg>
        <a href="javascript&#58;alert(1)">bad</a>
        <span style='background:url(javascript:1);color:#e5484d'>safe</span>
        </div>
        """
        ctx.setObject(xssBlock, forKeyedSubscript: "XSS_MD" as NSString)
        let html = ctx.evaluateScript("CarbonMarkdown.renderDocument(XSS_MD, {}).html")!.toString()!
        XCTAssertFalse(html.lowercased().contains("onerror="))
        XCTAssertFalse(html.lowercased().contains("<iframe"))
        XCTAssertFalse(html.lowercased().contains("<svg"))
        XCTAssertFalse(html.lowercased().contains("onload="))
        XCTAssertFalse(html.lowercased().contains("javascript"))
        XCTAssertFalse(html.lowercased().contains("url("))
        XCTAssertTrue(html.contains("color:#e5484d"))
        XCTAssertTrue(html.contains(">bad</a>"))
    }

    func testRenameRemapPreservesDirtyContentAndWatcherSurvivesAtomicSave() throws {
        let folder = tempDir.appendingPathComponent("notes")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent("draft.md")
        try "initial".write(to: file, atomically: true, encoding: .utf8)

        let tm = TabManager()
        let doc = DocumentModel()
        _ = try doc.load(from: file)
        doc.content = "Unsaved draft"
        doc.isDirty = true
        let (tab, _) = tm.openFileTab(url: file, loadedDoc: doc)

        // File rename preserves dirty state & unsaved text
        let renamedFile = folder.appendingPathComponent("renamed.md")
        try FileManager.default.moveItem(at: file, to: renamedFile)
        let affected1 = tm.remapPaths(from: file, to: renamedFile)
        XCTAssertEqual(affected1.count, 1)
        XCTAssertEqual(tab.doc.fileURL?.standardizedFileURL, renamedFile.standardizedFileURL)
        XCTAssertEqual(tab.doc.content, "Unsaved draft")
        XCTAssertTrue(tab.doc.isDirty)

        // Parent folder rename updates child tab path without losing edits
        let renamedFolder = tempDir.appendingPathComponent("notes-renamed")
        try FileManager.default.moveItem(at: folder, to: renamedFolder)
        let expectedChild = renamedFolder.appendingPathComponent("renamed.md")
        let affected2 = tm.remapPaths(from: folder, to: renamedFolder)
        XCTAssertEqual(affected2.count, 1)
        XCTAssertEqual(tab.doc.fileURL?.standardizedFileURL, expectedChild.standardizedFileURL)
        XCTAssertEqual(tab.doc.content, "Unsaved draft")
        XCTAssertTrue(tab.doc.isDirty)

        // Watcher survives self atomic save
        let watchFile = tempDir.appendingPathComponent("watched.md")
        try "v0".write(to: watchFile, atomically: true, encoding: .utf8)
        let wDoc = DocumentModel()
        wDoc.selfSaveIgnoreInterval = 0.05
        _ = try wDoc.load(from: watchFile)

        let exp = expectation(description: "Watcher fires after atomic self-save")
        final class FireBox: @unchecked Sendable { var fired = false }
        let box = FireBox()
        wDoc.startWatching {
            if !box.fired {
                box.fired = true
                exp.fulfill()
            }
        }
        _ = try wDoc.save(content: "v1-self", to: watchFile, lineEnding: "lf")
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
            try? "v2-external".write(to: watchFile, atomically: true, encoding: .utf8)
        }
        wait(for: [exp], timeout: 3.0)
        wDoc.stopWatching()
    }

    func testStagedImageRelocationAndMultiWindowSessionMerge() throws {
        let stagedDir = tempDir.appendingPathComponent("unsaved-assets")
        let destDir = tempDir.appendingPathComponent("saved-doc")
        try FileManager.default.createDirectory(at: destDir, withIntermediateDirectories: true)

        let fakePng = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        let stagedURL = try MediaExportUtils.saveStagedImageData(fakePng, ext: "png", stagedDir: stagedDir)
        let md = "First ![](\(stagedURL.path)) and second ![dup](\(stagedURL.path))"
        let destDoc = destDir.appendingPathComponent("note.md")

        let rewritten = MediaExportUtils.relocateStagedImagesInMarkdown(
            md,
            stagedDir: stagedDir,
            destDocURL: destDoc,
            action: "copy_assets",
            encodePath: false
        )
        XCTAssertFalse(rewritten.contains("unsaved-assets"))
        XCTAssertTrue(rewritten.contains("assets/\(stagedURL.lastPathComponent)"))
        XCTAssertTrue(FileManager.default.fileExists(atPath: destDir.appendingPathComponent("assets/\(stagedURL.lastPathComponent)").path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: stagedURL.path))

        // SessionStore.mergeSnapshots deduplicates file paths (preferring dirty) and preserves untitled drafts
        let fA = destDir.appendingPathComponent("a.md").path
        let fB = destDir.appendingPathComponent("b.md").path
        let s1 = SessionSnapshot(activeIndex: 0, tabs: [
            SessionTabEntry(path: fA, title: "a.md", scrollTop: 10, dirty: false),
            SessionTabEntry(path: nil, title: "未命名.md", scrollTop: 0, dirty: true, draftContent: "draft-1")
        ])
        let s2 = SessionSnapshot(activeIndex: 1, tabs: [
            SessionTabEntry(path: fA, title: "a.md", scrollTop: 50, dirty: true, draftContent: "dirty-A"),
            SessionTabEntry(path: fB, title: "b.md", scrollTop: 20, dirty: false)
        ])
        let merged = SessionStore.mergeSnapshots([s1, s2], preferredSnapshotIndex: 1)
        XCTAssertEqual(merged.tabs.count, 3)
        XCTAssertEqual(merged.tabs[0].draftContent, "dirty-A")
        XCTAssertTrue(merged.tabs[0].dirty)
        XCTAssertEqual(merged.tabs[1].draftContent, "draft-1")
        XCTAssertEqual(merged.tabs[2].path, fB)
        XCTAssertEqual(merged.activeIndex, 2)
    }

    func testJuiceURLAndFileLineParsingAndDocumentCustomTitle() throws {
        let openFileURL = URL(string: "juicemd://open?path=%2Ftmp%2FREADME.md&line=42&newWindow=1")!
        let parsedFile = JuiceLaunchRequest.parseURL(openFileURL)
        XCTAssertEqual(parsedFile, JuiceLaunchRequest(kind: .path(path: "/tmp/README.md", line: 42), newWindow: true))

        let stdinURL = URL(string: "juicemd://open?stdin=%2Ftmp%2Fjuicemd-stdin-abc.md&title=Git%20Diff")!
        let parsedStdin = JuiceLaunchRequest.parseURL(stdinURL)
        XCTAssertEqual(parsedStdin, JuiceLaunchRequest(kind: .stdin(tempPath: "/tmp/juicemd-stdin-abc.md", title: "Git Diff"), newWindow: false))

        XCTAssertNil(JuiceLaunchRequest.parseURL(URL(string: "https://example.com")!))
        XCTAssertNil(JuiceLaunchRequest.parseURL(URL(string: "juicemd://unknown?path=/tmp/a.md")!))

        let splitLine = JuiceLaunchRequest.parsePathAndLine("/nonexistent/docs/guide.md:108", fileExists: { _ in false })
        XCTAssertEqual(splitLine.path, "/nonexistent/docs/guide.md")
        XCTAssertEqual(splitLine.line, 108)

        let literalColon = JuiceLaunchRequest.parsePathAndLine("/existing/file:42", fileExists: { _ in true })
        XCTAssertEqual(literalColon.path, "/existing/file:42")
        XCTAssertNil(literalColon.line)

        let winDrive = JuiceLaunchRequest.parsePathAndLine("C:123", fileExists: { _ in false })
        XCTAssertEqual(winDrive.path, "C:123")
        XCTAssertNil(winDrive.line)

        let stdinDoc = DocumentModel(content: "# piped")
        stdinDoc.customTitle = "终端输入.md"
        XCTAssertEqual(stdinDoc.title, "终端输入.md")
    }

    func testTyporaEditorPreservesUntouchedRawMarkdownAndCleanState() throws {
        let ctx = try makeJSContext()
        let rawDoc = "# Title\nParagraph right below\n\n\nEnd with trailing newline\n"
        ctx.setObject(rawDoc, forKeyedSubscript: "__rawDoc" as NSString)
        let result = ctx.evaluateScript("""
            (function() {
                var fakeEl = { innerHTML: '', value: '', dataset: {}, className: '', addEventListener: function(){}, querySelector: function(){ return null; }, querySelectorAll: function(){ return []; }, appendChild: function(){}, style: {}, classList: { add:function(){}, remove:function(){}, toggle:function(){} } };
                window.document = { addEventListener: function(){}, createElement: function(){ return { innerHTML: '', value: '', dataset: {}, className: '', style: {}, classList: fakeEl.classList, appendChild: function(){} }; } };
                var ed = new TyporaEditor({
                    writeEl: fakeEl,
                    scrollerEl: fakeEl,
                    sourceViewEl: fakeEl,
                    sourceTextarea: fakeEl,
                    sourceGutter: fakeEl
                });
                ed.loadMarkdown(__rawDoc, true);
                var untouched = ed.getMarkdown();
                var dirtyBefore = ed.isDirty();
                return { untouched: untouched, dirtyBefore: dirtyBefore };
            })();
        """)?.toDictionary()
        XCTAssertEqual(result?["untouched"] as? String, rawDoc)
        XCTAssertEqual(result?["dirtyBefore"] as? Bool, false)
    }

    func testAnnotationStoreCRUDRemapAndMarkdownExport() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("juicemd-ann-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let fileURL = dir.appendingPathComponent("annotations.json")
        let store = AnnotationStore(fileURL: fileURL)
        let docPath = dir.appendingPathComponent("notes/guide.md").path

        let ann = DocumentAnnotation(
            id: "a1",
            docKey: docPath,
            quote: "Incremental AST editing",
            prefix: "Use ",
            suffix: " for speed",
            color: "green",
            note: "Core Phase 2 improvement"
        )
        store.upsert(ann)
        XCTAssertEqual(store.annotations(for: docPath).count, 1)

        // Persists across reload
        let reloaded = AnnotationStore(fileURL: fileURL)
        XCTAssertEqual(reloaded.annotations(for: docPath).first?.note, "Core Phase 2 improvement")
        XCTAssertEqual(reloaded.annotations(for: docPath).first?.color, "green")

        // Rename remaps annotations without losing data
        let newFolder = dir.appendingPathComponent("notes-renamed").path
        reloaded.remapPaths(from: dir.appendingPathComponent("notes").path, to: newFolder)
        XCTAssertTrue(reloaded.annotations(for: docPath).isEmpty)
        let movedKey = "\(newFolder)/guide.md"
        XCTAssertEqual(reloaded.annotations(for: movedKey).count, 1)

        // Export Markdown
        let md = AnnotationStore.exportMarkdown(docTitle: "guide.md", annotations: reloaded.annotations(for: movedKey))
        XCTAssertTrue(md.contains("# 《guide.md》阅读批注"))
        XCTAssertTrue(md.contains("> Incremental AST editing"))
        XCTAssertTrue(md.contains("**批注**：Core Phase 2 improvement"))

        // Delete cleans up
        let afterDelete = reloaded.delete(id: "a1", docKey: movedKey)
        XCTAssertTrue(afterDelete.isEmpty)
    }

    func testPDFOutlineBuilderHierarchyAndRealPDFInjection() throws {
        let headings = PDFOutlineBuilder.parseHeadings(from: [
            ["level": 1, "text": "Introduction"],
            ["level": 2, "text": "Background"],
            ["level": 3, "text": "History"],
            ["level": 2, "text": "Goals"],
            ["level": 1, "text": "Conclusion"]
        ])
        XCTAssertEqual(headings.count, 5)
        let parents = PDFOutlineBuilder.computeParentIndices(for: headings)
        XCTAssertEqual(parents, [nil, 0, 1, 0, nil])

        // Render a tiny real 1-page PDF containing the heading strings and verify PDFOutline injection
        let pdfURL = FileManager.default.temporaryDirectory.appendingPathComponent("juicemd-outline-\(UUID().uuidString).pdf")
        defer { try? FileManager.default.removeItem(at: pdfURL) }

        var mediaBox = CGRect(x: 0, y: 0, width: 612, height: 792)
        guard let consumer = CGDataConsumer(url: pdfURL as CFURL),
              let ctx = CGContext(consumer: consumer, mediaBox: &mediaBox, nil) else {
            XCTFail("Failed to create PDF context")
            return
        }
        ctx.beginPDFPage(nil)
        ctx.endPDFPage()
        ctx.closePDF()

        let _ = PDFOutlineBuilder.injectOutline(into: pdfURL, headings: headings)
        guard let pdfDoc = PDFDocument(url: pdfURL), let root = pdfDoc.outlineRoot else {
            XCTFail("Expected PDFOutline root after injection")
            return
        }
        XCTAssertEqual(root.numberOfChildren, 2)
        let intro = root.child(at: 0)
        XCTAssertEqual(intro?.label, "Introduction")
        XCTAssertEqual(intro?.numberOfChildren, 2)
        XCTAssertEqual(intro?.child(at: 0)?.label, "Background")
        XCTAssertEqual(intro?.child(at: 0)?.child(at: 0)?.label, "History")
        XCTAssertEqual(intro?.child(at: 1)?.label, "Goals")
        XCTAssertEqual(root.child(at: 1)?.label, "Conclusion")
    }

    func testUpdateHelperValidationSelectionAndApplyScriptSwap() throws {
        // URL allowlist
        XCTAssertTrue(UpdateHelper.isAllowedDownloadURL(URL(string: "https://github.com/cht-ux/JuiceMD/releases/download/v2.4.0/JuiceMD-2.4.0-macOS-universal.dmg")!))
        XCTAssertTrue(UpdateHelper.isAllowedDownloadURL(URL(string: "https://objects.githubusercontent.com/some/path")!))
        XCTAssertTrue(UpdateHelper.isAllowedDownloadURL(URL(string: "https://release-assets.githubusercontent.com/some/path")!))
        XCTAssertFalse(UpdateHelper.isAllowedDownloadURL(URL(string: "http://github.com/cht-ux/JuiceMD/releases/download/v2.4.0/x.dmg")!))
        XCTAssertFalse(UpdateHelper.isAllowedDownloadURL(URL(string: "https://evilgithubusercontent.com/x.dmg")!))
        XCTAssertFalse(UpdateHelper.isAllowedDownloadURL(URL(string: "https://example.com/x.dmg")!))

        // SHA-256 parsing
        let goodHash = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90"
        let multiLine = """
        0000000000000000000000000000000000000000000000000000000000000000  other.dmg
        \(goodHash.uppercased()) *JuiceMD-2.4.0-macOS-universal.dmg
        """
        XCTAssertEqual(UpdateHelper.parseSHA256ChecksumFile(multiLine, expectedFileName: "JuiceMD-2.4.0-macOS-universal.dmg"), goodHash)
        XCTAssertNil(UpdateHelper.parseSHA256ChecksumFile("not-a-hash  file.dmg"))

        // Asset selection requires matching .sha256 on trusted HTTPS host
        let assets: [[String: Any]] = [
            ["name": "JuiceMD-2.4.0-macOS-universal.dmg", "browser_download_url": "https://github.com/cht-ux/JuiceMD/releases/download/v2.4.0/JuiceMD-2.4.0-macOS-universal.dmg", "size": 123456],
            ["name": "JuiceMD-2.4.0-macOS-universal.dmg.sha256", "browser_download_url": "https://github.com/cht-ux/JuiceMD/releases/download/v2.4.0/JuiceMD-2.4.0-macOS-universal.dmg.sha256", "size": 96],
            ["name": "JuiceMD-2.4.0-Windows-x64-Setup.exe", "browser_download_url": "https://github.com/cht-ux/JuiceMD/releases/download/v2.4.0/JuiceMD-2.4.0-Windows-x64-Setup.exe", "size": 999]
        ]
        let pair = UpdateHelper.selectMacAsset(from: assets)
        XCTAssertEqual(pair?.assetName, "JuiceMD-2.4.0-macOS-universal.dmg")
        XCTAssertEqual(pair?.sha256Name, "JuiceMD-2.4.0-macOS-universal.dmg.sha256")
        XCTAssertNil(UpdateHelper.selectMacAsset(from: [assets[0]]))

        // Installability guards
        XCTAssertEqual(
            UpdateHelper.evaluateInstallability(bundleURL: URL(fileURLWithPath: "/Volumes/JuiceMD/JuiceMD.app")),
            .unsupported(reason: "当前正在磁盘映像 (.dmg) 内运行，请先拖入「应用程序」文件夹后再更新。")
        )

        // End-to-end atomic swap test with fake .app bundle (spaces in path, relaunch disabled)
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent("juicemd update test \(UUID().uuidString)")
        let stageDir = root.appendingPathComponent("stage")
        let targetApp = root.appendingPathComponent("JuiceMD.app")
        let stagedApp = stageDir.appendingPathComponent("JuiceMD.app")
        let scriptURL = stageDir.appendingPathComponent("apply.sh")
        defer { try? fm.removeItem(at: root) }

        try fm.createDirectory(at: targetApp.appendingPathComponent("Contents"), withIntermediateDirectories: true)
        try fm.createDirectory(at: stagedApp.appendingPathComponent("Contents"), withIntermediateDirectories: true)
        try "2.3.0".write(to: targetApp.appendingPathComponent("Contents/version.txt"), atomically: true, encoding: .utf8)
        try "2.4.0".write(to: stagedApp.appendingPathComponent("Contents/version.txt"), atomically: true, encoding: .utf8)

        let script = UpdateHelper.buildMacApplyScript(relaunch: false)
        try script.write(to: scriptURL, atomically: true, encoding: .utf8)
        try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: scriptURL.path)

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/sh")
        // PID 999999 is not running so script proceeds immediately without waiting.
        proc.arguments = [scriptURL.path, "999999", stagedApp.path, targetApp.path, stageDir.path]
        try proc.run()
        proc.waitUntilExit()
        XCTAssertEqual(proc.terminationStatus, 0)
        XCTAssertEqual(try String(contentsOf: targetApp.appendingPathComponent("Contents/version.txt"), encoding: .utf8), "2.4.0")
        XCTAssertFalse(fm.fileExists(atPath: stageDir.path))
    }
}
