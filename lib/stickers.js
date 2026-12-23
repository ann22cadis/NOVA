// Стикеры: чистые куски — имена, снимок для сообщения, поиск по имени, путь к картинке.
import { isLocalImagePath } from './sanitize.js';

export const normStickerName = s => String(s ?? '').trim()
    .replace(/^["'«»“”„]+|["'«»“”„]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();

// Копия в самом сообщении: пак могут потом переименовать или удалить,
// а отправленный стикер в переписке должен остаться как был
export const stickerSnapshot = (pack, sticker) => ({
    packId: pack.id,
    packName: pack.name,
    stickerId: sticker.id,
    name: sticker.name,
    image: sticker.image,
});

/** Паки, из которых сейчас можно отправлять. Пусто — стикеры выключены или их нет. */
export function usableStickerPacks(cfg) {
    if (!cfg?.enabled) return [];
    return (cfg.packs || []).filter(p => p.enabled !== false && Array.isArray(p.stickers) && p.stickers.length);
}

/**
 * Стикер по имени из ответа модели: сначала точное имя по всем пакам, затем
 * форма «пак/имя» — её просим, когда одинаковое имя есть в двух паках.
 */
export function findStickerByName(raw, packs) {
    const wanted = normStickerName(raw);
    if (!wanted) return null;

    for (const pack of packs) {
        const hit = pack.stickers.find(s => normStickerName(s.name) === wanted);
        if (hit) return stickerSnapshot(pack, hit);
    }
    const slash = wanted.indexOf('/');
    if (slash > 0) {
        const packName = normStickerName(wanted.slice(0, slash));
        const name = normStickerName(wanted.slice(slash + 1));
        const pack = packs.find(p => normStickerName(p.name) === packName);
        const hit = pack?.stickers.find(s => normStickerName(s.name) === name);
        if (hit) return stickerSnapshot(pack, hit);
    }
    return null;
}

// Только своя картинка: внешние ссылки (http…) стикер не загружает
export const stickerSrc = path => {
    const p = String(path || '').trim();
    if (!isLocalImagePath(p)) return '';
    return (p.startsWith('data:') || p.startsWith('/')) ? p : `/${p}`;
};

/** Имя стикера из имени файла; повтор получает « 2», « 3»… (taken — уже занятые normStickerName). */
export function stickerNameFromFile(fileName, taken, { fallback = 'стикер', max = 32 } = {}) {
    const base = String(fileName || '')
        .replace(/\.[^.]+$/, '')
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max) || fallback;
    let name = base;
    for (let n = 2; taken.has(normStickerName(name)); n++) {
        name = `${base.slice(0, max - 3)} ${n}`;
    }
    return name;
}

/** Блок стикеров в общем хранилище NOVA: создаёт при первом обращении, чинит типы. */
export function ensureStickerSettings(store) {
    if (!store.stickers || typeof store.stickers !== 'object') store.stickers = { enabled: false, packs: [] };
    const cfg = store.stickers;
    cfg.enabled = cfg.enabled === true;
    if (!Array.isArray(cfg.packs)) cfg.packs = [];
    return cfg;
}
