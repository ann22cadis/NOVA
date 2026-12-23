import test from 'node:test';
import assert from 'node:assert/strict';
import { aspectToOpenAISize, generateNovaImage, imageApiErrorText, providerImageToDataUrl, NOVA_ASPECT_RATIOS } from '../lib/image-gen.js';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

function mockFetch(handler) {
    const calls = [];
    globalThis.fetch = async (url, init) => { calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : null }); return handler(url, init); };
    return calls;
}
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
const profile = (extra = {}) => ({ name: 'p', endpoint: 'https://img.example.com/', apiKey: 'K', model: 'm', apiType: 'openai-compat', ...extra });

test('aspectToOpenAISize: кадр → ближайший размер', () => {
    assert.equal(aspectToOpenAISize('16:9'), '1792x1024');
    assert.equal(aspectToOpenAISize('9:16'), '1024x1792');
    assert.equal(aspectToOpenAISize('1:1'), '1024x1024');
    assert.equal(aspectToOpenAISize('мусор'), '1024x1024');
});

test('generateNovaImage: проверки до сети', async () => {
    const calls = mockFetch(() => json({}));
    await assert.rejects(() => generateNovaImage('', profile()), /Пустое описание/);
    await assert.rejects(() => generateNovaImage('x', null), /профиль/);
    await assert.rejects(() => generateNovaImage('x', profile({ endpoint: '' })), /эндпоинт/);
    await assert.rejects(() => generateNovaImage('x', profile({ endpoint: 'http://example.com' })), /https/);
    await assert.rejects(() => generateNovaImage('x', profile({ model: '' })), /модель/);
    assert.equal(calls.length, 0);
});

test('generateNovaImage: OpenAI — путь, ключ, размер из кадра, стиль в промпте', async () => {
    const calls = mockFetch(() => json({ data: [{ b64_json: 'AAA' }] }));
    const out = await generateNovaImage('кот', profile(), [], { aspect_ratio: '16:9' }, 'акварель');
    assert.equal(out, 'data:image/png;base64,AAA');
    assert.equal(calls[0].url, 'https://img.example.com/v1/images/generations');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer K');
    assert.equal(calls[0].body.size, '1792x1024');
    assert.equal(calls[0].body.prompt, '[Style: акварель] кот');
});

test('generateNovaImage: стиль не дублируется, если уже в промпте', async () => {
    const calls = mockFetch(() => json({ data: [{ b64_json: 'A' }] }));
    await generateNovaImage('кот, акварель', profile(), [], null, 'акварель');
    assert.equal(calls[0].body.prompt, 'кот, акварель');
});

test('generateNovaImage: Gemini — референсы идут до текста, разрешение из профиля главнее', async () => {
    const calls = mockFetch(() => json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'GGG' } }] } }] }));
    const out = await generateNovaImage('x', profile({ apiType: 'gemini', image_size: '2K' }), ['REF1', 'REF2'], { image_size: '1K', aspect_ratio: '4:5' });
    assert.equal(out, 'data:image/png;base64,GGG');
    assert.match(calls[0].url, /\/v1beta\/models\/m:generateContent$/);
    const parts = calls[0].body.contents[0].parts;
    assert.equal(parts[0].inlineData.data, 'REF1');
    assert.equal(parts[1].inlineData.data, 'REF2');
    assert.match(parts[2].text, /^\[CRITICAL/);
    assert.deepEqual(calls[0].body.generationConfig.imageConfig, { aspectRatio: '4:5', imageSize: '2K' });
});

test('generateNovaImage: референсов не больше пяти', async () => {
    const calls = mockFetch(() => json({ candidates: [{ content: { parts: [{ inlineData: { data: 'G' } }] } }] }));
    await generateNovaImage('x', profile({ apiType: 'gemini' }), Array.from({ length: 9 }, (_, i) => 'R' + i));
    assert.equal(calls[0].body.contents[0].parts.length, 6);
});

test('generateNovaImage: неизвестный кадр заменяется на 1:1', async () => {
    const calls = mockFetch(() => json({ candidates: [{ content: { parts: [{ inlineData: { data: 'G' } }] } }] }));
    await generateNovaImage('x', profile({ apiType: 'gemini' }), [], { aspect_ratio: '7:3' });
    assert.equal(calls[0].body.generationConfig.imageConfig.aspectRatio, '1:1');
    assert.ok(NOVA_ASPECT_RATIOS.includes('1:1'));
});

test('generateNovaImage: Naistera — путь и data_url', async () => {
    const calls = mockFetch(() => json({ data_url: 'data:image/png;base64,NNN' }));
    const out = await generateNovaImage('x', profile({ apiType: 'naistera', endpoint: 'https://n.example.org' }));
    assert.equal(out, 'data:image/png;base64,NNN');
    assert.equal(calls[0].url, 'https://n.example.org/api/generate');
});

test('generateNovaImage: ошибка провайдера пробрасывается как есть', async () => {
    mockFetch(() => json({ error: { message: 'Лимит: подождите 30 с' } }, 429));
    await assert.rejects(() => generateNovaImage('x', profile()), /429 Лимит: подождите 30 с/);
});

test('generateNovaImage: пустой ответ — понятная ошибка', async () => {
    mockFetch(() => json({ data: [] }));
    await assert.rejects(() => generateNovaImage('x', profile()), /нет картинки/);
});

test('providerImageToDataUrl: data: пропускает, чужое отвергает', async () => {
    assert.equal(await providerImageToDataUrl('data:image/png;base64,Z'), 'data:image/png;base64,Z');
    await assert.rejects(() => providerImageToDataUrl('javascript:alert(1)'), /не картинку/);
});

test('imageApiErrorText: берёт message из тела, иначе статус', async () => {
    assert.equal(await imageApiErrorText(json({ message: 'boom' }, 500)), '500 boom');
    assert.equal(await imageApiErrorText(new Response('', { status: 503, statusText: 'Down' })), '503 Down');
});
