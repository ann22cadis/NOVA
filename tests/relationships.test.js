import test from 'node:test';
import assert from 'node:assert/strict';
import { createRelationshipBuckets, bucketForAffinity, formatAffinity, isNearDuplicateReaction, ensureRelationshipSettings, ensureRelationshipRecord, parseRelationshipData, applyRelationshipUpdate, revertRelationshipEntry, renameRelationship } from '../lib/relationships.js';

const make = (light = false) => createRelationshipBuckets({ t: s => s, isLightTheme: () => light });

test('bucketForAffinity: пороги ступеней и края шкалы', () => {
    const b = make();
    const label = a => bucketForAffinity(b, a).label;
    assert.equal(label(-10), 'Враждебность');
    assert.equal(label(0), 'Враждебность');
    assert.equal(label(19.9), 'Враждебность');
    assert.equal(label(20), 'Неприязнь');
    assert.equal(label(50), 'Нейтралитет');
    assert.equal(label(60), 'Приятели');
    assert.equal(label(80), 'Друзья');
    assert.equal(label(94), 'Друзья');
    assert.equal(label(95), 'Близкие друзья');
    assert.equal(label(100), 'Близкие друзья');
});

test('createRelationshipBuckets: цвет читает тему в момент обращения, подпись — перевод', () => {
    let light = false;
    const b = createRelationshipBuckets({ t: s => s.toUpperCase(), isLightTheme: () => light });
    assert.equal(b[0].color, '#e0888f');
    light = true;
    assert.equal(b[0].color, '#c2414b');
    assert.equal(b[0].label, 'ВРАЖДЕБНОСТЬ');
});

test('formatAffinity: один знак, запятая, пусто → 0', () => {
    assert.equal(formatAffinity(67.3), '67,3');
    assert.equal(formatAffinity(67.30000000000001), '67,3');
    assert.equal(formatAffinity(50), '50');
    assert.equal(formatAffinity(null), '0');
    assert.equal(formatAffinity(undefined), '0');
});

test('isNearDuplicateReaction: почти одинаковые — да, разные и пустые — нет', () => {
    assert.equal(isNearDuplicateReaction('Он улыбнулся и кивнул ей', 'Он улыбнулся и кивнул ей снова'), true);
    assert.equal(isNearDuplicateReaction('Он злится на неё', 'Она рада видеть его'), false);
    assert.equal(isNearDuplicateReaction('Привет!', 'привет'), true);
    assert.equal(isNearDuplicateReaction('Привет', 'Пока'), false);
    assert.equal(isNearDuplicateReaction('', 'что-то'), false);
    assert.equal(isNearDuplicateReaction(null, null), false);
});

const DEFAULTS = { tracked: [], data: {}, unreadCount: 0 };

test('renameRelationship: слежение и история переезжают, чужую историю не затирает', () => {
    const rel = { tracked: ['ann', 'law'], data: { law: { affinity: 72, reactions: [{ id: 1 }] } } };
    assert.equal(renameRelationship(rel, 'law', 'heart'), true);
    assert.deepEqual(rel, { tracked: ['ann', 'heart'], data: { heart: { affinity: 72, reactions: [{ id: 1 }] } } });
    assert.equal(renameRelationship(rel, 'ann', 'heart'), false);
    assert.equal(renameRelationship(rel, 'heart', ''), false);
    assert.equal(renameRelationship(rel, 'nobody', 'x'), false);
});

test('ensureRelationshipSettings: создаёт пустой блок для чата, не делит один объект между чатами', () => {
    const store = {};
    const a = ensureRelationshipSettings(store, 'chatA', DEFAULTS);
    const b = ensureRelationshipSettings(store, 'chatB', DEFAULTS);
    assert.deepEqual(a, DEFAULTS);
    assert.notEqual(a, b);
    assert.notEqual(a.tracked, DEFAULTS.tracked);
    assert.equal(ensureRelationshipSettings(store, 'chatA', DEFAULTS), a);
});
test('ensureRelationshipSettings: старый общий блок переезжает в открытый чат один раз', () => {
    const store = { relationships: { tracked: ['anna'], data: { anna: { affinity: 70 } } } };
    const rel = ensureRelationshipSettings(store, 'chatA', DEFAULTS);
    assert.deepEqual(rel.tracked, ['anna']);
    assert.equal('relationships' in store, false);
    const other = ensureRelationshipSettings(store, 'chatB', DEFAULTS);
    assert.deepEqual(other.tracked, []);
});
test('ensureRelationshipSettings: поломанные поля чинятся', () => {
    const store = { relationshipsByChat: { c: { tracked: 'x', data: null, unreadCount: '3' } } };
    const rel = ensureRelationshipSettings(store, 'c', DEFAULTS);
    assert.deepEqual([rel.tracked, rel.data, rel.unreadCount], [[], {}, 0]);
});
test('ensureRelationshipRecord: новая запись — 50, поломанные поля чинятся, свои значения целы', () => {
    const rel = { data: {} };
    assert.deepEqual(ensureRelationshipRecord(rel, 'anna'), { affinity: 50, status: '', reactions: [], tier: 0 });
    rel.data.bob = { affinity: 80, status: 5, reactions: 'x', tier: 'y' };
    assert.deepEqual(ensureRelationshipRecord(rel, 'bob'), { affinity: 80, status: '', reactions: [], tier: 0 });
    rel.data.cat = { affinity: 10, status: 'враги', reactions: [{ text: 'a' }], tier: -2 };
    assert.equal(ensureRelationshipRecord(rel, 'cat').tier, -2);
    assert.equal(ensureRelationshipRecord(rel, 'cat').status, 'враги');
});

test('parseRelationshipData: сдвиг округляется и режется до ±10, оценка 0–100, пусто → null', () => {
    assert.deepEqual(parseRelationshipData({ affinity_delta: 0.30000000004, reaction: ' ок ' }), { delta: 0.3, reaction: 'ок', status: '', estimate: null });
    assert.equal(parseRelationshipData({ affinity_delta: 99 }).delta, 10);
    assert.equal(parseRelationshipData({ affinity_delta: -99 }).delta, -10);
    assert.equal(parseRelationshipData({ affinity_delta: 'x', status: 'друзья' }).delta, 0);
    assert.equal(parseRelationshipData({ affinity_estimate: 150 }).estimate, 100);
    assert.equal(parseRelationshipData({ affinity_estimate: '62.6' }).estimate, 63);
    assert.equal(parseRelationshipData({ affinity_estimate: '' }), null);
    assert.equal(parseRelationshipData({}), null);
    assert.equal(parseRelationshipData(null), null);
    assert.equal(parseRelationshipData({ affinity_delta: 0, reaction: '  ' }), null);
});

const newRec = () => ({ affinity: 50, status: '', reactions: [], tier: 0 });
const OPTS = { now: 1000, rand: () => 0.5 };

test('applyRelationshipUpdate: сдвиг и реакция пишутся с состоянием «до», id детерминирован опциями', () => {
    const rec = newRec();
    const res = applyRelationshipUpdate(rec, { delta: 5, reaction: 'улыбнулся', status: 'теплее', estimate: null }, OPTS);
    assert.equal(rec.affinity, 55);
    assert.equal(rec.status, 'теплее');
    assert.equal(res.tierChange, null);
    assert.match(res.eventId, /^relev_1000_/);
    assert.deepEqual(rec.reactions[0], { id: res.eventId, text: 'улыбнулся', delta: 5, prevAffinity: 50, prevTier: 0, time: 1000 });
});
test('applyRelationshipUpdate: первая оценка становится стартом, повторная — нет', () => {
    const rec = newRec();
    applyRelationshipUpdate(rec, { delta: 2, reaction: 'давние друзья', status: '', estimate: 80 }, OPTS);
    assert.equal(rec.affinity, 82);
    applyRelationshipUpdate(rec, { delta: 1, reaction: 'совсем другое событие', status: '', estimate: 10 }, OPTS);
    assert.equal(rec.affinity, 83);
});
test('applyRelationshipUpdate: клэмп 0–100, уровень растёт на потолке и падает на дне', () => {
    const top = { affinity: 100, status: '', reactions: [{ id: 'x', text: 'прошлое' }], tier: 0 };
    assert.equal(applyRelationshipUpdate(top, { delta: 2, reaction: '', status: '', estimate: null }, OPTS).tierChange, 'up');
    assert.deepEqual([top.affinity, top.tier], [100, 1]);
    const bottom = { affinity: 0, status: '', reactions: [{ id: 'x', text: 'прошлое' }], tier: 0 };
    assert.equal(applyRelationshipUpdate(bottom, { delta: -3, reaction: '', status: '', estimate: null }, OPTS).tierChange, 'down');
    assert.deepEqual([bottom.affinity, bottom.tier], [0, -1]);
    const mid = newRec();
    assert.equal(applyRelationshipUpdate(mid, { delta: 60, reaction: 'r', status: '', estimate: null }, OPTS).tierChange, null);
    assert.equal(mid.affinity, 100);
});
test('applyRelationshipUpdate: повтор реакции — сдвиг есть, текст пустой; без причин событие не создаётся; лимит 50', () => {
    const rec = newRec();
    applyRelationshipUpdate(rec, { delta: 1, reaction: 'Он улыбнулся и кивнул ей', status: '', estimate: null }, OPTS);
    const res = applyRelationshipUpdate(rec, { delta: 1, reaction: 'Он улыбнулся и кивнул ей снова', status: '', estimate: null }, OPTS);
    assert.equal(rec.reactions[0].text, '');
    assert.ok(res.eventId);
    const none = applyRelationshipUpdate(newRec(), { delta: 0, reaction: '', status: 'просто статус', estimate: null }, OPTS);
    assert.equal(none.eventId, null);
    const many = newRec();
    for (let i = 0; i < 60; i++) applyRelationshipUpdate(many, { delta: 0.1, reaction: `уникальное событие номер ${i} разное`, status: '', estimate: null }, OPTS);
    assert.equal(many.reactions.length, 50);
});

test('revertRelationshipEntry: возвращает значение ДО, не вычитает дельту; нет события — false', () => {
    const rec = newRec();
    rec.affinity = 2;
    const { eventId } = applyRelationshipUpdate(rec, { delta: -5, reaction: 'ссора', status: '', estimate: null }, OPTS);
    assert.equal(rec.affinity, 0);
    assert.equal(revertRelationshipEntry(rec, eventId), true);
    assert.equal(rec.affinity, 2);
    assert.equal(rec.reactions.length, 0);
    assert.equal(revertRelationshipEntry(rec, 'нет'), false);
});
test('revertRelationshipEntry: уровень возвращается; старые записи без prevAffinity — вычитание дельты', () => {
    const rec = { affinity: 100, status: '', reactions: [{ id: 'a', text: 'x', delta: 1, prevAffinity: 100, prevTier: 2 }], tier: 3 };
    revertRelationshipEntry(rec, 'a');
    assert.equal(rec.tier, 2);
    const old = { affinity: 60, status: '', reactions: [{ id: 'b', text: 'x', delta: 10 }], tier: 1 };
    revertRelationshipEntry(old, 'b');
    assert.deepEqual([old.affinity, old.tier], [50, 1]);
});
