import test from 'node:test';
import assert from 'node:assert/strict';
import { createDMThemes, NOVA_DM_THEME_VAR_KEYS, pickDMTheme } from '../lib/dm-themes.js';

const themes = createDMThemes(s => `<${s}>`);

test('темы: первая — «Обычная» без переменных, id уникальны', () => {
    assert.equal(themes[0].id, 'default');
    assert.equal(themes[0].vars, null);
    assert.equal(new Set(themes.map(t => t.id)).size, themes.length);
});
test('темы: у каждой цветной — полный набор переменных, только цвета #hex', () => {
    for (const th of themes.slice(1)) {
        assert.deepEqual(Object.keys(th.vars).sort(), [...NOVA_DM_THEME_VAR_KEYS].sort(), th.id);
        for (const v of Object.values(th.vars)) assert.match(v, /^#[0-9a-f]{6}$/i, th.id);
        assert.match(th.background, /^linear-gradient\(/);
        assert.equal(th.userBubble, th.vars['user-bubble']);
    }
});
test('темы: название идёт через переданный перевод в момент обращения', () => {
    assert.equal(themes[0].name, '<Обычная>');
    let lang = 'a';
    const live = createDMThemes(s => lang + s);
    lang = 'b';
    assert.equal(live[0].name, 'bОбычная');
});
test('pickDMTheme: по id, неизвестный → первая', () => {
    assert.equal(pickDMTheme(themes, 'midnight').id, 'midnight');
    assert.equal(pickDMTheme(themes, 'нет').id, 'default');
    assert.equal(pickDMTheme(themes, undefined).id, 'default');
});
