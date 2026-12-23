import test from 'node:test';
import assert from 'node:assert/strict';
import {
    NOVA_IMAGE_DEFAULTS, NOVA_IMAGE_PRESET_DEFAULT, NOVA_IMAGE_STYLE_DEFAULT, LEGACY_PRESET_TEXTS, LEGACY_STYLE_TEXTS,
    squashSpaces, fillImageSettings, NAISTERA_MODELS, IMAGE_MODEL_HINTS,
} from '../lib/image-defaults.js';

const fresh = () => structuredClone(NOVA_IMAGE_DEFAULTS);

test('fillImageSettings: пустой блок получает стартовые пресет и стиль и делает их активными', () => {
    const cfg = fillImageSettings(fresh(), 111);
    assert.equal(cfg.presets.length, 1);
    assert.equal(cfg.presets[0].id, 'preset_111');
    assert.equal(cfg.presets[0].name, 'Default');
    assert.equal(cfg.presets[0].prompt, NOVA_IMAGE_PRESET_DEFAULT);
    assert.equal(cfg.active_preset, 'preset_111');
    assert.equal(cfg.styles[0].style, NOVA_IMAGE_STYLE_DEFAULT);
    assert.equal(cfg.active_style, 'style_111');
});
test('fillImageSettings: недостающие поля добавляются, массивы чинятся, чужие значения целы', () => {
    const cfg = fillImageSettings({ enabled: true, profiles: 'мусор', photo_blocked: null }, 1);
    assert.equal(cfg.enabled, true);
    assert.deepEqual(cfg.profiles, []);
    assert.deepEqual(cfg.photo_blocked, []);
    assert.equal(cfg.references_enabled, true);
    assert.equal(cfg.max_per_batch, 1);
});
test('fillImageSettings: идемпотентна — второй вызов ничего не меняет', () => {
    const once = fillImageSettings(fresh(), 5);
    const snap = structuredClone(once);
    assert.deepEqual(fillImageSettings(once, 999), snap);
});
test('fillImageSettings: устаревший пресет (по тексту или по имени) заменяется, свой — нет', () => {
    const cfg = fresh();
    cfg.presets = [
        { id: 'a', name: 'Мой', prompt: '  ' + LEGACY_PRESET_TEXTS[0] + ' ' },
        { id: 'b', name: 'Фото с телефона', prompt: 'правили руками' },
        { id: 'c', name: 'Свой', prompt: 'мой собственный' },
    ];
    cfg.active_preset = 'c';
    fillImageSettings(cfg, 1);
    assert.equal(cfg.presets[0].prompt, NOVA_IMAGE_PRESET_DEFAULT);
    assert.equal(cfg.presets[0].name, 'Default');
    assert.equal(cfg.presets[1].prompt, NOVA_IMAGE_PRESET_DEFAULT);
    assert.equal(cfg.presets[2].prompt, 'мой собственный');
    assert.equal(cfg.active_preset, 'c');
});
test('fillImageSettings: старый стиль заменяется по тексту, свой остаётся; стиль берётся из активного пресета', () => {
    const cfg = fresh();
    cfg.styles = [{ id: 's1', name: 'Фото с телефона', style: LEGACY_STYLE_TEXTS[0] }, { id: 's2', name: 'Свой', style: 'акварель' }];
    fillImageSettings(cfg, 1);
    assert.equal(cfg.styles[0].name, 'Default');
    assert.equal(cfg.styles[0].style, NOVA_IMAGE_STYLE_DEFAULT);
    assert.equal(cfg.styles[1].style, 'акварель');

    const migrated = fresh();
    migrated.presets = [{ id: 'p', name: 'X', prompt: 'x', style: ' перенесённый стиль ' }];
    migrated.active_preset = 'p';
    fillImageSettings(migrated, 7);
    assert.equal(migrated.styles[0].style, 'перенесённый стиль');
});
test('squashSpaces и данные: пробелы схлопываются, списки не пусты', () => {
    assert.equal(squashSpaces(' а \n  б '), 'а б');
    assert.equal(squashSpaces(null), '');
    assert.ok(LEGACY_PRESET_TEXTS.length >= 3 && LEGACY_STYLE_TEXTS.length >= 2);
    assert.ok(!LEGACY_PRESET_TEXTS.includes(squashSpaces(NOVA_IMAGE_PRESET_DEFAULT)));
    assert.ok(NAISTERA_MODELS.every(m => m.id && m.name));
    assert.ok(IMAGE_MODEL_HINTS.includes('flux'));
});
