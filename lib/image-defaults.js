// Генерация изображений: дефолтные тексты и настройки, прошлые дефолты (для миграции),
// список моделей Naistera и подсказки «какие модели рисуют». Чистые данные и нормализация.

// Пресет по умолчанию. Это ХУДОЖЕСТВЕННАЯ часть: контракт JSON и порядок сборки
// описания живут в prompts.js, поэтому пресет можно переписать как угодно,
// не сломав разбор ответа.
export const NOVA_IMAGE_PRESET_DEFAULT = `Act as a virtual photographer for the characters in this roleplay. Whenever a character takes a selfie, photographs their surroundings, or sends someone a photo, this governs what goes into the "prompt" field — the goal is a photo that reads as a real, unposed phone snapshot, never a staged studio portrait or a clean 3D render.

CAMERA AND ANGLE — rotate through these, never repeat the same one twice in a row:
- Selfie at arm's length (front camera, slight wide-lens distortion on the face).
- Mirror selfie in a smudged bathroom mirror, phone visible in hand.
- Phone propped on a shelf or ledge, self-timer, wider shot.
- Shot out a window or across a room.
- No face at all — food, a half-eaten breakfast with only a hand in frame, an object, a view.
- A pet already established in the story.

SHOT FLAWS (pick 1–2 per photo) — a perfect composition reads as fake: the top of the head cropped off by the frame edge, a tilted horizon, a blurred finger at the edge of the frame, a random passerby in the background, harsh flash glare, a lens flare.

VARIETY: never send two close-up face selfies back to back. If the previous photo was a close-up of the face, this one has to be a detail shot (shoes, an object on a table) or a shot of the surroundings instead.

EMOTION — through muscles, never through labels. Words like "sad", "happy", "angry" flatten the face; describe what the muscles are actually doing:
- Instead of "happy": eyes narrowed, faint creases forming at their corners, mouth corners lifted unevenly, face relaxed.
- Instead of "angry": brows drawn together, jaw set, lips pressed into a thin line, a sharp look from under lowered brows.
Always say where the eyes are pointed: straight into the lens, at the phone screen, past the camera into empty space, at their own reflection.

CHARACTERS — first names only, no surnames. Never describe fixed traits (eye colour, hair colour, facial features, body build) — those come from the reference photo and words only fight it. Describe only what changes: clothing (a rumpled t-shirt, an unbuttoned shirt), condition (damp skin, hair mussed by wind), and pose. Nobody floats — give them a point of contact (leaning on a wall, sitting on the edge of a tub, weight on one leg), and the hand holding the phone is always either extended or bent at the elbow.

INTIMACY AND MOOD — for a romantic, charged, or suggestive scene, the words nude, sexy, erotic, naked are off-limits. Build the mood through implication and light instead: deep shadow over the lower body, framing cropped at the collarbone or shoulders, steam on a mirror, a strap slipping off one shoulder, a sheet balled in a fist, half-light, neon through a window, backlight turning the figure into a silhouette.

ASSEMBLING THE PROMPT: one dense paragraph, 100–200 words, comma-separated, no line breaks. Order: camera/angle, subject's NAME IN CAPS, shot flaw, pose and facial-muscle physics (emotion), clothing, light and background.

Append this block VERBATIM at the very end of every prompt, after the scene description — it locks in the intended look and blocks unwanted output:
NEGATIVE PROMPT: 3D render, photorealism, heavy dark shadows, low-key lighting, thick lineart, cel-shading, matte finish, flat colors, messy watercolor.`;

export const squashSpaces = text => String(text || '').replace(/\s+/g, ' ').trim();

// Прошлые дефолты — дословно, чтобы отличить нетронутый пресет от переписанного
// руками. Сравнение по одной фразе затёрло бы и чужую работу.
export const LEGACY_PRESET_TEXTS = [
    // самый первый, расплывчатый и на русском
    `Фотографии выглядят так, будто их правда сняли на телефон и выложили в соцсеть:
живой любительский кадр, естественный свет, слегка небрежная композиция, без студийного глянца.
Поводы обычные: селфи, еда, вид из окна, питомец, купленная вещь, случайный момент дня.
Не приукрашивай: если персонажу сейчас плохо, это видно и на фото.
Внешность персонажа бери из его карточки и описывай подробно — цвет волос и глаз, телосложение, одежду,
иначе на каждой картинке будет новый человек.`,
    // второй: типы кадра были тут, а порядок сборки — зашит в код
    `PICK THE SHOT TYPE that fits what is happening right now — do not default to a selfie every time:
1. Selfie — arm extended, looking into the front camera, slight wide-lens distortion.
2. Mirror selfie — standing at a mirror, phone visible in hand, back camera.
3. Taken by someone else — natural pose or caught mid-activity, shot from across the room.
4. Taken unnoticed — the subject does not know they are being photographed: shot from a distance, part of the frame blocked by something in the foreground.
5. No faces at all — food, a view from a window, an object, a hand holding a cup.
6. Pet — an animal that already exists in the story.

WHAT MAKES IT LOOK REAL:
- An ordinary reason to post, not a photoshoot: what they are eating, where they are stuck, what they just bought.
- Imperfect framing — slightly tilted horizon, subject off-centre, a cropped elbow.
- Do not prettify. If the character is having a bad day, the photo shows it: bad light, tired face, messy room.`,
    // третий: полная версия с порядком сборки промпта и ночным разделом —
    // заменена на протокол "виртуального фотографа" (см. NOVA_IMAGE_PRESET_DEFAULT)
    `PICK THE SHOT TYPE that fits what is happening right now — do not default to a selfie every time:
1. Selfie — arm extended, looking into the front camera, slight wide-lens distortion.
2. Mirror selfie — standing at a mirror, phone visible in hand, back camera.
3. Taken by someone else — natural pose or caught mid-activity, shot from across the room.
4. Taken unnoticed — the subject does not know they are being photographed: shot from a distance, part of the frame blocked by something in the foreground.
5. No faces at all — food, a view from a window, an object, a hand holding a cup.
6. Pet — an animal that already exists in the story.

BUILD THE PROMPT IN THIS ORDER:
1. CAMERA: shot type, angle and phone-camera artefact — "smartphone selfie camera, high angle", "mirror selfie", "candid snapshot, slight motion blur", "zoomed-in shot from across the room, foreground partly blocking the lens".
2. WHO IS IN FRAME: lead with the FIRST NAME IN CAPS (ANNA, KENTO). Always name distinguishing marks — tattoos, scars, piercings, glasses. Mention hair only when the scene changed it: bed hair, wet, windblown. Give the expression.
3. OUTFIT — MANDATORY: it must match what the character is actually wearing in the story right now. Name the COLOUR of every item plus fabric, fit and condition ("oversized washed-black graphic tee", "unzipped grey hoodie"), and do not forget accessories.
4. POSE AND HANDS: what the hands are doing — holding the phone, adjusting hair, holding a cup, or nothing in particular for an unnoticed shot. Add "anatomically correct proportions, five fingers per visible hand".
5. ENVIRONMENT: a separate sentence, an ordinary place — messy bedroom, car interior, cafe table, bus window, office corridor. For an unnoticed shot, name what blocks the lens ("out-of-focus menu edge in the foreground").
6. LIGHT: direct phone flash, ring-light catch in the eyes, sunlight through a car window, a room lit only by a monitor.

ONE single photograph. No text overlays, no watermarks, no collages, no split panels.

WHAT MAKES IT LOOK REAL:
- An ordinary reason to post, not a photoshoot: what they are eating, where they are stuck, what they just bought.
- Imperfect framing — slightly tilted horizon, subject off-centre, a cropped elbow.
- Do not prettify. If the character is having a bad day, the photo shows it: bad light, tired face, messy room.

LATE-NIGHT / PRIVATE SNAPSHOT — in private messages only, and only when the mood is genuinely there:
- Camera: low-light phone camera, grainy flash.
- Visual noise, at least three of: tangled sheets, messy hair, heavy shadow, blurred foreground, tight crop.
- Concealment, at least two of: deep shadow, blanket pulled up, face half-hidden behind the phone, low lying-down angle.
- Suggestion comes from framing and light only. Never anything explicit.`,
].map(squashSpaces);

// Стиль вынесен отдельным полем: его меняют часто, а протокол выше — почти никогда.
// Реализм тут не обязателен — это просто нейтральная отправная точка.
export const NOVA_IMAGE_STYLE_DEFAULT = 'Semi-realistic high-end digital painting, modern Korean illustrator aesthetic, high-key overexposed pastel color grading, blinding white environmental light with vibrant saturated accents, lineless art, extremely delicate contours, translucent subsurface scattering, ultra-fine dynamic wispy brushstrokes, hyper-glossy rendering, sharp luminous specular glints, detailed glassy textures, blinding ethereal backlighting, intense high-key illumination, soft luminous bloom, heavy digital noise, prominent film grain overlay, smooth airbrush blending mixed with sharp micro-detailing.';

// Прошлые дефолты стиля — дословно, как и LEGACY_PRESET_TEXTS выше: чтобы
// менять текст даже под тем же именем "Default", не трогая стиль, который
// пользователь всё-таки написал сам под этим именем ПОСЛЕ миграции
export const LEGACY_STYLE_TEXTS = [
    'semi-realistic, candid amateur smartphone photography, natural imperfect lighting',
    `Fully rendered painterly digital illustration, semi-realistic faceted brushwork, natural muted neutral
color grading with soft cool-warm balance, low-to-moderate desaturation, no outlines or contour lines, forms
built entirely from hard-edged geometric color patches meeting directly, angular chunky brushstrokes standing
in for fine texture and fur detail, flat plane shading with minimal blending between adjacent color shapes,
soft directional natural lighting with gentle falloff, semi-realistic proportions with detailed painterly eye
rendering and small soft catchlights, subtle painterly grain, crisp clean edges throughout with no visible
sketch or construction lines.`,
].map(squashSpaces);

export const NOVA_IMAGE_DEFAULTS = {
    enabled: false,
    max_per_batch: 1,
    profiles: [],
    active_profile: '',
    presets: [],
    active_preset: '',
    styles: [],
    active_style: '',
    references: [],
    references_enabled: true,
    // Что брать из чужого расширения, если источник — не свой профиль
    source_refs: true,
    source_style: true,
    // Хэндлы тех, кому фото запрещено. Храним запрет, а не разрешение:
    // новый персонаж в чате сразу умеет фото, и настройка не требуется
    photo_blocked: [],
};


// Размеры OpenAI-совместимых эндпоинтов и соотношения сторон Gemini
export const NOVA_IMAGE_SIZES = ['1024x1024', '1792x1024', '1024x1792', '512x512'];

/**
 * Достраивает блок image_gen до полного вида: недостающие поля, стартовые пресет и стиль,
 * замена устаревших дефолтов. Меняет cfg на месте и возвращает его.
 */
export function fillImageSettings(cfg, now = Date.now()) {
    for (const [key, value] of Object.entries(NOVA_IMAGE_DEFAULTS)) {
        if (cfg[key] === undefined) cfg[key] = Array.isArray(value) ? [] : value;
    }
    // Откуда настройки: 'own', 'auto' или id из image-sources.js. Раньше был один
    // переключатель «взять из sillyimages» — он и означал «что найдётся»
    if (!cfg.source) cfg.source = cfg.use_sillyimages ? 'auto' : 'own';
    delete cfg.use_sillyimages;
    if (!Array.isArray(cfg.profiles)) cfg.profiles = [];
    if (!Array.isArray(cfg.presets)) cfg.presets = [];
    if (!Array.isArray(cfg.styles)) cfg.styles = [];
    if (!Array.isArray(cfg.references)) cfg.references = [];
    if (!Array.isArray(cfg.photo_blocked)) cfg.photo_blocked = [];

    // Стартовый пресет: без него негде писать правила заполнения тега
    if (cfg.presets.length === 0) {
        const preset = {
            id: `preset_${now}`,
            name: 'Default',
            prompt: NOVA_IMAGE_PRESET_DEFAULT,
        };
        cfg.presets.push(preset);
        cfg.active_preset = preset.id;
    }
    cfg.presets.forEach(p => {
        // Два способа поймать устаревший дефолт:
        // 1) текст дословно совпадает с одним из старых дефолтов — сработает даже
        //    если пресет успели переименовать;
        // 2) имя всё ещё дефолтное ("Фото с телефона") — тут дословно НЕ
        //    сверяем и заменяем принудительно, даже если текст внутри правили
        //    руками: имя "Фото с телефона" не предназначено для ручных
        //    пресетов, так что раз оно осталось — это сид, а не чья-то работа
        const isLegacyText = typeof p.prompt === 'string' && LEGACY_PRESET_TEXTS.includes(squashSpaces(p.prompt));
        const isLegacyName = p.name === 'Фото с телефона';
        if (isLegacyText || isLegacyName) {
            p.prompt = NOVA_IMAGE_PRESET_DEFAULT;
            p.name = 'Default';
        }
    });

    // Стартовый стиль: раньше стиль жил внутри пресета — при первом переходе
    // на отдельный список переносим то, что там уже было написано, а не теряем его
    if (cfg.styles.length === 0) {
        const legacyStyle = String(
            (cfg.presets.find(p => p.id === cfg.active_preset) || cfg.presets[0])?.style || ''
        ).trim() || NOVA_IMAGE_STYLE_DEFAULT;
        const style = {
            id: `style_${now}`,
            name: 'Default',
            style: legacyStyle,
            preview: '',
        };
        cfg.styles.push(style);
        cfg.active_style = style.id;
    }
    cfg.styles.forEach(s => {
        // Старый сид-стиль назывался "Фото с телефона" — переименовываем в
        // English, как и одноимённый пресет выше
        if (s.name === 'Фото с телефона') s.name = 'Default';
        // Текст стиля меняем по содержимому (не по имени, в отличие от пресета
        // выше) — так стиль, который пользователь напишет под именем "Default"
        // СЕЙЧАС, не затрётся снова на следующей перезагрузке
        if (typeof s.style === 'string' && LEGACY_STYLE_TEXTS.includes(squashSpaces(s.style))) {
            s.style = NOVA_IMAGE_STYLE_DEFAULT;
        }
    });
    return cfg;
}

// У Naistera нет эндпоинта со списком моделей — он фиксированный, из её документации
// Запасной список: действующий NOVA берёт с naistera.org/api/models
export const NAISTERA_MODELS = [
    { id: 'nano-banana-2', name: 'Nano Banana 2.1' },
    { id: 'nano-banana-2-lite', name: 'Nano Banana 2 Lite' },
    { id: 'nano-banana-3', name: 'Nano Banana 3' },
    { id: 'gpt-image-2', name: 'GPT Image 2' },
    { id: 'novelai-v4.5', name: 'NovelAI V4.5' },
    { id: 'novelai-v5', name: 'NovelAI V5' },
];

// По этим словам отличаем рисующие модели от языковых в общем списке /v1/models
export const IMAGE_MODEL_HINTS = [
    'dall-e', 'gpt-image', 'imagen', 'nano-banana', 'nano banana', 'flux', 'stable-diffusion',
    'sdxl', 'midjourney', 'ideogram', 'seedream', 'hidream', 'dreamshaper', 'qwen-image',
    'wanx', 'image', 'draw', 'paint',
];
