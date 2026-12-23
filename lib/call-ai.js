/**
 * Вызов модели: главный API Таверны или профиль соединения. Внешние зависимости
 * (generateRaw, toastr, t, describeApiError, getContext) приходят параметром — так модуль
 * не привязан к IIFE расширения и его можно проверять в Node.
 */
import { extractTextFromResponse, buildConnectionOverrides, buildReasoningPayload, buildMessages, expandMacros, checkProfileSecret } from './model-connection.js';
import { getGenSetting, getSelectedConnectionProfile, applyMainApiReasoning, warnIfPresetMismatched, getSourceModel } from './gen-settings.js';

export function createCallAI({ generateRaw, toastr, t, describeApiError, getContext, getProxies = () => null, getSecretState = () => null }) {
    const warnedSecrets = new Set();

    // Вызов модели без системных промптов
    return async function callAI(promptText, images = []) {
        const visionImages = (Array.isArray(images) ? images : [images]).filter(Boolean);
        const ctx = getContext();
        const maxTokensSetting = parseInt(getGenSetting(ctx, 'max_tokens')) || 0;
        // 0 = «Авто»: не переопределяем, берём значение из пресета
        const maxTokens = maxTokensSetting > 0 ? maxTokensSetting : undefined;
        const reasoningEffort = getGenSetting(ctx, 'thinking_budget');
        const profile = getSelectedConnectionProfile(ctx);

        if (!profile) {
            console.log(`[NOVA] Using Tavern main API...`);
            // generateRaw в этой версии ST не умеет картинки — предупреждаем, а не роняем генерацию
            if (visionImages.length) {
                toastr.warning(t('Изображение не отправлено модели: главный API это не поддерживает. Выберите профиль подключения.'), 'NOVA');
            }
            const restoreReasoning = applyMainApiReasoning(ctx, reasoningEffort);
            try {
                const result = await generateRaw({
                    prompt: promptText,
                    systemPrompt: '',
                    quietToLoud: false,
                    instructOverride: true,
                    responseLength: maxTokens ?? null,
                    trimNames: false,
                });
                return extractTextFromResponse(result);
            } catch (e) {
                // Тост показывает вызывающий, иначе на каждый сбой всплывало по два уведомления.
                // Текст пробрасываем как есть — контекст (главный API) остаётся в консоли.
                console.error("[NOVA] generateRaw failed (главный API)", e);
                throw new Error(describeApiError(e));
            } finally {
                restoreReasoning();
            }
        }

        const profileName = profile.name || profile.id;
        console.log(`[NOVA] Using Connection Profile: ${profileName}`);

        if (!profile.api) throw new Error(`У профиля '${profileName}' не выбран API.`);

        const profilePrompt = expandMacros(ctx, promptText);

        const apiMap = ctx?.CONNECT_API_MAP?.[profile.api];
        if (!apiMap) throw new Error(`Неизвестный тип API '${profile.api}' в профиле '${profileName}'.`);
        const isChatCompletion = apiMap.selected === 'openai';

        // Не блокируем генерацию — просто предупреждаем о типовых граблях профилей
        if (isChatCompletion) warnIfPresetMismatched(ctx, profile, profileName, apiMap.source);

        // Профиль хранит модель снимком. Если её там нет (профиль сохранён, когда модель не была
        // выбрана, или 'model' в списке исключений), запрос уходит без поля model и провайдер
        // отвечает 422 «model: Field required» — подставляем текущую модель того же источника.
        let model = profile.model || profile['custom-connection']?.settings?.custom_model;
        if (isChatCompletion && !model) {
            model = getSourceModel(ctx, apiMap.source);
            if (!model) {
                throw new Error(`В профиле «${profileName}» не сохранена модель. Откройте Connection Profiles, выберите модель и пересохраните профиль (Update).`);
            }
            console.warn(`[NOVA] В профиле «${profileName}» нет модели — берём текущую модель источника ${apiMap.source}: ${model}`);
        }

        // Настройки рассуждений применимы только к chat completion
        let overridePayload = isChatCompletion
            ? { model, ...buildReasoningPayload(reasoningEffort, apiMap.source, model) }
            : {};

        // Настройки подключения — из живых настроек Таверны, а не из снимка в пресете профиля
        if (isChatCompletion) {
            const secretState = getSecretState();
            const secret = checkProfileSecret(profile, apiMap.source, secretState);
            if (secret === 'missing') {
                throw new Error(`${t('Ключ, сохранённый в профиле, удалён. Выберите ключ и обновите профиль:')} «${profileName}»`);
            }
            if (secret === 'active' && !warnedSecrets.has(profile.id)) {
                warnedSecrets.add(profile.id);
                toastr.warning(`${t('В профиле нет своего ключа — уйдёт активный ключ Таверны:')} «${profileName}»`, 'NOVA');
            }
            Object.assign(overridePayload, buildConnectionOverrides(ctx, profile, apiMap.source, {
                preset: profile.preset ? ctx?.getPresetManager?.('openai')?.getCompletionPresetByName?.(profile.preset) : null,
                proxies: getProxies(),
                secretState,
            }));
        }

        const service = ctx?.ConnectionManagerRequestService;
        if (service && typeof service.sendRequest === 'function' && profile.id) {
            // Единый путь ST: сам разруливает CC/TC, пресет, инструкт-режим, прокси и URL профиля
            let result;
            try {
                result = await service.sendRequest(
                    profile.id,
                    buildMessages(profilePrompt, visionImages),
                    maxTokens,
                    { stream: false, extractData: true, includePreset: true, includeInstruct: true },
                    overridePayload,
                );
            } catch (e) {
                // ST оборачивает ошибку в 'API request failed' — достаём настоящую причину.
                // Тост показывает вызывающий: раньше он всплывал и здесь, и там — по два на сбой.
                // Профиль и модель пишем в консоль, а не в тост: в тосте должен быть только
                // оригинальный текст ошибки от Таверны/провайдера.
                console.error(`[NOVA] Connection profile request failed: профиль «${profileName}» (${apiMap.source || profile.api} / ${model || '—'})`, e);
                throw new Error(describeApiError(e));
            }
            const text = extractTextFromResponse(result);
            if (!text) throw new Error('Модель вернула пустой ответ. Обычно это фильтр провайдера или слишком маленький лимит токенов.');
            return text;
        }

        // Фолбэк для старых версий SillyTavern без ConnectionManagerRequestService
        if (!isChatCompletion) {
            throw new Error(`Профиль '${profileName}' использует Text Completion, но эта версия SillyTavern не поддерживает такой запрос из расширения. Обновите SillyTavern или выберите Chat Completion профиль.`);
        }

        const generate_data = {
            'messages': buildMessages(profilePrompt, visionImages),
            'model': model,
            'temperature': 0.8,
            'stream': false,
            'chat_completion_source': apiMap.source || 'openai',
            // Без id сервер взял бы активный ключ Таверны, а не ключ профиля
            'secret_id': profile['secret-id'],
            ...overridePayload,
        };
        if (maxTokens) generate_data['max_tokens'] = maxTokens;
        // Пресета здесь нет вообще — поля подключения уже пришли из overridePayload

        const headers = (typeof ctx.getRequestHeaders === 'function') ? ctx.getRequestHeaders() : { 'Content-Type': 'application/json' };
        const res = await fetch('/api/backends/chat-completions/generate', {
            method: 'POST',
            headers: headers,
            body: JSON.stringify(generate_data),
        });
        const aiResponse = await res.json().catch(() => null);
        if (!res.ok || aiResponse?.error) {
            // Тост здесь не показываем — его покажет вызывающий, иначе их будет два.
            // Текст берём из тела ответа как есть, статус нужен, когда тела нет вообще.
            const msg = aiResponse?.error?.message || res.statusText || `HTTP ${res.status}`;
            throw new Error(msg);
        }
        const text = extractTextFromResponse(aiResponse);
        if (!text) throw new Error('Модель вернула пустой ответ. Обычно это фильтр провайдера или слишком маленький лимит токенов.');
        return text;
    }
}
