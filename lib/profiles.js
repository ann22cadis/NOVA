// Профили, участвующие в ленте: персона игрока, персонажи чата (или группы),
// NPC папки Default и активных папок. Всё состояние приходит параметрами.
import { transliterate } from './misc.js';

/**
 * @param {object|null} stContext контекст Таверны (или null вне неё)
 * @param {{personaAvatarId, activePersona, disabledGroupChars: Set<string>, defaultFolder, customFolders: Array}} state
 */
export function buildActiveProfiles(stContext, { personaAvatarId, activePersona, disabledGroupChars, defaultFolder, customFolders }) {
    const active = [];

    if (stContext) {
        const charProfiles = stContext.extensionSettings?.NOVA?.charProfiles || {};
        const { characters, groups, characterId, groupId } = stContext;

        // User Persona
        const personaName = stContext.name1 || 'User';
        const personaAvatarUrl = personaAvatarId;
        if (personaName) {
            const genProfile = (activePersona && charProfiles[activePersona.id]) || {};
            let avatarUrl = personaAvatarUrl ? `/User Avatars/${personaAvatarUrl}` : '';
            if (genProfile.custom_avatar) avatarUrl = genProfile.custom_avatar;
            let h = genProfile.handle || `@${transliterate(personaName || 'user')}`;
            if (!h.startsWith('@')) h = '@' + h;
            active.push({
                type: 'char',
                isUser: true,
                name: genProfile.name || personaName,
                // Имя, под которым персона известна в самом чате. В соцсети профиль
                // можно переименовать во что угодно, но ролеплею нужно имя из Таверны —
                // иначе расшифровка ника указывает на кого-то, кого в чате не существует
                chatName: personaName,
                handle: h,
                avatar: avatarUrl,
                banner: genProfile.banner || null,
                desc: genProfile.desc,
                style: genProfile.style
            });
        }

        if (groupId && groups) {
            const group = groups.find(g => g.id === groupId || String(g.id) === String(groupId));
            if (group && group.members) {
                group.members.forEach(memberId => {
                    const char = characters.find(c => c.avatar === memberId || String(c.id) === String(memberId));
                    if (char && !disabledGroupChars.has(String(memberId))) {
                        const genProfile = charProfiles[char.avatar] || {};
                        let avatarUrl = char.avatar ? `/characters/${char.avatar}` : '';
                        if (genProfile.custom_avatar) avatarUrl = genProfile.custom_avatar;
                        let h = genProfile.handle || `@${transliterate(char.name || 'user')}`;
                        if (!h.startsWith('@')) h = '@' + h;
                        active.push({ type: 'char', name: genProfile.name || char.name, chatName: char.name, handle: h, avatar: avatarUrl, banner: genProfile.banner || null, desc: genProfile.desc, style: genProfile.style });
                    }
                });
            }
        } else if (characterId !== undefined && characters && characters[characterId]) {
            const char = characters[characterId];
            if (!disabledGroupChars.has(String(char.avatar))) {
                const genProfile = charProfiles[char.avatar] || {};
                let avatarUrl = char.avatar ? `/characters/${char.avatar}` : '';
                if (genProfile.custom_avatar) avatarUrl = genProfile.custom_avatar;
                let h = genProfile.handle || `@${transliterate(char.name || 'user')}`;
                if (!h.startsWith('@')) h = '@' + h;
                active.push({ type: 'char', name: genProfile.name || char.name, chatName: char.name, handle: h, avatar: avatarUrl, banner: genProfile.banner || null, desc: genProfile.desc, style: genProfile.style });
            }
        }
    }

    // 2. Default Folder NPCs
    if (defaultFolder.active) {
        defaultFolder.npcs.filter(n => n.active).forEach(n => {
            active.push({ type: 'npc', name: n.name, handle: n.handle, avatar: n.avatar, banner: n.banner || null, desc: n.desc, style: n.style, color: n.color });
        });
    }

    const currentChatId = stContext ? stContext.chatId : null;

    // 3. Custom Folders (only active ones for the current chat, or global ones без привязки)
    customFolders.filter(f => f.active && (!f.chatIds || f.chatIds.includes(currentChatId))).forEach(f => {
        f.npcs.filter(n => n.active).forEach(n => {
            active.push({ type: 'npc', name: n.name, handle: n.handle, avatar: n.avatar, banner: n.banner || null, desc: n.desc, style: n.style, color: n.color });
        });
    });

    return active;
}
