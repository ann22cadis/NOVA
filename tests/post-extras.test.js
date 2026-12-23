import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanLines, createPoll, applyPollVotes, pollResults, describePostExtras } from '../lib/post-extras.js';
import { createMarkup } from '../lib/markup.js';
import { NovaPrompts } from '../prompts.js';

test('cleanLines / createPoll: пустые строки отброшены, меньше двух вариантов — null, максимум 4', () => {
    assert.deepEqual(cleanLines([' a  b ', '', null, 'c'], 5), ['a b', 'c']);
    assert.equal(createPoll(['один', ' ']), null);
    assert.deepEqual(createPoll(['да', '', 'нет']), { options: [{ text: 'да', votes: 0 }, { text: 'нет', votes: 0 }] });
    assert.equal(createPoll(['1', '2', '3', '4', '5']).options.length, 4);
});
test('applyPollVotes: верная длина — голоса, иначе нули; мусор чистится', () => {
    const poll = createPoll(['да', 'нет']);
    assert.deepEqual(applyPollVotes(poll, [3, '7']).options.map(o => o.votes), [3, 7]);
    assert.deepEqual(applyPollVotes(poll, [3]).options.map(o => o.votes), [0, 0]);
    assert.deepEqual(applyPollVotes(poll, undefined).options.map(o => o.votes), [0, 0]);
    assert.deepEqual(applyPollVotes(poll, [-5, 'x']).options.map(o => o.votes), [0, 0]);
    assert.equal(applyPollVotes(null, [1]), null);
});
test('pollResults: проценты и лидер; без голосов лидера нет', () => {
    const r = pollResults({ options: [{ text: 'a', votes: 1 }, { text: 'b', votes: 3 }] });
    assert.equal(r.total, 4);
    assert.deepEqual(r.options.map(o => [o.percent, o.leader]), [[25, false], [75, true]]);
    assert.ok(pollResults(createPoll(['a', 'b'])).options.every(o => !o.leader && o.percent === 0));
    assert.deepEqual(pollResults(null), { total: 0, options: [] });
});
test('describePostExtras: опрос и музыка, без вложений — пусто', () => {
    const post = { poll: { options: [{ text: 'a', votes: 1 }, { text: 'b', votes: 1 }] }, musicShare: { tracks: ['X', 'Y'], playlistName: 'Z' } };
    assert.equal(describePostExtras(post), ' (poll: a — 50%, b — 50%) (playlist "Z": X, Y)');
    assert.equal(describePostExtras({ text: 'просто' }), '');
});
test('renderPoll: варианты экранируются, нет опроса — пусто', () => {
    const m = createMarkup({ t: s => s, pluralVotes: n => `${n} гол.` });
    const html = m.renderPoll({ options: [{ text: '<b>', votes: 1 }, { text: 'нет', votes: 0 }] });
    assert.ok(html.includes('&lt;b&gt;') && html.includes('100%') && html.includes('1 гол.'));
    assert.equal(m.renderPoll(undefined), '');
});
test('generateFeed: опрос и музыка попадают в промпт, без вложений промпт обычный', () => {
    const gen = (...a) => NovaPrompts.generateFeed('p', 'c', ...a);
    const withAll = gen('что лучше?', '@me', '', '', false, '', { music: { tracks: ['A "q"'], playlistName: '' }, poll: createPoll(['чай', 'кофе']) });
    assert.ok(withAll.includes('poll_votes') && withAll.includes('чай') && withAll.includes('EXACTLY 2'));
    assert.ok(withAll.includes('attached MUSIC'));
    const musicOnly = gen('', '@me', '', '', false, '', { music: { tracks: ['A'], playlistName: '' } });
    assert.ok(musicOnly.includes('The user just posted'));
    const plain = gen(null, '@me');
    assert.ok(plain.includes('Generate a fresh feed') && !plain.includes('poll_votes'));
});
