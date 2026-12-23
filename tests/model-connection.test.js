import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_THINKING_BUDGET, extractTextFromResponse, buildConnectionOverrides,
    normalizeReasoningEffort, buildReasoningPayload, buildMessages, expandMacros,
    buildMainApiReasoning, reasoningCaveat, checkProfileSecret,
} from '../lib/model-connection.js';

test('extractTextFromResponse: форматы ответов разных бэкендов', () => {
    assert.equal(extractTextFromResponse(null), '');
    assert.equal(extractTextFromResponse('текст'), 'текст');
    assert.equal(extractTextFromResponse({ content: 'a' }), 'a');
    assert.equal(extractTextFromResponse({ choices: [{ message: { content: 'o' } }] }), 'o');
    assert.equal(extractTextFromResponse({ choices: [{ message: { content: [{ text: 'a' }, { text: 'b' }] } }] }), 'ab');
    assert.equal(extractTextFromResponse({ choices: [{ text: 't' }] }), 't');
    assert.equal(extractTextFromResponse({ content: [{ type: 'thinking', text: 'думаю' }, { type: 'text', text: 'ответ' }] }), 'ответ');
    assert.equal(extractTextFromResponse({ candidates: [{ content: { parts: [{ text: 'g1' }, { text: 'g2' }] } }] }), 'g1g2');
    assert.equal(extractTextFromResponse({ results: [{ text: 'tg' }] }), 'tg');
    assert.equal(extractTextFromResponse({}), '');
});

test('normalizeReasoningEffort: допустимые, 0 и мусор', () => {
    assert.equal(normalizeReasoningEffort('high'), 'high');
    assert.equal(normalizeReasoningEffort('0'), 'disabled');
    assert.equal(normalizeReasoningEffort('что-то'), DEFAULT_THINKING_BUDGET);
    assert.equal(normalizeReasoningEffort(undefined), DEFAULT_THINKING_BUDGET);
});

test('buildReasoningPayload: «не вмешиваться» не кладёт ничего', () => {
    assert.deepEqual(buildReasoningPayload('inherit', 'claude'), {});
});
const effort = (value, source, model) => buildReasoningPayload(value, source, model).reasoning_effort;
test('рассуждения OpenAI: у каждого поколения только его значения', () => {
    const row = model => ['disabled', 'min', 'low', 'max', 'auto'].map(v => effort(v, 'openai', model));
    assert.deepEqual(row('gpt-5'), ['minimal', 'minimal', 'low', 'high', null]);
    assert.deepEqual(row('gpt-5-mini'), ['minimal', 'minimal', 'low', 'high', null]);
    assert.deepEqual(row('gpt-5.1'), ['none', 'low', 'low', 'high', null]);
    assert.deepEqual(row('gpt-5.6'), ['none', 'low', 'low', 'xhigh', null]);
    assert.deepEqual(row('o3'), ['low', 'low', 'low', 'high', null]);
    assert.deepEqual(row('gpt-6-astra'), ['low', 'low', 'low', 'xhigh', null]);
    assert.equal(effort('high', 'openai', 'gpt-5.1-chat-latest'), null);
});
test('рассуждения Claude: новые модели думают всегда, старым можно выключить', () => {
    assert.equal(effort('disabled', 'claude', 'claude-opus-4-8'), 'auto');
    assert.equal(effort('disabled', 'claude', 'claude-opus-5-6'), 'min');
    assert.equal(effort('high', 'claude', 'claude-sonnet-5-5'), 'high');
});
test('рассуждения Gemini: словарь Таверны, «отключены» — минимум', () => {
    assert.equal(effort('disabled', 'vertexai', 'gemini-3.7-flash'), 'min');
    assert.equal(effort('auto', 'makersuite', 'gemini-3.7-flash'), 'auto');
});
test('модели конца 2026: значения, которые они отвергают, не уходят', () => {
    assert.equal(effort('disabled', 'openai', 'gpt-6-sol'), 'none');
    assert.equal(effort('disabled', 'openai', 'gpt-6.1-sol'), 'low');
    assert.equal(effort('disabled', 'openai', 'gpt-6.1-terra'), 'none');
    assert.equal(effort('disabled', 'openrouter', 'openai/gpt-6-luna'), 'none');
    assert.equal(effort('disabled', 'openrouter', 'google/gemini-4-argon'), 'low');
    assert.equal(effort('min', 'vertexai', 'gemini-3.8-flash'), 'low');
    assert.equal(effort('min', 'vertexai', 'gemini-3.6-flash'), 'min');
    assert.equal(buildMainApiReasoning('disabled', 'makersuite', 'gemini-3.8-flash').reasoning_effort, 'low');
    for (const [source, model] of [['vertexai', 'gemma-3'], ['openai', 'gpt-4.1'], ['custom', 'gemini-4-argon'], ['claude', 'claude-3-5-sonnet']]) {
        assert.equal(reasoningCaveat('high', source, model), 'ignored', model);
    }
    for (const [source, model] of [['vertexai', 'gemini-3.8-flash'], ['vertexai', 'gemini-4-argon'], ['openai', 'gpt-6-astra'], ['openai', 'gpt-6-sol'], ['custom', 'gpt-6.1-terra'], ['claude', 'claude-haiku-5-5'], ['openai', 'gpt-5.6-sol'], ['claude', 'claude-opus-5-6'], ['claude', 'claude-opus-4-8'], ['xai', 'grok-4.7']]) {
        assert.equal(reasoningCaveat('high', source, model), '', model);
    }
});
test('рассуждения DeepSeek, Kimi, Z.AI: уровень включает размышления, «отключены» и «минимальные» — гасят', () => {
    for (const source of ['deepseek', 'moonshot', 'zai']) {
        assert.equal(buildReasoningPayload('high', source).include_reasoning, true, source);
        assert.equal(buildReasoningPayload('auto', source).include_reasoning, true, source);
        assert.equal(buildReasoningPayload('min', source).include_reasoning, false, source);
        assert.equal(buildReasoningPayload('disabled', source).include_reasoning, false, source);
    }
    assert.deepEqual(['low', 'medium', 'max', 'auto'].map(v => effort(v, 'deepseek')), ['low', 'high', 'max', null]);
    assert.equal(buildReasoningPayload('high', 'openai', 'gpt-5').include_reasoning, false);
});
test('рассуждения OpenRouter и xAI: недопустимые значения не уходят', () => {
    assert.equal(effort('disabled', 'openrouter', 'deepseek/deepseek-v4'), 'none');
    assert.equal(effort('disabled', 'openrouter', 'anthropic/claude-opus-5.5'), 'low');
    assert.equal(effort('disabled', 'openrouter', 'google/gemini-3.1-pro-preview'), 'low');
    assert.deepEqual(['min', 'max', 'auto'].map(v => effort(v, 'openrouter', 'x/y')), ['low', 'high', null]);
    assert.equal(effort('high', 'xai', 'grok-4'), null);
    assert.equal(effort('max', 'xai', 'grok-4.6'), 'high');
    assert.equal(effort('disabled', 'xai', 'grok-4.6'), 'low');
});
test('ни один источник не получает «min», «max» или «auto» там, где Таверна их не переводит', () => {
    for (const source of ['openai', 'azure_openai', 'custom', 'openrouter', 'xai', 'fireworks', 'perplexity', 'chutes', 'aimlapi', 'pollinations']) {
        for (const v of ['disabled', 'auto', 'min', 'low', 'medium', 'high', 'max']) {
            assert.ok([null, 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'].includes(effort(v, source, 'gpt-5.6')), `${source} ${v}`);
        }
    }
    assert.deepEqual(buildReasoningPayload('high', 'electronhub'), { include_reasoning: false });
});
test('buildMainApiReasoning: значения в словаре Таверны', () => {
    assert.equal(buildMainApiReasoning('inherit', 'openai'), null);
    assert.deepEqual(buildMainApiReasoning('disabled', 'openai', 'gpt-5.6'), { reasoning_effort: 'min', show_thoughts: false });
    assert.equal(buildMainApiReasoning('disabled', 'openrouter', 'anthropic/claude-opus-5.5').reasoning_effort, 'low');
    assert.deepEqual(buildMainApiReasoning('high', 'deepseek'), { reasoning_effort: 'high', show_thoughts: true });
});
test('reasoningCaveat: когда уровень не доходит или модель не умеет не думать', () => {
    assert.equal(reasoningCaveat('high', 'custom', 'gemini-3.7-flash-r'), 'ignored');
    assert.equal(reasoningCaveat('high', 'custom', 'gpt-5.6'), '');
    assert.equal(reasoningCaveat('high', 'xai', 'grok-4'), 'ignored');
    assert.equal(reasoningCaveat('disabled', 'vertexai', 'gemini-3.7-flash'), 'always');
    assert.equal(reasoningCaveat('low', 'vertexai', 'gemini-3.7-flash'), '');
    assert.equal(reasoningCaveat('inherit', 'custom', 'x'), '');
});

const STATE = { api_key_custom: [{ id: 'a', active: true }, { id: 'b' }], api_key_claude: [{ id: 'c', active: true }], vertexai_service_account_json: [{ id: 'v' }] };
test('checkProfileSecret: свой ключ, удалённый, чужой активный', () => {
    assert.equal(checkProfileSecret({ 'secret-id': 'b' }, 'custom', STATE), 'ok');
    assert.equal(checkProfileSecret({ 'secret-id': 'нет' }, 'custom', STATE), 'missing');
    assert.equal(checkProfileSecret({}, 'custom', STATE), 'active');
    assert.equal(checkProfileSecret({}, 'claude', STATE), 'ok');
    assert.equal(checkProfileSecret({ proxy: 'Мой', 'secret-id': 'нет' }, 'claude', STATE), 'ok');
    assert.equal(checkProfileSecret({ 'secret-id': 'x' }, 'custom', {}), 'ok');
});
test('ключ не утекает: заголовки активного подключения не уходят на адрес профиля', () => {
    const ctx = { chatCompletionSettings: { custom_url: 'https://live', custom_include_headers: 'Authorization: Bearer ЧУЖОЙ' } };
    const profile = { 'api-url': 'https://other/v1', proxy: 'None' };
    assert.equal(buildConnectionOverrides(ctx, profile, 'custom').custom_include_headers, '');
    assert.equal(buildConnectionOverrides(ctx, profile, 'custom', { preset: { custom_include_headers: 'X: свой' } }).custom_include_headers, 'X: свой');
    assert.equal(buildConnectionOverrides(ctx, { ...profile, 'api-url': 'https://live/' }, 'custom').custom_include_headers, 'Authorization: Bearer ЧУЖОЙ');
});
test('ключ не утекает: активный прокси с паролем не заменяет ключ профиля', () => {
    const ctx = { chatCompletionSettings: { chat_completion_source: 'claude', reverse_proxy: 'https://live', proxy_password: 'pw' } };
    const out = buildConnectionOverrides(ctx, { 'secret-id': 'c' }, 'claude');
    assert.deepEqual([out.reverse_proxy, out.proxy_password], ['', '']);
    const other = buildConnectionOverrides(ctx, {}, 'openai');
    assert.deepEqual([other.reverse_proxy, other.proxy_password], ['', '']);
    const deleted = buildConnectionOverrides(ctx, { proxy: 'удалён' }, 'claude', { proxies: [{ name: 'None' }] });
    assert.equal(deleted.reverse_proxy, '');
    assert.equal('reverse_proxy' in buildConnectionOverrides(ctx, { proxy: 'None' }, 'claude', { proxies: [{ name: 'None' }] }), false);
});
test('Таверна 1.20: адрес профиля не перебиваем, чужие заголовки по-прежнему гасим', () => {
    const ctx = { chatCompletionSettings: { custom_provider_state: { version: 1, active: {} }, custom_url: 'https://live', custom_include_headers: 'Authorization: ЧУЖОЙ' } };
    const out = buildConnectionOverrides(ctx, { 'api-url': 'https://other/v1/', 'prompt-post-processing': 'none' }, 'custom');
    assert.deepEqual(out, { custom_include_body: '', custom_exclude_body: '', custom_include_headers: '' });
    const fresh = { 'custom-connection': { version: 1, settings: { custom_url: 'https://x' } } };
    assert.deepEqual(buildConnectionOverrides(ctx, fresh, 'custom'), {});
    assert.equal(checkProfileSecret(fresh, 'custom', STATE), 'ok');
});
test('Vertex: режим авторизации — по ключу профиля', () => {
    const ctx = { chatCompletionSettings: { vertexai_auth_mode: 'express' } };
    assert.equal(buildConnectionOverrides(ctx, { 'secret-id': 'v', proxy: 'None' }, 'vertexai', { secretState: STATE }).vertexai_auth_mode, 'full');
    assert.equal(buildConnectionOverrides(ctx, { proxy: 'None' }, 'vertexai', { secretState: STATE }).vertexai_auth_mode, 'express');
});

test('buildMessages: текст и картинки', () => {
    assert.deepEqual(buildMessages('hi'), [{ role: 'user', content: 'hi' }]);
    const m = buildMessages('hi', ['data:image/png;base64,A']);
    assert.deepEqual(m[0].content, [{ type: 'text', text: 'hi' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,A' } }]);
});

test('expandMacros: без макросов и без функции — как есть, сбой не роняет', () => {
    assert.equal(expandMacros({}, 'просто'), 'просто');
    assert.equal(expandMacros({}, '{{user}}'), '{{user}}');
    assert.equal(expandMacros({ substituteParams: s => s.replace('{{user}}', 'Анн') }, 'Привет, {{user}}'), 'Привет, Анн');
    const origWarn = console.warn; console.warn = () => {};
    assert.equal(expandMacros({ substituteParams() { throw new Error('x'); } }, '{{a}}'), '{{a}}');
    console.warn = origWarn;
});

test('buildConnectionOverrides: пусто без источника, значения из живых настроек', () => {
    assert.deepEqual(buildConnectionOverrides({}, {}, ''), {});
    const ctx = { chatCompletionSettings: { custom_url: 'https://a/', custom_include_headers: 'X: 1', use_sysprompt: false, vertexai_region: '' } };
    const out = buildConnectionOverrides(ctx, { proxy: 'p' }, 'custom');
    assert.equal(out.custom_url, 'https://a/');
    assert.equal(out.custom_include_headers, 'X: 1');
    assert.equal('reverse_proxy' in out, false);
});
test('buildConnectionOverrides: api-url профиля важнее, слэш у URL режется, у региона нет', () => {
    const ctx = { chatCompletionSettings: { custom_url: 'https://live/' } };
    assert.equal(buildConnectionOverrides(ctx, { 'api-url': ' https://p.example/v1/// ', proxy: 'x' }, 'custom').custom_url, 'https://p.example/v1');
    assert.equal(buildConnectionOverrides({}, { 'api-url': 'us-central1/', proxy: 'x' }, 'vertexai').vertexai_region, 'us-central1/');
});
test('buildConnectionOverrides: без прокси в профиле гасит чужой reverse_proxy', () => {
    const ctx = { chatCompletionSettings: { chat_completion_source: 'claude', reverse_proxy: 'https://live', proxy_password: 'pw' } };
    const out = buildConnectionOverrides(ctx, {}, 'claude');
    assert.equal(out.reverse_proxy, 'https://live');
    assert.equal(out.proxy_password, 'pw');
    assert.equal(buildConnectionOverrides({}, {}, 'claude').reverse_proxy, '');
});
test('buildConnectionOverrides: заголовки профиля разбираются построчно', () => {
    const out = buildConnectionOverrides({}, { proxy: 'x', 'custom-provider-headers': 'A: 1\nмусор\nB:  two:2 \n:пусто', 'prompt-post-processing': 'strict' }, 'custom');
    assert.deepEqual(out.custom_provider_headers, { A: '1', B: 'two:2' });
    assert.equal(out.custom_prompt_post_processing, 'strict');
});
