/**
 * Разбор скрытых тегов в тексте от модели: фото (<img data-iig-instruction>, [IMG:GEN:{…}]),
 * симпатия (data-nova-relationship) и музыка (data-nova-music). Чистые функции строки.
 * Теги вырезает вызывающий код — отсюда приходит tag (что резать) и разобранные data.
 */

/**
 * Вытаскивает из текста тег генерации картинки — в том же виде, что понимает
 * sillyimages, чтобы привычка и готовые промпты работали и здесь:
 *   <img data-iig-instruction='{"prompt":"...","aspect_ratio":"3:4"}' src="[IMG:GEN]">
 *   [IMG:GEN:{"prompt":"..."}]                                        (старый формат)
 *
 * Разбирать сам тег обязана NOVA: sillyimages сканирует сообщения чата,
 * а посты ленты живут в своей панели и до него не доходят.
 *
 * @returns {{tag: string, data: object}|null} tag — что вырезать из текста
 */
export function extractImageTag(text) {
    const source = String(text || '');
    if (!source.includes('IMG:GEN')) return null;

    const parseJson = raw => {
        if (!raw) return null;
        // Убираем экранирование кавычек, которое добавляют LLM (в т.ч. множественные слэши)
        const cleaned = String(raw)
            .replace(/\\+"/g, '"')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .trim();
        
        try { return JSON.parse(cleaned); } catch {}
        try { return JSON.parse(cleaned.replace(/'/g, '"')); } catch {}
        
        // Если JSON безнадежно сломан, пробуем вытащить prompt регуляркой
        const promptMatch = cleaned.match(/"prompt"\s*:\s*"((?:\\"|[^"])*)"/i) || cleaned.match(/"description"\s*:\s*"((?:\\"|[^"])*)"/i);
        if (promptMatch) return { prompt: promptMatch[1] };
        
        return { prompt: cleaned }; // В крайнем случае используем всё содержимое как промпт
    };

    // Основной случай — именно то, что просим у модели: одинарная кавычка снаружи,
    // двойные внутри JSON (см. промпт про строгий формат). Захват ЖАДНЫЙ ([\s\S]*),
    // а не ленивый: промпт — обычная английская проза и почти всегда содержит
    // апострофы («character's», «don't»). Ленивый захват останавливался на ПЕРВОМ
    // таком апострофе, приняв его за закрывающую кавычку — промпт обрезался
    // посреди слова, а хвост сырого тега оставался видимым текстом в посте.
    // Жадный ищет ПОСЛЕДНЮЮ одинарную кавычку перед закрывающим '>' тега, а внутри
    // JSON с двойными кавычками одиночный апостроф больше ни с чем не спутать.
    let tagMatch = source.match(/<img\b[^>]*?data-iig-instruction\s*=\s*\\?'([\s\S]*)\\?'[^>]*>/i);

    // Запасной случай — модель перепутала и обернула двойными кавычками. Тут жадность
    // уже опасна: внутри самого тега рядом лежит src="...", тоже в двойных кавычках,
    // и жадный поиск заехал бы в него. Разбор кавычек внутри содержимого — на parseJson.
    if (!tagMatch) {
        tagMatch = source.match(/<img\b[^>]*?data-iig-instruction\s*=\s*\\?"([\s\S]*?)\\?"[^>]*>/i);
    }

    if (tagMatch) {
        const data = parseJson(tagMatch[1]);
        if (data) return { tag: tagMatch[0], data };
    }

    // Старый формат: [IMG:GEN:{...}]
    const start = source.indexOf('[IMG:GEN:');
    if (start !== -1) {
        let depth = 0;
        for (let i = start + 'IMG:GEN:'.length; i < source.length; i++) {
            if (source[i] === '{') depth++;
            else if (source[i] === '}') depth--;
            else if (source[i] === ']' && depth <= 0) {
                const tag = source.slice(start, i + 1);
                const data = parseJson(tag.slice('[IMG:GEN:'.length, -1));
                if (data) return { tag, data };
                break;
            }
        }
    }

    return null;
}

// Достаёт JSON-объект из тега вида <span data-XXX='{...}'> — общий разбор для
// всех наших span-тегов (симпатия, музыка, решение про аватар). Закрывающий
// </span> необязателен (модель сплошь и рядом не закрывает тег, особенно когда
// следом вплотную идёт ещё один такой же). Раньше искали регэкспом закрывающую
// одинарную кавычку — но названия треков сплошь и рядом содержат апострофы
// ("I'm Drowning"), которые ломали и ленивый поиск (обрывался на первом же
// апострофе внутри JSON), и жадный (проглатывал соседний тег целиком, если тот
// идёт следом без </span> между ними). Вместо этого просто считаем скобки самого
// JSON, как extractBalancedJson — тогда апостроф внутри строки ничего не значит,
// останавливаемся ровно на СВОЕЙ закрывающей `}`.
/**
 * Разбирает JSON из тега С УЧЁТОМ экранирования кавычек — но БЕЗ какой-либо
 * нормализации входа. Легитимно экранированная кавычка внутри значения
 * (название трека вроде The Weeknd - "Save Your Tears", реплика с цитатой
 * в reaction/note) после одного прохода JSON.parse внешнего конверта доходит
 * сюда как настоящая пара backslash+quote (\") — и это НОРМАЛЬНЫЙ, корректный
 * escape, сканер ниже обязан читать его как "экранированная кавычка, остаёмся
 * в строке", а не резать заранее.
 */
export function scanSpanTagJsonOnce(source, attrName) {
    const attrRe = new RegExp(`<span\\b[^>]*?${attrName}\\s*=\\s*\\\\?['"]`, 'i');
    const startMatch = source.match(attrRe);
    if (!startMatch) return null;

    const tagStart = startMatch.index;
    const jsonStart = startMatch.index + startMatch[0].length;
    if (source[jsonStart] !== '{') return null;

    let depth = 0;
    let inString = false;
    let escaped = false;
    let jsonEnd = -1;
    for (let i = jsonStart; i < source.length; i++) {
        const ch = source[i];
        if (escaped) { escaped = false; continue; }
        if (ch === '\\') { if (inString) escaped = true; continue; }
        if (ch === '"') { inString = !inString; continue; }
        if (inString) continue;
        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) { jsonEnd = i + 1; break; }
        }
    }
    if (jsonEnd === -1) return null;

    // После JSON — закрывающая кавычка атрибута, что угодно до '>', опционально </span>
    const restMatch = source.slice(jsonEnd).match(/^\\?['"][^>]*>(?:\s*<\/span>)?/i);
    if (!restMatch) return null;

    return { tag: source.slice(tagStart, jsonEnd + restMatch[0].length), json: source.slice(jsonStart, jsonEnd), source };
}

/**
 * Достаёт JSON-тег из текста, устойчиво к двум РАЗНЫМ вещам, которые обе
 * выглядят как "backslash перед кавычкой" и которые нельзя лечить одним и тем
 * же способом:
 *
 * 1. Легитимный escape — кавычка внутри ДАННЫХ (название трека, заметка,
 *    реплика с цитатой). Сканер обязан прочитать её как есть, ничего не трогая.
 * 2. Модель переэкранировала ГРАНИЦЫ самого тега (пишет \\" вместо \" —
 *    перебарщивает с "экранируй кавычки" из промпта). Тут, наоборот, лишний
 *    backslash нужно снять, иначе подсчёт кавычек/скобок съезжает.
 *
 * Раньше нормализация \+" -> " применялась вслепую ко ВСЕМУ источнику перед
 * сканированием — чинила случай 2, но заодно разрушала случай 1: превращала
 * "Save Your Tears\" в оборванную строку, и извлечение падало на любом
 * треке/реплике с кавычкой внутри (баг, не редкий — ровно про это жаловались
 * на отправку музыки). Теперь сначала пробуем БЕЗ нормализации — она не портит
 * случай 1 и успешно разбирает подавляющее большинство тегов, включая случай 1.
 * Только если результата нет или он не парсится (значит, скорее всего, случай 2)
 * — пересканируем с нормализацией всего источника целиком.
 */
export function extractSpanTagJson(source, attrName) {
    const plain = scanSpanTagJsonOnce(source, attrName);
    if (plain && parseTagJson(plain.json)) return plain;

    // source отдаём нормализованным — вызывающий код режет/сравнивает tag
    // именно относительно НЕГО, а не исходного item.text: при переэкранировании
    // они больше не совпадают посимвольно.
    return scanSpanTagJsonOnce(source.replace(/\\+"/g, '"'), attrName);
}

/**
 * Общий разбор JSON, найденного extractSpanTagJson — та же логика "как есть,
 * потом с нормализацией", но теперь уже на уровне самого JSON.parse, а не
 * поиска границ. Нужна отдельно от extractSpanTagJson, потому что тег может
 * быть найден корректно, но всё равно не распарситься с первой попытки —
 * см. комментарий там же.
 */
export function parseTagJson(json) {
    const plain = json.replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
    try { return JSON.parse(plain); } catch {}
    try { return JSON.parse(plain.replace(/'/g, '"')); } catch {}

    const normalized = json.replace(/\\+"/g, '"').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
    try { return JSON.parse(normalized); } catch {}
    try { return JSON.parse(normalized.replace(/'/g, '"')); } catch {}
    return null;
}

/**
 * Вытаскивает из текста тег про сдвиг симпатии — тот же формат, что и у фото:
 *   <span data-nova-relationship='{"affinity_delta":3,"reaction":"..."}'></span>
 */
export function extractRelationshipTag(text) {
    const source = String(text || '');
    if (!source.includes('data-nova-relationship')) return null;

    const found = extractSpanTagJson(source, 'data-nova-relationship');
    if (!found) return null;

    // См. parseTagJson: сперва как есть (не портит легитимные кавычки внутри
    // reaction), нормализация переэкранирования — только запасным вариантом.
    const data = parseTagJson(found.json);
    if (!data) return null;
    return { tag: found.tag, data, source: found.source };
}

/**
 * Вытаскивает из текста тег про присланный трек/плейлист — тот же формат,
 * что и у фото/симпатии: <span data-nova-music='{"tracks":[...]}'></span>
 */
export function extractMusicTag(text) {
    const source = String(text || '');
    if (!source.includes('data-nova-music')) return null;

    const found = extractSpanTagJson(source, 'data-nova-music');
    if (!found) return null;

    // См. parseTagJson: сперва как есть — не портит легитимную кавычку в
    // названии трека или заметке, нормализация переэкранирования — запасным
    // вариантом. Именно тут раньше ломались треки вида The Weeknd - "Save
    // Your Tears": слепая нормализация резала кавычки в самом названии.
    const data = parseTagJson(found.json);
    if (!data) return null;
    return { tag: found.tag, data, source: found.source };
}

/** Тот же формат тега, что у фото и симпатии: <span data-nova-avatar-decision='{...}'></span> */
export function extractAvatarDecisionTag(text) {
    const source = String(text || '');
    if (!source.includes('data-nova-avatar-decision')) return null;

    const found = extractSpanTagJson(source, 'data-nova-avatar-decision');
    if (!found) return null;

    // См. parseTagJson: сперва как есть, нормализация — запасным вариантом
    const data = parseTagJson(found.json);
    if (!data) return null;
    return { tag: found.tag, data, source: found.source };
}
