/**
 * Переписка внутри чата ролевой: строки вида «[SMS Кто → Кому] текст».
 *
 * Правило памяти: где сообщение написано, там оно и живёт. Чат хранит текст, личка NOVA — его
 * зеркало (msg.chat = {d: send_date сообщения чата, t: текст строки, nova: 1 — строку вписала NOVA}).
 * Зеркала не уходят в пересказы и второй раз в промпт. Функции чистые: состояние приходит параметрами.
 */
import { splitVoiceMark } from './dm-extras.js';
import { transliterate } from './misc.js';

const LINE = /^[\s*_"«“>`]*\[\s*(?:SMS|СМС)\s*:?\s+([^\]\n]+?)\s*(?:→|⟶|—>|-+>|=>)\s*([^\]\n]+?)\s*\][\s*_`]*:?\s*(\S.*)$/iu;
/** Начало строки-SMS в уже отрисованном тексте: сам текст остаётся на месте. */
export const SMS_PREFIX = /^\s*\[\s*(?:SMS|СМС)\s*:?\s+([^\]\n]+?)\s*(?:→|⟶|—>|-+>|=>)\s*([^\]\n]+?)\s*\]\s*:?\s*/iu;

export function parseSmsLine(line) {
    const m = String(line ?? '').match(LINE);
    if (!m) return null;
    const raw = m[3].trim();
    // Модель любит обернуть реплику в кавычки или звёздочки — в личке они лишние
    const text = raw.replace(/^[*`]+|[*`]+$/g, '').replace(/^["«“](.*)["»”]$/su, '$1').trim();
    return text ? { from: m[1].trim(), to: m[2].trim(), t: raw, text } : null;
}

/**
 * SMS сообщения чата. Кроме «[SMS A → B] текст» понимает вольность моделей: тег отдельной
 * строкой, а текст ниже — цитатой (каждая строка — сообщение) или одной обычной строкой.
 * @returns {Array<{from, to, t, text, line: number, head?: number}>} line/head — номера строк текста и тега
 */
export function scanSms(mes) {
    const lines = String(mes ?? '').split('\n');
    const items = [];
    for (let i = 0; i < lines.length; i++) {
        const sms = parseSmsLine(lines[i]);
        if (sms) { items.push({ ...sms, line: i }); continue; }
        const tag = lines[i].replace(/[>*_`]/g, '').trim();
        const head = tag.match(SMS_PREFIX);
        if (!head || head[0].trim() !== tag) continue;

        let at = i + 1;
        if (!lines[at]?.trim()) at++;
        const add = (line, body) => {
            const text = parseSmsLine(`[SMS ${head[1]} → ${head[2]}] ${body}`);
            if (text) items.push({ ...text, line, head: i });
        };
        if (/^\s*>/.test(lines[at] || '')) {
            for (; /^\s*>/.test(lines[at] || '') && !lines[at].includes('['); at++) add(at, lines[at].replace(/^[\s>]+/, ''));
        } else if (isPlainLine(lines[at])) {
            add(at, lines[at].trim());
        }
    }
    return items;
}

/** Обычная строка текста, а не разметка, действие в звёздочках или новый тег. */
export const isPlainLine = line => /^\s*[^\s*_#<>[\-=`|]/u.test(line || '');

const cleanName = name => String(name ?? '').replace(/[[\]\n]|→/g, ' ').replace(/\s+/g, ' ').trim();
const flatText = text => String(text ?? '').replace(/\s*\n+\s*/g, ' ').trim();

export function formatSmsLine(from, to, text) {
    return `[SMS ${cleanName(from)} → ${cleanName(to)}] ${flatText(text)}`;
}

/**
 * Строки «SMS Имя: текст» внутри поста → SMS, остальной пост не меняется.
 * @param {string} text
 * @param {string} from
 * @param {Array<{name: string, title: string}>} contacts
 * @param {string} [fallback] кому уходит «SMS: текст» без имени; по умолчанию — первому
 */
export function convertSmsTags(text, from, contacts, fallback = contacts[0]?.name) {
    const names = contacts.flatMap(c => [[c.title, c.name], [c.name, c.name]])
        .filter(([shown]) => shown)
        .sort((a, b) => b[0].length - a[0].length);
    return String(text ?? '').split('\n').map(line => {
        const tag = line.match(/^\s*(?:SMS|СМС)(?=[\s:])\s*/iu);
        if (!tag) return line;
        const rest = line.slice(tag[0].length);
        const known = names.find(([shown]) => rest.slice(0, shown.length).toLowerCase() === shown.toLowerCase() && /^\s*:/.test(rest.slice(shown.length)));
        const to = known ? known[1] : rest.startsWith(':') && fallback;
        const body = rest.slice(known ? known[0].length : 0).replace(/^\s*:\s*/, '').trim();
        return to && body ? formatSmsLine(from, to, body) : line;
    }).join('\n');
}

/** Все строки-SMS чата по порядку. */
export function extractSms(chat) {
    const items = [];
    (chat || []).forEach((m, index) => {
        if (!m?.mes || !/\[\s*(?:SMS|СМС)/iu.test(m.mes)) return;
        for (const { line, head, ...sms } of scanSms(m.mes)) {
            items.push({ ...sms, d: String(m.send_date ?? ''), index, order: items.length, byUser: !!m.is_user, nova: !!m.extra?.nova_sms });
        }
    });
    return items;
}

const norm = s => String(s ?? '').toLowerCase().replace(/^@/, '').replace(/["'«»“”]/g, '').trim();
const words = s => norm(s).split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1);
const sameish = (a, b) => {
    const [x, y] = [words(a), words(b)];
    return !!x.length && !!y.length && (x.every(w => y.includes(w)) || y.every(w => x.includes(w)));
};

function findPerson(name, profiles) {
    // chatName — имя карточки: ролевая знает героя под ним, а не под именем из соцсети
    const exact = profiles.find(p => [p.name, p.chatName, p.handle].some(n => norm(n) && norm(n) === norm(name)));
    if (exact) return exact;
    // «Ло» вместо полного имени — принимаем, только если подходит ровно один
    const close = profiles.filter(p => sameish(p.name, name) || sameish(p.chatName, name));
    return close.length === 1 ? close[0] : null;
}

function strangerProfile(name) {
    const seed = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
    return { name, handle: `@${transliterate(name, () => (seed % 1000) / 1000)}` };
}

/** Беседа по названию; «чат Команда» и «беседа «Команда»» — тоже она. */
function findGroup(name, threads) {
    const groups = (threads || []).filter(t => t.isGroup);
    const bare = norm(name).replace(/^(?:групповой чат|группа|беседа|чат|group chat|group|chat)\s+/u, '');
    return groups.find(t => norm(t.name) === norm(name)) || groups.find(t => norm(t.name) === bare);
}

/**
 * Чья это переписка. null — игрок в ней не участвует, личке она не нужна.
 * @param {{userNames: string[], profiles: Array, threads: Array, muted: string[]}} env profiles — без профиля игрока,
 *   muted — герои чата, выключенные в NOVA
 */
export function routeSms(item, { userNames, profiles, threads, muted = [] }) {
    const exactUser = n => userNames.some(u => norm(u) && norm(u) === norm(n));
    const isUser = n => exactUser(n) || (!findPerson(n, profiles) && userNames.some(u => sameish(u, n)));

    const toUser = isUser(item.to);
    const fromUser = isUser(item.from) || (item.byUser && !item.nova && !toUser && !findPerson(item.from, profiles));

    const group = findGroup(item.to, threads);
    if (group) return { isUser: fromUser, handle: group.handle, person: fromUser ? null : findPerson(item.from, profiles) || strangerProfile(item.from) };
    if (fromUser === toUser) return null;

    const name = fromUser ? item.to : item.from;
    const found = findPerson(name, profiles);
    if (!found && muted.some(m => sameish(m, name))) return null;
    const person = found || strangerProfile(name);
    return { isUser: fromUser, handle: person.handle, person };
}

const splitNames = to => String(to ?? '').split(/\s*[,;&]\s*|\s+(?:и|and)\s+/iu).filter(Boolean);

/**
 * Переписка персонажей между собой. Одного и того же героя модель зовёт то «Кид», то «Юстасс Кид»,
 * поэтому имена сводим по профилям и по остальным SMS того же сообщения.
 * @param {{from: string, to: string}} sms
 * @param {Array<{from: string, to: string}>} siblings все SMS этого сообщения
 * @param {{userNames: string[], profiles: Array}} env
 * @returns {{key: string, room: boolean, title: string, people: Array<{title, avatar?, color?}>, speaker: string, right: boolean}}
 *   room — пишут больше двоих; right — чья сторона справа, у пары она всегда одна и та же
 */
export function describeTalk(sms, siblings, { userNames = [], profiles = [] }) {
    const senders = siblings.map(s => s.from);
    const mentioned = [...new Set([...senders, ...siblings.flatMap(s => splitNames(s.to)), sms.from, ...splitNames(sms.to)])];
    const resolve = name => {
        const found = findPerson(name, profiles);
        if (found) return { title: found.chatName || found.name, avatar: found.avatar, color: found.color, rank: found.type === 'char' ? 1 : 2 };
        if (userNames.some(u => norm(u) === norm(name))) return { title: name, rank: 0 };
        // Самый полный вариант имени, если он один
        const fuller = mentioned.filter(n => words(n).length > words(name).length && sameish(n, name));
        return { title: fuller.length === 1 ? fuller[0] : name, rank: 3 };
    };
    const id = name => norm(resolve(name).title);

    const from = resolve(sms.from);
    const whole = resolve(sms.to);
    const writers = new Set(siblings.filter(s => id(s.to) === norm(whole.title)).map(s => id(s.from)));
    // Незнакомый адресат, которому пишут несколько, а сам он молчит, — название беседы
    if (whole.rank === 3 && writers.size > 1 && !senders.some(s => id(s) === norm(whole.title))) {
        return { key: `talk:${norm(whole.title)}`, room: true, title: whole.title, people: [], speaker: from.title, right: false };
    }

    const people = new Map([sms.from, ...(whole.rank < 3 ? [sms.to] : splitNames(sms.to))].map(n => [id(n), resolve(n)]));
    const sorted = [...people.values()].sort((a, b) => b.rank - a.rank || a.title.localeCompare(b.title));
    const room = sorted.length > 2;
    return {
        key: `talk:${[...people.keys()].sort().join('|')}`, room, people: sorted, speaker: from.title,
        title: sorted.map(p => p.title).join(room ? ', ' : ' · '),
        right: !room && sorted.length === 2 && sorted[1].title === from.title,
    };
}

const sameHandle = (a, b) => norm(a) === norm(b);

/** Убирает сообщение из лички; полоски «докуда рассказано» переезжают на соседа. */
function dropMirror(thread, msg) {
    const i = thread.messages.indexOf(msg);
    if (i === -1) return;
    for (const mark of ['isLastSummarized', 'isLastInserted']) {
        if (msg[mark] && thread.messages[i - 1]) thread.messages[i - 1][mark] = true;
    }
    thread.messages.splice(i, 1);
}

/**
 * Подгоняет зеркала в личке под текущий текст чата: новые строки добавляет, правки переносит,
 * удалённые и ушедшие со свайпом убирает. Меняет threads на месте.
 * @param {{chat: Array, threads: Array, hidden: Array<{d,t}>, env: Object, allowAdd: boolean}} args
 * @returns {{changed: boolean, hidden: Array, added: Array<{thread: Object, message: Object}>, emptied: Array}}
 */
export function reconcileSms({ chat, threads, hidden = [], env, allowAdd }) {
    const items = extractSms(chat);
    const mirrors = threads.flatMap(thread => (thread.messages || []).filter(m => m.chat).map(message => ({ thread, message })));
    let changed = false;

    const claim = (mirror, item) => {
        const { message } = mirror;
        mirror.item = item;
        item.mirror = mirror;
        if (message.chat.d === item.d && message.chat.t === item.t) return;
        // Стикер или перевод словами не правим — меняется только его описание в чате
        if (message.chat.t !== item.t && message.text) message.text = message.voice ? splitVoiceMark(item.text).text : item.text;
        message.chat = { d: item.d, t: item.t, ...(item.nova ? { nova: 1 } : {}) };
        changed = true;
    };
    const pass = test => mirrors.forEach(mirror => {
        if (mirror.item) return;
        const item = items.find(i => !i.mirror && !i.hidden && test(mirror, i));
        if (item) claim(mirror, item);
    });

    pass(({ message }, i) => message.chat.d === i.d && message.chat.t === i.t);

    const keptHidden = hidden.filter(h => {
        const item = items.find(i => !i.mirror && !i.hidden && i.d === h.d && i.t === h.t);
        if (item) item.hidden = true;
        return !!item;
    });
    if (keptHidden.length !== hidden.length) changed = true;

    items.forEach(i => { if (!i.mirror && !i.hidden) i.route = routeSms(i, { ...env, threads }); });
    const sameSide = ({ thread, message }, i) => i.route && sameHandle(thread.handle, i.route.handle) && (message.sender === 'user') === i.route.isUser;
    // «Продолжить» меняет дату сообщения, текст остаётся
    pass((mirror, i) => mirror.message.chat.t === i.t && sameSide(mirror, i));
    // Строку поправили в чате
    pass((mirror, i) => mirror.message.chat.d === i.d && sameSide(mirror, i));

    const emptied = [];
    mirrors.filter(m => !m.item).forEach(({ thread, message }) => {
        changed = true;
        // Написанное в NOVA из лички не пропадает — просто снова ждёт пересказа
        if (message.chat.nova) { delete message.chat; return; }
        dropMirror(thread, message);
        if (!thread.messages.length && thread.fromChat) emptied.push(thread);
    });

    const added = [];
    if (allowAdd) {
        items.filter(i => !i.mirror && !i.hidden && i.route).forEach(item => {
            const { route } = item;
            let thread = threads.find(t => sameHandle(t.handle, route.handle));
            if (!thread) {
                const { name, handle, avatar, color } = route.person;
                thread = { isGroup: false, name, handle, avatar, color, unread: 0, messages: [], fromChat: true };
                threads.unshift(thread);
            }
            const when = new Date(/^\d+$/.test(item.d) ? Number(item.d) : item.d);
            const said = splitVoiceMark(item.text);
            const message = {
                text: said.text,
                ...(said.voice ? { voice: true } : {}),
                sender: route.isUser ? 'user' : 'npc',
                ...(route.isUser ? {} : { sender_name: route.person.name, sender_handle: route.person.handle }),
                time: Number.isNaN(+when) ? '' : when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                chat: { d: item.d, t: item.t, ...(item.nova ? { nova: 1 } : {}) },
            };
            // Порядок как в чате: встаём перед первым зеркалом, которое в чате позже
            const orderOf = m => items.find(i => i.mirror?.message === m)?.order;
            const next = thread.messages.findIndex(m => m.chat && orderOf(m) > item.order);
            if (next === -1) thread.messages.push(message);
            else thread.messages.splice(next, 0, message);
            item.mirror = { thread, message, item };
            added.push({ thread, message });
            changed = true;
        });
    }

    return { changed, hidden: keptHidden, added, emptied: emptied.filter(t => !t.messages.length) };
}

/**
 * Вырезает из блоков NOVA строки, удалённые в личке. Чужой текст (реплики модели и игрока) не трогает.
 * @returns {number[]} индексы изменённых сообщений; у опустевших mes === ''
 */
export function removeHiddenLines(chat, hidden) {
    const rest = hidden.slice();
    const touched = [];
    chat.forEach((m, index) => {
        if (!m?.extra?.nova_sms || !rest.length) return;
        const lines = String(m.mes).split('\n');
        const kept = lines.filter(line => {
            const sms = parseSmsLine(line);
            const at = sms ? rest.findIndex(h => h.d === String(m.send_date) && h.t === sms.t) : -1;
            if (at !== -1) rest.splice(at, 1);
            return at === -1;
        });
        if (kept.length === lines.length) return;
        m.mes = kept.join('\n').trim();
        touched.push(index);
    });
    return touched;
}

/** Текст сообщения чата без строк, которые модель и так увидит в истории этой лички. */
export function withoutMirrored(message, threadMessages) {
    if (!/\[\s*(?:SMS|СМС)/iu.test(message?.mes || '')) return message?.mes ?? '';
    const known = new Set(threadMessages.filter(m => m.chat?.d === String(message.send_date)).map(m => m.chat.t));
    const items = scanSms(message.mes);
    const drop = new Set(items.filter(i => known.has(i.t)).map(i => i.line));
    // Тег без единой оставшейся строки тоже уходит
    items.forEach(i => { if (i.head !== undefined && items.every(x => x.head !== i.head || drop.has(x.line))) drop.add(i.head); });
    return message.mes.split('\n').filter((_, i) => !drop.has(i)).join('\n').trim();
}
