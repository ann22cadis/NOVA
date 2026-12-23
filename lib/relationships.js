// Отношения: чистые куски — ступени симпатии, формат числа, сравнение реакций.
// Настройки и хранилище остаются в index.js.

/**
 * Ступени симпатии. Подписи и цвета — геттеры, чтобы язык и тема
 * читались в момент показа, а не при создании.
 */
export function createRelationshipBuckets({ t, isLightTheme }) {
    const pick = (light, dark) => (isLightTheme() ? light : dark);
    return [
        { min: 0, get label() { return t('Враждебность'); }, get color() { return pick('#c2414b', '#e0888f'); } },
        { min: 20, get label() { return t('Неприязнь'); }, get color() { return pick('#b8672a', '#e0aa82'); } },
        { min: 40, get label() { return t('Нейтралитет'); }, get color() { return pick('#687080', '#a3a8b5'); } },
        { min: 60, get label() { return t('Приятели'); }, get color() { return pick('#2e8b4a', '#8ecf9e'); } },
        { min: 80, get label() { return t('Друзья'); }, get color() { return pick('#a8750a', '#f0c675'); } },
        { min: 95, get label() { return t('Близкие друзья'); }, get color() { return pick('#b0409a', '#e08ecf'); } },
    ];
}

/** Самая высокая ступень, порог которой достигнут; ниже нуля — первая. */
export function bucketForAffinity(buckets, affinity) {
    let bucket = buckets[0];
    for (const b of buckets) {
        if (affinity >= b.min) bucket = b;
        else break;
    }
    return bucket;
}

/** Дробная симпатия: один знак после запятой, запятая вместо точки. */
export function formatAffinity(n) {
    return Number(n || 0).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
}

/** Одна реакция почти слово в слово повторяет другую: 70% слов короткой из них — в длинной. */
export function isNearDuplicateReaction(a, b) {
    const words = s => new Set(String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean));
    const wa = words(a);
    const wb = words(b);
    if (!wa.size || !wb.size) return false;
    const [small, big] = wa.size <= wb.size ? [wa, wb] : [wb, wa];
    if (small.size < 3) return [...small].join(' ') === [...big].join(' ');
    let common = 0;
    small.forEach(w => { if (big.has(w)) common++; });
    return common / small.size >= 0.7;
}

/**
 * Настройки отношений нужного чата в общем хранилище NOVA. Создаёт недостающее,
 * переносит старый общий блок `relationships` (он был один на все чаты) в `chatId`.
 */
export function ensureRelationshipSettings(store, chatId, defaults) {
    if (!store.relationshipsByChat || typeof store.relationshipsByChat !== 'object') {
        store.relationshipsByChat = {};
    }
    // Миграция: раньше отношения были ОДНИ на все чаты — переносим в открытый сейчас
    if (store.relationships && typeof store.relationships === 'object'
        && Object.keys(store.relationshipsByChat).length === 0) {
        store.relationshipsByChat[chatId] = store.relationships;
        delete store.relationships;
    }
    if (!store.relationshipsByChat[chatId] || typeof store.relationshipsByChat[chatId] !== 'object') {
        store.relationshipsByChat[chatId] = structuredClone(defaults);
    }
    const rel = store.relationshipsByChat[chatId];
    if (!Array.isArray(rel.tracked)) rel.tracked = [];
    if (!rel.data || typeof rel.data !== 'object') rel.data = {};
    if (typeof rel.unreadCount !== 'number') rel.unreadCount = 0;
    return rel;
}

/**
 * Запись симпатии по ключу: создаёт со стартовыми 50, чинит типы полей.
 * tier — уровень сверх шкалы 0–100: растёт, пока копятся плюсы на 100%, падает на 0%.
 */
export function ensureRelationshipRecord(rel, key) {
    if (!rel.data[key]) rel.data[key] = { affinity: 50, status: '', reactions: [], tier: 0 };
    const rec = rel.data[key];
    if (typeof rec.status !== 'string') rec.status = '';
    if (!Array.isArray(rec.reactions)) rec.reactions = [];
    if (typeof rec.tier !== 'number') rec.tier = 0;
    return rec;
}

/**
 * Данные из тега симпатии модели → чистые значения. Сдвиг — до 0.1 и в пределах ±10
 * (модель шлёт и дробные, иначе осядет 0.30000000004), оценка — целое 0–100.
 * Нечего запоминать и нечего откатывать — null (пустую запись не создаём).
 */
export function parseRelationshipData(data) {
    const rawDelta = Number(data?.affinity_delta);
    const delta = Number.isFinite(rawDelta) ? Math.max(-10, Math.min(10, Math.round(rawDelta * 10) / 10)) : 0;
    const reaction = String(data?.reaction || '').trim();
    const status = String(data?.status || '').trim();
    const rawEstimate = data?.affinity_estimate;
    const hasEstimate = rawEstimate !== undefined && rawEstimate !== null && rawEstimate !== '' && Number.isFinite(Number(rawEstimate));
    const estimate = hasEstimate ? Math.max(0, Math.min(100, Math.round(Number(rawEstimate)))) : null;
    if (!reaction && !delta && !status && estimate === null) return null;
    return { delta, reaction, status, estimate };
}

/**
 * Применяет разобранное событие к записи симпатии (меняет rec на месте).
 * Возвращает { tierChange: 'up' | 'down' | null, eventId: string | null }.
 * В событие пишется значение ДО (prevAffinity/prevTier) — по нему откат при удалении
 * поста восстанавливает ровно то, что было.
 */
export function applyRelationshipUpdate(rec, parsed, { now = Date.now(), rand = Math.random } = {}) {
    const { delta, status, estimate } = parsed;
    let reaction = parsed.reaction;
    const isFirstEvent = rec.reactions.length === 0;
    // Почти дословный повтор недавней реакции — сдвиг записываем, а текст нет
    if (reaction && rec.reactions.slice(0, 8).some(r => isNearDuplicateReaction(r.text, reaction))) reaction = '';
    const prevAffinity = rec.affinity;
    const prevTier = rec.tier || 0;
    // Первая оценка героя — стартовая точка вместо нейтральных 50%
    if (estimate !== null && isFirstEvent) rec.affinity = estimate;
    rec.affinity = Math.max(0, Math.min(100, rec.affinity + delta));
    if (status) rec.status = status;
    // Число упёрлось в потолок/дно — рост/падение уходит в уровень
    let tierChange = null;
    if (prevAffinity >= 100 && rec.affinity >= 100 && delta > 0) {
        rec.tier = prevTier + 1;
        tierChange = 'up';
    } else if (prevAffinity <= 0 && rec.affinity <= 0 && delta < 0) {
        rec.tier = prevTier - 1;
        tierChange = 'down';
    }
    let eventId = null;
    if (reaction || delta || (estimate !== null && isFirstEvent)) {
        eventId = `relev_${now}_${rand().toString(36).slice(2, 7)}`;
        rec.reactions.unshift({ id: eventId, text: reaction, delta, prevAffinity, prevTier, time: now });
        // Запас побольше: вытесненная запись разучится откатываться
        rec.reactions = rec.reactions.slice(0, 50);
    }
    return { tierChange, eventId };
}

/** Ник сменился — слежение и история переезжают на новый. Занятый новый ник не затираем. */
export function renameRelationship(rel, oldKey, newKey) {
    if (!rel || !oldKey || !newKey || oldKey === newKey) return false;
    const wasTracked = rel.tracked?.includes(oldKey);
    const hasData = !!rel.data?.[oldKey];
    if (!wasTracked && !hasData) return false;
    if (rel.data?.[newKey]?.reactions?.length) return false;
    if (wasTracked) rel.tracked = [...new Set(rel.tracked.map(h => (h === oldKey ? newKey : h)))];
    if (hasData) {
        rel.data[newKey] = rel.data[oldKey];
        delete rel.data[oldKey];
    }
    return true;
}

/**
 * Откат события симпатии по id (меняет rec на месте). Возвращает true, если событие найдено.
 * Точное значение ДО события надёжнее, чем «отнять дельту»: та не отменяет стартовую оценку
 * и не переживает клэмп на 0/100. У записей без prevAffinity — старое поведение.
 */
export function revertRelationshipEntry(rec, eventId) {
    const idx = rec.reactions.findIndex(r => r.id === eventId);
    if (idx === -1) return false;
    const [entry] = rec.reactions.splice(idx, 1);
    rec.affinity = typeof entry.prevAffinity === 'number'
        ? entry.prevAffinity
        : Math.max(0, Math.min(100, rec.affinity - entry.delta));
    if (typeof entry.prevTier === 'number') rec.tier = entry.prevTier;
    return true;
}
