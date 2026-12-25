import test from 'node:test';
import assert from 'node:assert/strict';
import { settleImages, chatIdFromFile, moveChatData, dropChatData, pushFeedBackup, syncProfileInFeed } from '../lib/storage.js';
import { resetOwnMessage, countUnanswered, textToRestore, setReaction } from '../lib/dm-extras.js';
import { translateError } from '../lib/ui-dict.js';

test('settleImages: недорисованное становится «Повторить» с сохранённым описанием, готовое не трогаем', () => {
    const post = { imagePending: true, image_prompt: 'a cat', imageQueuePos: 1, replies: [{ imagePending: true, imagePrompt: 'dog', replies: [] }] };
    const command = { sender: 'user', awaitingCommandPhoto: true, imagePending: true, image_prompt: 'я на пляже' };
    const redrawn = { image: 'a.jpg', imagePrompt: 'old', imageRegenerating: true };
    const done = { image: 'b.jpg' };
    assert.equal(settleImages([post, done], [{ messages: [command, redrawn] }]), true);
    assert.deepEqual(post, { imagePrompt: 'a cat', imageFailed: true, replies: [{ imagePrompt: 'dog', imageFailed: true, replies: [] }] });
    assert.deepEqual(command, { sender: 'user', imagePrompt: 'я на пляже', imageFailed: true });
    assert.deepEqual(redrawn, { image: 'a.jpg', imagePrompt: 'old' });
    assert.deepEqual(done, { image: 'b.jpg' });
    assert.equal(settleImages([post, done], [{ messages: [command] }]), false);
});

test('chatIdFromFile: расширение и запрещённые символы убираются, как на сервере', () => {
    assert.equal(chatIdFromFile('Ло - 2026-01-01@1h.jsonl'), 'Ло - 2026-01-01@1h');
    assert.equal(chatIdFromFile('Что: дальше?.jsonl'), 'Что дальше');
    assert.equal(chatIdFromFile(undefined), '');
});

test('moveChatData: лента, копии, отношения и папки переезжают, чужое остаётся', () => {
    const store = { chatFeeds: { a: 1, z: 9 }, chatFeedBackups: { a: 2 }, relationshipsByChat: { a: 3, b: 'пустые по умолчанию' } };
    const folders = [{ chatIds: ['a', 'z'] }, { chatIds: null }];
    assert.equal(moveChatData(store, folders, 'a', 'b'), true);
    assert.deepEqual(store, { chatFeeds: { b: 1, z: 9 }, chatFeedBackups: { b: 2 }, relationshipsByChat: { b: 3 } });
    assert.deepEqual(folders, [{ chatIds: ['b', 'z'] }, { chatIds: null }]);
    assert.equal(moveChatData(store, folders, 'нет такого', 'c'), false);
    assert.equal(moveChatData(store, folders, 'b', 'b'), false);
});

test('dropChatData: убирает только этот чат и отдаёт убранное', () => {
    const store = { chatFeeds: { a: 'лента', b: 1 }, relationshipsByChat: { a: 'отношения' } };
    assert.deepEqual(dropChatData(store, 'a'), ['лента', 'отношения']);
    assert.deepEqual(store, { chatFeeds: { b: 1 }, relationshipsByChat: {} });
    assert.deepEqual(dropChatData(store, 'constructor'), []);
});

test('pushFeedBackup: по умолчанию две копии, старый длинный список подрезается', () => {
    const list = [1, 2, 3, 4, 5].map(n => ({ time: n, postsCount: n, threadsCount: 0 }));
    assert.equal(pushFeedBackup(list, { feedPosts: new Array(5).fill({}), dmThreads: [] }), false);
    assert.deepEqual(list.map(b => b.time), [4, 5]);
});

test('смена ника: реакция, отметка и репост переезжают, второй реакции не появляется', () => {
    const story = { handle: '@user', mentions: [{ handle: '@Law', name: 'Ло' }], repost: { handle: '@law', name: 'Ло' } };
    const m = { sender: 'user', text: 'a', reactions: [{ by: '@law', name: 'Ло', e: '❤️' }, { by: 'user', e: '👍' }], storyReply: { mentions: [{ handle: '@law' }] } };
    assert.equal(syncProfileInFeed([story], [{ handle: '@bepo', messages: [m] }], '@law', { handle: '@heart', name: 'Капитан' }), true);
    assert.deepEqual([story.mentions[0], story.repost, m.storyReply.mentions[0].handle], [{ handle: '@heart', name: 'Капитан' }, { handle: '@heart', name: 'Капитан' }, '@heart']);
    setReaction(m, '@heart', '🔥');
    assert.deepEqual(m.reactions.map(r => [r.by, r.e]), [['user', '👍'], ['@heart', '🔥']]);
});

test('resetOwnMessage: вложения на месте, реакции и отметки сняты, объект тот же', () => {
    const m = { sender: 'user', text: '', musicShare: { tracks: ['a'] }, reactions: [{ by: '@law', e: '❤️' }], noReply: true, chat: { t: 'x' }, isLastInserted: true };
    assert.equal(resetOwnMessage(m), m);
    assert.deepEqual(m, { sender: 'user', text: '', musicShare: { tracks: ['a'] } });
});

test('countUnanswered: до ответа словами или реакцией', () => {
    const mine = { sender: 'user' };
    assert.equal(countUnanswered([mine, { sender: 'npc' }, mine, { ...mine, reactions: [{ by: 'user', e: '❤️' }] }]), 2);
    assert.equal(countUnanswered([mine, { ...mine, reactions: [{ by: '@law', e: '❤️' }] }, mine]), 1);
    assert.equal(countUnanswered([]), 0);
});

test('textToRestore: текст и команда возвращаются в поле, вложения — нет', () => {
    assert.equal(textToRestore([{ text: 'раз' }, { text: 'два' }]), 'раз\nдва');
    assert.equal(textToRestore([{ text: '', awaitingCommandPhoto: true, imagePending: true }, { text: 'подпись' }], '/фото кот'), '/фото кот\nподпись');
    assert.equal(textToRestore([{ text: 'смотри', image: 'a.jpg' }]), null);
    assert.equal(textToRestore([{ text: '', sticker: {} }, { text: 'х' }], '/фото кот'), null);
    assert.equal(textToRestore([{ text: '', transfer: { amount: 5 } }]), null);
    assert.equal(textToRestore([]), null);
});

test('translateError: своя фраза переводится, подробность и чужой текст — как есть', () => {
    assert.equal(translateError('В ответе нет картинки', 'en'), 'No image in the reply');
    assert.equal(translateError('Не выбрана модель у профиля: Мой: 2', 'en'), 'No model selected in profile: Мой: 2');
    assert.equal(translateError('429 Rate limit: retry later', 'en'), '429 Rate limit: retry later');
    assert.equal(translateError('В ответе нет картинки', 'ru'), 'В ответе нет картинки');
});

test('все тексты ошибок в коде есть в словаре', async () => {
    const { readFile, readdir } = await import('node:fs/promises');
    const root = new URL('../', import.meta.url);
    const files = ['index.js', ...(await readdir(new URL('lib/', root))).map(name => `lib/${name}`)];
    const missing = [];
    for (const file of files) {
        const source = await readFile(new URL(file, root), 'utf8');
        for (const [, , raw] of source.matchAll(/new Error\((['"`])((?:(?!\1).)*[а-яё](?:(?!\1).)*)\1\)/gi)) {
            if (raw.startsWith('${t(')) continue; // уже переведено на месте
            const sample = raw.replace(/\$\{[^}]*\}/g, 'X');
            if (translateError(sample, 'en') === sample) missing.push(`${file}: ${raw}`);
        }
    }
    assert.deepEqual(missing, []);
});
