/**
 * Сторис: чистая логика без DOM и состояния. Сторис живёт сутки по часам ролевой (rpClock, минуты).
 *
 * @typedef {object} Story
 * @property {string} id
 * @property {string} handle
 * @property {string} text подпись к фото или сам текст
 * @property {string} bg фон, если фото нет
 * @property {number} rpMinutes
 * @property {boolean} [friends] только для близких друзей
 * @property {boolean} [seen] игрок уже посмотрел
 * @property {string} [image] нет, пока сторис не открыли: до этого есть только imagePrompt
 * @property {Array<{handle: string, name: string, note?: string, replied?: boolean}>} [viewers] у сторис игрока
 * @property {boolean} [mention] персонаж отметил в ней игрока
 * @property {Array<{handle: string, name: string}>} [mentions] кого отметил игрок
 * @property {object} [repost] чужая сторис внутри этой (repostRef)
 */
import { parseRelativeTime } from './text-utils.js';
import { cleanFreeText, normHandle } from './sanitize.js';

export const STORY_LIFE = 24 * 60;
export const STORY_COLORS = ['#1d5f8a', '#5b3fa8', '#a3125a', '#8a4b14', '#1f6b4a', '#22303c'];
export const STORY_ASPECT = '9:16';
const STORIES_MAX = 3;
const TEXT_MAX = 300;
const PROMPT_MAX = 4000;

export const isStoryAlive = (story, clock) => clock - (Number(story?.rpMinutes) || 0) < STORY_LIFE;

/** Один и тот же текст — всегда один цвет. */
function pickColor(text) {
    let sum = 0;
    for (const ch of String(text)) sum = (sum * 31 + ch.codePointAt(0)) % 9973;
    return STORY_COLORS[sum % STORY_COLORS.length];
}

let counter = 0;
export function newStoryId(now = Date.now()) {
    counter = (counter + 1) % 1000;
    return `st${now}_${counter}`;
}

/** Остатки разметки и тегов модели в подписи не нужны. */
const cleanText = text => cleanFreeText(String(text ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '), TEXT_MAX);

/** Сторис персонажей из ответа модели. Фото не рисуем: imagePrompt ждёт, пока сторис откроют. */
export function buildStories(raw, { clock, batchId, userHandle, resolveAuthor, canPhoto }) {
    const out = [];
    for (const item of Array.isArray(raw) ? raw : []) {
        if (!item || typeof item !== 'object') continue;
        const author = resolveAuthor(item.author_handle ?? item.handle, item.name);
        if (!author?.handle || normHandle(author.handle) === normHandle(userHandle)) continue;
        const text = cleanText(item.text);
        const imagePrompt = canPhoto(author.handle) ? String(item.image_prompt ?? '').trim().slice(0, PROMPT_MAX) : '';
        if (!text && !imagePrompt) continue;
        const age = Math.min(Math.max(Number(parseRelativeTime(item.time)) || 0, 0), STORY_LIFE - 60);
        out.push({
            id: newStoryId(batchId),
            handle: author.handle, name: author.name, avatar: author.avatar || '', color: author.color || '#333',
            text, bg: pickColor(text || imagePrompt), rpMinutes: clock - age, batchId,
            ...(item.close_friends === true ? { friends: true } : {}),
            ...(item.mentions_user === true && !out.some(s => s.mention) ? { mention: true } : {}),
            ...(imagePrompt ? { imagePrompt, image_opts: { aspect_ratio: STORY_ASPECT } } : {}),
        });
        if (out.length === STORIES_MAX) break;
    }
    return out;
}

/** Срок вышел: с картинкой остаются в галерее, текстовые больше не нужны. */
export const dropExpired = (stories, clock) => stories.filter(s => s.image || isStoryAlive(s, clock));

/**
 * Кружки над лентой: игрок первым (даже без сторис), дальше непросмотренные, потом просмотренные.
 * Внутри кружка — от старых к новым.
 */
export function groupStories(stories, clock, user) {
    const groups = new Map();
    const own = { own: true, person: user, items: [] };
    for (const story of stories) {
        if (!isStoryAlive(story, clock)) continue;
        const key = normHandle(story.handle);
        if (key === normHandle(user.handle)) { own.items.push(story); continue; }
        if (!groups.has(key)) groups.set(key, { own: false, person: story, items: [] });
        groups.get(key).items.push(story);
    }
    const all = [own, ...groups.values()];
    for (const g of all) {
        g.items.sort((a, b) => a.rpMinutes - b.rpMinutes);
        const unseen = g.items.filter(s => !s.seen);
        g.seen = !unseen.length;
        g.friends = unseen.length > 0 && unseen.every(s => s.friends);
        g.latest = g.items.at(-1)?.rpMinutes ?? 0;
    }
    return [own, ...all.slice(1).sort((a, b) => a.seen - b.seen || b.latest - a.latest)];
}

/**
 * Кто посмотрел сторис игрока и что написал в ответ.
 * @param {Story[]} own те же сторис и в том же порядке, что ушли в промпт
 * @returns {Array<{author: object, text: string, story: Story}>} ответы — в личку
 */
export function applyStoryViews(own, raw, { resolveAuthor, userHandle }) {
    const replies = [];
    for (const item of Array.isArray(raw) ? raw : []) {
        const story = own[Number(item?.story) - 1];
        if (!story) continue;
        const caption = cleanText(item.caption);
        if (caption && story.userPhoto && !story.imagePrompt) story.imagePrompt = caption;

        story.viewers ??= [];
        const see = (rawHandle) => {
            const author = rawHandle ? resolveAuthor(rawHandle, null) : null;
            if (!author?.handle || normHandle(author.handle) === normHandle(userHandle)) return null;
            let viewer = story.viewers.find(v => normHandle(v.handle) === normHandle(author.handle));
            if (!viewer) story.viewers.push(viewer = { handle: author.handle, name: author.name });
            return { author, viewer };
        };
        for (const v of Array.isArray(item.viewers) ? item.viewers : []) {
            const found = see(typeof v === 'string' ? v : v?.handle);
            const note = found && cleanFreeText(v?.note, 60);
            if (note) found.viewer.note = note;
        }
        for (const r of Array.isArray(item.replies) ? item.replies : []) {
            const text = cleanText(r?.text);
            const found = text && see(r.author_handle ?? r.handle);
            // Сторис уходит модели при каждом обновлении ленты — второй раз на неё не отвечают
            if (!found || found.viewer.replied) continue;
            found.viewer.replied = true;
            replies.push({ author: found.author, text, story });
        }
    }
    // Отмеченному пришло уведомление — он видел, даже если модель забыла его назвать
    for (const story of own) {
        for (const { handle, name } of story.mentions || []) {
            story.viewers ??= [];
            if (!story.viewers.some(v => normHandle(v.handle) === normHandle(handle))) story.viewers.push({ handle, name });
        }
    }
    return replies;
}

/** Снимок сторис для сообщения в личке: сама она через сутки пропадёт. */
export function storyRef(story) {
    return {
        id: story.id, text: story.text, bg: story.bg,
        ...(story.thumbnail || story.image ? { thumbnail: story.thumbnail || story.image } : {}),
        ...(story.imagePrompt ? { imagePrompt: story.imagePrompt } : {}),
        ...(story.repost ? { repost: story.repost } : {}),
        ...(story.mentions ? { mentions: story.mentions } : {}),
    };
}

/** Чужая сторис внутри своей: оригинал через сутки исчезнет, поэтому снимок. */
export function repostRef(story) {
    return {
        name: story.name, handle: story.handle, color: story.color, text: story.text, bg: story.bg,
        ...(story.image ? { image: story.image, thumbnail: story.thumbnail || story.image } : {}),
        ...(story.imagePrompt ? { imagePrompt: story.imagePrompt } : {}),
    };
}

/** Что в сторис — словами, для модели. L — строки ролевой (rp().chat). */
export function describeStory(story, L, max = 220) {
    const text = String(story?.text || '').trim();
    const photo = story?.imagePrompt || story?.image || story?.thumbnail
        ? L.storyPhoto(String(story.imagePrompt || '').replace(/\s+/g, ' ').trim().slice(0, max)) : '';
    const repost = story?.repost ? L.storyRepost(story.repost.handle, describeStory(story.repost, L, max)) : '';
    const tags = story?.mentions?.length ? L.storyTags(story.mentions.map(m => m.handle).join(', ')) : story?.mention ? L.storyTags('') : '';
    return [text && `«${text}»`, photo, repost, tags].filter(Boolean).join(', ');
}

/** Одна эмодзи — реакция: в личке она крупная и без пузыря. */
export const isReaction = text => /^\p{Extended_Pictographic}(\uFE0F|\p{Emoji_Modifier})?$/u.test(String(text || '').trim());
