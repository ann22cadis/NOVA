import test from 'node:test';
import assert from 'node:assert/strict';
import { createMarkup, renderContextMarkers } from '../lib/markup.js';

const THEMES = { love: { id: 'love', name: 'Романтика', background: 'linear-gradient(red, blue)' }, default: { id: 'default', name: 'Обычная', background: null } };
const m = createMarkup({ t: s => s, formatMoney: (a, c) => `${a} ${c || '?'}`, getDMTheme: id => THEMES[id] || THEMES.default });

test('renderTrackCardMarkup: без воспроизведения — 0:00, пауза-иконка play, названия экранируются', () => {
    const html = m.renderTrackCardMarkup(['A <b>', 'B'], 'заметка');
    assert.ok(html.includes('fa-play'));
    assert.ok(!html.includes('playing'));
    assert.ok(html.includes('A &lt;b&gt;'));
    assert.ok(html.includes('nova-music-note">заметка'));
    assert.equal((html.match(/0:00/g) || []).length, 2);
    assert.ok(html.includes('width:0%'));
});
test('renderTrackCardMarkup: играет — класс, пауза, время и процент', () => {
    const html = m.renderTrackCardMarkup(['A'], '', { currentTime: 30, duration: 120 });
    assert.ok(html.includes('nova-music-card playing'));
    assert.ok(html.includes('fa-pause'));
    assert.ok(html.includes('0:30') && html.includes('2:00'));
    assert.ok(html.includes('width:25%'));
    assert.ok(!html.includes('nova-music-note'));
});
test('renderTrackCardMarkup: нулевая длительность — 0%, не NaN; перемотка за конец режется до 100%', () => {
    assert.ok(m.renderTrackCardMarkup(['A'], '', { currentTime: 5, duration: 0 }).includes('width:0%'));
    assert.ok(m.renderTrackCardMarkup(['A'], '', { currentTime: 500, duration: 100 }).includes('width:100%'));
});

test('renderPlaylistTile: название, число треков в единственном и множественном виде', () => {
    assert.ok(m.renderPlaylistTile({ playlistName: 'Вечер', tracks: ['a'] }).includes('1 трек<'));
    const many = m.renderPlaylistTile({ playlistName: 'Вечер "x"', tracks: ['a', 'b'] });
    assert.ok(many.includes('2 треков'));
    assert.ok(many.includes('Вечер &quot;x&quot;'));
});

test('renderStickerMessage: только своя картинка, имя экранируется, чужая — пустой src', () => {
    const ok = m.renderStickerMessage({ name: 'Привет"', image: 'user/images/NOVA/a.png' });
    assert.ok(ok.includes('src="/user/images/NOVA/a.png"'));
    assert.ok(ok.includes('alt="Привет&quot;"'));
    assert.ok(m.renderStickerMessage({ name: 'x', image: 'https://evil.com/a.png' }).includes('src=""'));
    assert.doesNotThrow(() => m.renderStickerMessage(null));
});

test('renderTransferCard: исходящий и входящий, адресат в беседе, заметка, деньги через formatMoney', () => {
    const out = m.renderTransferCard({ amount: 100, currency: 'USD', note: 'за кофе <3', to_name: 'Анна' }, true);
    assert.ok(out.includes('outgoing') && out.includes('fa-arrow-up'));
    assert.ok(out.includes('Вы отправили — Анна'));
    assert.ok(out.includes('100 USD'));
    assert.ok(out.includes('за кофе &lt;3'));
    const inc = m.renderTransferCard({ amount: 5 }, false);
    assert.ok(inc.includes('incoming') && inc.includes('Вам перевели') && !inc.includes('nova-transfer-note'));
});

test('renderThreadAvatar: картинка, буква, группа, размер и безопасный цвет', () => {
    assert.ok(m.renderThreadAvatar({ avatar: 'a.png' }, 40).includes('<img src="a.png"'));
    assert.ok(m.renderThreadAvatar({ avatar: 'a.png' }, 40).includes('width:40px'));
    const letter = m.renderThreadAvatar({ name: 'анна', color: '#112233' }, 48, 'big');
    assert.ok(letter.includes('>А<') && letter.includes('#112233') && letter.includes('nova-profile-avatar big'));
    assert.ok(m.renderThreadAvatar({ name: 'x', color: 'url(evil)' }).includes('#333'));
    assert.ok(m.renderThreadAvatar({ isGroup: true, name: 'Чат' }, 50).includes('fa-user-group'));
    assert.ok(m.renderThreadAvatar(null).includes('>?<'));
});

test('renderAvatarSuggestionCard: три статуса и экранирование имени и картинки', () => {
    const th = { name: 'Анна<' };
    const pending = m.renderAvatarSuggestionCard({ status: 'pending', image: 'a"b.png' }, th);
    assert.ok(pending.includes('Вы предложили Анна&lt; добавить'));
    assert.ok(pending.includes('src="a&quot;b.png"'));
    assert.ok(m.renderAvatarSuggestionCard({ status: 'accepted', image: 'x' }, th).includes('Анна&lt; добавил(а) эту'));
    assert.ok(m.renderAvatarSuggestionCard({ status: 'declined', image: 'x' }, th).includes('отклонил(а)'));
    assert.ok(pending.includes('nova-avatar-suggestion-view'));
});
test('renderWallpaperChangeCard: подпись с именем собеседника, кнопка просмотра', () => {
    const out = m.renderWallpaperChangeCard({ image: 'w.png' }, { name: 'Боб' });
    assert.ok(out.includes('Вы установили обои в чате с Боб'));
    assert.ok(out.includes('photo wallpaper') && out.includes('nova-avatar-suggestion-view'));
});
test('renderThemeChangeCard: градиент темы, название в кавычках, без кнопки; тема без фона — переменная', () => {
    const out = m.renderThemeChangeCard({ themeId: 'love' }, { name: 'Боб' });
    assert.ok(out.includes('nova-theme-art-love') && out.includes('linear-gradient(red, blue)'));
    assert.ok(out.includes('«Романтика»') && out.includes('в чате с Боб'));
    assert.ok(!out.includes('nova-avatar-suggestion-view'));
    assert.ok(m.renderThemeChangeCard({ themeId: 'нет' }, null).includes('var(--nova-surface)'));
});

test('renderContextMarkers: полоски только для помеченных видов, цвет и подпись из вида', () => {
    const kinds = { a: { mark: 'mA', color: '#4caf50', markerText: 'Пересказано' }, b: { mark: 'mB', color: '#1da1f2', markerText: 'Вставлено' } };
    assert.equal(renderContextMarkers(null, kinds), '');
    assert.equal(renderContextMarkers({}, kinds), '');
    const one = renderContextMarkers({ mB: true }, kinds);
    assert.ok(one.includes('#1da1f2') && one.includes('Вставлено') && !one.includes('Пересказано'));
    assert.equal((renderContextMarkers({ mA: 1, mB: 1 }, kinds).match(/nova-context-marker/g) || []).length, 2);
});
