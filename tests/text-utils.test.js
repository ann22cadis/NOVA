import test from 'node:test';
import assert from 'node:assert/strict';
import {
    normalizeReference, tokenizeForMatch, keywordMatches, parseRelativeTime, formatRelativeTime,
    RELATIVE_TIME_UNITS_RU, RELATIVE_TIME_UNITS_EN, pluralForms, splitMultiSpeakerText,
    stripInlineSenderPrefix, resolveTransferCurrency, formatMoney,
} from '../lib/text-utils.js';

const CURRENCIES = [{ code: 'USD', symbol: '$' }, { code: 'RUB', symbol: '₽' }, { code: 'JPY', symbol: '¥' }];

test('normalizeReference: пустое и мусор дают полный слот', () => {
    for (const raw of [null, undefined, 5, 'x']) {
        const r = normalizeReference(raw);
        assert.match(r.id, /^ref_/);
        assert.deepEqual([r.name, r.image, r.handles, r.keywords, r.mode, r.label, r.archived], ['', '', [], [], 'auto', false, false]);
    }
});
test('normalizeReference: хэндлы нормализуются, ключевые слова из строки и из массива, флаги строгие', () => {
    const r = normalizeReference({ id: 'a', name: ' Анна ', image: 'p.png', handles: ['@Anna', ' ', '@@Bob'], keywords: ' анна, ,Аня ', mode: 'always', label: true, archived: true });
    assert.equal(r.id, 'a');
    assert.equal(r.name, 'Анна');
    assert.deepEqual(r.handles, ['anna', 'bob']);
    assert.deepEqual(r.keywords, ['анна', 'Аня']);
    assert.deepEqual([r.mode, r.label, r.archived], ['always', true, true]);
    assert.deepEqual(normalizeReference({ keywords: [' а ', '', 5] }).keywords, ['а', '5']);
    assert.equal(normalizeReference({ mode: 'weird', label: 'yes', archived: 1 }).mode, 'auto');
    assert.equal(normalizeReference({ label: 'yes' }).label, false);
});

test('tokenizeForMatch: слова, кириллица не рвётся, регистр и знаки', () => {
    assert.deepEqual(tokenizeForMatch('Нанами Кенто, selfie-2024!'), ['нанами', 'кенто', 'selfie', '2024']);
    assert.deepEqual(tokenizeForMatch(null), []);
});
test('keywordMatches: только целое слово и подряд идущие слова', () => {
    const t = s => tokenizeForMatch(s);
    assert.equal(keywordMatches('ann', t('a banner and announcement')), false);
    assert.equal(keywordMatches('ann', t('Ann smiles')), true);
    assert.equal(keywordMatches('кот', t('тот, который сидит')), false);
    assert.equal(keywordMatches('кот', t('рыжий КОТ на окне')), true);
    assert.equal(keywordMatches('нанами кенто', t('нанами сказал кенто')), false);
    assert.equal(keywordMatches('нанами кенто', t('это Нанами Кенто у окна')), true);
    assert.equal(keywordMatches('', t('что угодно')), false);
    assert.equal(keywordMatches('слово', []), false);
});

test('parseRelativeTime: минуты, часы, дни, латиница, мусор', () => {
    assert.equal(parseRelativeTime('15м'), 15);
    assert.equal(parseRelativeTime('15 m'), 15);
    assert.equal(parseRelativeTime('2ч'), 120);
    assert.equal(parseRelativeTime('3h'), 180);
    assert.equal(parseRelativeTime('3д'), 3 * 24 * 60);
    assert.equal(parseRelativeTime('1d'), 1440);
    assert.equal(parseRelativeTime('вчера'), 0);
    assert.equal(parseRelativeTime(null), 0);
});
test('formatRelativeTime: границы и единицы двух языков', () => {
    const ru = RELATIVE_TIME_UNITS_RU, en = RELATIVE_TIME_UNITS_EN;
    assert.equal(formatRelativeTime(0, ru), 'только что');
    assert.equal(formatRelativeTime(0.4, ru), 'только что');
    assert.equal(formatRelativeTime(-5, ru), 'только что');
    assert.equal(formatRelativeTime(59, ru), '59м');
    assert.equal(formatRelativeTime(60, ru), '1ч');
    assert.equal(formatRelativeTime(23 * 60 + 59, ru), '23ч');
    assert.equal(formatRelativeTime(24 * 60, ru), '1д');
    assert.equal(formatRelativeTime(6 * 24 * 60, ru), '6д');
    assert.equal(formatRelativeTime(7 * 24 * 60, ru), '1нед');
    assert.equal(formatRelativeTime(15 * 24 * 60, en), '2w');
    assert.equal(formatRelativeTime(0, en), 'just now');
});

test('pluralForms: русские три формы, исключения 11–14, английские две', () => {
    const forms = { ru: ['пост', 'поста', 'постов'], en: ['post', 'posts'] };
    const ru = n => pluralForms(n, forms, 'ru');
    assert.equal(ru(1), '1 пост');
    assert.equal(ru(2), '2 поста');
    assert.equal(ru(4), '4 поста');
    assert.equal(ru(5), '5 постов');
    assert.equal(ru(11), '11 постов');
    assert.equal(ru(14), '14 постов');
    assert.equal(ru(21), '21 пост');
    assert.equal(ru(22), '22 поста');
    assert.equal(ru(100), '100 постов');
    assert.equal(ru(111), '111 постов');
    assert.equal(ru(0), '0 постов');
    assert.equal(pluralForms(1, forms, 'en'), '1 post');
    assert.equal(pluralForms(2, forms, 'en'), '2 posts');
    assert.equal(pluralForms(0, forms, 'en'), '0 posts');
});

test('splitMultiSpeakerText: перепалка режется на реплики по маркерам', () => {
    assert.deepEqual(splitMultiSpeakerText('привет. [@kid]: ответ. [@fogel]: ещё'), [
        { handle: null, text: 'привет.' },
        { handle: '@kid', text: 'ответ.' },
        { handle: '@fogel', text: 'ещё' },
    ]);
    assert.deepEqual(splitMultiSpeakerText('[@a]: раз'), [{ handle: '@a', text: 'раз' }]);
    assert.deepEqual(splitMultiSpeakerText('просто текст'), [{ handle: null, text: 'просто текст' }]);
    assert.deepEqual(splitMultiSpeakerText('   '), []);
    assert.deepEqual(splitMultiSpeakerText(null), []);
});

test('stripInlineSenderPrefix: служебные префиксы снимаются, обычный текст нет', () => {
    assert.equal(stripInlineSenderPrefix('[@anna]: привет'), 'привет');
    assert.equal(stripInlineSenderPrefix('[anna]: привет'), 'привет');
    assert.equal(stripInlineSenderPrefix('@anna: привет', '@anna'), 'привет');
    assert.equal(stripInlineSenderPrefix('Anna: привет', 'anna'), 'привет');
    assert.equal(stripInlineSenderPrefix('Anna: привет', ''), 'Anna: привет');
    assert.equal(stripInlineSenderPrefix('  без префикса  '), 'без префикса');
    assert.equal(stripInlineSenderPrefix('a.b: x', 'a.b'), 'x');
    assert.equal(stripInlineSenderPrefix(null), '');
});

test('resolveTransferCurrency: валидный код, из истории, по умолчанию', () => {
    const thread = { messages: [{ transfer: { currency: 'RUB' } }, { text: 'привет' }] };
    assert.equal(resolveTransferCurrency(' jpy ', thread, CURRENCIES, 'USD'), 'JPY');
    assert.equal(resolveTransferCurrency('', thread, CURRENCIES, 'USD'), 'RUB');
    assert.equal(resolveTransferCurrency('ZZZ', thread, CURRENCIES, 'USD'), 'RUB');
    assert.equal(resolveTransferCurrency('', { messages: [{ transfer: { currency: 'ZZZ' } }] }, CURRENCIES, 'USD'), 'USD');
    assert.equal(resolveTransferCurrency(null, null, CURRENCIES, 'USD'), 'USD');
});

test('formatMoney: округление, минус и мусор → 0, символ валюты', () => {
    assert.equal(formatMoney(1234.6, 'USD', 'en-US', CURRENCIES), '1,235 $');
    assert.equal(formatMoney(-50, 'USD', 'en-US', CURRENCIES), '0 $');
    assert.equal(formatMoney('мусор', 'RUB', 'en-US', CURRENCIES), '0 ₽');
    assert.equal(formatMoney(10, 'XXX', 'en-US', CURRENCIES), '10 XXX');
});

import { pickReferences } from '../lib/text-utils.js';
const REFS = [
    { id: 'a', mode: 'auto', keywords: ['нанами'] },
    { id: 'b', mode: 'always', keywords: [] },
    { id: 'c', mode: 'auto', keywords: ['годжо', 'я'] },
];
test('pickReferences: «всегда» первыми, затем по названным; слова короче 2 не считаются; лимит режет хвост', () => {
    assert.deepEqual(pickReferences(REFS, 'селфи, Нанами спит', 5).map(r => r.id), ['b', 'a']);
    assert.deepEqual(pickReferences(REFS, 'я и Годжо', 5).map(r => r.id), ['b', 'c']);
    assert.deepEqual(pickReferences(REFS, 'Нанами и Годжо', 2).map(r => r.id), ['b', 'a']);
    assert.deepEqual(pickReferences(REFS, '', 5).map(r => r.id), ['b']);
    assert.deepEqual(pickReferences([], 'x', 5), []);
});
