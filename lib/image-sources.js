// Настройки генерации картинок из чужих расширений: подключение, стиль и рефы.
// Только чтение: чужие настройки NOVA никогда не меняет. Без DOM и сети.
import { keywordMatches, tokenizeForMatch } from './text-utils.js';

/** У первых двух общий ключ настроек, поэтому различает их только манифест расширения. */
export const IMAGE_SOURCES = [
    { id: 'sillyimages', title: 'sillyimages', author: '0xl0cal', key: 'inline_image_gen', repo: /0xl0cal\/sillyimages/i },
    { id: 'notsosilly', title: 'notsosillynotsoimages', author: 'aceeenvw', key: 'inline_image_gen', repo: /aceeenvw\/notsosillynotsoimages/i },
    { id: 'slay', title: 'SLAY Images', author: 'wewwaistyping', key: 'slay_image_gen', repo: /wewwaistyping\/SLAYimages/i },
];
export const getImageSource = id => IMAGE_SOURCES.find(s => s.id === id) || null;

/** Какому источнику принадлежит расширение; null — это не генератор картинок. */
export function matchImageExtension(manifest) {
    return IMAGE_SOURCES.find(s => s.repo.test(String(manifest?.homePage || '')))?.id || null;
}

const str = value => String(value ?? '').trim();
const trimUrl = value => str(value).replace(/\/+$/, '');
const isGoogle = url => { try { return /(^|\.)googleapis\.com$/i.test(new URL(url).hostname); } catch { return false; } };
const isGptImage = model => /gpt-image/i.test(str(model));

// Своё подключение по типу: старые версии sillyimages держали его в полях вида geminiEndpoint
const slot = (s, type, field) => str(s[field]) || str(s[`${type}${field[0].toUpperCase()}${field.slice(1)}`]);

const UNSUPPORTED = { novelai: 'NovelAI', a1111: 'A1111 / Forge' };

function naistera(s, endpoint, apiKey) {
    const model = str(s.naisteraModel) || 'grok';
    const base = endpoint.replace(/\/api\/(generate|models)$/i, '') || 'https://naistera.org';
    return {
        apiType: 'naistera', model, apiKey,
        urls: { generate: `${base}/api/generate` },
        aspect_ratio: s.naisteraAspectRatio,
        preset: /^grok/i.test(model) ? str(s.naisteraPreset) : '',
        max_refs: /novelai|grok-pro/i.test(model) ? 0 : 5,
    };
}

function gemini(s, base, apiKey, url) {
    return {
        apiType: 'gemini', model: slot(s, 'gemini', 'model'), apiKey, urls: { generate: url },
        aspect_ratio: s.aspectRatio, image_size: s.imageSize, max_refs: 5,
        // Прокси не всегда разрешают гугловский заголовок, и браузер обрывает запрос
        google_auth: isGoogle(base),
    };
}

function readOriginal(s) {
    const type = str(s.apiType) || 'openai';
    if (UNSUPPORTED[type]) return { unsupported: UNSUPPORTED[type] };
    const defaults = { xai: 'https://api.x.ai', openrouter: 'https://openrouter.ai/api/v1', electronhub: 'https://api.electronhub.ai' };
    const base = trimUrl(slot(s, type, 'endpoint')) || defaults[type] || '';
    const apiKey = slot(s, type, 'apiKey');
    const model = slot(s, type, 'model');
    const at = path => (s.rawEndpoint ? base : `${base}${path}`);

    if (type === 'naistera') return naistera(s, base, apiKey);
    if (!base) return {};
    if (type === 'gemini') return gemini(s, base, apiKey, at(`/v1beta/models/${model}:generateContent`));
    if (type === 'openrouter') {
        return { apiType: 'chat', chat: 'openrouter', model, apiKey, urls: { generate: at('/chat/completions') }, aspect_ratio: s.aspectRatio, image_size: s.imageSize, max_refs: 5 };
    }
    if (type === 'xai') {
        const root = base.replace(/\/v1$/i, '');
        const xaiAt = path => (s.rawEndpoint ? base : `${root}${path}`);
        return {
            apiType: 'xai', model, apiKey, urls: { generate: xaiAt('/v1/images/generations'), edits: xaiAt('/v1/images/edits') },
            aspect_ratio: s.xaiAspectRatio, image_size: str(s.xaiResolution).toUpperCase(), max_refs: /grok-imagine-image/i.test(model) ? 3 : 0,
        };
    }
    const single = /flux-1-kontext/i.test(model);
    return {
        apiType: 'openai', model, apiKey, urls: { generate: at('/v1/images/generations'), edits: at('/v1/images/edits') },
        quality: str(s.quality), max_refs: single || (type === 'electronhub' && isGptImage(model)) ? 1 : isGptImage(model) ? 5 : 0,
    };
}

function readNotSoSilly(s) {
    const type = str(s.apiType) || 'openai';
    if (UNSUPPORTED[type]) return { unsupported: UNSUPPORTED[type] };
    const endpoint = trimUrl(slot(s, type, 'endpoint'));
    const apiKey = slot(s, type, 'apiKey');
    const model = slot(s, type, 'model');
    if (type === 'naistera') {
        const profile = naistera(s, endpoint, apiKey);
        return s.naisteraSendRefs === false ? { ...profile, max_refs: 0 } : profile;
    }
    if (!endpoint) return {};
    const override = str(s.pathOverride) && `/${str(s.pathOverride).replace(/^\/+/, '').replace('{model}', model)}`;
    if (type === 'gemini') {
        const base = endpoint.replace(/\/v1beta\/models(\/[^?]*)?$/i, '');
        const path = `/v1beta/models/${model}:generateContent`;
        const profile = gemini(s, base, apiKey, `${base}${override || path}`);
        // Часть агрегаторов держит Gemini под /compatible — пробуем его после 404
        if (!override && !/\/compatible(\/|$)/i.test(base)) profile.urls.fallback = `${base}/compatible${path}`;
        return s.geminiSendRefs === false ? { ...profile, max_refs: 0 } : profile;
    }
    const base = endpoint.replace(/\/v1\/(images\/(generations|edits)|models)$/i, '').replace(/\/compatible$/i, '');
    return {
        apiType: 'openai', model, apiKey,
        urls: { generate: `${base}${override || '/v1/images/generations'}`, edits: `${base}${override || '/v1/images/edits'}` },
        quality: str(s.quality), max_refs: 4, json_refs: !isGptImage(model),
    };
}

function readSlay(s) {
    const type = str(s.apiType) || 'openai';
    if (UNSUPPORTED[type]) return { unsupported: UNSUPPORTED[type] };
    const raw = trimUrl(slot(s, type, 'endpoint'));
    const apiKey = slot(s, type, 'apiKey');
    const model = slot(s, type, 'model');
    // Кадр в SLAY выбирает человек; модель решает сама, только когда там «auto»
    const fixed = value => ({ force_aspect: str(value) !== 'auto' });
    if (type === 'naistera') return { ...naistera(s, /naistera/i.test(raw) ? raw : '', apiKey), ...fixed(s.naisteraAspectRatio) };
    if (!raw) return {};
    if (type === 'custom') {
        const common = { model, apiKey, model_optional: true, ...fixed(s.aspectRatio), aspect_ratio: s.aspectRatio, image_size: s.imageSize };
        if (s.customBodyFormat === 'images') return { ...common, apiType: 'openai', urls: { generate: raw }, max_refs: 0 };
        if (s.customBodyFormat === 'edits') {
            return { ...common, apiType: 'openai', urls: { generate: raw, edits: raw }, max_refs: 5, refs_required: true, quality: s.editsQuality === 'auto' ? '' : str(s.editsQuality), fidelity: s.editsHighFidelity ? 'high' : '' };
        }
        return { ...common, apiType: 'chat', chat: 'text', urls: { generate: raw }, max_refs: 5 };
    }
    const base = raw.replace(/\/v1(beta)?$/i, '');
    if (type === 'gemini') return { ...gemini(s, base, apiKey, `${base}/v1beta/models/${model}:generateContent`), ...fixed(s.aspectRatio) };
    return {
        apiType: 'chat', chat: 'text', model, apiKey, model_optional: true, urls: { generate: `${base}/v1/chat/completions` },
        aspect_ratio: s.aspectRatio, image_size: s.imageSize, max_refs: 5, ...fixed(s.aspectRatio),
    };
}

const READERS = { sillyimages: readOriginal, notsosilly: readNotSoSilly, slay: readSlay };

/**
 * Подключение из чужого расширения в формате профиля NOVA.
 * @returns {{ profile: object|null, problem: ''|'empty'|'no-connection'|'unsupported', detail?: string }}
 */
export function readSourceProfile(id, allSettings) {
    const source = getImageSource(id);
    const s = source && allSettings?.[source.key];
    if (!s || typeof s !== 'object') return { profile: null, problem: 'empty' };
    const read = READERS[id](s);
    if (read.unsupported) return { profile: null, problem: 'unsupported', detail: read.unsupported };
    if (!read.urls?.generate || !read.apiKey || (!read.model && !read.model_optional)) return { profile: null, problem: 'no-connection' };
    const instruction = id === 'sillyimages'
        ? (s.refInstructionEnabled === false ? '' : str(s.refInstruction) || undefined)
        : undefined;
    return {
        problem: '',
        profile: { id: `__${id}`, name: source.title, external: id, endpoint: read.urls.generate, ref_instruction: instruction, ...read },
    };
}

/** Стиль, выбранный в чужом расширении; пустой текст — там ничего не выбрано. */
export function readSourceStyle(id, allSettings) {
    const s = allSettings?.[getImageSource(id)?.key] || {};
    if (id === 'sillyimages') {
        const active = (Array.isArray(s.styles) ? s.styles : []).find(x => x?.id && x.id === s.activeStyleId);
        return { name: str(active?.name), text: str(active?.value) };
    }
    if (id === 'slay') return { name: str(s.slayStyleName), text: str(s.slayStyle) };
    return { name: '', text: '' };
}

/**
 * Какой источник сейчас действует. «Авто» берёт включённое расширение с заполненным
 * подключением, затем просто включённое, затем — то, чьи настройки остались.
 * @param {Record<string, 'on'|'off'>|null} installed null — расширения ещё не опрошены
 */
export function resolveImageSource(choice, installed, allSettings) {
    if (choice !== 'auto') return getImageSource(choice)?.id || 'own';
    const usable = id => !!readSourceProfile(id, allSettings).profile;
    const on = IMAGE_SOURCES.map(s => s.id).filter(id => installed?.[id] === 'on');
    if (on.length) return on.find(usable) || on[0];
    const shared = allSettings?.inline_image_gen;
    const guess = shared && 'refScope' in shared && !('lorebooks' in shared) ? 'notsosilly' : 'sillyimages';
    return [guess, 'slay'].find(usable) || '';
}

// ─── Рефы ───

const GENERIC = new Set(['user', 'character', 'char', 'persona', 'the', 'and', 'von', 'van', 'юзер', 'персонаж']);
const aliases = name => str(name).split(/[,;|/]/).map(a => a.trim()).filter(Boolean);
const anyAlias = (names, tokens) => names.some(n => !GENERIC.has(n.toLowerCase()) && keywordMatches(n, tokens));
/** Имя героя: целиком или любым его словом — в описании кадра обычно пишут «Law», а не всё имя. */
const anyWord = (names, tokens, min = 3) => anyAlias(names, tokens)
    || names.some(n => tokenizeForMatch(n).some(w => w.length >= min && !GENERIC.has(w) && tokens.includes(w)));

const imageOf = ref => str(ref?.imagePath) || str(ref?.imageBase64) || str(ref?.imageData);
const hero = (who, names, image, description = '') => ({ who, name: names[0] || '', image, description: str(description), test: tokens => anyWord(names, tokens) });
const uniq = list => [...new Set(list.map(str).filter(Boolean))];

function originalRefs(s, env) {
    const out = [];
    const isNaistera = s.apiType === 'naistera';
    const library = s.characterReferenceLibrary || {};
    const person = (who, names, bucket, avatar, avatarUrl) => {
        const entry = library[bucket]?.[`avatar:${avatar}`];
        const all = uniq([...names, entry?.displayName]);
        if (entry?.primary?.enabled !== false) out.push(hero(who, all, str(entry?.primary?.imagePath) || avatarUrl, entry?.primary?.description));
        for (const item of entry?.appearanceItems || []) {
            if (item?.type === 'image' && item.enabled !== false) out.push(hero(who, all, str(item.imagePath), item.description));
        }
    };
    if ((isNaistera ? s.naisteraSendCharAvatar : s.sendCharAvatar) && env.charAvatar) {
        person('char', env.charNames, 'characters', env.charAvatar, `/characters/${encodeURIComponent(env.charAvatar)}`);
    }
    const persona = s.useActiveUserPersonaAvatar ? env.personaAvatar : str(s.userAvatarFile) || env.personaAvatar;
    if ((isNaistera ? s.naisteraSendUserAvatar : s.sendUserAvatar) && persona) {
        person('user', env.userNames, 'users', persona, `/User Avatars/${encodeURIComponent(persona)}`);
    }

    const power = s.additionalReferencesMode === 'power';
    const books = (Array.isArray(s.lorebooks) ? s.lorebooks : []).filter(b => !power || b?.enabled !== false);
    const refs = books.flatMap(b => b?.refs || []).filter(r => r && r.enabled !== false && str(r.name) && (str(r.imagePath) || str(r.description)));
    if (power) refs.sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0));
    for (const r of refs) {
        const extra = power ? str(r.secondaryKeys).split(',').map(str).filter(Boolean) : [];
        const describe = s.sendRefDescriptions !== false ? str(r.description) : '';
        out.push({
            who: 'ref', name: power && r.useRegex ? '' : aliases(r.name)[0] || '', image: str(r.imagePath), description: describe,
            always: r.matchMode === 'always',
            test: (tokens, prompt) => (power && r.useRegex ? matchesRegex(r.name, prompt) : aliases(r.name).some(a => keywordMatches(a, tokens)))
                && extra.every(k => keywordMatches(k, tokens)),
        });
    }
    return out;
}

function matchesRegex(source, prompt) {
    const raw = str(source);
    const parts = raw.match(/^\/(.+)\/([a-z]*)$/);
    try {
        return new RegExp(parts ? parts[1] : raw, (parts?.[2] || 'iu').replace(/[gy]/g, '')).test(prompt);
    } catch {
        return false;
    }
}

function slotRefs(box, env, npcTest) {
    if (!box) return [];
    const out = [];
    if (imageOf(box.charRef)) out.push(hero('char', uniq([...env.charNames, ...aliases(box.charRef.name)]), imageOf(box.charRef)));
    if (imageOf(box.userRef)) out.push(hero('user', uniq([...env.userNames, ...aliases(box.userRef.name)]), imageOf(box.userRef)));
    for (const npc of Array.isArray(box.npcReferences) ? box.npcReferences : []) {
        if (imageOf(npc) && str(npc.name)) out.push({ who: 'npc', name: aliases(npc.name)[0], image: imageOf(npc), description: '', test: tokens => npcTest(npc.name, tokens) });
    }
    return out;
}

function notSoSillyRefs(s, env) {
    const owner = env.groupId ? `group:${env.groupId}` : env.charAvatar ? `character:${env.charAvatar}` : '';
    const byOwner = s.characterRefs?.[owner];
    const box = s.refScope === 'per-chat' ? env.chatRefs || byOwner || s : s.refScope === 'per-character' ? byOwner || s : s;
    return slotRefs(box, env, (name, tokens) => anyAlias(aliases(name), tokens));
}

function slayRefs(s, env) {
    const npcTest = (name, tokens) => anyWord(aliases(name), tokens, 2);
    const allowed = refs => refs.filter(r => (r.who !== 'char' || (s.apiType === 'naistera' ? s.naisteraSendCharAvatar || s.sendCharAvatar : s.sendCharAvatar) !== false)
        && (r.who !== 'user' || (s.apiType === 'naistera' ? s.naisteraSendUserAvatar || s.sendUserAvatar : s.sendUserAvatar) !== false));
    if (env.groupId) {
        // В группе у каждого участника свой набор, лицо игрока — общее
        const user = s.slayGroupRefs?.[env.groupId]?.userRef;
        return allowed([
            ...slotRefs({ userRef: user }, env, npcTest),
            ...env.members.flatMap(m => {
                const box = s.perCharacterRefs?.[m.cardName];
                return box ? slotRefs({ ...box, userRef: null }, { ...env, charNames: m.names }, npcTest) : [];
            }),
        ]);
    }
    return allowed(slotRefs(s.perCharacterRefs?.[env.cardName] || s, env, npcTest));
}

const REF_READERS = { sillyimages: originalRefs, notsosilly: notSoSillyRefs, slay: slayRefs };

/**
 * Все рефы источника для текущего чата.
 * @param {object} env первым в charNames/userNames идёт имя, которым героя зовут в кадре:
 *   { cardName, charNames, charAvatar, userNames, personaAvatar, groupId, members, chatRefs }
 */
export function listSourceReferences(id, allSettings, env) {
    const s = allSettings?.[getImageSource(id)?.key];
    if (!s || !REF_READERS[id]) return [];
    return REF_READERS[id](s, { charNames: [], userNames: [], members: [], ...env }).filter(r => r.image || r.description);
}

/** Рефы, которые относятся к этому кадру: «всегда» и названные в описании. */
export function pickSourceReferences(refs, prompt) {
    const tokens = tokenizeForMatch(prompt);
    const seen = new Set();
    return refs.filter(r => {
        if (!r.always && !r.test(tokens, String(prompt || ''))) return false;
        const key = r.image || r.description;
        return !seen.has(key) && seen.add(key);
    });
}
