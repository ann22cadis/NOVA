// Сторис на экране: кружки над лентой, просмотр и окно «Новая сторис».
// Данные и запросы приходят параметрами, правила — в lib/stories.js.
import { escapeHtml, safeColor } from './sanitize.js';
import { STORY_COLORS } from './stories.js';
import { REACTIONS } from './dm-extras.js';

const STORY_MS = 6000;
const HOLD_MS = 220;

const icon = name => `<i class="fa-solid ${name}"></i>`;
const node = html => {
    const box = document.createElement('template');
    box.innerHTML = html.trim();
    return box.content.firstElementChild;
};

/** Сторис над сообщением, которым на неё ответили, или отметка в сторис (mention) — тогда она сама и есть сообщение. */
export function renderStoryQuote(ref, isUser, t, { mention = false } = {}) {
    const thumb = ref.thumbnail
        ? `<img src="${escapeHtml(ref.thumbnail)}" alt="">`
        : `<span class="nova-story-quote-text" style="background:${safeColor(ref.bg, STORY_COLORS[0])}">${ref.text ? escapeHtml(ref.text) : icon('fa-image')}</span>`;
    const label = mention ? t('Вас отметили в сторис') : isUser ? t('Вы ответили на сторис') : t('Ответ на вашу сторис');
    return `<button type="button" class="nova-story-quote${isUser ? ' mine' : ''}${mention ? ' mention' : ''}" data-story="${escapeHtml(ref.id)}">${label}${thumb}</button>`;
}

/**
 * @param {object} deps
 * @param {(ru: string) => string} deps.t
 * @param {HTMLElement} deps.host куда класть полноэкранные окна
 * @param {() => Array} deps.getGroups кружки (lib/stories.js, groupStories)
 * @param {(id: string) => object|undefined} deps.getStory
 * @param {(story: object) => string} deps.age
 * @param {(person: object, size: number) => string} deps.avatar
 * @param {(e: string) => string} deps.emoji реакция картинкой
 * @param {() => string} deps.userHandle
 * @param {() => Array} deps.people кого можно отметить
 * @param {(story: object) => object} deps.makeRepost снимок чужой сторис для своей
 * @param {() => boolean} deps.canDraw
 * @param {(id: string) => Promise<void>} deps.draw нарисовать фото сторис; ошибка — не вышло
 * @param {(story: object) => void} deps.onSeen
 * @param {(story: object, text: string) => void} deps.onReply
 * @param {(story: object) => void} deps.onDelete
 * @param {(viewer: object) => void} deps.onViewer нажали на того, кто посмотрел
 * @param {(actions: Array, anchor: Element) => void} deps.menu
 * @param {(text: string, onOk: () => void, ok: string) => void} deps.confirm
 * @param {(file: File) => Promise<string>} deps.readImage файл → data URL
 * @param {() => Promise<string|null>} deps.askPrompt
 * @param {(prompt: string) => Promise<string>} deps.drawImage описание → data URL
 * @param {(draft: object) => Promise<void>} deps.publish
 * @param {(message: string) => void} deps.onError
 */
export function createStoriesView(deps) {
    const { t, host } = deps;
    let view = null; // открытый просмотр: { el, order, k, i, ... }
    let maker = null;
    const failed = new Set(); // сторис, чьё фото в этот раз не нарисовалось

    // ─── Кружки ────────────────────────────────────────────────────────────────

    function renderTray(container) {
        const old = container.querySelector('.nova-stories');
        const scroll = old?.scrollLeft || 0;
        const tray = node('<div class="nova-stories"></div>');
        deps.getGroups().forEach(group => {
            const empty = !group.items.length;
            const state = empty ? 'none' : group.seen ? 'seen' : group.friends ? 'friends' : '';
            const name = group.own ? t('Вы') : group.person.name;
            const item = node(`
                <button type="button" class="nova-story" title="${escapeHtml(empty ? t('Новая сторис') : name)}">
                    <span class="nova-story-ring ${state}">${deps.avatar(group.person, 52)}${empty ? `<span class="nova-story-plus">${icon('fa-plus')}</span>` : ''}</span>
                    <span class="nova-story-name">${escapeHtml(name)}</span>
                </button>`);
            item.addEventListener('click', () => (empty ? compose() : openGroup(group.person.handle)));
            tray.append(item);
        });
        if (old) old.replaceWith(tray); else container.prepend(tray);
        tray.scrollLeft = scroll;
    }

    /** Чужая сторис карточкой внутри своей. */
    const renderRepost = r => `
        <div class="nova-story-embed" style="background:${safeColor(r.bg, STORY_COLORS[0])}">
            ${r.image ? `<img src="${escapeHtml(r.image)}" alt="">` : `<p>${escapeHtml(r.text)}</p>`}
            <div class="nova-story-embed-who">${deps.avatar(r, 24)}<b>${escapeHtml(r.name)}</b></div>
        </div>`;
    const renderTags = handles => (handles.length ? `<div class="nova-story-tags">${handles.map(h => `<span>${escapeHtml(h)}</span>`).join('')}</div>` : '');

    // ─── Просмотр ──────────────────────────────────────────────────────────────

    function openGroup(handle, storyId = null) {
        // Порядок замораживаем: просмотренные кружки уезжают в конец прямо во время показа
        const order = deps.getGroups().filter(g => g.items.length).map(g => ({ own: g.own, person: g.person, ids: g.items.map(s => s.id) }));
        const k = order.findIndex(g => (storyId ? g.ids.includes(storyId) : g.person.handle === handle));
        if (k === -1) return false;
        close();
        view = { order, k: 0, i: 0, el: null, pause: new Set(), time: 0, shown: 0 };
        document.addEventListener('keydown', onKey, true);
        const i = storyId ? order[k].ids.indexOf(storyId) : firstUnseen(order[k]);
        show(k, i);
        return true;
    }

    const firstUnseen = group => Math.max(0, group.ids.findIndex(id => deps.getStory(id) && !deps.getStory(id).seen));

    function close() {
        if (!view) return;
        view.shown++;
        view.el?.remove();
        view = null;
        document.removeEventListener('keydown', onKey, true);
    }

    function next() {
        const { order, k, i } = view;
        if (i + 1 < order[k].ids.length) return show(k, i + 1);
        // Свои сторис — отдельный показ, за ними чужие не листаем
        if (order[k].own || !order[k + 1]) return close();
        show(k + 1, firstUnseen(order[k + 1]));
    }

    function prev() {
        const { order, k, i } = view;
        if (i > 0) return show(k, i - 1);
        if (k > 0 && !order[k - 1].own && !order[k].own) return show(k - 1, order[k - 1].ids.length - 1);
        show(k, 0);
    }

    function show(k, i) {
        const group = view.order[k];
        const story = deps.getStory(group.ids[i]);
        const shown = ++view.shown;
        const live = () => view && view.shown === shown;
        view.el?.remove();
        Object.assign(view, { k, i, time: 0, pause: new Set() });
        // Удалили или сменили чат, пока смотрели
        if (!story) return close();

        const waiting = !story.image && !!story.imagePrompt && deps.canDraw() && !failed.has(story.id);
        const plain = !story.image && !waiting && !story.repost;
        const tags = renderTags(story.mention ? [deps.userHandle()] : (story.mentions || []).map(m => m.handle));
        const words = plain ? story.text || t('Фото нет') : story.text;
        const root = view.el = node(`
            <section class="nova-story-view" tabindex="-1" role="dialog" aria-label="${t('Сторис')}">
                <div class="nova-story-frame" style="background:${plain || story.repost ? safeColor(story.bg, STORY_COLORS[0]) : '#111'}">
                    ${story.image ? `<img src="${escapeHtml(story.image)}" alt="">` : ''}
                    ${story.repost ? renderRepost(story.repost) : ''}
                    ${plain || story.repost ? '' : '<div class="nova-story-shade"></div>'}
                    ${waiting ? `<div class="nova-story-wait">${icon('fa-spinner fa-spin')}${t('Фото проявляется')}</div>` : ''}
                    ${plain ? `<div class="nova-story-big">${escapeHtml(words)}${tags}${story.imagePrompt && deps.canDraw() ? `<button type="button" class="nova-story-retry">${t('Нарисовать фото')}</button>` : ''}</div>` : ''}
                    <div class="nova-story-bars">${group.ids.map((_, j) => `<i><u style="width:${j < i ? 100 : 0}%"></u></i>`).join('')}</div>
                    <div class="nova-story-head">
                        ${deps.avatar(group.person, 34)}
                        <div class="nova-story-who">
                            <div><b>${group.own ? t('Ваша сторис') : escapeHtml(group.person.name)}</b><small>${escapeHtml(deps.age(story))}</small></div>
                            ${story.friends ? `<em>${t('Близкие друзья')}</em>` : ''}
                        </div>
                        ${group.own ? `<button type="button" class="nova-story-ico" data-do="add" title="${t('Новая сторис')}" aria-label="${t('Новая сторис')}">${icon('fa-plus')}</button>` : ''}
                        <button type="button" class="nova-story-ico" data-do="more" title="${t('Действия')}" aria-label="${t('Действия')}">${icon('fa-ellipsis')}</button>
                        <button type="button" class="nova-story-ico" data-do="close" title="${t('Закрыть')}" aria-label="${t('Закрыть')}">${icon('fa-xmark')}</button>
                    </div>
                    ${!plain && (words || tags) ? `<div class="nova-story-cap${story.repost ? ' center' : ''}">${tags}${escapeHtml(words)}</div>` : ''}
                </div>
                <button type="button" class="nova-story-arrow left" aria-label="${t('Назад')}">${icon('fa-chevron-left')}</button>
                <button type="button" class="nova-story-arrow right" aria-label="${t('Дальше')}">${icon('fa-chevron-right')}</button>
                <div class="nova-story-foot"></div>
            </section>`);
        host.append(root);
        const $ = s => root.querySelector(s);
        const { pause } = view;

        if (!waiting && !story.seen) deps.onSeen(story);
        if (waiting) {
            pause.add('wait');
            deps.draw(story.id)
                .catch(e => { failed.add(story.id); if (live()) deps.onError(t(e?.message || String(e))); })
                // Пока фото рисовалось, могли начать писать ответ — тогда картинку только подставляем
                .then(() => { if (live()) refresh(); });
        }
        const refresh = () => {
            const draft = $('.nova-story-reply input')?.value || '';
            show(k, i);
            if (!draft || !view) return;
            const input = view.el.querySelector('.nova-story-reply input');
            input.value = draft;
            input.focus();
            input.dispatchEvent(new Event('input'));
        };

        const img = $('.nova-story-frame > img');
        if (img && !img.complete) {
            pause.add('load');
            const ready = () => pause.delete('load');
            img.addEventListener('load', ready, { once: true });
            img.addEventListener('error', ready, { once: true });
        }

        $('.nova-story-retry')?.addEventListener('click', () => { failed.delete(story.id); show(k, i); });
        $('.nova-story-arrow.left').addEventListener('click', prev);
        $('.nova-story-arrow.right').addEventListener('click', next);
        $('[data-do="close"]').addEventListener('click', close);
        $('[data-do="add"]')?.addEventListener('click', () => { close(); compose(); });
        $('[data-do="more"]').addEventListener('click', e => deps.menu([{
            icon: 'fa-trash', label: t('Удалить'), danger: true,
            onClick: () => deps.confirm(t('Удалить сторис?'), () => { close(); deps.onDelete(story); }, t('Удалить')),
        }], e.currentTarget));

        wireTaps($('.nova-story-frame'), pause);
        if (group.own) footSeen(story, $('.nova-story-foot'), root, pause);
        else footReply(story, $('.nova-story-foot'), pause);
        fitKeyboard();
        root.focus({ preventScroll: true });

        const bar = root.querySelectorAll('.nova-story-bars u')[i];
        let last = performance.now();
        const tick = now => {
            if (!live()) return;
            // Вкладку сворачивали или поверх открыто меню — время не идёт
            const busy = pause.size || document.querySelector('#nova-item-action-menu, #nova-confirm-overlay');
            if (!busy) view.time += Math.min(now - last, 100);
            last = now;
            bar.style.width = `${Math.min(100, view.time / STORY_MS * 100)}%`;
            if (view.time >= STORY_MS) return next();
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }

    /** Тап слева — назад, справа — дальше, удержание — пауза без интерфейса. */
    function wireTaps(frame, pause) {
        let down = 0;
        let timer = 0;
        const release = () => {
            clearTimeout(timer);
            frame.classList.remove('hold');
            pause.delete('hold');
        };
        frame.addEventListener('pointerdown', e => {
            if (e.button || e.target.closest('button')) return;
            down = performance.now();
            pause.add('hold');
            timer = setTimeout(() => frame.classList.add('hold'), HOLD_MS);
        });
        frame.addEventListener('pointercancel', () => { down = 0; release(); });
        frame.addEventListener('pointerleave', () => { down = 0; release(); });
        frame.addEventListener('contextmenu', e => e.preventDefault());
        frame.addEventListener('pointerup', e => {
            if (!down) return;
            const long = performance.now() - down > HOLD_MS;
            down = 0;
            release();
            // Первый тап мимо поля только убирает клавиатуру
            if (pause.has('typing')) return document.activeElement?.blur();
            if (long) return;
            const box = frame.getBoundingClientRect();
            if (e.clientX - box.left < box.width / 3) prev(); else next();
        });
    }

    function footReply(story, foot, pause) {
        foot.innerHTML = `
            <div class="nova-story-emoji" hidden>${REACTIONS.map(e => `<button type="button" data-e="${e}" aria-label="${e}">${deps.emoji(e)}</button>`).join('')}</div>
            <form class="nova-story-reply">
                <input type="text" placeholder="${t('Ответить')}" aria-label="${t('Ответить')}" maxlength="1000" autocomplete="off">
                <button type="submit" class="nova-story-send" title="${t('Отправить')}" aria-label="${t('Отправить')}" hidden>${icon('fa-paper-plane')}</button>
                ${story.mention ? `<button type="button" class="nova-story-repost">${t('Добавить к себе')}</button>` : ''}
            </form>`;
        foot.querySelector('.nova-story-repost')?.addEventListener('click', () => { const repost = deps.makeRepost(story); close(); compose(repost); });
        const input = foot.querySelector('input');
        const emoji = foot.querySelector('.nova-story-emoji');
        const sendBtn = foot.querySelector('.nova-story-send');
        const send = text => { close(); deps.onReply(story, text); };
        input.addEventListener('focus', () => { pause.add('typing'); emoji.hidden = false; });
        input.addEventListener('blur', () => {
            pause.delete('typing');
            if (input.value.trim()) pause.add('draft');
            emoji.hidden = !input.value.trim();
        });
        input.addEventListener('input', () => {
            sendBtn.hidden = !input.value.trim();
            if (!input.value.trim()) pause.delete('draft');
        });
        // Нажатие на реакцию не должно успеть убрать фокус (и сам ряд) из-под пальца
        emoji.addEventListener('pointerdown', e => e.preventDefault());
        emoji.addEventListener('click', e => { const b = e.target.closest('button'); if (b) send(b.dataset.e); });
        foot.querySelector('form').addEventListener('submit', e => {
            e.preventDefault();
            if (input.value.trim()) send(input.value.trim());
        });
    }

    function footSeen(story, foot, root, pause) {
        const viewers = story.viewers || [];
        if (!viewers.length) {
            foot.innerHTML = `<div class="nova-story-seenby">${t('Пока никто не посмотрел')}</div>`;
            return;
        }
        foot.innerHTML = `<button type="button" class="nova-story-seenby"><span class="nova-story-stack">${viewers.slice(0, 3).map(v => deps.avatar(v, 28)).join('')}</span>${t('Посмотрели')} ${viewers.length}</button>`;
        foot.querySelector('button').addEventListener('click', () => {
            pause.add('sheet');
            const sheet = node(`
                <div class="nova-story-dim"><div class="nova-story-sheet"><h2>${t('Посмотрели')}</h2>${viewers.map((v, j) => `
                    <button type="button" class="nova-row" data-viewer="${j}">
                        ${deps.avatar(v, 42)}
                        <span class="nova-row-main"><span class="nova-row-title">${escapeHtml(v.name)}</span><span class="nova-row-sub">${escapeHtml(v.replied ? t('Ответ в личке') : v.note || v.handle)}</span></span>
                    </button>`).join('')}</div></div>`);
            sheet.addEventListener('click', e => {
                const row = e.target.closest('[data-viewer]');
                if (row) {
                    close();
                    deps.onViewer(viewers[Number(row.dataset.viewer)]);
                } else if (e.target === sheet) {
                    sheet.remove();
                    pause.delete('sheet');
                }
            });
            root.append(sheet);
        });
    }

    function onKey(e) {
        if (!view?.el || document.querySelector('#nova-item-action-menu, #nova-confirm-overlay')) return;
        const typing = e.target.matches?.('input, textarea');
        const act = { Escape: typing ? () => e.target.blur() : close, ArrowRight: typing ? null : next, ArrowLeft: typing ? null : prev }[e.key];
        if (!act) return;
        // Стрелками Таверна листает свайпы в чате под панелью
        e.preventDefault();
        e.stopPropagation();
        const sheet = view.el.querySelector('.nova-story-dim');
        if (sheet) { if (e.key === 'Escape') sheet.click(); return; }
        act();
    }

    // ─── Новая сторис ──────────────────────────────────────────────────────────

    /** @param {object|null} repost чужая сторис, которую выкладывают у себя (deps.makeRepost) */
    function compose(repost = null) {
        closeMaker();
        const state = {
            bg: STORY_COLORS[repost ? 5 : 0], friends: false, image: '', prompt: '', busy: false, repost,
            mentions: repost ? [{ handle: repost.handle, name: repost.name }] : [],
        };
        const root = maker = node(`
            <section class="nova-story-view nova-story-make${repost ? ' repost' : ''}" role="dialog" aria-label="${t('Новая сторис')}">
                <div class="nova-story-frame">
                    <div class="nova-story-head">
                        <div class="nova-story-who"><b>${t('Новая сторис')}</b></div>
                        <button type="button" class="nova-story-ico" data-do="close" title="${t('Закрыть')}" aria-label="${t('Закрыть')}">${icon('fa-xmark')}</button>
                    </div>
                    ${repost ? renderRepost(repost) : ''}
                    <div class="nova-story-type"><div class="nova-story-tags"></div><textarea rows="1" maxlength="300"></textarea></div>
                    <div class="nova-story-dots">${STORY_COLORS.map((c, i) => `<button type="button" style="background:${c}" data-color="${c}" aria-label="${t('Фон')} ${i + 1}"></button>`).join('')}</div>
                </div>
                <div class="nova-story-foot nova-story-acts">
                    <input type="file" accept="image/*" hidden>
                    ${repost ? '' : `<button type="button" class="nova-story-ico" data-do="photo" title="${t('Фото')}" aria-label="${t('Фото')}">${icon('fa-image')}</button>`}
                    ${deps.canDraw() && !repost ? `<button type="button" class="nova-story-ico" data-do="draw" title="${t('Сгенерировать')}" aria-label="${t('Сгенерировать')}">${icon('fa-wand-magic-sparkles')}</button>` : ''}
                    ${deps.people().length ? `<button type="button" class="nova-story-ico" data-do="tag" title="${t('Отметить')}" aria-label="${t('Отметить')}">${icon('fa-at')}</button>` : ''}
                    <button type="button" class="nova-story-aud"></button>
                    <button type="button" class="nova-story-go">${t('Выложить')}</button>
                </div>
            </section>`);
        host.append(root);
        const $ = s => root.querySelector(s);
        const frame = $('.nova-story-frame');
        const text = $('textarea');
        const file = $('input[type="file"]');

        const fit = () => {
            text.style.setProperty('height', 'auto', 'important');
            text.style.setProperty('height', `${text.scrollHeight}px`, 'important');
        };
        const paint = () => {
            root.classList.toggle('pic', !!state.image);
            frame.style.background = state.image ? '#111' : state.bg;
            frame.querySelectorAll(':scope > img, .nova-story-shade, .nova-story-wait').forEach(x => x.remove());
            if (state.image) frame.prepend(node(`<img src="${escapeHtml(state.image)}" alt="">`), node('<div class="nova-story-shade"></div>'));
            if (state.busy) frame.append(node(`<div class="nova-story-wait">${icon('fa-spinner fa-spin')}${t(state.busy)}</div>`));
            $('.nova-story-tags').innerHTML = state.mentions.map((m, i) => `<button type="button" data-tag="${i}" title="${t('Убрать отметку')}">${escapeHtml(m.handle)}</button>`).join('');
            text.placeholder = state.image || repost ? t('Подпись') : t('Напишите что-нибудь');
            root.querySelectorAll('[data-color]').forEach(b => b.classList.toggle('active', b.dataset.color === state.bg));
            const aud = $('.nova-story-aud');
            aud.classList.toggle('friends', state.friends);
            aud.textContent = state.friends ? t('Близким') : t('Всем');
            $('.nova-story-go').disabled = !!state.busy || (!state.image && !repost && !text.value.trim());
            fit();
        };
        const run = async (label, job) => {
            if (state.busy) return;
            state.busy = label;
            paint();
            try {
                await job();
            } catch (e) {
                console.error('[NOVA] Сторис', e);
                deps.onError(t(e?.message || String(e)));
            }
            state.busy = false;
            if (maker === root) paint();
        };

        file.addEventListener('change', () => {
            const picked = file.files?.[0];
            file.value = '';
            if (picked) run('Загрузка...', async () => { Object.assign(state, { image: await deps.readImage(picked), prompt: '' }); });
        });
        root.addEventListener('click', async e => {
            const btn = e.target.closest('button');
            if (!btn) { if (e.target.closest('.nova-story-frame')) text.focus(); return; }
            if (btn.dataset.color) { state.bg = btn.dataset.color; return paint(); }
            if (btn.dataset.tag) { state.mentions.splice(Number(btn.dataset.tag), 1); return paint(); }
            if (btn.dataset.do === 'tag') {
                return deps.menu(deps.people().map(p => {
                    const at = state.mentions.findIndex(m => m.handle === p.handle);
                    return {
                        icon: at === -1 ? '' : 'fa-check', label: `${p.name} ${p.handle}`,
                        onClick: () => {
                            if (at === -1) state.mentions.push({ handle: p.handle, name: p.name }); else state.mentions.splice(at, 1);
                            paint();
                        },
                    };
                }), btn);
            }
            if (btn.classList.contains('nova-story-aud')) { state.friends = !state.friends; return paint(); }
            if (btn.classList.contains('nova-story-go')) {
                return run('Загрузка...', async () => {
                    await deps.publish({ text: text.value.trim(), bg: state.bg, friends: state.friends, image: state.image, prompt: state.prompt, repost, mentions: state.mentions });
                    if (maker === root) closeMaker();
                });
            }
            if (btn.dataset.do === 'close') {
                if (!state.image && !text.value.trim()) return closeMaker();
                return deps.confirm(t('Удалить черновик сторис?'), closeMaker, t('Удалить'));
            }
            if (state.busy) return;
            if (btn.dataset.do === 'photo') {
                if (!state.image) return file.click();
                return deps.menu([
                    { icon: 'fa-image', label: t('Другое фото'), onClick: () => file.click() },
                    { icon: 'fa-trash', label: t('Убрать фото'), danger: true, onClick: () => { state.image = state.prompt = ''; paint(); } },
                ], btn);
            }
            if (btn.dataset.do === 'draw') {
                const prompt = String(await deps.askPrompt() || '').trim();
                if (prompt && maker === root) run('Генерируется', async () => { Object.assign(state, { image: await deps.drawImage(prompt), prompt }); });
            }
        });
        text.addEventListener('input', paint);
        paint();
        fitKeyboard();
        text.focus({ preventScroll: true });
    }

    function closeMaker() {
        maker?.remove();
        maker = null;
    }

    // iOS не ужимает страницу под клавиатуру — отступаем сами. На Android оба числа нулевые
    const vv = window.visualViewport;
    function fitKeyboard() {
        const root = maker || view?.el;
        if (!vv || !root) return;
        root.style.setProperty('--nova-kb-top', `${Math.max(0, Math.round(vv.offsetTop))}px`);
        root.style.setProperty('--nova-kb-bottom', `${Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))}px`);
    }
    vv?.addEventListener('resize', fitKeyboard);
    vv?.addEventListener('scroll', fitKeyboard);

    return {
        renderTray, compose,
        /** Открыть конкретную сторис; false — её уже нет. */
        openStory: id => openGroup(null, id),
        close: () => { close(); closeMaker(); },
    };
}
