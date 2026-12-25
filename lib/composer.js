// Окно «Новый пост»: текст и вложения (фото, ИИ-фото, музыка, опрос).
// Данные панели и запросы приходят параметрами, разметка — в templates/panel.html.
import { escapeHtml, letterStyle } from './sanitize.js';
import { POLL_MIN, POLL_MAX, TRACKS_MAX, cleanLines, createPoll } from './post-extras.js';

/**
 * Фото черновика — такой же объект, как картинка поста ({ image, thumbnail, imagePrompt,
 * userPhoto, imageVersions, imageVersionIndex }), поэтому его открывает обычный просмотрщик.
 *
 * @param {object} deps
 * @param {(ru: string) => string} deps.t
 * @param {() => object} deps.getUserProfile
 * @param {(file: File) => Promise<string>} deps.readImage файл → data URL
 * @param {(dataUrl: string) => Promise<{image: string, thumbnail: string}>} deps.storeImage
 * @param {(photo: object) => void} deps.releaseImage файлы больше не нужны
 * @param {() => boolean} deps.canDraw подключён ли генератор картинок
 * @param {(prompt: string) => Promise<string>} deps.drawImage описание → data URL
 * @param {(photo: object) => void} deps.openViewer
 * @param {() => object|null} deps.loadDraft
 * @param {(draft: object|null) => void} deps.saveDraft
 * @param {(text: string, onOk: () => void) => void} deps.confirm
 * @param {(post: object) => Promise<boolean>} deps.onSubmit true — пост ушёл, окно закрываем
 */
export function createComposer({
    $, t, toastr, getUserProfile, readImage, storeImage, releaseImage, canDraw, drawImage,
    openViewer, loadDraft, saveDraft, confirm, onSubmit,
}) {
    const root = document.getElementById('nova-view-create-post');
    const el = name => root.querySelector(`[data-composer="${name}"]`);
    const input = document.getElementById('nova-create-post-input');
    const submit = document.getElementById('nova-create-post-submit');
    const fileInput = document.getElementById('nova-create-post-image-input');

    const LISTS = {
        poll: { min: POLL_MIN, max: POLL_MAX, maxlength: 80, placeholder: i => `${t('Вариант')} ${i + 1}` },
        music: { min: 1, max: TRACKS_MAX, maxlength: 120, placeholder: () => t('Исполнитель — трек') },
    };

    let state;
    // Генерацию отменили (убрали блок, очистили черновик) — её результат уже не нужен
    let drawId = 0;

    /** Заполняет окно из черновика; без него — пустое. */
    function fill(saved) {
        drawId++;
        const list = (name) => {
            const rows = Array.isArray(saved?.[name]) ? saved[name].map(String).slice(0, LISTS[name].max) : [];
            while (rows.length < LISTS[name].min) rows.push('');
            return rows;
        };
        state = {
            photo: saved?.photo?.image ? { ...saved.photo } : null,
            open: { ai: !!saved?.open?.ai, music: !!saved?.open?.music, poll: !!saved?.open?.poll },
            drawing: false, sending: false, poll: list('poll'), music: list('music'),
        };
        delete state.photo?.imageRegenerating;
        input.value = saved?.text || '';
        el('ai-prompt').value = saved?.aiPrompt || '';
        el('playlist-name').value = saved?.playlistName || '';
        renderList('poll');
        renderList('music');
    }

    const text = () => input.value.trim();
    const playlistName = () => el('playlist-name').value.replace(/\s+/g, ' ').trim();
    const isEmpty = () => !text() && !state.photo && !state.drawing && !el('ai-prompt').value.trim()
        && ![...state.poll, ...state.music].some(v => v.trim());

    // Черновик живёт в настройках: закрытие окна, панели и перезагрузка страницы его не теряют
    function persist() {
        saveDraft(isEmpty() ? null : {
            text: input.value, photo: state.photo, aiPrompt: el('ai-prompt').value, playlistName: el('playlist-name').value,
            open: { ...state.open }, poll: [...state.poll], music: [...state.music],
        });
    }

    function buildPost() {
        const tracks = state.open.music ? cleanLines(state.music, TRACKS_MAX, 120) : [];
        return {
            text: text(),
            photo: state.photo,
            music: tracks.length ? { tracks, note: '', playlistName: tracks.length > 1 ? playlistName() : '' } : null,
            poll: state.open.poll ? createPoll(state.poll) : null,
        };
    }

    const isBusy = () => state.drawing || state.sending || !!state.photo?.imageRegenerating;

    function canSubmit() {
        if (isBusy()) return false;
        const post = buildPost();
        // Опрос — это вопрос и хотя бы два варианта
        if (state.open.poll) return !!post.poll && !!post.text;
        return !!(post.text || post.photo || post.music);
    }

    function fitInput() {
        const body = document.getElementById('nova-create-post-body');
        const scroll = body.scrollTop;
        // important — сразу: иначе высоту перебивают общие стили полей и прокрутка считается по старой
        input.style.setProperty('height', 'auto', 'important');
        input.style.setProperty('height', `${input.scrollHeight}px`, 'important');
        body.scrollTop = scroll;
        // Пишут в конце — строка с курсором не должна уходить под панель и клавиатуру
        if (document.activeElement === input && input.selectionEnd === input.value.length) {
            const hidden = input.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom;
            if (hidden > 0) body.scrollTop += hidden + 8;
        }
    }

    function sync() {
        root.classList.toggle('has-attachments', !!state.photo || Object.values(state.open).some(Boolean));
        fitInput();
        submit.disabled = !canSubmit();
        input.placeholder = state.open.poll ? t('Задайте вопрос') : t('Что у вас на уме?');
        el('clear').style.display = isEmpty() ? 'none' : 'block';

        const photo = el('photo');
        const isAi = !!state.photo && !state.photo.userPhoto;
        photo.style.display = state.photo ? 'block' : 'none';
        photo.classList.toggle('busy', !!state.photo && (state.drawing || !!state.photo.imageRegenerating));
        el('photo-tools').style.display = isAi ? 'flex' : 'none';
        const img = photo.querySelector('img');
        if (!state.photo) img.removeAttribute('src');
        else if (img.getAttribute('src') !== state.photo.image) img.src = state.photo.image;

        for (const name of ['ai', 'music', 'poll']) {
            el(name).style.display = state.open[name] ? 'block' : 'none';
            root.querySelector(`[data-attach="${name}"]`).classList.toggle('active', state.open[name] || (name === 'ai' && isAi));
        }
        root.querySelector('[data-attach="photo"]').classList.toggle('active', !!state.photo?.userPhoto);
        el('playlist-name').style.display = state.music.length > 1 ? 'block' : 'none';

        const draw = el('draw');
        draw.disabled = isBusy() || !el('ai-prompt').value.trim();
        draw.classList.toggle('busy', state.drawing);
        draw.querySelector('span').textContent = state.drawing ? t('Рисую…') : isAi ? t('Перерисовать') : t('Нарисовать');
        el('ai-prompt').disabled = state.drawing;
        persist();
    }

    function renderList(name) {
        const cfg = LISTS[name];
        const rows = state[name];
        el(`${name}-rows`).innerHTML = rows.map((value, i) => `
            <div class="nova-composer-row">
                <input type="text" class="nova-composer-field" data-list="${name}" data-row="${i}" value="${escapeHtml(value)}" maxlength="${cfg.maxlength}" placeholder="${escapeHtml(cfg.placeholder(i))}">
                ${rows.length > cfg.min ? `<button type="button" class="nova-composer-x" data-remove-row="${name}" data-row="${i}" title="${escapeHtml(t('Убрать'))}"><i class="fa-solid fa-xmark"></i></button>` : ''}
            </div>`).join('');
        el(`${name}-add`).style.display = rows.length < cfg.max ? 'inline-flex' : 'none';
    }

    const focusRow = (name, i) => root.querySelector(`[data-list="${name}"][data-row="${i}"]`)?.focus({ preventScroll: true });

    // Прокручиваем только саму карточку: scrollIntoView сдвигал бы всю панель
    function reveal(name) {
        const body = document.getElementById('nova-create-post-body');
        const overflow = el(name).getBoundingClientRect().bottom - body.getBoundingClientRect().bottom;
        if (overflow > 0) body.scrollTop += overflow + 16;
    }

    function addRow(name) {
        if (state[name].length >= LISTS[name].max) return;
        state[name].push('');
        renderList(name);
        sync();
        focusRow(name, state[name].length - 1);
        reveal(name);
    }

    // Введённое не стираем: закрыли случайно — откроют и продолжат
    function closeBlock(name) {
        state.open[name] = false;
        if (name === 'ai') {
            drawId++;
            state.drawing = false;
        }
        sync();
    }

    function openBlock(name) {
        if (name === 'ai' && !canDraw()) {
            toastr.info(t('Подключите генератор: Настройки → Генератор картинок.'));
            return;
        }
        state.open[name] = true;
        sync();
        reveal(name);
        if (name === 'ai') el('ai-prompt').focus({ preventScroll: true }); else focusRow(name, 0);
    }

    function setPhoto(photo) {
        const old = state.photo;
        state.photo = photo;
        sync();
        // После sync: черновик уже без старых файлов, и они считаются ненужными
        if (old) releaseImage(old);
    }

    async function draw() {
        const prompt = el('ai-prompt').value.trim();
        if (!prompt || isBusy()) return;
        const id = ++drawId;
        state.drawing = true;
        sync();
        try {
            const dataUrl = await drawImage(prompt);
            if (id !== drawId) return;
            const stored = await storeImage(dataUrl);
            if (id !== drawId) return releaseImage(stored);
            const version = { ...stored, prompt };
            state.drawing = false;
            state.open.ai = false;
            if (state.photo && !state.photo.userPhoto) {
                // Прошлый вариант остаётся версией — к нему можно вернуться в просмотрщике
                const old = state.photo;
                old.imageVersions ??= [{ image: old.image, thumbnail: old.thumbnail, prompt: old.imagePrompt }];
                old.imageVersions.push(version);
                Object.assign(old, stored, { imagePrompt: prompt, imageVersionIndex: old.imageVersions.length - 1 });
                sync();
            } else {
                setPhoto({ ...stored, imagePrompt: prompt, imageVersions: [version], imageVersionIndex: 0 });
            }
            if (!root.classList.contains('active') || !root.offsetParent) toastr.success(t('Фото для поста готово.'), 'NOVA');
        } catch (e) {
            if (id !== drawId) return;
            console.error('[NOVA] Не удалось сгенерировать картинку', e);
            toastr.error(`${t('Картинка не сгенерирована:')} ${t(String(e.message || e))}`, 'NOVA');
            state.drawing = false;
            sync();
        }
    }

    async function attachFile(file) {
        if (!file) return;
        if (!/^image\//.test(file.type)) {
            toastr.warning(t('Это не изображение.'));
            return;
        }
        const id = ++drawId;
        state.drawing = false;
        sync();
        try {
            const stored = await storeImage(await readImage(file));
            if (id !== drawId) return releaseImage(stored);
            state.open.ai = false;
            setPhoto({ ...stored, userPhoto: true });
        } catch (e) {
            console.error('[NOVA] Не удалось подготовить изображение', e);
            toastr.error(`${t('Не удалось обработать изображение:')} ${t(String(e.message || ''))}`);
        }
    }

    function renderAuthor() {
        const user = getUserProfile();
        const size = 'width: 40px; height: 40px; min-width: 40px; border-radius: 50%;';
        $('#nova-create-post-avatar').replaceWith(user.avatar
            ? `<img id="nova-create-post-avatar" src="${escapeHtml(user.avatar)}" class="nova-profile-avatar" style="${size} object-fit: cover;">`
            : `<div id="nova-create-post-avatar" class="nova-profile-avatar" style="${size} ${letterStyle(user.color, '#1da1f2')} display: flex; align-items: center; justify-content: center; font-size: 17px; font-weight: bold;">${escapeHtml((user.name || '?').charAt(0).toUpperCase())}</div>`);
        $('#nova-create-post-name').text(user.name || '');
        $('#nova-create-post-handle').text(user.handle || '');
    }

    function open() {
        renderAuthor();
        // Названия строк — на текущем языке панели
        renderList('poll');
        renderList('music');
        root.classList.add('active');
        sync();
        // Сразу, а не по таймеру: iOS открывает клавиатуру только прямо из нажатия
        input.focus({ preventScroll: true });
        fitKeyboard();
    }

    /** Запрос не удался: возвращает уже отправленный пост в окно. */
    function restore({ text: postText = '', photo = null, music = null, poll = null }) {
        fill({
            text: postText, photo, aiPrompt: photo && !photo.userPhoto ? photo.imagePrompt : '',
            playlistName: music?.playlistName, music: music?.tracks, poll: poll?.options.map(o => o.text),
            open: { music: !!music, poll: !!poll },
        });
        open();
    }

    const close = () => root.classList.remove('active');

    async function send() {
        if (!canSubmit()) return;
        const id = drawId;
        state.sending = true;
        sync();
        let sent = false;
        try {
            sent = await onSubmit(buildPost());
        } finally {
            // Запрос мог упасть сразу и уже вернуть пост через restore() — его не стираем
            if (id === drawId) {
                state.sending = false;
                if (sent) {
                    close();
                    fill(null);
                }
                sync();
            }
        }
    }

    function clear() {
        const wipe = () => {
            const old = state.photo;
            fill(null);
            sync();
            if (old) releaseImage(old);
            input.focus();
        };
        if (state.photo || state.drawing) confirm(t('Очистить черновик вместе с фото?'), wipe); else wipe();
    }

    $(root).on('click', '[data-attach]', function() {
        const name = this.dataset.attach;
        if (name === 'photo') fileInput.click();
        else if (state.open[name]) closeBlock(name);
        else openBlock(name);
    });
    $(root).on('click', '[data-close-block]', function() { closeBlock(this.dataset.closeBlock); });
    $(root).on('click', '[data-add-row]', function() { addRow(this.dataset.addRow); });
    $(root).on('click', '[data-remove-row]', function() {
        const name = this.dataset.removeRow;
        state[name].splice(Number(this.dataset.row), 1);
        renderList(name);
        sync();
    });
    $(root).on('input', '[data-list]', function() {
        state[this.dataset.list][Number(this.dataset.row)] = this.value;
        sync();
    });
    $(root).on('keydown', '[data-list]', function(e) {
        if (e.key !== 'Enter' || e.originalEvent?.isComposing) return;
        e.preventDefault();
        const name = this.dataset.list;
        const next = Number(this.dataset.row) + 1;
        if (next < state[name].length) focusRow(name, next);
        else if (this.value.trim()) addRow(name);
    });
    $(el('photo')).on('click', 'img', () => { if (state.photo && !isBusy()) openViewer(state.photo); });
    $(el('photo')).on('click', '.nova-image-remove', () => {
        drawId++;
        state.drawing = false;
        setPhoto(null);
    });
    $(el('redraw')).on('click', () => {
        el('ai-prompt').value = state.photo?.imagePrompt || '';
        draw();
    });
    $(el('edit')).on('click', () => {
        el('ai-prompt').value = state.photo?.imagePrompt || '';
        openBlock('ai');
    });
    $(root).on('click', '#nova-create-post-cancel', close);
    $(el('clear')).on('click', clear);
    root.addEventListener('mousedown', e => { if (e.target === root) close(); });
    $(el('ai-prompt')).on('input', sync);
    $(el('playlist-name')).on('input', sync);
    $(el('draw')).on('click', draw);
    $(input).on('input', sync);
    $(submit).on('click', send);
    fileInput.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        attachFile(file).finally(() => { fileInput.value = ''; });
    });
    // Пустое место под текстом — тоже поле ввода
    document.getElementById('nova-create-post-body').addEventListener('click', e => {
        if (['nova-create-post-body', 'nova-create-post-main'].includes(e.target.id)) input.focus();
    });

    // На телефоне «Опубликовать» — вверху: внизу она бы боролась с иконками за место над клавиатурой
    const phone = window.matchMedia('(max-width: 768px)');
    const placeSubmit = () => {
        const target = document.getElementById(phone.matches ? 'nova-composer-head' : 'nova-create-post-toolbar');
        if (submit.parentElement !== target) target.append(submit);
    };
    phone.addEventListener('change', placeSubmit);
    placeSubmit();

    // iOS не ужимает страницу под клавиатуру — отступаем сами. На Android оба числа нулевые
    const vv = window.visualViewport;
    function fitKeyboard() {
        if (!vv || !root.classList.contains('active')) return;
        root.style.setProperty('--nova-kb-top', `${Math.max(0, Math.round(vv.offsetTop))}px`);
        root.style.setProperty('--nova-kb-bottom', `${Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))}px`);
    }
    vv?.addEventListener('resize', fitKeyboard);
    vv?.addEventListener('scroll', fitKeyboard);

    // Ширина окна изменилась (поворот телефона) — текст переносится иначе
    let lastWidth = 0;
    new ResizeObserver(([entry]) => {
        if (entry.contentRect.width === lastWidth) return;
        lastWidth = entry.contentRect.width;
        fitInput();
    }).observe(input);

    fill(loadDraft());

    /** Просмотрщик сменил версию или перерисовал фото черновика. */
    const photoChanged = photo => { if (photo && photo === state.photo) sync(); };

    return { open, restore, photoChanged };
}
