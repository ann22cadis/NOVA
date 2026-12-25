import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStories, groupStories, applyStoryViews, dropExpired, storyRef, describeStory, isReaction, isStoryAlive, STORY_LIFE } from '../lib/stories.js';
import { describeDMMessage, describeEvents } from '../lib/events.js';

const people = { law: { handle: '@law', name: 'Ло' }, kid: { handle: '@kid', name: 'Кид' }, ann: { handle: '@ann', name: 'Энн' } };
const resolveAuthor = h => people[String(h || '').replace('@', '').toLowerCase()] || null;
const env = { clock: 5000, batchId: 1, userHandle: '@ann', resolveAuthor, canPhoto: h => h !== '@kid' };
const L = { storyPhoto: p => `фото: ${p}` };

test('сторис из ответа модели: чужие берём, за игрока и пустые — нет', () => {
    const out = buildStories([
        { author_handle: '@law', text: 'кот <img src=x>', image_prompt: 'a cat', time: '40м' },
        { author_handle: '@ann', text: 'от имени игрока' },
        { author_handle: '@kid', text: '', image_prompt: 'photo not allowed' },
        { author_handle: '@nobody', text: 'x' },
        null,
        { author_handle: '@kid', text: 'дрель', close_friends: true, time: '5д' },
    ], env);
    assert.deepEqual(out.map(s => s.handle), ['@law', '@kid']);
    assert.equal(out[0].text, 'кот');
    assert.equal(out[0].imagePrompt, 'a cat');
    assert.equal(out[0].rpMinutes, 4960);
    assert.equal(out[0].image, undefined);
    assert.equal(out[1].friends, true);
    assert.ok(isStoryAlive(out[1], 5000), 'свежая сторис не может быть уже истёкшей');
    assert.notEqual(out[0].id, out[1].id);
});

test('не массив и больше трёх', () => {
    assert.deepEqual(buildStories(null, env), []);
    assert.equal(buildStories(Array(9).fill({ author_handle: '@law', text: 'a' }), env).length, 3);
});

test('кружки: игрок первый, непросмотренные раньше, внутри по времени', () => {
    const s = (handle, rpMinutes, extra) => ({ id: handle + rpMinutes, handle, name: handle, rpMinutes, ...extra });
    const g = groupStories([
        s('@law', 4900, { seen: true }), s('@kid', 4000, { friends: true }), s('@bepo', 4800), s('@law', 4950, { seen: true }), s('@old', 5000 - STORY_LIFE),
        s('@bepo', 4700, { seen: true }),
    ], 5000, people.ann);
    assert.deepEqual(g.map(x => x.person.handle), ['@ann', '@bepo', '@kid', '@law']);
    assert.equal(g[0].items.length, 0);
    assert.deepEqual(g[1].items.map(x => x.rpMinutes), [4700, 4800]);
    assert.equal(g[2].friends, true);
    assert.equal(g[3].seen, true);
});

test('истёкшие: с картинкой остаются для галереи', () => {
    const old = { rpMinutes: 0, image: 'a.jpg' };
    assert.deepEqual(dropExpired([old, { rpMinutes: 0, text: 'x' }, { rpMinutes: 4999 }], 5000), [old, { rpMinutes: 4999 }]);
});

test('просмотры сторис игрока: без повторов, ответы отдельно, подпись к своему фото', () => {
    const own = [{ id: 'a', userPhoto: true, viewers: [{ handle: '@kid', name: 'Кид' }] }];
    const replies = applyStoryViews(own, [
        { story: 1, caption: 'a tower', viewers: [{ handle: '@kid', note: 'дважды' }, '@law', { handle: '@ann' }], replies: [{ author_handle: '@law', text: 'Иди спать.' }] },
        { story: 7, viewers: ['@law'] },
    ], { resolveAuthor, userHandle: '@ann' });
    assert.deepEqual(own[0].viewers, [{ handle: '@kid', name: 'Кид', note: 'дважды' }, { handle: '@law', name: 'Ло', replied: true }]);
    assert.equal(own[0].imagePrompt, 'a tower');
    assert.equal(replies.length, 1);
    assert.equal(replies[0].text, 'Иди спать.');
    assert.equal(replies[0].story, own[0]);
    assert.deepEqual(applyStoryViews(own, [{ story: 1, replies: [{ author_handle: '@law', text: 'Ещё раз.' }] }], { resolveAuthor, userHandle: '@ann' }), [], 'на ту же сторис второй раз не отвечают');
});

test('снимок и описание', () => {
    const ref = storyRef({ id: 'a', text: 'кот', bg: '#111', image: 'f.jpg', thumbnail: 't.jpg', imagePrompt: 'a  cat', viewers: [] });
    assert.deepEqual(ref, { id: 'a', text: 'кот', bg: '#111', thumbnail: 't.jpg', imagePrompt: 'a  cat' });
    assert.equal(describeStory(ref, L), '«кот», фото: a cat');
    assert.equal(describeStory({ text: 'просто текст' }, L), '«просто текст»');
});

test('реакция — ровно одна эмодзи', () => {
    for (const e of ['❤️', '😂', '👏', '👏🏽']) assert.ok(isReaction(e), e);
    for (const e of ['', 'ок', '😂😂', '1']) assert.ok(!isReaction(e), e);
});

const RP = { code: 'ru', locale: 'ru-RU', playerWord: 'Игрок', chat: {
    units: { justNow: 'только что', minute: 'м', hour: 'ч', day: 'д', week: 'нед' }, ago: a => `${a} назад`,
    storyPhoto: p => `фото: ${p}`, storyReply: w => `[ответ на сторис: ${w}]`, storyFrom: (w, f) => `${w}, сторис${f ? ' для своих' : ''}`,
} };

test('модель видит, на какую сторис ответили', () => {
    const msg = { sender: 'user', text: '😂', storyReply: { text: 'кот', imagePrompt: 'a cat' } };
    assert.equal(describeDMMessage(msg, { L: RP }), '[ответ на сторис: «кот», фото: a cat] 😂');
});

test('сторис попадают в память вместе с лентой', () => {
    const { feed, legend } = describeEvents({ posts: [], threads: [], stories: [{ handle: '@law', name: 'Ло', text: 'кот', friends: true }] },
        { L: RP, profiles: [], describePostAge: () => '2ч', describeDMMessage: () => '' });
    assert.equal(feed, '2ч назад · Ло (@law), сторис для своих: «кот»');
    assert.match(legend, /@law — Ло/);
});
