/**
 * Реакции на сообщения и голосовые: чистая логика и разметка, без состояния.
 *
 * Реакции лежат в самом сообщении: reactions: [{ by: 'user' | '@handle', name?, e: '❤️' }], от каждого — одна.
 * Голосовое — обычное сообщение с voice: true, его text и есть «расшифровка».
 */
import { escapeHtml, normHandle } from './sanitize.js';

const FILES = { '❤️': 'heart', '👍': 'like', '😂': 'laugh', '😮': 'wow', '😢': 'sad', '😠': 'angry', '🔥': 'fire' };
export const REACTIONS = Object.keys(FILES);

/** Модель и старые записи присылают похожие смайлики — приводим к своим. */
const SIMILAR = {
    '❤️': '❤♥💕💖💗💓💞💘💙💚💛🧡💜🖤🤍🤎🩷🥰😍😘', '👍': '👌👏🙌🤝💪', '😂': '🤣😆😹😁😄😅', '😮': '😯😲😱🤯😳👀',
    '😢': '😭🥺😥😿💔', '😠': '😡🤬👿😤🙄👎', '🔥': '💥⚡💯🎉',
};
const BASE = Object.fromEntries(REACTIONS.flatMap(e => [...SIMILAR[e], [...e][0]].map(s => [s, e])));

/** Одна из наших реакций или null. */
export function toReaction(raw) {
    const chars = [...String(raw ?? '').trim()].filter(c => !/[\uFE0F\u200D]|\p{Emoji_Modifier}/u.test(c));
    return chars.length === 1 ? BASE[chars[0]] || null : null;
}

// ─── Внешний вид смайликов ───────────────────────────────────────────────────

/** Порядок — как в настройках; native рисует само устройство. */
export const EMOJI_STYLES = {
    google: 'Google', twitter: 'Twitter', volume: 'Microsoft, объёмные', flat: 'Microsoft, плоские',
    android: 'Старый Android', outline: 'С обводкой', native: 'Как на устройстве',
};
export const DEFAULT_EMOJI_STYLE = 'google';
export const emojiStyle = value => (Object.hasOwn(EMOJI_STYLES, value ?? '') ? value : DEFAULT_EMOJI_STYLE);

/** Быстрая реакция двойным тапом: не настраивали — сердце, '' — выключена. */
export const quickReaction = value => (value === '' ? '' : toReaction(value) || REACTIONS[0]);

/** @param {string} base адрес папки assets/emoji */
export function renderEmoji(e, style, base) {
    if (!FILES[e] || style === 'native') return `<span class="nova-emoji">${escapeHtml(e)}</span>`;
    return `<img class="nova-emoji" src="${escapeHtml(`${base}/${style}/${FILES[e]}.${style === 'volume' ? 'webp' : 'svg'}`)}" alt="${e}" draggable="false">`;
}

// ─── Повторная отправка ──────────────────────────────────────────────────────

const OWN_FIELDS = new Set([
    'sender', 'text', 'time', 'image', 'thumbnail', 'userPhoto', 'imagePrompt', 'imageVersions', 'imageVersionIndex', 'image_opts',
    'image_prompt', 'imagePending', 'imageFailed', 'imageRegenerating', 'imageQueuePos', 'imageQueueTotal', 'imageQueueActive',
    'transfer', 'sticker', 'musicShare', 'storyReply', 'voice', 'heard', 'avatarSuggestion', 'wallpaperChange', 'themeChange',
]);

/** Своё сообщение как только что написанное: без реакций и отметок. Объект тот же — в него могут дорисовывать картинку. */
export function resetOwnMessage(message) {
    Object.keys(message).filter(key => !OWN_FIELDS.has(key)).forEach(key => delete message[key]);
    return message;
}

/** Сколько своих сообщений в конце переписки осталось без ответа. */
export function countUnanswered(messages) {
    let n = 0;
    while (n < messages.length) {
        const m = messages[messages.length - 1 - n];
        if (m.sender !== 'user' || m.reactions?.some(r => r.by !== 'user')) break;
        n++;
    }
    return n;
}

const ATTACHMENTS = ['image', 'imagePending', 'imageFailed', 'transfer', 'sticker', 'musicShare', 'storyReply', 'avatarSuggestion', 'wallpaperChange', 'themeChange'];

/**
 * Неотправленное → текст для поля ввода. null — есть вложения, в поле они бы потерялись.
 * @param {string} commandRaw строка команды, если сообщение собрано по ней
 */
export function textToRestore(messages, commandRaw = '') {
    const fromCommand = m => !!commandRaw && !!(m.awaitingCommandPhoto || m.awaitingTrackCorrection);
    if (!messages.length || messages.some(m => !fromCommand(m) && ATTACHMENTS.some(key => m[key]))) return null;
    return messages.map(m => (fromCommand(m) ? commandRaw : String(m.text || ''))).join('\n');
}

// ─── Реакции ─────────────────────────────────────────────────────────────────

const sameAuthor = (a, b) => (a === 'user' || b === 'user' ? a === b : normHandle(a) === normHandle(b));

/** Ставит реакцию автора, заменяя прежнюю; пустая или та же с toggle — снимает. */
export function setReaction(message, by, e, { name, toggle = false } = {}) {
    const mine = (message.reactions || []).find(r => sameAuthor(r.by, by));
    const rest = (message.reactions || []).filter(r => r !== mine);
    if (e && !(toggle && mine?.e === e)) rest.push({ by, ...(name ? { name } : {}), e });
    if (rest.length) message.reactions = rest;
    else delete message.reactions;
}

export const ownReaction = message => message?.reactions?.find(r => r.by === 'user')?.e || null;

/**
 * Реакции персонажей из ответа модели — на последнее сообщение игрока.
 * @returns {Array<{name: string, e: string}>} что поставлено
 */
export function applyModelReactions(messages, data, resolveAuthor) {
    const target = [...messages].reverse().find(m => m.sender === 'user');
    if (!target) return [];
    const list = Array.isArray(data?.reactions) ? data.reactions : data?.reaction ? [data.reaction] : [];
    const done = [];
    for (const item of list) {
        const e = toReaction(typeof item === 'string' ? item : item?.emoji ?? item?.reaction);
        const author = e && resolveAuthor(typeof item === 'object' ? item.sender_handle ?? item.handle : null);
        if (!author?.handle) continue;
        setReaction(target, author.handle, e, { name: author.name });
        done.push({ name: author.name, e });
    }
    return done;
}

/** Плашки под сообщением: одинаковые складываются. */
export function renderReactions(message, { emoji, youWord }) {
    const groups = new Map();
    for (const r of message.reactions || []) {
        if (!FILES[r.e]) continue;
        groups.set(r.e, [...(groups.get(r.e) || []), r]);
    }
    return [...groups].map(([e, list]) => `
        <button type="button" class="nova-msg-reaction${list.some(r => r.by === 'user') ? ' mine' : ''}" data-e="${e}" title="${escapeHtml(list.map(r => (r.by === 'user' ? youWord : r.name || r.by)).join(', '))}">${emoji(e)}${list.length > 1 ? `<span>${list.length}</span>` : ''}</button>`).join('');
}

/** Хвост к сообщению в истории переписки, которую читает модель. */
export function describeReactions(message, L) {
    const list = (message?.reactions || []).filter(r => FILES[r.e]);
    return list.length ? ` ${L.reactions(list.map(r => L.reactedBy(r.by === 'user' ? '' : r.by, r.e)).join(', '))}` : '';
}

// ─── Голосовые ───────────────────────────────────────────────────────────────

export const VOICE_MARK = /^\[\s*(?:голосовое(?:\s+сообщение)?|voice(?:\s+(?:message|note))?)\s*\]\s*:?\s*/iu;

/** «[голосовое сообщение] текст» из чата ролевой → голосовое. */
export function splitVoiceMark(text) {
    const value = String(text ?? '');
    const said = value.replace(VOICE_MARK, '');
    return said !== value && said.trim() ? { text: said.trim(), voice: true } : { text: value, voice: false };
}

/** Кусок текста: обычная речь или звук (*вздох*). */
const voiceParts = text => String(text || '').split(/(\*[^*\n]+\*)/).map(part => {
    const sound = /^\*[^*]+\*$/.test(part);
    return { sound, words: (sound ? part.slice(1, -1) : part).trim().split(/\s+/).filter(Boolean) };
}).filter(p => p.words.length);

/** Длина в секундах: по словам, на каждый вздох или паузу — ещё секунда. */
export function voiceSeconds(text) {
    const parts = voiceParts(text);
    const words = parts.reduce((n, p) => n + (p.sound ? 0 : p.words.length), 0);
    return Math.max(2, Math.round(words / 2.3) + parts.filter(p => p.sound).length);
}

export const voiceClock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const BARS = 34;
/** Высоты полосок дорожки, проценты: у одного текста всегда одни и те же. */
export function voiceBars(text) {
    let seed = 7;
    for (const ch of String(text)) seed = (seed * 31 + ch.codePointAt(0)) % 99991;
    return Array.from({ length: BARS }, (_, k) => {
        seed = (seed * 137 + k * 71) % 99991;
        return 18 + Math.round((seed % 83) * (0.55 + 0.45 * Math.sin(k / 2.6) ** 2));
    });
}

/** Расшифровка; animate — слова проступают по одному. */
export function renderTranscript(text, animate = false) {
    let k = 0;
    const word = w => (animate ? `<span style="animation-delay:${Math.min(k++ * 45, 4000)}ms">${escapeHtml(w)}</span>` : escapeHtml(w));
    return voiceParts(text).map(({ sound, words }) => {
        const html = words.map(word).join(' ');
        return sound ? `<em>${html}</em>` : html;
    }).join(' ');
}

/** @param {boolean} open расшифровка уже раскрыта */
export function renderVoice(message, { t, open = false }) {
    const len = voiceSeconds(message.text);
    return `
        <div class="nova-voice${message.sender === 'user' ? ' mine' : ''}" data-len="${len}">
            <div class="nova-voice-row">
                <button type="button" class="nova-voice-play" aria-label="${t('Слушать')}"><i class="fa-solid fa-play"></i></button>
                <div class="nova-voice-wave">${voiceBars(message.text).map(h => `<i style="height:${h}%"></i>`).join('')}</div>
                <button type="button" class="nova-voice-aa${open ? ' active' : ''}" title="${t('Расшифровать')}" aria-label="${t('Расшифровать')}" aria-expanded="${open}">Аа</button>
            </div>
            <div class="nova-voice-time"><span>${voiceClock(len)}</span>${message.sender === 'user' || message.heard ? '' : '<u></u>'}</div>
            <div class="nova-voice-text${open ? ' open' : ''}"><div>${open ? `<p>${renderTranscript(message.text)}</p>` : ''}</div></div>
        </div>`;
}
