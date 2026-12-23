// Вложения поста игрока, кроме фото: опрос и музыка. Чистые данные, без DOM.
import { safeCount } from './sanitize.js';

export const POLL_MIN = 2;
export const POLL_MAX = 4;
export const TRACKS_MAX = 20;

const cleanLine = (raw, max) => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Строки из полей ввода → чистый список без пустых. */
export function cleanLines(lines, maxCount, maxLen = 80) {
    return (lines || []).map(l => cleanLine(l, maxLen)).filter(Boolean).slice(0, maxCount);
}

/** Варианты ответа → опрос с нулями голосов; меньше двух вариантов — null. */
export function createPoll(lines) {
    const texts = cleanLines(lines, POLL_MAX);
    if (texts.length < POLL_MIN) return null;
    return { options: texts.map(text => ({ text, votes: 0 })) };
}

/** Голоса из ответа модели. Не массив нужной длины — оставляем нули, не выдумываем. */
export function applyPollVotes(poll, rawVotes) {
    if (!poll) return null;
    const ok = Array.isArray(rawVotes) && rawVotes.length === poll.options.length;
    return { options: poll.options.map((o, i) => ({ text: o.text, votes: ok ? safeCount(rawVotes[i]) : 0 })) };
}

/** Итоги для показа: проценты, лидеры, сумма. */
export function pollResults(poll) {
    const options = Array.isArray(poll?.options) ? poll.options : [];
    const total = options.reduce((sum, o) => sum + safeCount(o.votes), 0);
    const best = Math.max(0, ...options.map(o => safeCount(o.votes)));
    return {
        total,
        options: options.map(o => {
            const votes = safeCount(o.votes);
            return { text: String(o.text ?? ''), percent: total ? Math.round(votes / total * 100) : 0, leader: votes > 0 && votes === best };
        }),
    };
}

const EN_WORDS = {
    pollAttached: list => `poll: ${list}`,
    musicAttached: (name, list) => name ? `playlist "${name}": ${list}` : `music: ${list}`,
};

/** « (опрос: …) (музыка: …)» для контекста модели. words — L.chat, по умолчанию английские. */
export function describePostExtras(post, words = EN_WORDS) {
    const parts = [];
    if (post?.poll) {
        const { options } = pollResults(post.poll);
        if (options.length) parts.push(words.pollAttached(options.map(o => `${o.text} — ${o.percent}%`).join(', ')));
    }
    const share = post?.musicShare;
    if (share?.tracks?.length) parts.push(words.musicAttached(share.playlistName || '', share.tracks.join(', ')));
    return parts.map(p => ` (${p})`).join('');
}
