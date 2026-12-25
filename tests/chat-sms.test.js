import test from 'node:test';
import assert from 'node:assert/strict';
import { describeTalk, scanSms, parseSmsLine, formatSmsLine, convertSmsTags, reconcileSms, removeHiddenLines, withoutMirrored, routeSms } from '../lib/chat-sms.js';
import { collectUnsyncedEvents } from '../lib/events.js';

const env = { userNames: ['Энн', '@ann'], profiles: [{ name: 'Trafalgar D. W. Law', handle: '@Heart' }, { name: 'Кид', handle: '@kid' }] };
const msg = (d, mes, more = {}) => ({ send_date: d, mes, ...more });
const run = (chat, threads, more = {}) => reconcileSms({ chat, threads, env, allowAdd: true, ...more });
const texts = t => t.messages.map(m => m.text);

test('строка SMS: разбор вариантов и обратная сборка', () => {
    assert.deepEqual(parseSmsLine('[SMS Law → Энн] Ты где?'), { from: 'Law', to: 'Энн', t: 'Ты где?', text: 'Ты где?' });
    assert.equal(parseSmsLine('*[СМС Law -> Энн]: "Привет"*').text, 'Привет');
    assert.equal(parseSmsLine('Он набрал [SMS Law → Энн] текст'), null);
    assert.equal(parseSmsLine('[SMS Law → Энн]'), null);
    const p = parseSmsLine(formatSmsLine('A [x]', 'B → C', 'раз\nдва'));
    assert.deepEqual([p.from, p.to, p.text], ['A x', 'B C', 'раз два']);
});

test('scanSms: тег отдельной строкой, текст цитатой или строкой ниже', () => {
    const got = mes => scanSms(mes).map(s => s.text);
    assert.deepEqual(got('Набрал ответ.\n\n***\n\n`[SMS Law → Энн]`\n> Слушаю лекцию.\n> Для тебя — не занят.\n\n***'), ['Слушаю лекцию.', 'Для тебя — не занят.']);
    assert.deepEqual(got('**[SMS Law → Энн]**\n\nТы где?\nОн убрал телефон.'), ['Ты где?']);
    assert.deepEqual(got('`[SMS Law → Энн]` Ты где?\n`[SMS Law → Энн] Ау`'), ['Ты где?', 'Ау']);
    assert.deepEqual(got('[SMS Law → Энн]\n*Он убрал телефон.*'), []);
    assert.deepEqual(got('[SMS Law → Энн]\n[SMS Law → Энн] Раз'), ['Раз']);
    const m = msg('1', 'Пишет.\n`[SMS Law → Энн]`\n> Раз\n> Два\nКонец.');
    assert.equal(withoutMirrored(m, [{ chat: { d: '1', t: 'Раз' } }, { chat: { d: '1', t: 'Два' } }]), 'Пишет.\nКонец.');
});

test('из чата в личку: свои, чужие, неполное имя, незнакомец', () => {
    const threads = [];
    const chat = [msg('1', 'Текст.\n[SMS Law → Энн] Раз\n[SMS Law → Энн] Два\nКонец.'), msg('2', '[SMS Энн → Law] Три', { is_user: true }),
        msg('3', '[SMS Кид → Law] мимо'), msg('4', '[SMS Бепо → Энн] я новый')];
    const r = run(chat, threads);
    assert.equal(r.added.length, 4);
    const law = threads.find(t => t.handle === '@Heart');
    assert.deepEqual(law.messages.map(m => [m.sender, m.text]), [['npc', 'Раз'], ['npc', 'Два'], ['user', 'Три']]);
    assert.deepEqual(texts(threads.find(t => t.name === 'Бепо')), ['я новый']);
    assert.equal(threads.length, 2);
    assert.equal(run(chat, threads).changed, false, 'повтор ничего не меняет');
});

test('свайп, правка, удаление и «продолжить»', () => {
    const threads = [];
    const chat = [msg('1', '[SMS Law → Энн] А\n[SMS Law → Энн] Б\n[SMS Law → Энн] В')];
    run(chat, threads);
    threads[0].messages[0].liked = true;
    chat[0].mes = '[SMS Law → Энн] А\n[SMS Law → Энн] Б2\n[SMS Law → Энн] В';
    run(chat, threads);
    assert.deepEqual(texts(threads[0]), ['А', 'Б2', 'В']);
    chat[0] = msg('9', chat[0].mes + '\nи ещё текст');
    run(chat, threads);
    assert.equal(threads[0].messages[0].liked, true);
    chat[0].mes = '[SMS Law → Энн] А\n[SMS Law → Энн] В';
    run(chat, threads);
    assert.deepEqual(texts(threads[0]), ['А', 'В']);
    chat[0] = msg('10', '[SMS Law → Энн] другой свайп');
    run(chat, threads);
    assert.deepEqual(texts(threads[0]), ['другой свайп']);
    chat[0].mes = 'без смс';
    assert.equal(run(chat, threads).emptied.length, 1);
});

test('написанное в NOVA переживает удаление из чата, полоска не теряется', () => {
    const threads = [{ handle: '@Heart', name: 'Law', messages: [{ text: 'старое' }, { text: 'из чата', sender: 'npc', chat: { d: '1', t: 'из чата' }, isLastSummarized: true },
        { text: 'моё', sender: 'user', chat: { d: '2', t: 'моё', nova: 1 } }] }];
    run([msg('5', 'пусто')], threads);
    assert.deepEqual(texts(threads[0]), ['старое', 'моё']);
    assert.equal(threads[0].messages[1].chat, undefined);
    assert.equal(threads[0].messages[0].isLastSummarized, true);
});

test('смена персоны не выкидывает уже связанные сообщения', () => {
    const threads = [];
    const chat = [msg('1', '[SMS Law → Энн] Раз')];
    run(chat, threads);
    const r = reconcileSms({ chat, threads, env: { ...env, userNames: ['Кто-то'] }, allowAdd: true });
    assert.equal(r.changed, false);
});

test('удалённое в личке не возвращается; из блока NOVA строка вырезается, из реплик — нет', () => {
    const hidden = [{ d: '1', t: 'Раз' }, { d: '2', t: 'Два' }];
    const chat = [msg('1', '[SMS Law → Энн] Раз'), msg('2', '[SMS Энн → Law] Два\n[SMS Law → Энн] Три', { extra: { nova_sms: 1 } })];
    assert.deepEqual(removeHiddenLines(chat, hidden), [1]);
    assert.equal(chat[0].mes, '[SMS Law → Энн] Раз');
    assert.equal(chat[1].mes, '[SMS Law → Энн] Три');
    const threads = [];
    const r = run(chat, threads, { hidden });
    assert.deepEqual(texts(threads[0]), ['Три']);
    assert.deepEqual(r.hidden, [{ d: '1', t: 'Раз' }]);
});

test('порядок: строка в раннем сообщении встаёт раньше поздних', () => {
    const threads = [];
    const chat = [msg('1', 'x'), msg('2', '[SMS Law → Энн] позже')];
    run(chat, threads);
    chat[0].mes = '[SMS Law → Энн] раньше';
    run(chat, threads);
    assert.deepEqual(texts(threads[0]), ['раньше', 'позже']);
});

test('имя карточки ведёт к профилю NOVA, выключенный герой не пишет', () => {
    const e = { ...env, threads: [], profiles: [{ name: 'Law', chatName: 'Трафальгар Д. Уотер Ло', handle: '@Heart' }] };
    for (const from of ['Трафальгар Д. Уотер Ло', 'Ло', 'Law']) assert.equal(routeSms({ from, to: 'Энн' }, e).handle, '@Heart');
    assert.equal(routeSms({ from: 'Ло', to: 'Энн' }, { ...e, profiles: [], muted: ['Трафальгар Д. Уотер Ло'] }), null);
});

test('строки «SMS Имя:» в посте становятся SMS, остальной текст — нет', () => {
    const contacts = [{ name: 'Трафальгар Ло', title: 'Law' }, { name: 'Кид', title: 'Кид' }];
    const convert = (text, last) => convertSmsTags(text, 'Энн', contacts, last);
    assert.equal(convert('Сажусь на диван.\nSMS Law: ты где?\n\nУбираю телефон.'), 'Сажусь на диван.\n[SMS Энн → Трафальгар Ло] ты где?\n\nУбираю телефон.');
    assert.equal(convert('смс кид: в 19:30'), '[SMS Энн → Кид] в 19:30');
    assert.equal(convert('SMS: привет'), '[SMS Энн → Трафальгар Ло] привет');
    assert.equal(convert('SMS: привет', 'Кид'), '[SMS Энн → Кид] привет');
    for (const same of ['SMS от Кида: странно', 'SMS Law: ', 'Пришла SMS Law: да', '[SMS Энн → Law] уже']) assert.equal(convert(same), same);
});

test('беседа находится по названию', () => {
    const threads = [{ isGroup: true, name: 'Команда', handle: '@group_1', messages: [] }];
    assert.deepEqual(routeSms(parseSmsLine('[SMS Law → Команда] сбор'), { ...env, threads }).handle, '@group_1');
    assert.equal(routeSms({ from: 'Кид', to: 'беседа «Команда»' }, { ...env, threads }).handle, '@group_1');
});

test('память: уже лежащее в чате не уходит в пересказ и не двоится в промпте лички', () => {
    const messages = [{ text: 'новое' }, { text: 'Раз', chat: { d: '1', t: 'Раз' } }];
    assert.deepEqual(collectUnsyncedEvents([], [{ messages }], 'isLastInserted').threads[0].messages.map(m => m.text), ['новое']);
    assert.deepEqual(collectUnsyncedEvents([], [{ messages: [messages[1]] }], 'isLastInserted').threads, []);
    assert.deepEqual(collectUnsyncedEvents([], [{ messages: [{ text: 'ещё пишется в чат', toChat: 1 }] }], 'isLastInserted').threads, []);
    assert.equal(withoutMirrored(msg('1', 'Он пишет.\n[SMS Law → Энн] Раз\n[SMS Кид → Энн] Другое'), messages), 'Он пишет.\n[SMS Кид → Энн] Другое');
});

test('describeTalk: переписка NPC — разные написания имени сходятся в одну', () => {
    const list = [{ from: 'Кид', to: 'Киллер' }, { from: 'Киллер', to: 'Юстасс Кид' }];
    const [a, b] = list.map(s => describeTalk(s, list, {}));
    assert.equal(a.key, b.key);
    assert.equal(a.speaker, 'Юстасс Кид');
    assert.equal(a.room, false);
    assert.notEqual(a.right, b.right);
});
test('describeTalk: герой карточки справа, имя и аватар из профиля', () => {
    const profiles = [{ type: 'char', name: 'Law', chatName: 'Трафальгар Ло', handle: '@law', avatar: 'a.png' }];
    const list = [{ from: 'Ло', to: 'Кенджи' }, { from: 'Кенджи', to: 'Трафальгар Ло' }];
    const [a, b] = list.map(s => describeTalk(s, list, { profiles }));
    assert.equal(a.key, b.key);
    assert.deepEqual([a.right, b.right, a.speaker], [true, false, 'Трафальгар Ло']);
    assert.equal(a.people[1].avatar, 'a.png');
});
test('describeTalk: беседа без игрока — одна карточка и по названию, и по списку', () => {
    const named = [{ from: 'Кид', to: 'Пираты' }, { from: 'Киллер', to: 'Пираты' }];
    assert.deepEqual(named.map(s => describeTalk(s, named, {}).key), ['talk:пираты', 'talk:пираты']);
    const listed = [{ from: 'Кид', to: 'Киллер, Хит' }, { from: 'Хит', to: 'Кид и Киллер' }];
    const [a, b] = listed.map(s => describeTalk(s, listed, {}));
    assert.equal(a.key, b.key);
    assert.equal(a.room, true);
});
test('describeTalk: двое пишут одному и тот отвечает — это не беседа', () => {
    const list = [{ from: 'Кид', to: 'Хит' }, { from: 'Киллер', to: 'Хит' }, { from: 'Хит', to: 'Кид' }];
    const keys = list.map(s => describeTalk(s, list, {}).key);
    assert.equal(keys[0], keys[2]);
    assert.notEqual(keys[0], keys[1]);
});
