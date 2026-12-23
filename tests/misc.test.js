import test from 'node:test';
import assert from 'node:assert/strict';
import {
    transliterate, parseUserDMCommand, isNovaFilePath, collectNovaFilePaths, dominantEdgeColor, eraseBackground,
    normalizeMusicShare, addRecentTracks, clampImageBudget, isPhotoAllowedFor, matchDMCommands, formatMoodTubeTime, splitCssDeclarations, resolveAuthorProfile, countRepliesDeep, promptProfileLine, describeApiError,
} from '../lib/misc.js';

class FakeImageData { constructor(data, w, h) { this.data = data; this.width = w; this.height = h; } }

test('transliterate: кириллица, мусор вырезается, пустое → user_N', () => {
    assert.equal(transliterate('Анна-Мария Щукина'), 'annamariyashchukina');
    assert.equal(transliterate('Ёжик_1'), 'ezhik_1');
    assert.equal(transliterate('!!!', () => 0.5), 'user_500');
    assert.equal(transliterate('', () => 0), 'user_0');
});

test('parseUserDMCommand: фото, музыка, не команда', () => {
    assert.deepEqual(parseUserDMCommand('/фото  закат на море '), { type: 'photo', description: 'закат на море', raw: '/фото  закат на море' });
    assert.equal(parseUserDMCommand('/photo cat').type, 'photo');
    assert.deepEqual(parseUserDMCommand('/музыка Монеточка - Нет монет').tracks, ['Монеточка - Нет монет']);
    assert.equal(parseUserDMCommand('/фото'), null);
    assert.equal(parseUserDMCommand('привет'), null);
    assert.equal(parseUserDMCommand(null), null);
});
test('parseUserDMCommand: плейлист — название в кавычках, связки, список через запятую, лимит 20', () => {
    const a = parseUserDMCommand('/плейлист с названием «Вечер» с песнями: A, B ,C');
    assert.equal(a.type, 'playlist');
    assert.equal(a.playlistName, 'Вечер');
    assert.deepEqual(a.tracks, ['A', 'B', 'C']);
    assert.deepEqual(parseUserDMCommand('/playlist x, y').tracks, ['x', 'y']);
    assert.equal(parseUserDMCommand('/плейлист'), null);
    assert.equal(parseUserDMCommand('/плейлист "Пусто"'), null);
    const many = parseUserDMCommand('/плейлист ' + Array.from({ length: 30 }, (_, i) => 't' + i).join(','));
    assert.equal(many.tracks.length, 20);
});

test('isNovaFilePath: свои файлы да; подпапки, "..", %, чужие — нет', () => {
    assert.equal(isNovaFilePath('user/images/NOVA/a.png'), true);
    assert.equal(isNovaFilePath('user/images/NOVA_thumbs/a.png'), true);
    for (const bad of ['user/images/NOVA/sub/a.png', 'user/images/NOVA/../x.png', 'user/images/NOVA/a%2e.png', 'user/images/other/a.png', '/user/images/NOVA/a.png', '', null]) assert.equal(isNovaFilePath(bad), false, String(bad));
});
test('collectNovaFilePaths: ищет пути в строках и вложенных данных, переживает циклы', () => {
    const a = { x: 'фото user/images/NOVA/a.png и ![](user/images/NOVA_thumbs/b.png)', list: [{ y: 'user/images/NOVA/c.png' }, 'user/images/NOVA/../evil.png'] };
    a.self = a;
    assert.deepEqual([...collectNovaFilePaths(a)].sort(), ['user/images/NOVA/a.png', 'user/images/NOVA/c.png', 'user/images/NOVA_thumbs/b.png']);
    assert.equal(collectNovaFilePaths(null).size, 0);
});

// Картинка w×h, заполняется функцией (x,y) → [r,g,b,a]
const img = (w, h, fn) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(fn(x, y), (y * w + x) * 4);
    return new FakeImageData(d, w, h);
};
const alpha = (im, x, y) => im.data[(y * im.width + x) * 4 + 3];

test('dominantEdgeColor: самый частый цвет по краю; прозрачный край → null', () => {
    const im = img(5, 5, (x, y) => (x === 0 || y === 0 || x === 4 || y === 4) ? [250, 250, 250, 255] : [10, 20, 30, 255]);
    assert.deepEqual(dominantEdgeColor(im.data, 5, 5), [250, 250, 250]);
    assert.equal(dominantEdgeColor(img(3, 3, () => [1, 2, 3, 0]).data, 3, 3), null);
});
test('eraseBackground: фон по краю стирается, объект в центре остаётся, исходник цел', () => {
    const im = img(7, 7, (x, y) => (x >= 2 && x <= 4 && y >= 2 && y <= 4) ? [200, 0, 0, 255] : [255, 255, 255, 255]);
    const out = eraseBackground(im, 10, false, FakeImageData);
    assert.equal(alpha(out, 0, 0), 0);
    assert.equal(alpha(out, 3, 3), 255);
    assert.equal(alpha(im, 0, 0), 255);
});
test('eraseBackground: замкнутый фон внутри контура — только с галочкой «везде»', () => {
    // красное кольцо с белой серединой
    const ring = (x, y) => (x === 0 || y === 0 || x === 6 || y === 6) ? [255, 255, 255, 255] : (x === 3 && y === 3) ? [255, 255, 255, 255] : [200, 0, 0, 255];
    const im = img(7, 7, ring);
    assert.equal(alpha(eraseBackground(im, 10, false, FakeImageData), 3, 3), 255);
    assert.equal(alpha(eraseBackground(im, 10, true, FakeImageData), 3, 3), 0);
});

test('formatMoodTubeTime: м:сс, ведущий ноль у секунд, минус и пусто → 0:00', () => {
    assert.equal(formatMoodTubeTime(0), '0:00');
    assert.equal(formatMoodTubeTime(65.9), '1:05');
    assert.equal(formatMoodTubeTime(600), '10:00');
    assert.equal(formatMoodTubeTime(-5), '0:00');
    assert.equal(formatMoodTubeTime(null), '0:00');
});

test('splitCssDeclarations: «;» в скобках и кавычках не режет, пустое пропускается', () => {
    assert.deepEqual(splitCssDeclarations('color:red; background:url(data:image/png;base64,AA); content:"a;b";;'), [
        'color:red', 'background:url(data:image/png;base64,AA)', 'content:"a;b"',
    ]);
    assert.deepEqual(splitCssDeclarations('  '), []);
});

const PROFILES = [
    { handle: '@anna', name: 'Анна', avatar: 'A' },
    { handle: '@me', name: 'Алекс', isUser: true },
    { handle: '@bob_k', name: 'Боб' },
];
test('resolveAuthorProfile: по хэндлу, по имени вместо хэндла, игрок', () => {
    assert.equal(resolveAuthorProfile('@Anna', PROFILES).name, 'Анна');
    assert.equal(resolveAuthorProfile('Боб', PROFILES).handle, '@bob_k');
    assert.equal(resolveAuthorProfile('@x', PROFILES, 'Анна').handle, '@anna');
    assert.equal(resolveAuthorProfile('@user', PROFILES).handle, '@me');
});
test('resolveAuthorProfile: игрока нет — запасной профиль с подписью, чужой — заглушка', () => {
    assert.deepEqual(resolveAuthorProfile('user', [], '', 'You'), { name: 'You', handle: '@user', avatar: '', color: '#1da1f2' });
    assert.deepEqual(resolveAuthorProfile('@ghost<>', [], ''), { name: '@ghost', handle: '@ghost', avatar: '', color: '#333' });
    assert.deepEqual(resolveAuthorProfile('', null, ''), { name: 'Unknown', handle: '@unknown', avatar: '', color: '#333' });
    assert.equal(resolveAuthorProfile('@ghost', [], 'Призрак').name, 'Призрак');
});

test('countRepliesDeep: считает все уровни, не массив → 0', () => {
    assert.equal(countRepliesDeep([{ replies: [{ replies: [{}] }, {}] }, {}]), 5);
    assert.equal(countRepliesDeep(undefined), 0);
    assert.equal(countRepliesDeep([null]), 1);
});

test('promptProfileLine: NPC, игрок, персонаж чата, маркер списка', () => {
    assert.equal(promptProfileLine({ name: 'Н', handle: '@n', type: 'npc', desc: 'д', style: 'с' }), 'Н (@n): д | Style: с');
    assert.ok(promptProfileLine({ name: 'Я', handle: '@me', isUser: true }, { bullet: true }).startsWith('- Я (@me): [PLAYER / USER]'));
    assert.ok(promptProfileLine({ name: 'А', handle: '@a' }).includes('character card'));
});

test('describeApiError: причина важнее сообщения, пусто → запасной текст', () => {
    assert.equal(describeApiError({ cause: { message: ' причина ' }, message: 'API request failed' }, 'пусто'), 'причина');
    assert.equal(describeApiError(new Error('Response not OK'), 'пусто'), 'Response not OK');
    assert.equal(describeApiError('строка', 'пусто'), 'строка');
    assert.equal(describeApiError(null, 'пусто'), 'пусто');
});

const CMDS = [{ name: '/фото' }, { name: '/музыка' }, { name: '/плейлист' }];
test('matchDMCommands: по началу имени в последней строке; с аргументами и не команда — пусто', () => {
    assert.deepEqual(matchDMCommands(CMDS, '/').map(c => c.name), ['/фото', '/музыка', '/плейлист']);
    assert.deepEqual(matchDMCommands(CMDS, '/ПЛ').map(c => c.name), ['/плейлист']);
    assert.deepEqual(matchDMCommands(CMDS, 'подпись\n/му').map(c => c.name), ['/музыка']);
    assert.deepEqual(matchDMCommands(CMDS, '/фото кот'), []);
    assert.deepEqual(matchDMCommands(CMDS, '/xyz'), []);
    assert.deepEqual(matchDMCommands(CMDS, 'просто текст'), []);
    assert.deepEqual(matchDMCommands(CMDS, null), []);
});

test('normalizeMusicShare: чистка треков, лимит 20, заметка и плейлист; пусто → null', () => {
    assert.deepEqual(normalizeMusicShare({ tracks: [' A ', '', null, 'B'], note: ' п ', playlist_name: ' Вечер ' }), { tracks: ['A', 'B'], note: 'п', playlistName: 'Вечер' });
    assert.equal(normalizeMusicShare({ tracks: Array.from({ length: 30 }, (_, i) => 't' + i) }).tracks.length, 20);
    assert.deepEqual(normalizeMusicShare({ tracks: ['A'] }), { tracks: ['A'], note: '', playlistName: '' });
    assert.equal(normalizeMusicShare({ tracks: [] }), null);
    assert.equal(normalizeMusicShare({ tracks: 'A' }), null);
    assert.equal(normalizeMusicShare(null), null);
});
test('addRecentTracks: повтор по регистру переезжает в конец, пустое пропускается, лимит режет начало', () => {
    const list = ['a', 'B'];
    addRecentTracks(list, ['A', ' ', 'c']);
    assert.deepEqual(list, ['B', 'A', 'c']);
    addRecentTracks(list, ['d', 'e'], 3);
    assert.deepEqual(list, ['c', 'd', 'e']);
});
test('clampImageBudget: 1–5, всё остальное 0', () => {
    assert.deepEqual([clampImageBudget('3'), clampImageBudget(9), clampImageBudget(1.9), clampImageBudget(0), clampImageBudget(-2), clampImageBudget('x'), clampImageBudget(null)], [3, 5, 1, 0, 0, 0, 0]);
});
test('isPhotoAllowedFor: пустой хэндл — нет, из списка запрещённых (в любой записи) — нет', () => {
    assert.equal(isPhotoAllowedFor('', []), false);
    assert.equal(isPhotoAllowedFor('@Anna', ['anna']), false);
    assert.equal(isPhotoAllowedFor('anna', ['@ANNA']), false);
    assert.equal(isPhotoAllowedFor('@bob', ['anna']), true);
    assert.equal(isPhotoAllowedFor('@bob', null), true);
});
