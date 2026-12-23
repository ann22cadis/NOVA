/** Уборка картинок: показать, что удаляется, и дать выбрать. Сами файлы удаляет index.js. */

const THUMB_GAP_MS = 10000;
const stampOf = path => Number(String(path).match(/nova_(\d{12,14})/)?.[1]) || 0;
const isThumb = path => /_thumb\.[a-z]+$/i.test(path);

/**
 * Превью — та же картинка: показываем их одной плиткой и удаляем вместе.
 * Имена у пары разные (превью сохраняется чуть позже), поэтому ищем ближайшую по времени.
 * @param {string[]} paths
 * @returns {Array<{src: string, paths: string[], time: number}>} новые сверху
 */
export function groupUnusedImages(paths) {
    const items = paths.filter(p => !isThumb(p)).map(p => ({ src: p, paths: [p], time: stampOf(p) }));
    paths.filter(isThumb).forEach(thumb => {
        const time = stampOf(thumb);
        const owner = items
            .filter(i => i.time && !isThumb(i.src) && i.paths.length === 1 && time >= i.time && time - i.time < THUMB_GAP_MS)
            .sort((a, b) => b.time - a.time)[0];
        if (owner) owner.paths.push(thumb);
        else items.push({ src: thumb, paths: [thumb], time });
    });
    return items.sort((a, b) => b.time - a.time);
}

/**
 * @param {{host: HTMLElement, items: Array, t: Function, onView: (src: string) => void}} args
 * @returns {Promise<string[]|null>} выбранные файлы; null — передумали
 */
export function pickImagesToDelete({ host, items, t, onView }) {
    return new Promise(resolve => {
        const make = (tag, className, text = '') => {
            const node = document.createElement(tag);
            node.className = className;
            if (tag === 'button') node.type = 'button';
            if (text) node.textContent = text;
            return node;
        };
        const chosen = new Set(items);
        const overlay = make('div', 'nova-folder-overlay active nova-cleanup');
        const box = make('div', 'nova-cleanup-box');
        const head = make('div', 'nova-cleanup-head');
        const all = make('button', 'nova-cleanup-all');
        const grid = make('div', 'nova-cleanup-grid');
        const foot = make('div', 'nova-cleanup-foot');
        const cancel = make('button', 'nova-cleanup-cancel', t('Отмена'));
        const ok = make('button', 'nova-cleanup-ok');

        const tiles = items.map(item => {
            const tile = make('div', 'nova-cleanup-tile');
            const pick = make('button', 'nova-cleanup-pick');
            const img = make('img', '');
            img.src = `/${item.src.replace(/^\/+/, '')}`;
            img.alt = '';
            img.loading = 'lazy';
            pick.append(img, make('i', 'fa-solid fa-check nova-cleanup-mark'));
            if (item.time) pick.append(make('span', 'nova-cleanup-date', new Date(item.time).toLocaleDateString()));
            pick.onclick = () => {
                if (!chosen.delete(item)) chosen.add(item);
                refresh();
            };
            const zoom = make('button', 'nova-cleanup-zoom');
            zoom.title = t('Посмотреть');
            zoom.append(make('i', 'fa-solid fa-expand'));
            zoom.onclick = () => onView(img.getAttribute('src'));
            tile.append(pick, zoom);
            grid.append(tile);
            return { item, tile, pick };
        });

        const refresh = () => {
            tiles.forEach(({ item, tile, pick }) => {
                tile.classList.toggle('picked', chosen.has(item));
                pick.setAttribute('aria-pressed', String(chosen.has(item)));
            });
            all.textContent = chosen.size === items.length ? t('Снять всё') : t('Выбрать всё');
            ok.textContent = `${t('Удалить')}${chosen.size ? ` ${chosen.size}` : ''}`;
            ok.disabled = !chosen.size;
        };
        const close = value => { overlay.remove(); resolve(value); };

        all.onclick = () => {
            const full = chosen.size === items.length;
            chosen.clear();
            if (!full) items.forEach(i => chosen.add(i));
            refresh();
        };
        cancel.onclick = () => close(null);
        ok.onclick = () => close([...chosen].flatMap(i => i.paths));
        overlay.onclick = e => { if (e.target === overlay) close(null); };

        head.append(make('div', 'nova-cleanup-title', t('Лишние картинки')), all);
        foot.append(cancel, ok);
        box.append(head, grid, foot);
        overlay.append(box);
        refresh();
        host.append(overlay);
    });
}
