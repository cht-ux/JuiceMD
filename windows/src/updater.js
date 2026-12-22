// JuiceMD Windows In-App Updater (SHA-256 verified NSIS & Portable self-update)
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { MediaExportUtils } = require('./core');

const ALLOWED_EXACT_HOSTS = new Set([
    'github.com',
    'api.github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com'
]);

function isAllowedDownloadURL(rawURL) {
    try {
        const u = new URL(String(rawURL || ''));
        if (u.protocol !== 'https:') return false;
        const host = u.hostname.toLowerCase();
        if (!host) return false;
        if (ALLOWED_EXACT_HOSTS.has(host)) return true;
        return host.endsWith('.githubusercontent.com');
    } catch {
        return false;
    }
}

function parseSHA256ChecksumFile(content, expectedFileName = null) {
    const lines = String(content || '')
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(Boolean);
    const targetName = expectedFileName ? path.basename(expectedFileName).toLowerCase() : null;
    let fallback = null;

    for (const line of lines) {
        const parts = line.split(/\s+/);
        const digest = (parts[0] || '').toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(digest)) continue;
        if (targetName && parts.length >= 2) {
            const rawFile = parts.slice(1).join(' ').replace(/^[* ]+/, '');
            const base = path.basename(rawFile).toLowerCase();
            if (base === targetName) return digest;
        } else if (!fallback) {
            fallback = digest;
        }
    }
    return fallback;
}

function selectWindowsAsset(assets, { arch = process.arch, isPortable = false } = {}) {
    if (!Array.isArray(assets)) return null;
    const normalizedArch = arch === 'arm64' ? 'arm64' : 'x64';
    const expectedKind = isPortable ? 'portable' : 'setup';
    const byName = new Map();

    for (const item of assets) {
        if (!item || typeof item !== 'object') continue;
        const name = String(item.name || '');
        const url = String(item.browser_download_url || '');
        if (!name || !isAllowedDownloadURL(url)) continue;
        byName.set(name, { url, size: Number(item.size || 0) });
    }

    const candidates = Array.from(byName.keys())
        .filter(name => {
            const lower = name.toLowerCase();
            return lower.startsWith('juicemd-')
                && lower.includes('windows')
                && lower.includes(`-${normalizedArch}-`)
                && lower.includes(`-${expectedKind}.exe`)
                && lower.endsWith('.exe');
        })
        .sort();

    for (const name of candidates) {
        const shaName = `${name}.sha256`;
        const exe = byName.get(name);
        const sha = byName.get(shaName);
        if (exe && sha) {
            return {
                assetName: name,
                assetURL: exe.url,
                assetSize: exe.size,
                sha256Name: shaName,
                sha256URL: sha.url,
                isPortable,
                arch: normalizedArch
            };
        }
    }
    return null;
}

function buildWindowsApplyPowerShellScript() {
    // Config is read strictly from a UTF-8 JSON file path ($args[0]) to prevent quoting/injection bugs
    // with spaces or non-ASCII paths.
    return [
        '$ErrorActionPreference = "Stop"',
        '$cfgPath = $args[0]',
        '$cfg = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json',
        '$oldPid = [int]$cfg.pid',
        '$downloaded = [string]$cfg.downloadedPath',
        '$targetExe = [string]$cfg.targetExe',
        '$stageDir = [string]$cfg.stageDir',
        '$isPortable = [bool]$cfg.isPortable',
        'try {',
        '    $deadline = (Get-Date).AddSeconds(30)',
        '    while ((Get-Date) -lt $deadline) {',
        '        $proc = Get-Process -Id $oldPid -ErrorAction SilentlyContinue',
        '        if (-not $proc) { break }',
        '        Start-Sleep -Milliseconds 200',
        '    }',
        '    if ($isPortable) {',
        '        $backup = "$targetExe.bak-$oldPid"',
        '        if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Force }',
        '        if (Test-Path -LiteralPath $targetExe) { Move-Item -LiteralPath $targetExe -Destination $backup -Force }',
        '        try {',
        '            Copy-Item -LiteralPath $downloaded -Destination $targetExe -Force',
        '        } catch {',
        '            if (Test-Path -LiteralPath $backup) { Move-Item -LiteralPath $backup -Destination $targetExe -Force }',
        '            throw',
        '        }',
        '        if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Force }',
        '        Start-Process -FilePath $targetExe',
        '    } else {',
        '        $p = Start-Process -FilePath $downloaded -ArgumentList "/S" -Wait -PassThru',
        '        if ($p.ExitCode -ne 0) { exit $p.ExitCode }',
        '        if (Test-Path -LiteralPath $targetExe) { Start-Process -FilePath $targetExe }',
        '    }',
        '} finally {',
        '    if ($stageDir -and (Test-Path -LiteralPath $stageDir)) {',
        '        Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue',
        '    }',
        '}'
    ].join('\r\n');
}

async function fetchWithTrustedRedirects(url, headers, signal, maxRedirects = 5) {
    let current = String(url);
    for (let i = 0; i <= maxRedirects; i++) {
        if (!isAllowedDownloadURL(current)) {
            throw new Error(`已拒绝不受信任的更新地址：${current}`);
        }
        const resp = await fetch(current, {
            headers,
            redirect: 'manual',
            signal
        });
        if (resp.status >= 300 && resp.status < 400) {
            const loc = resp.headers.get('location');
            if (!loc) throw new Error('更新服务器返回了无效的重定向');
            current = new URL(loc, current).toString();
            continue;
        }
        if (!resp.ok) {
            throw new Error(`下载失败（HTTP ${resp.status}）`);
        }
        return resp;
    }
    throw new Error('更新下载重定向次数过多');
}

async function computeFileSHA256(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(filePath);
        stream.on('data', chunk => hash.update(chunk));
        stream.on('error', reject);
        stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    });
}

class WindowsUpdater {
    constructor({ app, onStateChange, onRequestQuit }) {
        this.app = app;
        this.onStateChange = onStateChange || (() => {});
        this.onRequestQuit = onRequestQuit || (() => app.quit());
        this.state = { phase: 'idle' };
        this.latestRelease = null;
        this.pendingInstall = null;
        this.abortController = null;
        this.isBusy = false;
    }

    getState() {
        return { ...this.state };
    }

    _emit(nextState) {
        this.state = { ...nextState };
        this.onStateChange(this.getState());
    }

    _detectInstallTarget() {
        const portableFile = process.env.PORTABLE_EXECUTABLE_FILE;
        if (portableFile) {
            return { isPortable: true, targetExe: portableFile };
        }
        return { isPortable: false, targetExe: process.execPath };
    }

    async checkForUpdates() {
        if (this.isBusy) return { ok: false, message: '正在下载或准备更新，请稍候' };
        const currentVersion = (this.app.getVersion && this.app.getVersion()) || '2.5.1';
        this._emit({ phase: 'checking', currentVersion });

        try {
            const resp = await fetch('https://api.github.com/repos/cht-ux/JuiceMD/releases/latest', {
                headers: {
                    Accept: 'application/vnd.github+json',
                    'User-Agent': `JuiceMD/${currentVersion}`
                },
                signal: AbortSignal.timeout(10000)
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const json = await resp.json();
            const tagName = String(json.tag_name || '');
            if (!tagName) throw new Error('无效的版本响应');

            const htmlURL = String(json.html_url || 'https://github.com/cht-ux/JuiceMD/releases');
            const notes = String(json.body || '').slice(0, 600);
            const hasUpdate = MediaExportUtils.isNewerVersion(tagName, currentVersion);
            const { isPortable } = this._detectInstallTarget();
            const asset = hasUpdate
                ? selectWindowsAsset(json.assets, { arch: process.arch, isPortable })
                : null;

            let canAutoUpdate = false;
            let autoUpdateReason = '';
            if (hasUpdate) {
                if (!this.app.isPackaged) {
                    autoUpdateReason = '当前处于开发模式，无法覆盖运行中的 Electron 程序。';
                } else if (!asset) {
                    autoUpdateReason = '该版本未包含匹配的 Windows 安装包或 SHA-256 校验文件。';
                } else {
                    canAutoUpdate = true;
                }
            }

            const result = {
                ok: true,
                hasUpdate,
                currentVersion,
                latestVersion: tagName,
                url: htmlURL,
                notes,
                canAutoUpdate,
                autoUpdateReason,
                asset
            };
            this.latestRelease = result;
            this._emit({
                ...result,
                phase: hasUpdate ? 'available' : 'upToDate'
            });
            return result;
        } catch (err) {
            const message = (err && err.message) || '暂时无法获取最新版本信息';
            this._emit({ phase: 'error', currentVersion, message, url: this.latestRelease?.url || '' });
            return { ok: false, message };
        }
    }

    async startUpdate() {
        if (this.pendingInstall) {
            return this.restartToApplyUpdate();
        }
        if (this.isBusy) return;
        const rel = this.latestRelease;
        if (!rel || !rel.hasUpdate) {
            return;
        }
        if (!this.app.isPackaged) {
            this._emit({
                phase: 'error',
                currentVersion: rel.currentVersion,
                latestVersion: rel.latestVersion,
                url: rel.url,
                message: '当前处于开发模式，无法覆盖运行中的 Electron 程序，请使用打包版本测试自动更新。'
            });
            return;
        }
        if (!rel.asset) {
            this._emit({
                phase: 'error',
                currentVersion: rel.currentVersion,
                latestVersion: rel.latestVersion,
                url: rel.url,
                message: '未找到匹配的 Windows 安装包或 SHA-256 校验文件，请手动打开下载页。'
            });
            return;
        }

        const { isPortable, targetExe } = this._detectInstallTarget();
        if (isPortable) {
            try {
                fs.accessSync(path.dirname(targetExe), fs.constants.W_OK);
            } catch {
                this._emit({
                    phase: 'error',
                    currentVersion: rel.currentVersion,
                    latestVersion: rel.latestVersion,
                    url: rel.url,
                    message: '便携版所在目录没有写入权限，请移动到可写目录或手动下载。'
                });
                return;
            }
        }

        const stageDir = path.join(os.tmpdir(), `juicemd-update-${crypto.randomUUID()}`);
        fs.mkdirSync(stageDir, { recursive: true });
        const downloadedPath = path.join(stageDir, rel.asset.assetName);
        const controller = new AbortController();
        this.abortController = controller;
        this.isBusy = true;

        try {
            const headers = { 'User-Agent': `JuiceMD/${rel.currentVersion}` };
            this._emit({
                phase: 'downloading',
                currentVersion: rel.currentVersion,
                latestVersion: rel.latestVersion,
                progress: 0,
                receivedBytes: 0,
                totalBytes: rel.asset.assetSize || 0,
                url: rel.url
            });

            const resp = await fetchWithTrustedRedirects(rel.asset.assetURL, headers, controller.signal);
            const totalBytes = Number(resp.headers.get('content-length') || rel.asset.assetSize || 0);
            const fileStream = fs.createWriteStream(downloadedPath);
            let receivedBytes = 0;
            let lastEmit = 0;
            let streamClosed = false;

            try {
                const reader = resp.body.getReader();
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    receivedBytes += value.byteLength;
                    if (!fileStream.write(Buffer.from(value))) {
                        await new Promise(resolve => fileStream.once('drain', resolve));
                    }
                    const now = Date.now();
                    if (now - lastEmit >= 120) {
                        lastEmit = now;
                        const progress = totalBytes > 0 ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : 0;
                        this._emit({
                            phase: 'downloading',
                            currentVersion: rel.currentVersion,
                            latestVersion: rel.latestVersion,
                            progress,
                            receivedBytes,
                            totalBytes,
                            url: rel.url
                        });
                    }
                }
                await new Promise((resolve, reject) => {
                    fileStream.end(err => {
                        streamClosed = true;
                        if (err) reject(err);
                        else resolve();
                    });
                });
            } catch (streamErr) {
                if (!streamClosed) {
                    await new Promise(resolve => {
                        fileStream.once('close', resolve);
                        fileStream.destroy();
                    });
                }
                throw streamErr;
            }

            this._emit({
                phase: 'verifying',
                currentVersion: rel.currentVersion,
                latestVersion: rel.latestVersion,
                progress: 100,
                url: rel.url
            });

            const shaResp = await fetchWithTrustedRedirects(rel.asset.sha256URL, headers, controller.signal);
            const shaText = await shaResp.text();
            const expectedHash = parseSHA256ChecksumFile(shaText, rel.asset.assetName);
            if (!expectedHash) throw new Error('SHA-256 校验文件格式无效');
            const actualHash = await computeFileSHA256(downloadedPath);
            if (actualHash !== expectedHash) {
                throw new Error('更新包 SHA-256 校验失败，已终止安装以确保安全。');
            }

            const scriptPath = path.join(stageDir, 'apply-update.ps1');
            const configPath = path.join(stageDir, 'update-config.json');
            fs.writeFileSync(scriptPath, buildWindowsApplyPowerShellScript(), 'utf8');
            fs.writeFileSync(configPath, JSON.stringify({
                pid: process.pid,
                downloadedPath,
                targetExe,
                stageDir,
                isPortable
            }), 'utf8');

            this.pendingInstall = { stageDir, scriptPath, configPath, latestVersion: rel.latestVersion };
            this.isBusy = false;
            this.abortController = null;
            this._emit({
                phase: 'installing',
                currentVersion: rel.currentVersion,
                latestVersion: rel.latestVersion,
                progress: 100,
                url: rel.url
            });
            this.onRequestQuit();
        } catch (err) {
            this.isBusy = false;
            this.abortController = null;
            try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
            if (err && err.name === 'AbortError') {
                this._emit({
                    ...rel,
                    phase: 'available',
                    message: '已取消下载'
                });
                return;
            }
            this._emit({
                phase: 'error',
                currentVersion: rel.currentVersion,
                latestVersion: rel.latestVersion,
                url: rel.url,
                message: (err && err.message) || '下载或校验更新失败'
            });
        }
    }

    cancelDownload() {
        if (this.abortController) {
            this.abortController.abort();
        }
    }

    restartToApplyUpdate() {
        if (!this.pendingInstall) return;
        this._emit({
            phase: 'installing',
            currentVersion: (this.app.getVersion && this.app.getVersion()) || '2.5.1',
            latestVersion: this.pendingInstall.latestVersion,
            progress: 100
        });
        this.onRequestQuit();
    }

    notifyQuitCancelled() {
        if (!this.pendingInstall) return;
        this._emit({
            phase: 'readyToRestart',
            currentVersion: (this.app.getVersion && this.app.getVersion()) || '2.5.1',
            latestVersion: this.pendingInstall.latestVersion,
            progress: 100
        });
    }

    applyPendingOnQuit() {
        const pending = this.pendingInstall;
        if (!pending) return;
        this.pendingInstall = null;
        try {
            const child = spawn(
                'powershell.exe',
                ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', pending.scriptPath, pending.configPath],
                {
                    detached: true,
                    stdio: 'ignore',
                    windowsHide: true
                }
            );
            child.unref();
        } catch {
            try { fs.rmSync(pending.stageDir, { recursive: true, force: true }); } catch {}
        }
    }
}

module.exports = {
    isAllowedDownloadURL,
    parseSHA256ChecksumFile,
    selectWindowsAsset,
    buildWindowsApplyPowerShellScript,
    WindowsUpdater
};
