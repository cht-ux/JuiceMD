---
title: 欢迎使用 JuiceMD
author: JuiceMD
platform: macOS & Windows
---

# 欢迎使用 JuiceMD

**JuiceMD** 是一款支持 **macOS（Apple Silicon / Intel）与 Windows 10/11** 的轻量级 Markdown 阅读与写作应用，整体结构、交互体验与视觉风格深度致敬 **Typora**。

> [!TIP]
> 直接点击任意段落、标题、代码块或表格即可像 Typora 一样**原地无缝编辑**；按 <kbd>Esc</kbd> 或点击空白处即刻恢复纯净排版。如果你只想专注阅读，可以按 <kbd>⌘⇧R</kbd>（Windows 为 <kbd>Ctrl+Shift+R</kbd>）或点击左下角锁图标进入**只读阅读模式**。

[TOC]

## 1. 核心设计亮点

- **所见即所得实时渲染**：无割裂的双栏分屏，阅读与写作共享同一张优雅的纸面画布。
- **Typora 经典侧边栏 (`⌘⇧L`)**：支持 **文件树（Files）**、**大纲（Outline）** 与 **工作区全文检索（`⌘⇧F`）** 三标签切换，滚动文档时大纲自动高亮当前章节，全文检索支持正则并直达对应行。
- **6 套精选内置主题**：完整复刻 Typora 经典的 **GitHub**、**Newsprint**、**Pixyll**、**Gothic**、**Night**，以及 JuiceMD 专属的 **Carbon** 碳黑主题，并支持**跟随系统深浅色自动切换**。
- **沉浸式阅读与写作模式**：支持 **只读阅读 (`⌘⇧R`)**、**源代码模式 (`⌘/`)**、**专注模式 (`F8`)**、**打字机模式 (`F9`)**、点击图片/图表灯箱缩放查看，以及标签页与草稿会话自动恢复。
- **轻量强大的写作与导出配置**：打开设置 (`⌘,` / `Ctrl+,`) 即可配置自动保存、换行符格式、正文字体与行高、括号自动补全、剪贴板截图粘贴存图、深色主题自动浅色打印与 HTML 本地图片内嵌，还能随时导出/导入配置。
- **跨平台系统集成**：支持系统文件管理器双击打开 `.md`、拖放文件/文件夹/图片、本地图片路径解析、外置修改自动热重载、原生分页 PDF 与独立 HTML 导出。

## 2. 常用格式演示

行内样式支持 **加粗**、*斜体*、***粗斜体***、~~删除线~~、==荧光高亮==、行内代码 `let chip = "Apple Silicon"`、上标 E = mc^2^ 与下标 H~2~O、Emoji 短代码 :rocket: :sparkles:，以及脚注引用[^1]。

> [!TIP]
> 在编辑模式下，你可以直接按 <kbd>⌘V</kbd>（Windows 为 <kbd>Ctrl+V</kbd>）把**剪贴板截图**粘贴进文档，JuiceMD 会自动将图片保存至本地 `./assets` 目录并插入 Markdown 引用。

> “优秀的阅读工具应当在你需要它时恰如其分地出现，在沉浸阅读时悄然隐去。”

> [!NOTE]
> 单击文本中的页内锚点（例如：[丝滑跳转到第 6 节数学公式](#6-数学公式离线-latex-排版)）或外部链接（如 [Markdown 语法指南](https://commonmark.org)）即可直接跳转；在编辑模式下按住 <kbd>⌥</kbd> 点击链接可进入源码编辑该链接。

## 3. 任务列表（可直接点击勾选）

- [x] 支持 macOS (Apple Silicon / Intel) 与 Windows 10/11 (`x64` / `arm64`)
- [x] Typora 风格侧边栏（文件树 + 实时大纲）
- [x] 实时无缝渲染 + 源代码模式 (`⌘/`)
- [x] 表格可视化编辑工具栏与对齐切换
- [ ] 打开你自己的笔记文件夹 (`⌥⌘O`) 开始阅读吧！

## 4. 代码块与语法高亮

点击右上角按钮可一键复制代码；点击代码块内部可直接修改源码与语言标识：

```swift
import AppKit

struct JuiceMD {
    let name = "JuiceMD"
    let architecture = "arm64 (Apple Silicon)"

    func greet(user: String) -> String {
        return "Hello, \(user)! Welcome to \(name) on \(architecture)."
    }
}
```

## 5. 表格（支持点击单元格与悬浮工具栏）

| 快捷键 | 功能 | 说明 |
| :--- | :---: | ---: |
| `⌘⇧L` | 切换侧边栏 | 文件树 / 大纲面板 |
| `⌘/` | 源代码模式 | 实时预览与源码一键切换 |
| `⌘⇧R` | 只读阅读模式 | 锁定编辑、单击跳转链接 |
| `⌘⇧O` | 快速打开 | 模糊搜索工作区 Markdown 文件 |
| `⌘F` / `⌥⌘F` | 查找 / 替换 | 支持大小写与正则匹配 |
| `⌘⇧F` | 工作区搜索 | 跨文件检索正文内容并直达行 |
| `F8` / `F9` | 专注 / 打字机 | 沉浸式长文阅读与写作 |

## 6. 数学公式（离线 LaTeX 排版）

行内公式：欧拉恒等式 $e^{i\pi} + 1 = 0$，勾股定理 $a^2 + b^2 = c^2$。

块级公式（点击公式可实时对比源码与预览）：

$$
f(x) = \int_{-\infty}^{\infty} \hat{f}(\xi)\,e^{2\pi i \xi x}\,\mathrm{d}\xi = \sum_{n=0}^{\infty} \frac{f^{(n)}(a)}{n!}(x - a)^n
$$

## 7. 图表渲染（离线 Mermaid SVG，点击可灯箱放大 / 导出 PNG & SVG）

```mermaid
flowchart LR
    subgraph Engine[JuiceMD 离线引擎]
        A[打开 Markdown 文件] --> B(解析引擎)
    end
    B --> C{选择模式}
    C -->|阅读| D([纯净排版 / 只读模式])
    C -->|写作| E([无缝实时编辑])
    C -->|导出| F[(PDF / HTML / PNG)]
```

```mermaid
pie showData
    title 离线图表支持分布
    "Flowchart" : 35
    "Sequence" : 25
    "State & Class" : 25
    "Pie & Gantt" : 15
```

---

[^1]: JuiceMD 所有解析、高亮、公式与流程图渲染均 100% 本地离线运行，无需联网，轻量且注重隐私。
