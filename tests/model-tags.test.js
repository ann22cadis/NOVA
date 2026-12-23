import test from 'node:test';
import assert from 'node:assert/strict';
import {
    extractImageTag, extractSpanTagJson, parseTagJson, extractRelationshipTag, extractMusicTag, extractAvatarDecisionTag,
} from '../lib/model-tags.js';

const BS = '\\'; // один обратный слэш

// ── Фото ────────────────────────────────────────────────────────────────────
test('extractImageTag: нет маркера — null', () => {
    assert.equal(extractImageTag(''), null);
    assert.equal(extractImageTag(null), null);
    assert.equal(extractImageTag('<img src="x.png">'), null);
});

test('extractImageTag: основной формат, одинарные кавычки снаружи', () => {
    const tag = `<img data-iig-instruction='{"prompt":"кот на окне","aspect_ratio":"3:4"}' src="[IMG:GEN]">`;
    const found = extractImageTag(`Смотрите! ${tag} Мило.`);
    assert.equal(found.tag, tag);
    assert.deepEqual(found.data, { prompt: 'кот на окне', aspect_ratio: '3:4' });
});

test('extractImageTag: апостроф внутри промпта не обрезает его', () => {
    const tag = `<img data-iig-instruction='{"prompt":"the character's coat, don't crop"}' src="[IMG:GEN]">`;
    const found = extractImageTag(tag);
    assert.equal(found.data.prompt, "the character's coat, don't crop");
    assert.equal(found.tag, tag);
});

test('extractImageTag: запасной формат с двойными кавычками снаружи', () => {
    const tag = `<img data-iig-instruction="{&quot;prompt&quot;:&quot;закат&quot;}" src="[IMG:GEN]">`;
    assert.equal(extractImageTag(tag).data.prompt, 'закат');
});

test('extractImageTag: переэкранированные кавычки (\\\\") снимаются', () => {
    const tag = `<img data-iig-instruction='{${BS}${BS}"prompt${BS}${BS}":${BS}${BS}"лес${BS}${BS}"}' src="[IMG:GEN]">`;
    assert.equal(extractImageTag(tag).data.prompt, 'лес');
});

test('extractImageTag: старый формат [IMG:GEN:{…}] с вложенными скобками', () => {
    const tag = '[IMG:GEN:{"prompt":"море","extra":{"a":1}}]';
    const found = extractImageTag(`до ${tag} после`);
    assert.equal(found.tag, tag);
    assert.equal(found.data.prompt, 'море');
});

test('extractImageTag: сломанный JSON — промпт достаётся регуляркой, иначе берётся всё содержимое', () => {
    const broken = `<img data-iig-instruction='{"prompt":"кот", oops}' src="[IMG:GEN]">`;
    assert.equal(extractImageTag(broken).data.prompt, 'кот');
    const garbage = `<img data-iig-instruction='просто текст-описание' src="[IMG:GEN]">`;
    assert.equal(extractImageTag(garbage).data.prompt, 'просто текст-описание');
});

// ── Общий разбор span-тегов ────────────────────────────────────────────────
test('extractSpanTagJson: находит JSON и границы тега, закрывающий </span> необязателен', () => {
    const withClose = `привет <span data-nova-music='{"tracks":["A"]}'></span> пока`;
    const a = extractSpanTagJson(withClose, 'data-nova-music');
    assert.equal(a.tag, `<span data-nova-music='{"tracks":["A"]}'></span>`);
    assert.equal(a.json, '{"tracks":["A"]}');

    const noClose = `<span data-nova-music='{"tracks":["A"]}'>текст дальше`;
    const b = extractSpanTagJson(noClose, 'data-nova-music');
    assert.equal(b.tag, `<span data-nova-music='{"tracks":["A"]}'>`);
});

test('extractSpanTagJson: нет атрибута, нет { или JSON не закрыт — null', () => {
    assert.equal(extractSpanTagJson('<span class="x">', 'data-nova-music'), null);
    assert.equal(extractSpanTagJson(`<span data-nova-music='[1]'>`, 'data-nova-music'), null);
    assert.equal(extractSpanTagJson(`<span data-nova-music='{"a":1`, 'data-nova-music'), null);
});

test('extractSpanTagJson: апостроф в названии трека не обрывает JSON', () => {
    const src = `<span data-nova-music='{"tracks":["I'm Drowning"]}'></span>`;
    const found = extractSpanTagJson(src, 'data-nova-music');
    assert.deepEqual(parseTagJson(found.json), { tracks: ["I'm Drowning"] });
});

test('extractSpanTagJson: два тега подряд без </span> не склеиваются', () => {
    const src = `<span data-nova-music='{"tracks":["A"]}'><span data-nova-music='{"tracks":["B"]}'>`;
    const found = extractSpanTagJson(src, 'data-nova-music');
    assert.deepEqual(parseTagJson(found.json), { tracks: ['A'] });
});

test('extractSpanTagJson: законная кавычка внутри данных (\\") читается как есть', () => {
    const title = `The Weeknd - ${BS}"Save Your Tears${BS}"`;
    const src = `<span data-nova-music='{"tracks":["${title}"]}'></span>`;
    const found = extractMusicTag(src);
    assert.deepEqual(found.data.tracks, ['The Weeknd - "Save Your Tears"']);
});

test('extractSpanTagJson: переэкранированные границы тега чинятся, source отдаётся нормализованным', () => {
    const src = `<span data-nova-music=${BS}'{${BS}${BS}"tracks${BS}${BS}":[${BS}${BS}"A${BS}${BS}"]}${BS}'></span>`;
    const found = extractSpanTagJson(src, 'data-nova-music');
    assert.ok(found);
    assert.deepEqual(parseTagJson(found.json), { tracks: ['A'] });
    assert.ok(found.source.includes(found.tag));
});

test('parseTagJson: сущности, одинарные кавычки, мусор', () => {
    assert.deepEqual(parseTagJson('{&quot;a&quot;:1}'), { a: 1 });
    assert.deepEqual(parseTagJson("{'a':1}"), { a: 1 });
    assert.equal(parseTagJson('{не json}'), null);
});

// ── Симпатия и музыка ──────────────────────────────────────────────────────
test('extractRelationshipTag: разбирает сдвиг и реакцию, возвращает tag и source', () => {
    const tag = `<span data-nova-relationship='{"affinity_delta":3,"reaction":"улыбнулся"}'></span>`;
    const found = extractRelationshipTag(`Привет! ${tag}`);
    assert.equal(found.tag, tag);
    assert.deepEqual(found.data, { affinity_delta: 3, reaction: 'улыбнулся' });
    assert.ok(found.source.includes('Привет!'));
});
test('extractRelationshipTag: нет тега или битый JSON — null', () => {
    assert.equal(extractRelationshipTag('просто текст'), null);
    assert.equal(extractRelationshipTag(null), null);
    assert.equal(extractRelationshipTag(`<span data-nova-relationship='{"a":'></span>`), null);
});

test('extractMusicTag: треки, плейлист и заметка', () => {
    const tag = `<span data-nova-music='{"tracks":["A","B"],"playlist_name":"Вечер","note":"слушай"}'></span>`;
    const found = extractMusicTag(`держи ${tag}`);
    assert.deepEqual(found.data, { tracks: ['A', 'B'], playlist_name: 'Вечер', note: 'слушай' });
    assert.equal(found.tag, tag);
});
test('extractMusicTag: нет маркера — null', () => {
    assert.equal(extractMusicTag('просто текст'), null);
    assert.equal(extractMusicTag(undefined), null);
});

test('extractAvatarDecisionTag: решение, нет маркера, битый JSON', () => {
    const tag = `<span data-nova-avatar-decision='{"accept":true}'></span>`;
    const found = extractAvatarDecisionTag(`ок ${tag}`);
    assert.deepEqual(found.data, { accept: true });
    assert.equal(found.tag, tag);
    assert.equal(extractAvatarDecisionTag('просто текст'), null);
    assert.equal(extractAvatarDecisionTag(null), null);
    assert.equal(extractAvatarDecisionTag(`<span data-nova-avatar-decision='{"a":'></span>`), null);
});
