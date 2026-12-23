import test from 'node:test';
import assert from 'node:assert/strict';
import {
    NOVA_GEN_DEFAULTS, getGenSetting, historyLimit, getSourceModel, getSelectedConnectionProfile,
    applyMainApiReasoning,
} from '../lib/gen-settings.js';

const ctxWith = (nova = {}, extra = {}) => ({ extensionSettings: { NOVA: nova }, ...extra });

test('getGenSetting: пустое и отсутствующее → значение по умолчанию', () => {
    assert.equal(getGenSetting(ctxWith({}), 'max_tokens'), NOVA_GEN_DEFAULTS.max_tokens);
    assert.equal(getGenSetting(ctxWith({ max_tokens: '' }), 'max_tokens'), NOVA_GEN_DEFAULTS.max_tokens);
    assert.equal(getGenSetting(ctxWith({ max_tokens: null }), 'max_tokens'), NOVA_GEN_DEFAULTS.max_tokens);
    assert.equal(getGenSetting(ctxWith({ max_tokens: '900' }), 'max_tokens'), '900');
    assert.equal(getGenSetting(null, 'max_tokens'), NOVA_GEN_DEFAULTS.max_tokens);
});

test('historyLimit: 0 = без ограничения, мусор и минус → по умолчанию', () => {
    assert.equal(historyLimit(ctxWith({ dm_history_size: 0 }), 'dm_history_size'), Infinity);
    assert.equal(historyLimit(ctxWith({ dm_history_size: '25' }), 'dm_history_size'), 25);
    assert.equal(historyLimit(ctxWith({ dm_history_size: -3 }), 'dm_history_size'), 40);
    assert.equal(historyLimit(ctxWith({ feed_history_size: 'abc' }), 'feed_history_size'), 12);
    assert.equal(historyLimit(null, 'feed_history_size'), 12);
});

test('getSourceModel: обычный ключ и исключение для makersuite', () => {
    const ctx = { chatCompletionSettings: { openai_model: 'gpt', google_model: 'gem' } };
    assert.equal(getSourceModel(ctx, 'openai'), 'gpt');
    assert.equal(getSourceModel(ctx, 'makersuite'), 'gem');
    assert.equal(getSourceModel(ctx, ''), '');
    assert.equal(getSourceModel({}, 'claude'), '');
});

test('getSelectedConnectionProfile: нет выбора → null, id важнее имени, нет профиля → ошибка', () => {
    assert.equal(getSelectedConnectionProfile(ctxWith({})), null);
    const profiles = [{ id: 'a', name: 'Первый' }, { id: 'b', name: 'Второй' }];
    const base = { connectionManager: { profiles } };
    const ctx = { extensionSettings: { NOVA: { connection_profile: 'Первый', connection_profile_id: 'b' }, ...base } };
    assert.equal(getSelectedConnectionProfile(ctx).id, 'b');
    const bad = { extensionSettings: { NOVA: { connection_profile: 'Нет такого' }, ...base } };
    assert.throws(() => getSelectedConnectionProfile(bad), /не найден/);
});
test('getSelectedConnectionProfile: переименованный профиль подтягивает имя и сохраняет', () => {
    let saved = 0;
    const ctx = {
        extensionSettings: { NOVA: { connection_profile: 'Старое', connection_profile_id: 'a' }, connectionManager: { profiles: [{ id: 'a', name: 'Новое' }] } },
        saveSettingsDebounced: () => { saved++; },
    };
    getSelectedConnectionProfile(ctx);
    assert.equal(ctx.extensionSettings.NOVA.connection_profile, 'Новое');
    assert.equal(saved, 1);
});

test('applyMainApiReasoning: ставит и откатывает настройки Таверны', () => {
    const settings = { chat_completion_source: 'claude', reasoning_effort: 'low', show_thoughts: true };
    const ctx = { mainApi: 'openai', chatCompletionSettings: settings };
    const restore = applyMainApiReasoning(ctx, 'disabled');
    assert.equal(settings.reasoning_effort, 'auto');
    assert.equal(settings.show_thoughts, false);
    restore();
    assert.equal(settings.reasoning_effort, 'low');
    assert.equal(settings.show_thoughts, true);
});
test('applyMainApiReasoning: Text Completion и «не вмешиваться» ничего не трогают', () => {
    const settings = { chat_completion_source: 'openai', reasoning_effort: 'low' };
    applyMainApiReasoning({ mainApi: 'textgenerationwebui', chatCompletionSettings: settings }, 'high')();
    applyMainApiReasoning({ mainApi: 'openai', chatCompletionSettings: settings }, 'inherit')();
    assert.equal(settings.reasoning_effort, 'low');
});
