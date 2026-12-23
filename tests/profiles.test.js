import test from 'node:test';
import assert from 'node:assert/strict';
import { buildActiveProfiles } from '../lib/profiles.js';

const base = () => ({
    personaAvatarId: 'me.png', activePersona: { id: 'p1' }, disabledGroupChars: new Set(),
    defaultFolder: { active: true, npcs: [{ name: 'Кот', handle: '@cat', avatar: '', color: '#ff0', desc: 'д', style: 'с', active: true }, { name: 'Выкл', handle: '@off', active: false }] },
    customFolders: [],
});
const st = (extra = {}) => ({
    name1: 'Алекс', chatId: 'chat1',
    characters: [{ avatar: 'anna.png', name: 'Анна', id: 0 }, { avatar: 'bob.png', name: 'Боб', id: 1 }],
    extensionSettings: { NOVA: { charProfiles: {} } },
    characterId: 0,
    ...extra,
});

test('buildActiveProfiles: вне Таверны — только NPC папок', () => {
    const out = buildActiveProfiles(null, base());
    assert.deepEqual(out.map(p => p.handle), ['@cat']);
    assert.equal(out[0].type, 'npc');
});
test('buildActiveProfiles: персона игрока, персонаж чата, затем NPC', () => {
    const out = buildActiveProfiles(st(), base());
    assert.deepEqual(out.map(p => p.handle), ['@aleks', '@anna', '@cat']);
    assert.equal(out[0].isUser, true);
    assert.equal(out[0].avatar, '/User Avatars/me.png');
    assert.equal(out[0].chatName, 'Алекс');
    assert.equal(out[1].avatar, '/characters/anna.png');
    assert.equal(out[1].chatName, 'Анна');
});
test('buildActiveProfiles: свой профиль (имя, хэндл без @, своя аватарка) важнее карточки', () => {
    const ctx = st({ extensionSettings: { NOVA: { charProfiles: { p1: { name: 'Ал', handle: 'alex_x' }, 'anna.png': { name: 'Энн', handle: '@ann', custom_avatar: 'user/images/NOVA/a.png' } } } } });
    const out = buildActiveProfiles(ctx, base());
    assert.deepEqual([out[0].name, out[0].handle], ['Ал', '@alex_x']);
    assert.deepEqual([out[1].name, out[1].handle, out[1].avatar], ['Энн', '@ann', 'user/images/NOVA/a.png']);
});
test('buildActiveProfiles: отключённый персонаж не попадает', () => {
    const s = base();
    s.disabledGroupChars = new Set(['anna.png']);
    assert.deepEqual(buildActiveProfiles(st(), s).map(p => p.handle), ['@aleks', '@cat']);
});
test('buildActiveProfiles: группа — участники, кроме отключённых и неизвестных', () => {
    const ctx = st({ characterId: undefined, groupId: 'g1', groups: [{ id: 'g1', members: ['anna.png', 'bob.png', 'ghost.png'] }] });
    const s = base();
    s.disabledGroupChars = new Set(['bob.png']);
    assert.deepEqual(buildActiveProfiles(ctx, s).map(p => p.handle), ['@aleks', '@anna', '@cat']);
    assert.deepEqual(buildActiveProfiles(ctx, base()).map(p => p.handle), ['@aleks', '@anna', '@bob', '@cat']);
});
test('buildActiveProfiles: Default выключена, пользовательские папки — по активности и привязке к чату', () => {
    const s = base();
    s.defaultFolder.active = false;
    const npc = h => ({ name: h, handle: h, active: true });
    s.customFolders = [
        { active: true, chatIds: null, npcs: [npc('@global')] },
        { active: true, chatIds: ['chat1'], npcs: [npc('@here'), { ...npc('@sleep'), active: false }] },
        { active: true, chatIds: ['other'], npcs: [npc('@elsewhere')] },
        { active: false, chatIds: null, npcs: [npc('@off')] },
    ];
    assert.deepEqual(buildActiveProfiles(st(), s).filter(p => p.type === 'npc').map(p => p.handle), ['@global', '@here']);
});
