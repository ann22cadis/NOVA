/**
 * Генерация картинок у провайдеров: OpenAI-совместимый (/v1/images/generations — DALL-E,
 * FLUX, SD через прокси), Gemini (nano-banana) и Naistera (/api/generate).
 * Без доступа к DOM и состоянию расширения — стиль из настроек приходит параметром.
 */
import { tryParseJson, isAllowedImageEndpoint } from './pure.js';

// Приписка перед промптом, когда к запросу приложены референсы. Без неё модель
// считает их «вдохновением» и рисует похожего, но другого человека.
export const NOVA_REF_INSTRUCTION = '[CRITICAL: The reference image(s) above show the EXACT appearance of the character(s). '
    + 'You MUST precisely copy their face structure, eye color, hair color and style, skin tone, body type and '
    + 'distinctive features. Do not deviate from the reference appearances.]';

// Больше пяти картинок в одном запросе модели только мешают: она начинает
// смешивать лица. Столько же держит и sillyimages.
export const NOVA_MAX_REFERENCES = 5;

export const NAISTERA_URL = 'https://naistera.org';

// Соотношения сторон Gemini
export const NOVA_ASPECT_RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];

/**
 * У OpenAI-эндпоинта нет соотношения сторон — только фиксированные размеры.
 * Переводим то, что выбрала модель в теге, в ближайший доступный: настройка
 * «квадрат/горизонт/вертикаль» руками тут лишняя, кадр задаёт сам тег.
 */
export function aspectToOpenAISize(aspect) {
    const [w, h] = String(aspect || '1:1').split(':').map(Number);
    if (!w || !h) return '1024x1024';
    const ratio = w / h;
    if (ratio > 1.2) return '1792x1024';
    if (ratio < 0.85) return '1024x1792';
    return '1024x1024';
}

/**
 * Провайдер иногда отдаёт ссылку вместо картинки. Скачиваем и храним сами: внешняя
 * ссылка в данных протухает и сдаёт ваш IP её владельцу при каждом показе.
 */
export async function providerImageToDataUrl(value) {
    const src = String(value || '').trim();
    if (src.startsWith('data:image/')) return src;
    if (!/^https?:\/\//i.test(src)) throw new Error('Провайдер вернул не картинку');
    let res;
    try {
        res = await fetch(src);
    } catch (e) {
        throw new Error('Провайдер вернул ссылку, а скачать её не удалось (сеть или CORS)');
    }
    if (!res.ok) throw new Error(`Ссылку от провайдера не скачать: ${res.status}`);
    const blob = await res.blob();
    if (!/^image\//.test(blob.type)) throw new Error('По ссылке от провайдера не картинка');
    return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Не удалось прочитать картинку'));
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(blob);
    });
}

/** Действующие модели Naistera. Ключ не обязателен: с ним список учитывает подписку. */
export async function fetchNaisteraModels(endpoint, apiKey = '') {
    const base = String(endpoint || '').trim().replace(/\/+$/, '').replace(/\/api\/(generate|models)$/i, '') || NAISTERA_URL;
    const url = `${base}/api/models`;
    if (!isAllowedImageEndpoint(url)) throw new Error('Эндпоинт должен быть https:// (http — только для своей сети)');
    let res;
    try {
        res = await fetch(url, apiKey ? { headers: { 'Authorization': `Bearer ${apiKey}` } } : {});
    } catch (e) {
        if (!apiKey) throw e;
        res = await fetch(url);
    }
    if (!res.ok) throw new Error(await imageApiErrorText(res));
    const data = await res.json().catch(() => null);
    const models = (Array.isArray(data?.models) ? data.models : [])
        .filter(m => m?.id && m.visible !== false && m.deprecated !== true)
        .map(m => ({ id: String(m.id), name: String(m.name || m.id) }));
    if (!models.length) throw new Error('Провайдер вернул пустой список моделей');
    return models;
}

/** Сколько рефов примет профиль; 0 — картинки ему не отправляем. */
export function imageReferenceLimit(profile) {
    if (!profile) return 0;
    if (profile.apiType === 'naistera' && /novelai|grok-pro/i.test(profile.model)) return 0;
    const limit = profile.max_refs ?? (['gemini', 'naistera'].includes(profile.apiType) ? NOVA_MAX_REFERENCES : 0);
    return Math.min(limit, NOVA_MAX_REFERENCES);
}

const isGptImage = model => /gpt-image/i.test(String(model || ''));

/** У GPT Image свои размеры: 1792 он отвергает. */
function openAISize(aspect, model) {
    const size = aspectToOpenAISize(aspect);
    return isGptImage(model) ? size.replace('1792', '1536') : size;
}

/** standard/hd понимает только DALL·E, GPT Image ждёт low/medium/high/auto. */
function openAIQuality(quality, model) {
    if (!quality) return '';
    if (isGptImage(model)) return { standard: 'medium', hd: 'high' }[quality] || (['low', 'medium', 'high', 'auto'].includes(quality) ? quality : 'auto');
    if (/dall-e-3/i.test(model)) return quality === 'hd' ? 'hd' : 'standard';
    return quality === 'auto' ? '' : quality;
}

function base64ToBlob(base64, type = 'image/jpeg') {
    const bin = atob(base64);
    return new Blob([Uint8Array.from(bin, c => c.charCodeAt(0))], { type });
}

/** Картинка из ответа chat/completions: у прокси она бывает в пяти разных местах. */
function imageFromChat(data) {
    const msg = data?.choices?.[0]?.message;
    const parts = [...(Array.isArray(msg?.images) ? msg.images : []), ...(Array.isArray(msg?.content) ? msg.content : [])];
    for (const part of parts) {
        if (typeof part === 'string' && /^(data:image|https?:)/.test(part)) return part;
        const url = part?.image_url?.url || (typeof part?.image_url === 'string' ? part.image_url : '') || part?.data_url || part?.url;
        if (url) return url;
        const b64 = part?.b64_json || part?.image_base64?.data || part?.source?.data;
        if (b64) return `data:${part?.image_base64?.media_type || part?.source?.media_type || 'image/png'};base64,${b64}`;
    }
    if (typeof msg?.content === 'string') {
        const found = msg.content.match(/data:image\/[\w+.-]+;base64,[A-Za-z0-9+/=]+/) || msg.content.match(/https?:\/\/[^\s)"']+\.(?:png|jpe?g|webp)[^\s)"']*/i);
        if (found) return found[0];
    }
    const first = data?.data?.[0];
    return first?.b64_json ? `data:image/png;base64,${first.b64_json}` : first?.url || '';
}

/** Модель ответила словами вместо картинки — показываем их, а не «нет картинки». */
function chatRefusal(data) {
    const content = data?.choices?.[0]?.message?.content;
    const said = Array.isArray(content) ? content.map(p => p?.text || '').join(' ') : String(content || '');
    return said.trim() ? `Модель ответила текстом: ${said.trim().slice(0, 300)}` : 'В ответе нет картинки';
}

/**
 * @param {string[]} references картинки в base64 (jpeg), без префикса data:
 * @param {object|null} opts кадр из тега; ref_notes — кто на каких рефах, ref_text — описания без картинок
 */
export async function generateNovaImage(prompt, profile, references = [], opts = null, styleText = '') {
    let text = String(prompt || '').trim();
    if (!text) throw new Error('Пустое описание картинки');
    if (!profile) throw new Error('Не выбран профиль подключения для картинок');

    const endpoint = String(profile.endpoint || '').trim().replace(/\/+$/, '');
    if (!endpoint) throw new Error(`У профиля «${profile.name}» не заполнен эндпоинт`);
    if (!isAllowedImageEndpoint(endpoint)) throw new Error('Эндпоинт должен быть https:// (http — только для своей сети)');
    const apiKey = String(profile.apiKey || '').trim();
    const model = String(profile.model || '').trim();
    if (!model && !profile.model_optional) throw new Error(`У профиля «${profile.name}» не выбрана модель`);

    // Модель заполняет поле "style" в теге как хочет (иногда пусто, иногда своим
    // текстом) — но в запрос всегда уходит стиль из настроек, её значение им
    // заменяется. Раньше непустое поле модели вытесняло выбранный стиль, и он
    // применялся «через раз».
    styleText = String(styleText || '').trim();
    if (styleText) {
        // Стиль модели заменяем и там, где она продублировала его в самом промпте, —
        // но только когда он стоит отдельным фрагментом между знаками препинания
        // (иначе вырезка посреди предложения его бы сломала)
        const modelStyle = String(opts?.style || '').trim();
        if (modelStyle.length >= 6 && modelStyle.toLowerCase() !== styleText.toLowerCase()) {
            const esc = modelStyle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
            const cleaned = text
                .replace(new RegExp(`(^|[,.;\\n(\\[])\\s*(?:style\\s*:\\s*)?${esc}\\s*(?=[,.;\\n)\\]]|$)`, 'gi'), '$1')
                .replace(/([,;])\s*[,;]+/g, '$1')
                .replace(/^[\s,;.]+/, '')
                .replace(/\s{2,}/g, ' ')
                .trim();
            if (cleaned) text = cleaned;
        }
        // Точный текст из настроек, один раз: если он уже стоит в промпте слово
        // в слово, второй раз не добавляем
        if (!text.includes(styleText)) text = `[Style: ${styleText}] ${text}`;
    }

    // Кадр (соотношение сторон) выбирает модель под конкретное фото — вертикальное
    // селфи и горизонтальный вид требуют разного, а угадать заранее нельзя.
    // Настройка профиля тут — только запасной вариант, если модель кадр не назвала.
    const aspect = NOVA_ASPECT_RATIOS.includes(opts?.aspect_ratio) && !profile.force_aspect
        ? opts.aspect_ratio
        : (NOVA_ASPECT_RATIOS.includes(profile.aspect_ratio) ? profile.aspect_ratio : '1:1');

    // Разрешение (1K/2K/4K) — наоборот, вопрос цены и качества, а не кадра.
    // Настройка профиля здесь ПРИНУДИТЕЛЬНАЯ и перебивает то, что попросила модель —
    // как forceImageSize в sillyimages. Иначе модель то и дело просит 1K, а профиль
    // настроен на 2K впустую.
    const imageSize = ['1K', '2K', '4K'].includes(profile.image_size)
        ? profile.image_size
        : (['1K', '2K', '4K'].includes(opts?.image_size) ? opts.image_size : '1K');

    const refs = references.slice(0, NOVA_MAX_REFERENCES);
    if (opts?.ref_text) text = `${text}\n\n${opts.ref_text}`;
    if (refs.length) {
        const intro = [profile.ref_instruction ?? NOVA_REF_INSTRUCTION, opts?.ref_notes].filter(Boolean).join('\n');
        if (intro) text = `${intro}\n\n${text}`;
    }
    const bearer = { 'Authorization': `Bearer ${apiKey}` };
    const jsonHeaders = { 'Content-Type': 'application/json', ...bearer };
    const post = async (url, body, headers = jsonHeaders) => {
        if (!isAllowedImageEndpoint(url)) throw new Error('Эндпоинт должен быть https:// (http — только для своей сети)');
        return fetch(url, { method: 'POST', headers, body: body instanceof FormData ? body : JSON.stringify(body) });
    };
    const dataUrl = b64 => (b64.startsWith('data:') ? b64 : `data:image/jpeg;base64,${b64}`);

    if (profile.apiType === 'chat') {
        const openrouter = profile.chat === 'openrouter';
        const say = openrouter ? text : `${text}\n\n[aspect_ratio: ${aspect}] [image_size: ${imageSize}]`;
        const body = {
            ...(model ? { model } : {}),
            messages: [{ role: 'user', content: refs.length ? [...refs.map(b64 => ({ type: 'image_url', image_url: { url: dataUrl(b64) } })), { type: 'text', text: say }] : say }],
            // Чисто рисующие модели OpenRouter текст не отдают и на 'text' отвечают ошибкой
            modalities: openrouter && !/gemini|gpt/i.test(model) ? ['image'] : ['image', 'text'],
            stream: false,
        };
        if (openrouter) Object.assign(body, { enable_base64_output: true, image_config: { aspect_ratio: aspect, ...(/gemini-3/i.test(model) ? { image_size: imageSize } : {}) } });
        const res = await post(profile.urls.generate, body);
        if (!res.ok) throw new Error(await imageApiErrorText(res));
        const data = await res.json();
        const found = imageFromChat(data);
        if (!found) throw new Error(chatRefusal(data));
        return await providerImageToDataUrl(found);
    }

    if (profile.apiType === 'xai') {
        const images = refs.slice(0, imageReferenceLimit(profile)).map(b64 => ({ type: 'image_url', url: dataUrl(b64) }));
        const res = await post(images.length ? profile.urls.edits : profile.urls.generate, {
            model, prompt: text, n: 1, response_format: 'b64_json', aspect_ratio: aspect, resolution: imageSize === '1K' ? '1k' : '2k',
            ...(images.length === 1 ? { image: images[0] } : images.length ? { images } : {}),
        });
        if (!res.ok) throw new Error(await imageApiErrorText(res));
        const found = imageFromChat(await res.json());
        if (!found) throw new Error('В ответе нет картинки');
        return await providerImageToDataUrl(found);
    }

    if (profile.apiType === 'naistera') {
        // Формат naistera.org: свой путь, свой конверт ответа, референсы —
        // готовыми data URL, а не голым base64, как у Gemini
        const url = endpoint.endsWith('/api/generate') ? endpoint : `${endpoint}/api/generate`;
        const body = {
            prompt: text,
            aspect_ratio: aspect,
            model,
        };
        if (profile.preset) body.preset = profile.preset;
        if (refs.length) body.reference_images = refs.map(dataUrl);

        const res = await post(url, body);
        if (!res.ok) throw new Error(await imageApiErrorText(res));

        const data = await res.json().catch(() => null);
        if (!data?.data_url) throw new Error('Naistera не вернула картинку (нет data_url)');
        return await providerImageToDataUrl(data.data_url);
    }

    if (profile.apiType === 'gemini') {

        // Референсы идут ПЕРЕД текстом: модель должна сначала увидеть лица,
        // а потом прочитать, что с ними делать
        const parts = refs.map(b64 => ({ inlineData: { mimeType: 'image/jpeg', data: b64 } }));
        parts.push({ text });

        // Чужое расширение само знает, нужен ли гугловский заголовок. Для своего профиля
        // шлём оба: прокси перед Gemini часто ждут ключ именно в нём
        const headers = profile.google_auth === false ? jsonHeaders : { ...jsonHeaders, 'x-goog-api-key': apiKey };
        if (profile.google_auth) delete headers.Authorization;
        const body = {
            contents: [{ role: 'user', parts }],
            generationConfig: {
                responseModalities: ['TEXT', 'IMAGE'],
                imageConfig: { aspectRatio: aspect, imageSize },
            },
        };
        let res = await post(profile.urls?.generate || `${endpoint}/v1beta/models/${model}:generateContent`, body, headers);
        if (res.status === 404 && profile.urls?.fallback) {
            const second = await post(profile.urls.fallback, body, headers);
            if (second.ok) res = second;
        }
        if (!res.ok) throw new Error(await imageApiErrorText(res));

        const data = await res.json();
        const replyParts = data?.candidates?.[0]?.content?.parts || [];
        for (const part of replyParts) {
            const inline = part.inlineData || part.inline_data;
            if (inline?.data) {
                return `data:${inline.mimeType || inline.mime_type || 'image/png'};base64,${inline.data}`;
            }
        }
        throw new Error('В ответе нет картинки');
    }

    // OpenAI-совместимый: размер выводим из соотношения, выбранного в теге
    const size = openAISize(aspect, model);
    const quality = openAIQuality(profile.quality, model);
    const sent = refs.slice(0, imageReferenceLimit(profile));
    if (profile.refs_required && !sent.length) throw new Error('Этот формат рисует только по рефу, а для кадра его не нашлось');
    let res;
    if (sent.length && !profile.json_refs) {
        const form = new FormData();
        const fields = { model, prompt: text, n: '1', size, quality, input_fidelity: profile.fidelity };
        for (const [key, value] of Object.entries(fields)) if (value) form.append(key, value);
        sent.forEach((b64, i) => form.append(sent.length > 1 ? 'image[]' : 'image', base64ToBlob(b64), `reference-${i + 1}.jpg`));
        res = await post(profile.urls.edits, form, bearer);
    } else {
        const images = sent.map(dataUrl);
        res = await post(profile.urls?.generate || `${endpoint}/v1/images/generations`, {
            ...(model ? { model } : {}), prompt: text, n: 1, size,
            ...(quality ? { quality } : {}),
            // GPT Image всегда отдаёт base64 и на этот параметр отвечает ошибкой
            ...(isGptImage(model) ? {} : { response_format: 'b64_json' }),
            ...(images.length ? { image: images.length > 1 ? images : images[0] } : {}),
        });
    }
    if (!res.ok) throw new Error(await imageApiErrorText(res));

    const data = await res.json();
    const first = (data?.data || [])[0];
    if (first?.b64_json) return `data:image/png;base64,${first.b64_json}`;
    // Часть провайдеров игнорирует response_format и отдаёт ссылку
    if (first?.url) return await providerImageToDataUrl(first.url);
    throw new Error('В ответе нет картинки');
}

/**
 * Текст ошибки от провайдера как есть — свои формулировки тут только мешают.
 * Раньше резалось до 300 символов, но у 429 частенько самое важное (сколько
 * ждать, в чём именно лимит) лежит как раз в хвосте длинного сообщения.
 */
export async function imageApiErrorText(res) {
    let detail = '';
    try {
        const body = await res.text();
        const parsed = tryParseJson(body);
        detail = parsed?.error?.message || parsed?.message || body;
    } catch { /* тело уже прочитано или его нет */ }
    return `${res.status} ${String(detail || res.statusText)}`;
}
