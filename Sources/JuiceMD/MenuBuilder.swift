import AppKit

@MainActor
enum MenuBuilder {
    private static var themeMenuItems: [String: NSMenuItem] = [:]
    private static var followSystemThemeItem: NSMenuItem?

    static func buildMainMenu(target: AppDelegate) -> NSMenu {
        let mainMenu = NSMenu()
        themeMenuItems.removeAll()
        followSystemThemeItem = nil

        // 1. JuiceMD App Menu
        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu(title: "JuiceMD")
        appMenu.addItem(withTitle: "关于 JuiceMD", action: #selector(AppDelegate.showAbout(_:)), keyEquivalent: "").target = target
        addItem(appMenu, "检查更新...", #selector(AppDelegate.checkForUpdates(_:)), "", [], target)
        appMenu.addItem(.separator())
        addItem(appMenu, "设置...", #selector(AppDelegate.openSettings(_:)), ",", [.command], target)
        addItem(appMenu, "安装 juice 命令行工具...", #selector(AppDelegate.installCLICommand(_:)), "", [], target)
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "隐藏 JuiceMD", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "隐藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "全部显示", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "退出 JuiceMD", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        // 2. File Menu
        let fileMenuItem = NSMenuItem()
        let fileMenu = NSMenu(title: "文件")
        addItem(fileMenu, "新建标签页", #selector(AppDelegate.newTab(_:)), "t", [.command], target)
        addItem(fileMenu, "新建窗口", #selector(AppDelegate.newWindow(_:)), "n", [.command], target)
        fileMenu.addItem(.separator())
        addItem(fileMenu, "打开文件...", #selector(AppDelegate.openFile(_:)), "o", [.command], target)
        addItem(fileMenu, "打开文件夹...", #selector(AppDelegate.openFolder(_:)), "o", [.command, .option], target)
        addItem(fileMenu, "快速打开...", #selector(AppDelegate.quickOpen(_:)), "o", [.command, .shift], target)
        fileMenu.addItem(.separator())
        addItem(fileMenu, "保存", #selector(AppDelegate.saveDocument(_:)), "s", [.command], target)
        addItem(fileMenu, "另存为...", #selector(AppDelegate.saveDocumentAs(_:)), "s", [.command, .shift], target)
        fileMenu.addItem(.separator())

        let exportItem = NSMenuItem(title: "导出", action: nil, keyEquivalent: "")
        let exportMenu = NSMenu(title: "导出")
        addItem(exportMenu, "导出为 PDF...", #selector(AppDelegate.exportPDF(_:)), "", [], target)
        addItem(exportMenu, "导出为 HTML...", #selector(AppDelegate.exportHTML(_:)), "", [], target)
        exportItem.submenu = exportMenu
        fileMenu.addItem(exportItem)

        addItem(fileMenu, "打印...", #selector(AppDelegate.printDocument(_:)), "p", [.command], target)
        fileMenu.addItem(.separator())
        addItem(fileMenu, "关闭标签页", #selector(AppDelegate.closeTab(_:)), "w", [.command], target)
        let closeWin = fileMenu.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        closeWin.keyEquivalentModifierMask = [.command, .shift]
        fileMenuItem.submenu = fileMenu
        mainMenu.addItem(fileMenuItem)

        // 3. Edit Menu
        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenu.addItem(.separator())
        addItem(editMenu, "复制为 Markdown", #selector(AppDelegate.copyAsMarkdown(_:)), "", [], target)
        addItem(editMenu, "复制为 HTML", #selector(AppDelegate.copyAsHTML(_:)), "", [], target)
        editMenu.addItem(.separator())
        addItem(editMenu, "查找...", #selector(AppDelegate.findInDoc(_:)), "f", [.command], target)
        addItem(editMenu, "查找并替换...", #selector(AppDelegate.replaceInDoc(_:)), "f", [.command, .option], target)
        addItem(editMenu, "在文件夹中搜索...", #selector(AppDelegate.searchInWorkspace(_:)), "f", [.command, .shift], target)
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        // 4. Paragraph Menu (Typora Signature)
        let paraMenuItem = NSMenuItem()
        let paraMenu = NSMenu(title: "段落")
        for level in 1...6 {
            let item = addItem(paraMenu, "\(level) 级标题", #selector(AppDelegate.applyBlockCommand(_:)), "\(level)", [.command], target)
            item.representedObject = "h\(level)"
        }
        let pItem = addItem(paraMenu, "正文段落", #selector(AppDelegate.applyBlockCommand(_:)), "0", [.command], target)
        pItem.representedObject = "paragraph"
        paraMenu.addItem(.separator())
        addBlock(paraMenu, "表格", "table", "t", [.command, .option], target)
        addBlock(paraMenu, "代码块", "code", "c", [.command, .option], target)
        addBlock(paraMenu, "公式块 (LaTeX)", "math", "b", [.command, .option], target)
        addBlock(paraMenu, "引用", "blockquote", "q", [.command, .option], target)
        paraMenu.addItem(.separator())
        addBlock(paraMenu, "有序列表", "ol", "", [], target)
        addBlock(paraMenu, "无序列表", "ul", "", [], target)
        addBlock(paraMenu, "任务列表", "task", "", [], target)
        paraMenu.addItem(.separator())
        addBlock(paraMenu, "水平分割线", "hr", "", [], target)
        addBlock(paraMenu, "插入目录 [TOC]", "toc", "", [], target)
        paraMenuItem.submenu = paraMenu
        mainMenu.addItem(paraMenuItem)

        // 5. Format Menu
        let fmtMenuItem = NSMenuItem()
        let fmtMenu = NSMenu(title: "格式")
        addFmt(fmtMenu, "加粗", "bold", "b", [.command], target)
        addFmt(fmtMenu, "斜体", "italic", "i", [.command], target)
        addFmt(fmtMenu, "下划线", "underline", "u", [.command], target)
        addFmt(fmtMenu, "行内代码", "code", "`", [.command], target)
        addFmt(fmtMenu, "删除线", "strike", "x", [.command, .shift], target)
        addFmt(fmtMenu, "高亮", "highlight", "h", [.command, .shift], target)
        fmtMenu.addItem(.separator())
        addFmt(fmtMenu, "超链接", "link", "k", [.command], target)
        addFmt(fmtMenu, "图片", "image", "i", [.command, .control], target)
        fmtMenuItem.submenu = fmtMenu
        mainMenu.addItem(fmtMenuItem)

        // 6. View Menu
        let viewMenuItem = NSMenuItem()
        let viewMenu = NSMenu(title: "视图")
        addItem(viewMenu, "显示/隐藏侧边栏", #selector(AppDelegate.toggleSidebar(_:)), "l", [.command, .shift], target)
        addItem(viewMenu, "文件树面板", #selector(AppDelegate.showFilesPane(_:)), "", [], target)
        addItem(viewMenu, "大纲面板", #selector(AppDelegate.showOutlinePane(_:)), "", [], target)
        addItem(viewMenu, "全局搜索面板", #selector(AppDelegate.showSearchPane(_:)), "", [], target)
        viewMenu.addItem(.separator())
        addItem(viewMenu, "源代码模式", #selector(AppDelegate.toggleSourceMode(_:)), "/", [.command], target)
        addItem(viewMenu, "左右分屏", #selector(AppDelegate.toggleSplitView(_:)), "\\", [.command], target)
        addItem(viewMenu, "只读阅读模式", #selector(AppDelegate.toggleReadOnly(_:)), "r", [.command, .shift], target)
        addItem(viewMenu, "沉浸式双语对照", #selector(AppDelegate.toggleBilingualMode(_:)), "t", [.command, .control], target)
        addItem(viewMenu, "专注模式 (F8)", #selector(AppDelegate.toggleFocusMode(_:)), "", [], target)
        addItem(viewMenu, "打字机模式 (F9)", #selector(AppDelegate.toggleTypewriterMode(_:)), "", [], target)
        viewMenu.addItem(.separator())
        addItem(viewMenu, "放大字体", #selector(AppDelegate.zoomIn(_:)), "=", [.command], target)
        addItem(viewMenu, "缩小字体", #selector(AppDelegate.zoomOut(_:)), "-", [.command], target)
        addItem(viewMenu, "重置缩放", #selector(AppDelegate.zoomReset(_:)), "0", [.command, .option], target)
        viewMenu.addItem(.separator())

        let widthItem = NSMenuItem(title: "页面宽度", action: nil, keyEquivalent: "")
        let widthMenu = NSMenu(title: "页面宽度")
        for (val, label) in [("720", "窄版 (720px)"), ("860", "标准 (860px)"), ("1120", "宽版 (1120px)"), ("full", "全宽 (100%)")] {
            let wItem = addItem(widthMenu, label, #selector(AppDelegate.selectPageWidth(_:)), "", [], target)
            wItem.representedObject = val
        }
        widthItem.submenu = widthMenu
        viewMenu.addItem(widthItem)

        viewMenu.addItem(.separator())
        viewMenu.addItem(withTitle: "进入全屏", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f").keyEquivalentModifierMask = [.command, .control]
        viewMenuItem.submenu = viewMenu
        mainMenu.addItem(viewMenuItem)

        // 7. Themes Menu (Typora Signature)
        let themesMenuItem = NSMenuItem()
        let themesMenu = NSMenu(title: "主题")
        let followItem = addItem(themesMenu, "跟随系统深浅色", #selector(AppDelegate.toggleFollowSystemAppearance(_:)), "", [], target)
        followSystemThemeItem = followItem
        themesMenu.addItem(.separator())
        let themeDefs: [(String, String)] = [
            ("github", "GitHub (默认浅色)"),
            ("newsprint", "Newsprint (暖纸衬线)"),
            ("pixyll", "Pixyll (极简文艺)"),
            ("gothic", "Gothic (无衬线)"),
            ("night", "Night (深灰夜间)"),
            ("carbon", "Carbon (碳黑深色)")
        ]
        for (id, label) in themeDefs {
            let item = addItem(themesMenu, label, #selector(AppDelegate.selectTheme(_:)), "", [], target)
            item.representedObject = id
            themeMenuItems[id] = item
        }
        let initialTheme = Preferences.shared.effectiveTheme(systemIsDark: AppDelegate.isSystemDarkMode)
        updateThemeCheckmarks(activeTheme: initialTheme, followSystem: Preferences.shared.followSystemAppearance)
        themesMenuItem.submenu = themesMenu
        mainMenu.addItem(themesMenuItem)

        // 8. Window Menu
        let winMenuItem = NSMenuItem()
        let winMenu = NSMenu(title: "窗口")
        addItem(winMenu, "上一个标签页", #selector(AppDelegate.previousTab(_:)), "[", [.command, .shift], target)
        addItem(winMenu, "下一个标签页", #selector(AppDelegate.nextTab(_:)), "]", [.command, .shift], target)
        winMenu.addItem(.separator())
        winMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        winMenu.addItem(.separator())
        winMenu.addItem(withTitle: "前置全部窗口", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")
        NSApp.windowsMenu = winMenu
        winMenuItem.submenu = winMenu
        mainMenu.addItem(winMenuItem)

        // 9. Help Menu
        let helpMenuItem = NSMenuItem()
        let helpMenu = NSMenu(title: "帮助")
        addItem(helpMenu, "打开 JuiceMD 欢迎与语法示例文档", #selector(AppDelegate.openSampleGuide(_:)), "", [], target)
        addItem(helpMenu, "快捷键一览", #selector(AppDelegate.showShortcuts(_:)), "", [], target)
        helpMenu.addItem(.separator())
        addItem(helpMenu, "检查更新...", #selector(AppDelegate.checkForUpdates(_:)), "", [], target)
        NSApp.helpMenu = helpMenu
        helpMenuItem.submenu = helpMenu
        mainMenu.addItem(helpMenuItem)

        return mainMenu
    }

    static func updateThemeCheckmarks(activeTheme: String, followSystem: Bool = Preferences.shared.followSystemAppearance) {
        followSystemThemeItem?.state = followSystem ? .on : .off
        for (id, item) in themeMenuItems {
            item.state = (id == activeTheme) ? .on : .off
        }
    }

    @discardableResult
    private static func addItem(_ menu: NSMenu, _ title: String, _ action: Selector, _ key: String, _ mods: NSEvent.ModifierFlags, _ target: AnyObject) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
        item.keyEquivalentModifierMask = mods
        item.target = target
        menu.addItem(item)
        return item
    }

    private static func addBlock(_ menu: NSMenu, _ title: String, _ cmd: String, _ key: String, _ mods: NSEvent.ModifierFlags, _ target: AnyObject) {
        let item = addItem(menu, title, #selector(AppDelegate.applyBlockCommand(_:)), key, mods, target)
        item.representedObject = cmd
    }

    private static func addFmt(_ menu: NSMenu, _ title: String, _ cmd: String, _ key: String, _ mods: NSEvent.ModifierFlags, _ target: AnyObject) {
        let item = addItem(menu, title, #selector(AppDelegate.applyFormatCommand(_:)), key, mods, target)
        item.representedObject = cmd
    }
}
