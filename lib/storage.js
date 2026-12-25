// Хранение: чистые куски — очистка сохранённых NPC, миграция папок, снимки ленты,
// сопоставление поста с профилем. Состояние и ST-контекст остаются в index.js.
import { safeColor, cleanHandle } from './sanitize.js';

/**
 * Старые сохранённые NPC могли получить от модели что угодно (разметку в имени,
 * цвет с url(), внешнюю аватарку). Приводим к безопасному виду при каждой загрузке.
 */
export function sanitizeStoredNpc(n) {
    if (!n || typeof n !== 'object') return;
    if (/^https?:\/\//i.test(String(n.avatar || ''))) n.avatar = '';
    n.color = safeColor(n.color, '#607d8b');
    if (typeof n.name === 'string') n.name = n.name.replace(/[<>]/g, '');
    if (typeof n.handle === 'string') n.handle = cleanHandle(n.handle) || n.handle.replace(/[<>"'`]/g, '');
    if (typeof n.desc === 'string') n.desc = n.desc.replace(/[<>]/g, '');
    if (typeof n.style === 'string') n.style = n.style.replace(/[<>]/g, '');
}

/**
 * Раньше папка держала ОДИН chatId. Переносим на список chatIds:
 * папка активна в каждом чате, где её когда-либо активировали.
 */
export function migrateFolderChatIds(folders) {
    (folders || []).forEach(f => {
        if (!f || Array.isArray(f.chatIds)) return; // уже мигрировано
        if (typeof f.chatId === 'string' && f.chatId) {
            // 'archive_...' — старый хак «убрать из архива вручную»: ни к одному чату
            f.chatIds = f.chatId.startsWith('archive_') ? [] : [f.chatId];
        } else {
            f.chatIds = null; // никогда не была привязана — видна везде
        }
    });
}

export const FEED_BACKUPS_MAX = 2;

/**
 * Снимок ленты чата в список резервных копий. Не плодим дубликаты: если число
 * постов и переписок не изменилось — пропускаем. Максимум `max` снимков:
 * каждый — полная лента, а настройки Таверна пересылает целиком при любом сохранении.
 * Возвращает true, если снимок добавлен.
 */
export function pushFeedBackup(list, entry, now = Date.now(), max = FEED_BACKUPS_MAX) {
    while (list.length > max) list.shift();
    const postsCount = (entry.feedPosts || []).length;
    const threadsCount = (entry.dmThreads || []).length;
    const last = list[list.length - 1];
    if (last && last.postsCount === postsCount && last.threadsCount === threadsCount) return false;
    list.push({ time: now, postsCount, threadsCount, data: structuredClone(entry) });
    while (list.length > max) list.shift();
    return true;
}

/** Карты «по хэндлу» и «по имени» для сопоставления поста с живым профилем. */
export function buildProfileLookup(activeProfiles) {
    const profiles = activeProfiles || [];
    const handleMap = {};
    const nameMap = {};
    profiles.forEach(ap => {
        if (ap.handle) handleMap[ap.handle.toLowerCase()] = ap;
        if (ap.name) nameMap[ap.name.toLowerCase()] = ap;
    });
    return { activeProfiles: profiles, handleMap, nameMap };
}

/** Профиль для поста/ответа/треда: хэндл точнее имени, поэтому проверяется вторым. */
export function matchProfileFor(item, lookup) {
    let matched = lookup.nameMap[String(item?.name || '').toLowerCase()];
    const byHandle = lookup.handleMap[String(item?.handle || '').toLowerCase()];
    if (byHandle) matched = byHandle;
    return matched;
}

/**
 * Копия поста/ответа/треда без аватарки — но только если её можно восстановить
 * по профилю (та же строка лежит в нём). Аватарки удалённых персонажей остаются.
 */
export function slimForStorage(item, lookup) {
    if (!item || typeof item !== 'object') return item;
    const matched = matchProfileFor(item, lookup);
    const copy = { ...item };
    if (item.avatar && matched?.avatar === item.avatar) delete copy.avatar;
    if (Array.isArray(item.replies)) copy.replies = item.replies.map(r => slimForStorage(r, lookup));
    return copy;
}

/**
 * Подставляет в посты, ответы и переписки актуальные имя/хэндл/аватар по профилям.
 * Меняет данные на месте; true — если что-то реально изменилось (аватарка восстанавливается молча).
 */
export function applyProfilesToFeed(feedPosts, dmThreads, lookup, resolveAuthorProfile) {
    const { activeProfiles, handleMap, nameMap } = lookup;
    if (!activeProfiles.length || (!feedPosts.length && !dmThreads.length)) return false;

    let changed = false;

    const patchReplies = (replies) => {
        if (!replies) return;
        replies.forEach(reply => {
            if (!reply || typeof reply !== 'object') return;
            const currentH = (reply.handle || '').toLowerCase();
            const currentN = (reply.name || '').toLowerCase();
            let matchedProfile = nameMap[currentN];
            if (handleMap[currentH]) matchedProfile = handleMap[currentH];

            // Починка старых записей: у вложенных ответов профиль мог вообще не проставиться
            if (!reply.handle || !reply.name) {
                const resolved = resolveAuthorProfile(reply.author_handle ?? reply.authorHandle ?? reply.handle, activeProfiles, reply.name);
                reply.handle = resolved.handle;
                reply.name = resolved.name;
                reply.avatar = resolved.avatar || '';
                reply.color = resolved.color || reply.color || '#333';
                if (!Array.isArray(reply.replies)) reply.replies = [];
                changed = true;
            } else if (matchedProfile) {
                // Аватарка — производная от профиля, в настройках её нет (см. saveFeed).
                // Подставляем всегда и НЕ помечаем changed: иначе каждая загрузка ленты
                // тут же дёргала бы сохранение просто потому, что её пришлось восстановить.
                if (matchedProfile.avatar) reply.avatar = matchedProfile.avatar;
                if (reply.handle !== matchedProfile.handle || reply.name !== matchedProfile.name) {
                    reply.handle = matchedProfile.handle;
                    reply.name = matchedProfile.name;
                    changed = true;
                }
            }
            if (reply.replies) patchReplies(reply.replies);
        });
    };

    feedPosts.forEach(post => {
        const currentH = (post.handle || '').toLowerCase();
        const currentN = (post.name || '').toLowerCase();
        let matchedProfile = nameMap[currentN];
        if (handleMap[currentH]) matchedProfile = handleMap[currentH];

        if (matchedProfile) {
            // См. комментарий у ответов выше — аватарка восстанавливается молча
            if (matchedProfile.avatar) post.avatar = matchedProfile.avatar;
            if (post.handle !== matchedProfile.handle || post.name !== matchedProfile.name) {
                post.handle = matchedProfile.handle;
                post.name = matchedProfile.name;
                changed = true;
            }
        }
        patchReplies(post.replies);
    });

    dmThreads.forEach(thread => {
        if (thread.isGroup) return;
        const currentH = (thread.handle || '').toLowerCase();
        const currentN = (thread.name || '').toLowerCase();
        let matchedProfile = nameMap[currentN];
        if (handleMap[currentH]) matchedProfile = handleMap[currentH];

        if (matchedProfile) {
            // См. комментарий у ответов выше — аватарка восстанавливается молча
            if (matchedProfile.avatar) thread.avatar = matchedProfile.avatar;
            if (thread.handle !== matchedProfile.handle || thread.name !== matchedProfile.name) {
                thread.handle = matchedProfile.handle;
                thread.name = matchedProfile.name;
                changed = true;
            }
        }
    });

    return changed;
}

/** Переименование/смена аватарки профиля: обновляет его посты, ответы и переписки. true — если менялось. */
export function syncProfileInFeed(feedPosts, dmThreads, oldHandle, newProfile) {
    if (!oldHandle || !newProfile || !newProfile.handle) return false;
    const oldH = oldHandle.toLowerCase();
    let changed = false;

    const isOld = handle => String(handle || '').toLowerCase() === oldH;
    // Отметки и репосты внутри сторис — и в самой сторис, и в её снимке в личке
    const syncStory = (story) => {
        [...(story?.mentions || []), story?.repost].filter(p => p && isOld(p.handle)).forEach(p => {
            p.handle = newProfile.handle;
            if (newProfile.name) p.name = newProfile.name;
            changed = true;
        });
    };

    const syncReplies = (replies) => {
        if (!replies) return;
        replies.forEach(reply => {
            if ((reply.handle || '').toLowerCase() === oldH) {
                reply.handle = newProfile.handle;
                if (newProfile.name) reply.name = newProfile.name;
                if (newProfile.avatar) reply.avatar = newProfile.avatar;
                changed = true;
            }
            if (reply.replies) syncReplies(reply.replies);
        });
    };

    feedPosts.forEach(post => {
        if ((post.handle || '').toLowerCase() === oldH) {
            post.handle = newProfile.handle;
            if (newProfile.name) post.name = newProfile.name;
            if (newProfile.avatar) post.avatar = newProfile.avatar;
            changed = true;
        }
        syncReplies(post.replies);
        syncStory(post);
    });

    dmThreads.forEach(thread => {
        (thread.messages || []).forEach(m => {
            syncStory(m.storyReply);
            syncStory(m.storyMention);
            (m.reactions || []).filter(r => isOld(r.by)).forEach(r => {
                r.by = newProfile.handle;
                if (newProfile.name) r.name = newProfile.name;
                changed = true;
            });
        });
        if (thread.isGroup) {
            // Иначе после смены ника герой выпадает из состава беседы
            const seat = (thread.participants || []).findIndex(h => (h || '').toLowerCase() === oldH);
            if (seat !== -1) {
                thread.participants[seat] = newProfile.handle;
                changed = true;
            }
            (thread.messages || []).forEach(m => {
                if ((m.sender_handle || '').toLowerCase() !== oldH) return;
                m.sender_handle = newProfile.handle;
                if (newProfile.name) m.sender_name = newProfile.name;
                changed = true;
            });
        } else if ((thread.handle || '').toLowerCase() === oldH) {
            thread.handle = newProfile.handle;
            if (newProfile.name) thread.name = newProfile.name;
            if (newProfile.avatar) thread.avatar = newProfile.avatar;
            changed = true;
        }
    });

    return changed;
}

/** Картинка, которую рисовали, когда страницу закрыли: вместо вечного спиннера — «Повторить». */
export function settleImage(item) {
    if (!item || typeof item !== 'object') return false;
    const stuck = !!(item.imagePending || item.imageRegenerating || item.awaitingCommandPhoto || item.awaitingTrackCorrection);
    if (!stuck) return false;
    if (item.imagePending && !item.image) {
        item.imagePrompt = String(item.image_prompt || item.imagePrompt || '').trim();
        item.imageFailed = true;
    }
    ['imagePending', 'imageRegenerating', 'imageQueuePos', 'imageQueueTotal', 'imageQueueActive', 'image_prompt', 'awaitingCommandPhoto', 'awaitingTrackCorrection']
        .forEach(key => delete item[key]);
    return true;
}

/** То же для всей ленты и лички. true — если что-то поправили. */
export function settleImages(feedPosts, dmThreads) {
    let changed = false;
    const walk = items => (items || []).forEach(item => {
        if (settleImage(item)) changed = true;
        if (item?.replies) walk(item.replies);
    });
    walk(feedPosts);
    (dmThreads || []).forEach(thread => walk(thread?.messages));
    return changed;
}

// Всё, что хранится отдельно по чатам
const CHAT_STORES = ['chatFeeds', 'chatFeedBackups', 'relationshipsByChat'];

/** Имя файла чата из события Таверны → chatId. Недопустимые символы сервер выбрасывает — и мы тоже. */
export function chatIdFromFile(file) {
    // eslint-disable-next-line no-control-regex
    return String(file || '').replace(/\.jsonl$/i, '').replace(/[/?<>\\:*|"\x00-\x1f\x80-\x9f]/g, '');
}

/** Чат переименовали: лента, копии, отношения и привязка папок переезжают на новое имя. */
export function moveChatData(store, folders, from, to) {
    if (!from || !to || from === to) return false;
    let moved = false;
    CHAT_STORES.forEach(key => {
        const map = store?.[key];
        if (!map || !Object.hasOwn(map, from)) return;
        map[to] = map[from];
        delete map[from];
        moved = true;
    });
    (folders || []).forEach(folder => {
        if (!Array.isArray(folder?.chatIds) || !folder.chatIds.includes(from)) return;
        folder.chatIds = [...new Set(folder.chatIds.map(id => (id === from ? to : id)))];
        moved = true;
    });
    return moved;
}

/** Чат удалили: убирает его данные. @returns {Array} убранное — чтобы освободить картинки */
export function dropChatData(store, chatId) {
    return CHAT_STORES.filter(key => store?.[key] && Object.hasOwn(store[key], chatId)).map(key => {
        const removed = store[key][chatId];
        delete store[key][chatId];
        return removed;
    });
}

/**
 * Ленты других чатов того же героя: импорт и копия чата заводят новый файл, а лента остаётся у старого.
 * @returns {Array<{chatId: string, label: string, posts: number}>} сначала самые большие
 */
export function findSiblingFeeds(feeds, chatId, characterName) {
    const prefix = `${characterName} - `;
    return Object.entries(feeds || {})
        .filter(([id, entry]) => characterName && id !== chatId && id.startsWith(prefix) && entry?.feedPosts?.length)
        .map(([id, entry]) => {
            const date = id.slice(prefix.length).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
            return {
                chatId: id,
                label: date ? `${date[3].padStart(2, '0')}.${date[2].padStart(2, '0')}.${date[1]}` : id.slice(prefix.length),
                posts: entry.feedPosts.length,
            };
        })
        .sort((a, b) => b.posts - a.posts);
}
