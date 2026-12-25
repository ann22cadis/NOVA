/**
 * Мост «личка NOVA ↔ чат ролевой». Правила слияния — в chat-sms.js, здесь — когда и что писать.
 * Состояние NOVA и функции интерфейса приходят параметром d.
 */
import { describeTalk, formatSmsLine, reconcileSms, removeHiddenLines, routeSms, scanSms } from './chat-sms.js';
import { decorateSms, paintSms } from './chat-sms-view.js';
import { createSmsComposer } from './chat-sms-composer.js';

const PROMPT_KEY = 'nova_sms';
/** Через сколько сообщений от конца чата стоит подсказка модели. */
export const DEFAULT_SMS_DEPTH = 4;
const BLOCK_NAME = 'NOVA';
const FLUSH_DELAY = 300;
const BUSY_DELAY = 800;

export function createChatBridge(d) {
    // Что в личке уже было: в чат уходит только появившееся после включения
    let known = new WeakSet();
    let mirrored = new Map();
    let flushTimer = null;
    let syncTimer = null;
    let syncLive = false;
    let writing = false;

    const threads = () => d.getThreads();
    const composer = createSmsComposer({ t: d.t, getContext: d.getContext, getContacts: contacts });

    /** Кому можно написать: герои под именами из ролевой, беседы и все, с кем уже есть переписка. Свежие — сверху. */
    function contacts() {
        const people = d.getProfiles().filter(p => !p.isUser).map(p => ({ name: p.chatName || p.name, title: p.name, avatar: p.avatar, color: p.color }));
        const groups = threads().filter(th => th.isGroup).map(th => ({ name: th.name, title: th.name, avatar: th.avatar, color: th.color, isGroup: true }));
        const ctx = d.getContext();
        const muted = ctx?.chat ? env(ctx).muted : [];
        const known = new Set(people.flatMap(p => [p.name, p.title]));
        const others = threads().filter(th => !th.isGroup && !known.has(th.name) && !muted.includes(th.name))
            .map(th => ({ name: th.name, title: th.name, avatar: th.avatar, color: th.color }));
        const freshness = c => {
            const i = threads().findIndex(th => th.name === c.title || th.name === c.name);
            return i === -1 ? Infinity : i;
        };
        return [...people, ...groups, ...others].map(c => [freshness(c), c]).sort((a, b) => (a[0] === b[0] ? 0 : a[0] - b[0])).map(([, c]) => c);
    }
    const messagesOf = list => list.flatMap(t => t?.messages || []);

    /** Чат ролевой, если в памяти NOVA лежит переписка именно его. */
    function currentChat() {
        const ctx = d.getContext();
        return ctx?.chatId && ctx.chat?.length && d.isFeedOfCurrentChat() ? ctx : null;
    }

    function env(ctx) {
        const profiles = d.getProfiles();
        const user = profiles.find(p => p.isUser);
        // Имена прошлых персон — из самих сообщений: после смены персоны старые строки остаются своими
        const past = ctx.chat.filter(m => m.is_user && !m.extra?.nova_sms).map(m => m.name);
        const others = profiles.filter(p => !p.isUser);
        const authors = ctx.chat.filter(m => !m.is_user && !m.is_system && m.extra?.type !== 'narrator').map(m => m.name);
        return {
            userNames: [...new Set([ctx.name1, user?.name, user?.handle, ...past].filter(Boolean))],
            profiles: others,
            muted: [...new Set(authors)].filter(name => !others.some(p => p.chatName === name || p.name === name)),
        };
    }

    /** Запомнить текущее состояние лички как исходное (загрузка чата, конец сверки). */
    function remember() {
        const all = messagesOf(threads());
        all.forEach(m => known.add(m));
        mirrored = new Map(all.filter(m => m.chat).map(m => [m, m.chat]));
    }

    /** Перед каждым сохранением ленты: замечает новое и удалённое в личке. */
    function noteChanges() {
        const all = messagesOf(threads());
        const present = new Set(all);
        const gone = [...mirrored].filter(([m]) => !present.has(m)).map(([m, chat]) => m.chat || chat);
        if (gone.length) d.setHidden([...d.getHidden(), ...gone.map(({ d: date, t }) => ({ d: date, t }))]);

        const { out } = d.getSettings();
        all.forEach(m => { if (out && !m.chat && !known.has(m)) m.toChat = 1; });
        remember();
        updatePrompt();
        if (gone.length || all.some(m => m.toChat)) scheduleFlush();
    }

    function scheduleFlush(delay = FLUSH_DELAY) {
        clearTimeout(flushTimer);
        flushTimer = setTimeout(() => flush().catch(e => console.error('[NOVA] Не удалось записать переписку в чат', e)), delay);
    }

    async function flush() {
        const ctx = currentChat();
        if (!ctx) return;
        // Пока Таверна пишет ответ, чат не трогаем: она держит номер последнего сообщения
        if (writing || document.body.dataset.generating) return scheduleFlush(BUSY_DELAY);
        writing = true;
        try {
            const { chat } = ctx;
            let changed = false;

            const touched = removeHiddenLines(chat, d.getHidden()).map(i => chat[i]);
            for (const message of touched.reverse()) {
                changed = true;
                if (!message.mes) await ctx.deleteMessage(chat.indexOf(message));
                const index = chat.indexOf(message);
                if (index === -1) continue;
                // Сообщение не на экране — ST его не удаляет; пустое просто прячем от модели
                if (!message.mes) message.is_system = true;
                ctx.updateMessageBlock(index, message);
            }

            const lines = [];
            const { out } = d.getSettings();
            // В чат — имена, под которыми героев знает ролевая
            const user = ctx.name1;
            const profiles = d.getProfiles();
            const chatNameOf = (handle, name) => profiles.find(p => p.handle === handle)?.chatName || name;
            threads().forEach(thread => {
                if (d.isGenerating(thread)) return; // допишем вместе с ответом
                (thread.messages || []).filter(m => m.toChat && !m.imagePending).forEach(m => {
                    delete m.toChat;
                    changed = true;
                    const text = out ? String(d.describe(m) || '').replace(/\s*\n+\s*/g, ' ').trim() : '';
                    if (!text) return;
                    const mine = m.sender === 'user';
                    const contact = thread.isGroup ? thread.name : chatNameOf(thread.handle, thread.name);
                    const from = mine ? user : chatNameOf(m.sender_handle || thread.handle, m.sender_name || thread.name);
                    lines.push({ m, t: text, line: formatSmsLine(from, thread.isGroup || mine ? contact : user, text) });
                });
            });

            if (lines.length) {
                const text = lines.map(l => l.line).join('\n');
                let block = chat.at(-1);
                const append = !!block?.extra?.nova_sms && !block.is_system;
                if (append) {
                    block.mes += `\n${text}`;
                } else {
                    // is_user — чтобы «Перегенерировать» не стёрла переписку как последний ответ;
                    // narrator — чтобы модель видела её системной вставкой, а не репликой
                    block = {
                        name: BLOCK_NAME, is_user: true, is_system: false,
                        send_date: new Date().toISOString(), mes: text, force_avatar: 'img/quill.png',
                        extra: { type: 'narrator', isSmallSys: true, nova_sms: 1, gen_id: Date.now() },
                    };
                    chat.push(block);
                }
                lines.forEach(({ m, t }) => { m.chat = { d: String(block.send_date), t, nova: 1 }; });
                const index = chat.length - 1;
                const { eventSource, eventTypes } = ctx;
                if (append) {
                    ctx.updateMessageBlock(index, block);
                    await eventSource.emit(eventTypes.MESSAGE_UPDATED, index);
                } else {
                    await eventSource.emit(eventTypes.MESSAGE_SENT, index);
                    ctx.addOneMessage(block);
                    await eventSource.emit(eventTypes.USER_MESSAGE_RENDERED, index);
                }
            }
            if (!changed) return;
            remember();
            d.saveFeed();
            await ctx.saveChat();
            decorate();
        } finally {
            writing = false;
        }
    }

    /** @param {boolean} live событие в открытом чате (а не его загрузка): новое считается непрочитанным */
    function sync(live) {
        const ctx = currentChat();
        updatePrompt();
        if (ctx) {
            const list = threads();
            const allowAdd = !!d.getSettings().in;
            if (allowAdd || mirrored.size) {
                const r = reconcileSms({ chat: ctx.chat, threads: list, hidden: d.getHidden(), env: env(ctx), allowAdd });
                if (r.changed) {
                    r.emptied.forEach(t => list.splice(list.indexOf(t), 1));
                    if (live) r.added.forEach(({ thread, message }) => { if (message.sender !== 'user') thread.unread = (thread.unread || 0) + 1; });
                    d.setHidden(r.hidden);
                    remember();
                    d.saveFeed();
                    d.render();
                }
            }
        }
        decorate();
    }

    function scheduleSync(live = true) {
        syncLive = syncLive || live;
        clearTimeout(syncTimer);
        syncTimer = setTimeout(() => {
            const wasLive = syncLive;
            syncLive = false;
            sync(wasLive);
        }, 60);
    }

    function decorate() {
        const ctx = d.getContext();
        if (!ctx?.chat) return;
        const e = env(ctx);
        const route = (sms, el) => routeSms({ ...sms, byUser: el.closest('.mes')?.getAttribute('is_user') === 'true' }, { ...e, threads: threads() });
        const groupOf = target => threads().find(th => th.isGroup && th.handle === target?.handle);

        const describe = (sms, el) => {
            const target = route(sms, el);
            // Игрок в разговоре не участвует — показываем обоих
            if (!target) {
                const mes = ctx.chat[el.closest('.mes')?.getAttribute('mesid')]?.mes;
                const { key, title, room, people, speaker, right } = describeTalk(sms, scanSms(mes), e);
                return { key, title, speaker, right, mine: false, isGroup: room, pair: room ? null : people, names: true };
            }
            const group = groupOf(target);
            const title = group ? group.name : target.isUser ? sms.to : sms.from;
            const { avatar, color } = group || target.person || {};
            return { key: target.handle, mine: target.isUser, title, avatar, color, isGroup: !!group, names: !!group };
        };
        document.querySelectorAll('#chat .mes_text').forEach(el => decorateSms(el, sms => describe(sms, el)));

        // Шапка карточки открывает переписку в NOVA, если она там есть
        const cards = [...document.querySelectorAll('#chat .nova-sms')];
        cards.forEach(card => {
            const head = card.querySelector('.nova-sms-head');
            const thread = threads().find(th => th.handle === card.dataset.key);
            const exists = !!thread;
            paintSms(card, d.getTheme(thread));
            head.disabled = !exists;
            head.title = exists ? d.t('Открыть в NOVA') : '';
            head.onclick = ev => { ev.stopPropagation(); d.openThread(card.dataset.key); };
            card.querySelector('.nova-sms-reply')?.remove();
        });

        // Ответить можно каждому, кто написал в последнем сообщении с SMS, — если последнее слово не за игроком
        const lastMessage = cards.at(-1)?.closest('.mes');
        const latest = new Map(cards.filter(card => card.closest('.mes') === lastMessage).map(card => [card.dataset.key, card]));
        latest.forEach(card => {
            const target = route({ from: card.dataset.from, to: card.dataset.to }, card);
            if (!target || target.isUser) return;
            const reply = document.createElement('button');
            reply.type = 'button';
            reply.className = 'nova-sms-reply';
            reply.textContent = d.t('Ответить');
            reply.onclick = ev => { ev.stopPropagation(); composer.open(groupOf(target)?.name || target.person?.chatName || target.person?.name || card.dataset.from); };
            card.append(reply);
        });
    }

    /** Подсказка модели, как писать SMS и какие есть беседы. Без «Из чата в NOVA» не тратит ни токена. */
    function updatePrompt() {
        const IN_CHAT = 1;
        const ctx = d.getContext();
        const profiles = d.getProfiles();
        // Пока открыт другой чат, беседы в памяти ещё чужие
        const groups = !d.isFeedOfCurrentChat() ? [] : threads().filter(th => th.isGroup).map(th => ({
            name: th.name,
            members: (th.participants || []).map(h => profiles.find(p => p.handle.toLowerCase() === h.toLowerCase()))
                .filter(p => p && !p.isUser).map(p => p.chatName || p.name),
        }));
        ctx?.setExtensionPrompt?.(PROMPT_KEY, d.getSettings().in ? d.instruction(groups) : '', IN_CHAT, d.getSettings().depth ?? DEFAULT_SMS_DEPTH);
    }

    function applySettings() {
        composer.close();
        composer.toggleButton(!!(d.getSettings().in || d.getSettings().out));
        updatePrompt();
    }

    /**
     * Наблюдатель срабатывает до кадра, поэтому сырой «[SMS A → B]» на экране не мелькает.
     * Во время ответа не вмешиваемся: Таверна переписывает текст на каждом куске.
     */
    function watchChat() {
        const chat = document.getElementById('chat');
        if (!chat) return;
        const raw = /\[\s*(?:SMS|СМС)\s/iu;
        new MutationObserver(records => {
            if (document.body.dataset.generating) return;
            const fresh = records.some(r => [...r.addedNodes].some(n => raw.test(n.textContent)));
            if (!fresh || ![...chat.querySelectorAll('.mes_text')].some(el => raw.test(el.textContent) && !el.querySelector('textarea'))) return;
            // Сообщения рисуются раньше события смены чата — личка в памяти ещё от прежнего
            if (!d.isFeedOfCurrentChat()) d.loadFeed();
            decorate();
        }).observe(chat, { childList: true, subtree: true });
    }

    function start() {
        watchChat();
        const { eventSource, eventTypes: e } = d.getContext();
        [e.MESSAGE_SENT, e.USER_MESSAGE_RENDERED, e.CHARACTER_MESSAGE_RENDERED, e.MESSAGE_EDITED, e.MESSAGE_UPDATED, e.MESSAGE_SWIPED, e.MESSAGE_DELETED, e.MESSAGE_SWIPE_DELETED]
            .filter(Boolean).forEach(name => eventSource.on(name, () => scheduleSync()));
        if (e.MORE_MESSAGES_LOADED) eventSource.on(e.MORE_MESSAGES_LOADED, decorate);
        // Раньше отрисовки и сборки промпта: ST ждёт обработчики этого события
        eventSource.on(e.MESSAGE_SENT, index => composer.convert(index));
        applySettings();
    }

    return { start, remember, noteChanges, scheduleSync, scheduleFlush, applySettings };
}
