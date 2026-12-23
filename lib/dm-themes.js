// Темы оформления ЛС-чата: данные и выбор по id. Красят весь экран переписки через
// CSS-переменные (см. applyDMThemeVars в index.js). Название — геттер, чтобы язык
// читался в момент показа.

export function createDMThemes(t) {
    return [
        {
            id: 'default', get name() { return t('Обычная'); }, background: null, vars: null,
            userBubble: null, otherBubble: null,
        },
        {
            id: 'love', get name() { return t('Романтика'); },
            background: 'linear-gradient(160deg, #2a1520 0%, #3d1d2e 55%, #241019 100%)',
            userBubble: '#a8355f', otherBubble: '#3a2130',
            vars: {
                'user-bubble': '#a8355f', 'user-text': '#ffffff',
                'other-bubble': '#3a2130', 'other-text': '#f5e3ea',
                surface: '#1e0f18', card: '#33202c',
                'card-text': '#f5e3ea', accent: '#e0729c', 'accent-text': '#1e0f18',
                text: '#f7e9ef', muted: '#c9a3b5', border: '#59374a',
            },
        },
        {
            id: 'midnight', get name() { return t('Полночь'); },
            background: 'linear-gradient(160deg, #0f2027 0%, #203a43 55%, #16242b 100%)',
            userBubble: '#2f5d8a', otherBubble: '#1d2f38',
            vars: {
                'user-bubble': '#2f5d8a', 'user-text': '#ffffff',
                'other-bubble': '#1d2f38', 'other-text': '#dce8ef',
                surface: '#0c1a20', card: '#1a2c35',
                'card-text': '#dce8ef', accent: '#6fa8dc', 'accent-text': '#0c1a20',
                text: '#e8eef2', muted: '#93a9b5', border: '#2f4a58',
            },
        },
        {
            id: 'forest', get name() { return t('Лес'); },
            background: 'linear-gradient(160deg, #282b22 0%, #1b1c18 60%, #131410 100%)',
            userBubble: '#59654a', otherBubble: '#1b1c18',
            vars: {
                'user-bubble': '#59654a', 'user-text': '#eaeee4',
                'other-bubble': '#1b1c18', 'other-text': '#e3e8de',
                surface: '#131410', card: '#282b22',
                'card-text': '#e3e8de', accent: '#a9bd9d', 'accent-text': '#131410',
                text: '#e3e8de', muted: '#a3b391', border: '#6d7c58',
            },
        },
        {
            id: 'sunset', get name() { return t('Закат'); },
            background: 'linear-gradient(160deg, #2b1220 0%, #6b2f3d 55%, #94472f 100%)',
            userBubble: '#b04a5f', otherBubble: '#33202a',
            vars: {
                'user-bubble': '#b04a5f', 'user-text': '#ffffff',
                'other-bubble': '#33202a', 'other-text': '#f7e6dd',
                surface: '#24121c', card: '#3a2430',
                'card-text': '#f7e6dd', accent: '#ff8f6b', 'accent-text': '#24121c',
                text: '#fdeee6', muted: '#d3ab9c', border: '#5c3341',
            },
        },
    ];
}

// Полный список ключей — чтобы при смене темы гарантированно снять переменные
// прошлой, а не оставить их подмешанными в новую
export const NOVA_DM_THEME_VAR_KEYS = [
    'user-bubble', 'user-text', 'other-bubble', 'other-text',
    'surface', 'card', 'card-text', 'accent', 'accent-text', 'text', 'muted', 'border',
];

/** Тема по id; неизвестный id — первая («Обычная»). */
export function pickDMTheme(themes, id) {
    return themes.find(t => t.id === id) || themes[0];
}
