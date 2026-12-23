/**
 * Чистые функции без доступа к DOM и состоянию расширения — их можно тестировать в Node.
 */

/**
 * Текст едет внутрь маркера [События в соцсети: …] в сообщении чата.
 * Квадратная скобка из поста закрыла бы маркер раньше времени, а угловая —
 * сам скрытый span, и хвост выгрузки вывалился бы в чат видимым текстом.
 */
export function sanitizeContextPayload(text) {
    return String(text || '')
        .replace(/\[/g, '(').replace(/\]/g, ')')
        .replace(/</g, '‹').replace(/>/g, '›');
}

export function tryParseJson(str) {
    if (typeof str !== 'string') return null;
    const trimmed = str.trim();
    if (!trimmed) return null;
    try {
        return JSON.parse(trimmed);
    } catch (e) { /* ignore */ }
    try {
        // Висящие запятые перед закрывающей скобкой — частый косяк моделей
        return JSON.parse(trimmed.replace(/,\s*([}\]])/g, '$1'));
    } catch (e) { /* ignore */ }
    return null;
}

// Вырезаем первый сбалансированный JSON-объект/массив, игнорируя скобки внутри строк
export function extractBalancedJson(text) {
    const objIdx = text.indexOf('{');
    const arrIdx = text.indexOf('[');
    let openIdx;
    if (objIdx === -1) openIdx = arrIdx;
    else if (arrIdx === -1) openIdx = objIdx;
    else openIdx = Math.min(objIdx, arrIdx);
    if (openIdx === -1) return null;

    const openChar = text[openIdx];
    const closeChar = openChar === '{' ? '}' : ']';
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = openIdx; i < text.length; i++) {
        const ch = text[i];
        if (escaped) { escaped = false; continue; }
        if (ch === '\\') { if (inString) escaped = true; continue; }
        if (ch === '"') { inString = !inString; continue; }
        if (inString) continue;
        if (ch === openChar) depth++;
        else if (ch === closeChar) {
            depth--;
            if (depth === 0) return text.slice(openIdx, i + 1);
        }
    }
    return null;
}

/** https:// всегда; http:// только для своего компьютера и домашней сети. */
export function isAllowedImageEndpoint(value) {
    let u;
    try { u = new URL(String(value ?? '').trim()); } catch { return false; }
    if (u.protocol === 'https:') return true;
    if (u.protocol !== 'http:') return false;
    const h = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '::1') return true;
    // Числовые адреса — только целиком: иначе 127.0.0.1.evil.com и 10.evil.com сошли бы за свои
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
    if (!m) return false;
    const [a, b, c, d] = m.slice(1).map(Number);
    if ([a, b, c, d].some(n => n > 255)) return false;
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}
