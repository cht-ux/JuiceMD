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
- **6 套精选主题与跟随系统深浅色**：**GitHub**、**Newsprint**、**Pixyll**、**Gothic**、**Night** 与专属 **Carbon** 深色主题，支持跟随 macOS / Windows 系统日夜外观自动切换，并自动联动原生窗口外观。
- **100% 离线 Markdown 扩展**：GFM 表格（悬浮对齐与增删行列工具栏）、可点击任务列表、脚注、YAML Front Matter、`[TOC]`、GitHub Callouts、16+ 语言语法高亮、离线 LaTeX 数学公式。
- **系统深度集成**：文件双击关联打开、拖放 `.md`/文件夹/本地图片、相对路径图片加载（含 UTF-16LE/UTF-8 BOM 自动识别）、外部编辑自动热重载，以及原生分页 **PDF**、独立 **HTML** 导出和打印。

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
| `⌘,` | `Ctrl+,` | 打开设置 |
| `⌘P` | `Ctrl+P` | 打印文档 |

## 更新日志

### v1.2.0
- **工作区跨文件全文检索 (`⌘⇧F` / `Ctrl+Shift+F`)**：侧边栏新增「搜索」面板，支持区分大小写与正则表达式检索当前文件夹所有 Markdown 文档及未保存标签页正文，点击结果直达目标文件对应行并高亮闪烁提示
- **会话与未保存草稿自动恢复**：重启应用自动恢复上次打开的多标签页、激活页签、滚动位置及未保存草稿内容（可在「设置 → 通用与外观」随时开关）
- **图片与图表灯箱预览 + 离线 Mermaid 大幅扩充**：
  - 点击文档内图片或 Mermaid 图表可开启灯箱查看，支持滚轮缩放、拖拽平移、1:1 切换以及图表一键复制 SVG / 导出 PNG 与 SVG
  - 离线 Mermaid 引擎新增 `subgraph` 子图容器、`BT`/`RL` 方向、圆柱/子程序/六边形等节点形状、时序图自调用/`Note`/`loop`/`alt`、以及 `pie` 饼图、`stateDiagram-v2` 状态图、`classDiagram` 类图与 `gantt` 甘特图
- **外观主题自动跟随系统深浅色**：主题菜单、气泡选择器与设置页新增「跟随系统深浅色」，可分别指定浅色/深色配对主题并在系统日夜切换时即时联动
- **修复 macOS 原生 PDF 导出分页问题**：改用分页打印管道渲染导出 PDF，完整应用 `@media print` 排版与分页断行规则，消除侧边栏/标题栏干扰与长文档截断问题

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
