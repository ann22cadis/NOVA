/**
 * Очистка данных от модели и из карточек, экранирование для разметки.
 * Всё, что попадает в innerHTML или style, должно проходить через эти функции.
 */

/** Экранирование для вставки текста в атрибут или в тело тега. */
export function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// ── Данные от модели и из карточек: чистим на входе и экранируем на выходе ──

/** Имя/название: без разметки и кавычек, ограниченной длины. */
export function cleanLabel(value, max = 60) {
    return String(value ?? '').replace(/[<>"'`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Свободный текст (био, стиль): без угловых скобок. Кавычки оставляем — на выводе их экранирует escapeHtml. */
export function cleanFreeText(value, max = 400) {
    return String(value ?? '').replace(/[<>]/g, '').trim().slice(0, max);
}

/** @хэндл: только буквы, цифры, «_» и «.». Пусто, если ничего не осталось. */
export function cleanHandle(value) {
    const body = String(value ?? '').replace(/^@+/, '').replace(/[^\p{L}\p{N}_.]/gu, '').slice(0, 40);
    return body ? `@${body}` : '';
}

/** Цвет в style="…": только #hex, иначе запасной. */
export function safeColor(value, fallback = '#333') {
    const v = String(value ?? '').trim();
    return /^#[0-9a-f]{3,8}$/i.test(v) ? v : fallback;
}

/** Кружок с буквой вместо аватарки: на светлом фоне буква тёмная, иначе её не видно. */
export function letterStyle(value, fallback = '#333') {
    const color = safeColor(value, fallback);
    const hex = color.length < 7 ? [...color.slice(1, 4)].map(c => c + c).join('') : color.slice(1, 7);
    const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
    return `background-color:${color};color:${(r * 299 + g * 587 + b * 114) / 1000 > 165 ? '#0f1419' : '#fff'};`;
}

/** background-image: url("…") из строки: кавычки, скобки и переводы строк кодируются. */
export function cssImageUrl(value) {
    const v = String(value ?? '').replace(/["'()\\\s]/g, c => encodeURIComponent(c) === c ? `%${c.charCodeAt(0).toString(16).padStart(2, '0')}` : encodeURIComponent(c));
    return `url("${v}")`;
}

/** Целое неотрицательное число (лайки, репосты): модель может прислать там что угодно. */
export function safeCount(value) {
    const n = Math.round(Number(value));
    return Number.isFinite(n) && n > 0 ? Math.min(n, 1e12) : 0;
}

const NOVA_LOCAL_IMAGE_RE = /^(?:\/?user\/images\/[^\s"'<>`\\]+|data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=]+)$/i;
/** Картинка из текста поста: только наша папка или data:image — внешние ссылки (трекинг) не грузим. */
export function isLocalImagePath(value) {
    const v = String(value ?? '').trim();
    return NOVA_LOCAL_IMAGE_RE.test(v) && !v.includes('..');
}

/** Из поста/ответа от модели берём только известные поля — остальные ключи в данные не попадают. */
export function pickModelItemFields(raw) {
    const item = {
        text: String(raw?.text ?? ''),
        likes: safeCount(raw?.likes),
        retweets: safeCount(raw?.retweets),
    };
    if (raw?.time !== undefined && raw?.time !== null) item.time = String(raw.time).slice(0, 40);
    if (typeof raw?.image_prompt === 'string' && raw.image_prompt.trim()) item.image_prompt = raw.image_prompt;
    if (typeof raw?.image_caption === 'string' && raw.image_caption.trim()) item.image_caption = raw.image_caption.slice(0, 500);
    return item;
}

export function formatPostText(text, profileHint = '') {
    if (!text) return '';
    const source = String(text);

    // Сначала экранируем ВСЁ: HTML из ответа модели (или из карточки/лорбука через
    // неё) отображается текстом. @упоминания и ![картинки] собираем из безопасных кусков
    const withHandles = chunk => escapeHtml(chunk).replace(/@([a-zA-Z0-9_]+)/g, match => {
        return `<span class="nova-clickable-handle" data-handle="${match}" style="color: var(--nova-accent); cursor: pointer;" title="${escapeHtml(profileHint)}">${match}</span>`;
    });

    let out = '';
    let last = 0;
    const imageRe = /!\[([^\]]*)\]\(([^)]+)\)/g;
    let m;
    while ((m = imageRe.exec(source))) {
        out += withHandles(source.slice(last, m.index));
        const url = m[2].trim();
        out += isLocalImagePath(url)
            ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(m[1])}" style="max-width: 100%; max-height: 200px; border-radius: 8px; margin-top: 4px; display: block; object-fit: contain;">`
            : withHandles(m[0]);
        last = m.index + m[0].length;
    }
    return out + withHandles(source.slice(last));
}

// Нормализация хэндла: убираем @, пробелы и регистр
export function normHandle(value) {
    return String(value ?? '').trim().toLowerCase().replace(/^@+/, '');
}
