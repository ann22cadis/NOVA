import { normHandle, cleanHandle, cleanLabel, pickModelItemFields } from './sanitize.js';
// Мелкие чистые помощники: транслитерация, команды игрока в личке,
// пути к файлам NOVA, вырез однотонного фона у стикера.

const RU_TO_LAT = {
    'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd',
    'е': 'e', 'ё': 'e', 'ж': 'zh', 'з': 'z', 'и': 'i',
    'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm', 'н': 'n',
    'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't',
    'у': 'u', 'ф': 'f', 'х': 'h', 'ц': 'ts', 'ч': 'ch',
    'ш': 'sh', 'щ': 'shch', 'ъ': '', 'ы': 'y', 'ь': '',
    'э': 'e', 'ю': 'yu', 'я': 'ya',
};

/** Имя → латинский хэндл без @; если ничего не осталось — user_N (rng подменяется в тестах). */
export function transliterate(text, rng = Math.random) {
    const result = text.toLowerCase().split('').map(char => RU_TO_LAT[char] || char).join('').replace(/[^a-z0-9_]/g, '');
    return result.length > 0 ? result : 'user_' + Math.floor(rng() * 1000);
}

/** Команда игрока в личке: /фото, /музыка, /плейлист. Не команда — null. */
export function parseUserDMCommand(raw) {
    const text = String(raw || '').trim();
    let m;

    if ((m = text.match(/^\/(?:фото|photo)\s+(.+)$/is))) {
        // raw — чтобы вернуть команду в поле ввода, если запрос упадёт
        return { type: 'photo', description: m[1].trim(), raw: text };
    }

    if ((m = text.match(/^\/(?:музыка|music)\s+(.+)$/is))) {
        return { type: 'music', tracks: [m[1].trim()], playlistName: '', raw: text };
    }

    // \b тут не годится: он опирается на ASCII \w и не видит границу между
    // кириллической буквой и пробелом
    if ((m = text.match(/^\/(?:плейлист|playlist)(?:\s+(.*))?$/is))) {
        let rest = (m[1] || '').trim();
        // "с названием" перед кавычками — необязательная связка
        rest = rest.replace(/^с\s+названием\s*/i, '');

        let playlistName = '';
        const quoted = rest.match(/["'«»„“”]([^"'«»„“”]+)["'«»„“”]/);
        if (quoted) {
            playlistName = quoted[1].trim();
            rest = rest.slice(quoted.index + quoted[0].length);
        }
        // "с песнями"/"с треками" после названия — тоже необязательная связка
        rest = rest.replace(/^\s*с\s+(?:песнями|треками)\s*/i, '').replace(/^[:\-\s]+/, '');

        const tracks = rest.split(',').map(t => t.trim()).filter(Boolean).slice(0, 20);
        if (!tracks.length) return null;
        return { type: 'playlist', tracks, playlistName, raw: text };
    }

    return null;
}

export const NOVA_FILE_RE = /user\/images\/NOVA(?:_thumbs)?\/[^\s"'<>)?#]+/g;

/** Только прямые файлы в user/images/NOVA и NOVA_thumbs, без «..» и подпапок. */
export function isNovaFilePath(path) {
    const s = String(path || '');
    return /^user\/images\/NOVA(?:_thumbs)?\/[^/\\]+$/.test(s) && !s.includes('..') && !s.includes('%');
}

/** Все пути к файлам NOVA, встречающиеся где угодно в значении (строки, массивы, объекты). */
export function collectNovaFilePaths(value) {
    const out = new Set();
    const seen = new WeakSet();
    (function walk(v) {
        if (typeof v === 'string') {
            (v.match(NOVA_FILE_RE) || []).forEach(p => { if (isNovaFilePath(p)) out.add(p); });
            return;
        }
        if (!v || typeof v !== 'object' || seen.has(v)) return;
        seen.add(v);
        (Array.isArray(v) ? v : Object.values(v)).forEach(walk);
    })(value);
    return out;
}

/** Цвет фона: самый частый по краю, с округлением — шум JPEG не дробит его на оттенки. */
export function dominantEdgeColor(d, w, h) {
    const counts = new Map();
    let best = -1;
    let bestN = 0;
    const add = (x, y) => {
        const i = (y * w + x) * 4;
        if (d[i + 3] < 16) return;
        const key = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
        const n = (counts.get(key) || 0) + 1;
        counts.set(key, n);
        if (n > bestN) { bestN = n; best = i; }
    };
    for (let x = 0; x < w; x++) { add(x, 0); add(x, h - 1); }
    for (let y = 1; y < h - 1; y++) { add(0, y); add(w - 1, y); }
    return best < 0 ? null : [d[best], d[best + 1], d[best + 2]];
}

/**
 * @param {ImageData} src исходник, не меняется
 * @param {number} tolPct 0–50: насколько далёкие от фона оттенки тоже считать фоном
 * @param {boolean} everywhere стирать похожий цвет везде, а не только связанный с краем
 * @param {typeof ImageData} [ImageDataCtor] конструктор результата (в браузере — ImageData)
 */
export function eraseBackground(src, tolPct, everywhere, ImageDataCtor = globalThis.ImageData) {
    const w = src.width;
    const h = src.height;
    const s = src.data;
    const out = new ImageDataCtor(new Uint8ClampedArray(s), w, h);
    const d = out.data;
    const bg = dominantEdgeColor(s, w, h);
    if (!bg) return out;

    const tol = 441.7 * tolPct / 100;
    const soft = Math.max(10, tol * 0.6);
    const dist = i => Math.hypot(s[i] - bg[0], s[i + 1] - bg[1], s[i + 2] - bg[2]);
    const passable = p => s[p * 4 + 3] < 16 || dist(p * 4) <= tol;
    const isBg = new Uint8Array(w * h);

    if (everywhere) {
        for (let p = 0; p < w * h; p++) if (passable(p)) isBg[p] = 1;
    } else {
        const stack = [];
        const seed = p => { if (!isBg[p] && passable(p)) { isBg[p] = 1; stack.push(p); } };
        for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
        for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
        while (stack.length) {
            const p = stack.pop();
            const x = p % w;
            const y = (p / w) | 0;
            if (x > 0) seed(p - 1);
            if (x < w - 1) seed(p + 1);
            if (y > 0) seed(p - w);
            if (y < h - 1) seed(p + w);
        }
    }

    for (let p = 0; p < w * h; p++) {
        const i = p * 4;
        if (isBg[p]) { d[i + 3] = 0; continue; }
        // Мягкий край: пиксель у вырезанного фона, близкий к нему по цвету, делаем
        // полупрозрачным — иначе вокруг стикера остаётся светлая кайма
        const x = p % w;
        const y = (p / w) | 0;
        const nearBg = (x > 0 && isBg[p - 1]) || (x < w - 1 && isBg[p + 1]) || (y > 0 && isBg[p - w]) || (y < h - 1 && isBg[p + w]);
        if (nearBg) {
            const k = Math.min(1, Math.max(0, (dist(i) - tol) / soft));
            d[i + 3] = Math.round(d[i + 3] * k);
        }
    }
    return out;
}

/** Секунды → «м:сс»; мусор и минус → 0:00. */
export function formatMoodTubeTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
}

/** Режет строку style на объявления по «;», не трогая «;» внутри скобок и кавычек. */
export function splitCssDeclarations(text) {
    const parts = [];
    let buf = '', depth = 0, quote = null;
    for (const ch of text) {
        if (quote) { buf += ch; if (ch === quote) quote = null; continue; }
        if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue; }
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        if (ch === ';' && depth === 0) { if (buf.trim()) parts.push(buf.trim()); buf = ''; continue; }
        buf += ch;
    }
    if (buf.trim()) parts.push(buf.trim());
    return parts;
}

/**
 * Профиль автора по хэндлу (или по имени, если ИИ подставил имя вместо хэндла).
 * youLabel — подпись игрока, если своего профиля нет.
 */
export function resolveAuthorProfile(rawHandle, activeProfiles, rawName, youLabel = 'Вы') {
    const profiles = activeProfiles || [];
    const handleKey = normHandle(rawHandle);
    const nameKey = normHandle(rawName);

    if (handleKey === 'user') {
        return profiles.find(ap => ap.isUser) || { name: youLabel, handle: '@user', avatar: '', color: '#1da1f2' };
    }

    let profile = null;
    if (handleKey) {
        profile = profiles.find(ap => normHandle(ap.handle) === handleKey)
            || profiles.find(ap => normHandle(ap.name) === handleKey);
    }
    if (!profile && nameKey) {
        profile = profiles.find(ap => normHandle(ap.name) === nameKey)
            || profiles.find(ap => normHandle(ap.handle) === nameKey);
    }
    if (profile) return profile;

    const fallbackHandle = cleanHandle(handleKey) || '@unknown';
    const fallbackName = cleanLabel(rawName) || (handleKey ? fallbackHandle : 'Unknown');
    return { name: fallbackName, handle: fallbackHandle, avatar: '', color: '#333' };
}

/**
 * Рекурсивно проставляет имя/хэндл/аватар/цвет для веток ответов ЛЮБОЙ вложенности.
 * Ответы от лица игрока отбрасываются: в ветке ответов он говорит только сам, руками.
 */
export function mapRepliesRecursive(rawReplies, activeProfiles, depth = 0, youLabel = 'Вы') {
    if (!Array.isArray(rawReplies) || depth > 12) return [];
    const userHandle = activeProfiles.find(p => p.isUser)?.handle;
    return rawReplies
        .filter(r => r && typeof r === 'object')
        .filter(r => {
            if (!userHandle) return true;
            const author = r.author_handle ?? r.authorHandle ?? r.handle;
            if (!author || normHandle(author) !== normHandle(userHandle)) return true;
            console.warn('[NOVA] Отброшен ответ, написанный от лица игрока:', r.text);
            return false;
        })
        .map(r => {
            const prof = resolveAuthorProfile(r.author_handle ?? r.authorHandle ?? r.handle, activeProfiles, r.name, youLabel);
            return {
                ...pickModelItemFields(r),
                handle: prof.handle,
                name: prof.name,
                avatar: prof.avatar || '',
                color: prof.color || '#333',
                text: r.text || '',
                replies: mapRepliesRecursive(r.replies, activeProfiles, depth + 1, youLabel),
                // Чужой путь к картинке из контекста чата — см. комментарий в generateFeed
                image: undefined,
            };
        });
}

/** Сколько всего ответов во вложенной ветке. */
export function countRepliesDeep(replies) {
    if (!Array.isArray(replies)) return 0;
    return replies.reduce((sum, r) => sum + 1 + countRepliesDeep(r?.replies), 0);
}

/**
 * Строка профиля для промпта. Обвязка, а не вывод — всегда по-английски.
 * @param {object} p профиль из getActiveProfiles()
 * @param {{bullet?: boolean}} [opts] bullet — префикс «- » для списков в ленте
 */
export function promptProfileLine(p, { bullet = false } = {}) {
    const head = `${bullet ? '- ' : ''}${p.name} (${p.handle}):`;
    if (p.type === 'npc') return `${head} ${p.desc || ''} | Style: ${p.style || ''}`;
    if (p.isUser) return `${head} [PLAYER / USER] NEVER write posts or messages as this account.`;
    return `${head} Character from the current chat — personality, history and style come from their character card.`;
}

/**
 * Текст ошибки API ровно так, как его вернули Таверна и провайдер: свои формулировки
 * не подставляем, достаём только причину из обёртки ST.
 */
export function describeApiError(error, emptyText) {
    const cause = String(error?.cause?.message || '').trim();
    const own = String(error?.message || error || '').trim();
    const raw = cause || own;
    if (!raw) return emptyText;
    return raw;
}

/**
 * Команды для подсказки: пока в ПОСЛЕДНЕЙ строке набирают само имя («/ф…», без пробела).
 * Не команда или ничего не подошло — пустой список.
 */
export function matchDMCommands(commands, inputValue) {
    const lines = String(inputValue || '').split('\n');
    const m = lines[lines.length - 1].match(/^\/(\S*)$/);
    if (!m) return [];
    const typed = m[1].toLowerCase();
    return commands.filter(c => c.name.slice(1).toLowerCase().startsWith(typed));
}

/** Данные из тега музыки → карточка { tracks, note, playlistName } или null, если треков нет. */
export function normalizeMusicShare(data) {
    const tracks = Array.isArray(data?.tracks)
        ? data.tracks.map(t => String(t || '').trim()).filter(Boolean).slice(0, 20)
        : [];
    if (!tracks.length) return null;
    // playlist_name заполнен — именованный плейлист (плитка), иначе обычная карточка
    return { tracks, note: String(data.note || '').trim(), playlistName: String(data.playlist_name || '').trim() };
}

/** Добавляет треки в список недавних (без повторов по регистру, свежие в конце, максимум max). */
export function addRecentTracks(list, tracks, max = 25) {
    tracks.forEach(raw => {
        const clean = String(raw || '').trim();
        if (!clean) return;
        const dupIdx = list.findIndex(t => t.toLowerCase() === clean.toLowerCase());
        if (dupIdx !== -1) list.splice(dupIdx, 1);
        list.push(clean);
    });
    while (list.length > max) list.shift();
    return list;
}

/** Сколько картинок за один заход: целое 1–5, мусор и ноль — 0. */
export function clampImageBudget(raw) {
    const n = parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? Math.min(n, 5) : 0;
}

/** Может ли персонаж прикладывать фото: хэндл непустой и не в списке запрещённых. */
export function isPhotoAllowedFor(handle, blockedList) {
    const key = normHandle(handle);
    if (!key) return false;
    return !(blockedList || []).map(normHandle).includes(key);
}
