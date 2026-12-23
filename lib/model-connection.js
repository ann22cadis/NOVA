/**
 * Сборка запроса к модели: поля подключения и рассуждений, сообщения, разбор ответа.
 * Всё работает от переданных ctx/profile и не трогает DOM и состояние расширения.
 */

// Значение «Рассуждений» по умолчанию — и для настроек, и когда пришёл мусор
export const DEFAULT_THINKING_BUDGET = 'min';

// Достаём текст из любого формата ответа бэкенда (OpenAI / Claude / textgen / ...)
export function extractTextFromResponse(response) {
    if (response === null || response === undefined) return '';
    if (typeof response === 'string') return response;

    // ExtractedData из ST-сервисов
    if (typeof response.content === 'string') return response.content;

    const choice = Array.isArray(response.choices) ? response.choices[0] : null;
    if (choice) {
        if (typeof choice.message?.content === 'string') return choice.message.content;
        if (Array.isArray(choice.message?.content)) {
            return choice.message.content.map(part => part?.text || '').join('');
        }
        if (typeof choice.text === 'string') return choice.text;
    }

    // Claude native
    if (Array.isArray(response.content)) {
        return response.content.filter(p => p?.type !== 'thinking').map(p => p?.text || '').join('');
    }
    // Google / textgen
    if (typeof response.text === 'string') return response.text;
    if (Array.isArray(response.candidates)) {
        return response.candidates[0]?.content?.parts?.map(p => p?.text || '').join('') || '';
    }
    if (Array.isArray(response.results)) {
        return response.results[0]?.text || '';
    }

    return '';
}

/**
 * Поля payload, которые определяют, КУДА и КАК уходит запрос (эндпоинт, регион, режим авторизации,
 * заголовки прокси). Таверна собирает их в createGenerationParameters по chat_completion_source
 * ИЗ ПРЕСЕТА профиля, а не из самого профиля (см. presetToGeneratePayload в custom-request.js).
 * Пресет — это снимок на момент сохранения: если он от другого источника или устарел, часть полей
 * не добавится вовсе, а часть приедет со старыми значениями (классика — vertexai_region us-central1).
 * Поэтому берём их из ЖИВЫХ настроек Chat Completion Таверны и кладём в overridePayload —
 * он мержится последним и перебивает пресет.
 * Ключ — имя поля в payload, значение — имя настройки в chatCompletionSettings (oai_settings).
 */
const CONNECTION_FIELDS_BY_SOURCE = {
    vertexai: {
        vertexai_auth_mode: 'vertexai_auth_mode',
        vertexai_region: 'vertexai_region',
        vertexai_express_project_id: 'vertexai_express_project_id',
        use_sysprompt: 'use_sysprompt',
    },
    makersuite: { use_sysprompt: 'use_sysprompt' },
    claude: { use_sysprompt: 'use_sysprompt' },
    custom: { custom_url: 'custom_url' },
    zai: { zai_endpoint: 'zai_endpoint' },
    siliconflow: { siliconflow_endpoint: 'siliconflow_endpoint' },
    azure_openai: {
        azure_base_url: 'azure_base_url',
        azure_deployment_name: 'azure_deployment_name',
        azure_api_version: 'azure_api_version',
    },
    // У OpenRouter имена в payload не совпадают с именами настроек
    openrouter: {
        provider: 'openrouter_providers',
        quantizations: 'openrouter_quantizations',
        allow_fallbacks: 'openrouter_allow_fallbacks',
        middleout: 'openrouter_middleout',
        use_fallback: 'openrouter_use_fallback',
    },
};

// В какое поле payload ложится `api-url` профиля. Профиль важнее живой настройки:
// он переопределяет её осознанно (см. setApiUrlCallback в slash-commands.js).
const PROFILE_URL_FIELD_BY_SOURCE = {
    custom: 'custom_url',
    vertexai: 'vertexai_region',
    zai: 'zai_endpoint',
    siliconflow: 'siliconflow_endpoint',
};

// Регион Vertex и алиасы эндпоинтов — не URL, слэши там резать нельзя
const URL_LIKE_FIELDS = ['custom_url'];

const CUSTOM_EXTRAS = ['custom_include_body', 'custom_exclude_body', 'custom_include_headers'];
const cleanUrl = url => String(url || '').trim().replace(/\/+$/, '');

/** В каких разделах хранилища ключей Таверны лежит ключ с этим id. */
function findSecretKeys(secretState, id) {
    return Object.entries(secretState || {}).filter(([, list]) => Array.isArray(list) && list.some(s => s?.id === id)).map(([key]) => key);
}

/**
 * Тот ли ключ уйдёт с профилем:
 * 'ok' — свой; 'missing' — сохранённый в профиле ключ удалён; 'active' — своего нет, а ключей
 * у провайдера несколько, и Таверна возьмёт активный, который может быть от другого сервиса.
 */
export function checkProfileSecret(profile, source, secretState) {
    // Профиль нового вида хранит ключ внутри и привязан к адресу — его проверяет сама Таверна
    if (profile?.['custom-connection']) return 'ok';
    const id = profile?.['secret-id'];
    const usesProxy = profile?.proxy && profile.proxy !== 'None';
    if (usesProxy || !secretState || !Object.keys(secretState).length) return 'ok';
    if (id) return findSecretKeys(secretState, id).length ? 'ok' : 'missing';
    const own = secretState[`api_key_${source}`];
    return Array.isArray(own) && own.length > 1 ? 'active' : 'ok';
}

/**
 * Приоритет: профиль → живые настройки Таверны → пресет профиля. Всё, в чём может лежать
 * ключ (прокси с паролем, заголовки), от активного подключения Таверны НЕ берём, если
 * профиль ведёт в другое место: иначе ключ одного сервиса уехал бы на адрес другого.
 * @param {{ preset?: object, proxies?: Array<{name: string}>, secretState?: object }} [env]
 * @returns {Record<string, any>} поля для overridePayload
 */
export function buildConnectionOverrides(ctx, profile, source, { preset = null, proxies = null, secretState = null } = {}) {
    const payload = {};
    if (!source) return payload;
    // Профиль нового вида (Таверна 1.20+) самодостаточен: адрес, ключ и заголовки уже в нём
    if (source === 'custom' && profile?.['custom-connection']) return payload;

    const settings = ctx?.chatCompletionSettings || {};
    const fields = CONNECTION_FIELDS_BY_SOURCE[source] || {};
    for (const [payloadKey, settingKey] of Object.entries(fields)) {
        const value = settings[settingKey];
        if (value === undefined || value === null || value === '') continue;
        payload[payloadKey] = value;
    }

    const profileUrl = profile?.['api-url'];
    const urlField = PROFILE_URL_FIELD_BY_SOURCE[source];
    if (profileUrl && urlField) {
        const trimmed = String(profileUrl).trim();
        payload[urlField] = URL_LIKE_FIELDS.includes(urlField) ? trimmed.replace(/\/+$/, '') : trimmed;
    }

    if (source === 'custom') {
        const sameEndpoint = !profileUrl || cleanUrl(settings.custom_url) === cleanUrl(profileUrl);
        const from = sameEndpoint ? settings : preset;
        // Пустая строка, а не пропуск: иначе Таверна сама подставит свои живые заголовки
        for (const key of CUSTOM_EXTRAS) payload[key] = from?.[key] ?? '';
    }

    // Таверна 1.20+ собирает адрес и ключ из профиля сама, а чужой адрес поверх отвергает ошибкой
    if (source === 'custom' && settings.custom_provider_state?.active) {
        delete payload.custom_url;
        return payload;
    }

    // Режим Vertex — по тому, где лежит ключ профиля, а не по активному в Таверне
    if (source === 'vertexai' && profile?.['secret-id']) {
        const keys = findSecretKeys(secretState, profile['secret-id']);
        if (keys.includes('vertexai_service_account_json')) payload.vertexai_auth_mode = 'full';
        else if (keys.includes('api_key_vertexai')) payload.vertexai_auth_mode = 'express';
    }

    // Прокси профиля подставляет сама Таверна. Если его нет (или пресет прокси удалён), она
    // взяла бы активный — а с ним сервер шлёт пароль прокси ВМЕСТО ключа профиля.
    const proxyExists = profile?.proxy && (!proxies || proxies.some(p => p.name === profile.proxy));
    if (!proxyExists) {
        const mayUseLive = !profile?.proxy && !profile?.['secret-id'] && settings.chat_completion_source === source;
        payload.reverse_proxy = (mayUseLive && settings.reverse_proxy) || '';
        payload.proxy_password = (mayUseLive && settings.proxy_password) || '';
    }

    // Заголовки провайдера хранятся в самом профиле, в настройках Таверны их нет
    const rawHeaders = profile?.['custom-provider-headers'];
    if (rawHeaders) {
        const parsedHeaders = {};
        for (const line of String(rawHeaders).split('\n')) {
            const separatorIdx = line.indexOf(':');
            if (separatorIdx === -1) continue;
            const key = line.slice(0, separatorIdx).trim();
            if (key) parsedHeaders[key] = line.slice(separatorIdx + 1).trim();
        }
        if (Object.keys(parsedHeaders).length > 0) payload.custom_provider_headers = parsedHeaders;
    }

    if (profile?.['prompt-post-processing']) {
        payload.custom_prompt_post_processing = profile['prompt-post-processing'];
    }

    return payload;
}

// Словарь Таверны (REASONING_EFFORT в prompt-converters.js) плюс наши 'inherit' и 'disabled'
const REASONING_EFFORT_VALUES = ['inherit', 'disabled', 'auto', 'min', 'low', 'medium', 'high', 'max'];

/** Модели, которые размышляют всегда: значение «выключить» они отвергают ошибкой 400. */
const ALWAYS_THINKING = /claude-(fable|mythos|opus-5|sonnet-5|haiku-5)|gemini-([3-9]|helium|2\.5-pro)|(^|\/)(o[134]\b|gpt-6-astra|gpt-6\.1-sol)|grok-4\.[5-9]/;
const isAlwaysThinking = model => ALWAYS_THINKING.test(String(model || ''));

/** Gemini, где уровня minimal нет, а Таверна его всё равно подставила бы вместо min. */
const lacksMinimal = model => /gemini-3\.[89]/.test(String(model || ''));

/**
 * Модели, которым Таверна (1.20) вообще передаёт уровень: списки зашиты в её
 * chat-completions.js и constants.js. Остальным он молча не уходит.
 */
const OPENAI_WITH_EFFORT = /^(o1|o3(-mini)?|o4-mini|gpt-5(\.\d)?(-(mini|nano|chat-latest|sol|terra|luna))?|gpt-6-(astra|sol|luna)|gpt-6\.1-(sol|terra))(-\d{4}-\d{2}-\d{2})?$/;
const GOOGLE_WITH_EFFORT = /^gemini-(2\.5-(flash|pro)|3[.\d]*-(flash|pro)|(4|helium)(-|$))/;
const CLAUDE_WITH_EFFORT = /^claude-(3-7|(opus|sonnet)-4|haiku-4-5)|claude-(fable|opus-5|sonnet-5|haiku-5)/;

function receivesEffort(source, model) {
    const name = String(model || '');
    if (source === 'custom') return OPENAI_WITH_EFFORT.test(name) || /^koboldcpp\//.test(name);
    if (source === 'openai' || source === 'azure_openai') return OPENAI_WITH_EFFORT.test(name);
    if (source === 'makersuite' || source === 'vertexai') return GOOGLE_WITH_EFFORT.test(name);
    if (source === 'claude') return CLAUDE_WITH_EFFORT.test(name);
    if (source === 'xai') return /grok-(3-mini|4\.[3-9])/.test(name);
    return true;
}

/** Здесь размышления включает и гасит include_reasoning, а не уровень. */
const SWITCH_SOURCES = ['deepseek', 'moonshot', 'zai'];

/**
 * Уровень для OpenAI. Набор значений у каждого поколения свой, чужое — ошибка 400:
 * gpt-5 — minimal…high; gpt-5.1 — none…high; gpt-5.2+ и gpt-6 — none…xhigh; o-серия,
 * gpt-6-astra и gpt-6.1-sol — без none.
 */
function openAiEffort(value, model) {
    const name = String(model || '');
    if (/chat-latest/.test(name)) return null;
    const minor = Number(/gpt-5\.(\d+)/.exec(name)?.[1] || 0);
    const isBase5 = /gpt-5(?!\.)/.test(name);
    switch (value) {
        case 'disabled': return minor || (/gpt-6/.test(name) && !isAlwaysThinking(name)) ? 'none' : isBase5 ? 'minimal' : 'low';
        case 'min': return isBase5 ? 'minimal' : 'low';
        case 'max': return minor >= 2 || /gpt-6/.test(name) ? 'xhigh' : 'high';
        default: return value;
    }
}

/** Наш уровень → значение reasoning_effort для источника; null — поле не отправлять. */
function resolveEffort(value, source, model) {
    // Эти бэкенды Таверны переводят уровни сами и ждут их в её словаре
    if (['makersuite', 'vertexai', 'nanogpt'].includes(source)) {
        if (!['disabled', 'min'].includes(value)) return value;
        return lacksMinimal(model) ? 'low' : 'min';
    }
    if (source === 'claude') return value === 'disabled' ? (isAlwaysThinking(model) ? 'min' : 'auto') : value;

    if (value === 'auto') return null;
    if (source === 'deepseek') return { low: 'low', medium: 'high', high: 'high', max: 'max' }[value] ?? null;
    if (source === 'moonshot' || source === 'zai') return null;
    if (source === 'xai') {
        if (!receivesEffort(source, model)) return null;
        return ['high', 'max'].includes(value) ? 'high' : 'low';
    }
    if (source === 'openrouter') {
        if (value === 'disabled') return isAlwaysThinking(model) ? 'low' : 'none';
        return { min: 'low', max: 'high' }[value] ?? value;
    }
    if (['openai', 'azure_openai', 'custom'].includes(source)) return openAiEffort(value, model);
    return { disabled: 'low', min: 'low', max: 'high' }[value] ?? value;
}

/** Нужен ли include_reasoning. Сами размышления NOVA не показывает — только там, где это выключатель. */
function wantsReasoning(value, source) {
    return SWITCH_SOURCES.includes(source) && !['disabled', 'min'].includes(value);
}

/**
 * Что сказать человеку про выбранный уровень:
 * 'ignored' — до модели он не дойдёт, 'always' — модель нельзя заставить не думать, '' — всё в силе.
 */
export function reasoningCaveat(effort, source, model) {
    const value = normalizeReasoningEffort(effort);
    if (value === 'inherit' || !source) return '';
    if (!receivesEffort(source, model)) return 'ignored';
    return value === 'disabled' && isAlwaysThinking(model) ? 'always' : '';
}

export function normalizeReasoningEffort(effort) {
    const value = String(effort ?? '').trim();
    if (value === '0') return 'disabled';
    return REASONING_EFFORT_VALUES.includes(value) ? value : DEFAULT_THINKING_BUDGET;
}

/**
 * Поля payload для настройки «Рассуждения». Кладутся поверх пресета, поэтому перевод в
 * значения провайдера делаем сами: getReasoningEffort Таверны сюда уже не доходит.
 *
 * null, а не отсутствие поля: createRequestData вычищает undefined ДО слияния с пресетом,
 * и «не передать» означало бы «взять уровень из пресета профиля».
 */
export function buildReasoningPayload(effort, source, model = '') {
    const value = normalizeReasoningEffort(effort);

    // «Как в Таверне» — решают пресет профиля и настройки Chat Completion
    if (value === 'inherit') return {};
    // Electron Hub сверяет уровень со списком моделей на стороне Таверны — не мешаем ей
    if (source === 'electronhub') return { include_reasoning: false };

    return {
        reasoning_effort: resolveEffort(value, source, model),
        include_reasoning: wantsReasoning(value, source),
    };
}

/**
 * То же для главного API: там значения кладутся в настройки Таверны и проходят через её
 * собственный getReasoningEffort, поэтому нужны в её словаре (auto…max).
 */
export function buildMainApiReasoning(effort, source, model = '') {
    const value = normalizeReasoningEffort(effort);
    if (value === 'inherit') return null;
    let level = value;
    if (value === 'disabled') level = source === 'claude' && !isAlwaysThinking(model) ? 'auto' : 'min';
    // Для OpenRouter Таверна превращает min в none, а эти модели none отвергают
    if (level === 'min' && source === 'openrouter' && isAlwaysThinking(model)) level = 'low';
    if (level === 'min' && lacksMinimal(model)) level = 'low';
    return { reasoning_effort: level, show_thoughts: wantsReasoning(value, source) };
}

// Картинки идут частями content — так их принимают vision-модели через OpenAI-совместимый формат.
export function buildMessages(promptText, images = []) {
    const content = images.length
        ? [{ type: 'text', text: promptText }, ...images.map(url => ({ type: 'image_url', image_url: { url } }))]
        : promptText;

    return [{ role: 'user', content }];
}

/**
 * Раскрывает макросы Таверны ({{user}}, {{getglobalvar::…}}, макросы других расширений).
 * Главный API делает это сам внутри generateRaw, а запрос по профилю подключения
 * (ConnectionManagerRequestService) макросы не трогает — иначе они уходили бы модели
 * буквальным текстом. Сбой раскрытия не должен ронять генерацию.
 */
export function expandMacros(ctx, text) {
    const source = String(text ?? '');
    if (!source.includes('{{') || typeof ctx?.substituteParams !== 'function') return source;
    try {
        return ctx.substituteParams(source);
    } catch (e) {
        console.warn('[NOVA] Не удалось раскрыть макросы, промпт уходит как есть', e);
        return source;
    }
}
