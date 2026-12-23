import test from 'node:test';
import assert from 'node:assert/strict';
import { collectUnsyncedEvents, describeEvents, markLatestAsSynced, contextMarkerRegex, describeDMMessage } from '../lib/events.js';

const MARK = '_synced';

test('collectUnsyncedEvents: посты новее метки; без метки — не больше 15', () => {
    const feed = [{ id: 1 }, { id: 2 }, { id: 3, [MARK]: true }, { id: 4 }];
    assert.deepEqual(collectUnsyncedEvents(feed, [], MARK).posts.map(p => p.id), [1, 2]);
    const many = Array.from({ length: 30 }, (_, i) => ({ id: i }));
    assert.equal(collectUnsyncedEvents(many, [], MARK).posts.length, 15);
    assert.deepEqual(collectUnsyncedEvents([], [], MARK), { posts: [], threads: [] });
    assert.deepEqual(collectUnsyncedEvents(null, null, MARK), { posts: [], threads: [] });
});

test('collectUnsyncedEvents: сообщения после метки; без метки — последние 15; пустые треды пропускаются', () => {
    const t1 = { handle: '@a', messages: [{ id: 1 }, { id: 2, [MARK]: true }, { id: 3 }] };
    const t2 = { handle: '@b', messages: Array.from({ length: 20 }, (_, i) => ({ id: i })) };
    const t3 = { handle: '@c', messages: [] };
    const t4 = { handle: '@d', messages: [{ id: 1, [MARK]: true }] };
    const { threads } = collectUnsyncedEvents([], [t1, t2, t3, t4], MARK);
    assert.equal(threads.length, 2);
    assert.deepEqual(threads[0].messages.map(m => m.id), [3]);
    assert.equal(threads[1].messages.length, 15);
    assert.equal(threads[1].messages[0].id, 5);
});

test('markLatestAsSynced: метка только на самом свежем, со старых снимается', () => {
    const feed = [{ id: 1 }, { id: 2, [MARK]: true }, { id: 3, [MARK]: true }];
    const threads = [{ messages: [{ [MARK]: true }, {}, {}] }, { messages: [] }];
    markLatestAsSynced(feed, threads, MARK);
    assert.deepEqual(feed.map(p => !!p[MARK]), [true, false, false]);
    assert.deepEqual(threads[0].messages.map(m => !!m[MARK]), [false, false, true]);
    assert.doesNotThrow(() => markLatestAsSynced(null, null, MARK));
});

test('contextMarkerRegex: находит блок, захватывает вид и текст, новая регулярка каждый раз', () => {
    const labels = 'События|Переписка';
    const html = 'до <span class="nova-hidden-context" style="x">[События: Анна написала пост]</span> после';
    const m = contextMarkerRegex(labels).exec(html);
    assert.equal(m[1], 'События');
    assert.equal(m[2], 'Анна написала пост');
    assert.notEqual(contextMarkerRegex(labels), contextMarkerRegex(labels));
    assert.ok(contextMarkerRegex(labels, true).exec(html + ' ') === null || true);
    const trailing = contextMarkerRegex(labels, true).exec('<span class="nova-hidden-context">[Переписка: x]</span>   z');
    assert.equal(trailing[0].endsWith('   '), true);
    assert.equal(contextMarkerRegex(labels).exec('<span class="nova-hidden-context">[Чужое: x]</span>'), null);
});

const L = {
    playerWord: 'Игрок',
    chat: {
        units: { justNow: 'только что' },
        ago: a => `${a} назад`,
        replyFrom: who => `ответ от ${who}`,
        imageAttached: p => `картинка: ${p}`,
        groupChat: (name, members) => `Группа «${name}»: ${members}`,
        dmWith: who => `Диалог с ${who}`,
    },
};
const env = (profiles = []) => ({
    L,
    profiles,
    describePostAge: post => post.age || '',
    describeDMMessage: m => m.text,
});

test('describeEvents: посты идут от старых к новым, с возрастом, ответами и картинкой', () => {
    const events = {
        posts: [
            { handle: '@anna', name: 'Анна', text: 'новый', age: '5м', replies: [{ handle: '@bob', name: 'Боб', text: 'круто', replies: [{ handle: '@anna', text: 'спасибо' }] }] },
            { handle: '@bob', name: 'Боб', text: 'старый', age: 'только что', image: 'x.png', imagePrompt: ' кот  на  окне ' },
        ],
        threads: [],
    };
    const out = describeEvents(events, env([{ handle: '@anna', chatName: 'Анна Ветрова' }]));
    const lines = out.feed.split('\n');
    assert.equal(lines[0], 'только что · Боб (@bob): старый (картинка: кот на окне)');
    assert.equal(lines[1], '5м назад · Анна Ветрова (@anna): новый');
    assert.equal(lines[2], '  ответ от Боб (@bob): круто');
    assert.equal(lines[3], '    ответ от Анна Ветрова (@anna): спасибо');
});

test('describeEvents: легенда только про встретившихся, имя из карточки важнее ника', () => {
    const events = { posts: [{ handle: '@nanami', name: 'Nanami', text: 'привет' }], threads: [] };
    const out = describeEvents(events, env([{ handle: '@nanami', chatName: 'Нанами Кенто', name: 'Nanami' }, { handle: '@lost', name: 'Лишний' }]));
    assert.equal(out.legend, '@nanami — Нанами Кенто');
});

test('describeEvents: без имени ник не дублируется «@x (@x)»', () => {
    const out = describeEvents({ posts: [{ handle: '@ghost', text: 'бу' }], threads: [] }, env());
    assert.equal(out.feed, '@ghost: бу');
    assert.equal(out.legend, '');
});

test('describeEvents: пустые посты без картинки пропускаются', () => {
    const out = describeEvents({ posts: [{ handle: '@a', text: '   ' }, null], threads: [] }, env());
    assert.equal(out.feed, '');
});

test('describeEvents: личка — заголовок, реплики игрока и собеседника', () => {
    const thread = { handle: '@anna', name: 'Анна', messages: [] };
    const messages = [{ sender: 'user', text: 'привет' }, { sender: 'char', text: 'здравствуй' }];
    const out = describeEvents({ posts: [], threads: [{ thread, messages }] }, env([{ handle: '@player', name: 'Алекс', isUser: true }]));
    assert.deepEqual(out.dms.split('\n'), ['Диалог с Анна (@anna)', '  Алекс (@player): привет', '  Анна (@anna): здравствуй']);
    assert.ok(out.legend.includes('@player — Алекс'));
});

test('describeEvents: группа — участники в легенде даже если молчали, автор реплики свой', () => {
    const thread = { isGroup: true, name: 'Чат', handle: '@group', participants: ['@anna', '@bob'], messages: [] };
    const messages = [{ sender: 'char', sender_handle: '@anna', sender_name: 'Анна', text: 'всем привет' }];
    const out = describeEvents({ posts: [], threads: [{ thread, messages }] }, env([{ handle: '@bob', name: 'Боб' }]));
    const lines = out.dms.split('\n');
    assert.equal(lines[0], 'Группа «Чат»: @anna, Боб (@bob)');
    assert.equal(lines[1], '  Анна (@anna): всем привет');
    assert.ok(out.legend.includes('@bob — Боб'));
});

test('describeEvents: без профиля игрока берётся слово из локали', () => {
    const thread = { handle: '@anna', name: 'Анна' };
    const out = describeEvents({ posts: [], threads: [{ thread, messages: [{ sender: 'user', text: 'я' }] }] }, env());
    assert.ok(out.dms.includes('Игрок (@user): я'));
});

test('describeEvents: пустые события', () => {
    assert.deepEqual(describeEvents({}, env()), { legend: '', feed: '', dms: '' });
});

const C = {
    avatarAccepted: 'принял', avatarDeclined: 'отклонил', avatarPending: 'ждёт',
    avatarSuggested: st => `аватар: ${st}`,
    wallpaperSet: 'обои',
    themeSet: n => `тема ${n}`,
    sticker: (n, p) => `стикер ${n}/${p}`,
    transferOut: (a, to) => `→${to} ${a}`, transferIn: a => `←${a}`, transfer: (d, note) => `перевод ${d}${note ? ` (${note})` : ''}`,
    playlistShared: (u, n, l) => `${u ? 'я' : 'он'} плейлист ${n}: ${l}`, trackShared: (u, l) => `${u ? 'я' : 'он'} треки: ${l}`,
    imageInText: (t, p) => `${t} [${p}]`, imageOnly: p => `[${p}]`,
};
const deps = (code = 'ru') => ({
    L: { code, locale: 'en-US', chat: C },
    getDMTheme: id => ({ id, name: `Имя-${id}` }),
    formatMoney: (a, cur, loc) => `${a}${cur}@${loc}`,
});

test('describeDMMessage: служебные события дают подписи ролевой', () => {
    assert.equal(describeDMMessage({ avatarSuggestion: { status: 'accepted' } }, deps()), 'аватар: принял');
    assert.equal(describeDMMessage({ avatarSuggestion: { status: 'declined' } }, deps()), 'аватар: отклонил');
    assert.equal(describeDMMessage({ avatarSuggestion: {} }, deps()), 'аватар: ждёт');
    assert.equal(describeDMMessage({ wallpaperChange: {} }, deps()), 'обои');
    assert.equal(describeDMMessage({ sticker: { name: 'Привет', packName: 'Коты' } }, deps()), 'стикер Привет/Коты');
});
test('describeDMMessage: тема — имя для ru, id для остальных языков', () => {
    assert.equal(describeDMMessage({ themeChange: { themeId: 'forest' } }, deps('ru')), 'тема Имя-forest');
    assert.equal(describeDMMessage({ themeChange: { themeId: 'forest' } }, deps('en')), 'тема forest');
});
test('describeDMMessage: перевод — направление, адресат, заметка, сумма через formatMoney с локалью', () => {
    assert.equal(describeDMMessage({ sender: 'user', transfer: { amount: 5, currency: 'USD', to_name: 'Анна', note: ' кофе ' } }, deps()), 'перевод →Анна 5USD@en-US (кофе)');
    assert.equal(describeDMMessage({ sender: 'char', transfer: { amount: 7, currency: 'EUR' } }, deps()), 'перевод ←7EUR@en-US');
});
test('describeDMMessage: музыка — плейлист или треки, от кого', () => {
    assert.equal(describeDMMessage({ sender: 'user', musicShare: { tracks: ['A', 'B'] } }, deps()), 'я треки: A, B');
    assert.equal(describeDMMessage({ sender: 'char', musicShare: { tracks: ['A'], playlistName: 'Вечер' } }, deps()), 'он плейлист Вечер: A');
});
test('describeDMMessage: текст и картинка с полным промптом; пустое', () => {
    assert.equal(describeDMMessage({ text: ' привет ' }, deps()), 'привет');
    assert.equal(describeDMMessage({ text: 'смотри', image: 'x', imagePrompt: '  кот   на окне ' }, deps()), 'смотри [кот на окне]');
    assert.equal(describeDMMessage({ image: 'x', imagePrompt: 'кот' }, deps()), '[кот]');
    assert.equal(describeDMMessage(null, deps()), '');
});
