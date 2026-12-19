'use strict';

function buildMenuTemplate(handlers, activeTheme = 'github', followSystem = false) {
    const template = [
        {
            label: '文件',
            submenu: [
                { label: '新建标签页', accelerator: 'Ctrl+T', registerAccelerator: false, click: () => handlers.newTab() },
                { label: '新建窗口', accelerator: 'Ctrl+N', click: () => handlers.newWindow() },
                { type: 'separator' },
                { label: '打开文件...', accelerator: 'Ctrl+O', click: () => handlers.openFile() },
                { label: '打开文件夹...', accelerator: 'Ctrl+Alt+O', click: () => handlers.openFolder() },
                { label: '快速打开...', accelerator: 'Ctrl+Shift+O', registerAccelerator: false, click: () => handlers.quickOpen() },
                { type: 'separator' },
                { label: '保存', accelerator: 'Ctrl+S', click: () => handlers.save() },
                { label: '另存为...', accelerator: 'Ctrl+Shift+S', click: () => handlers.saveAs() },
                { type: 'separator' },
                {
                    label: '导出',
                    submenu: [
                        { label: '导出为 PDF...', click: () => handlers.exportPDF() },
                        { label: '导出为 HTML...', click: () => handlers.exportHTML() }
                    ]
                },
                { label: '打印...', accelerator: 'Ctrl+P', click: () => handlers.print() },
                { type: 'separator' },
                { label: '关闭标签页', accelerator: 'Ctrl+W', click: () => handlers.closeTab() },
                { label: '关闭窗口', accelerator: 'Ctrl+Shift+W', click: () => handlers.closeWindow() },
                { type: 'separator' },
                { label: '设置...', accelerator: 'Ctrl+,', registerAccelerator: false, click: () => handlers.openSettings() },
                { type: 'separator' },
                { label: '退出 JuiceMD', accelerator: 'Alt+F4', click: () => handlers.quit() }
            ]
        },
        {
            label: '编辑',
            submenu: [
                { label: '撤销', accelerator: 'Ctrl+Z', registerAccelerator: false, click: () => handlers.exec('undo') },
                { label: '重做', accelerator: 'Ctrl+Y', registerAccelerator: false, click: () => handlers.exec('redo') },
                { type: 'separator' },
                { label: '剪切', role: 'cut', registerAccelerator: false },
                { label: '复制', role: 'copy', registerAccelerator: false },
                { label: '粘贴', role: 'paste', registerAccelerator: false },
                { label: '全选', role: 'selectAll', registerAccelerator: false },
                { type: 'separator' },
                { label: '复制为 Markdown', click: () => handlers.exec('copyAsMarkdown') },
                { label: '复制为 HTML', click: () => handlers.exec('copyAsHtml') },
                { type: 'separator' },
                { label: '查找...', accelerator: 'Ctrl+F', registerAccelerator: false, click: () => handlers.exec('find') },
                { label: '查找并替换...', accelerator: 'Ctrl+H', registerAccelerator: false, click: () => handlers.exec('replace') },
                { label: '在文件夹中搜索...', accelerator: 'Ctrl+Shift+F', registerAccelerator: false, click: () => handlers.exec('openWorkspaceSearch') }
            ]
        },
        {
            label: '段落',
            submenu: [
                ...[1, 2, 3, 4, 5, 6].map(level => ({
                    label: `${level} 级标题`,
                    accelerator: `Ctrl+${level}`,
                    registerAccelerator: false,
                    click: () => handlers.exec('block', `h${level}`)
                })),
                { label: '正文段落', accelerator: 'Ctrl+0', registerAccelerator: false, click: () => handlers.exec('block', 'paragraph') },
                { type: 'separator' },
                { label: '表格', click: () => handlers.exec('block', 'table') },
                { label: '代码块', click: () => handlers.exec('block', 'code') },
                { label: '公式块 (LaTeX)', click: () => handlers.exec('block', 'math') },
                { label: '引用', click: () => handlers.exec('block', 'blockquote') },
                { type: 'separator' },
                { label: '有序列表', click: () => handlers.exec('block', 'ol') },
                { label: '无序列表', click: () => handlers.exec('block', 'ul') },
                { label: '任务列表', click: () => handlers.exec('block', 'task') },
                { type: 'separator' },
                { label: '水平分割线', click: () => handlers.exec('block', 'hr') },
                { label: '插入目录 [TOC]', click: () => handlers.exec('block', 'toc') }
            ]
        },
        {
            label: '格式',
            submenu: [
                { label: '加粗', accelerator: 'Ctrl+B', registerAccelerator: false, click: () => handlers.exec('format', 'bold') },
                { label: '斜体', accelerator: 'Ctrl+I', registerAccelerator: false, click: () => handlers.exec('format', 'italic') },
                { label: '下划线', accelerator: 'Ctrl+U', registerAccelerator: false, click: () => handlers.exec('format', 'underline') },
                { label: '行内代码', accelerator: 'Ctrl+`', registerAccelerator: false, click: () => handlers.exec('format', 'code') },
                { label: '删除线', accelerator: 'Ctrl+Shift+X', registerAccelerator: false, click: () => handlers.exec('format', 'strike') },
                { label: '高亮', accelerator: 'Ctrl+Shift+H', registerAccelerator: false, click: () => handlers.exec('format', 'highlight') },
                { type: 'separator' },
                { label: '超链接', accelerator: 'Ctrl+K', registerAccelerator: false, click: () => handlers.exec('format', 'link') },
                { label: '图片', click: () => handlers.exec('format', 'image') }
            ]
        },
        {
            label: '视图',
            submenu: [
                { label: '显示/隐藏侧边栏', accelerator: 'Ctrl+Shift+L', registerAccelerator: false, click: () => handlers.exec('toggleSidebar') },
                { label: '文件树面板', click: () => handlers.exec('showFiles') },
                { label: '大纲面板', click: () => handlers.exec('showOutline') },
                { label: '全局搜索面板', click: () => handlers.exec('showSearch') },
                { type: 'separator' },
                { label: '源代码模式', accelerator: 'Ctrl+/', registerAccelerator: false, click: () => handlers.exec('toggleSourceMode') },
                { label: '左右分屏', accelerator: 'Ctrl+\\', registerAccelerator: false, click: () => handlers.exec('toggleSplitView') },
                { label: '只读阅读模式', accelerator: 'Ctrl+Shift+R', registerAccelerator: false, click: () => handlers.exec('toggleReadOnly') },
                { label: '沉浸式双语对照', accelerator: 'Ctrl+Alt+T', registerAccelerator: false, click: () => handlers.exec('toggleBilingualMode') },
                { label: '专注模式', accelerator: 'F8', registerAccelerator: false, click: () => handlers.exec('toggleFocusMode') },
                { label: '打字机模式', accelerator: 'F9', registerAccelerator: false, click: () => handlers.exec('toggleTypewriterMode') },
                { type: 'separator' },
                { label: '放大字体', accelerator: 'Ctrl+=', registerAccelerator: false, click: () => handlers.exec('zoomIn') },
                { label: '缩小字体', accelerator: 'Ctrl+-', registerAccelerator: false, click: () => handlers.exec('zoomOut') },
                { label: '重置缩放', accelerator: 'Ctrl+Alt+0', registerAccelerator: false, click: () => handlers.exec('zoomReset') },
                { type: 'separator' },
                {
                    label: '页面宽度',
                    submenu: [
                        ['720', '窄版 (720px)'],
                        ['860', '标准 (860px)'],
                        ['1120', '宽版 (1120px)'],
                        ['full', '全宽 (100%)']
                    ].map(([val, label]) => ({
                        label,
                        click: () => handlers.selectPageWidth(val)
                    }))
                },
                { type: 'separator' },
                { label: '切换全屏', accelerator: 'F11', click: () => handlers.toggleFullscreen() },
                { label: '开发者工具', accelerator: 'Ctrl+Shift+I', click: () => handlers.toggleDevTools() }
            ]
        },
        {
            label: '主题',
            submenu: [
                {
                    label: '跟随系统深浅色',
                    type: 'checkbox',
                    checked: Boolean(followSystem),
                    click: () => handlers.toggleFollowSystemAppearance()
                },
                { type: 'separator' },
                ...['github', 'newsprint', 'pixyll', 'gothic', 'night', 'carbon'].map(id => {
                    const labels = {
                        github: 'GitHub (默认浅色)',
                        newsprint: 'Newsprint (暖纸衬线)',
                        pixyll: 'Pixyll (极简文艺)',
                        gothic: 'Gothic (无衬线)',
                        night: 'Night (深灰夜间)',
                        carbon: 'Carbon (碳黑深色)'
                    };
                    return {
                        label: labels[id],
                        type: 'radio',
                        checked: id === activeTheme,
                        click: () => handlers.selectTheme(id)
                    };
                })
            ]
        },
        {
            label: '窗口',
            submenu: [
                { label: '上一个标签页', accelerator: 'Ctrl+Shift+[', registerAccelerator: false, click: () => handlers.prevTab() },
                { label: '下一个标签页', accelerator: 'Ctrl+Shift+]', registerAccelerator: false, click: () => handlers.nextTab() },
                { type: 'separator' },
                { label: '最小化', role: 'minimize' },
                { label: '最大化 / 还原', click: () => handlers.toggleMaximize() }
            ]
        },
        {
            label: '帮助',
            submenu: [
                { label: '打开 JuiceMD 欢迎与语法示例文档', click: () => handlers.openSampleGuide() },
                { label: '快捷键一览', click: () => handlers.exec('showShortcuts') },
                { type: 'separator' },
                { label: '检查更新...', click: () => handlers.checkForUpdates() },
                { label: '关于 JuiceMD', click: () => handlers.showAbout() }
            ]
        }
    ];
    return template;
}

function buildApplicationMenu(handlers, activeTheme, followSystem = false) {
    const { Menu } = require('electron');
    return Menu.buildFromTemplate(buildMenuTemplate(handlers, activeTheme, followSystem));
}

module.exports = { buildApplicationMenu, buildMenuTemplate };
