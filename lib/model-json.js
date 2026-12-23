/**
 * Разбор ответа модели: снятие блоков рассуждений, починка кривого и оборванного JSON.
 * Контекст Таверны и уведомления приходят параметрами — модуль не трогает DOM и глобалы.
 */
import { tryParseJson, extractBalancedJson } from './pure.js';
import { extractTextFromResponse } from './model-connection.js';

// Модель упёрлась в лимит токенов и оборвала JSON на полуслове: обрезаем до последнего
// целого элемента и дозакрываем скобки, чтобы не терять всю генерацию целиком.
export function repairTruncatedJson(text) {
    const objIdx = text.indexOf('{');
    const arrIdx = text.indexOf('[');
    let start;
    if (objIdx === -1) start = arrIdx;
    else if (arrIdx === -1) start = objIdx;
    else start = Math.min(objIdx, arrIdx);
    if (start === -1) return null;

    const stack = [];
    let inString = false;
    let escaped = false;
    let safeCut = -1;
    let safeStack = null;

    for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (escaped) { escaped = false; continue; }
        if (ch === '\\') { if (inString) escaped = true; continue; }
        if (ch === '"') { inString = !inString; continue; }
        if (inString) continue;

        if (ch === '{' || ch === '[') {
            stack.push(ch === '{' ? '}' : ']');
        } else if (ch === '}' || ch === ']') {
            stack.pop();
            if (stack.length === 0) return null; // структура целая — чинить нечего
            // Точка, в которой закончился очередной вложенный элемент: отсюда можно резать
            safeCut = i + 1;
            safeStack = stack.slice();
        }
    }

    if (!stack.length || safeCut === -1) return null;

    const head = text.slice(start, safeCut).replace(/,\s*$/, '');
    return head + safeStack.reverse().join('');
}

export function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Наши скрытые теги (data-nova-relationship, data-nova-music, data-iig-instruction
// и т.д.) несут JSON в одинарных кавычках вида ='{"key":"value"}' — но сама эта строка
// живёт ВНУТРИ JSON-строки "messages":[...]. Модель почти никогда не экранирует
// вложенные двойные кавычки (\"), из-за чего внешний JSON.parse разваливается ещё до
// того, как мы вообще добираемся до разбора самого тега. Правим это заранее в сыром
// тексте ответа — надёжнее, чем рассчитывать, что промпт заставит модель делать
// двойное экранирование правильно.
export function escapeNestedTagQuotes(text) {
    return text.replace(/='\{[^}]*\}'/g, span => {
        const inner = span.slice(2, -1);
        return "='" + inner.replace(/(?<!\\)"/g, '\\"') + "'";
    });
}

// Модель иногда переусердствует с экранированием — чаще всего апостроф как \'
// (например в "I'm Drowning"), но не только. \' НЕ валидный JSON escape
// (разрешены только \" \\ \/ \b \f \n \r \t \uXXXX), и JSON.parse падает на
// этом месте целиком, теряя весь ответ.
// Узкий фикс вида text.replace(/\\'/g, "'") тут в лоб не работает: если перед
// апострофом стоят ДВЕ настоящих backslash (\\' — валидная пара \\ + голый
// апостроф, экранировать нечего), такая замена СЛОМАЕТ уже валидный JSON,
// просто убрав не тот backslash. Вместо угадывания конкретных символов идём
// по каждой паре backslash+следующий_символ и убираем backslash только если
// следующий символ НЕ входит в легальный набор JSON escape — тогда валидные
// \" \\ \n и т.д. остаются нетронутыми при любой вложенности.
const VALID_JSON_ESCAPE_CHARS = new Set(['"', '\\', '/', 'b', 'f', 'n', 'r', 't', 'u']);
export function fixInvalidEscapes(text) {
    return text.replace(/\\(.)/gs, (match, ch) => (VALID_JSON_ESCAPE_CHARS.has(ch) ? match : ch));
}

const DEFAULT_REASONING_TAGS = [
    ['<think>', '</think>'],
    ['<thinking>', '</thinking>'],
    ['<reasoning>', '</reasoning>'],
];

/**
 * Пары тегов, по которым режем размышления: шаблон рассуждений Таверны (теги там могут
 * быть любыми, нужны ОБА поля), затем общеизвестные.
 */
export function getReasoningTagPairs(ctx) {
    const pairs = [];
    const template = ctx?.powerUserSettings?.reasoning;
    if (template?.prefix && template?.suffix) pairs.push([template.prefix, template.suffix]);

    pairs.push(...DEFAULT_REASONING_TAGS);

    const seen = new Set();
    return pairs.filter(([prefix, suffix]) => {
        const key = `${prefix}::${suffix}`.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/** Вырезает размышления, написанные прямо в тексте ответа. */
export function stripReasoningBlocks(text, ctx) {
    const pairs = getReasoningTagPairs(ctx);

    let result = String(text);

    for (const [prefix, suffix] of pairs) {
        result = result.replace(
            new RegExp(`${escapeRegex(prefix)}[\\s\\S]*?${escapeRegex(suffix)}`, 'gi'),
            '',
        );

        // Шаблон модели сам подставил открывающий тег — в ответ приходит только закрывающий.
        // Всё до него включительно и есть размышления.
        let lower = result.toLowerCase();
        const orphanCloseIdx = lower.indexOf(suffix.toLowerCase());
        if (orphanCloseIdx !== -1) {
            result = result.slice(orphanCloseIdx + suffix.length);
            lower = result.toLowerCase();
        }

        // Ответ оборвался ВНУТРИ размышлений — закрывающего тега нет, и регулярка выше промахнулась.
        // Без этого черновик JSON из размышлений уезжает в парсер вместо настоящего ответа.
        const openIdx = lower.indexOf(prefix.toLowerCase());
        if (openIdx !== -1) {
            console.warn('[NOVA] Ответ оборвался внутри размышлений — отбрасываем незакрытый блок.');
            result = result.slice(0, openIdx);
        }
    }
    return result.trim();
}

// Helper: Safely parse JSON from markdown
export function parseJSONFromText(input, { ctx = null, onTruncated = () => {} } = {}) {
    const text = typeof input === 'string' ? input : extractTextFromResponse(input);
    if (!text) {
        console.error("[NOVA] Empty AI response, nothing to parse:", input);
        return null;
    }

    const cleaned = escapeNestedTagQuotes(fixInvalidEscapes(stripReasoningBlocks(text, ctx)));

    const candidates = [];
    const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenced) candidates.push(fenced[1]);
    candidates.push(cleaned);
    const balanced = extractBalancedJson(cleaned);
    if (balanced) candidates.push(balanced);

    for (const candidate of candidates) {
        const parsed = tryParseJson(candidate);
        if (parsed && typeof parsed === 'object') return parsed;
    }

    const repaired = repairTruncatedJson(cleaned);
    if (repaired) {
        const parsed = tryParseJson(repaired);
        if (parsed && typeof parsed === 'object') {
            console.warn('[NOVA] Ответ оборвался (лимит токенов) — восстановлена усечённая часть JSON.');
            onTruncated();
            return parsed;
        }
    }

    console.error("[NOVA] Failed to parse JSON from AI response:", text);
    return null;
}
