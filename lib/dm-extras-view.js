// Голосовые и меню сообщения на экране. Данные и действия приходят параметрами, правила — в lib/dm-extras.js.
import { voiceClock, renderTranscript } from './dm-extras.js';

const LOADING_MS = 1500;
const TAP_MS = 320;

const node = html => {
    const box = document.createElement('template');
    box.innerHTML = html.trim();
    return box.content.firstElementChild;
};
const icon = (box, name) => { box.firstElementChild.className = `fa-solid ${name}`; };

/**
 * Проигрывание (без звука: идут только дорожка и время) и «расшифровка» уже готового текста.
 * @param {HTMLElement} list контейнер сообщений
 * @param {object} deps
 * @param {(el: Element) => object|undefined} deps.messageOf сообщение по его элементу
 * @param {() => boolean} deps.locked идёт выбор сообщений
 * @param {(message: object) => void} deps.onHeard
 */
export function wireVoices(list, { messageOf, locked, onHeard }) {
    // Расшифрованные остаются раскрытыми, когда переписка перерисовывается
    const open = new WeakSet();
    const places = new WeakMap();
    let stop = null;

    const paint = (box, time, running) => {
        const len = Number(box.dataset.len);
        const bars = box.querySelectorAll('.nova-voice-wave i');
        bars.forEach((bar, k) => bar.classList.toggle('on', k / bars.length < time / len));
        box.querySelector('.nova-voice-time span').textContent = voiceClock(running || time ? time : len);
    };

    function play(box, message) {
        stop?.();
        const len = Number(box.dataset.len);
        const button = box.querySelector('.nova-voice-play');
        let last = performance.now();
        let on = true;
        const halt = () => {
            on = false;
            if (stop === halt) stop = null;
            icon(button, 'fa-play');
            paint(box, places.get(message) || 0, false);
        };
        stop = halt;
        icon(button, 'fa-pause');
        if (!message.heard && message.sender !== 'user') {
            box.querySelector('.nova-voice-time u')?.remove();
            onHeard(message);
        }
        const tick = now => {
            if (!on) return;
            if (!box.isConnected) { if (stop === halt) stop = null; return; }
            const time = (places.get(message) || 0) + Math.min(now - last, 100) / 1000;
            last = now;
            places.set(message, time >= len ? 0 : time);
            if (time >= len) return halt();
            paint(box, time, true);
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }

    function transcribe(box, message) {
        const button = box.querySelector('.nova-voice-aa');
        const wrap = box.querySelector('.nova-voice-text');
        const body = wrap.firstElementChild;
        if (button.dataset.busy) return;
        const show = shown => {
            wrap.classList.toggle('open', shown);
            button.classList.toggle('active', shown);
            button.setAttribute('aria-expanded', String(shown));
            if (shown) setTimeout(() => box.isConnected && box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 320);
        };
        if (open.has(message)) { open.delete(message); return show(false); }
        const ready = body.querySelector('p');
        if (ready) { open.add(message); return show(true); }

        button.dataset.busy = '1';
        button.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
        body.innerHTML = '<div class="nova-voice-loading"><i></i><i></i><i></i></div>';
        show(true);
        setTimeout(() => {
            open.add(message);
            delete button.dataset.busy;
            button.textContent = 'Аа';
            body.innerHTML = `<p>${renderTranscript(message.text, true)}</p>`;
            show(true);
        }, LOADING_MS);
    }

    list.addEventListener('click', e => {
        const box = e.target.closest('.nova-voice');
        const message = box && !locked() && messageOf(box);
        if (!message) return;
        const button = e.target.closest('button');
        if (button?.classList.contains('nova-voice-play')) {
            if (button.querySelector('.fa-pause')) stop?.();
            else play(box, message);
        } else if (button?.classList.contains('nova-voice-aa')) {
            transcribe(box, message);
        } else if (e.target.closest('.nova-voice-wave')) {
            const wave = box.querySelector('.nova-voice-wave').getBoundingClientRect();
            const time = Number(box.dataset.len) * Math.min(Math.max((e.clientX - wave.left) / wave.width, 0), 0.99);
            places.set(message, time);
            paint(box, time, !!box.querySelector('.fa-pause'));
        }
    });

    return { isOpen: message => open.has(message), stop: () => stop?.() };
}

/**
 * Двойной тап по сообщению. Свой счёт вместо dblclick: на iOS тот приходит не всегда.
 * @param {(wrapper: Element) => void} onDouble
 */
export function wireDoubleTap(list, onDouble) {
    let last = { time: 0, el: null };
    list.addEventListener('click', e => {
        const wrapper = e.target.closest('.nova-dm-message-wrapper');
        const busy = !wrapper || e.target.closest('button, a, input, .nova-voice-wave, .nova-attached-image, [role="button"]');
        const twice = !busy && last.el === wrapper && e.timeStamp - last.time < TAP_MS;
        last = busy || twice ? { time: 0, el: null } : { time: e.timeStamp, el: wrapper };
        if (!twice) return;
        window.getSelection()?.removeAllRanges();
        onDouble(wrapper);
    });
}

/**
 * Меню сообщения: ряд реакций над ним, действия под ним.
 * @param {object} opts
 * @param {HTMLElement} opts.host экран переписки
 * @param {HTMLElement} opts.bubble
 * @param {boolean} opts.mine справа ли сообщение
 * @param {Array<{e: string, html: string}>} opts.reactions пусто — без ряда
 * @param {string|null} opts.current
 * @param {Array<{label: string, icon: string, danger?: boolean, onClick: () => void}>} opts.actions
 * @param {(e: string) => void} opts.onPick
 */
export function openMessageMenu({ host, bubble, mine, reactions, current, actions, onPick }) {
    const GAP = 8;
    host.querySelector('.nova-msg-menu')?.remove();
    const root = node('<div class="nova-msg-menu" id="nova-item-action-menu" role="dialog"></div>');
    const close = () => {
        root.remove();
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', close);
    };
    const onKey = e => {
        if (!root.isConnected) return close();
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        close();
    };

    const copy = bubble.cloneNode(true);
    copy.classList.add('nova-msg-copy');
    copy.setAttribute('inert', '');
    const bar = node('<div class="nova-msg-bar"></div>');
    reactions.forEach(({ e, html }) => {
        const button = node(`<button type="button"${e === current ? ' class="active"' : ''} aria-label="${e}">${html}</button>`);
        button.addEventListener('click', () => { close(); onPick(e); });
        bar.append(button);
    });
    const list = node('<div class="nova-item-action-list"></div>');
    actions.forEach(action => {
        const button = node(`<button type="button"${action.danger ? ' class="danger"' : ''}><i class="fa-solid ${action.icon}"></i><span></span></button>`);
        button.lastElementChild.textContent = action.label;
        button.addEventListener('click', () => { close(); action.onClick(); });
        list.append(button);
    });
    root.append(copy, ...(reactions.length ? [bar] : []), list);
    root.addEventListener('click', e => { if (e.target === root) close(); });
    host.append(root);

    const area = root.getBoundingClientRect();
    const at = bubble.getBoundingClientRect();
    const barSpace = reactions.length ? bar.offsetHeight + GAP : 0;
    const room = area.height - GAP * 3 - barSpace - list.offsetHeight;
    const height = Math.min(at.height, room);
    const top = Math.min(Math.max(at.top - area.top, GAP + barSpace), GAP + barSpace + room - height);
    const left = at.left - area.left;
    const put = (el, x, y) => {
        el.style.left = `${Math.max(GAP, Math.min(x, area.width - el.offsetWidth - GAP))}px`;
        el.style.top = `${y}px`;
    };
    const side = el => (mine ? left + at.width - el.offsetWidth : left);
    Object.assign(copy.style, { left: `${left}px`, top: `${top}px`, width: `${at.width}px`, maxHeight: `${height}px` });
    if (reactions.length) put(bar, side(bar), top - barSpace);
    put(list, side(list), top + height + GAP);

    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
}
