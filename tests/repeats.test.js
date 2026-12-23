import test from 'node:test';
import assert from 'node:assert/strict';
import { findWornPhrases, describeWornPhrases, flattenPosts } from '../lib/repeats.js';

test('findWornPhrases: ловит коронные слова и фразы, а не обычную речь', () => {
    const worn = findWornPhrases([
        'Технически, это сезонный рост', 'Технически, чай остывает за час', 'Технически, ты не прав', 'Не знаю, если честно',
    ]).map(w => w.phrase);
    assert.deepEqual(worn, ['технически']);
    assert.deepEqual(findWornPhrases(['Я буквально кричу от счастья', 'ОН СОФТ, Я БУКВАЛЬНО КРИЧУ!']), [{ phrase: 'я буквально кричу', count: 2 }]);
    assert.equal(findWornPhrases(['Я не доживу до завтра', 'Ой, я не доживу до завтра!']).length, 1);
    assert.deepEqual(findWornPhrases(['сегодня дождь', 'сегодня пары', 'сегодня сплю']), []);
    assert.deepEqual(findWornPhrases(['ну и что', 'ну и ладно', 'ну и всё', '']), []);
});

test('describeWornPhrases: по авторам, имена не считаются', () => {
    const text = 'Трафальгар опять опоздал';
    const entries = ['раз', 'два', 'три'].map(w => ({ author: '@Ann', text: `Трафальгар ${w}` }));
    assert.equal(describeWornPhrases(entries, ['Трафальгар Ло']), '');
    assert.equal(describeWornPhrases([{ author: '@a', text }, { author: '@b', text }]), '');
    assert.equal(describeWornPhrases([{ author: '@a', text }, { author: 'A', text }]), '@a: "трафальгар опять опоздал" ×2');
});

test('flattenPosts: посты с вложенными ответами', () => {
    assert.deepEqual(flattenPosts([{ handle: '@a', text: '1', replies: [{ handle: '@b', text: '2', replies: [{ author_handle: '@c', text: '3' }] }] }, null]).map(x => x.author + x.text), ['@a1', '@b2', '@c3']);
    assert.deepEqual(flattenPosts(undefined), []);
});
