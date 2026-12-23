// HTML-сборщики карточек и аватарок: без обращений к DOM и состоянию — всё нужное приходит
// параметрами. Разметка и классы те же, что были в index.js.
import { escapeHtml, letterStyle } from './sanitize.js';
import { stickerSrc } from './stickers.js';
import { formatMoodTubeTime } from './misc.js';
import { pollResults } from './post-extras.js';

/**
 * t — перевод строки, formatMoney(amount, currency) — подпись суммы (зависят от языка/валют панели),
 * getDMTheme(id) — тема переписки по id.
 */
export function createMarkup({ t, formatMoney, getDMTheme, pluralVotes }) {
    /** Опрос с итогами: полоска на вариант, лидер выделен. */
    function renderPoll(poll) {
        const { total, options } = pollResults(poll);
        if (!options.length) return '';
        return `
            <div class="nova-poll">
                ${options.map(o => `<div class="nova-poll-option${o.leader ? ' leader' : ''}">
                    <div class="nova-poll-fill" style="width:${o.percent}%"></div>
                    <span class="nova-poll-text">${escapeHtml(o.text)}</span>
                    <span class="nova-poll-percent">${o.percent}%</span>
                </div>`).join('')}
                <div class="nova-poll-total">${escapeHtml(pluralVotes(total))}</div>
            </div>
        `;
    }

    function renderTrackCardMarkup(tracks, note, playing = null) {
        // playing — { currentTime, duration } этой карточки, если трек сейчас играет в MoodTube
        const isNowPlaying = !!playing;
        const curText = isNowPlaying ? formatMoodTubeTime(playing.currentTime) : '0:00';
        const totText = isNowPlaying ? formatMoodTubeTime(playing.duration) : '0:00';
        const pct = isNowPlaying && playing.duration > 0
            ? Math.min(100, (playing.currentTime / playing.duration) * 100)
            : 0;
        return `
            <div class="nova-music-card ${isNowPlaying ? 'playing' : ''}" data-tracks="${escapeHtml(JSON.stringify(tracks))}">
                <div class="nova-music-play" title="${t('Слушать через MoodTube')}">
                    <i class="fa-solid ${isNowPlaying ? 'fa-pause' : 'fa-play'}"></i>
                </div>
                <div class="nova-music-info">
                    ${tracks.map(t => `<div class="nova-music-track">${escapeHtml(t)}</div>`).join('')}
                    ${note ? `<div class="nova-music-note">${escapeHtml(note)}</div>` : ''}
                    <div class="nova-music-progress-row">
                        <span class="nova-mt-time nova-mt-time-current">${curText}</span>
                        <div class="nova-mt-progress-track"><div class="nova-mt-progress-fill" style="width:${pct}%"></div></div>
                        <span class="nova-mt-time nova-mt-time-total">${totText}</span>
                    </div>
                </div>
            </div>
        `;
    }

    function renderPlaylistTile(share) {
        return `
            <div class="nova-playlist-tile" data-tracks="${escapeHtml(JSON.stringify(share.tracks))}" data-playlist-name="${escapeHtml(share.playlistName)}">
                <i class="fa-solid fa-record-vinyl"></i>
                <div class="nova-playlist-tile-info">
                    <div class="nova-playlist-tile-name">${escapeHtml(share.playlistName)}</div>
                    <div class="nova-playlist-tile-count">${share.tracks.length} ${share.tracks.length === 1 ? t('трек') : t('треков')}</div>
                </div>
            </div>
        `;
    }

    function renderStickerMessage(sticker) {
        const name = escapeHtml(sticker?.name || '');
        return `<img class="nova-dm-sticker" src="${escapeHtml(stickerSrc(sticker?.image))}" alt="${name}" title="${name}" loading="lazy" draggable="false">`;
    }

    function renderTransferCard(transfer, isUser) {
        const note = String(transfer?.note || '').trim();
        // В беседе важно, кому именно ушли деньги — иначе перевод выглядит адресованным всем
        const toName = String(transfer?.to_name || '').trim();
        const label = isUser
            ? (toName ? `${t('Вы отправили')} — ${escapeHtml(toName)}` : t('Вы отправили'))
            : t('Вам перевели');
        return `
            <div class="nova-transfer-card ${isUser ? 'outgoing' : 'incoming'}">
                <div class="nova-transfer-icon"><i class="fa-solid fa-arrow-${isUser ? 'up' : 'down'}"></i></div>
                <div style="min-width: 0;">
                    <div class="nova-transfer-amount">${formatMoney(transfer?.amount, transfer?.currency)}</div>
                    <div class="nova-transfer-label">${label}</div>
                    ${note ? `<div class="nova-transfer-note">${escapeHtml(note)}</div>` : ''}
                </div>
            </div>
        `;
    }

    function renderThreadAvatar(thread, size = 48, extraClass = '') {
        const cls = `nova-profile-avatar ${extraClass}`.trim();
        const box = `width:${size}px;height:${size}px;min-width:${size}px;`;

        if (thread?.avatar) {
            return `<img src="${escapeHtml(thread.avatar)}" class="${cls}" style="${box}object-fit:cover;">`;
        }

        const inner = thread?.isGroup
            ? `<i class="fa-solid fa-user-group" style="font-size:${Math.round(size * 0.4)}px;"></i>`
            : (thread?.name || '?').charAt(0).toUpperCase();

        return `<div class="${cls}" style="${box}${letterStyle(thread?.color, '#333')}display:flex;align-items:center;justify-content:center;font-weight:bold;font-size:${Math.round(size * 0.42)}px;">${inner}</div>`;
    }

    function renderAvatarSuggestionCard(suggestion, thread) {
        const name = escapeHtml(thread?.name || '');
        const text = suggestion.status === 'accepted'
            ? `${name} ${t('добавил(а) эту фотографию в профиль')}`
            : suggestion.status === 'declined'
            ? `${name} ${t('отклонил(а) предложенную фотографию')}`
            : `${t('Вы предложили')} ${name} ${t('добавить эту фотографию в профиль')}`;
        return `
            <div class="nova-avatar-suggestion-card">
                <div class="nova-avatar-suggestion-photo"><img src="${escapeHtml(suggestion.image)}" alt=""></div>
                <div class="nova-avatar-suggestion-text">${text}</div>
                <button type="button" class="nova-avatar-suggestion-view">${t('Посмотреть фото')}</button>
            </div>
        `;
    }

    function renderWallpaperChangeCard(change, thread) {
        const name = escapeHtml(thread?.name || '');
        return `
            <div class="nova-avatar-suggestion-card">
                <div class="nova-avatar-suggestion-photo wallpaper"><img src="${escapeHtml(change.image)}" alt=""></div>
                <div class="nova-avatar-suggestion-text">${t('Вы установили обои в чате с')} ${name}</div>
                <button type="button" class="nova-avatar-suggestion-view">${t('Посмотреть фото')}</button>
            </div>
        `;
    }

    function renderThemeChangeCard(change, thread) {
        const name = escapeHtml(thread?.name || '');
        const theme = getDMTheme(change.themeId);
        return `
            <div class="nova-avatar-suggestion-card">
                <div class="nova-avatar-suggestion-photo wallpaper nova-theme-art nova-theme-art-${escapeHtml(theme.id)}" style="background: ${theme.background || 'var(--nova-surface)'};"></div>
                <div class="nova-avatar-suggestion-text">${t('Вы установили тему')} «${escapeHtml(theme.name)}» ${t('в чате с')} ${name}</div>
            </div>
        `;
    }

    return { renderPoll, renderTrackCardMarkup, renderPlaylistTile, renderStickerMessage, renderTransferCard, renderThreadAvatar, renderAvatarSuggestionCard, renderWallpaperChangeCard, renderThemeChangeCard };
}

/** Полоски «здесь заканчивается пересказ / вставка» над сообщением; kinds — CONTEXT_KINDS из index.js. */
export function renderContextMarkers(item, kinds) {
    if (!item) return '';
    return Object.values(kinds)
        .filter(kind => item[kind.mark])
        .map(kind => `<div class="nova-context-marker" style="--nova-marker-color: ${kind.color};"><span>${kind.markerText}</span></div>`)
        .join('');
}
