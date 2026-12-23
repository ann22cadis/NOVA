/**
 * Текстовые и числовые помощники: сопоставление референсов по словам, относительное время,
 * склонение, деньги, разбор реплик нескольких говорящих. Без DOM и состояния расширения.
 */
import { normHandle } from './sanitize.js';
import { escapeRegex } from './model-json.js';

/** Приводит слот референса к полному виду: старые записи могли не иметь части полей. */
export function normalizeReference(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    return {
        id: src.id || `ref_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: String(src.name || '').trim(),
        image: String(src.image || ''),
        // К каким авторам привязан — тогда референс уходит автоматически,
        // когда фото публикует именно этот персонаж
        handles: Array.isArray(src.handles) ? src.handles.map(normHandle).filter(Boolean) : [],
        keywords: Array.isArray(src.keywords)
            ? src.keywords.map(k => String(k).trim()).filter(Boolean)
            : String(src.keywords || '').split(',').map(k => k.trim()).filter(Boolean),
        mode: src.mode === 'always' ? 'always' : 'auto',
        label: src.label === true,
        // В архиве референс полностью сохранён, но в генерацию не уходит —
        // мягкая альтернатива удалению для тех, кто нужен не в каждом чате
        archived: src.archived === true,
    };
}

/**
 * Режет текст на слова. \p{L} вместо \w — иначе кириллица распадается на куски,
 * а вся затея с русскими именами в ключевых словах разваливается.
 */
export function tokenizeForMatch(text) {
    return String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * Ключевое слово встречается в тексте ЦЕЛЫМ словом.
 *
 * Наивная проверка через includes() ловит корни внутри чужих слов: «ann» триггерится
 * на «banner» и «announcement», «кот» — на «который». Поэтому сравниваем
 * последовательности слов, а не подстроки. Ключ из нескольких слов должен идти
 * подряд: «нанами кенто» не сработает на «нанами сказал кенто».
 */
export function keywordMatches(keyword, promptTokens) {
    const needle = tokenizeForMatch(keyword);
    if (!needle.length) return false;
    for (let i = 0; i + needle.length <= promptTokens.length; i++) {
        if (needle.every((word, j) => promptTokens[i + j] === word)) return true;
    }
    return false;
}

// «15м», «2ч», «3д» → минуты. Модель пишет их по-разному, поэтому берём и латиницу.
export function parseRelativeTime(value) {
    const str = String(value || '').trim().toLowerCase();
    const match = str.match(/(\d+)\s*([мmчhдd])/);
    if (!match) return 0;
    const amount = parseInt(match[1], 10) || 0;
    const unit = match[2];
    if (unit === 'ч' || unit === 'h') return amount * 60;
    if (unit === 'д' || unit === 'd') return amount * 60 * 24;
    return amount;
}

// Единицы по умолчанию — для интерфейса. В чат ролевой уходят единицы её языка
// (NovaPrompts.rp().chat.units), иначе в английской ролевой было бы «15м назад».
export const RELATIVE_TIME_UNITS_RU = { justNow: 'только что', minute: 'м', hour: 'ч', day: 'д', week: 'нед' };
export const RELATIVE_TIME_UNITS_EN = { justNow: 'just now', minute: 'm', hour: 'h', day: 'd', week: 'w' };

export function formatRelativeTime(minutes, units) {
    const m = Math.max(0, Math.round(minutes));
    if (m < 1) return units.justNow;
    if (m < 60) return `${m}${units.minute}`;
    if (m < 60 * 24) return `${Math.floor(m / 60)}${units.hour}`;
    const days = Math.floor(m / (60 * 24));
    return days < 7 ? `${days}${units.day}` : `${Math.floor(days / 7)}${units.week}`;
}

/**
 * Число + слово в верном числе — для интерфейса, не для языка ролевой (там
 * пишет модель, ей это не нужно). Русский склоняется в три формы (1/2-4/5+),
 * английский — только singular/plural, поэтому формы разные, а не перевод одной.
 * @param {{ru: [string,string,string], en: [string,string]}} forms
 */
export function pluralForms(count, forms, lang) {
    if (lang === 'en') {
        const [singular, plural] = forms.en;
        return `${count} ${count === 1 ? singular : plural}`;
    }
    const [one, few, many] = forms.ru;
    const n = Math.abs(count) % 100;
    const n1 = n % 10;
    let word = many;
    if (n > 10 && n < 20) word = many;
    else if (n1 > 1 && n1 < 5) word = few;
    else if (n1 === 1) word = one;
    return `${count} ${word}`;
}

/**
 * Модель нередко впихивает в одно поле text целую перепалку:
 * «реплика. [@kid]: ответ. [@fogel]: ещё ответ». Режем это на отдельные сообщения,
 * иначе весь диалог показывается одним пузырём от одного отправителя.
 * @returns {{handle: string|null, text: string}[]}
 */
export function splitMultiSpeakerText(text) {
    const raw = String(text || '').trim();
    if (!raw) return [];

    const marker = /\[\s*@([\w.]+)\s*\]\s*:\s*/g;
    const parts = [];
    let lastIndex = 0;
    let pendingHandle = null;
    let match;

    while ((match = marker.exec(raw)) !== null) {
        const chunk = raw.slice(lastIndex, match.index).trim();
        if (chunk) parts.push({ handle: pendingHandle, text: chunk });
        pendingHandle = `@${match[1]}`;
        lastIndex = marker.lastIndex;
    }

    const tail = raw.slice(lastIndex).trim();
    if (tail) parts.push({ handle: pendingHandle, text: tail });

    return parts.length ? parts : [{ handle: null, text: raw }];
}

export function stripInlineSenderPrefix(text, handle = '') {
    let result = String(text || '').trim();
    result = result.replace(/^\[\s*@?[\w.]+\s*\]\s*:\s*/i, '');
    if (handle) {
        const bare = String(handle).replace(/^@/, '');
        result = result.replace(new RegExp(`^@?${escapeRegex(bare)}\\s*:\\s*`, 'i'), '');
    }
    return result.trim();
}

/**
 * Валюта перевода от персонажа. Модель иногда забывает поле — тогда берём ту,
 * что уже использовалась в этой переписке, и только в последнюю очередь дефолт интерфейса.
 */
export function resolveTransferCurrency(raw, thread, currencies, fallback) {
    const code = String(raw || '').trim().toUpperCase();
    if (currencies.some(c => c.code === code)) return code;

    for (let i = (thread?.messages?.length || 0) - 1; i >= 0; i--) {
        const previous = thread.messages[i]?.transfer?.currency;
        if (previous && currencies.some(c => c.code === previous)) return previous;
    }
    return fallback;
}

export function formatMoney(amount, currency, locale, currencies) {
    const value = Math.max(0, Math.round(Number(amount) || 0));
    const symbol = currencies.find(c => c.code === currency)?.symbol || currency;
    return `${value.toLocaleString(locale)} ${symbol}`;
}

/**
 * Какие референсы подставить в фото: сначала «всегда», затем названные в описании
 * кадра по ключевым словам (подставляется тот, кто назван на фото, а не тот, кто его
 * выложил). Порядок важен: при упоре в лимит обрезается хвост, а не главное лицо.
 * @param {Array} refs активные референсы с картинкой
 * @param {string} imagePrompt описание кадра
 * @param {number} max лимит
 */
export function pickReferences(refs, imagePrompt, max) {
    const promptTokens = tokenizeForMatch(imagePrompt);
    const picked = [];
    const seen = new Set();
    const take = ref => {
        if (seen.has(ref.id)) return;
        seen.add(ref.id);
        picked.push(ref);
    };
    refs.filter(r => r.mode === 'always').forEach(take);
    refs.filter(r => r.keywords.some(k => k.length >= 2 && keywordMatches(k, promptTokens))).forEach(take);
    return picked.slice(0, max);
}
