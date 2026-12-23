import test from 'node:test';
import assert from 'node:assert/strict';
import {
    sanitizeStoredNpc, migrateFolderChatIds, pushFeedBackup, buildProfileLookup, matchProfileFor, slimForStorage,
    applyProfilesToFeed, syncProfileInFeed, findSiblingFeeds,
} from '../lib/storage.js';

test('sanitizeStoredNpc: внешняя аватарка, цвет, разметка в полях', () => {
    const n = { avatar: 'https://x.io/a.png', color: 'url(evil)', name: '<b>Ан</b>', handle: '@an<>na', desc: '<i>d</i>', style: '<s>' };
    sanitizeStoredNpc(n);
    assert.equal(n.avatar, '');
    assert.equal(n.color, '#607d8b');
    assert.ok(!/[<>]/.test(n.name + n.desc + n.style));
    assert.equal(n.handle, '@anna');
    assert.doesNotThrow(() => { sanitizeStoredNpc(null); sanitizeStoredNpc(5); });
});
test('sanitizeStoredNpc: своя аватарка и нормальный цвет остаются', () => {
    const n = { avatar: 'user/images/a.png', color: '#112233' };
    sanitizeStoredNpc(n);
    assert.equal(n.avatar, 'user/images/a.png');
    assert.equal(n.color, '#112233');
});

test('migrateFolderChatIds: один chatId → список, archive_ → пусто, нет → null, готовое не трогаем', () => {
    const f = [{ chatId: 'c1' }, { chatId: 'archive_x' }, {}, { chatIds: ['a'], chatId: 'zzz' }];
    migrateFolderChatIds(f);
    assert.deepEqual(f.map(x => x.chatIds), [['c1'], [], null, ['a']]);
    assert.doesNotThrow(() => migrateFolderChatIds(null));
});

test('pushFeedBackup: добавляет, не дублирует при тех же счётчиках, держит максимум', () => {
    const list = [];
    const entry = { feedPosts: [{ a: 1 }], dmThreads: [] };
    assert.equal(pushFeedBackup(list, entry, 1), true);
    assert.equal(pushFeedBackup(list, entry, 2), false);
    assert.equal(list.length, 1);
    assert.notEqual(list[0].data, entry);
    for (let i = 0; i < 10; i++) pushFeedBackup(list, { feedPosts: new Array(i + 2).fill({}), dmThreads: [] }, 10 + i, 5);
    assert.equal(list.length, 5);
    assert.equal(list[4].postsCount, 11);
});

const profiles = [{ handle: '@Anna', name: 'Анна', avatar: 'A' }, { handle: '@bob', name: 'Боб', avatar: 'B' }];

test('buildProfileLookup / matchProfileFor: хэндл важнее имени, регистр не важен', () => {
    const lk = buildProfileLookup(profiles);
    assert.equal(matchProfileFor({ name: 'боб' }, lk).handle, '@bob');
    assert.equal(matchProfileFor({ name: 'Боб', handle: '@ANNA' }, lk).handle, '@Anna');
    assert.equal(matchProfileFor({ name: 'кто-то' }, lk), undefined);
    assert.equal(matchProfileFor(null, lk), undefined);
    assert.deepEqual(buildProfileLookup(null).activeProfiles, []);
});

test('slimForStorage: аватарка убирается только если совпадает с профилем, вглубь по ответам, оригинал цел', () => {
    const lk = buildProfileLookup(profiles);
    const post = { name: 'Анна', avatar: 'A', replies: [{ name: 'Боб', avatar: 'ДРУГАЯ', replies: [{ name: 'Боб', avatar: 'B' }] }, { name: 'Чужой', avatar: 'Z' }] };
    const out = slimForStorage(post, lk);
    assert.equal('avatar' in out, false);
    assert.equal(out.replies[0].avatar, 'ДРУГАЯ');
    assert.equal('avatar' in out.replies[0].replies[0], false);
    assert.equal(out.replies[1].avatar, 'Z');
    assert.equal(post.avatar, 'A');
    assert.equal(slimForStorage(null, lk), null);
});

import { resolveAuthorProfile } from '../lib/misc.js';
const live = [{ handle: '@anna', name: 'Анна', avatar: 'A' }];

test('applyProfilesToFeed: аватарка подставляется молча, смена имени/хэндла — changed', () => {
    const posts = [{ handle: '@ANNA', name: 'анна', replies: [{ handle: '@anna', name: 'Анна' }] }];
    const changed = applyProfilesToFeed(posts, [], buildProfileLookup(live), resolveAuthorProfile);
    assert.equal(changed, true);
    assert.deepEqual([posts[0].handle, posts[0].name, posts[0].avatar], ['@anna', 'Анна', 'A']);
    assert.equal(posts[0].replies[0].avatar, 'A');
    // аватарка уже на месте и имя совпадает — ничего не меняется
    assert.equal(applyProfilesToFeed(posts, [], buildProfileLookup(live), resolveAuthorProfile), false);
});
test('applyProfilesToFeed: ответ без хэндла/имени чинится по профилю; группы и чужие не трогаются; пусто — false', () => {
    const posts = [{ handle: '@anna', name: 'Анна', replies: [{ author_handle: '@anna', text: 'x' }] }];
    assert.equal(applyProfilesToFeed(posts, [], buildProfileLookup(live), resolveAuthorProfile), true);
    assert.equal(posts[0].replies[0].handle, '@anna');
    assert.deepEqual(posts[0].replies[0].replies, []);
    const threads = [{ isGroup: true, handle: '@anna', name: 'анна' }, { handle: '@zed', name: 'Зед' }];
    assert.equal(applyProfilesToFeed([], threads, buildProfileLookup(live), resolveAuthorProfile), false);
    assert.equal(threads[0].name, 'анна');
    assert.equal(applyProfilesToFeed([{ handle: '@a' }], [], buildProfileLookup([]), resolveAuthorProfile), false);
    assert.equal(applyProfilesToFeed([], [], buildProfileLookup(live), resolveAuthorProfile), false);
});

test('syncProfileInFeed: переименование хэндла в постах, ответах и личках (кроме групп)', () => {
    const posts = [{ handle: '@old', name: 'Старый', replies: [{ handle: '@OLD', replies: [{ handle: '@old' }] }] }, { handle: '@other' }];
    const threads = [{ handle: '@old', name: 'Старый' }, { handle: '@old', isGroup: true, name: 'Чат' }];
    const changed = syncProfileInFeed(posts, threads, '@Old', { handle: '@new', name: 'Новый', avatar: 'N' });
    assert.equal(changed, true);
    assert.deepEqual([posts[0].handle, posts[0].name, posts[0].avatar], ['@new', 'Новый', 'N']);
    assert.equal(posts[0].replies[0].replies[0].handle, '@new');
    assert.equal(posts[1].handle, '@other');
    assert.equal(threads[0].handle, '@new');
    assert.equal(threads[1].handle, '@old');
});
test('syncProfileInFeed: в беседе меняется состав и подписи, сама беседа — нет', () => {
    const group = { isGroup: true, name: 'Команда', handle: '@group_1', participants: ['@Old', '@kid'], messages: [{ sender_handle: '@old', sender_name: 'Был' }, { sender: 'user' }] };
    assert.equal(syncProfileInFeed([], [group], '@Old', { handle: '@new', name: 'Стал' }), true);
    assert.deepEqual([group.handle, group.name, group.participants], ['@group_1', 'Команда', ['@new', '@kid']]);
    assert.deepEqual(group.messages[0], { sender_handle: '@new', sender_name: 'Стал' });
});

test('syncProfileInFeed: без хэндла или профиля ничего не делает; нет совпадений — false', () => {
    const posts = [{ handle: '@a' }];
    assert.equal(syncProfileInFeed(posts, [], '', { handle: '@b' }), false);
    assert.equal(syncProfileInFeed(posts, [], '@a', null), false);
    assert.equal(syncProfileInFeed(posts, [], '@a', {}), false);
    assert.equal(syncProfileInFeed(posts, [], '@zzz', { handle: '@b' }), false);
    assert.equal(posts[0].handle, '@a');
});

test('findSiblingFeeds: непустые ленты других чатов того же героя', () => {
    const feed = n => ({ feedPosts: Array(n).fill({}) });
    const feeds = { 'Ло - 2026-03-16@20h imported': feed(16), 'Ло - 2026-10-18@18h': feed(0), 'Ло - ветка': feed(20), 'Лоуренс - 2026-01-01@1h': feed(5), default: feed(1) };
    assert.deepEqual(findSiblingFeeds(feeds, 'Ло - 2026-10-18@18h', 'Ло').map(f => [f.label, f.posts]), [['ветка', 20], ['16.03.2026', 16]]);
    assert.deepEqual(findSiblingFeeds(feeds, 'Ло - ветка', '').length, 0);
    assert.deepEqual(findSiblingFeeds(undefined, 'x', 'Ло'), []);
});
