import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { REACTIONS, EMOJI_STYLES, toReaction, emojiStyle, quickReaction, renderEmoji, setReaction, ownReaction, applyModelReactions, renderReactions, splitVoiceMark, voiceSeconds, voiceBars, renderTranscript, renderVoice } from '../lib/dm-extras.js';
import { describeDMMessage } from '../lib/events.js';
import { reconcileSms } from '../lib/chat-sms.js';
import { buildStories, applyStoryViews, repostRef, describeStory } from '../lib/stories.js';
import { NovaPrompts } from '../prompts.js';

const t = s => s;
const L = NovaPrompts.rp();
const describe = m => describeDMMessage(m, { L, getDMTheme: () => ({}), formatMoney: String });

test('реакция от модели: похожие приводятся к своим, прочее отбрасывается', () => {
    for (const e of REACTIONS) assert.equal(toReaction(e), e);
    assert.equal(toReaction('❤'), '❤️');
    assert.equal(toReaction('👍🏽'), '👍');
    assert.equal(toReaction('😭'), '😢');
    for (const bad of ['', null, 'ok', '😂😂', '🍕', '<img src=x>']) assert.equal(toReaction(bad), null);
});

test('стили: у каждого нарисованного есть все файлы, незнакомый — Google', () => {
    for (const style of Object.keys(EMOJI_STYLES)) {
        for (const e of REACTIONS) {
            const src = renderEmoji(e, style, 'assets/emoji').match(/src="([^"]+)"/)?.[1];
            if (style === 'native') assert.equal(src, undefined);
            else assert.ok(fs.statSync(new URL(`../${src}`, import.meta.url)).size > 100, src);
        }
    }
    assert.equal(emojiStyle(undefined), 'google');
    assert.equal(emojiStyle('toString'), 'google');
    assert.equal(renderEmoji('👏', 'google', 'x'), '<span class="nova-emoji">👏</span>');
});

test('быстрая реакция: по умолчанию сердце, пустая строка — выключена', () => {
    assert.equal(quickReaction(undefined), '❤️');
    assert.equal(quickReaction(''), '');
    assert.equal(quickReaction('🔥'), '🔥');
});

test('одна реакция от каждого, повтор снимает', () => {
    const m = {};
    setReaction(m, 'user', '❤️', { toggle: true });
    setReaction(m, '@law', '😮', { name: 'Ло' });
    setReaction(m, 'user', '🔥', { toggle: true });
    assert.equal(ownReaction(m), '🔥');
    assert.equal(m.reactions.length, 2);
    setReaction(m, 'user', '🔥', { toggle: true });
    setReaction(m, 'LAW', null);
    assert.equal('reactions' in m, false);
});

test('реакции модели ложатся на последнее сообщение игрока', () => {
    const messages = [{ sender: 'user' }, { sender: 'user', text: 'б' }, { sender: 'npc' }];
    const author = h => (h === '@ann' ? null : { handle: h || '@law', name: 'Ло' });
    assert.deepEqual(applyModelReactions(messages, { reaction: '❤' }, author), [{ name: 'Ло', e: '❤️' }]);
    assert.equal(messages[1].reactions.length, 1);
    applyModelReactions(messages, { reactions: [{ sender_handle: '@kid', emoji: '😂' }, { sender_handle: '@ann', emoji: '😂' }, null, { emoji: 'x' }] }, author);
    assert.deepEqual(messages[1].reactions.map(r => r.by), ['@law', '@kid']);
    assert.deepEqual(applyModelReactions([{ sender: 'npc' }], { reaction: '❤️' }, author), []);
});

test('плашки: одинаковые складываются, имена экранируются', () => {
    const html = renderReactions({ reactions: [{ by: '@a', name: '<b>', e: '😂' }, { by: 'user', e: '😂' }, { by: '@c', e: '"x' }] }, { emoji: e => e, youWord: 'Вы' });
    assert.equal(html.match(/<button/g).length, 1);
    assert.match(html, /mine/);
    assert.match(html, /<span>2<\/span>/);
    assert.ok(!html.includes('<b>'));
    assert.equal(renderReactions({}, {}), '');
});

test('голосовое: длина, дорожка и расшифровка', () => {
    const text = '*вздох* Он не мой <b>кот</b>.';
    assert.ok(voiceSeconds(text) >= 2 && voiceSeconds(text) < voiceSeconds(text.repeat(5)));
    assert.deepEqual(voiceBars(text), voiceBars(text));
    assert.ok(voiceBars(text).every(h => h >= 18 && h <= 100));
    assert.match(renderTranscript(text), /^<em>вздох<\/em> Он не мой &lt;b&gt;/);
    assert.match(renderTranscript(text, true), /<em><span/);
    assert.ok(!renderVoice({ text, sender: 'npc' }, { t }).includes('Он не мой'), 'до расшифровки текста на экране нет');
    assert.ok(renderVoice({ text, sender: 'npc' }, { t, open: true }).includes('Он не мой'));
});

test('модель видит голосовое и реакции', () => {
    assert.equal(describe({ text: 'спи', voice: true, sender: 'npc' }), '[голосовое сообщение] спи');
    assert.equal(describe({ text: 'спи', reactions: [{ by: 'user', e: '❤️' }, { by: '@law', e: '😮' }] }), 'спи [реакции: игрок ❤️, @law 😮]');
    const block = NovaPrompts.messageExtrasBlock(REACTIONS, true);
    assert.match(block, /"reactions": \[/);
    assert.ok(!block.includes('undefined'));
});

test('голосовое из чата ролевой узнаётся по пометке', () => {
    assert.deepEqual(splitVoiceMark('[голосовое сообщение] спи'), { text: 'спи', voice: true });
    assert.deepEqual(splitVoiceMark('[Voice message]: hi'), { text: 'hi', voice: true });
    assert.deepEqual(splitVoiceMark('голосовое потом'), { text: 'голосовое потом', voice: false });
    const env = { userNames: ['Ann'], profiles: [{ handle: '@law', name: 'Law' }] };
    const threads = [];
    const chat = [{ send_date: '1', mes: '[SMS Law → Ann] [голосовое сообщение] спи' }];
    reconcileSms({ chat, threads, env, allowAdd: true });
    const [message] = threads[0].messages;
    assert.deepEqual([message.text, message.voice], ['спи', true]);
    chat[0].mes = '[SMS Law → Ann] [голосовое сообщение] ложись';
    reconcileSms({ chat, threads, env, allowAdd: true });
    assert.deepEqual([threads[0].messages[0].text, threads[0].messages[0].voice, threads[0].messages.length], ['ложись', true, 1]);
});

test('отметка в сторис: не больше одной за раз, отмеченный игроком точно видел', () => {
    const people = { law: { handle: '@law', name: 'Ло' }, kid: { handle: '@kid', name: 'Кид' } };
    const resolveAuthor = h => people[String(h || '').replace('@', '')] || null;
    const env = { clock: 100, batchId: 1, userHandle: '@ann', resolveAuthor, canPhoto: () => true };
    const out = buildStories([{ author_handle: '@law', text: 'a', mentions_user: true }, { author_handle: '@kid', text: 'b', mentions_user: true }], env);
    assert.deepEqual(out.map(s => !!s.mention), [true, false]);
    assert.match(describe({ text: '', sender: 'npc', storyMention: { id: 'x', text: 'кот' } }), /^\[отметка игрока в сторис: «кот»\]$/);

    const own = [{ id: '1', text: 'мой', mentions: [{ handle: '@law', name: 'Ло' }], repost: repostRef({ name: 'Ло', handle: '@law', text: 'кот', bg: '#111', image: '/i.jpg' }) }];
    applyStoryViews(own, [], env);
    applyStoryViews(own, [], env);
    assert.deepEqual(own[0].viewers, [{ handle: '@law', name: 'Ло' }]);
    assert.equal(own[0].repost.thumbnail, '/i.jpg');
    assert.equal(describeStory(own[0], L.chat), '«мой», репост сторис @law («кот», фото), отмечены: @law');
});
