'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { TranslationCache } = require('./core');

function maskKey(key) {
    if (!key) return '';
    if (key.length <= 8) return '•'.repeat(key.length);
    return `${key.slice(0, 4)}••••••••${key.slice(-4)}`;
}

class SecretStore {
    constructor(filePath = null, safeStorage = null) {
        this.filePath = filePath || path.join(TranslationCache.defaultDataDir(), '.secrets.json');
        this.safeStorage = safeStorage;
    }

    _canEncrypt() {
        try {
            return Boolean(this.safeStorage && this.safeStorage.isEncryptionAvailable());
        } catch {
            return false;
        }
    }

    _loadAll() {
        try {
            if (!fs.existsSync(this.filePath)) return {};
            const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            return (parsed && typeof parsed === 'object') ? parsed : {};
        } catch {
            return {};
        }
    }

    _saveAll(dict) {
        try {
            fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
            fs.writeFileSync(this.filePath, JSON.stringify(dict), { encoding: 'utf8', mode: 0o600 });
        } catch {}
    }

    _readSecret(fieldName) {
        const dict = this._loadAll();
        const encField = `${fieldName}_enc`;
        if (dict[encField] && this._canEncrypt()) {
            try {
                const buf = Buffer.from(dict[encField], 'base64');
                return this.safeStorage.decryptString(buf);
            } catch {}
        }
        return typeof dict[fieldName] === 'string' ? dict[fieldName] : '';
    }

    _writeSecret(fieldName, newValue) {
        const dict = this._loadAll();
        const encField = `${fieldName}_enc`;
        const trimmed = String(newValue || '').trim();
        if (!trimmed) {
            delete dict[fieldName];
            delete dict[encField];
        } else if (this._canEncrypt()) {
            try {
                const encrypted = this.safeStorage.encryptString(trimmed);
                dict[encField] = encrypted.toString('base64');
                delete dict[fieldName];
            } catch {
                dict[fieldName] = trimmed;
            }
        } else {
            dict[fieldName] = trimmed;
        }
        this._saveAll(dict);
    }

    get deepSeekAPIKey() {
        return this._readSecret('deepseek_api_key');
    }
    set deepSeekAPIKey(val) {
        this._writeSecret('deepseek_api_key', val);
    }
    get maskedAPIKey() {
        return maskKey(this.deepSeekAPIKey);
    }

    get askAPIKey() {
        return this._readSecret('ask_api_key');
    }
    set askAPIKey(val) {
        this._writeSecret('ask_api_key', val);
    }
    get maskedAskAPIKey() {
        return maskKey(this.askAPIKey);
    }
}

module.exports = { SecretStore, maskKey };
