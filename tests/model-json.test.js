import test from 'node:test';
import assert from 'node:assert/strict';
import {
    repairTruncatedJson, escapeRegex, escapeNestedTagQuotes, fixInvalidEscapes,
    getReasoningTagPairs, stripReasoningBlocks, parseJSONFromText,
} from '../lib/model-json.js';

const ctxWith = (nova = {}, extra = {}) => ({ extensionSettings: { NOVA: nova }, ...extra });
const mute = fn => { const w = console.warn, e = console.error; console.warn = console.error = () => {}; try { return fn(); } finally { console.warn = w; console.error = e; } };
const BS = '\\'; // один обратный слэш

test('escapeRegex: спецсимволы экранируются', () => {
    assert.equal(escapeRegex('a.b*c(d)'), `a${BS}.b${BS}*c${BS}(d${BS})`);
    assert.ok(new RegExp(escapeRegex('<think>[x]')).test('<think>[x]'));
});

test('fixInvalidEscapes: лишний backslash перед апострофом убирается', () => {
    assert.equal(fixInvalidEscapes(`I${BS}'m`), "I'm");
    assert.equal(JSON.parse(fixInvalidEscapes(`{"t":"I${BS}'m"}`)).t, "I'm");
});
test('fixInvalidEscapes: валидные escape и пара \\\\ с апострофом остаются', () => {
    const valid = `${BS}"a${BS}n${BS}${BS}`;
    assert.equal(fixInvalidEscapes(valid), valid);
    const pair = `a${BS}${BS}'b`;
    assert.equal(fixInvalidEscapes(pair), pair);
});

test('escapeNestedTagQuotes: кавычки внутри тега в одинарных скобках экранируются', () => {
    const raw = `{"text":"<i data-x='{"a":"b"}'>"}`;
    assert.deepEqual(JSON.parse(escapeNestedTagQuotes(raw)), { text: `<i data-x='{"a":"b"}'>` });
});

test('repairTruncatedJson: целый JSON и без скобок — null', () => {
    assert.equal(repairTruncatedJson('{"a":1}'), null);
    assert.equal(repairTruncatedJson('просто текст'), null);
});
test('repairTruncatedJson: режет до последнего целого элемента и закрывает скобки', () => {
    const fixed = repairTruncatedJson('{"posts":[{"t":"раз"},{"t":"два"},{"t":"тр');
    assert.deepEqual(JSON.parse(fixed), { posts: [{ t: 'раз' }, { t: 'два' }] });
});
test('repairTruncatedJson: обрыв до первого целого элемента — null', () => {
    assert.equal(repairTruncatedJson('{"posts":[{"t":"р'), null);
});

test('getReasoningTagPairs: из Таверны → общие, без дублей', () => {
    const pairs = getReasoningTagPairs(ctxWith({}, { powerUserSettings: { reasoning: { prefix: '<думаю>', suffix: '</думаю>' } } }));
    assert.deepEqual(pairs[0], ['<думаю>', '</думаю>']);
    assert.equal(pairs.filter(([p]) => p.toLowerCase() === '<think>').length, 1);
    assert.ok(pairs.some(([p]) => p === '<reasoning>'));
});
test('getReasoningTagPairs: пара без суффикса игнорируется', () => {
    const pairs = getReasoningTagPairs(ctxWith({}, { powerUserSettings: { reasoning: { prefix: '<x>', suffix: '' } } }));
    assert.ok(!pairs.some(([p]) => p === '<x>'));
});

test('stripReasoningBlocks: вырезает закрытые блоки', () => {
    assert.equal(stripReasoningBlocks('<think>хм</think>{"a":1}', ctxWith({})), '{"a":1}');
    assert.equal(stripReasoningBlocks('<THINKING>x</THINKING> ответ', ctxWith({})), 'ответ');
});
test('stripReasoningBlocks: осиротевший закрывающий тег (префилл) — всё до него долой', () => {
    assert.equal(stripReasoningBlocks('размышления</think>{"a":1}', ctxWith({})), '{"a":1}');
});
test('stripReasoningBlocks: незакрытый блок отбрасывается', () => {
    mute(() => assert.equal(stripReasoningBlocks('{"a":1}<think>оборвалось', ctxWith({})), '{"a":1}'));
});
test('stripReasoningBlocks: старая сохранённая настройка больше не выключает вырезание', () => {
    assert.equal(stripReasoningBlocks('<think>x</think>y', ctxWith({ reasoning_auto_parse: false })), 'y');
});

test('parseJSONFromText: чистый JSON, блок кода, текст вокруг, висящие запятые', () => {
    assert.deepEqual(parseJSONFromText('{"a":1}'), { a: 1 });
    assert.deepEqual(parseJSONFromText('Вот:\n```json\n{"a":[1,2,],}\n```\nготово'), { a: [1, 2] });
    assert.deepEqual(parseJSONFromText('Ответ: {"a":{"b":2}} — всё.'), { a: { b: 2 } });
    assert.deepEqual(parseJSONFromText({ choices: [{ message: { content: '{"z":1}' } }] }), { z: 1 });
});
test('parseJSONFromText: рассуждения и неверный escape не мешают', () => {
    const text = `<think>{"черновик":1}</think>{"t":"I${BS}'m"}`;
    assert.deepEqual(parseJSONFromText(text, { ctx: ctxWith({}) }), { t: "I'm" });
});
test('parseJSONFromText: мусор и пустое — null', () => {
    mute(() => {
        assert.equal(parseJSONFromText('не json'), null);
        assert.equal(parseJSONFromText(''), null);
        assert.equal(parseJSONFromText(null), null);
    });
});
test('parseJSONFromText: оборванный ответ чинится и зовёт onTruncated', () => {
    let called = 0;
    const out = mute(() => parseJSONFromText('{"posts":[{"t":"раз"},{"t":"дв', { onTruncated: () => { called++; } }));
    assert.deepEqual(out, { posts: [{ t: 'раз' }] });
    assert.equal(called, 1);
});
