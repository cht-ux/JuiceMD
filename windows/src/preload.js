'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

let nativeCallHandler = null;

ipcRenderer.on('native-call', (_event, fnName, args) => {
    if (typeof nativeCallHandler === 'function') {
        nativeCallHandler(fnName, args || []);
    }
});

contextBridge.exposeInMainWorld('juiceBridge', {
    isWindows: true,
    platform: process.platform,
    sendToNative(action, payload) {
        ipcRenderer.send('juicemd-action', { action, payload: payload || {} });
    },
    onNativeCall(handler) {
        nativeCallHandler = handler;
    },
    getPathForFile(file) {
        try {
            return webUtils.getPathForFile(file);
        } catch {
            return (file && file.path) || '';
        }
    }
});
