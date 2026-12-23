import test from 'node:test';
import assert from 'node:assert/strict';
import { normStickerName, stickerSnapshot, usableStickerPacks, findStickerByName, stickerSrc, stickerNameFromFile, ensureStickerSettings } from '../lib/stickers.js';
import { mapRepliesRecursive } from '../lib/misc.js';

const packs = [
    { id: 'p1', name: 'Коты', stickers: [{ id: 's1', name: 'Привет', image: 'user/images/NOVA/a.png' }, { id: 's2', name: 'Пока', image: 'user/images/NOVA/b.png' }] },
    { id: 'p2', name: 'Псы', stickers: [{ id: 's3', name: 'Привет', image: 'user/images/NOVA/c.png' }] },
];

test('normStickerName: кавычки, пробелы, регистр, null', () => {
    assert.equal(normStickerName('  «Привет  Мир» '), 'привет мир');
    assert.equal(normStickerName(null), '');
});

test('findStickerByName: точное имя — первый пак; «пак/имя» — нужный; нет — null', () => {
    assert.equal(findStickerByName('привет', packs).stickerId, 's1');
    assert.equal(findStickerByName('Псы/Привет', packs).stickerId, 's3');
    assert.equal(findStickerByName('"Пока"', packs).packName, 'Коты');
    assert.equal(findStickerByName('Псы/Пока', packs), null);
    assert.equal(findStickerByName('', packs), null);
    assert.equal(findStickerByName('нет такого', []), null);
});
test('stickerSnapshot: копия нужных полей', () => {
    assert.deepEqual(stickerSnapshot(packs[0], packs[0].stickers[1]), { packId: 'p1', packName: 'Коты', stickerId: 's2', name: 'Пока', image: 'user/images/NOVA/b.png' });
});

test('usableStickerPacks: выключено — пусто; отключённые и пустые паки отфильтрованы', () => {
    assert.deepEqual(usableStickerPacks({ enabled: false, packs }), []);
    assert.deepEqual(usableStickerPacks(null), []);
    const cfg = { enabled: true, packs: [...packs, { id: 'x', enabled: false, stickers: [{}] }, { id: 'y', stickers: [] }] };
    assert.deepEqual(usableStickerPacks(cfg).map(p => p.id), ['p1', 'p2']);
});

test('stickerSrc: своё — с ведущим «/», data: как есть, внешнее — пусто', () => {
    assert.equal(stickerSrc('user/images/NOVA/a.png'), '/user/images/NOVA/a.png');
    assert.equal(stickerSrc('/user/images/NOVA/a.png'), '/user/images/NOVA/a.png');
    assert.equal(stickerSrc('data:image/png;base64,AA'), 'data:image/png;base64,AA');
    assert.equal(stickerSrc('https://evil.com/a.png'), '');
    assert.equal(stickerSrc(null), '');
});

const PROFILES = [{ handle: '@anna', name: 'Анна', avatar: 'A', color: '#111111' }, { handle: '@me', name: 'Алекс', isUser: true }];
const quiet = fn => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };

test('mapRepliesRecursive: профиль подставляется, вложенность сохраняется, чужая картинка сбрасывается', () => {
    const out = mapRepliesRecursive([{ handle: '@anna', text: 'раз', image: 'x.png', replies: [{ author_handle: '@anna', text: 'два' }] }], PROFILES);
    assert.equal(out[0].name, 'Анна');
    assert.equal(out[0].avatar, 'A');
    assert.equal(out[0].image, undefined);
    assert.equal(out[0].replies[0].text, 'два');
});
test('mapRepliesRecursive: ответ от лица игрока отбрасывается, не массив и глубина > 12 — пусто', () => {
    const out = quiet(() => mapRepliesRecursive([{ handle: '@me', text: 'я' }, { handle: '@anna', text: 'ок' }], PROFILES));
    assert.deepEqual(out.map(r => r.text), ['ок']);
    assert.deepEqual(mapRepliesRecursive(null, PROFILES), []);
    assert.deepEqual(mapRepliesRecursive([{ text: 'x' }], PROFILES, 13), []);
    assert.deepEqual(mapRepliesRecursive([null, 5], PROFILES), []);
});

test('stickerNameFromFile: расширение и подчёркивания убираются, повтор нумеруется, длина режется', () => {
    const taken = new Set();
    assert.equal(stickerNameFromFile('happy_cat-1.png', taken), 'happy cat 1');
    taken.add('happy cat 1');
    assert.equal(stickerNameFromFile('happy cat 1.webp', taken), 'happy cat 1 2');
    assert.equal(stickerNameFromFile('.png', new Set(), { fallback: 'стикер' }), 'стикер');
    assert.equal(stickerNameFromFile('a'.repeat(50) + '.png', new Set()).length, 32);
    const t2 = new Set(['a'.repeat(32)]);
    const n = stickerNameFromFile('a'.repeat(50) + '.png', t2);
    assert.equal(n, 'a'.repeat(29) + ' 2');
});

test('ensureStickerSettings: создаёт выключенный блок, чинит типы, включено только строгим true', () => {
    const store = {};
    assert.deepEqual(ensureStickerSettings(store), { enabled: false, packs: [] });
    assert.equal(store.stickers.enabled, false);
    const s2 = { stickers: { enabled: 'yes', packs: null } };
    assert.deepEqual(ensureStickerSettings(s2), { enabled: false, packs: [] });
    assert.equal(ensureStickerSettings({ stickers: { enabled: true, packs: [1] } }).enabled, true);
});
