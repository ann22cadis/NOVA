import test from 'node:test';
import assert from 'node:assert/strict';
import { createCallAI } from '../lib/call-ai.js';

function setup({ nova = {}, extra = {}, generateRaw } = {}) {
    const warnings = [];
    const ctx = { extensionSettings: { NOVA: nova }, ...extra };
    const callAI = createCallAI({
        generateRaw: generateRaw || (async () => 'ответ'),
        toastr: { warning: (...a) => warnings.push(a) },
        t: s => s,
        describeApiError: e => `ERR:${e.message}`,
        getContext: () => ctx,
    });
    return { callAI, ctx, warnings };
}
const quiet = () => { const l = console.log, e = console.error, w = console.warn; console.log = console.error = console.warn = () => {}; return () => { console.log = l; console.error = e; console.warn = w; }; };

test('главный API: идёт через generateRaw с лимитом токенов, промпт не меняется', async () => {
    let args;
    const { callAI } = setup({ nova: { max_tokens: '700' }, generateRaw: async a => { args = a; return { content: 'готово' }; } });
    const restore = quiet();
    try { assert.equal(await callAI('вопрос'), 'готово'); } finally { restore(); }
    assert.equal(args.prompt, 'вопрос');
    assert.equal(args.responseLength, 700);
    assert.equal('prefill' in args, false);
});
test('главный API: «Авто» (0 токенов) не переопределяет лимит', async () => {
    let args;
    const { callAI } = setup({ nova: { max_tokens: '0' }, generateRaw: async a => { args = a; return 'x'; } });
    const restore = quiet();
    try { await callAI('q'); } finally { restore(); }
    assert.equal(args.responseLength, null);
});
test('главный API: картинки не уходят, пользователь предупреждён', async () => {
    const { callAI, warnings } = setup();
    const restore = quiet();
    try { await callAI('q', ['data:image/png;base64,A']); } finally { restore(); }
    assert.equal(warnings.length, 1);
});
test('главный API: ошибка разбирается через describeApiError', async () => {
    const { callAI } = setup({ generateRaw: async () => { throw new Error('упало'); } });
    const restore = quiet();
    try { await assert.rejects(() => callAI('q'), /ERR:упало/); } finally { restore(); }
});

const profileCtx = (service, profileExtra = {}) => ({
    extensionSettings: { NOVA: { connection_profile_id: 'p1' }, connectionManager: { profiles: [{ id: 'p1', name: 'Проф', api: 'openai', model: 'm1', proxy: 'x', ...profileExtra }] } },
    CONNECT_API_MAP: { openai: { selected: 'openai', source: 'openai' }, textgen: { selected: 'textgenerationwebui', source: 'ooba' } },
    ConnectionManagerRequestService: service,
});

test('профиль: запрос идёт через ConnectionManagerRequestService с моделью и рассуждениями', async () => {
    let call;
    const service = { sendRequest: async (...a) => { call = a; return { content: 'из профиля' }; } };
    const { callAI, ctx } = setup();
    Object.assign(ctx, profileCtx(service));
    const restore = quiet();
    try { assert.equal(await callAI('вопрос'), 'из профиля'); } finally { restore(); }
    assert.equal(call[0], 'p1');
    assert.deepEqual(call[1], [{ role: 'user', content: 'вопрос' }]);
    assert.equal(call[4].model, 'm1');
    assert.equal(call[4].reasoning_effort, 'low');
});
test('профиль: пустой ответ — понятная ошибка', async () => {
    const { callAI, ctx } = setup();
    Object.assign(ctx, profileCtx({ sendRequest: async () => ({ content: '' }) }));
    const restore = quiet();
    try { await assert.rejects(() => callAI('q'), /пустой ответ/); } finally { restore(); }
});
test('профиль: без API, с неизвестным API и без модели — ошибки до запроса', async () => {
    const { callAI, ctx } = setup();
    const restore = quiet();
    try {
        Object.assign(ctx, profileCtx({ sendRequest: async () => 'x' }, { api: '' }));
        await assert.rejects(() => callAI('q'), /не выбран API/);
        Object.assign(ctx, profileCtx({ sendRequest: async () => 'x' }, { api: 'левый' }));
        await assert.rejects(() => callAI('q'), /Неизвестный тип API/);
        Object.assign(ctx, profileCtx({ sendRequest: async () => 'x' }, { model: '' }));
        await assert.rejects(() => callAI('q'), /не сохранена модель/);
    } finally { restore(); }
});
test('профиль: без модели берёт текущую модель источника', async () => {
    let call;
    const { callAI, ctx } = setup();
    Object.assign(ctx, profileCtx({ sendRequest: async (...a) => { call = a; return 'ok'; } }, { model: '' }), { chatCompletionSettings: { openai_model: 'live-model' } });
    const restore = quiet();
    try { await callAI('q'); } finally { restore(); }
    assert.equal(call[4].model, 'live-model');
});
test('профиль: ошибка сервиса разбирается через describeApiError', async () => {
    const { callAI, ctx } = setup();
    Object.assign(ctx, profileCtx({ sendRequest: async () => { throw new Error('провайдер лёг'); } }));
    const restore = quiet();
    try { await assert.rejects(() => callAI('q'), /ERR:провайдер лёг/); } finally { restore(); }
});
test('Text Completion без сервиса — отказ с подсказкой', async () => {
    const { callAI, ctx } = setup();
    Object.assign(ctx, profileCtx(undefined, { api: 'textgen' }));
    const restore = quiet();
    try { await assert.rejects(() => callAI('q'), /Text Completion/); } finally { restore(); }
});

test('фолбэк без сервиса: прямой запрос на бэкенд Таверны', async () => {
    const realFetch = globalThis.fetch;
    let sent;
    globalThis.fetch = async (url, init) => { sent = { url, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ choices: [{ message: { content: 'прямо' } }] }), { status: 200 }); };
    const { callAI, ctx } = setup();
    Object.assign(ctx, profileCtx(undefined));
    const restore = quiet();
    try { assert.equal(await callAI('q'), 'прямо'); } finally { restore(); globalThis.fetch = realFetch; }
    assert.equal(sent.url, '/api/backends/chat-completions/generate');
    assert.equal(sent.body.model, 'm1');
    assert.equal(sent.body.stream, false);
});
test('фолбэк без сервиса: ошибка бэкенда пробрасывается', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'лимит' } }), { status: 429 });
    const { callAI, ctx } = setup();
    Object.assign(ctx, profileCtx(undefined));
    const restore = quiet();
    try { await assert.rejects(() => callAI('q'), /лимит/); } finally { restore(); globalThis.fetch = realFetch; }
});

test('ключ профиля: в запасном запросе уходит его id, удалённый ключ — ошибка до запроса', async () => {
    const realFetch = globalThis.fetch;
    let body = null;
    globalThis.fetch = async (url, init) => { body = JSON.parse(init.body); return new Response(JSON.stringify({ choices: [{ message: { content: 'ок' } }] })); };
    const { callAI, ctx } = setup();
    Object.assign(ctx, profileCtx(undefined, { 'secret-id': 'мой-ключ', proxy: 'None' }));
    const restore = quiet();
    try {
        await callAI('q');
        assert.equal(body.secret_id, 'мой-ключ');
        let calls = 0;
        const strict = createCallAI({ generateRaw: null, toastr: { warning() {} }, t: s => s, describeApiError: e => e.message, getContext: () => ctx, getSecretState: () => ({ api_key_openai: [{ id: 'другой', active: true }] }) });
        ctx.ConnectionManagerRequestService = { sendRequest: async () => { calls++; return 'x'; } };
        await assert.rejects(() => strict('q'), /удалён/);
        assert.equal(calls, 0);
    } finally { restore(); globalThis.fetch = realFetch; }
});
