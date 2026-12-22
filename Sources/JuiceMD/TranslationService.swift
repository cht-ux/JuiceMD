import JuiceMDCore
import Foundation
import NaturalLanguage
#if canImport(Translation)
import Translation
#endif

enum TranslationError: LocalizedError {
    case missingAPIKey
    case missingModel
    case invalidEndpoint
    case localUnavailable(String)
    case httpError(Int, String)
    case emptyResponse
    case cancelled

    var errorDescription: String? {
        switch self {
        case .missingAPIKey:
            return "尚未配置 API Key，请先在「设置」中填写，或启动本地 Ollama / 下载系统离线翻译语言包。"
        case .missingModel:
            return "尚未选择模型，请先在「设置」中点击「拉取模型」或填写自定义模型名称。"
        case .invalidEndpoint:
            return "翻译接口地址格式无效，请检查 Base URL 设置。"
        case .localUnavailable(let msg):
            return msg
        case .httpError(let code, let detail):
            switch code {
            case 401: return "API Key 无效或已过期 (401)，请检查 DeepSeek Key。"
            case 402: return "DeepSeek 账户余额不足 (402)，请充值后重试。"
            case 429: return "请求频率过高触发限流 (429)，请稍候再试。"
            case 500...599: return "DeepSeek 服务暂时异常 (\(code))，请稍后重试。"
            default: return "翻译请求失败 (\(code))：\(detail)"
            }
        case .emptyResponse:
            return "翻译服务未返回有效内容。"
        case .cancelled:
            return "已取消翻译"
        }
    }
}

@MainActor
final class TranslationService {
    static let shared = TranslationService()

    let cache = TranslationCache()
    private(set) var sessionTokens: Int = 0
    private(set) var sessionTranslatedUnits: Int = 0

    private var activeSelectionTask: Task<Void, Never>?
    private var activeAskTask: Task<Void, Never>?
    private var activeBilingualTasks: [String: Task<Void, Never>] = [:]

    private init() {}

    func endpointURL(baseURLString: String) -> URL? {
        var base = baseURLString.trimmingCharacters(in: .whitespacesAndNewlines)
        if base.isEmpty { base = "https://api.deepseek.com" }
        while base.hasSuffix("/") { base.removeLast() }
        if base.hasSuffix("/chat/completions") {
            return URL(string: base)
        }
        if base.hasSuffix("/v1") {
            return URL(string: base + "/chat/completions")
        }
        return URL(string: base + "/v1/chat/completions")
    }

    static var supportsAppleOfflineTranslation: Bool {
        if #available(macOS 26.0, *) { return true }
        return false
    }

    static func isLoopbackURL(_ urlString: String) -> Bool {
        guard let host = URL(string: urlString)?.host?.lowercased() else { return false }
        return host == "127.0.0.1" || host == "localhost" || host == "::1"
    }

    static func parseOllamaTags(data: Data) -> [String] {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let models = obj["models"] as? [[String: Any]] else {
            return []
        }
        return models.compactMap { $0["name"] as? String }.filter { !$0.isEmpty }.sorted()
    }

    func probeOllamaModels(baseURL: String? = nil) async -> [String] {
        var base = (baseURL ?? Preferences.shared.ollamaBaseURL).trimmingCharacters(in: .whitespacesAndNewlines)
        if base.isEmpty { base = "http://127.0.0.1:11434" }
        while base.hasSuffix("/") { base.removeLast() }
        if base.hasSuffix("/v1") { base = String(base.dropLast(3)) }
        guard Self.isLoopbackURL(base), let url = URL(string: base + "/api/tags") else { return [] }
        var req = URLRequest(url: url, timeoutInterval: 1.5)
        req.httpMethod = "GET"
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            return []
        }
        return Self.parseOllamaTags(data: data)
    }

    func appleOfflineStatus(for targetLang: String = "zh-Hans", sampleSource: String = "en") async -> String {
        #if canImport(Translation)
        if #available(macOS 26.0, *) {
            let availability = LanguageAvailability()
            let src = Locale.Language(identifier: sampleSource)
            let tgt = Locale.Language(identifier: targetLang == "auto" ? "zh-Hans" : targetLang)
            let status = await availability.status(from: src, to: tgt)
            switch status {
            case .installed: return "installed"
            case .supported: return "download_needed"
            default: return "unsupported"
            }
        }
        #endif
        return "os_unsupported"
    }

    private func resolveAppleLanguagePair(text: String, targetLang: String) -> (source: Locale.Language, target: Locale.Language) {
        let recognizer = NLLanguageRecognizer()
        recognizer.processString(text)
        let detected = recognizer.dominantLanguage
        let srcCode: String
        switch detected {
        case .simplifiedChinese: srcCode = "zh-Hans"
        case .traditionalChinese: srcCode = "zh-Hant"
        case .japanese: srcCode = "ja"
        case .korean: srcCode = "ko"
        case .french: srcCode = "fr"
        case .german: srcCode = "de"
        case .spanish: srcCode = "es"
        default: srcCode = "en"
        }
        let tgtCode: String
        if targetLang == "auto" || targetLang.isEmpty {
            tgtCode = srcCode.hasPrefix("zh") ? "en" : "zh-Hans"
        } else if targetLang == "zh" {
            tgtCode = "zh-Hans"
        } else {
            tgtCode = targetLang
        }
        return (Locale.Language(identifier: srcCode), Locale.Language(identifier: tgtCode))
    }

    private func translateWithAppleOffline(text: String, targetLang: String) async throws -> String {
        #if canImport(Translation)
        if #available(macOS 26.0, *) {
            let pair = resolveAppleLanguagePair(text: text, targetLang: targetLang)
            let availability = LanguageAvailability()
            let status = await availability.status(from: pair.source, to: pair.target)
            guard status == .installed else {
                if status == .supported {
                    throw TranslationError.localUnavailable("系统尚未下载离线翻译语言包（\(pair.source.minimalIdentifier) → \(pair.target.minimalIdentifier)）。请前往「系统设置 → 通用 → 语言与地区 → 翻译语言」下载。")
                }
                throw TranslationError.localUnavailable("当前语言组合暂不支持 macOS 原生离线翻译。")
            }
            let session = TranslationSession(installedSource: pair.source, target: pair.target)
            let resp = try await session.translate(text)
            return resp.targetText
        }
        #endif
        throw TranslationError.localUnavailable("原生离线翻译需要 macOS 26.0 或更高版本。")
    }

    private func translateBatchWithAppleOffline(items: [TranslationBatchItem], targetLang: String) async throws -> [String: String] {
        #if canImport(Translation)
        if #available(macOS 26.0, *) {
            guard let first = items.first else { return [:] }
            let pair = resolveAppleLanguagePair(text: first.text, targetLang: targetLang)
            let availability = LanguageAvailability()
            let status = await availability.status(from: pair.source, to: pair.target)
            guard status == .installed else {
                if status == .supported {
                    throw TranslationError.localUnavailable("系统尚未下载离线翻译语言包（\(pair.source.minimalIdentifier) → \(pair.target.minimalIdentifier)）。请前往「系统设置 → 通用 → 语言与地区 → 翻译语言」下载。")
                }
                throw TranslationError.localUnavailable("当前语言组合暂不支持 macOS 原生离线翻译。")
            }
            let session = TranslationSession(installedSource: pair.source, target: pair.target)
            let requests = items.map { TranslationSession.Request(sourceText: $0.text, clientIdentifier: $0.id) }
            let responses = try await session.translations(from: requests)
            var out: [String: String] = [:]
            for r in responses {
                if let cid = r.clientIdentifier {
                    out[cid] = r.targetText
                }
            }
            return out
        }
        #endif
        throw TranslationError.localUnavailable("原生离线翻译需要 macOS 26.0 或更高版本。")
    }

    private func resolveLocalCapabilities() async -> [String: Any] {
        let ollamaModels = await probeOllamaModels()
        let appleStatus = await appleOfflineStatus()
        return [
            "ollamaRunning": !ollamaModels.isEmpty,
            "ollamaModels": ollamaModels,
            "appleOfflineSupported": Self.supportsAppleOfflineTranslation,
            "appleOfflineStatus": appleStatus
        ]
    }

    func checkLocalProviders() async -> [String: Any] {
        await resolveLocalCapabilities()
    }

    private func buildRequest(
        apiKey: String,
        baseURL: String,
        model: String,
        messages: [[String: String]],
        stream: Bool,
        temperature: Double? = 0.2,
        maxTokens: Int? = nil
    ) throws -> URLRequest {
        let isLocal = Self.isLoopbackURL(baseURL)
        guard !apiKey.isEmpty || isLocal else { throw TranslationError.missingAPIKey }
        guard let url = endpointURL(baseURLString: baseURL) else { throw TranslationError.invalidEndpoint }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 60
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !apiKey.isEmpty {
            req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        }

        let effectiveModel = model.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !effectiveModel.isEmpty else { throw TranslationError.missingModel }
        var body: [String: Any] = [
            "model": effectiveModel,
            "messages": messages,
            "stream": stream
        ]
        // DeepSeek R1 (deepseek-reasoner) ignores or rejects temperature in some versions; omit when reasoner
        if let temperature, !effectiveModel.lowercased().contains("reasoner") {
            body["temperature"] = temperature
        }
        if let maxTokens {
            body["max_tokens"] = maxTokens
        }
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        return req
    }

    private func buildRequest(
        apiKey: String,
        baseURL: String,
        model: String,
        system: String,
        user: String,
        stream: Bool,
        maxTokens: Int? = nil
    ) throws -> URLRequest {
        try buildRequest(
            apiKey: apiKey,
            baseURL: baseURL,
            model: model,
            messages: [
                ["role": "system", "content": system],
                ["role": "user", "content": user]
            ],
            stream: stream,
            temperature: 0.2,
            maxTokens: maxTokens
        )
    }

    func modelsURL(baseURLString: String) -> URL? {
        var base = baseURLString.trimmingCharacters(in: .whitespacesAndNewlines)
        if base.isEmpty { base = "https://api.deepseek.com" }
        while base.hasSuffix("/") { base.removeLast() }
        if base.hasSuffix("/chat/completions") {
            base = String(base.dropLast("/chat/completions".count))
        }
        if base.hasSuffix("/models") {
            return URL(string: base)
        }
        if base.hasSuffix("/v1") {
            return URL(string: base + "/models")
        }
        return URL(string: base + "/v1/models")
    }

    func fetchAvailableModels(
        apiKey: String?,
        baseURL: String,
        fallbackToAskKey: Bool = false,
        reuseTranslationKey: Bool = true
    ) async -> Result<[String], Error> {
        let trimmedInput = apiKey?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let effectiveKey: String
        if !trimmedInput.isEmpty {
            effectiveKey = trimmedInput
        } else if fallbackToAskKey {
            effectiveKey = reuseTranslationKey ? SecretStore.shared.deepSeekAPIKey : SecretStore.shared.askAPIKey
        } else {
            effectiveKey = SecretStore.shared.deepSeekAPIKey
        }
        guard !effectiveKey.isEmpty else { return .failure(TranslationError.missingAPIKey) }
        guard let url = modelsURL(baseURLString: baseURL) else { return .failure(TranslationError.invalidEndpoint) }

        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.timeoutInterval = 20
        req.setValue("Bearer \(effectiveKey)", forHTTPHeaderField: "Authorization")

        do {
            let (data, response) = try await URLSession.shared.data(for: req)
            guard let http = response as? HTTPURLResponse else {
                return .failure(TranslationError.emptyResponse)
            }
            if !(200...299).contains(http.statusCode) {
                return .failure(TranslationError.httpError(http.statusCode, extractErrorMessage(from: data)))
            }
            guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let arr = obj["data"] as? [[String: Any]] else {
                return .failure(TranslationError.emptyResponse)
            }
            let ids = arr.compactMap { $0["id"] as? String }.sorted()
            return .success(ids)
        } catch {
            return .failure(error)
        }
    }

    // MARK: - Test Connection
    func testConnection(apiKey: String?, baseURL: String, model: String, fallbackToAskKey: Bool = false, reuseTranslationKey: Bool = true) async -> Result<String, Error> {
        let trimmedInput = apiKey?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let effectiveKey: String
        if !trimmedInput.isEmpty {
            effectiveKey = trimmedInput
        } else if fallbackToAskKey {
            effectiveKey = reuseTranslationKey ? SecretStore.shared.deepSeekAPIKey : SecretStore.shared.askAPIKey
        } else {
            effectiveKey = SecretStore.shared.deepSeekAPIKey
        }
        do {
            let req = try buildRequest(
                apiKey: effectiveKey,
                baseURL: baseURL,
                model: model,
                system: "Reply with OK.",
                user: "Hello",
                stream: false,
                maxTokens: 8
            )
            let (data, response) = try await URLSession.shared.data(for: req)
            guard let http = response as? HTTPURLResponse else {
                return .failure(TranslationError.emptyResponse)
            }
            if !(200...299).contains(http.statusCode) {
                let msg = extractErrorMessage(from: data)
                return .failure(TranslationError.httpError(http.statusCode, msg))
            }
            return .success("连接成功（模型：\(model.trimmingCharacters(in: .whitespacesAndNewlines))）")
        } catch {
            return .failure(error)
        }
    }

    // MARK: - Streaming Selection Translation
    func cancelSelectionTranslation() {
        activeSelectionTask?.cancel()
        activeSelectionTask = nil
    }

    func streamTranslateSelection(
        requestID: String,
        text: String,
        targetLang: String?,
        bypassCache: Bool,
        onDelta: @escaping @MainActor (String) -> Void,
        onDone: @escaping @MainActor (String) -> Void,
        onError: @escaping @MainActor (String, Bool) -> Void
    ) {
        cancelSelectionTranslation()

        let prefs = Preferences.shared
        let provider = prefs.translationProvider
        let apiKey = SecretStore.shared.deepSeekAPIKey
        let effectiveTarget = (targetLang?.isEmpty == false) ? targetLang! : prefs.translationTargetLang
        let style = prefs.translationStyle
        let customPrompt = prefs.translationCustomPrompt

        if provider == "apple" {
            activeSelectionTask = Task {
                do {
                    let result = try await self.translateWithAppleOffline(text: text, targetLang: effectiveTarget)
                    if Task.isCancelled { return }
                    onDelta(result)
                    sessionTranslatedUnits += 1
                    onDone(result)
                } catch is CancellationError {
                    return
                } catch {
                    onError(error.localizedDescription, false)
                }
            }
            return
        }

        if provider == "ollama" || (provider == "auto" && apiKey.isEmpty) {
            activeSelectionTask = Task {
                let ollamaURL = prefs.ollamaBaseURL
                let models = await self.probeOllamaModels(baseURL: ollamaURL)
                if Task.isCancelled { return }
                let chosenModel = !prefs.ollamaModel.isEmpty ? prefs.ollamaModel : (models.first ?? "")
                if !models.isEmpty && !chosenModel.isEmpty {
                    let (sysPrompt, userPrompt) = TranslationPromptBuilder.buildSelectionMessages(
                        text: text,
                        targetLang: effectiveTarget,
                        style: style,
                        customPrompt: customPrompt
                    )
                    do {
                        let req = try self.buildRequest(
                            apiKey: "",
                            baseURL: ollamaURL,
                            model: chosenModel,
                            system: sysPrompt,
                            user: userPrompt,
                            stream: true
                        )
                        let (bytes, response) = try await URLSession.shared.bytes(for: req)
                        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                            throw TranslationError.emptyResponse
                        }
                        var acc = ""
                        for try await line in bytes.lines {
                            if Task.isCancelled { return }
                            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard trimmed.hasPrefix("data:") else { continue }
                            let payload = trimmed.dropFirst(5).trimmingCharacters(in: .whitespaces)
                            if payload == "[DONE]" { break }
                            guard let jd = payload.data(using: .utf8),
                                  let obj = try? JSONSerialization.jsonObject(with: jd) as? [String: Any],
                                  let choices = obj["choices"] as? [[String: Any]],
                                  let delta = choices.first?["delta"] as? [String: Any],
                                  let piece = delta["content"] as? String, !piece.isEmpty else { continue }
                            acc += piece
                            onDelta(piece)
                        }
                        if Task.isCancelled { return }
                        let finalText = acc.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !finalText.isEmpty else { throw TranslationError.emptyResponse }
                        sessionTranslatedUnits += 1
                        onDone(finalText)
                    } catch is CancellationError {
                        return
                    } catch {
                        if (error as NSError).code == NSURLErrorCancelled { return }
                        onError(error.localizedDescription, false)
                    }
                    return
                }
                if provider == "ollama" {
                    onError("未检测到本机 Ollama 服务（\(ollamaURL)），请先启动 Ollama 并拉取模型。", false)
                    return
                }
                // Auto fallback: try macOS native offline translation when no API key & no Ollama
                do {
                    let offline = try await self.translateWithAppleOffline(text: text, targetLang: effectiveTarget)
                    if Task.isCancelled { return }
                    onDelta(offline)
                    sessionTranslatedUnits += 1
                    onDone(offline)
                } catch is CancellationError {
                    return
                } catch {
                    onError("\(TranslationError.missingAPIKey.localizedDescription)\n（离线兜底未就绪：\(error.localizedDescription)）", true)
                }
            }
            return
        }

        if apiKey.isEmpty {
            onError(TranslationError.missingAPIKey.localizedDescription, true)
            return
        }
        let model = prefs.translationModel.trimmingCharacters(in: .whitespacesAndNewlines)
        let baseURL = prefs.translationBaseURL
        if model.isEmpty {
            onError(TranslationError.missingModel.localizedDescription, true)
            return
        }

        if !bypassCache, let cached = cache.get(text: text, targetLang: effectiveTarget, style: style, model: model, customPrompt: customPrompt) {
            onDelta(cached)
            onDone(cached)
            return
        }

        let (sysPrompt, userPrompt) = TranslationPromptBuilder.buildSelectionMessages(
            text: text,
            targetLang: effectiveTarget,
            style: style,
            customPrompt: customPrompt
        )

        activeSelectionTask = Task {
            do {
                let req = try buildRequest(
                    apiKey: apiKey,
                    baseURL: baseURL,
                    model: model,
                    system: sysPrompt,
                    user: userPrompt,
                    stream: true
                )
                let (bytes, response) = try await URLSession.shared.bytes(for: req)
                guard let http = response as? HTTPURLResponse else {
                    throw TranslationError.emptyResponse
                }
                if !(200...299).contains(http.statusCode) {
                    var errData = Data()
                    for try await b in bytes { errData.append(b) }
                    throw TranslationError.httpError(http.statusCode, extractErrorMessage(from: errData))
                }

                var accumulated = ""
                for try await line in bytes.lines {
                    if Task.isCancelled { return }
                    let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard trimmed.hasPrefix("data:") else { continue }
                    let payload = trimmed.dropFirst(5).trimmingCharacters(in: .whitespaces)
                    if payload == "[DONE]" { break }
                    guard let jsonData = payload.data(using: .utf8),
                          let obj = try? JSONSerialization.jsonObject(with: jsonData) as? [String: Any],
                          let choices = obj["choices"] as? [[String: Any]],
                          let delta = choices.first?["delta"] as? [String: Any],
                          let piece = delta["content"] as? String,
                          !piece.isEmpty else {
                        continue
                    }
                    accumulated += piece
                    onDelta(piece)
                }

                if Task.isCancelled { return }
                let finalResult = accumulated.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !finalResult.isEmpty else { throw TranslationError.emptyResponse }

                cache.set(text: text, translation: finalResult, targetLang: effectiveTarget, style: style, model: model, customPrompt: customPrompt)
                sessionTranslatedUnits += 1
                sessionTokens += estimateTokens(text) + estimateTokens(finalResult)
                onDone(finalResult)
            } catch is CancellationError {
                return
            } catch {
                if (error as NSError).code == NSURLErrorCancelled { return }
                onError(error.localizedDescription, false)
            }
        }
    }

    // MARK: - Immersive Bilingual Batch Translation
    func cancelAllBilingualTranslations() {
        for (_, task) in activeBilingualTasks {
            task.cancel()
        }
        activeBilingualTasks.removeAll()
    }

    func translateBilingualBatch(
        batchID: String,
        items: [TranslationBatchItem],
        bypassCache: Bool,
        onResults: @escaping @MainActor ([String: String], Bool) -> Void,
        onError: @escaping @MainActor (String, Bool) -> Void
    ) {
        let prefs = Preferences.shared
        let provider = prefs.translationProvider
        let apiKey = SecretStore.shared.deepSeekAPIKey
        let targetLang = prefs.translationTargetLang
        let style = prefs.translationStyle
        let customPrompt = prefs.translationCustomPrompt

        if provider == "apple" || (provider == "auto" && apiKey.isEmpty) {
            let task = Task {
                defer { activeBilingualTasks.removeValue(forKey: batchID) }
                if provider == "auto" {
                    let ollamaURL = prefs.ollamaBaseURL
                    let models = await self.probeOllamaModels(baseURL: ollamaURL)
                    let chosenModel = !prefs.ollamaModel.isEmpty ? prefs.ollamaModel : (models.first ?? "")
                    if !models.isEmpty && !chosenModel.isEmpty {
                        await self.executeBatchHTTP(batchID: batchID, items: items, apiKey: "", baseURL: ollamaURL, model: chosenModel, targetLang: targetLang, style: style, customPrompt: customPrompt, bypassCache: bypassCache, onResults: onResults, onError: onError)
                        return
                    }
                }
                let cleanItems = items.filter { !TranslationPromptBuilder.shouldSkipTranslation($0.text) }
                if cleanItems.isEmpty {
                    onResults([:], true)
                    return
                }
                do {
                    let res = try await self.translateBatchWithAppleOffline(items: cleanItems, targetLang: targetLang)
                    if Task.isCancelled { return }
                    sessionTranslatedUnits += res.count
                    onResults(res, true)
                } catch is CancellationError {
                    return
                } catch {
                    onError(error.localizedDescription, provider == "auto")
                }
            }
            activeBilingualTasks[batchID] = task
            return
        }

        if provider == "ollama" {
            let task = Task {
                defer { activeBilingualTasks.removeValue(forKey: batchID) }
                let ollamaURL = prefs.ollamaBaseURL
                let models = await self.probeOllamaModels(baseURL: ollamaURL)
                let chosenModel = !prefs.ollamaModel.isEmpty ? prefs.ollamaModel : (models.first ?? "")
                guard !models.isEmpty && !chosenModel.isEmpty else {
                    onError("未检测到本机 Ollama 服务（\(ollamaURL)），请先启动 Ollama 并拉取模型。", false)
                    return
                }
                await self.executeBatchHTTP(batchID: batchID, items: items, apiKey: "", baseURL: ollamaURL, model: chosenModel, targetLang: targetLang, style: style, customPrompt: customPrompt, bypassCache: bypassCache, onResults: onResults, onError: onError)
            }
            activeBilingualTasks[batchID] = task
            return
        }

        if apiKey.isEmpty {
            onError(TranslationError.missingAPIKey.localizedDescription, true)
            return
        }
        let model = prefs.translationModel.trimmingCharacters(in: .whitespacesAndNewlines)
        let baseURL = prefs.translationBaseURL
        if model.isEmpty {
            onError(TranslationError.missingModel.localizedDescription, true)
            return
        }

        var cachedHits: [String: String] = [:]
        var toFetch: [TranslationBatchItem] = []

        for item in items {
            if TranslationPromptBuilder.shouldSkipTranslation(item.text) {
                cachedHits[item.id] = ""
                continue
            }
            if !bypassCache, let hit = cache.get(text: item.text, targetLang: targetLang, style: style, model: model, customPrompt: customPrompt) {
                cachedHits[item.id] = hit
            } else {
                toFetch.append(item)
            }
        }

        if !cachedHits.isEmpty {
            onResults(cachedHits, toFetch.isEmpty)
        }
        guard !toFetch.isEmpty else { return }

        let (sysPrompt, userPrompt) = TranslationPromptBuilder.buildBatchMessages(
            items: toFetch,
            targetLang: targetLang,
            style: style,
            customPrompt: customPrompt
        )

        let task = Task {
            defer { activeBilingualTasks.removeValue(forKey: batchID) }
            do {
                let req = try buildRequest(
                    apiKey: apiKey,
                    baseURL: baseURL,
                    model: model,
                    system: sysPrompt,
                    user: userPrompt,
                    stream: false
                )
                let (data, response) = try await URLSession.shared.data(for: req)
                if Task.isCancelled { return }
                guard let http = response as? HTTPURLResponse else {
                    throw TranslationError.emptyResponse
                }
                if !(200...299).contains(http.statusCode) {
                    throw TranslationError.httpError(http.statusCode, extractErrorMessage(from: data))
                }

                guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let choices = obj["choices"] as? [[String: Any]],
                      let message = choices.first?["message"] as? [String: Any],
                      let content = message["content"] as? String else {
                    throw TranslationError.emptyResponse
                }

                if let usage = obj["usage"] as? [String: Any], let total = usage["total_tokens"] as? Int {
                    sessionTokens += total
                } else {
                    sessionTokens += estimateTokens(userPrompt) + estimateTokens(content)
                }

                let parsed = TranslationPromptBuilder.parseBatchResponse(content, expectedIDs: toFetch.map(\.id))
                var pairsToCache: [(String, String)] = []
                for item in toFetch {
                    if let translated = parsed[item.id] {
                        pairsToCache.append((item.text, translated))
                    }
                }
                cache.setMany(pairsToCache, targetLang: targetLang, style: style, model: model, customPrompt: customPrompt)
                sessionTranslatedUnits += pairsToCache.count
                onResults(parsed, true)
            } catch is CancellationError {
                return
            } catch {
                if (error as NSError).code == NSURLErrorCancelled { return }
                onError(error.localizedDescription, false)
            }
        }
        activeBilingualTasks[batchID] = task
    }

    private func executeBatchHTTP(
        batchID: String,
        items: [TranslationBatchItem],
        apiKey: String,
        baseURL: String,
        model: String,
        targetLang: String,
        style: String,
        customPrompt: String,
        bypassCache: Bool,
        onResults: @escaping @MainActor ([String: String], Bool) -> Void,
        onError: @escaping @MainActor (String, Bool) -> Void
    ) async {
        var cachedHits: [String: String] = [:]
        var toFetch: [TranslationBatchItem] = []
        for item in items {
            if TranslationPromptBuilder.shouldSkipTranslation(item.text) {
                cachedHits[item.id] = ""
                continue
            }
            if !bypassCache, let hit = cache.get(text: item.text, targetLang: targetLang, style: style, model: model, customPrompt: customPrompt) {
                cachedHits[item.id] = hit
            } else {
                toFetch.append(item)
            }
        }
        if !cachedHits.isEmpty {
            onResults(cachedHits, toFetch.isEmpty)
        }
        guard !toFetch.isEmpty else { return }

        let (sysPrompt, userPrompt) = TranslationPromptBuilder.buildBatchMessages(
            items: toFetch,
            targetLang: targetLang,
            style: style,
            customPrompt: customPrompt
        )
        do {
            let req = try buildRequest(apiKey: apiKey, baseURL: baseURL, model: model, system: sysPrompt, user: userPrompt, stream: false)
            let (data, response) = try await URLSession.shared.data(for: req)
            if Task.isCancelled { return }
            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let choices = obj["choices"] as? [[String: Any]],
                  let message = choices.first?["message"] as? [String: Any],
                  let content = message["content"] as? String else {
                throw TranslationError.emptyResponse
            }
            if let usage = obj["usage"] as? [String: Any], let total = usage["total_tokens"] as? Int {
                sessionTokens += total
            } else {
                sessionTokens += estimateTokens(userPrompt) + estimateTokens(content)
            }
            let parsed = TranslationPromptBuilder.parseBatchResponse(content, expectedIDs: toFetch.map(\.id))
            var pairsToCache: [(String, String)] = []
            for item in toFetch {
                if let translated = parsed[item.id] {
                    pairsToCache.append((item.text, translated))
                }
            }
            cache.setMany(pairsToCache, targetLang: targetLang, style: style, model: model, customPrompt: customPrompt)
            sessionTranslatedUnits += pairsToCache.count
            onResults(parsed, true)
        } catch is CancellationError {
            return
        } catch {
            if (error as NSError).code == NSURLErrorCancelled { return }
            onError(error.localizedDescription, false)
        }
    }

    // MARK: - Streaming Selection Ask AI (划线询问)
    func cancelAskSelection() {
        activeAskTask?.cancel()
        activeAskTask = nil
    }

    func streamAskSelection(
        requestID: String,
        selectedText: String,
        question: String,
        history: [[String: String]],
        docTitle: String?,
        surroundingContext: String?,
        onDelta: @escaping @MainActor (String, String) -> Void,
        onDone: @escaping @MainActor (String, String) -> Void,
        onError: @escaping @MainActor (String, Bool) -> Void
    ) {
        cancelAskSelection()

        let prefs = Preferences.shared
        let baseURL = prefs.askBaseURL
        let apiKey = prefs.askReuseTranslationKey
            ? SecretStore.shared.deepSeekAPIKey
            : SecretStore.shared.askAPIKey

        if apiKey.isEmpty && !Self.isLoopbackURL(baseURL) {
            onError("尚未配置 AI 问答 API Key，请先在「设置 → AI 问答设置」中填写，或将 Base URL 指向本地 Ollama（http://127.0.0.1:11434）。", true)
            return
        }

        let model = prefs.askModel.trimmingCharacters(in: .whitespacesAndNewlines)
        if model.isEmpty {
            onError(TranslationError.missingModel.localizedDescription, true)
            return
        }
        let sysPrompt = prefs.askSystemPrompt
        let contextText = prefs.askIncludeContext ? surroundingContext : nil

        let messages = AskPromptBuilder.buildMessages(
            selectedText: selectedText,
            question: question,
            history: history,
            systemPrompt: sysPrompt,
            docTitle: docTitle,
            surroundingContext: contextText
        )

        activeAskTask = Task {
            do {
                let req = try buildRequest(
                    apiKey: apiKey,
                    baseURL: baseURL,
                    model: model,
                    messages: messages,
                    stream: true,
                    temperature: 0.4
                )
                let (bytes, response) = try await URLSession.shared.bytes(for: req)
                guard let http = response as? HTTPURLResponse else {
                    throw TranslationError.emptyResponse
                }
                if !(200...299).contains(http.statusCode) {
                    var errData = Data()
                    for try await b in bytes { errData.append(b) }
                    throw TranslationError.httpError(http.statusCode, extractErrorMessage(from: errData))
                }

                var accumulatedContent = ""
                var accumulatedReasoning = ""
                for try await line in bytes.lines {
                    if Task.isCancelled { return }
                    let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard trimmed.hasPrefix("data:") else { continue }
                    let payload = trimmed.dropFirst(5).trimmingCharacters(in: .whitespaces)
                    if payload == "[DONE]" { break }
                    guard let jsonData = payload.data(using: .utf8),
                          let obj = try? JSONSerialization.jsonObject(with: jsonData) as? [String: Any],
                          let choices = obj["choices"] as? [[String: Any]],
                          let delta = choices.first?["delta"] as? [String: Any] else {
                        continue
                    }
                    let piece = (delta["content"] as? String) ?? ""
                    let reasoning = (delta["reasoning_content"] as? String) ?? ""
                    if !piece.isEmpty || !reasoning.isEmpty {
                        accumulatedContent += piece
                        accumulatedReasoning += reasoning
                        onDelta(piece, reasoning)
                    }
                }

                if Task.isCancelled { return }
                let finalContent = accumulatedContent.trimmingCharacters(in: .whitespacesAndNewlines)
                let finalReasoning = accumulatedReasoning.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !finalContent.isEmpty || !finalReasoning.isEmpty else {
                    throw TranslationError.emptyResponse
                }
                sessionTokens += estimateTokens(selectedText) + estimateTokens(question) + estimateTokens(finalContent)
                onDone(finalContent, finalReasoning)
            } catch is CancellationError {
                return
            } catch {
                if (error as NSError).code == NSURLErrorCancelled { return }
                onError(error.localizedDescription, false)
            }
        }
    }

    private func estimateTokens(_ text: String) -> Int {
        max(1, text.count / 2)
    }

    private func extractErrorMessage(from data: Data) -> String {
        if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let err = obj["error"] as? [String: Any],
           let msg = err["message"] as? String {
            return msg
        }
        return String(data: data, encoding: .utf8)?.prefix(180).description ?? "未知错误"
    }
}
