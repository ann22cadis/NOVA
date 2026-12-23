/**
 * Настройки генерации и всё, что читает их из ctx: значения по умолчанию, профиль
 * соединения, «Рассуждения». Без DOM — ctx приходит параметром.
 */
import { DEFAULT_THINKING_BUDGET, buildMainApiReasoning } from './model-connection.js';

// Значения по умолчанию для настроек генерации.
// Думалка на минимуме + жёсткий лимит ответа: у reasoning-моделей (Gemini 3, o-series и т.п.)
// размышления тратят тот же бюджет, что и текст, поэтому «Авто» стабильно рвёт JSON на полуслове.
export const NOVA_GEN_DEFAULTS = {
    max_tokens: '2500',
    thinking_budget: DEFAULT_THINKING_BUDGET,
    // Сколько прошлого уходит модели в промпт. У ленты лимит был всегда (12 постов),
    // а переписка отдавалась ЦЕЛИКОМ — с каждым сообщением промпт рос, и на длинных
    // тредах это упиралось в лимиты провайдера (те самые 429 и обрывы JSON).
    // Оба вынесены в ползунки: у кого контекст большой — поднимет, у кого 429 — опустит.
    feed_history_size: '12',
    dm_history_size: '40',
};

export function getGenSetting(ctx, key) {
    const value = ctx?.extensionSettings?.NOVA?.[key];
    return (value === undefined || value === null || value === '') ? NOVA_GEN_DEFAULTS[key] : value;
}

/**
 * Числовой лимит истории из настроек. Ноль на ползунке = «без ограничения»
 * (Infinity), чтобы slice просто ничего не отрезал.
 */
export function historyLimit(ctx, key) {
    const raw = parseInt(getGenSetting(ctx, key), 10);
    if (!Number.isFinite(raw) || raw < 0) return parseInt(NOVA_GEN_DEFAULTS[key], 10);
    return raw === 0 ? Infinity : raw;
}

// Ключи модели в настройках Chat Completion — почти везде `${source}_model`
const SOURCE_MODEL_KEYS = { makersuite: 'google_model' };

export function getSourceModel(ctx, source) {
    if (!source) return '';
    const settings = ctx?.chatCompletionSettings || {};
    return settings[SOURCE_MODEL_KEYS[source] || `${source}_model`] || '';
}


// Профиль соединения по сохранённому id (приоритет) или имени
export function getSelectedConnectionProfile(ctx) {
    const settings = ctx?.extensionSettings?.NOVA || {};
    const profileName = settings.connection_profile || '';
    const profileId = settings.connection_profile_id || '';
    if (!profileName && !profileId) return null;

    const profiles = ctx?.extensionSettings?.connectionManager?.profiles || [];
    const profile = (profileId && profiles.find(p => p.id === profileId))
        || profiles.find(p => p.name === profileName)
        || profiles.find(p => p.id === profileName);

    if (!profile) throw new Error(`Профиль '${profileName || profileId}' не найден. Выберите профиль заново в настройках NOVA.`);

    // Профиль могли переименовать — подтягиваем актуальное имя
    if (profile.name && profile.name !== profileName) {
        ctx.extensionSettings.NOVA.connection_profile = profile.name;
        ctx.saveSettingsDebounced?.();
    }
    return profile;
}

const warnedPresetMismatch = new Set();

/**
 * Таверна собирает payload из пресета профиля, и все настройки конкретного провайдера
 * (custom_include_headers у прокси, vertexai_auth_mode, провайдеры OpenRouter, top_k…)
 * добавляются по полю chat_completion_source ИЗ ПРЕСЕТА, а не из профиля.
 * Пресет от другого источника (или его отсутствие) — и половина payload теряется.
 */
export function warnIfPresetMismatched(ctx, profile, profileName, source) {
    if (warnedPresetMismatch.has(profile.id)) return;
    warnedPresetMismatch.add(profile.id);

    if (!profile.preset) {
        // Silently ignore missing presets to match DreamAlbum behavior
        return;
    }

    const preset = ctx?.getPresetManager?.('openai')?.getCompletionPresetByName?.(profile.preset);
    if (!preset) return;

    if (preset.chat_completion_source && preset.chat_completion_source !== source) {
        // Silently ignore preset mismatches
    }
}

/**
 * Главный API дёргается через generateRaw, который не принимает оверрайды payload,
 * поэтому настройку «Рассуждения» временно проставляем прямо в настройки Chat Completion.
 * @returns {() => void} функция отката
 */
export function applyMainApiReasoning(ctx, effort) {
    const settings = ctx?.chatCompletionSettings;
    // Text Completion не умеет reasoning_effort — там настройка неприменима
    if (!settings || ctx.mainApi !== 'openai') return () => {};

    const source = settings.chat_completion_source;
    const reasoning = buildMainApiReasoning(effort, source, getSourceModel(ctx, source));
    // «Как в Таверне» — её настройки не трогаем вообще
    if (!reasoning) return () => {};

    const prevEffort = settings.reasoning_effort;
    const prevShowThoughts = settings.show_thoughts;
    Object.assign(settings, reasoning);

    return () => {
        settings.reasoning_effort = prevEffort;
        settings.show_thoughts = prevShowThoughts;
    };
}
