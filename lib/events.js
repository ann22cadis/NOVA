/**
 * Выгрузка событий соцсети в чат: что накопилось с прошлого раза, как это превратить в текст,
 * как найти уже вставленные блоки. Состояние (ленту, переписки, профили) получает параметрами.
 */
import { describePostExtras } from './post-extras.js';
import { normHandle } from './sanitize.js';
import { describeStory } from './stories.js';
import { describeReactions } from './dm-extras.js';

/** Новый экземпляр: у глобальной регулярки живёт lastIndex и её нельзя переиспользовать. */
export function contextMarkerRegex(labelsAlternation, trailing = false) {
    return new RegExp(
        `<span class="nova-hidden-context"[^>]*>\\[(${labelsAlternation}): ([\\s\\S]*?)\\]<\\/span>${trailing ? '\\s*' : ''}`,
        'g'
    );
}

/**
 * Что накопилось в NOVA с прошлой выгрузки в чат конкретным способом.
 * @param {string} mark MARK_SUMMARY или MARK_INSERT
 * @returns {{posts: Array, threads: Array<{thread: Object, messages: Array}>}}
 */
export function collectUnsyncedEvents(feedPosts, dmThreads, mark) {
    let posts = [];
    if (feedPosts && feedPosts.length > 0) {
        // feedPosts хранится новыми вперёд: всё, что лежит ДО метки, ещё не выгружено
        const lastIdx = feedPosts.findIndex(p => p[mark]);
        posts = lastIdx !== -1 ? feedPosts.slice(0, lastIdx) : feedPosts.slice(0, 15);
    }

    const threads = [];
    (dmThreads || []).forEach(t => {
        if (!t?.messages?.length) return;
        let lastIdx = -1;
        for (let i = t.messages.length - 1; i >= 0; i--) {
            if (t.messages[i][mark]) { lastIdx = i; break; }
        }
        // chat — модель и так видит их в самом чате, toChat — вот-вот там окажутся (lib/chat-sms.js)
        const messages = (lastIdx !== -1 ? t.messages.slice(lastIdx + 1) : t.messages.slice(-15)).filter(m => !m.chat && !m.toChat);
        if (messages.length) threads.push({ thread: t, messages });
    });

    return { posts, threads };
}

/**
 * Разворачивает события в текст. Возвращает три куска отдельно, потому что
 * пересказу они уходят как разные секции промпта, а дословной вставке — подряд.
 *
 * Легенда обязательна в обоих режимах: ники в соцсети сплошь и рядом не совпадают
 * с именами персонажей («@nanami_apologist» → Нанами Кенто), и без расшифровки
 * модель ролеплея видит просто набор строк и путает, кто с кем говорил.
 * @returns {{legend: string, feed: string, dms: string}}
 */
export function describeEvents(events, { L, profiles, describePostAge, describeDMMessage }) {
    // Всё это уходит прямо в чат ролевой — значит, L на её языке
    const userProfile = profiles.find(p => p.isUser) || { name: L.playerWord, handle: '@user', isUser: true };

    const seen = [];
    const fallbackNames = {};
    const remember = (handle, name) => {
        const key = normHandle(handle);
        if (!key) return;
        if (!seen.includes(key)) seen.push(key);
        if (name && !fallbackNames[key]) fallbackNames[key] = String(name);
    };
    // Имя для выгрузки берём таверновское (chatName), а не то, что выставлено
    // в профиле соцсети: ролеплей знает персонажа под именем из карточки,
    // и расшифровка ника обязана указывать именно на него
    const realName = (key, fallback) => {
        const profile = profiles.find(p => normHandle(p.handle) === key);
        return profile?.chatName || profile?.name || fallback || fallbackNames[key];
    };
    const label = (handle, name) => {
        const key = normHandle(handle);
        const shown = realName(key, name);
        // Имени нет вообще — не дублируем ник сам в себя видом «@gojo (@gojo)»
        return shown ? `${shown} (@${key})` : `@${key}`;
    };
    const flat = text => String(text || '').replace(/\s+/g, ' ').trim();

    // --- Лента ---
    const feedLines = [];
    const pushReplies = (replies, depth) => {
        (replies || []).forEach(r => {
            if (!r) return;
            remember(r.handle, r.name);
            const text = flat(r.text);
            if (text) feedLines.push(`${'  '.repeat(depth)}${L.chat.replyFrom(label(r.handle, r.name))}: ${text}`);
            pushReplies(r.replies, depth + 1);
        });
    };

    // В ленте новые сверху, а читать событиям положено от старых к новым
    [...(events.posts || [])].reverse().forEach(post => {
        if (!post) return;
        remember(post.handle, post.name);
        const text = flat(post.text);
        const extras = describePostExtras(post, L.chat);
        if (!text && !post.image && !extras) return;
        const units = L.chat.units;
        const age = describePostAge(post, units);
        const when = age ? (age === units.justNow ? age : L.chat.ago(age)) : '';
        // Полный промпт, а не «прикреплено изображение» без подробностей: модель,
        // читающая саммари в основном чате, иначе не знает, что именно на фото
        const imagePrompt = flat(post.imagePrompt || '');
        const image = post.image ? ` (${L.chat.imageAttached(imagePrompt)})` : '';
        feedLines.push(`${when ? when + ' · ' : ''}${label(post.handle, post.name)}: ${text}${image}${extras}`);
        pushReplies(post.replies, 1);
    });

    // --- Сторис ---
    (events.stories || []).forEach(story => {
        remember(story.handle, story.name);
        const age = describePostAge(story, L.chat.units);
        const when = age ? `${age === L.chat.units.justNow ? age : L.chat.ago(age)} · ` : '';
        const what = describeStory(story, L.chat);
        if (what) feedLines.push(`${when}${L.chat.storyFrom(label(story.handle, story.name), story.friends)}: ${what}`);
    });

    // --- Личные сообщения ---
    const dmLines = [];
    (events.threads || []).forEach(({ thread, messages }) => {
        if (!messages?.length) return;
        if (thread.isGroup) {
            // Участник мог за эту выгрузку не написать ни слова — в легенду он
            // всё равно нужен, иначе в составе беседы висит нерасшифрованный ник
            const members = (thread.participants || [])
                .map(h => { remember(h, null); return label(h, null); })
                .join(', ');
            dmLines.push(L.chat.groupChat(thread.name, members));
        } else {
            remember(thread.handle, thread.name);
            dmLines.push(L.chat.dmWith(label(thread.handle, thread.name)));
        }
        messages.forEach(m => {
            const isUser = m.sender === 'user';
            // В группе автор каждой реплики свой — брать имя треда нельзя,
            // иначе вся беседа выглядит монологом одного собеседника
            const handle = isUser ? userProfile.handle : (m.sender_handle || thread.handle);
            const name = isUser ? userProfile.name : (m.sender_name || thread.name);
            remember(handle, name);
            // describeDMMessage знает про переводы денег и картинки — у них пустой text
            const text = flat(describeDMMessage(m));
            if (text) dmLines.push(`  ${label(handle, name)}: ${text}`);
        });
    });

    // --- Легенда: только те, кто реально встретился выше ---
    // Голая расшифровка «ник — имя», без пояснений про роли: задача легенды —
    // связать ник с именем, остальное модель и так видит по самим репликам
    const legendLines = seen.map(key => {
        const name = realName(key, null);
        return name ? `@${key} — ${name}` : null;
    }).filter(Boolean);

    return {
        legend: legendLines.join('\n'),
        feed: feedLines.join('\n'),
        dms: dmLines.join('\n'),
    };
}

/**
 * Ставит метку «выгружено» на самый свежий пост и последнее сообщение каждой переписки,
 * снимая её с остальных. Только данные — перерисовку и сохранение делает вызывающий.
 */
export function markLatestAsSynced(feedPosts, dmThreads, mark) {
    if (feedPosts && feedPosts.length > 0) {
        feedPosts.forEach(p => delete p[mark]);
        feedPosts[0][mark] = true;
    }
    (dmThreads || []).forEach(t => {
        if (!t?.messages?.length) return;
        t.messages.forEach(m => delete m[mark]);
        t.messages[t.messages.length - 1][mark] = true;
    });
}

/**
 * Сообщение ЛС одной строкой — для истории переписки в промпте и для вставки в чат.
 * Служебные пометки на языке ролевой L (L.chat, L.code, L.locale): в чат они попадают как есть.
 */
export function describeDMMessage(msg, env) {
    const c = env.L.chat;
    const said = msg?.storyMention ? c.storyMention(describeStory(msg.storyMention, c)) : describeMessageBody(msg, env);
    const about = msg?.storyReply ? `${c.storyReply(describeStory(msg.storyReply, c))} ` : '';
    return `${about}${said}${describeReactions(msg, c)}`.trim();
}

function describeMessageBody(msg, { L, getDMTheme, formatMoney }) {
    const c = L.chat;
    if (msg?.avatarSuggestion) {
        const s = msg.avatarSuggestion;
        const status = s.status === 'accepted' ? c.avatarAccepted
            : s.status === 'declined' ? c.avatarDeclined
            : c.avatarPending;
        return c.avatarSuggested(status);
    }
    if (msg?.wallpaperChange) {
        return c.wallpaperSet;
    }
    if (msg?.themeChange) {
        const theme = getDMTheme(msg.themeChange.themeId);
        // Названия тем — часть интерфейса и пока только русские; английской
        // ролевой отдаём id темы («forest»), он и так человекочитаемый
        return c.themeSet(L.code === 'ru' ? theme.name : theme.id);
    }
    if (msg?.sticker) {
        return c.sticker(msg.sticker.name, msg.sticker.packName);
    }
    if (msg?.transfer) {
        const amount = formatMoney(msg.transfer.amount, msg.transfer.currency, L.locale);
        const note = String(msg.transfer.note || '').trim();
        const to = String(msg.transfer.to_name || msg.transfer.to || '').trim();
        const dir = msg.sender === 'user' ? c.transferOut(amount, to) : c.transferIn(amount);
        return c.transfer(dir, note);
    }
    if (msg?.musicShare?.tracks?.length) {
        const fromUser = msg.sender === 'user';
        const list = msg.musicShare.tracks.join(', ');
        return msg.musicShare.playlistName
            ? c.playlistShared(fromUser, msg.musicShare.playlistName, list)
            : c.trackShared(fromUser, list);
    }
    const text = String(msg?.text || '').trim();
    if (msg?.voice) return c.voice(text);
    if (!msg?.image) return text;
    // Полный промпт, а не «прикреплено изображение» без подробностей: модель,
    // читающая саммари в основном чате, иначе не знает, что именно на фото
    const imagePrompt = String(msg.imagePrompt || '').trim().replace(/\s+/g, ' ');
    return text ? c.imageInText(text, imagePrompt) : c.imageOnly(imagePrompt);
}
