import test from 'node:test';
import assert from 'node:assert/strict';
import { matchImageExtension, readSourceProfile, readSourceStyle, resolveImageSource, listSourceReferences, pickSourceReferences } from '../lib/image-sources.js';
import { generateNovaImage, imageReferenceLimit, fetchNaisteraModels } from '../lib/image-gen.js';
import { fillImageSettings } from '../lib/image-defaults.js';
import { NovaPrompts } from '../prompts.js';

const iig = s => ({ inline_image_gen: s });
const slay = s => ({ slay_image_gen: s });
const read = (id, all) => readSourceProfile(id, all).profile;
const base = { apiKey: 'K', model: 'm', endpoint: 'https://p.example' };

test('расширение узнаётся по манифесту, а не по имени папки', () => {
    assert.equal(matchImageExtension({ homePage: 'https://github.com/0xl0cal/sillyimages/' }), 'sillyimages');
    assert.equal(matchImageExtension({ homePage: 'https://github.com/aceeenvw/notsosillynotsoimages' }), 'notsosilly');
    assert.equal(matchImageExtension({ homePage: 'https://github.com/wewwaistyping/SLAYimages' }), 'slay');
    assert.equal(matchImageExtension({ homePage: 'https://github.com/ann22cadis/NOVA' }), null);
    assert.equal(matchImageExtension(undefined), null);
});

test('sillyimages: новые общие поля важнее старых слотов, старые — запасные', () => {
    const p = read('sillyimages', iig({ ...base, apiType: 'gemini', geminiEndpoint: 'https://old', geminiModel: 'old' }));
    assert.equal(p.urls.generate, 'https://p.example/v1beta/models/m:generateContent');
    assert.equal(p.google_auth, false);
    const old = read('sillyimages', iig({ apiType: 'gemini', geminiEndpoint: 'https://old/', geminiApiKey: 'k', geminiModel: 'g' }));
    assert.equal(old.urls.generate, 'https://old/v1beta/models/g:generateContent');
    assert.equal(old.apiKey, 'k');
});
test('sillyimages: остальные провайдеры, адрес «как есть» и неподдержанные', () => {
    assert.equal(read('sillyimages', iig({ apiKey: 'K', model: 'x/y', apiType: 'openrouter' })).urls.generate, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(read('sillyimages', iig({ apiKey: 'K', model: 'grok-imagine-image', apiType: 'xai', endpoint: 'https://api.x.ai/v1' })).urls.edits, 'https://api.x.ai/v1/images/edits');
    assert.equal(read('sillyimages', iig({ ...base, apiType: 'openai', rawEndpoint: true, endpoint: 'https://raw/x' })).urls.generate, 'https://raw/x');
    assert.equal(read('sillyimages', iig({ ...base, apiType: 'openai', model: 'gpt-image-1' })).max_refs, 5);
    assert.equal(read('sillyimages', iig({ ...base, apiType: 'openai', model: 'dall-e-3' })).max_refs, 0);
    assert.deepEqual(readSourceProfile('sillyimages', iig({ apiType: 'novelai' })), { profile: null, problem: 'unsupported', detail: 'NovelAI' });
    assert.equal(readSourceProfile('sillyimages', iig({ apiType: 'gemini', endpoint: 'https://a' })).problem, 'no-connection');
    assert.equal(readSourceProfile('slay', {}).problem, 'empty');
});
test('notsosilly: чистит адрес, учитывает свой путь и /compatible', () => {
    assert.equal(read('notsosilly', iig({ ...base, apiType: 'openai', endpoint: 'https://a/v1/images/generations' })).urls.edits, 'https://a/v1/images/edits');
    const g = read('notsosilly', iig({ ...base, apiType: 'gemini' }));
    assert.equal(g.urls.fallback, 'https://p.example/compatible/v1beta/models/m:generateContent');
    const own = read('notsosilly', iig({ ...base, apiType: 'gemini', pathOverride: 'x/{model}/go', geminiSendRefs: false }));
    assert.equal(own.urls.generate, 'https://p.example/x/m/go');
    assert.equal(own.max_refs, 0);
});
test('SLAY: «openai» — это chat/completions, custom — три формата, кадр фиксирует человек', () => {
    const p = read('slay', slay({ ...base, apiType: 'openai', endpoint: 'https://a/v1', aspectRatio: '9:16' }));
    assert.equal(p.urls.generate, 'https://a/v1/chat/completions');
    assert.equal(p.force_aspect, true);
    assert.equal(read('slay', slay({ ...base, apiType: 'openai', aspectRatio: 'auto' })).force_aspect, false);
    const custom = f => read('slay', slay({ ...base, apiType: 'custom', customBodyFormat: f, model: '' }));
    assert.equal(custom('chat').apiType, 'chat');
    assert.equal(custom('images').max_refs, 0);
    assert.equal(custom('edits').refs_required, true);
    // Чужой адрес, оставшийся от другого типа, не должен получить токен Naistera
    assert.equal(read('slay', slay({ ...base, apiType: 'naistera' })).urls.generate, 'https://naistera.org/api/generate');
});

test('авто: включённое и заполненное важнее, без опроса — по виду настроек', () => {
    const all = { ...iig({ ...base, apiType: 'gemini' }), ...slay({ ...base, apiType: 'gemini' }) };
    assert.equal(resolveImageSource('own', {}, all), 'own');
    assert.equal(resolveImageSource('slay', {}, all), 'slay');
    assert.equal(resolveImageSource('auto', { slay: 'on', sillyimages: 'off' }, all), 'slay');
    assert.equal(resolveImageSource('auto', { notsosilly: 'on' }, all), 'notsosilly');
    assert.equal(resolveImageSource('auto', { sillyimages: 'on', slay: 'on' }, { ...iig({}), ...slay({ ...base, apiType: 'gemini' }) }), 'slay');
    assert.equal(resolveImageSource('auto', null, iig({ ...base, apiType: 'gemini', refScope: 'global' })), 'notsosilly');
    assert.equal(resolveImageSource('auto', null, {}), '');
    assert.equal(resolveImageSource('мусор', null, all), 'own');
});
test('старый переключатель переезжает: был включён — «авто», иначе — свои', () => {
    assert.equal(fillImageSettings({ use_sillyimages: true }).source, 'auto');
    assert.equal(fillImageSettings({}).source, 'own');
    assert.equal(fillImageSettings({ source: 'slay', use_sillyimages: true }).source, 'slay');
});
test('стиль: из sillyimages и SLAY', () => {
    assert.deepEqual(readSourceStyle('sillyimages', iig({ styles: [{ id: 'a', name: 'A', value: 'oil' }], activeStyleId: 'a' })), { name: 'A', text: 'oil' });
    assert.deepEqual(readSourceStyle('slay', slay({ slayStyle: 'noir', slayStyleName: 'N' })), { name: 'N', text: 'noir' });
    assert.equal(readSourceStyle('notsosilly', iig({})).text, '');
});

const env = { cardName: 'Трафальгар Ло', charNames: ['Трафальгар Ло', 'Trafalgar D. W. Law'], charAvatar: 'law.png', userNames: ['Энн', 'Ann'], personaAvatar: 'me.png', groupId: '', members: [] };
const names = (id, all, prompt, e = env) => pickSourceReferences(listSourceReferences(id, all, e), prompt).map(r => r.image);
test('рефы sillyimages: герой по имени из профиля, лорбуки по словам, «всегда»', () => {
    const all = iig({
        sendCharAvatar: true, sendUserAvatar: true, useActiveUserPersonaAvatar: true,
        characterReferenceLibrary: { characters: { 'avatar:law.png': { primary: { imagePath: '/user/images/l.png' }, appearanceItems: [{ type: 'image', imagePath: '/user/images/coat.png' }, { type: 'image', enabled: false, imagePath: 'no' }] } }, users: {} },
        lorebooks: [{ enabled: true, refs: [{ name: 'Bepo, медведь', imagePath: '/user/images/b.png' }, { name: 'ship', matchMode: 'always', imagePath: '/user/images/s.png' }, { name: 'off', enabled: false, imagePath: 'x' }] }],
    });
    assert.deepEqual(names('sillyimages', all, 'Law drinking coffee'), ['/user/images/l.png', '/user/images/coat.png', '/user/images/s.png']);
    assert.deepEqual(names('sillyimages', all, 'Ann and Bepo on deck'), ['/User Avatars/me.png', '/user/images/b.png', '/user/images/s.png']);
    // «law» внутри другого слова — не герой
    assert.deepEqual(names('sillyimages', all, 'a lawn with flowers'), ['/user/images/s.png']);
});
test('рефы sillyimages: регулярки и вторые ключи — только в расширенном режиме', () => {
    const refs = [{ name: '/be+po/', useRegex: true, imagePath: 'r' }, { name: 'cat', secondaryKeys: 'hat', imagePath: 'c', priority: 5 }];
    const all = mode => iig({ additionalReferencesMode: mode, lorebooks: [{ refs }] });
    assert.deepEqual(names('sillyimages', all('power'), 'beepo and cat in a hat'), ['c', 'r']);
    assert.deepEqual(names('sillyimages', all('power'), 'cat'), []);
    assert.deepEqual(names('sillyimages', all('simple'), 'cat'), ['c']);
    assert.deepEqual(names('sillyimages', iig({ additionalReferencesMode: 'power', lorebooks: [{ refs: [{ name: '/(/', useRegex: true, imagePath: 'x' }] }] }), 'x ('), []);
});
test('рефы notsosilly: общие, по персонажу, по чату', () => {
    const box = p => ({ charRef: { imagePath: p }, userRef: {}, npcReferences: [{ name: 'Bepo Bear', imagePath: 'bepo' }] });
    const all = scope => iig({ ...box('global'), refScope: scope, characterRefs: { 'character:law.png': box('mine') } });
    assert.deepEqual(names('notsosilly', all('global'), 'Law with Bepo Bear'), ['global', 'bepo']);
    assert.deepEqual(names('notsosilly', all('per-character'), 'Law'), ['mine']);
    assert.deepEqual(names('notsosilly', all('per-chat'), 'Law', { ...env, chatRefs: box('chat') }), ['chat']);
    assert.deepEqual(names('notsosilly', all('global'), 'Bepo alone'), []);
});
test('рефы SLAY: набор персонажа, выключенный аватар, группа', () => {
    const all = slay({ sendCharAvatar: true, sendUserAvatar: false, perCharacterRefs: { 'Трафальгар Ло': { charRef: { imagePath: 'law' }, userRef: { imagePath: 'ann' }, npcReferences: [{ name: 'Бепо Bepo', imagePath: 'bepo' }] }, Кид: { charRef: { imagePath: 'kid' } } } });
    assert.deepEqual(names('slay', all, 'Law, Ann and Bepo'), ['law', 'bepo']);
    const group = { ...env, groupId: 'g', members: [{ cardName: 'Кид', names: ['Кид', 'Kid'] }, { cardName: 'Нет', names: ['Нет'] }] };
    assert.deepEqual(names('slay', all, 'Kid laughing', group), ['kid']);
});

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });
function mock(...answers) {
    const calls = [];
    globalThis.fetch = async (url, init) => {
        calls.push({ url, headers: init.headers, body: init.body instanceof FormData ? init.body : JSON.parse(init.body) });
        const [status, data] = answers[Math.min(calls.length, answers.length) - 1];
        return new Response(JSON.stringify(data), { status });
    };
    return calls;
}
const PNG = 'data:image/png;base64,AAAA';
const chat = [200, { choices: [{ message: { images: [{ image_url: { url: PNG } }] } }] }];
test('генерация SLAY через chat: рефы, подписи, кадр из настроек', async () => {
    const calls = mock(chat);
    const p = read('slay', slay({ ...base, apiType: 'openai', aspectRatio: '9:16' }));
    assert.equal(await generateNovaImage('Law', p, ['QUJD'], { aspect_ratio: '16:9', ref_notes: 'Image 1 is Law.' }), PNG);
    const parts = calls[0].body.messages[0].content;
    assert.equal(parts[0].image_url.url, 'data:image/jpeg;base64,QUJD');
    assert.match(parts[1].text, /Image 1 is Law\.\n\nLaw/);
    assert.match(parts[1].text, /\[aspect_ratio: 9:16\]/);
});
test('генерация OpenRouter: кадр полем, ссылка без рефов — текстом, отказ виден', async () => {
    const p = read('sillyimages', iig({ apiKey: 'K', model: 'google/gemini-3-pro-image', apiType: 'openrouter', imageSize: '2K' }));
    const calls = mock(chat);
    await generateNovaImage('x', p, [], { aspect_ratio: '3:4' });
    assert.deepEqual(calls[0].body.image_config, { aspect_ratio: '3:4', image_size: '2K' });
    assert.equal(calls[0].body.messages[0].content, 'x');
    mock([200, { choices: [{ message: { content: 'Не могу' } }] }]);
    await assert.rejects(() => generateNovaImage('x', p), /Не могу/);
});
test('генерация GPT Image: с рефом — файлом в edits, без — без response_format', async () => {
    const p = read('sillyimages', iig({ ...base, apiType: 'openai', model: 'gpt-image-1', quality: 'hd' }));
    let calls = mock([200, { data: [{ b64_json: 'AAAA' }] }]);
    await generateNovaImage('x', p, ['QUJD', 'QUJD'], { aspect_ratio: '9:16' });
    assert.equal(calls[0].url, 'https://p.example/v1/images/edits');
    assert.equal(calls[0].body.getAll('image[]').length, 2);
    assert.equal(calls[0].body.get('size'), '1024x1536');
    assert.equal(calls[0].body.get('quality'), 'high');
    assert.equal('Content-Type' in calls[0].headers, false);
    calls = mock([200, { data: [{ b64_json: 'AAAA' }] }]);
    await generateNovaImage('x', p);
    assert.equal('response_format' in calls[0].body, false);
});
test('генерация Gemini: только Bearer для прокси, гугловский ключ для Google, /compatible после 404', async () => {
    const ok = [200, { candidates: [{ content: { parts: [{ inlineData: { data: 'G' } }] } }] }];
    let calls = mock([404, { error: { message: 'нет' } }], ok);
    await generateNovaImage('x', read('notsosilly', iig({ ...base, apiType: 'gemini' })));
    assert.match(calls[1].url, /\/compatible\/v1beta/);
    assert.equal('x-goog-api-key' in calls[0].headers, false);
    calls = mock(ok);
    await generateNovaImage('x', read('sillyimages', iig({ ...base, apiType: 'gemini', endpoint: 'https://generativelanguage.googleapis.com' })));
    assert.equal(calls[0].headers['x-goog-api-key'], 'K');
    assert.equal('Authorization' in calls[0].headers, false);
});
test('генерация: xAI и обязательный реф', async () => {
    const calls = mock([200, { data: [{ b64_json: 'AAAA' }] }]);
    const p = read('sillyimages', iig({ apiKey: 'K', model: 'grok-imagine-image', apiType: 'xai' }));
    await generateNovaImage('x', p, ['QUJD'], { aspect_ratio: '16:9' });
    assert.equal(calls[0].url, 'https://api.x.ai/v1/images/edits');
    assert.equal(calls[0].body.image.type, 'image_url');
    assert.equal(imageReferenceLimit(p), 3);
    await assert.rejects(() => generateNovaImage('x', read('slay', slay({ ...base, apiType: 'custom', customBodyFormat: 'edits' }))), /только по рефу/);
});
test('модели сообщаем, на кого есть рефы', () => {
    const text = NovaPrompts.imageInstructionBlock({ maxImages: 1, withReferences: true, referenceNames: 'Law, Ann' });
    assert.match(text, /Reference photos exist for: Law, Ann/);
    assert.ok(!NovaPrompts.imageInstructionBlock({ maxImages: 1, withReferences: true }).includes('Reference photos exist'));
});
test('модели Naistera: живой список без снятых, запасной путь без ключа', async () => {
    const urls = [];
    globalThis.fetch = async (url, init) => {
        urls.push([url, !!init?.headers]);
        if (init?.headers) throw new TypeError('CORS');
        return new Response(JSON.stringify({ models: [{ id: 'nano-banana-3', name: 'Nano Banana 3' }, { id: 'grok', deprecated: true, visible: false }, { id: 'x' }] }));
    };
    assert.deepEqual(await fetchNaisteraModels('https://naistera.org/api/generate/', 'K'), [{ id: 'nano-banana-3', name: 'Nano Banana 3' }, { id: 'x', name: 'x' }]);
    assert.deepEqual(urls, [['https://naistera.org/api/models', true], ['https://naistera.org/api/models', false]]);
    assert.equal(imageReferenceLimit({ apiType: 'naistera', model: 'novelai-v5' }), 0);
    assert.equal(imageReferenceLimit({ apiType: 'naistera', model: 'nano-banana-3' }), 5);
});
