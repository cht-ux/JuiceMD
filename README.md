# JuiceMD

跨平台轻量级 Markdown 阅读与写作应用，支持 **macOS 14.0+**（Swift + AppKit + WKWebView 原生构建，Apple Silicon & Intel Universal）与 **Windows 10/11**（Electron 桌面构建，x64 & ARM64）。整体交互与排版体验深度致敬 **Typora**，内置 AI 划词翻译、沉浸式双语对照与 AI 划词多轮问答。

## 特性一览

- **双平台原生体验**：
  - **macOS**：Swift + AppKit + WKWebView 原生构建，零外部运行时依赖，提供 Universal（`arm64` + `x86_64`）`.dmg`。
  - **Windows**：Windows 10/11 现代一体化无边框标题栏（自动适配深浅主题与 DPI 缩放）、左上角集成完整菜单、Windows Hello/DPAPI (`safeStorage`) 安全密钥存储、资源管理器集成与回收站删除，提供 `Setup.exe` 安装版与 `Portable.exe` 绿色便携版（`x64` & `arm64`）。
- **浏览器式多标签栏**：同时打开多个 Markdown 文档，支持拖拽排序、独立滚动位置记忆、同名文件自动标注父目录、右键菜单（关闭其他 / 关闭右侧 / 复制路径 / 在访达或文件资源管理器中显示）与中键快速关闭。
- **Typora 风格无缝实时预览**：阅读与编辑共享同一画布；点击标题、段落、代码块、公式块或表格即可原地编辑，失焦或按 `Esc` 立即恢复纯净排版。
- **只读阅读与源码模式**：支持一键切换只读阅读模式（macOS `⌘⇧R` / Windows `Ctrl+Shift+R`，锁定编辑、单击跳转链接）与带行号的源代码模式（`⌘/` / `Ctrl+/`）。
- **AI 阅读增强（可选）**：
  - **划词即时翻译 (`⌥T` / `Alt+T`)**：流式输出译文，自动识别中英互译与多种目标语言，支持直接替换原文或复制。
  - **沉浸式双语对照 (`⌃⌘T` / `Ctrl+Alt+T`)**：按视口分批智能翻译段落与表格单元格，支持本地翻译缓存与一键切换对照视图。
  - **AI 划词多轮问答 (`⌥A` / `Alt+A`)**：结合选中文本与上下文进行多轮对话，支持思考过程折叠展示。
  - **自定义模型与本地缓存**：兼容 DeepSeek 及标准 OpenAI `/v1` 接口；模型列表拉取后持久化保存，密钥与本地缓存均安全存储在系统本地目录。
- **经典三标签侧边栏 (`⌘⇧L` / `Ctrl+Shift+L`)**：
  - **文件树（Files）**：打开文件夹作为工作区、文件名过滤、新建文件/子文件夹、重命名、移到废纸篓/回收站及最近打开记录。
  - **实时大纲（Outline）**：自动提取 H1–H6 目录，支持滚动高亮定位（Scroll-Spy）与平滑跳转。
  - **工作区全文检索（`⌘⇧F` / `Ctrl+Shift+F`）**：支持大小写、正则表达式以及未保存标签页实时内容匹配，按文件分组展示高亮预览并点击直达对应行。
- **会话与草稿自动恢复**：自动记住上次打开的多标签页、激活状态、阅读滚动进度及未保存草稿，重启应用即刻衔接上次阅读与写作。
- **图片与图表灯箱预览 + 6 类离线图表**：点击文档图片或 Mermaid 图表即可进入全屏灯箱缩放/平移查看，图表支持一键复制 SVG 或导出高清 PNG / SVG；离线 Mermaid 原生支持流程图（含 `subgraph` 子图与 `BT`/`RL` 方向）、时序图（含自调用/`Note`/`loop`/`alt`）、饼图（`pie`）、状态图（`stateDiagram-v2`）、类图（`classDiagram`）与甘特图（`gantt`）。
- **6 套精选主题、排版精调与跟随系统深浅色**：**GitHub**、**Newsprint**、**Pixyll**、**Gothic**、**Night** 与专属 **Carbon** 深色主题，支持跟随 macOS / Windows 系统日夜外观自动切换；内置正文字体 / 等宽代码字体预设与自定义、正文行高调节、代码块行号/长行折行开关，以及实时生效并随 HTML 导出的自定义 CSS。
- **Typora 级轻量写作体验**：支持括号与 Markdown 符号自动补全/选中包裹、可配 Tab 缩进与列表符号、剪贴板截图直接粘贴保存为本地图片并自动插入链接（支持 `./assets` / `./文件名.assets` / 自定义子目录及 URL 编码）、自动保存与外部改动重载策略、保存换行符格式控制（LF / CRLF / 保持原格式），以及可选英文拼写检查、GFM 软换行和 `:emoji:` 短代码渲染。
- **100% 离线 Markdown 扩展**：GFM 表格（悬浮对齐与增删行列工具栏）、可点击任务列表、脚注、YAML Front Matter、`[TOC]`、GitHub Callouts、16+ 语言语法高亮、离线 LaTeX 数学公式与内置 Emoji 短代码。
- **导出、配置便携与系统集成**：支持原生分页 **PDF**（深色主题导出可自动切换为浅色主题排版，自定义 A4/Letter 纸张与边距）、独立 **HTML**（支持本地图片 Base64 内嵌防裂图）、导入/导出不含密钥的 JSON 配置文件、内置快捷键一览检索面板与 GitHub Releases 更新检查。

## 安装方法

### 方式一：下载预编译安装包（推荐）

前往仓库的 **Releases** 页面下载对应系统版本：

- **macOS**：`JuiceMD-*-macOS-universal.dmg`（支持 M 系列 & Intel Mac），打开后将 `JuiceMD.app` 拖入「应用程序（Applications）」文件夹。
- **Windows**：
  - 安装版：`JuiceMD-*-Windows-x64-Setup.exe`（或 ARM64 版 `arm64-Setup.exe`）
  - 便携版：`JuiceMD-*-Windows-x64-Portable.exe`（免安装双击即用）

> [!NOTE]
> - **macOS 首次打开提示**：开源版本目前使用 Ad-hoc 签名而未经过 Apple Developer ID 公证。若提示“无法验证开发者”或“已损坏”，请运行 `xattr -cr /Applications/JuiceMD.app`，或在「系统设置 → 隐私与安全性」点击「仍要打开」。
> - **Windows SmartScreen 提示**：开源版本未使用商业 Authenticode 证书签名，首次运行若出现 Windows Defender SmartScreen 拦截，点击「更多信息 → 仍要运行」即可。

### 方式二：从源码构建

```bash
git clone https://github.com/cht-ux/JuiceMD.git
cd JuiceMD
```

#### macOS 构建与测试
环境要求：macOS 14.0+，Xcode 15+ / Swift 5.9+。

```bash
make app            # 构建本机 arm64: dist/JuiceMD.app
make app-universal  # 构建 Universal (arm64 + x86_64): dist/JuiceMD.app
make dmg            # 打包 Universal DMG
make test           # 运行 macOS Swift + JS 单元测试
```

#### Windows 构建与测试
环境要求：Windows 10/11，Node.js 20+。

```bash
cd windows
npm install
npm start           # 开发模式直接启动 Windows 应用
npm test            # 运行 Windows 核心模块与渲染引擎测试
npm run dist:x64    # 打包 Windows x64 Setup.exe 与 Portable.exe (输出到 windows/dist)
npm run dist:arm64  # 打包 Windows ARM64 Setup.exe 与 Portable.exe
```

## 常用快捷键

| macOS | Windows | 功能 |
| :--- | :--- | :--- |
| `⌘T` / `⌘W` | `Ctrl+T` / `Ctrl+W` | 新建标签页 / 关闭当前标签页 |
| `⌘⇧[` / `⌘⇧]` / `⌃Tab` | `Ctrl+Shift+[` / `Ctrl+Shift+]` / `Ctrl+Tab` | 切换上一个 / 下一个标签页 |
| `⌘O` / `⌥⌘O` | `Ctrl+O` / `Ctrl+Alt+O` | 打开文件 / 打开文件夹 |
| `⌘⇧O` | `Ctrl+Shift+O` | 快速打开工作区文件 |
| `⌘S` / `⌘⇧S` | `Ctrl+S` / `Ctrl+Shift+S` | 保存 / 另存为 |
| `⌘⇧L` | `Ctrl+Shift+L` | 显示或隐藏侧边栏 |
| `⌘/` | `Ctrl+/` | 切换源代码模式 |
| `⌘⇧R` | `Ctrl+Shift+R` | 切换只读阅读模式 |
| `⌥T` / `⌥A` | `Alt+T` / `Alt+A` | 划词翻译 / AI 划词问答 |
| `⌃⌘T` | `Ctrl+Alt+T` | 开关沉浸式双语对照阅读 |
| `F8` / `F9` | `F8` / `F9` | 专注模式 / 打字机模式 |
| `⌘F` / `⌥⌘F` | `Ctrl+F` / `Ctrl+H` (或 `Ctrl+Alt+F`) | 查找 / 查找并替换 |
| `⌘⇧F` | `Ctrl+Shift+F` | 在工作区文件夹中全文搜索 |
| `⌘1` ~ `⌘6` / `⌘0` | `Ctrl+1` ~ `Ctrl+6` / `Ctrl+0` | 设置 1~6 级标题 / 正文段落 |
| `⌘B` / `⌘I` / `⌘U` / `⌘K` | `Ctrl+B` / `Ctrl+I` / `Ctrl+U` / `Ctrl+K` | 加粗 / 斜体 / 下划线 / 插入链接 |
| `⌘=` / `⌘-` / `⌥⌘0` | `Ctrl+=` / `Ctrl+-` / `Ctrl+Alt+0` | 放大 / 缩小 / 重置字号 |
| `⌘V` (剪贴板图片) | `Ctrl+V` (剪贴板图片) | 保存截图为本地图片并自动插入 |
| `⌘,` | `Ctrl+,` | 打开独立设置窗口 |
| `⌘\` | `Ctrl+\` | 开关左右分屏对比 |
| `⌘P` | `Ctrl+P` | 打印文档 |

## 更新日志

### v2.5.3
- **侧边栏「搜索」与「批注」窄屏排版修复**：
  - `#workspace-search-input` 补齐与 `#file-filter` 一致的基础样式与 Liquid Glass 聚焦描边，消除放大镜图标重叠与系统默认粗蓝框；「搜索」栏改为上下两行紧凑排版（全宽搜索框 + 状态文字与 `Aa` / `.*` 开关），彻底解决 `180px` 最小宽度下按钮溢出。
  - 「批注」筛选工具栏收紧间距与圆点尺寸，最小宽度下单行完整展示。
- **无损包体精简（零功能删减，macOS Universal `7.1 MB → 4.0 MB`，缩减约 44%）**：
  - 移除 `JuiceMD.app/Contents/Resources/` 中与 `WebResources` 完全重复的 `JuiceMD_JuiceMD.bundle`（节省 `1.3 MB`）。
  - Release 构建新增 `-Xlinker -dead_strip`，签名前对 `JuiceMD` 与 `JuiceMDQuickLook` 执行 `strip -x -S`（主二进制 `3.4 MB → 2.2 MB`）。
  - `AppIcon.icns` 内嵌 PNG 的 `IDAT` 数据块按 zlib level 9 无损重压（`776 KB → 426 KB`，像素完全一致）。
  - 构建期对拷贝进 `.app` 与 `.appex` 的非 bundle JS/CSS 执行 `--minify-whitespace --minify-syntax` 压缩（保留源码可读性，`WebResources` `1.3 MB → 1.1 MB`，`.appex` `352 KB → 268 KB`）。
- **Windows 打包压缩优化**：`windows/package.json` 启用 `compression: "maximum"` 以进一步减小安装包体积。

### v2.5.0
- **应用内一键下载、校验并重启更新（双端）**：
  - 检测到 GitHub Releases 新版本后，无需跳转浏览器，在设置窗口（或菜单栏「检查更新…」弹窗）直接点击「立即更新并重启」，显示下载进度条与百分比，并在后台完成 HTTPS 域名白名单、重定向校验及 `.sha256` 完整性校验。
  - macOS 自动挂载 DMG、校验 Bundle ID / 防降级 / `codesign` 签名，退出确认（保留未保存文档提示）后通过脱离进程的原子脚本替换 `.app` 并重启；Windows 区分 NSIS 安装版（`/S` 静默升级）与便携版（备份/替换/回滚），退出后由 PowerShell 脚本完成升级并自动重启。
- **侧边栏 4 标签窄屏防溢出修复**：
  - 修复侧边栏拖至最小宽度（`180px`）时 `文件 / 大纲 / 搜索 / 批注` 顶出 Liquid Glass 胶囊与侧边栏边界的问题（补齐 `min-width: 0`、`overflow: hidden` 与统一紧凑内边距）。
- **CodeMirror 6 增量 AST 无缝 Live Preview 内核**：
  - 新增 `editor-src/`（`@codemirror/state` / `view` / `lang-markdown` / `@lezer/markdown` / `search` + `esbuild`）打包为离线自包含的 `cm6-editor.bundle.js`。
  - 默认切换至 CodeMirror 6 内核（可在「设置 → 编辑器 → 编辑内核」切回经典块级编辑）：可见视口增量解析、精准落光标、跨段选区、光标移出自动隐藏 Markdown 语法标记、可点击任务复选框、行内图片 / `$$` 数学公式 / Mermaid 块级预览组件、原生撤销重做及虚拟化源码高亮模式（`⌘/` / `Ctrl+/`）。
  - 切换只读阅读模式、双语对照阅读或打印导出时，自动无损同步至富文本 `#write` 画布。
- **「深读·轻写」阅读能力增强（双端共享）**：
  - **Git 零污染高亮批注**：高亮与批注持久化至应用数据目录侧车文件 `annotations.json`（macOS `AnnotationStore.swift` / Windows `annotation-store.js`），绝不修改原 `.md` 文件或污染 `git status`。采用 W3C TextQuoteSelector（`quote + prefix + suffix`）锚定，支持黄/绿/蓝/粉四色高亮、批注气泡、侧边栏「批注」面板筛选与跳转、文件/目录重命名自动迁移路径，以及一键导出为 Markdown 笔记标签页。
  - **悬停链接卡片预览**：悬停页内 `#anchor` 显示目标标题与上下文摘要；悬停工作区内本地 `.md` 链接通过受沙盒路径限制的 `peekLocalMarkdown` 读取首部预览标题、摘要、大纲与词数（支持直接打开或右侧分屏）；外链仅展示域名与协议提示，不主动发起网络请求。
  - **中西文自动微距精排（视觉渲染）**：通过 `text-autospace` 与不可选中的零污染 DOM 微距节点（`aria-hidden`、`user-select: none`）改善中英混排观感，不向原文件或剪贴板写入多余空格。
- **本地离线翻译与 PDF 原生目录书签**：
  - **macOS 原生离线翻译 + Ollama 零配置兜底**：支持翻译引擎优先级（自动兜底 / 云端 API / 本地 Ollama / macOS 26+ `Translation.framework` 原生离线翻译），无 API Key 时自动探测本机 `http://127.0.0.1:11434/api/tags` 免 Key 调用本地模型，并在 macOS 26+ 且已下载语言包时回退至系统离线 `TranslationSession`。
  - **带原生目录书签树的 PDF 导出**：macOS 导出 PDF 后由 `PDFKit`（`PDFOutlineBuilder.swift`）按 `H1–H6` 标题层级注入真实可点击的 `PDFOutline` 书签树；Windows 启用 Electron 34 `printToPDF` 的 `generateDocumentOutline: true`。

### v2.3.0
- **macOS 26+ 原生 Liquid Glass 液态玻璃适配**：
  - 主窗口与独立设置窗口（`⌘,`）侧边栏升级为贴边原生 `NSGlassEffectView(style: .regular)`，移除预模糊的 `NSVisualEffectView` 底衬与外缩裂隙，红黄绿窗口按钮间距恢复自然。
  - 新增 `glassTintColor(for:)` 随 6 套主题与实时预览同步柔和着色，避免高饱和壁纸色差干扰侧边栏文字阅读；macOS 14–25 自动回退为 `NSVisualEffectView`，Windows 保持 Mica / 纯色兼容。
  - 主窗口采用全出血滚动画布与顶部悬浮胶囊标签栏/工具胶囊（`backdrop-filter` 高光描边），底部统一为整条磨砂玻璃状态栏以防正文截字；设置窗口顶/底栏统一磨砂并增加底部留白。
- **浏览器式拖拽分屏交互升级**：
  - 支持直接从标签栏或文件树拖拽标签/文件至编辑区左/右半区，实时显示半透明释放提示框并在右侧以可编辑预览模式打开（自动复用已有标签及未保存草稿）；新增左右窗格互换按钮（`⇄`），并修复双编辑器并发粘贴重复插图的问题。
- **修复多文档切换误标「已修改」与 macOS 启动崩溃**：
  - `TyporaEditor` 新增 `_originalMarkdown` 与 `_hasUserEdited` 脏状态追踪，未编辑文档切换/退出时原样保留换行与末尾空行，撤销回原文自动恢复干净状态，切页时清理延迟同步定时器，双端 `snapshotActiveTab()` 仅在确认编辑后标记 `isDirty`。
  - 修复 macOS `WKWebView.loadFileURL` 携带查询参数抛出 `NSInvalidArgumentException` 导致启动无窗口的问题，改由 `WKUserScript` 在 `.atDocumentStart` 注入 `window.__JUICE_BOOT__` 启动参数（保留 Electron 查询参数回退）。

### v2.2.0
- **原生混合外壳与系统级材质（Phase 1 去套壳化）**：
  - **100% 原生右键菜单**：文件树、标签页与编辑区（选区/链接/图片/空白画布）全面切换为 macOS 原生 `NSMenu`（配 SF Symbols 图标、原生词典查询与系统共享面板）及 Windows 原生 Electron `Menu.popup()`，彻底摆脱 HTML `<div>` 菜单边界限制。
  - **原生毛玻璃 / Mica 窗口材质**：macOS 侧边栏与设置页侧边栏接入 `NSVisualEffectView(material: .sidebar, blendingMode: .behindWindow)` 并实时同步侧边栏拖拽宽度与收起动画；Windows 11（Build 22621+）自动启用原生 Mica 背景材质（Windows 10 优雅回退为纯色背景）。
- **独立原生设置窗口 (`⌘,` / `Ctrl+,`)**：将 6 标签设置中心抽离为独立可拖动窗口（`settings.html` + `js/settings.js`），不再使用半透明遮罩覆盖主文档；调整主题、字号、行高、字体或自定义 CSS 时实时预览到全部主窗口，取消或关闭自动还原。
- **左右双栏分屏对比 (`⌘\` / `Ctrl+\`)**：支持当前文档「实时预览 ↔ Markdown 源码」同步分屏，以及从文件树或标签页右键「在右侧分屏打开」两篇独立文档（独立滚动、独立模式切换预览/源码/只读、焦点感知 `⌘S`/`Ctrl+S` 保存与拖拽调整比例）。
- **`juice` 命令行工具与 `juicemd://` URL Scheme**：
  - macOS 新增内置 `scripts/juice` 与一键安装入口（`JuiceMD → 安装 juice 命令行工具…` 及设置页），支持 `juice .`、`juice README.md:42` 行号跳转、`-n` 新窗口以及 `git diff | juice` 标准输入管道渲染为新标签页。
  - 双端统一支持 `juicemd://open?path=...&line=...&stdin=...` 协议唤醒与 `file:line` 参数解析（兼容 Windows 盘符路径）。
- **macOS Finder 空格键 Quick Look 预览扩展**：新增内置 `JuiceMDQuickLook.appex`（`QLPreviewProvider` + `JavaScriptCore` 数据型 HTML 预览，声明 `net.daringfireball.markdown` 类型），在访达选中 `.md` 文件按空格即可离线渲染代码高亮、LaTeX 数学公式、6 类 Mermaid SVG 图表、表格、Callouts 并自动适配系统深浅色。

### v2.1.0
- **修复自动补全破坏代码块与加粗输入**：重写 Markdown 感知的自动配对状态机（`TyporaEditor.computeAutoPairEdit`），连续输入三个反引号不再误补成四个，`**加粗**` 与单个 `*` 列表/乘法均可正常输入，同时支持 `~~~` 围栏代码块触发与默认代码块语言回退。
- **修复重命名覆盖未保存内容与父目录重命名断链**：重命名已打开的文件或其父文件夹时，改为无损更新标签路径并重绑文件监听（`TabManager.remapPaths` / `DocumentModel.updateFileURL`），完整保留内存中的未保存编辑。
- **加固 Markdown HTML 与 URL 安全消毒（防御 XSS → 本地桥接攻击）**：将黑名单正则替换为纯 JS 规范化白名单消毒器（拦截 `<img/src=x/onerror=...>`、`<iframe>`/`<svg>`、单引号 `style='...'` 及 HTML 实体编码 `javascript&#58;` 等绕过手段），并在打开本地链接时拦截直接执行可执行程序文件。
- **修复原子保存后外部修改监听（热重载）失效**：文件监听在原子写盘、自保存或外部重命名后自动重新绑定新 inode。
- **修复可视化表格编辑撤销栈异常**：表格单元格编辑接入防抖撤销历史并修复 `⌘Z`/`Ctrl+Z` 提前回退丢失改动的问题，同时支持单元格拼写检查联动。
- **加固自动保存、异步竞态与静默落盘**：切页或失焦时自动保存全部已修改的关联标签页，异步回调二次校验目标 `activeTabID` 防止串写，自动保存静默执行不再反复弹出 Toast。
- **修复 Windows 原生拼写检查未生效**：启用 Electron `webPreferences.spellcheck` 并通过 `session.setSpellCheckerEnabled` 动态联动设置开关。
- **多窗口设置同步与会话合并**：修复 `⌘N`/`Ctrl+N` 重复恢复旧会话的问题，设置保存/导入/重置实时广播至全部已打开窗口；退出应用前先快照全部窗口当前编辑块并合并多窗口会话（`SessionStore.mergeSnapshots`）。
- **未保存文档图片暂存与首次保存自动归档**：在未落盘文档粘贴或拖入图片时先安全暂存至应用数据目录，首次保存或另存为时自动迁移至目标文档对应资源目录并改写为相对路径。

### v2.0.0
- **全新 6 标签轻量化设置中心（`通用` / `外观与排版` / `编辑器` / `图片与导出` / `AI 翻译` / `AI 问答`）**：
  - **通用与文件管理**：支持启动行为选择（恢复上次会话与草稿 / 欢迎文档 / 空白页）、可配延迟自动保存（含失焦自动落盘）、保存换行符控制（保持原格式 / `LF` / `CRLF`）、默认新建扩展名（`.md` / `.markdown`）、外部修改处理策略（静默重载 / 弹窗确认）、配置 JSON 导入导出（严格排除 API Key）与一键检查 GitHub Releases 更新。
  - **外观与排版精调**：新增正文行高滑动条（`1.30–2.30`）、正文字体与等宽代码字体预设/自定义输入、代码块行号显示开关、底部字数统计栏开关、自定义 CSS 实时注入，以及外观主题跟随系统深浅色自动切换。
  - **编辑器体验升级**：支持括号与 Markdown 符号自动补全及选中包裹、Tab 缩进宽度（2/4 空格）与默认无序列表前缀（`-`/`*`/`+`）、新建代码块默认语言、代码块长行自动折行、英文拼写检查、GFM 单回车换行与内置 Emoji 短代码（`:rocket:` 等）。
  - **图片粘贴归档与导出增强**：支持剪贴板截图 `⌘V`/`Ctrl+V` 直接落盘并插入 Markdown 图片（支持 `./assets`、`./文件名.assets`、自定义目录与路径 URL 编码）；导出 PDF 时支持深色主题自动切为浅色、A4/Letter 纸张与页面边距设置，修复 macOS 原生 PDF 导出分页问题；独立 HTML 导出支持本地图片 Base64 内嵌。
  - **内置快捷键一览面板**：帮助菜单与设置页提供可实时搜索筛选的快捷键参考面板，双平台自动适配展示 `⌘`/`⌥` 与 `Ctrl`/`Alt`。
- **工作区跨文件全文检索 (`⌘⇧F` / `Ctrl+Shift+F`)**：侧边栏新增「搜索」面板，支持区分大小写与正则表达式检索当前文件夹所有 Markdown 文档及未保存标签页正文，点击结果直达目标文件对应行并高亮闪烁提示。
- **会话与未保存草稿自动恢复**：重启应用自动恢复上次打开的多标签页、激活页签、滚动位置及未保存草稿内容。
- **图片与图表灯箱预览 + 离线 Mermaid 扩充**：点击图片或 Mermaid 图表进入全屏灯箱缩放平移、复制 SVG / 导出 PNG 与 SVG；离线 Mermaid 新增 `subgraph`、`BT`/`RL`、更多节点造型、时序图交互框以及 `pie`、`stateDiagram-v2`、`classDiagram`、`gantt`。

### v1.1.2
- 修复 Windows 版关闭窗口/退出应用时因 `BrowserWindow` `closed` 事件中访问已销毁 `webContents` 导致的 `TypeError: Object has been destroyed` 主进程弹窗报错，并加固窗口/渲染器生命周期销毁检查

### v1.1.1
- 全新设计 **JuiceMD 双平台应用图标（鲜橙文档页 / Fresh Citrus Doc）**：同步升级 macOS `.icns`（16–1024px）与 Windows `.ico`（16–256px）生成脚本，突出 `JUICE` 品牌标识、鲜橙切片与书签/高亮阅读文档视觉元素

### v1.1.0
- 新增完整 **Windows 10/11 桌面端适配**（Electron + x64 & ARM64 NSIS 安装包 / Portable 便携版）
- 实现跨平台共享前端架构：自动映射 `Ctrl`/`Alt` 快捷键与提示文案、Windows 一体化标题栏控制按钮适配、内嵌菜单按钮及 Fluent/Segoe UI 字体系统
- 支持 Windows 文件双击关联、资源管理器拖放、回收站删除、Windows DPAPI 安全密钥存储与 UTF-16LE BOM 文件自动读取
- 扩充 GitHub Actions CI & Release 工作流：同步自动构建与发布 macOS DMG 与 Windows x64/ARM64 安装包

### v1.0.0
- 首个开源版本：macOS Apple Silicon & Universal 原生 Typora 风格 Markdown 阅读与写作应用

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
