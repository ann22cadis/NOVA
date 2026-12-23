/**
 * Заезженные обороты: что автор повторяет из текста в текст. Считает код, а не модель —
 * общую просьбу «не повторяйся» она пропускает, а конкретный список фраз — нет.
 */
import { normHandle } from './sanitize.js';

const TEXTS_PER_AUTHOR = 40;
const PHRASES_PER_AUTHOR = 5;

// Длинные, но обычные: их повтор ничего не говорит о манере
const COMMON_WORDS = new Set(['сегодня', 'конечно', 'человек', 'поэтому', 'никогда', 'наверное', 'because', 'something', 'someone', 'already', 'tonight', 'without']);

const wordsOf = text => String(text || '').toLowerCase().match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || [];

/** Фразы, встретившиеся в нескольких разных текстах: длинные — от 2 раз, короткие и слова — от 3. */
export function findWornPhrases(texts, ignoreWords = new Set()) {
    const counts = new Map();
    for (const text of texts) {
        const words = wordsOf(text);
        const seen = new Set();
        for (let size = 1; size <= 4; size++) {
            for (let i = 0; i + size <= words.length; i++) {
                const gram = words.slice(i, i + size);
                const meaningful = gram.filter(w => w.length > 3 && !ignoreWords.has(w));
                // Одиночное слово — только длинное: «если» и «просто» повторяет любой живой человек
                if (size === 1 ? gram[0].length < 7 || COMMON_WORDS.has(gram[0]) || !meaningful.length : !meaningful.length) continue;
                seen.add(gram.join(' '));
            }
        }
        seen.forEach(g => counts.set(g, (counts.get(g) || 0) + 1));
    }
    const sizeOf = g => g.split(' ').length;
    const worn = [...counts]
        .filter(([g, n]) => n >= (sizeOf(g) >= 3 ? 2 : 3))
        .sort((a, b) => sizeOf(b[0]) - sizeOf(a[0]) || b[1] - a[1]);
    // Кусок уже взятой фразы отдельно не нужен — если только сам не встречается чаще
    const picked = [];
    for (const [phrase, count] of worn) {
        if (picked.some(p => ` ${p.phrase} `.includes(` ${phrase} `) && p.count >= count)) continue;
        // «не доживу до завтра» и «я не доживу до» — один оборот со сдвигом на слово
        const words = phrase.split(' ');
        if (words.length > 2 && picked.some(p => words.filter(w => p.phrase.split(' ').includes(w)).length >= words.length - 1 && p.count >= count)) continue;
        picked.push({ phrase, count });
    }
    return picked.sort((a, b) => b.count - a.count || b.phrase.length - a.phrase.length).slice(0, PHRASES_PER_AUTHOR);
}

/**
 * @param {Array<{author: string, text: string}>} entries свежие первыми
 * @param {string[]} [names] имена участников: их повтор — не заезженность
 * @returns {string} строки «@ник: "фраза" ×3» или ''
 */
export function describeWornPhrases(entries, names = []) {
    const ignore = new Set(names.flatMap(wordsOf));
    const byAuthor = new Map();
    for (const { author, text } of entries) {
        const key = normHandle(author);
        if (!key || !text) continue;
        if (!byAuthor.has(key)) byAuthor.set(key, []);
        if (byAuthor.get(key).length < TEXTS_PER_AUTHOR) byAuthor.get(key).push(text);
    }
    return [...byAuthor].map(([key, texts]) => {
        const worn = findWornPhrases(texts, ignore);
        return worn.length ? `@${key}: ${worn.map(w => `"${w.phrase}" ×${w.count}`).join(', ')}` : '';
    }).filter(Boolean).join('\n');
}

/** Все тексты ленты с ответами любой вложенности. */
export function flattenPosts(posts) {
    return (posts || []).filter(Boolean).flatMap(p => [
        { author: p.handle || p.author_handle, text: String(p.text || '') },
        ...flattenPosts(p.replies),
    ]);
}
