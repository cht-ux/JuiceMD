'use strict';

const {
    TranslationCache,
    TranslationPromptBuilder,
    AskPromptBuilder
} = require('./core');

function makeTranslationError(type, code = 0, detail = '') {
    let msg;
    switch (type) {
        case 'missingAPIKey':
            msg = '尚未配置 API Key，请先在「设置」中填写。';
            break;
        case 'missingModel':
            msg = '尚未选择模型，请先在「设置」中点击「拉取模型」或填写自定义模型名称。';
            break;
        case 'invalidEndpoint':
            msg = '翻译接口地址格式无效，请检查 Base URL 设置。';
            break;
        case 'httpError':
            if (code === 401) msg = 'API Key 无效或已过期 (401)，请检查 API Key。';
            else if (code === 402) msg = '账户余额不足 (402)，请充值后重试。';
            else if (code === 429) msg = '请求频率过高触发限流 (429)，请稍候再试。';
            else if (code >= 500 && code <= 599) msg = `服务暂时异常 (${code})，请稍后重试。`;
            else msg = `请求失败 (${code})：${detail}`;
            break;
        case 'emptyResponse':
            msg = '服务未返回有效内容。';
            break;
        default:
            msg = detail || '请求失败';
    }
    const err = new Error(msg);
    err.code = type;
    return err;
}

function endpointURL(baseURLString) {
    let base = String(baseURLString || '').trim();
    if (!base) base = 'https://api.deepseek.com';
    base = base.replace(/\/+$/, '');
    let full;
    if (base.endsWith('/chat/completions')) full = base;
    else if (base.endsWith('/v1')) full = `${base}/chat/completions`;
    else full = `${base}/v1/chat/completions`;
    try {
        return new URL(full).toString();
    } catch {
        return null;
    }
}

function modelsURL(baseURLString) {
    let base = String(baseURLString || '').trim();
    if (!base) base = 'https://api.deepseek.com';
    base = base.replace(/\/+$/, '');
    if (base.endsWith('/chat/completions')) {
        base = base.slice(0, -'/chat/completions'.length);
    }
    let full;
    if (base.endsWith('/models')) full = base;
    else if (base.endsWith('/v1')) full = `${base}/models`;
    else full = `${base}/v1/models`;
    try {
        return new URL(full).toString();
    } catch {
        return null;
    }
}

function extractErrorMessage(rawText) {
    try {
        const obj = JSON.parse(rawText);
        if (obj && obj.error && typeof obj.error.message === 'string') {
            return obj.error.message;
        }
    } catch {}
    return String(rawText || '未知错误').slice(0, 180);
}

function isLoopbackURL(urlString) {
    try {
        const host = new URL(String(urlString || '')).hostname.toLowerCase();
        return host === '127.0.0.1' || host === 'localhost' || host === '::1';
    } catch {
        return false;
    }
}

function parseOllamaTags(rawJson) {
    try {
        const obj = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
        if (!obj || !Array.isArray(obj.models)) return [];
        return obj.models.map(m => m && m.name).filter(Boolean).sort();
    } catch {
        return [];
    }
}

function estimateTokens(text) {
    return Math.max(1, Math.floor(String(text || '').length / 2));
}

class TranslationService {
    constructor(preferences, secretStore, cache = null) {
        this.prefs = preferences;
        this.secrets = secretStore;
        this.cache = cache || new TranslationCache();
        this.sessionTokens = 0;
        this.sessionTranslatedUnits = 0;

        this.activeSelectionController = null;
        this.activeAskController = null;
        this.activeBilingualControllers = new Map();
    }

    _buildChatInit({ apiKey, baseURL = '', model, messages, stream, temperature = 0.2, maxTokens = null, signal }) {
        if (!apiKey && !isLoopbackURL(baseURL)) throw makeTranslationError('missingAPIKey');
        const effectiveModel = String(model || '').trim();
        if (!effectiveModel) throw makeTranslationError('missingModel');

        const body = {
            model: effectiveModel,
            messages,
            stream
        };
        if (temperature != null && !effectiveModel.toLowerCase().includes('reasoner')) {
            body.temperature = temperature;
        }
        if (maxTokens != null) {
            body.max_tokens = maxTokens;
        }

        const headers = { 'Content-Type': 'application/json' };
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

        return {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            signal
        };
    }

    async probeOllamaModels(baseURL = null) {
        let base = String(baseURL || this.prefs.ollamaBaseURL || 'http://127.0.0.1:11434').trim().replace(/\/+$/, '');
        if (base.endsWith('/v1')) base = base.slice(0, -3);
        if (!isLoopbackURL(base)) return [];
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1500);
        try {
            const resp = await fetch(`${base}/api/tags`, { method: 'GET', signal: controller.signal });
            if (!resp.ok) return [];
            const txt = await resp.text();
            return parseOllamaTags(txt);
        } catch {
            return [];
        } finally {
            clearTimeout(timer);
        }
    }

    async checkLocalProviders() {
        const models = await this.probeOllamaModels();
        return {
            ollamaRunning: models.length > 0,
            ollamaModels: models,
            appleOfflineSupported: false,
            appleOfflineStatus: 'os_unsupported'
        };
    }

    _resolveKey(apiKey, fallbackToAskKey, reuseTranslationKey) {
        const trimmed = String(apiKey || '').trim();
        if (trimmed) return trimmed;
        if (fallbackToAskKey) {
            return reuseTranslationKey ? this.secrets.deepSeekAPIKey : this.secrets.askAPIKey;
        }
        return this.secrets.deepSeekAPIKey;
    }

    async fetchAvailableModels({ apiKey, baseURL, fallbackToAskKey = false, reuseTranslationKey = true }) {
        const effectiveKey = this._resolveKey(apiKey, fallbackToAskKey, reuseTranslationKey);
        if (!effectiveKey) return { ok: false, error: makeTranslationError('missingAPIKey') };
        const url = modelsURL(baseURL);
        if (!url) return { ok: false, error: makeTranslationError('invalidEndpoint') };

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 20000);
        try {
            const resp = await fetch(url, {
                method: 'GET',
                headers: { Authorization: `Bearer ${effectiveKey}` },
                signal: controller.signal
            });
            const text = await resp.text();
            if (!resp.ok) {
                return { ok: false, error: makeTranslationError('httpError', resp.status, extractErrorMessage(text)) };
            }
            const obj = JSON.parse(text);
            if (!obj || !Array.isArray(obj.data)) {
                return { ok: false, error: makeTranslationError('emptyResponse') };
            }
            const ids = obj.data.map(m => m && m.id).filter(Boolean).sort();
            return { ok: true, models: ids };
        } catch (err) {
            return { ok: false, error: err };
        } finally {
            clearTimeout(timer);
        }
    }

    async testConnection({ apiKey, baseURL, model, fallbackToAskKey = false, reuseTranslationKey = true }) {
        const effectiveKey = this._resolveKey(apiKey, fallbackToAskKey, reuseTranslationKey);
        const url = endpointURL(baseURL);
        if (!url) return { ok: false, error: makeTranslationError('invalidEndpoint') };

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25000);
        try {
            const init = this._buildChatInit({
                apiKey: effectiveKey,
                model,
                messages: [
                    { role: 'system', content: 'Reply with OK.' },
                    { role: 'user', content: 'Hello' }
                ],
                stream: false,
                temperature: 0.2,
                maxTokens: 8,
                signal: controller.signal
            });
            const resp = await fetch(url, init);
            const text = await resp.text();
            if (!resp.ok) {
                return { ok: false, error: makeTranslationError('httpError', resp.status, extractErrorMessage(text)) };
            }
            return { ok: true, message: `连接成功（模型：${String(model || '').trim()}）` };
        } catch (err) {
            return { ok: false, error: err };
        } finally {
            clearTimeout(timer);
        }
    }

    cancelSelectionTranslation() {
        if (this.activeSelectionController) {
            this.activeSelectionController.abort();
            this.activeSelectionController = null;
        }
    }

    async _readSSELines(response, signal, onPayload) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        while (true) {
            if (signal.aborted) return;
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let newlineIdx;
            while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
                const line = buffer.slice(0, newlineIdx).trim();
                buffer = buffer.slice(newlineIdx + 1);
                if (!line.startsWith('data:')) continue;
                const payload = line.slice(5).trim();
                if (payload === '[DONE]') return;
                try {
                    const obj = JSON.parse(payload);
                    onPayload(obj);
                } catch {}
            }
        }
        const tail = buffer.trim();
        if (tail.startsWith('data:')) {
            const payload = tail.slice(5).trim();
            if (payload && payload !== '[DONE]') {
                try {
                    onPayload(JSON.parse(payload));
                } catch {}
            }
        }
    }

    async streamTranslateSelection({ requestID, text, targetLang, bypassCache, onDelta, onDone, onError }) {
        this.cancelSelectionTranslation();

        let apiKey = this.secrets.deepSeekAPIKey;
        const provider = this.prefs.translationProvider || 'auto';
        const effectiveTarget = targetLang || this.prefs.translationTargetLang;
        const style = this.prefs.translationStyle;
        const customPrompt = this.prefs.translationCustomPrompt;
        let model = this.prefs.translationModel.trim();
        let baseURL = this.prefs.translationBaseURL;

        if (provider === 'ollama' || (provider === 'auto' && !apiKey)) {
            const ollamaURL = this.prefs.ollamaBaseURL;
            const localModels = await this.probeOllamaModels(ollamaURL);
            const chosen = this.prefs.ollamaModel || localModels[0] || '';
            if (localModels.length > 0 && chosen) {
                apiKey = '';
                baseURL = ollamaURL;
                model = chosen;
            } else {
                onError(
                    provider === 'ollama'
                        ? `未检测到本机 Ollama 服务（${ollamaURL}），请先启动 Ollama 并拉取模型。`
                        : makeTranslationError('missingAPIKey').message,
                    provider !== 'ollama'
                );
                return;
            }
        } else if (!apiKey) {
            onError(makeTranslationError('missingAPIKey').message, true);
            return;
        }
        if (!model) {
            onError(makeTranslationError('missingModel').message, true);
            return;
        }

        if (!bypassCache) {
            const cached = this.cache.get(text, effectiveTarget, style, model, customPrompt);
            if (cached) {
                onDelta(cached);
                onDone(cached);
                return;
            }
        }

        const { system, user } = TranslationPromptBuilder.buildSelectionMessages(text, effectiveTarget, style, customPrompt);
        const url = endpointURL(baseURL);
        if (!url) {
            onError(makeTranslationError('invalidEndpoint').message, false);
            return;
        }

        const controller = new AbortController();
        this.activeSelectionController = controller;

        try {
            const init = this._buildChatInit({
                apiKey,
                baseURL,
                model,
                messages: [
                    { role: 'system', content: system },
                    { role: 'user', content: user }
                ],
                stream: true,
                temperature: 0.2,
                signal: controller.signal
            });
            const resp = await fetch(url, init);
            if (!resp.ok) {
                const errText = await resp.text();
                throw makeTranslationError('httpError', resp.status, extractErrorMessage(errText));
            }
            let accumulated = '';
            await this._readSSELines(resp, controller.signal, (obj) => {
                const delta = obj && obj.choices && obj.choices[0] && obj.choices[0].delta;
                const piece = delta && delta.content;
                if (piece) {
                    accumulated += piece;
                    onDelta(piece);
                }
            });
            if (controller.signal.aborted) return;
            const finalResult = accumulated.trim();
            if (!finalResult) throw makeTranslationError('emptyResponse');
            this.cache.set(text, finalResult, effectiveTarget, style, model, customPrompt);
            this.sessionTranslatedUnits += 1;
            this.sessionTokens += estimateTokens(text) + estimateTokens(finalResult);
            onDone(finalResult);
        } catch (err) {
            if (controller.signal.aborted || err.name === 'AbortError') return;
            onError(err.message || '翻译请求失败', false);
        } finally {
            if (this.activeSelectionController === controller) {
                this.activeSelectionController = null;
            }
        }
    }

    cancelAllBilingualTranslations() {
        for (const controller of this.activeBilingualControllers.values()) {
            controller.abort();
        }
        this.activeBilingualControllers.clear();
    }

    async translateBilingualBatch({ batchID, items, bypassCache, onResults, onError }) {
        let apiKey = this.secrets.deepSeekAPIKey;
        const provider = this.prefs.translationProvider || 'auto';
        const targetLang = this.prefs.translationTargetLang;
        const style = this.prefs.translationStyle;
        const customPrompt = this.prefs.translationCustomPrompt;
        let model = this.prefs.translationModel.trim();
        let baseURL = this.prefs.translationBaseURL;

        if (provider === 'ollama' || (provider === 'auto' && !apiKey)) {
            const ollamaURL = this.prefs.ollamaBaseURL;
            const localModels = await this.probeOllamaModels(ollamaURL);
            const chosen = this.prefs.ollamaModel || localModels[0] || '';
            if (localModels.length > 0 && chosen) {
                apiKey = '';
                baseURL = ollamaURL;
                model = chosen;
            } else {
                onError(
                    provider === 'ollama'
                        ? `未检测到本机 Ollama 服务（${ollamaURL}），请先启动 Ollama 并拉取模型。`
                        : makeTranslationError('missingAPIKey').message,
                    provider !== 'ollama'
                );
                return;
            }
        } else if (!apiKey) {
            onError(makeTranslationError('missingAPIKey').message, true);
            return;
        }
        if (!model) {
            onError(makeTranslationError('missingModel').message, true);
            return;
        }

        const cachedHits = {};
        const toFetch = [];
        for (const item of items) {
            if (TranslationPromptBuilder.shouldSkipTranslation(item.text)) {
                cachedHits[item.id] = '';
                continue;
            }
            const hit = !bypassCache ? this.cache.get(item.text, targetLang, style, model, customPrompt) : null;
            if (hit) cachedHits[item.id] = hit;
            else toFetch.push(item);
        }

        if (Object.keys(cachedHits).length > 0) {
            onResults(cachedHits, toFetch.length === 0);
        }
        if (toFetch.length === 0) return;

        const url = endpointURL(baseURL);
        if (!url) {
            onError(makeTranslationError('invalidEndpoint').message, false);
            return;
        }

        const { system, user } = TranslationPromptBuilder.buildBatchMessages(toFetch, targetLang, style, customPrompt);
        const controller = new AbortController();
        this.activeBilingualControllers.set(batchID, controller);

        try {
            const init = this._buildChatInit({
                apiKey,
                baseURL,
                model,
                messages: [
                    { role: 'system', content: system },
                    { role: 'user', content: user }
                ],
                stream: false,
                temperature: 0.2,
                signal: controller.signal
            });
            const resp = await fetch(url, init);
            if (controller.signal.aborted) return;
            const rawText = await resp.text();
            if (!resp.ok) {
                throw makeTranslationError('httpError', resp.status, extractErrorMessage(rawText));
            }
            const obj = JSON.parse(rawText);
            const content = obj && obj.choices && obj.choices[0] && obj.choices[0].message && obj.choices[0].message.content;
            if (!content) throw makeTranslationError('emptyResponse');

            if (obj.usage && typeof obj.usage.total_tokens === 'number') {
                this.sessionTokens += obj.usage.total_tokens;
            } else {
                this.sessionTokens += estimateTokens(user) + estimateTokens(content);
            }

            const parsed = TranslationPromptBuilder.parseBatchResponse(content, toFetch.map(i => i.id));
            const pairsToCache = [];
            for (const item of toFetch) {
                if (parsed[item.id]) {
                    pairsToCache.push({ text: item.text, translation: parsed[item.id] });
                }
            }
            this.cache.setMany(pairsToCache, targetLang, style, model, customPrompt);
            this.sessionTranslatedUnits += pairsToCache.length;
            onResults(parsed, true);
        } catch (err) {
            if (controller.signal.aborted || err.name === 'AbortError') return;
            onError(err.message || '批量翻译失败', false);
        } finally {
            this.activeBilingualControllers.delete(batchID);
        }
    }

    cancelAskSelection() {
        if (this.activeAskController) {
            this.activeAskController.abort();
            this.activeAskController = null;
        }
    }

    async streamAskSelection({ requestID, selectedText, question, history, docTitle, surroundingContext, onDelta, onDone, onError }) {
        this.cancelAskSelection();

        const baseURL = this.prefs.askBaseURL;
        const apiKey = this.prefs.askReuseTranslationKey
            ? this.secrets.deepSeekAPIKey
            : this.secrets.askAPIKey;
        if (!apiKey && !isLoopbackURL(baseURL)) {
            onError('尚未配置 AI 问答 API Key，请先在「设置 → AI 问答设置」中填写，或将 Base URL 指向本地 Ollama（http://127.0.0.1:11434）。', true);
            return;
        }

        const model = this.prefs.askModel.trim();
        if (!model) {
            onError(makeTranslationError('missingModel').message, true);
            return;
        }

        const url = endpointURL(baseURL);
        if (!url) {
            onError(makeTranslationError('invalidEndpoint').message, false);
            return;
        }

        const messages = AskPromptBuilder.buildMessages({
            selectedText,
            question,
            history,
            systemPrompt: this.prefs.askSystemPrompt,
            docTitle,
            surroundingContext: this.prefs.askIncludeContext ? surroundingContext : null
        });

        const controller = new AbortController();
        this.activeAskController = controller;

        try {
            const init = this._buildChatInit({
                apiKey,
                baseURL,
                model,
                messages,
                stream: true,
                temperature: 0.4,
                signal: controller.signal
            });
            const resp = await fetch(url, init);
            if (!resp.ok) {
                const errText = await resp.text();
                throw makeTranslationError('httpError', resp.status, extractErrorMessage(errText));
            }
            let accumulatedContent = '';
            let accumulatedReasoning = '';
            await this._readSSELines(resp, controller.signal, (obj) => {
                const delta = obj && obj.choices && obj.choices[0] && obj.choices[0].delta;
                if (!delta) return;
                const piece = delta.content || '';
                const reasoning = delta.reasoning_content || '';
                if (piece || reasoning) {
                    accumulatedContent += piece;
                    accumulatedReasoning += reasoning;
                    onDelta(piece, reasoning);
                }
            });
            if (controller.signal.aborted) return;
            const finalContent = accumulatedContent.trim();
            const finalReasoning = accumulatedReasoning.trim();
            if (!finalContent && !finalReasoning) throw makeTranslationError('emptyResponse');
            this.sessionTokens += estimateTokens(selectedText) + estimateTokens(question) + estimateTokens(finalContent);
            onDone(finalContent, finalReasoning);
        } catch (err) {
            if (controller.signal.aborted || err.name === 'AbortError') return;
            onError(err.message || 'AI 问答请求失败', false);
        } finally {
            if (this.activeAskController === controller) {
                this.activeAskController = null;
            }
        }
    }
}

module.exports = {
    TranslationService,
    endpointURL,
    modelsURL,
    isLoopbackURL,
    parseOllamaTags
};
