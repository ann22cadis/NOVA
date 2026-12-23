import test from 'node:test';
import assert from 'node:assert/strict';
import { NOVA_UI_DICT, normalizeWs, translateUi } from '../lib/ui-dict.js';
import { DEFAULT_NPCS_SEED, buildDefaultNpc, syncDefaultNpcsLanguage } from '../lib/default-npcs.js';

test('normalizeWs: пробелы и переводы строк схлопываются, null → пусто', () => {
    assert.equal(normalizeWs('  а \n\t б  '), 'а б');
    assert.equal(normalizeWs(null), '');
});
test('translateUi: en — по словарю, нет ключа — исходная, не en — исходная', () => {
    assert.equal(translateUi('Главная', 'en'), 'Home');
    assert.equal(translateUi('  Главная \n', 'en'), 'Home');
    assert.equal(translateUi('Главная', 'ru'), 'Главная');
    assert.equal(translateUi('Нет такой строки', 'en'), 'Нет такой строки');
});
test('словарь: ключи уже нормализованы, значения — непустые строки', () => {
    for (const [k, v] of Object.entries(NOVA_UI_DICT)) {
        assert.equal(k, normalizeWs(k), `ключ: ${k}`);
        assert.ok(typeof v === 'string' && v.trim(), `значение: ${k}`);
    }
});

test('сид NPC: у всех есть id/handle и обе языковые версии', () => {
    assert.equal(new Set(DEFAULT_NPCS_SEED.map(s => s.id)).size, DEFAULT_NPCS_SEED.length);
    for (const s of DEFAULT_NPCS_SEED) {
        assert.ok(s.id && s.handle.startsWith('@'));
        for (const l of [s.ru, s.en]) assert.ok(l.name && l.desc && l.style, s.id);
    }
});
test('buildDefaultNpc: язык по коду, остальное — из сида', () => {
    const seed = DEFAULT_NPCS_SEED[0];
    assert.equal(buildDefaultNpc(seed, 'en').name, seed.en.name);
    assert.equal(buildDefaultNpc(seed, 'ru').name, seed.ru.name);
    assert.equal(buildDefaultNpc(seed, 'de').name, seed.ru.name);
    assert.equal(buildDefaultNpc(seed, 'en').handle, seed.handle);
});
test('syncDefaultNpcsLanguage: нетронутые переводятся, правленые и чужие — нет', () => {
    const seed = DEFAULT_NPCS_SEED[0];
    const untouched = buildDefaultNpc(seed, 'ru');
    const edited = { ...untouched, id: DEFAULT_NPCS_SEED[1].id, name: 'Моё имя' };
    const custom = { id: 'zz', name: 'x', desc: 'y', style: 'z' };
    const out = syncDefaultNpcsLanguage([untouched, edited, custom], 'en');
    assert.equal(out[0].name, seed.en.name);
    assert.equal(out[1].name, 'Моё имя');
    assert.equal(out[2], custom);
    assert.equal(syncDefaultNpcsLanguage([out[0]], 'ru')[0].name, seed.ru.name);
});
