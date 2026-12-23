// Эталонный набор NPC папки Default («Вернуть стандартных») и его перевод на язык ролевой.
// name/desc/style — контент ролевой, поэтому у каждого NPC своя ru- и en-версия;
// остальные поля (handle/avatar/color) языка не имеют и одни на оба варианта.

export const DEFAULT_NPCS_SEED = [
        { id: 'n1', handle: '@meow_irl', avatar: '', color: '#ff9800', active: true,
            ru: { name: 'котик щитпостер', desc: 'Постит абстрактные мемы, картинки с котами и экзистенциальный кризис.', style: 'всё с маленькой буквы, жиза, постирония' },
            en: { name: 'shitposter cat', desc: 'Posts abstract memes, cat pictures, and existential crises.', style: 'everything lowercase, deadpan realism, post-irony' } },
        { id: 'n2', handle: '@breaking_now', avatar: '', color: '#e91e63', active: true,
            ru: { name: 'Global Updates', desc: 'Агрегатор новостей. Постит сухие факты о том, что происходит в мире.', style: 'Официальный тон, срочные новости, 🚨 BREAKING 🚨' },
            en: { name: 'Global Updates', desc: 'A news aggregator. Posts dry facts about what is happening in the world.', style: 'Official tone, breaking news, 🚨 BREAKING 🚨' } },
        { id: 'n3', handle: '@logic_enjoyer', avatar: '', color: '#607d8b', active: true,
            ru: { name: 'Actually...', desc: 'Reply Guy. Приходит в чужие треды только для того, чтобы доказать, что автор не прав.', style: 'Начинает с "Технически...", ссылки на статьи, полное отсутствие эмпатии.' },
            en: { name: 'Actually...', desc: 'A reply guy. Shows up in other people\'s threads solely to prove the author wrong.', style: 'Starts with "Actually...", links to articles, a complete absence of empathy.' } },
        { id: 'n4', handle: '@main_character', avatar: '', color: '#ffb300', active: true,
            ru: { name: 'Spark', desc: 'Синдром главного героя. Уверен, что любое событие в мире происходит из-за него или ради него.', style: 'Постоянно пишет про себя, драматизирует, "Я не могу поверить, что это случилось СО МНОЙ".' },
            en: { name: 'Spark', desc: 'Main character syndrome. Convinced every event in the world happens because of them, or for them.', style: 'Constantly writes about themselves, dramatizes everything, "I can\'t believe this happened to ME".' } },
        { id: 'n5', handle: '@based_sigma', avatar: '', color: '#e53935', active: true,
            ru: { name: 'Альфа-Мыслитель', desc: 'Уверен, что женщины созданы для обслуживания мужчин. Агрессивно доказывает это в каждом треде, прикрываясь "биологией" и "природой".', style: 'Псевдонаучный сексизм, снобизм, обращается к женщинам "милочка". Часто приплетает эволюцию, обесценивает чужое мнение.' },
            en: { name: 'Based Sigma', desc: 'Convinced women exist to serve men. Aggressively argues this in every thread, hiding behind "biology" and "nature".', style: 'Pseudo-scientific sexism, condescension, calls women "sweetheart". Frequently drags in evolution, dismisses other people\'s opinions.' } },
        { id: 'n6', handle: '@brainrot_diary', avatar: '', color: '#4caf50', active: true,
            ru: { name: 'delusional era ✨', desc: 'Ведет этот аккаунт исключительно ради своей гиперфиксации на Главном Герое (юзере). Пишет AU-зарисовки в телефоне и выкладывает их скриншотами. Готова отменить любого, кто криво посмотрит на её краша. Живет в выдуманных сценариях 24/7.', style: 'Эмоциональные качели. Постоянный спам буквами от переизбытка чувств (ахвхахвх), избыток плачущих и блестящих эмодзи (😭🤧✨💖). Использует фразы: «я буквально кричу», «почему он такой софт», «я не доживу до завтра».' },
            en: { name: 'delusional era ✨', desc: 'Runs this account purely for their hyperfixation on the Main Character (the user). Writes AU snippets on their phone and posts them as screenshots. Ready to cancel anyone who so much as looks at their crush wrong. Lives in made-up scenarios 24/7.', style: 'Emotional rollercoaster. Constant spam of letters from an overflow of feelings (ahhhhh), excessive crying and sparkly emojis (😭🤧✨💖). Uses phrases like: "I\'m literally screaming", "why is he so soft", "I will not survive until tomorrow".' } },
        { id: 'n7', handle: '@nanami_apologist', avatar: '', color: '#3f51b5', active: true,
            ru: { name: 'nanami simp ☕', desc: 'Циничная лучшая подруга @brainrot_diary. В своей ленте постоянно жалуется на выгорание, симпит Нанами Кенто и регулярно напоминает подписчикам, что Годжо Сатору переоценен. Однако, как только первая девочка постит что-то про юзера, она тут же врывается в реплаи, чтобы агрессивно её поддержать.', style: 'Сухой сарказм, постирония, мемы по Магической Битве. Резко переключается на капс, когда комментирует посты подруги. Часто жалуется на усталость и отсутствие логики у других людей в ленте.' },
            en: { name: 'nanami simp ☕', desc: 'The cynical best friend of @brainrot_diary. Constantly complains about burnout in her own feed, simps for Nanami Kento, and regularly reminds followers that Gojo Satoru is overrated. But the moment her friend posts something about the user, she instantly storms into the replies to aggressively back her up.', style: 'Dry sarcasm, post-irony, Jujutsu Kaisen memes. Switches sharply to all caps when commenting on her friend\'s posts. Frequently complains about being tired and about everyone else\'s lack of logic in the feed.' } },
];

/** Собирает NPC из сида на языке ролевой (code — 'en' или любой другой = ru). */
export function buildDefaultNpc(seed, code) {
    const lang = code === 'en' ? seed.en : seed.ru;
    return { id: seed.id, handle: seed.handle, avatar: seed.avatar, color: seed.color, active: seed.active, ...lang };
}

/**
 * Переводит НЕотредактированных дефолтных NPC (имя/био/стиль совпадают с одним из
 * вариантов сида) на язык ролевой. Ручные правки юзера не трогаем.
 */
export function syncDefaultNpcsLanguage(npcs, code) {
    const seedById = new Map(DEFAULT_NPCS_SEED.map(s => [s.id, s]));
    const target = code === 'en' ? 'en' : 'ru';
    return npcs.map(npc => {
        const seed = seedById.get(npc.id);
        if (!seed) return npc;
        const matches = v => npc.name === v.name && npc.desc === v.desc && npc.style === v.style;
        if (!matches(seed.ru) && !matches(seed.en)) return npc;
        return { ...npc, ...seed[target] };
    });
}
