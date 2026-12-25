import { generateRaw } from '../../../../script.js';
import { groupUnusedImages, pickImagesToDelete } from './lib/image-cleanup.js';
import { NovaPrompts } from './prompts.js';
import { Popup, POPUP_RESULT } from '../../../popup.js';
import { copyText, saveBase64AsFile } from '../../../utils.js';
import { NAISTERA_URL, fetchNaisteraModels, NOVA_REF_INSTRUCTION, NOVA_MAX_REFERENCES, NOVA_ASPECT_RATIOS, aspectToOpenAISize, providerImageToDataUrl, imageApiErrorText, imageReferenceLimit, generateNovaImage as generateNovaImageCore } from './lib/image-gen.js';
import { IMAGE_SOURCES, getImageSource, matchImageExtension, readSourceProfile, readSourceStyle, resolveImageSource, listSourceReferences, pickSourceReferences } from './lib/image-sources.js';
import { reasoningCaveat, DEFAULT_THINKING_BUDGET, extractTextFromResponse, buildConnectionOverrides, normalizeReasoningEffort, buildReasoningPayload, buildMessages, expandMacros } from './lib/model-connection.js';
import { NOVA_GEN_DEFAULTS, getGenSetting, historyLimit, getSelectedConnectionProfile, applyMainApiReasoning, warnIfPresetMismatched, getSourceModel } from './lib/gen-settings.js';
import { escapeRegex, stripReasoningBlocks as stripReasoningBlocksCore, parseJSONFromText as parseJSONFromTextCore } from './lib/model-json.js';
import { escapeHtml, cleanLabel, cleanFreeText, cleanHandle, safeColor, letterStyle, cssImageUrl, safeCount, isLocalImagePath, pickModelItemFields, formatPostText as formatPostTextCore, normHandle } from './lib/sanitize.js';
import { collectUnsyncedEvents as collectUnsyncedEventsCore, describeEvents as describeEventsCore, markLatestAsSynced, contextMarkerRegex as contextMarkerRegexCore, describeDMMessage as describeDMMessageCore } from './lib/events.js';
import { extractImageTag, extractSpanTagJson, parseTagJson, extractRelationshipTag, extractMusicTag, extractAvatarDecisionTag } from './lib/model-tags.js';
import { REACTIONS, EMOJI_STYLES, emojiStyle, quickReaction, renderEmoji, setReaction, ownReaction, applyModelReactions, renderReactions, renderVoice, resetOwnMessage, countUnanswered, textToRestore } from './lib/dm-extras.js';
import { wireVoices, wireDoubleTap, openMessageMenu } from './lib/dm-extras-view.js';
import { NOVA_IMAGE_DEFAULTS, NAISTERA_MODELS, IMAGE_MODEL_HINTS, fillImageSettings } from './lib/image-defaults.js';
import { NOVA_UI_DICT, normalizeWs, translateUi, translateError } from './lib/ui-dict.js';
import { DEFAULT_NPCS_SEED as DEFAULT_NPCS_SEED_DATA, buildDefaultNpc as buildDefaultNpcCore, syncDefaultNpcsLanguage as syncDefaultNpcsLanguageCore } from './lib/default-npcs.js';
import { createDMThemes, NOVA_DM_THEME_VAR_KEYS, pickDMTheme } from './lib/dm-themes.js';
import { pickReferences, normalizeReference, tokenizeForMatch, keywordMatches, parseRelativeTime, RELATIVE_TIME_UNITS_RU, RELATIVE_TIME_UNITS_EN, formatRelativeTime as formatRelativeTimeCore, pluralForms, splitMultiSpeakerText, stripInlineSenderPrefix, resolveTransferCurrency as resolveTransferCurrencyCore, formatMoney as formatMoneyCore } from './lib/text-utils.js';
import { applyProfilesToFeed, syncProfileInFeed, sanitizeStoredNpc, migrateFolderChatIds, pushFeedBackup, buildProfileLookup as buildProfileLookupFrom, matchProfileFor, slimForStorage, findSiblingFeeds, settleImage, settleImages, chatIdFromFile, moveChatData, dropChatData, FEED_BACKUPS_MAX } from './lib/storage.js';
import { revertRelationshipEntry, parseRelationshipData, applyRelationshipUpdate, ensureRelationshipSettings, ensureRelationshipRecord, createRelationshipBuckets, bucketForAffinity, formatAffinity, isNearDuplicateReaction, renameRelationship } from './lib/relationships.js';
import { describeWornPhrases, flattenPosts } from './lib/repeats.js';
import { buildActiveProfiles, findNpcByHandle, findQuietAcquaintances } from './lib/profiles.js';
import { normalizeMusicShare, addRecentTracks, clampImageBudget, isPhotoAllowedFor, matchDMCommands, countRepliesDeep, promptProfileLine, describeApiError as describeApiErrorCore, mapRepliesRecursive as mapRepliesCore, formatMoodTubeTime, splitCssDeclarations, resolveAuthorProfile as resolveAuthorProfileFrom } from './lib/misc.js';
import { createComposer } from './lib/composer.js';
import { applyPollVotes, createPoll, describePostExtras } from './lib/post-extras.js';
import { STORY_ASPECT, applyStoryViews, buildStories, describeStory, dropExpired, groupStories, isReaction, isStoryAlive, newStoryId, repostRef, storyRef } from './lib/stories.js';
import { createStoriesView, renderStoryQuote } from './lib/stories-view.js';
import { createMarkup, renderContextMarkers as renderContextMarkersCore } from './lib/markup.js';
import { ensureStickerSettings, stickerNameFromFile as stickerNameFromFileCore, normStickerName, stickerSnapshot, usableStickerPacks, findStickerByName, stickerSrc } from './lib/stickers.js';
import { createChatBridge, DEFAULT_SMS_DEPTH } from './lib/chat-bridge.js';
import { withoutMirrored } from './lib/chat-sms.js';
import { transliterate, parseUserDMCommand, isNovaFilePath, collectNovaFilePaths, eraseBackground } from './lib/misc.js';
import { createCallAI } from './lib/call-ai.js';
import { sanitizeContextPayload, tryParseJson, extractBalancedJson, isAllowedImageEndpoint } from './lib/pure.js';
// Живой биндинг: значение всегда актуальное, а не снимок на момент импорта.
// Не приходит через getContext() — эта функция там его просто не отдаёт
import { user_avatar as livePersonaAvatarId } from '../../../personas.js';
// Целиком, а не по именам: в старых версиях Таверны нужных полей может не быть
import * as tavernOpenAI from '../../../openai.js';
import * as tavernSecrets from '../../../secrets.js';
import * as tavernExtensions from '../../../extensions.js';

(async function() {
    console.log("[NOVA] Loading extension...");

    // Имя папки берём из URL самого модуля, а не хардкодим: после переименования Link → NOVA
    // расширение должно грузить style.css и шаблоны из той папки, где реально лежит.
    const EXTENSION_PATH = (() => {
        const m = /\/scripts\/extensions\/(.+)\/index\.js/.exec(import.meta.url);
        return m ? m[1] : 'third-party/NOVA';
    })();
    const TEMPLATES_PATH = `${EXTENSION_PATH}/templates`;

    let feedPosts = [];
    let dmThreads = [];
    // Сторис — свои и чужие, правила в lib/stories.js
    let stories = [];
    // Удалённое в личке, но оставшееся в тексте чата: не показываем снова
    let smsHidden = [];
    // Какому чату реально принадлежит то, что сейчас в feedPosts/dmThreads — не
    // обязательно текущему: chat_id_changed мог не долететь, а loadFeed() зовётся
    // только при открытии панели. saveFeed() сверяется с этим перед записью —
    // см. её же комментарий про защиту от затирания.
    let loadedFeedChatId = null;
    // Виртуальные минуты ролевой игры. Реальное время тут не годится: между генерациями
    // в РП может пройти три дня, а по часам — пять минут.
    let rpClock = 0;
    let customFolders = [];
    
    // У этих элементов поста своё действие — сам пост тап по ним не открывает
    const POST_OWN_CLICKS = 'button, a, .nova-attached-image, .nova-clickable-profile';
    // Сколько последних сообщений каждой переписки видит модель, когда пишет ленту
    const RECENT_DMS = 4;
    const NOVA_MENU_TABS = { history: 'Память', settings: 'Настройки' };
    let feedSelectMode = false;
    let selectedFeedPosts = new Set();

    // Тот же выбор вручную, что у постов ленты, но для ответов внутри открытого
    // треда — ключ это путь ответа (currentPath.join(',')), уникальный внутри
    // ОДНОГО открытого поста, а не глобально
    let replySelectMode = false;
    let selectedReplyKeys = new Set();
    let currentSinglePost = null;

    let novaSummarySize = 'short';
    
    /**
     * Ввод одной строки в стиле панели. Родной prompt() в мобильной Таверне
     * выглядит инородно и на некоторых оболочках блокируется.
     * @returns {Promise<string|null>} null — если отменили
     */
    // Валюты для переводов. Символ идёт в карточку, код — в промпт модели.
    // Юань пишем как 元, иначе он неотличим от иены: обе валюты используют ¥.
    const NOVA_CURRENCIES = [
        { code: 'USD', symbol: '$', get label() { return t('Доллар'); } },
        { code: 'EUR', symbol: '€', get label() { return t('Евро'); } },
        { code: 'RUB', symbol: '₽', get label() { return t('Рубль'); } },
        { code: 'GBP', symbol: '£', get label() { return t('Фунт'); } },
        { code: 'CNY', symbol: '元', get label() { return t('Юань'); } },
        { code: 'JPY', symbol: '¥', get label() { return t('Иена'); } },
    ];
    // Валюта, предвыбранная в диалоге перевода у пользователя. К персонажам отношения не имеет:
    // они берут валюту из сеттинга, и она приезжает в поле currency вместе с переводом.
    const DEFAULT_CURRENCY = 'USD';

    /**
     * Свой выпадающий список вместо <select>: нативный на телефоне открывается
     * системным пикером и выпадает из оформления расширения.
     */
    function buildCustomSelect(id, options, selectedValue) {
        const selected = options.find(o => o.value === selectedValue) || options[0];
        const items = options.map(o => `
            <div class="nova-select-option${o.value === selected?.value ? ' selected' : ''}" data-value="${o.value}">
                <span>${o.label}</span>
                <i class="fa-solid fa-check"></i>
            </div>`).join('');

        return `
            <div class="nova-select" id="${id}" data-value="${selected?.value ?? ''}">
                <button type="button" class="nova-select-trigger">
                    <span class="nova-select-label">${selected?.label ?? ''}</span>
                    <i class="fa-solid fa-chevron-down"></i>
                </button>
                <div class="nova-select-menu">${items}</div>
            </div>`;
    }

    // Одно делегирование на все кастомные списки внутри контейнера
    function wireCustomSelects($root) {
        $root.on('click', '.nova-select-trigger', function (e) {
            e.stopPropagation();
            const $select = $(this).closest('.nova-select');
            const wasOpen = $select.hasClass('open');
            $root.find('.nova-select').removeClass('open');
            $select.toggleClass('open', !wasOpen);
        });

        $root.on('click', '.nova-select-option', function (e) {
            // БЕЗ stopPropagation: некоторые списки (пресет/стиль/профиль картинок)
            // ещё и делегированы отдельно на document — те обработчики переключают
            // cfg.active_* и зовут renderImageSettings(), а не только красят лейбл.
            // stopPropagation тут глушил их полностью: список визуально открывался
            // и галочка переставлялась, но активный пресет/стиль на самом деле не
            // менялся — а сохранение потом улетало не в тот объект.
            const $option = $(this);
            const $select = $option.closest('.nova-select');
            $select.attr('data-value', $option.data('value'));
            $select.find('.nova-select-label').text($option.find('span').text());
            $select.find('.nova-select-option').removeClass('selected');
            $option.addClass('selected');
            $select.removeClass('open');
        });

        // Клик мимо — закрыть открытый список, но не сам диалог
        $root.on('click', function (e) {
            if (!$(e.target).closest('.nova-select').length) $root.find('.nova-select').removeClass('open');
        });
    }

    /**
     * Диалог перевода: сумма, валюта, комментарий и — в беседе — получатель.
     * @returns {Promise<{amount:number,currency:string,note:string,to:string}|null>}
     */
    function novaTransferDialog(recipients = []) {
        return new Promise(resolve => {
            const currencySelect = buildCustomSelect(
                'nova-transfer-currency',
                NOVA_CURRENCIES.map(c => ({ value: c.code, label: `${c.symbol} ${c.label}` })),
                DEFAULT_CURRENCY,
            );
            const recipientBlock = recipients.length > 1 ? `
                <div style="margin-bottom: 14px;">
                    <div style="color: var(--nova-text-muted); font-size: 13px; margin-bottom: 6px;">${t('Кому')}</div>
                    ${buildCustomSelect('nova-transfer-to', recipients.map(r => ({ value: r.handle, label: r.name })), recipients[0]?.handle)}
                </div>` : '';

            const html = `
                <div id="nova-transfer-overlay" class="nova-folder-overlay active" style="z-index: 9999; justify-content: center; align-items: center; padding: 20px; box-sizing: border-box; background: rgba(0,0,0,0.6);">
                    <div style="background: var(--nova-surface); border: 1px solid var(--nova-border); border-radius: 16px; padding: 24px; max-width: 340px; width: 100%; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
                        <div style="font-weight: bold; font-size: 18px; margin-bottom: 18px; color: var(--nova-text);">${t('Перевод')}</div>
                        ${recipientBlock}
                        <div style="display: flex; gap: 10px; margin-bottom: 14px;">
                            <div style="flex: 2; min-width: 0;">
                                <div style="color: var(--nova-text-muted); font-size: 13px; margin-bottom: 6px;">${t('Сумма')}</div>
                                <input id="nova-transfer-amount" type="number" min="1" step="1" placeholder="0" class="nova-transfer-field">
                            </div>
                            <div style="flex: 1.4; min-width: 0;">
                                <div style="color: var(--nova-text-muted); font-size: 13px; margin-bottom: 6px;">${t('Валюта')}</div>
                                ${currencySelect}
                            </div>
                        </div>
                        <div style="margin-bottom: 20px;">
                            <div style="color: var(--nova-text-muted); font-size: 13px; margin-bottom: 6px;">${t('Комментарий')}</div>
                            <input id="nova-transfer-note" type="text" placeholder="${t('необязательно')}" class="nova-transfer-field">
                        </div>
                        <div style="display: flex; gap: 12px;">
                            <button id="nova-transfer-cancel" style="flex: 1; background: var(--nova-surface-hover); color: var(--nova-text); border: none; cursor: pointer; padding: 10px 16px; border-radius: 8px; font-size: 14px; font-weight: bold;">${t('Отмена')}</button>
                            <button id="nova-transfer-ok" style="flex: 1; background: var(--nova-accent); color: var(--nova-dm-accent-text, white); border: none; cursor: pointer; padding: 10px 16px; border-radius: 8px; font-size: 14px; font-weight: bold;">${t('Отправить')}</button>
                        </div>
                    </div>
                </div>
            `;
            $('#nova-backdrop').append(html);
            const $overlay = $('#nova-transfer-overlay');
            const $amount = $('#nova-transfer-amount');
            wireCustomSelects($overlay);
            setTimeout(() => $amount.focus(), 50);

            const close = value => { $overlay.remove(); resolve(value); };
            const submit = () => {
                const amount = Math.round(Number(String($amount.val()).replace(',', '.')));
                if (!Number.isFinite(amount) || amount <= 0) {
                    toastr.warning(t('Введите сумму больше нуля.'));
                    return;
                }
                close({
                    amount,
                    currency: String($('#nova-transfer-currency').attr('data-value') || DEFAULT_CURRENCY),
                    note: String($('#nova-transfer-note').val() || '').trim(),
                    to: String($('#nova-transfer-to').attr('data-value') || ''),
                });
            };

            $('#nova-transfer-cancel').on('click', () => close(null));
            $('#nova-transfer-ok').on('click', submit);
            $overlay.on('keydown', e => {
                if (e.key === 'Enter') submit();
                if (e.key === 'Escape') close(null);
            });
            $overlay.on('click', e => { if (e.target === $overlay[0]) close(null); });
        });
    }

    /**
     * @param {boolean} multiline — поле в несколько строк вместо одной. Enter тогда
     *   переносит строку, а не подтверждает (иначе многострочный ввод невозможен),
     *   подтверждение — кнопкой или Ctrl/Cmd+Enter.
     */
    function novaPrompt(title, placeholder = '', type = 'text', multiline = false) {
        return new Promise(resolve => {
            const fieldStyle = 'width: 100%; box-sizing: border-box; background: var(--nova-surface-hover); border: 1px solid var(--nova-border); color: var(--nova-text); padding: 12px 14px; border-radius: 10px; outline: none; font-size: 15px; font-family: inherit; margin-bottom: 20px;';
            const field = multiline
                ? `<textarea id="nova-prompt-input" rows="3" class="nova-autogrow" placeholder="${placeholder}" style="${fieldStyle}"></textarea>`
                : `<input id="nova-prompt-input" type="${type}" placeholder="${placeholder}" style="${fieldStyle}">`;
            const html = `
                <div id="nova-prompt-overlay" class="nova-folder-overlay active" style="z-index: 9999; justify-content: center; align-items: center; padding: 20px; box-sizing: border-box; background: rgba(0,0,0,0.6);">
                    <div style="background: var(--nova-surface); border: 1px solid var(--nova-border); border-radius: 16px; padding: 24px; max-width: 320px; width: 100%; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
                        <div style="font-weight: bold; font-size: 18px; margin-bottom: 16px; color: var(--nova-text);">${title}</div>
                        ${field}
                        <div style="display: flex; gap: 12px;">
                            <button id="nova-prompt-cancel" style="flex: 1; background: var(--nova-surface-hover); color: var(--nova-text); border: none; cursor: pointer; padding: 10px 16px; border-radius: 8px; font-size: 14px; font-weight: bold;">${t('Отмена')}</button>
                            <button id="nova-prompt-ok" style="flex: 1; background: var(--nova-accent); color: white; border: none; cursor: pointer; padding: 10px 16px; border-radius: 8px; font-size: 14px; font-weight: bold;">${t('Готово')}</button>
                        </div>
                    </div>
                </div>
            `;
            $('#nova-backdrop').append(html);
            const $overlay = $('#nova-prompt-overlay');
            const $input = $('#nova-prompt-input');
            setTimeout(() => $input.focus(), 50);

            const close = value => { $overlay.remove(); resolve(value); };
            $('#nova-prompt-cancel').on('click', () => close(null));
            $('#nova-prompt-ok').on('click', () => close($input.val()));
            $input.on('keydown', e => {
                if (e.key === 'Enter' && (!multiline || e.ctrlKey || e.metaKey)) close($input.val());
                if (e.key === 'Escape') close(null);
            });
            $overlay.on('click', e => { if (e.target === $overlay[0]) close(null); });
        });
    }

    function novaConfirm(message, onConfirm, okLabel = t('Удалить'), okColor = '#f44336') {
        const html = `
            <div id="nova-confirm-overlay" class="nova-folder-overlay active" style="z-index: 9999; justify-content: center; align-items: center; padding: 20px; box-sizing: border-box; background: rgba(0,0,0,0.6);">
                <div style="background: var(--nova-dm-card, var(--nova-surface)); border: 1px solid var(--nova-dm-border, var(--nova-border)); border-radius: 16px; padding: 24px; max-width: 320px; width: 100%; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
                    <div style="font-weight: bold; font-size: 18px; margin-bottom: 12px; color: var(--nova-dm-card-text, var(--nova-text));">${t('Подтверждение')}</div>
                    <div style="color: var(--nova-dm-card-text, var(--nova-text-muted)); opacity: 0.85; font-size: 15px; margin-bottom: 24px; line-height: 1.4;">${message}</div>
                    <div style="display: flex; justify-content: center; gap: 12px; margin-top: 10px;">
                        <button id="nova-confirm-cancel" style="flex: 1; background: var(--nova-dm-other-bubble, var(--nova-surface-hover)); color: var(--nova-dm-card-text, var(--nova-text)); border: none; cursor: pointer; padding: 10px 16px; border-radius: 8px; font-size: 14px; font-weight: bold; transition: 0.2s;">${t('Отмена')}</button>
                        <button id="nova-confirm-ok" style="flex: 1; background: ${okColor}; color: white; border: none; cursor: pointer; padding: 10px 16px; border-radius: 8px; font-size: 14px; font-weight: bold; transition: 0.2s;">${escapeHtml(okLabel)}</button>
                    </div>
                </div>
            </div>
        `;
        $('#nova-backdrop').append(html);

        $('#nova-confirm-cancel').off('click').on('click', () => {
            $('#nova-confirm-overlay').remove();
        });

        $('#nova-confirm-ok').off('click').on('click', () => {
            $('#nova-confirm-overlay').remove();
            if (onConfirm) onConfirm();
        });
    }

    /**
     * До переименования расширение хранило всё под ключом Link. Переносим блок целиком
     * один раз, иначе у старых пользователей пропадут папки, профили и ленты чатов.
     */
    function migrateLegacySettings() {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!stContext?.extensionSettings) return;
        const legacy = stContext.extensionSettings.Link;
        if (!legacy || stContext.extensionSettings.NOVA) return;

        stContext.extensionSettings.NOVA = legacy;
        delete stContext.extensionSettings.Link;
        stContext.saveSettingsDebounced();
        console.log('[NOVA] Настройки перенесены со старого ключа Link.');
    }

    function loadFolders() {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (stContext && stContext.extensionSettings?.NOVA?.customFolders) {
            customFolders = stContext.extensionSettings.NOVA.customFolders;
            // Аватарки по внешним ссылкам (dicebear и т.п.) больше не грузим — вместо них инициал
            customFolders.forEach(f => (f.npcs || []).forEach(sanitizeStoredNpc));
            // Раньше папка держала ОДИН chatId — активация в новом чате перепривязывала
            // папку туда и молча выкидывала из старого. Переносим на список chatIds:
            // папка теперь активна в КАЖДОМ чате, где её когда-либо активировали, разом
            migrateFolderChatIds(customFolders);
        }
        if (stContext && stContext.extensionSettings?.NOVA?.defaultFolderState) {
            const state = stContext.extensionSettings.NOVA.defaultFolderState;
            if (state.active !== undefined) defaultFolder.active = state.active;

            if (Array.isArray(state.npcsData)) {
                // Новый формат: папка Default редактируется целиком
                defaultFolder.npcs = syncDefaultNpcsLanguage(state.npcsData);
                defaultFolder.npcs.forEach(sanitizeStoredNpc);
            } else if (state.npcs) {
                // Старый формат: сохранялись только флаги активности
                defaultFolder.npcs.forEach(npc => {
                    if (state.npcs[npc.id] !== undefined) {
                        npc.active = state.npcs[npc.id];
                    }
                });
            }
        }
    }

    function loadSettings() {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (stContext && stContext.extensionSettings?.NOVA) {
            if (stContext.extensionSettings.NOVA.summarySize !== undefined) {
                novaSummarySize = stContext.extensionSettings.NOVA.summarySize;
            }
            if (stContext.extensionSettings.NOVA.disabledGroupChars) {
                disabledGroupChars = new Set(stContext.extensionSettings.NOVA.disabledGroupChars.map(String));
            }
        }
    }
    
    function saveFolders() {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (stContext) {
            if (!stContext.extensionSettings.NOVA) stContext.extensionSettings.NOVA = {};
            stContext.extensionSettings.NOVA.customFolders = customFolders;
            stContext.extensionSettings.NOVA.summarySize = novaSummarySize;
            stContext.extensionSettings.NOVA.disabledGroupChars = Array.from(disabledGroupChars);
            
            stContext.extensionSettings.NOVA.defaultFolderState = {
                active: defaultFolder.active,
                npcsData: defaultFolder.npcs,
                npcs: {}
            };
            // Дублируем флаги активности для совместимости со старыми версиями
            defaultFolder.npcs.forEach(npc => {
                stContext.extensionSettings.NOVA.defaultFolderState.npcs[npc.id] = npc.active;
            });

            stContext.saveSettingsDebounced();
        }
    }

    /**
     * Снимок ленты чата ДО того, как мы к ней прикоснёмся — на случай, если что-то
     * в этой сессии её сломает. По снимку на каждое реальное изменение (сверяем по
     * числу постов/переписок — дёшево и достаточно, чтобы не плодить дубликаты при
     * частых переключениях туда-сюда без правок), максимум 5 штук на чат.
     */
    function backupChatFeedIfNeeded(chatId, entry) {
        if (!entry) return;
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!ctx?.extensionSettings) return;
        if (!ctx.extensionSettings.NOVA) ctx.extensionSettings.NOVA = {};
        const store = ctx.extensionSettings.NOVA;
        if (!store.chatFeedBackups || typeof store.chatFeedBackups !== 'object') store.chatFeedBackups = {};
        const list = store.chatFeedBackups[chatId] || (store.chatFeedBackups[chatId] = []);
        pushFeedBackup(list, entry);
    }

    // Чаты, из которых вышли посреди генерации: их объекты живут здесь, пока ответ
    // и картинки не лягут на место, — в настройках лежат только копии
    const parkedFeeds = new Map();
    const feedHolds = new Set();

    /** Держит ленту открытого чата, пока идёт запрос: результат попадёт в неё, даже если чат сменят. */
    function holdFeed() {
        const hold = { chatId: loadedFeedChatId };
        feedHolds.add(hold);
        const isOpen = () => loadedFeedChatId === hold.chatId;
        const save = () => {
            if (isOpen()) return saveFeed();
            const parked = parkedFeeds.get(hold.chatId);
            if (!parked) return;
            writeFeed(hold.chatId, parked);
            SillyTavern.getContext().saveSettingsDebounced();
        };
        return {
            get chatId() { return hold.chatId; },
            get posts() { return isOpen() ? feedPosts : parkedFeeds.get(hold.chatId)?.feedPosts || []; },
            isOpen, save,
            release: () => {
                if (!feedHolds.delete(hold) || isOpen()) return;
                save();
                if (![...feedHolds].some(h => h.chatId === hold.chatId)) parkedFeeds.delete(hold.chatId);
            },
        };
    }

    /** Открытые пост и переписка принадлежали прежнему чату — закрываем их вместе с режимами выбора. */
    function closeDetailViews() {
        $('#nova-view-single-dm, #nova-view-single-post, #nova-view-new-dm-overlay, #nova-view-public-profile').removeClass('active');
        $('#nova-item-action-menu').remove();
        clearDMThemeVars();
        clearPendingImage('dm');
        openDMMessages = null;
        currentSinglePost = null;
        feedSelectMode = false;
        selectedFeedPosts.clear();
        replySelectMode = false;
        selectedReplyKeys.clear();
    }

    /** @param {boolean} [opts.reload] данные чата поменяли в настройках — перечитать, хотя чат тот же */
    function loadFeed({ reload = false } = {}) {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        const switched = !stContext || loadedFeedChatId !== getCurrentChatId();
        if (!switched && !reload) {
            // Тот же чат: в памяти свежее, чем в настройках, и в эти объекты ещё может идти запись
            backupChatFeedIfNeeded(loadedFeedChatId, stContext.extensionSettings?.NOVA?.chatFeeds?.[loadedFeedChatId]);
            applyLatestProfileInfoToPosts();
            return;
        }
        if (switched && [...feedHolds].some(h => h.chatId === loadedFeedChatId)) {
            parkedFeeds.set(loadedFeedChatId, { feedPosts, dmThreads, stories, smsHidden, rpClock });
        }
        closeDetailViews();
        if (stContext) {
            const chatId = getCurrentChatId();
            const stored = stContext.extensionSettings?.NOVA?.chatFeeds?.[chatId];
            const parked = parkedFeeds.get(chatId);
            parkedFeeds.delete(chatId);
            backupChatFeedIfNeeded(chatId, stored);
            const entry = parked || stored;
            if (entry) {
                feedPosts = entry.feedPosts || [];
                dmThreads = entry.dmThreads || [];
                stories = entry.stories || [];
                smsHidden = entry.smsHidden || [];
                rpClock = Number(entry.rpClock) || 0;
                if (dmThreads.length > 0 && dmThreads[0].text !== undefined) {
                    dmThreads = []; // Сброс старого формата DMs
                }
                if (!parked) settleImages(feedPosts, dmThreads);
            } else {
                feedPosts = [];
                dmThreads = [];
                stories = [];
                smsHidden = [];
                rpClock = 0;
            }
            loadedFeedChatId = chatId;
        } else {
            feedPosts = [];
            dmThreads = [];
            stories = [];
            smsHidden = [];
            loadedFeedChatId = null;
        }
        chatBridge.remember();
        applyLatestProfileInfoToPosts();
    }

    function buildProfileLookup() {
        return buildProfileLookupFrom(typeof getActiveProfiles === 'function' ? getActiveProfiles() : []);
    }

    /** Все, у кого в сторис записаны имя и ник: авторы и посмотревшие. */
    const storyPeople = () => stories.flatMap(s => [s, ...(s.viewers || [])]);

    function applyLatestProfileInfoToPosts() {
        if (applyProfilesToFeed([...feedPosts, ...storyPeople()], dmThreads, buildProfileLookup(), resolveAuthorProfile)) {
            saveFeed();
        }
    }

    function saveFeed() {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (stContext) {
            const chatId = getCurrentChatId();
            if (!stContext.extensionSettings.NOVA) stContext.extensionSettings.NOVA = {};
            if (!stContext.extensionSettings.NOVA.chatFeeds) stContext.extensionSettings.NOVA.chatFeeds = {};
            // Защита от затирания: feedPosts/dmThreads в памяти могли остаться от
            // ПРЕЖНЕГО чата, если он сменился без loadFeed() следом (событие смены
            // чата не долетело, гонка при быстром переключении). Пишем под тот чат,
            // которому эти данные реально принадлежат — иначе можно затереть чужую,
            // настоящую ленту пустотой или чужой историей. chat_id_changed ниже это
            // держит в норме почти всегда, тут — подстраховка на случай, если нет.
            const targetChatId = loadedFeedChatId || chatId;
            if (targetChatId !== chatId) {
                console.warn('[NOVA] saveFeed(): в памяти данные другого чата — сохраняю под ним, а не под текущим', { loadedFeedChatId, chatId });
            }
            chatBridge.noteChanges();
            writeFeed(targetChatId, { feedPosts, dmThreads, stories, smsHidden, rpClock });
            stContext.saveSettingsDebounced();
        }
    }

    /**
     * Храним КОПИИ, а не сами массивы: тут из них вырезаются аватарки, а живые
     * объекты в памяти должны остаться нетронутыми — на них смотрит весь рендер.
     */
    function writeFeed(chatId, feed) {
        const lookup = buildProfileLookup();
        SillyTavern.getContext().extensionSettings.NOVA.chatFeeds[chatId] = {
            feedPosts: feed.feedPosts.map(p => slimForStorage(p, lookup)),
            dmThreads: feed.dmThreads.map(t => slimForStorage(t, lookup)),
            rpClock: feed.rpClock,
            ...(feed.stories.length ? { stories: feed.stories.map(s => ({ ...slimForStorage(s, lookup), ...(s.viewers ? { viewers: s.viewers.map(v => slimForStorage(v, lookup)) } : {}) })) } : {}),
            ...(feed.smsHidden.length ? { smsHidden: feed.smsHidden } : {}),
        };
    }

    /** Чат переименовали в Таверне: всё, что NOVA хранит по его имени, переезжает следом. */
    function renameChatData(from, to) {
        const { extensionSettings, saveSettingsDebounced } = SillyTavern.getContext();
        feedHolds.forEach(h => { if (h.chatId === from) h.chatId = to; });
        if (parkedFeeds.has(from)) {
            parkedFeeds.set(to, parkedFeeds.get(from));
            parkedFeeds.delete(from);
        }
        if (!moveChatData(extensionSettings.NOVA, customFolders, from, to)) return;
        saveSettingsDebounced();
        if (getCurrentChatId() === to) refreshAfterChatChange({ reload: true });
    }

    /** Чат удалили в Таверне: его лента больше не нужна. */
    function forgetChatData(chatId) {
        const { extensionSettings, saveSettingsDebounced } = SillyTavern.getContext();
        const removed = dropChatData(extensionSettings.NOVA, chatId);
        if (loadedFeedChatId === chatId) refreshAfterChatChange({ reload: true });
        parkedFeeds.delete(chatId);
        if (!removed.length) return;
        saveSettingsDebounced();
        releaseNovaImages(removed);
    }

    function refreshAfterChatChange(options) {
        storiesView?.close();
        loadFeed(options);
        chatBridge.applySettings();
        chatBridge.scheduleSync(false);
        chatBridge.scheduleFlush();
        if ($('#nova-view-feed').hasClass('active')) renderFeed();
        if ($('#nova-view-dms').hasClass('active')) renderDMs();
        updateUnreadBadge();
        updateRelationshipBadge();
    }

    /** @param {boolean} [opts.allChats] профиль общий для всех чатов — отношения переезжают на новый ник везде */
    function syncProfilePosts(oldHandle, newProfile, { allChats = false } = {}) {
        const store = SillyTavern.getContext().extensionSettings?.NOVA || {};
        const books = allChats ? Object.values(store.relationshipsByChat || {}) : [getRelationshipSettings()];
        const renamed = books.filter(rel => renameRelationship(rel, normHandle(oldHandle), normHandle(newProfile.handle)));
        if (renamed.length) saveRelationshipSettings();
        if (syncProfileInFeed([...feedPosts, ...storyPeople()], dmThreads, oldHandle, newProfile)) {
            saveFeed();
            renderFeed();
        }
    }

    function getChatBridgeSettings() {
        return (typeof SillyTavern !== 'undefined' && SillyTavern.getContext()?.extensionSettings?.NOVA?.chat_bridge) || {};
    }

    const chatBridge = createChatBridge({
        t,
        getContext: () => (typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null),
        getSettings: getChatBridgeSettings,
        getThreads: () => dmThreads,
        getHidden: () => smsHidden,
        setHidden: list => { smsHidden = list; },
        loadFeed: () => loadFeed(),
        isFeedOfCurrentChat: () => loadedFeedChatId === getCurrentChatId(),
        getProfiles: () => {
            const active = getActiveProfiles();
            return [...active, ...findQuietAcquaintances(getAllFolders(), active, getCurrentChatId())];
        },
        isGenerating: thread => isDMGenerating(thread),
        // Реакции — дело переписки: в строку SMS чата ролевой не идут
        describe: message => describeDMMessage({ ...message, reactions: undefined }),
        getTheme: thread => getDMTheme(thread?.theme),
        instruction: groups => NovaPrompts.smsInstruction(groups),
        saveFeed: () => saveFeed(),
        render: () => {
            updateUnreadBadge();
            if (!$('#nova-backdrop').is(':visible')) return;
            const index = dmThreads.findIndex(th => th.handle === $('#nova-view-single-dm').attr('data-thread-handle'));
            if ($('#nova-view-single-dm').hasClass('active') && index !== -1) openSingleDM(index);
            else renderDMs();
        },
        openThread: async handle => {
            await openNovaPanel();
            const index = dmThreads.findIndex(th => th.handle === handle);
            if (index === -1) return;
            $('.nova-nav-btn[data-target="dms"]').click();
            openSingleDM(index);
        },
    });

    // Отключённые персонажи в групповых чатах (по avatar/id)
    let disabledGroupChars = new Set();

    // Две независимые метки прогресса. Пересказ и дословная вставка — разные
    // способы донести события до ролеплея, и считать прочитанное они обязаны
    // порознь: иначе саммари «съедает» то, что ещё не вставлено, и наоборот.
    const MARK_SUMMARY = 'isLastSummarized';   // зелёная полоска
    const MARK_INSERT = 'isLastInserted';      // голубая полоска

    /**
     * Виды скрытых блоков, которые расширение кладёт в сообщения чата.
     * Пересказ и дословная вставка — разные сущности, поэтому у них разные
     * подписи в тексте блока, разный цвет полоски и разные карточки в «Памяти».
     */
    const CONTEXT_KINDS = {
        summary: {
            mark: MARK_SUMMARY,
            get title() { return t('Пересказ'); },            // как называется в интерфейсе
            color: '#4caf50',
            get markerText() { return t('Пересказано в чат'); },
        },
        transcript: {
            mark: MARK_INSERT,
            get title() { return t('Переписка'); },
            color: '#1da1f2',
            get markerText() { return t('Вставлено в чат'); },
        },
    };

    /** Подпись внутри блока (её видит модель в чате) — на языке ролевой. */
    function contextLabelFor(kind) {
        const chat = NovaPrompts.rp().chat;
        return kind === 'transcript' ? chat.transcriptLabel : chat.summaryLabel;
    }

    // Искать блоки надо по подписям ВСЕХ языков: вставленный по-русски блок обязан
    // находиться и после переключения ролевой на английский, и наоборот.
    // 💭 События — подпись из старых версий расширения, читаем ради совместимости.
    // Группа 1 — вид блока, группа 2 — сам текст.
    const CONTEXT_LABELS = ['💭 События', ...NovaPrompts.allContextLabels()].map(escapeRegex).join('|');
    /** Новый экземпляр: у глобальной регулярки живёт lastIndex и её нельзя переиспользовать. */
    function contextMarkerRegex(trailing = false) {
        return contextMarkerRegexCore(CONTEXT_LABELS, trailing);
    }

    /** По подписи из блока — какой это вид. Неизвестное считаем пересказом: так было раньше. */
    function contextKindByLabel(label) {
        return NovaPrompts.isTranscriptLabel(label) ? 'transcript' : 'summary';
    }

    /**
     * Полоски «докуда уже ушло в чат» под постом или сообщением. Обе метки
     * независимы, поэтому на одном элементе их может оказаться сразу две —
     * например, пересказ дошёл до сюда же, докуда и дословная вставка.
     */
    function renderContextMarkers(item) {
        return renderContextMarkersCore(item, CONTEXT_KINDS);
    }

    /** Что накопилось с прошлой выгрузки конкретным способом (MARK_SUMMARY или MARK_INSERT). */
    function collectUnsyncedEvents(mark = MARK_SUMMARY) {
        return { ...collectUnsyncedEventsCore(feedPosts, dmThreads, mark), stories: stories.filter(s => !s[mark]).slice(-15) };
    }

    /** Разворачивает события в текст (три куска: легенда, лента, ЛС) — сама логика в lib/events.js. */
    function describeEvents(events) {
        return describeEventsCore(events, { L: NovaPrompts.rp(), profiles: getActiveProfiles(), describePostAge, describeDMMessage });
    }

    /**
     * Помечает текущее состояние ленты и переписок как выгруженное в чат,
     * чтобы следующая выгрузка тем же способом взяла только то, что появилось после.
     * @param {string} mark MARK_SUMMARY или MARK_INSERT
     */
    function markEventsAsSynced(mark = MARK_SUMMARY) {
        markLatestAsSynced(feedPosts, dmThreads, mark);
        stories.forEach(s => { s[mark] = true; });

        saveFeed();
        renderFeed();
        renderDMs();

        if ($('#nova-view-single-dm').hasClass('active')) {
            const handle = $('#nova-view-single-dm').attr('data-thread-handle');
            const index = dmThreads.findIndex(t => t.handle === handle);
            if (index !== -1) openSingleDM(index);
        }
    }

    /**
     * Дописывает скрытый блок контекста в последнее сообщение чата.
     * @param {string} payload текст блока
     * @param {'summary'|'transcript'} kind вид блока — от него зависит подпись и цвет в «Памяти»
     */
    function injectContextIntoChat(payload, kind = 'summary') {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!stContext?.chat) return;

        const label = contextLabelFor(kind);
        const hiddenText = `\n<span class="nova-hidden-context" style="display:none;" title="NOVA Context">[${label}: ${sanitizeContextPayload(payload)}]</span>\n`;

        if (stContext.chat.length > 0) {
            stContext.chat[stContext.chat.length - 1].mes += hiddenText;
        } else {
            stContext.chat.push({
                name: 'System',
                is_user: false,
                is_system: true,
                send_date: Date.now(),
                mes: hiddenText,
                extra: { type: 'system' }
            });
        }

        stContext.saveChat();
        if (typeof stContext.updateChatUI === 'function') stContext.updateChatUI();
        if (stContext.eventSource && stContext.eventSource.emit) {
            stContext.eventSource.emit('chat_changed');
        }
        if ($('#nova-view-history').hasClass('active') && typeof renderHistoryTab === 'function') {
            renderHistoryTab();
        }
    }

    /**
     * Вставляет события в чат дословно, без обращения к модели: посты и реплики
     * как есть, плюс легенда с расшифровкой ников. Пересказ теряет детали и стоит
     * генерации — здесь ни того, ни другого.
     */
    function insertEventsTranscript() {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!stContext || !stContext.chat || stContext.chat.length === 0) {
            toastr.info(t("Чат пуст, вставлять переписку некуда."));
            return;
        }

        const events = collectUnsyncedEvents(MARK_INSERT);
        if (!events.posts.length && !events.threads.length && !events.stories.length) {
            toastr.info(t("Нет новых событий для вставки."));
            return;
        }

        const { legend, feed, dms } = describeEvents(events);
        if (!feed && !dms) {
            toastr.info(t("Нет новых событий для вставки."));
            return;
        }

        // Без пустых строк: пустая строка внутри сообщения обрывает HTML-блок
        // в разметке Таверны, и остаток выгрузки становится видимым в чате
        const chatText = NovaPrompts.rp().chat;
        const parts = [chatText.transcriptIntro];
        if (legend) parts.push(chatText.whoIsWho, legend);
        if (feed) parts.push(chatText.feed, feed);
        if (dms) parts.push(chatText.dms, dms);

        // Сначала блок в чат, потом метки: renderFeed сверяет полоски с содержимым
        // чата и снял бы только что поставленную метку, не найдя блока
        injectContextIntoChat(parts.join('\n'), 'transcript');
        markEventsAsSynced(MARK_INSERT);

        toastr.success(
            `${t('В чат вставлено')} ${pluralUi(events.posts.length, { ru: ['пост', 'поста', 'постов'], en: ['post', 'posts'] })}` +
            (events.threads.length ? ` ${t('и')} ${pluralUi(events.threads.length, { ru: ['диалог', 'диалога', 'диалогов'], en: ['chat', 'chats'] })}` : '') + '.',
            t("Переписка")
        );
    }

    /**
     * Дословная вставка только ОТМЕЧЕННЫХ сообщений — не обязательно подряд.
     * Голубая метка всё равно двигается на последнее ИЗ ОТМЕЧЕННЫХ (иначе повторный
     * «вставить всё новое» продублировал бы уже вставленное вручную), поэтому
     * пропущенные между отмеченными сообщения станут «прочитанными», хотя фактически
     * в чат не попадут — bindPanelEvents() предупреждает об этом до вызова.
     */
    function insertSelectedThreadMessages(thread, selectedIndices) {
        if (!thread?.messages?.length) return;

        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!stContext || !stContext.chat || stContext.chat.length === 0) {
            toastr.info(t("Чат пуст, вставлять переписку некуда."));
            return;
        }

        let lastIdx = -1;
        for (let i = thread.messages.length - 1; i >= 0; i--) {
            if (thread.messages[i][MARK_INSERT]) { lastIdx = i; break; }
        }

        const sorted = [...new Set(selectedIndices)].filter(i => i > lastIdx && !thread.messages[i]?.chat).sort((a, b) => a - b);
        if (!sorted.length) {
            toastr.info(t("Все сообщения этой переписки уже вставлены в чат."));
            return;
        }

        const maxIdx = sorted[sorted.length - 1];
        const selectedSet = new Set(sorted);
        let skippedCount = 0;
        for (let i = lastIdx + 1; i < maxIdx; i++) {
            if (!selectedSet.has(i) && !thread.messages[i].chat) skippedCount++;
        }

        const proceed = () => {
            const messages = sorted.map(i => thread.messages[i]);
            const { legend, dms } = describeEvents({ posts: [], threads: [{ thread, messages }] });
            if (!dms) {
                toastr.info(t("В этой переписке пока нечего вставлять."));
                return;
            }

            const chatText = NovaPrompts.rp().chat;
            const parts = [chatText.threadTranscriptIntro];
            if (legend) parts.push(chatText.whoIsWho, legend);
            parts.push(dms);

            injectContextIntoChat(parts.join('\n'), 'transcript');

            // Метка встаёт на последнее ИЗ ОТМЕЧЕННЫХ, а не на последнее сообщение
            // треда — пропущенные между ними тоже считаются прочитанными
            // (юзер уже предупреждён и согласился)
            thread.messages.forEach(m => delete m[MARK_INSERT]);
            thread.messages[maxIdx][MARK_INSERT] = true;
            saveFeed();

            openSingleDM(thread);
            renderDMs();

            toastr.success(
                `${t('В чат вставлено')} ${pluralUi(sorted.length, { ru: ['сообщение', 'сообщения', 'сообщений'], en: ['message', 'messages'] })} ${t('из переписки с')} ${thread.name}.`,
                t("Переписка")
            );
        };

        if (skippedCount > 0) {
            novaConfirm(
                `${t('Между выбранными есть непомеченные сообщения')} (${skippedCount}) ${t('— в чат они не попадут и будут считаться прочитанными. Продолжить?')}`,
                proceed,
                t('Продолжить'),
                'var(--nova-accent)'
            );
        } else {
            proceed();
        }
    }

    async function generateContextSummary(isAuto = false) {
        console.log("[NOVA] generateContextSummary called", { isAuto });
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!stContext || !stContext.chat || stContext.chat.length === 0) {
            console.log("[NOVA] Chat is empty");
            if (!isAuto) toastr.info(t("Чат пуст, синхронизация отменена."));
            return;
        }
        
        console.log("[NOVA] Chat has messages, proceeding to sync");
        if (!isAuto) toastr.info(t("Синхронизация контекста NOVA..."), "NOVA", {timeOut: 3000});

        try {
            const activeProfiles = typeof getActiveProfiles === 'function' ? getActiveProfiles() : [];
            
            const userProfile = activeProfiles.find(ap => ap.isUser) || { name: NovaPrompts.rp().playerWord };

            // 1. Последний блок контекста из чата — любого вида: пересказ не должен
            // повторять ни прошлый пересказ, ни то, что уже вставлено дословно
            let previousSummary = null;
            for (let i = stContext.chat.length - 1; i >= 0; i--) {
                const msg = stContext.chat[i];
                if (!msg?.mes) continue;
                let match;
                let lastMatch = null;
                const localRegex = contextMarkerRegex();
                while ((match = localRegex.exec(msg.mes)) !== null) {
                    lastMatch = match[2];
                }
                if (lastMatch) {
                    previousSummary = lastMatch;
                    break;
                }
            }

            // Предыдущим блоком может оказаться дословная выгрузка на много килобайт.
            // Здесь он нужен только чтобы не пересказать то же самое второй раз —
            // хвоста хватает, а целиком он бы съел половину контекста.
            if (previousSummary && previousSummary.length > 1200) {
                previousSummary = '…' + previousSummary.slice(-1200);
            }

            // 2. Новые события — тем же сборщиком, что и дословная вставка
            const events = collectUnsyncedEvents();
            const { legend, feed: feedContext, dms: dmContext } = describeEvents(events);

            // 3. Abort if no new context
            if (!feedContext && !dmContext) {
                console.log("[NOVA] No new events to summarize.");
                if (!isAuto) toastr.info(t("Нет новых событий для пересказа."));
                return;
            }

            let promptText = NovaPrompts.generateSocialMediaSummary(feedContext, dmContext, novaSummarySize, userProfile.name, previousSummary, legend);
            const startedIn = getCurrentChatId();
            let summary = await callAI(promptText);
            if (getCurrentChatId() !== startedIn) throw new Error(t('чат сменился, пересказ не добавлен'));
            // Через общий вырезатель: своя регулярка тут не ловила случай с «Начинать ответ с»,
            // когда открывающий тег остаётся в преднаполнении и в ответ не возвращается
            summary = stripReasoningBlocks(summary).replace(/\s+/g, ' ').trim();
            if (summary && summary.length > 0) {
                // Порядок важен: renderFeed внутри markEventsAsSynced сверяет полоски
                // с содержимым чата и снял бы метку, поставленную до вставки блока
                injectContextIntoChat(summary, 'summary');
                markEventsAsSynced(MARK_SUMMARY);
                if (!isAuto) toastr.success(t("События добавлены в чат как системное сообщение!"), t("Синхронизация"));
            } else if (!isAuto) {
                toastr.warning(t("Модель вернула пустой пересказ — события остались непрочитанными."));
            }
        } catch (e) {
            console.error("[NOVA] Sync error:", e);
            if (!isAuto) toastr.error(t("Не удалось синхронизировать контекст. Ошибка:") + " " + errorText(e), t("Ошибка"));
        }
    }



    /**
     * Числовой лимит истории из настроек. Ноль на ползунке = «без ограничения»
     * (Infinity), чтобы slice просто ничего не отрезал.
     */
    function getHistoryLimit(key) {
        return historyLimit(typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null, key);
    }

    // ─── Генерация изображений ────────────────────────────────────────────────

    /** Блок image_gen в настройках. Создаёт его при первом обращении и чинит недостающие поля. */
    function getImageSettings() {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!ctx?.extensionSettings) return { ...NOVA_IMAGE_DEFAULTS };
        if (!ctx.extensionSettings.NOVA) ctx.extensionSettings.NOVA = {};

        const store = ctx.extensionSettings.NOVA;
        if (!store.image_gen || typeof store.image_gen !== 'object') {
            store.image_gen = structuredClone(NOVA_IMAGE_DEFAULTS);
        }
        const cfg = store.image_gen;
        return fillImageSettings(cfg);
    }

    function saveImageSettings() {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        ctx?.saveSettingsDebounced?.();
    }

    /**
     * Тянет список моделей у провайдера, чтобы не заставлять вписывать их руками.
     * @returns {Promise<Array<string|{id: string, name: string}>>}
     */
    async function fetchImageModels(profile) {
        if (!profile) throw new Error('Сначала заполните профиль');
        if (profile.apiType === 'naistera') return fetchNaisteraModels(profile.endpoint, profile.apiKey);

        const endpoint = String(profile.endpoint || '').trim().replace(/\/+$/, '');
        if (!endpoint) throw new Error('Не заполнен URL эндпоинта');
        if (!isAllowedImageEndpoint(endpoint)) throw new Error('Эндпоинт должен быть https:// (http — только для своей сети)');
        const apiKey = String(profile.apiKey || '').trim();

        const isGemini = profile.apiType === 'gemini';
        const url = isGemini ? `${endpoint}/v1beta/models` : `${endpoint}/v1/models`;
        const headers = isGemini
            ? { 'Authorization': `Bearer ${apiKey}`, 'x-goog-api-key': apiKey }
            : { 'Authorization': `Bearer ${apiKey}` };

        const res = await fetch(url, { headers });
        if (!res.ok) throw new Error(await imageApiErrorText(res));
        const data = await res.json().catch(() => null);

        const raw = isGemini
            ? (data?.models || []).map(m => String(m?.name || '').replace(/^models\//, ''))
            : (data?.data || []).map(m => String(m?.id || ''));
        const all = raw.filter(Boolean).sort();
        if (!all.length) throw new Error('Провайдер вернул пустой список моделей');

        // Показываем только рисующие, но если фильтр всё выкосил — отдаём всё:
        // лучше длинный список, чем пустой
        const drawing = all.filter(id => IMAGE_MODEL_HINTS.some(h => id.toLowerCase().includes(h)));
        return drawing.length ? drawing : all;
    }


    const getAllExtensionSettings = () => (typeof SillyTavern !== 'undefined' ? SillyTavern.getContext().extensionSettings : null) || {};

    /**
     * Какие генераторы картинок стоят в Таверне: { sillyimages: 'on' | 'off', … }.
     * По папке не понять (её переименовывают), а у двух расширений общий ключ настроек,
     * поэтому смотрим в манифест. null — ещё не опросили.
     */
    let installedImageExtensions = null;
    async function detectImageExtensions() {
        const names = (tavernExtensions.extensionNames || []).filter(n => n.startsWith('third-party/'));
        const disabled = new Set(getAllExtensionSettings().disabledExtensions || []);
        const found = {};
        await Promise.all(names.map(async name => {
            try {
                const res = await fetch(`/scripts/extensions/${name.split('/').map(encodeURIComponent).join('/')}/manifest.json`);
                const id = res.ok ? matchImageExtension(await res.json()) : null;
                if (id && found[id] !== 'on') found[id] = disabled.has(name) ? 'off' : 'on';
            } catch { /* нет манифеста — не наш случай */ }
        }));
        installedImageExtensions = found;
        return found;
    }

    /** Действующий источник настроек: id расширения, 'own' или '' (авто ничего не нашло). */
    function currentImageSource() {
        return resolveImageSource(getImageSettings().source, installedImageExtensions, getAllExtensionSettings());
    }

    /** Свой профиль NOVA — его и правит редактор. */
    function getOwnImageProfile() {
        const cfg = getImageSettings();
        return cfg.profiles.find(p => p.id === cfg.active_profile) || cfg.profiles[0] || null;
    }

    /** Профиль, которым рисуем. Чужой источник не подменяем своим молча: это другой ключ и другие деньги. */
    function getActiveImageProfile() {
        const source = currentImageSource();
        return source === 'own' ? getOwnImageProfile() : source ? readSourceProfile(source, getAllExtensionSettings()).profile : null;
    }

    /** Кто есть в чате — чтобы понять, чьи рефы из чужого расширения подходят. */
    function imageSourceEnv() {
        const ctx = SillyTavern.getContext();
        const profiles = getActiveProfiles();
        // Первым — имя из профиля NOVA: им модель зовёт героя в описании кадра, им же подписываем реф
        const namesOf = card => [...profiles.filter(p => !p.isUser && p.chatName && p.chatName === card?.name).map(p => p.name), card?.name].filter(Boolean);
        const card = ctx.groupId ? null : ctx.characters?.[ctx.characterId];
        const group = ctx.groupId ? ctx.groups?.find(g => String(g.id) === String(ctx.groupId)) : null;
        return {
            cardName: card?.name || '',
            charNames: namesOf(card),
            charAvatar: card?.avatar || '',
            userNames: [profiles.find(p => p.isUser)?.name, ctx.name1].filter(Boolean),
            personaAvatar: currentPersonaAvatarId() || '',
            groupId: ctx.groupId || '',
            members: (group?.members || []).map(a => ctx.characters.find(c => c.avatar === a)).filter(Boolean).map(c => ({ cardName: c.name, names: namesOf(c) })),
            chatRefs: ctx.chatMetadata?.iig_refs || null,
        };
    }

    /** Рефы из чужого расширения для текущего чата (без привязки к кадру). */
    function getSourceReferences() {
        const source = currentImageSource();
        if (!getImageSource(source) || getImageSettings().source_refs === false) return [];
        return listSourceReferences(source, getAllExtensionSettings(), imageSourceEnv());
    }

    /** Стиль, который уйдёт в запрос: выбранный в чужом расширении, иначе свой. */
    function getEffectiveImageStyle() {
        const source = currentImageSource();
        if (getImageSource(source) && getImageSettings().source_style !== false) {
            const style = readSourceStyle(source, getAllExtensionSettings());
            if (style.text) return style.text;
        }
        return String(getActiveImageStyle()?.style || '').trim();
    }

    /** Картинка рефа из чужого расширения → jpeg в base64. Только папки самой Таверны. */
    async function loadSourceReference(image) {
        let url = image;
        if (!/^data:image\//.test(image)) {
            if (/^[A-Za-z0-9+/=\s]{200,}$/.test(image)) url = `data:image/png;base64,${image}`;
            else {
                const path = decodeURIComponent(image.replace(/^\/+/, '').split('?')[0]);
                if (!/^(user\/|characters\/|User Avatars\/)/.test(path) || path.includes('..')) throw new Error('Реф лежит вне папок Таверны');
                url = `/${path.split('/').map(encodeURIComponent).join('/')}`;
            }
        }
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Реф не открывается: ${res.status}`);
        return String(await compressImageFile(await res.blob(), 1024, 0.9)).split(',')[1] || '';
    }

    /** Одежда из гардероба SLAY — если он загружен и что-то надето. */
    async function loadSlayOutfits(picked) {
        const wardrobe = window.slayWardrobe;
        const settings = getAllExtensionSettings().slay_wardrobe || {};
        const out = [];
        try {
            if (!wardrobe?.isReady?.()) return out;
            for (const [who, kind, allowed] of [['char', 'bot', settings.sendOutfitImageBot], ['user', 'user', settings.sendOutfitImageUser]]) {
                const owner = picked.find(r => r.who === who);
                if (!owner || allowed === false) continue;
                const image = await wardrobe.getActiveOutfitBase64(kind);
                if (image) out.push({ name: owner.name, outfit: true, image });
            }
        } catch (e) {
            console.warn('[NOVA] Одежда из SLAY пропущена', e);
        }
        return out;
    }

    /** Всё, что приложить к кадру: свои рефы, затем рефы из чужого расширения. */
    async function collectShotReferences(prompt, profile) {
        const limit = imageReferenceLimit(profile);
        const images = limit ? (await prepareReferences(matchReferences('', prompt))).slice(0, limit) : [];
        const own = images.length;
        const notes = [];
        const picked = pickSourceReferences(getSourceReferences(), prompt);
        const queue = picked.filter(r => r.image);
        if (limit && profile.external === 'slay') queue.push(...await loadSlayOutfits(picked));
        for (const ref of queue) {
            if (images.length >= limit) break;
            try {
                const image = await loadSourceReference(ref.image);
                if (!image) continue;
                images.push(image);
                if (ref.name) notes.push(`Image ${images.length} is ${ref.name}${ref.outfit ? "'s OUTFIT" : ''}${ref.description ? `: ${ref.description}` : ''}.`);
            } catch (e) {
                console.warn(`[NOVA] Реф «${ref.name}» пропущен`, e);
            }
        }
        const text = picked.filter(r => r.description && (!r.image || !limit)).map(r => `- ${r.name ? `${r.name}: ` : ''}${r.description}`);
        console.log(`[NOVA] Рефы к кадру: своих ${own}, из расширения ${images.length - own}`);
        return { images, notes: notes.join('\n'), text: text.length ? `Reference descriptions:\n${text.join('\n')}` : '' };
    }

    /** Рисует кадр действующим генератором вместе с рефами и стилем. */
    async function drawShot(prompt, opts = null) {
        const profile = getActiveImageProfile();
        if (!profile) throw new Error(t('Генератор картинок не подключён'));
        const refs = await collectShotReferences(prompt, profile);
        return generateNovaImageCore(prompt, profile, refs.images, { ...opts, ref_notes: refs.notes, ref_text: refs.text }, getEffectiveImageStyle());
    }

    function getActiveImagePreset() {
        const cfg = getImageSettings();
        return cfg.presets.find(p => p.id === cfg.active_preset) || cfg.presets[0] || null;
    }

    function getActiveImageStyle() {
        const cfg = getImageSettings();
        return cfg.styles.find(s => s.id === cfg.active_style) || cfg.styles[0] || null;
    }

    /**
     * Сколько картинок разрешено за одну генерацию. 0 — фича выключена целиком:
     * тогда и блок про фото в промпт не уезжает, и модель про них даже не знает.
     */
    function getImageBudget() {
        const cfg = getImageSettings();
        if (!cfg.enabled) return 0;
        if (!getActiveImageProfile()) return 0;
        return clampImageBudget(cfg.max_per_batch);
    }

    /** Может ли этот персонаж прикладывать фото. По умолчанию — да. */
    function canAttachPhoto(handle) {
        return isPhotoAllowedFor(handle, getImageSettings().photo_blocked);
    }

    /**
     * Кому фото разрешено — из числа тех, кто вообще участвует в ленте.
     * Игрока исключаем: свои картинки он прикладывает руками.
     */
    function getPhotoAllowedProfiles() {
        return getActiveProfiles().filter(p => !p.isUser && canAttachPhoto(p.handle));
    }

    /** Готовый блок инструкций про фото для промпта — пустая строка, если выключено. */
    function buildImageInstruction(target = 'feed') {
        const budget = getImageBudget();
        if (!budget) return '';

        // Список разрешённых уходит в промпт только когда кого-то реально ограничили:
        // иначе это лишние токены в каждом запросе
        const everyone = getActiveProfiles().filter(p => !p.isUser);
        const allowed = getPhotoAllowedProfiles();
        const restricted = allowed.length < everyone.length;
        if (restricted && !allowed.length) return '';

        // Правило про внешность зависит от того, дойдёт ли до генератора референс:
        // с ним словесное описание лица только спорит с образцом
        const cfg = getImageSettings();
        const profile = getActiveImageProfile();
        const own = cfg.references_enabled !== false ? getActiveReferences().filter(r => r.image) : [];
        const known = imageReferenceLimit(profile) ? [...own, ...getSourceReferences().filter(r => r.image)] : [];

        const preset = getActiveImagePreset();
        return NovaPrompts.imageInstructionBlock({
            maxImages: budget,
            target,
            allowedHandles: restricted ? allowed.map(p => p.handle).join(', ') : '',
            protocol: preset?.prompt || '',
            style: getEffectiveImageStyle(),
            withReferences: known.length > 0,
            referenceNames: [...new Set(known.map(r => r.name).filter(Boolean))].slice(0, 20).join(', '),
        });
    }

    // ─── Референсы внешности ──────────────────────────────────────────────────


    /** ВСЕ слоты, включая архивные — нужно редактору настроек. */
    function getReferences() {
        const cfg = getImageSettings();
        cfg.references = cfg.references.map(normalizeReference);
        return cfg.references;
    }

    /** Только те, что реально участвуют в генерации. */
    function getActiveReferences() {
        return getReferences().filter(r => !r.archived);
    }


    /**
     * Какие референсы приложить к этому кадру.
     *
     * В отличие от sillyimages, где приходится угадывать персонажа по словам в промпте,
     * NOVA точно знает автора поста — поэтому его собственный референс подставляется
     * без всякого совпадения. Ключевые слова нужны только для тех, кто попал в кадр,
     * но пост не писал.
     */
    /**
     * @param {string} authorHandle — кто публикует пост. Больше НЕ используется для
     * автоматического подбора референса — см. комментарий ниже, почему.
     */
    function matchReferences(authorHandle, imagePrompt) {
        const cfg = getImageSettings();
        if (cfg.references_enabled === false) return [];

        const refs = getActiveReferences().filter(r => r.image);
        return pickReferences(refs, imagePrompt, NOVA_MAX_REFERENCES);
    }

    /** Читает сохранённый файл референса и отдаёт чистый base64 без префикса data:. */
    async function referenceToBase64(path) {
        // Только файлы из папки картинок Таверны: иначе путь из данных превращался бы
        // в произвольный запрос из браузера
        const local = String(path || '').trim().replace(/^\/+/, '');
        if (!/^user\/images\//.test(local) || local.includes('..')) throw new Error('Картинка вне папки user/images');
        const res = await fetch(`/${local}`);
        if (!res.ok) throw new Error(`Референс не открывается: ${res.status}`);
        const blob = await res.blob();
        return await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Не удалось прочитать референс'));
            reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
            reader.readAsDataURL(blob);
        });
    }

    /**
     * Впечатывает имя прямо в картинку. Когда референсов несколько, модель иначе
     * не понимает, какое лицо кому принадлежит, и смешивает персонажей.
     */
    function drawLabelOnImage(dataUrl, text) {
        return new Promise((resolve) => {
            const img = new Image();
            // Подпись — украшение: если что-то пошло не так, отдаём картинку как есть
            img.onerror = () => resolve(dataUrl);
            img.onload = () => {
                try {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.width;
                    canvas.height = img.height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0);

                    const pad = Math.max(6, Math.round(img.width * 0.02));
                    const fontSize = Math.max(14, Math.round(img.width * 0.07));
                    ctx.font = `bold ${fontSize}px sans-serif`;
                    ctx.textBaseline = 'bottom';

                    const metrics = ctx.measureText(text);
                    ctx.fillStyle = 'rgba(0,0,0,0.65)';
                    ctx.fillRect(0, img.height - fontSize - pad * 2, metrics.width + pad * 2, fontSize + pad * 2);
                    ctx.fillStyle = '#ffffff';
                    ctx.fillText(text, pad, img.height - pad);

                    resolve(canvas.toDataURL('image/jpeg', 0.9));
                } catch {
                    resolve(dataUrl);
                }
            };
            img.src = dataUrl;
        });
    }

    /** Готовит референсы к отправке: читает файлы, при необходимости подписывает. */
    async function prepareReferences(refs) {
        const out = [];
        for (const ref of refs) {
            try {
                let base64 = await referenceToBase64(ref.image);
                if (ref.label && ref.name) {
                    const labeled = await drawLabelOnImage(`data:image/jpeg;base64,${base64}`, ref.name);
                    base64 = labeled.split(',')[1] || base64;
                }
                if (base64) out.push(base64);
            } catch (e) {
                console.warn(`[NOVA] Референс «${ref.name}» пропущен`, e);
            }
        }
        return out;
    }


    /**
     * Переносит описание из тега в поля объекта и вычищает тег из текста:
     * в подписи к посту разметке не место.
     */
    function absorbImageTag(item) {
        if (!item || item.image_prompt) return;
        const found = extractImageTag(item.text);
        if (!found) return;

        const prompt = String(found.data.prompt || found.data.description || '').trim();
        if (prompt) {
            item.image_prompt = prompt;
            // Параметры кадра модель выбирает под конкретное фото — вертикальное
            // селфи и горизонтальный вид требуют разного соотношения сторон
            item.image_opts = {
                style: String(found.data.style || '').trim(),
                aspect_ratio: String(found.data.aspect_ratio || '').trim(),
                image_size: String(found.data.image_size || '').trim(),
            };
        }
        item.text = String(item.text).replace(found.tag, '').replace(/\s{2,}/g, ' ').trim();
    }

    // ─── Отношения (симпатия) ──────────────────────────────────────────────────

    const NOVA_RELATIONSHIP_DEFAULTS = {
        // Хэндлы (без @), за кем следим — остальные ИИ вообще не просят отчитываться
        tracked: [],
        // handle -> { affinity: 0-100, status: '', reactions: [{text, delta, time}] }
        data: {},
        // Сколько смен статуса накопилось с последнего открытия вкладки — бейдж
        // на иконке в шапке, как непрочитанные ЛС, вместо всплывающих тостов
        unreadCount: 0,
    };

    // Запасной статус — на случай, если модель не прислала свою формулировку
    // (поле "status" в теге опционально). Вычисляем из накопленной симпатии, а не
    // придумываем на лету: иначе одна и та же цифра получала бы разные ярлыки от
    // раза к разу. Цвета — нежные, но нарочно ДАЛЕКО от --nova-accent (#1da1f2):
    // прежняя голубая «Друзья» сливалась с акцентным цветом интерфейса, и смена
    // цвета полоски была незаметна на глаз.
    // Темы оформления ЛС-чата. Красят ВЕСЬ экран переписки, а не только пузыри:
    // значения уходят CSS-переменными на #nova-view-single-dm (см. applyDMThemeVars),
    // а шапка, поле ввода, карточки-уведомления, переводы и прочее читают их с
    // фолбэком на обычные цвета NOVA — поэтому тема 'default' просто ничего не
    // задаёт и всё выглядит как раньше.
    // background используется только когда у треда НЕТ своей картинки-обоев —
    // загруженная картинка всегда в приоритете.
    const NOVA_DM_THEMES = createDMThemes(t);

    function getDMTheme(id) {
        return pickDMTheme(NOVA_DM_THEMES, id);
    }



    /**
     * Прокидывает цвета темы CSS-переменными на весь экран переписки.
     * Переменные ставим ещё и на #nova-backdrop: модалка подтверждения и меню
     * долгого нажатия рендерятся именно туда, ВНЕ окна переписки, и иначе
     * остались бы непрокрашенными дырами в теме. Из-за этого же их обязательно
     * надо снимать при выходе из переписки (см. clearDMThemeVars) — иначе тема
     * протекла бы на подтверждения в ленте и других вкладках.
     */
    function applyDMThemeVars(theme) {
        [document.getElementById('nova-view-single-dm'), document.getElementById('nova-backdrop')]
            .filter(Boolean)
            .forEach(el => {
                NOVA_DM_THEME_VAR_KEYS.forEach(key => {
                    const value = theme.vars?.[key];
                    if (value) el.style.setProperty(`--nova-dm-${key}`, value);
                    else el.style.removeProperty(`--nova-dm-${key}`);
                });
                el.classList.toggle('nova-dm-themed', !!theme.vars);
            });
    }

    function clearDMThemeVars() {
        applyDMThemeVars(getDMTheme('default'));
    }

    const NOVA_RELATIONSHIP_BUCKETS = createRelationshipBuckets({ t, isLightTheme });

    function relationshipBucketForAffinity(affinity) {
        return bucketForAffinity(NOVA_RELATIONSHIP_BUCKETS, affinity);
    }

    function relationshipStatusForAffinity(affinity) {
        return relationshipBucketForAffinity(affinity).label;
    }

    function relationshipColorForAffinity(affinity) {
        return relationshipBucketForAffinity(affinity).color;
    }

    /** Тот же chatId, каким уже ключуются chatFeeds — берётся отсюда же, чтобы не разъехаться. */
    function getCurrentChatId() {
        if (typeof window.chatId !== 'undefined') return window.chatId;
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        return stContext?.chatId || 'default';
    }

    function getRelationshipSettings(chatId = getCurrentChatId()) {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!ctx?.extensionSettings) return structuredClone(NOVA_RELATIONSHIP_DEFAULTS);
        if (!ctx.extensionSettings.NOVA) ctx.extensionSettings.NOVA = {};

        const store = ctx.extensionSettings.NOVA;
        return ensureRelationshipSettings(store, chatId, NOVA_RELATIONSHIP_DEFAULTS);
    }

    function saveRelationshipSettings() {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        ctx?.saveSettingsDebounced?.();
    }

    function isTrackedHandle(handle, chatId) {
        const rel = getRelationshipSettings(chatId);
        return rel.tracked.includes(normHandle(handle));
    }

    function getRelationshipRecord(handle, chatId) {
        const rel = getRelationshipSettings(chatId);
        const key = normHandle(handle);
        return ensureRelationshipRecord(rel, key);
    }

    /**
     * Готовый блок инструкций про симпатию для промпта — пустая строка, если некого отслеживать.
     * @param {string[]} [writers] кто может ответить в этом запросе; по умолчанию — все активные
     */
    function buildRelationshipInstruction(userHandle, target = 'feed', writers = getActiveProfiles().filter(p => !p.isUser).map(p => p.handle)) {
        const rel = getRelationshipSettings();
        const present = new Set(writers.map(normHandle));
        const tracked = rel.tracked.filter(h => present.has(h));
        if (!tracked.length) return '';
        // Для тех, у кого ещё нет ни одной записи, отдельно просим не начинать с
        // нейтральных 50%, а прикинуть текущее состояние отношений по всей
        // истории РП — иначе давние друзья по сюжету стартуют как незнакомцы
        const isNew = h => !rel.data[h]?.reactions?.length && !rel.data[h]?.status;
        const newHandles = tracked.filter(isNew);
        // Нейтральные 50% новичка — заглушка, а не факт: её модели не показываем
        const currentState = tracked.filter(h => !isNew(h)).map(h => {
            const { affinity, status, tier } = rel.data[h];
            return `@${h}: ${Math.round(affinity)}/100${status ? `, "${status}"` : ''}${tier ? `, ${Math.abs(tier)} step(s) ${tier > 0 ? 'above the top' : 'below the bottom'} of the scale` : ''}`;
        }).join('\n');
        // Прошлые реакции — чтобы модель не писала каждую «вслепую» одним и тем же
        // шаблоном. Пометки ручного пересчёта («Сейчас: …») — не реакции, пропускаем
        const recentReactions = tracked.map(h => {
            const list = (rel.data[h]?.reactions || [])
                .map(r => String(r.text || '').trim())
                .filter(text => text && !/^(Сейчас|Now):/.test(text))
                .slice(0, 4);
            return list.length ? `@${h}: ${list.map(text => `"${text}"`).join(' / ')}` : '';
        }).filter(Boolean).join('\n');
        return NovaPrompts.relationshipInstructionBlock({
            trackedHandles: tracked.map(h => `@${h}`).join(', '),
            newHandles: newHandles.map(h => `@${h}`).join(', '),
            userHandle,
            target,
            recentReactions,
            currentState,
        });
    }

    /** Блок «не ходи по кругу» для ленты: заезженные обороты каждого автора + уже сказанное в ветке. */
    function buildFeedFreshness(userHandle, target = 'feed', threadReplies = []) {
        const notUser = e => normHandle(e.author) !== normHandle(userHandle);
        const line = e => `${e.author}: ${e.text.replace(/\s+/g, ' ').trim().slice(0, 160)}`;
        return NovaPrompts.freshnessBlock({
            target,
            wornPhrases: describeWornPhrases(flattenPosts(feedPosts).filter(notUser), getActiveProfiles().map(p => p.name)),
            saidLines: flattenPosts(threadReplies).filter(e => e.text && notUser(e)).slice(-15).map(line).join('\n'),
        });
    }

    /** То же для лички: последние реплики персонажей и их заезженные обороты. */
    function buildDMFreshness(thread) {
        const theirs = (thread.messages || [])
            .filter(m => m.sender !== 'user' && m.text)
            .map(m => ({ author: m.sender_handle || thread.handle, text: String(m.text) }));
        return NovaPrompts.freshnessBlock({
            target: thread.isGroup ? 'group' : 'dm',
            wornPhrases: describeWornPhrases([...theirs].reverse(), getActiveProfiles().map(p => p.name)),
            saidLines: theirs.slice(-6).map(e => `${e.author}: ${e.text.replace(/\s+/g, ' ').trim().slice(0, 200)}`).join('\n'),
        });
    }


    /**
     * Переносит сдвиг симпатии и реакцию из тега в сохранённые данные персонажа,
     * вычищает тег из текста. Тег вырезаем ВСЕГДА, даже если хэндл сейчас не
     * отслеживается — модель могла ошибиться адресатом, а сырая разметка в посте
     * недопустима в любом случае (см. тот же принцип у absorbImageTag).
     * @param {string} [chatId] чат, где шёл разговор: пока ждали ответ, могли открыть другой
     */
    function absorbRelationshipTag(item, chatId) {
        if (!item) return;
        const handle = item.handle || item.sender_handle || item.author_handle;
        const found = extractRelationshipTag(item.text);
        if (!found) return;

        // Режем относительно found.source (нормализованная копия), а не сырого
        // item.text — при переэкранировании тега они расходятся посимвольно,
        // и .replace(found.tag, '') на исходном тексте молча ничего не находил.
        item.text = String(found.source).replace(found.tag, '').replace(/\s{2,}/g, ' ').trim();
        if (!handle || !isTrackedHandle(handle, chatId)) return;

        const parsed = parseRelationshipData(found.data);
        // Нечего запоминать и нечего откатывать — не создаём пустую запись
        if (!parsed) return;

        const rec = getRelationshipRecord(handle, chatId);
        const { tierChange, eventId } = applyRelationshipUpdate(rec, parsed);
        if (tierChange) {
            const name = item.name || item.sender_name || handle;
            const level = `${name}: ${t('ур.')} ${Math.abs(rec.tier)}${rec.status ? ' — ' + rec.status : ''}`;
            if (tierChange === 'up') toastr.success(level, t('✨ Апгрейд отношений!'));
            else toastr.warning(level, t('💔 Кризис отношений'));
        }
        if (eventId) {
            // id — память об этом посте/сообщении: при удалении revertRelationshipsDeep
            // откатит именно эту запись, а не последнюю по времени
            item.relationshipEvent = { handle: normHandle(handle), id: eventId };
            // Бейдж на вкладке копится на каждое событие (тосты на каждое были бы навязчивы)
            const rel = getRelationshipSettings(chatId);
            rel.unreadCount = (rel.unreadCount || 0) + 1;
            updateRelationshipBadge();
        }
        saveRelationshipSettings();
    }

    /** Откатывает конкретный сдвиг симпатии по id — используется при удалении поста/сообщения. */
    function revertRelationshipEvent(handle, eventId) {
        if (!handle || !eventId) return;
        // Ищем по id, а не по нику: после смены ника запись лежит уже под новым
        const rec = Object.values(getRelationshipSettings().data).find(d => d?.reactions?.some(x => x.id === eventId));
        if (!rec || !revertRelationshipEntry(rec, eventId)) return;

        // Бейдж на сердечке считает НЕПРОЧИТАННЫЕ события, а откат убирает само
        // событие — счётчик обязан ехать за ним. Без этого перегенерация поста
        // давала два уведомления на одну реакцию: старое событие откатывалось, но
        // его +1 оставался висеть, и новое накидывало сверху ещё один.
        const rel = getRelationshipSettings();
        if (rel.unreadCount > 0) {
            rel.unreadCount--;
            updateRelationshipBadge();
        }
        saveRelationshipSettings();
    }

    /**
     * Память об отношениях привязана к посту/ответу/сообщению, которое её вызвало —
     * удаление ленты или переписки не должно оставлять «призрачный» сдвиг симпатии
     * от того, чего больше нет. Рекурсивно спускается по вложенным replies, поэтому
     * достаточно вызвать один раз на верхний пост или на удаляемое DM-сообщение.
     */
    function revertRelationshipsDeep(item) {
        if (!item) return;
        if (item.relationshipEvent) {
            revertRelationshipEvent(item.relationshipEvent.handle, item.relationshipEvent.id);
        }
        if (Array.isArray(item.replies)) item.replies.forEach(revertRelationshipsDeep);
    }

    /**
     * Удаляем уведомление «вы установили обои» — снимаем сами обои с треда, иначе
     * он остаётся с картинкой, для которой в переписке больше нет ни следа.
     * Сравниваем по картинке, а не просто «есть wallpaperChange»: если обои успели
     * сменить ещё раз позже, удаление СТАРОГО уведомления не должно стирать новые.
     */
    function revertWallpaperIfDeleted(thread, item) {
        if (thread && item?.wallpaperChange && thread.wallpaper === item.wallpaperChange.image) {
            thread.wallpaper = null;
        }
    }

    /** То же самое, но для темы оформления — сравниваем по themeId, та же логика. */
    function revertThemeIfDeleted(thread, item) {
        if (thread && item?.themeChange && (thread.theme || 'default') === item.themeChange.themeId) {
            thread.theme = 'default';
        }
    }

    // ─── MoodTube (музыка) ──────────────────────────────────────────────────────
    // Стороннее расширение, не наше. Интеграция полностью опциональна: если оно не
    // установлено, window.MoodTubeAPI просто не появится, и всё ниже молча выключается —
    // ни настройки, ни промпт не нужны.

    function isMoodTubeAvailable() {
        return typeof window !== 'undefined' && !!window.MoodTubeAPI;
    }

    // Просто просить модель "не повторяться" не работает — без конкретного списка
    // она стабильно скатывается в один и тот же статистически очевидный трек
    // (см. buildMusicInstruction). Храним реально присланные треки и суём их в
    // промпт как список того, что уже прозвучало — переживает перезагрузку страницы.
    function getRecentMusicTracks() {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!ctx?.extensionSettings) return [];
        if (!ctx.extensionSettings.NOVA) ctx.extensionSettings.NOVA = {};
        if (!Array.isArray(ctx.extensionSettings.NOVA.recentTracks)) ctx.extensionSettings.NOVA.recentTracks = [];
        return ctx.extensionSettings.NOVA.recentTracks;
    }

    function recordSharedTracks(tracks) {
        if (!Array.isArray(tracks) || !tracks.length) return;
        const list = getRecentMusicTracks();
        addRecentTracks(list, tracks);
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        ctx?.saveSettingsDebounced?.();
    }

    /**
     * MoodTube инициализируется через собственный setTimeout и может ещё не успеть
     * выставить window.MoodTubeAPI к моменту вызова — тогда ждём его событие
     * готовности. Если он уже готов, вызываем сразу, без лишнего ожидания события.
     */
    function withMoodTube(cb) {
        if (typeof window === 'undefined') return;
        if (window.MoodTubeAPI) { cb(window.MoodTubeAPI); return; }
        window.addEventListener('moodtube:ready', e => cb(e.detail || window.MoodTubeAPI), { once: true });
    }

    /** Блок про музыку для промпта — пусто, если MoodTube не подключен в этой сессии. */
    function buildMusicInstruction() {
        if (!isMoodTubeAvailable()) return '';
        return NovaPrompts.musicInstructionBlock({ recentTracks: getRecentMusicTracks().join(', ') });
    }

    /** Блок про команду юзера (/фото, /музыка, /плейлист) — пусто, если в этом
     *  заходе никакой команды не было. */
    function buildUserCommandInstruction(command) {
        return NovaPrompts.userCommandInstructionBlock(command);
    }


    /**
     * Переносит присланный трек/плейлист в реальную очередь MoodTube и вычищает
     * тег из текста. Тег вырезаем ВСЕГДА, даже если MoodTube сейчас недоступен —
     * та же причина, что у absorbImageTag: сырая разметка не должна остаться в посте.
     */
    function absorbMusicTag(item) {
        if (!item) return;
        const found = extractMusicTag(item.text);
        if (!found) return;

        // См. комментарий в absorbRelationshipTag — режем относительно found.source
        item.text = String(found.source).replace(found.tag, '').replace(/\s{2,}/g, ' ').trim();

        const share = normalizeMusicShare(found.data);
        if (!share) return;

        recordSharedTracks(share.tracks);

        // Карточка в ленте/переписке — трек НЕ уходит в MoodTube сам по себе, только
        // по нажатию кнопки на самой карточке (playMoodTubeTracksNow). Автопостановка
        // в очередь запускала воспроизведение сама, если MoodTube ничего не играл —
        // ровно то самопроизвольное включение, которого быть не должно.
        item.musicShare = share;
    }

    /**
     * Ручное «▶ Слушать»: первый трек играет НЕМЕДЛЕННО (в обход очереди, через
     * playQuery), остальные из плейлиста — следом обычной очередью. Если у
     * подключённого MoodTube ещё нет playQuery (старая версия без неё),
     * откатываемся на постановку в очередь — не ломаемся молча.
     * @returns {Promise<boolean>} нашёлся ли первый трек
     */
    function playMoodTubeTracksNow(tracks) {
        if (!Array.isArray(tracks) || !tracks.length) return Promise.resolve(false);
        return new Promise(resolve => {
            withMoodTube(async api => {
                const [first, ...rest] = tracks;
                let ok = true;
                try {
                    if (typeof api.playQuery === 'function') {
                        ok = await api.playQuery(first);
                    } else {
                        api.enqueueQuery?.(first);
                    }
                    if (rest.length) {
                        if (typeof api.enqueueMany === 'function') api.enqueueMany(rest);
                        else rest.forEach(t => api.enqueueQuery?.(t));
                    }
                } catch (e) {
                    console.warn('[NOVA] Не удалось запустить трек в MoodTube', e);
                    ok = false;
                }
                resolve(ok);
            });
        });
    }

    // Текущий трек и состояние воспроизведения по данным MoodTube. Трек обновляется
    // событием moodtube:trackchange, состояние — moodtube:statechange (ловит и кнопки
    // в самом виджете MoodTube, и YouTube/Spotify колбэки, не только наши команды).
    // Разово подтягиваются при открытии панели через getCurrentTrack()/isPlaying(),
    // на случай если музыка уже играла до того, как открыли NOVA.
    let moodTubeNowPlaying = null;
    let moodTubeIsPlaying = false;
    // Крестик на плашке прячет её (и ставит на паузу) без остановки самого MoodTube
    // насовсем — как только придёт следующий трек, плашка сама вернётся.
    let moodTubeBarDismissed = false;
    // Приходит раз в секунду тиком MoodTube (moodtube:progress) — своего опроса нет,
    // поэтому на паузе просто перестаёт обновляться и застывает на последнем значении
    // (для YouTube/audio; у Spotify так же — там это реальная позиция плеера, а не
    // наш расчёт). moodTubeSeeking подавляет перезапись во время перетаскивания пальцем.
    let moodTubeProgress = { currentTime: 0, duration: 0 };
    let moodTubeSeeking = false;
    // Плашку показываем ТОЛЬКО когда воспроизведение реально подтверждено в этой
    // сессии. После перезагрузки страницы MoodTube восстанавливает очередь из
    // localStorage, поэтому getCurrentTrack() возвращает трек и isPlaying() может
    // соврать true — хотя звука нет и никто ничего не включал. Событие trackchange
    // шлётся только из настоящего playTrack(), а не из restoreQueueCache, так что
    // оно (или живой тик прогресса) — единственное надёжное доказательство.
    let moodTubePlaybackConfirmed = false;
    // Не все сборки MoodTube шлют moodtube:progress и moodtube:statechange (в одной
    // из версий они пропали, остались только ready/trackchange). Пока прогресс реально
    // не приходил — прячем полоску времени вместо того, чтобы врать «0:00 / 0:00»,
    // а состояние play/pause добираем опросом isPlaying() (см. startMoodTubeStatePoll).
    let moodTubeHasProgressEvents = false;

    function renderMoodTubeProgress() {
        // Полоска и время есть только если MoodTube реально шлёт moodtube:progress —
        // иначе честнее не показывать её вовсе, чем держать вечные «0:00 / 0:00».
        // Классом, а не .toggle(): у полоски на карточках свои правила показа в CSS,
        // инлайновый display их бы перебил.
        document.body.classList.toggle('nova-mt-no-progress', !moodTubeHasProgressEvents);
        if (!moodTubeHasProgressEvents || moodTubeSeeking) return;
        const { currentTime, duration } = moodTubeProgress;
        $('#nova-mt-time-current').text(formatMoodTubeTime(currentTime));
        $('#nova-mt-time-total').text(formatMoodTubeTime(duration));
        const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
        $('#nova-mt-progress-fill').css('width', pct + '%');
    }

    function renderMoodTubeNowPlaying() {
        const $bar = $('#nova-now-playing');
        if (!$bar.length) return;
        if (moodTubeNowPlaying && moodTubeNowPlaying.title && moodTubePlaybackConfirmed && !moodTubeBarDismissed) {
            $('#nova-now-playing-title').text(moodTubeNowPlaying.title);
            $('#nova-mt-playpause').attr('class', `fa-solid ${moodTubeIsPlaying ? 'fa-pause' : 'fa-play'}`);
            $bar.css('display', 'flex');
            renderMoodTubeProgress();
        } else {
            $bar.hide();
        }
        // Нижней стопке нужно знать, виден ли плеер: от этого зависит отступ у содержимого вкладок
        $('#nova-panel-container').toggleClass('nova-has-player', $bar.css('display') !== 'none');
        syncMusicCardsUI();
    }

    // Проверка «это именно этот трек сейчас играет в MoodTube» — по вхождению
    // запроса в реальный найденный заголовок (они редко совпадают дословно:
    // мы шлём "Artist - Title", MoodTube находит "Artist - Title (Official Video)").
    function musicShareIsNowPlaying(tracks) {
        // Без подтверждённого воспроизведения название трека — просто остаток
        // восстановленной очереди MoodTube, карточку по нему подсвечивать нельзя
        if (!moodTubePlaybackConfirmed) return false;
        if (!moodTubeNowPlaying?.title || !Array.isArray(tracks)) return false;
        const now = String(moodTubeNowPlaying.title).toLowerCase();
        return tracks.some(t => {
            const q = String(t).toLowerCase().trim();
            return q && (now.includes(q) || q.includes(now));
        });
    }

    // Разметка одной карточки-трека — переиспользуется и для обычного разового
    // шаринга, и для каждой строки внутри модалки плейлиста (там просто по одному
    // треку на карточку). Кнопка — живой плей/пауза: если это именно тот трек, что
    // сейчас играет в MoodTube, жмак ставит на паузу/снимает с неё, иначе — запускает
    // немедленно. syncMusicCardsUI подхватывает ВСЕ такие карточки одинаково, включая
    // те, что внутри модалки — отдельного кода под неё не нужно.
    const markup = createMarkup({ t, formatMoney: (amount, currency) => formatMoney(amount, currency), getDMTheme: id => getDMTheme(id),
        pluralVotes: n => pluralUi(n, { ru: ['голос', 'голоса', 'голосов'], en: ['vote', 'votes'] }) });
    const renderPoll = item => markup.renderPoll(item?.poll);

    function renderTrackCardMarkup(tracks, note) {
        const playing = moodTubeIsPlaying && musicShareIsNowPlaying(tracks)
            ? { currentTime: moodTubeProgress.currentTime, duration: moodTubeProgress.duration }
            : null;
        return markup.renderTrackCardMarkup(tracks, note, playing);
    }

    // Именованный плейлист (5-20 треков) — квадратная плитка вместо широкой карточки;
    // список открывается модалкой по клику (см. openPlaylistModal/bindMusicShareEvents).
    const renderPlaylistTile = (share) => markup.renderPlaylistTile(share);

    // Карточка присланного трека/плейлиста — рисуется рядом с текстом поста/сообщения,
    // как и прикреплённая картинка. Именованный плейлист (playlistName заполнен) идёт
    // плиткой с модалкой, разовый трек/пара треков — обычной карточкой.
    function renderMusicShare(item) {
        const share = item?.musicShare;
        if (!share || !Array.isArray(share.tracks) || !share.tracks.length) return '';
        if (share.playlistName) return renderPlaylistTile(share);
        return renderTrackCardMarkup(share.tracks, String(share.note || '').trim());
    }

    // Модалка со списком плейлиста — открывается по клику на плитку. Каждая строка —
    // своя мини-карточка-трек (renderTrackCardMarkup с массивом из одного элемента),
    // плюс кнопка "Включить всё" сверху, которая через playMoodTubeTracksNow играет
    // первый трек немедленно и ставит остальные следом в очередь.
    function openPlaylistModal(name, tracks) {
        $('#nova-playlist-modal-overlay').remove();
        const rows = tracks.map(t => renderTrackCardMarkup([t], '')).join('');
        const html = `
            <div id="nova-playlist-modal-overlay" class="nova-folder-overlay active" style="z-index: 9999; justify-content: center; align-items: center; padding: 20px; box-sizing: border-box; background: rgba(0,0,0,0.6);">
                <div class="nova-playlist-modal">
                    <div class="nova-playlist-modal-header">
                        <div class="nova-playlist-modal-title">${escapeHtml(name)}</div>
                        <i class="fa-solid fa-xmark nova-playlist-modal-close"></i>
                    </div>
                    <button class="nova-playlist-play-all" data-tracks="${escapeHtml(JSON.stringify(tracks))}">
                        <i class="fa-solid fa-play"></i> ${t('Включить всё')}
                    </button>
                    <div class="nova-playlist-modal-list">${rows}</div>
                </div>
            </div>
        `;
        $('#nova-backdrop').append(html);
        syncMusicCardsUI();
    }

    // Живая перерисовка уже отрендеренных карточек трека — вызывается при любом
    // изменении статуса воспроизведения (события MoodTube, наши же клики), чтобы
    // карточки в открытом чате не расходились с реальным состоянием плеера.
    function syncMusicCardsUI() {
        $('.nova-music-card').each(function () {
            const $card = $(this);
            if ($card.data('busy')) return;
            let tracks = [];
            try { tracks = JSON.parse($card.attr('data-tracks') || '[]'); } catch {}
            const isNowPlaying = moodTubeIsPlaying && musicShareIsNowPlaying(tracks);
            $card.toggleClass('playing', isNowPlaying);
            $card.find('.nova-music-play i')
                .toggleClass('fa-pause', isNowPlaying)
                .toggleClass('fa-play', !isNowPlaying);
            if (isNowPlaying && !moodTubeSeeking) {
                $card.find('.nova-mt-time-current').text(formatMoodTubeTime(moodTubeProgress.currentTime));
                $card.find('.nova-mt-time-total').text(formatMoodTubeTime(moodTubeProgress.duration));
                const pct = moodTubeProgress.duration > 0
                    ? Math.min(100, (moodTubeProgress.currentTime / moodTubeProgress.duration) * 100)
                    : 0;
                $card.find('.nova-mt-progress-fill').css('width', pct + '%');
            }
        });
    }

    function bindMusicShareEvents() {
        $(document).on('click', '.nova-playlist-tile', function() {
            let tracks = [];
            try { tracks = JSON.parse($(this).attr('data-tracks') || '[]'); } catch {}
            if (!tracks.length) return;
            openPlaylistModal($(this).attr('data-playlist-name') || t('Плейлист'), tracks);
        });
        $(document).on('click', '.nova-playlist-modal-close', function() {
            $('#nova-playlist-modal-overlay').remove();
        });
        $(document).on('click', '#nova-playlist-modal-overlay', function(e) {
            if (e.target === this) $(this).remove();
        });
        $(document).on('click', '.nova-playlist-play-all', async function(e) {
            e.stopPropagation();
            const $btn = $(this);
            if ($btn.data('busy')) return;
            let tracks = [];
            try { tracks = JSON.parse($btn.attr('data-tracks') || '[]'); } catch {}
            if (!tracks.length) return;

            if (!isMoodTubeAvailable()) {
                toastr.warning(t('MoodTube не найден на странице — расширение не установлено или ещё не загрузилось.'));
                return;
            }

            $btn.data('busy', true);
            const $icon = $btn.find('i').removeClass('fa-play').addClass('fa-spinner fa-spin');
            const ok = await playMoodTubeTracksNow(tracks);
            $icon.removeClass('fa-spinner fa-spin').addClass('fa-play');
            if (!ok) toastr.warning(`${t('Трек не найден:')} ${tracks[0]}`);
            $btn.data('busy', false);
        });

        $(document).on('click', '.nova-music-play', async function(e) {
            e.stopPropagation();
            const $btn = $(this);
            const $card = $btn.closest('.nova-music-card');
            if ($card.data('busy')) return;
            let tracks = [];
            try { tracks = JSON.parse($card.attr('data-tracks') || '[]'); } catch {}
            if (!tracks.length) return;

            if (!isMoodTubeAvailable()) {
                toastr.warning(t('MoodTube не найден на странице — расширение не установлено или ещё не загрузилось.'));
                return;
            }

            // Это и есть трек, что сейчас играет, — жмак переключает паузу, а не
            // запускает его заново с начала очереди.
            if (musicShareIsNowPlaying(tracks)) {
                $card.data('busy', true);
                await withMoodTube(async api => {
                    if (typeof api.togglePlayPause === 'function') {
                        moodTubeIsPlaying = await api.togglePlayPause();
                        renderMoodTubeNowPlaying();
                    }
                });
                $card.data('busy', false);
                return;
            }

            $card.data('busy', true);
            const $icon = $btn.find('i').removeClass('fa-play fa-pause').addClass('fa-spinner fa-spin');
            const ok = await playMoodTubeTracksNow(tracks);
            $icon.removeClass('fa-spinner fa-spin');
            if (!ok) {
                $icon.addClass('fa-play');
                toastr.warning(`${t('Трек не найден:')} ${tracks[0]}`);
            }
            // При успехе иконку и класс .playing доведёт до ума moodtube:trackchange
            // через syncMusicCardsUI — событие придёт чуть позже, когда поиск реально найдётся.
            $card.data('busy', false);
        });

        // Живой статус MoodTube: трек и состояние — из событий, а не наших же команд.
        // statechange ловит и кнопки на самом виджете MoodTube, и колбэки YouTube/Spotify —
        // не только то, что нажали здесь, в NOVA.
        window.addEventListener('moodtube:trackchange', e => {
            moodTubeNowPlaying = e.detail || null;
            moodTubeBarDismissed = false;
            // Настоящий старт воспроизведения — с этого момента плашке можно верить
            moodTubePlaybackConfirmed = true;
            // Новый трек — старый прогресс больше не актуален, ждём первый тик заново.
            moodTubeProgress = { currentTime: 0, duration: 0 };
            renderMoodTubeNowPlaying();
        });
        window.addEventListener('moodtube:statechange', e => {
            moodTubeIsPlaying = !!e.detail?.isPlaying;
            renderMoodTubeNowPlaying();
        });
        window.addEventListener('moodtube:progress', e => {
            // Живой тик — тоже доказательство, что звук реально идёт (страховка на
            // случай, если панель открыли уже посреди играющего трека)
            moodTubePlaybackConfirmed = true;
            moodTubeHasProgressEvents = true;
            if (!e.detail) return;
            moodTubeProgress = {
                currentTime: Number(e.detail.currentTime) || 0,
                duration: Number(e.detail.duration) || 0,
            };
            renderMoodTubeProgress();
            syncMusicCardsUI();
        });

        // Пауза/play возвращает ЗАПРОШЕННОЕ состояние, не подтверждённое — у YouTube и
        // аудио-фолбэка пауза применяется асинхронно через onStateChange. Красим сразу
        // по возврату для отклика, а moodtube:statechange следом поправит, если реальность
        // окажется другой.
        $(document).on('click', '#nova-mt-playpause', async function() {
            if (!isMoodTubeAvailable()) return;
            withMoodTube(async api => {
                if (typeof api.togglePlayPause !== 'function') return;
                try {
                    moodTubeIsPlaying = await api.togglePlayPause();
                    renderMoodTubeNowPlaying();
                } catch (e) {
                    console.warn('[NOVA] Не удалось переключить паузу в MoodTube', e);
                }
            });
        });
        $(document).on('click', '#nova-mt-next', function() {
            if (!isMoodTubeAvailable()) return;
            withMoodTube(api => api.skipNext?.());
        });
        $(document).on('click', '#nova-mt-prev', function() {
            if (!isMoodTubeAvailable()) return;
            withMoodTube(api => api.skipPrev?.());
        });
        $(document).on('click', '#nova-mt-close', function() {
            if (!isMoodTubeAvailable()) { moodTubeBarDismissed = true; renderMoodTubeNowPlaying(); return; }
            withMoodTube(async api => {
                if (moodTubeIsPlaying && typeof api.togglePlayPause === 'function') {
                    moodTubeIsPlaying = await api.togglePlayPause();
                }
                moodTubeBarDismissed = true;
                renderMoodTubeNowPlaying();
            });
        });

        // Перемотка перетаскиванием/тапом по полоске прогресса — .nova-mt-progress-track
        // встречается несколько раз одновременно (шапка + карточка того, что сейчас
        // играет), поэтому запоминаем именно тот DOM-узел, за который потянули, а не
        // фиксированный id. Пока тянешь — заливка следует за пальцем локально
        // (moodTubeSeeking блокирует перезапись тиками), перемотка в MoodTube уходит
        // только по отпусканию.
        let moodTubeSeekTrackEl = null;

        function moodTubeRatioFromEvent(trackEl, evt) {
            if (!trackEl) return null;
            const rect = trackEl.getBoundingClientRect();
            if (!rect.width) return null;
            const clientX = evt.touches?.[0]?.clientX ?? evt.clientX;
            return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
        }

        $(document).on('pointerdown', '.nova-mt-progress-track', function(e) {
            if (!moodTubeProgress.duration) return;
            moodTubeSeekTrackEl = this;
            moodTubeSeeking = true;
            const ratio = moodTubeRatioFromEvent(this, e.originalEvent || e);
            if (ratio !== null) $(this).find('.nova-mt-progress-fill').css('width', (ratio * 100) + '%');
        });
        $(document).on('pointermove', function(e) {
            if (!moodTubeSeeking || !moodTubeSeekTrackEl) return;
            const ratio = moodTubeRatioFromEvent(moodTubeSeekTrackEl, e.originalEvent || e);
            if (ratio !== null) $(moodTubeSeekTrackEl).find('.nova-mt-progress-fill').css('width', (ratio * 100) + '%');
        });
        $(document).on('pointerup', function(e) {
            if (!moodTubeSeeking || !moodTubeSeekTrackEl) return;
            moodTubeSeeking = false;
            const trackEl = moodTubeSeekTrackEl;
            moodTubeSeekTrackEl = null;
            const ratio = moodTubeRatioFromEvent(trackEl, e.originalEvent || e);
            if (ratio === null || !moodTubeProgress.duration) { renderMoodTubeProgress(); syncMusicCardsUI(); return; }
            const seconds = ratio * moodTubeProgress.duration;
            moodTubeProgress.currentTime = seconds;
            if (!isMoodTubeAvailable()) return;
            withMoodTube(api => api.seekTo?.(seconds));
        });
    }

    /**
     * Раз в секунду сверяем play/pause с самим MoodTube. Нужно потому, что событие
     * moodtube:statechange есть не во всех сборках: без него иконка застывала в том
     * состоянии, каким её застало открытие панели, и не реагировала ни на паузу в
     * самом виджете, ни на конец трека. Опрос дешёвый (чтение одной переменной) и
     * не мешает событию, когда оно всё-таки приходит — просто ставит то же значение.
     */
    let moodTubePollTimer = null;

    function startMoodTubeStatePoll() {
        if (moodTubePollTimer) return;
        moodTubePollTimer = setInterval(() => {
            if (!isMoodTubeAvailable() || typeof window.MoodTubeAPI.isPlaying !== 'function') return;
            const playing = !!window.MoodTubeAPI.isPlaying();
            if (playing === moodTubeIsPlaying) return;
            moodTubeIsPlaying = playing;
            renderMoodTubeNowPlaying();
        }, 1000);
    }

    /**
     * Плашки с музыкой при закрытой панели никто не видит, а опрос всё равно тикал
     * ежесекундно до конца жизни вкладки. Останавливаем — при следующем открытии
     * состояние всё равно перечитывается разово (см. openNovaPanel).
     */
    function stopMoodTubeStatePoll() {
        if (!moodTubePollTimer) return;
        clearInterval(moodTubePollTimer);
        moodTubePollTimer = null;
    }

    /**
     * Проходит по свежесозданным постам или сообщениям, у которых модель попросила фото,
     * и дорисовывает их. Бюджет режется здесь, а не в промпте: модель регулярно просит
     * больше, чем разрешено, и без потолка одна генерация ленты стоила бы как десять.
     *
     * @param {Array} items объекты с полем image_prompt; картинка кладётся в item.image
     * @param {(done:number,total:number)=>void} [onProgress]
     */
    /**
     * Кто из items реально получит картинку в этом заходе: с описанием, не заблокирован,
     * в пределах бюджета. Вынесено отдельно, чтобы вызывающий код мог пометить эти же
     * посты «в ожидании» И ПОКАЗАТЬ ИХ до начала генерации — не дожидаясь её конца.
     */
    function getImageGenTargets(items) {
        const budget = getImageBudget();
        if (!budget) return [];
        return (items || [])
            .filter(item => item && !item.image && String(item.image_prompt || '').trim())
            // canAttachPhoto проверяет список ЗАПРЕЩЁННЫХ ПЕРСОНАЖЕЙ — юзера там
            // нет и быть не может (см. команду /фото — sender:'user' с image_prompt
            // в generateDMResponseInner), так что для его собственных сообщений эту
            // проверку просто пропускаем
            .filter(item => item.sender === 'user' || canAttachPhoto(item.handle || item.sender_handle || ''))
            .slice(0, budget);
    }

    /** @param {object} hold holdFeed() вызывающего: чья это лента и открыта ли она ещё */
    async function attachGeneratedImages(items, onProgress, hold) {
        const budget = getImageBudget();
        if (!budget) return 0;

        // Сначала разбираем теги: модель может прислать описание и полем, и тегом
        (items || []).forEach(absorbImageTag);

        // Запрещённых отсеиваем ДО обрезки по бюджету: иначе модель тратит
        // единственное разрешённое фото на того, кому нельзя, и не рисуется ничего.
        // Если targets уже пришли готовыми (вызывающий код заранее пометил их
        // imagePending и показал спиннеры), повторная фильтрация того же списка
        // теми же критериями идемпотентна — список не изменится.
        const targets = getImageGenTargets(items);
        if (!targets.length) return 0;

        // На случай если вызвали напрямую, не через generateFeed/DM-путь, и pending
        // ещё не выставлен — спиннер должен появиться до первого await, а не только
        // после того, как отработает первая генерация.
        // Несколько картинок в одной пачке всегда рисуются СТРОГО ПО ОЧЕРЕДИ (цикл
        // ниже — это for...of с await, не Promise.all), но раньше это было не видно:
        // спиннеры на нескольких постах появлялись одновременно и выглядели так,
        // будто оба генерируются разом. imageQueuePos/Total — только для интерфейса,
        // чтобы показать реальный порядок: «генерируется 1/2» и «в очереди 2/2».
        targets.forEach((item, i) => {
            item.imagePending = true;
            delete item.imageFailed;
            item.imageQueuePos = i + 1;
            item.imageQueueTotal = targets.length;
        });

        let done = 0;

        for (const item of targets) {
            // Чат сменили: рефы и внешность были бы уже от других героев. Остальным — «Повторить»
            if (!hold.isOpen()) break;
            item.imageQueueActive = true;
            // Отрисовать «генерируется N/T» ДО запроса к провайдеру, а не только
            // после — иначе следующий элемент очереди молчит все секунды ожидания,
            // пока предыдущий не закончится, и непонятно, что вообще происходит.
            if (onProgress) onProgress(done, targets.length, null);
            const prompt = String(item.image_prompt || '').trim();
            try {
                const dataUrl = await drawShot(prompt, item.image_opts);
                // Ссылку от провайдера не сохраняем локально: она протухнет через час-другой,
                // а пост останется в ленте навсегда
                const uploaded = await uploadNovaImageWithThumbnail(dataUrl);
                item.image = uploaded.image;
                item.thumbnail = uploaded.thumbnail;
                item.imagePrompt = prompt;
                delete item.imagePending;
                delete item.imageQueuePos;
                delete item.imageQueueTotal;
                delete item.imageQueueActive;
                done++;
                // Зовём ПОСЛЕ каждой картинки, а не до неё: вызывающий код перерисовывает
                // ленту этим колбэком, и спиннер должен смениться результатом сразу
                if (onProgress) onProgress(done, targets.length, item);
            } catch (e) {
                console.error('[NOVA] Не удалось сгенерировать картинку', e);
                toastr.error(`${t('Картинка не сгенерирована:')} ${errorText(e)}`, 'NOVA');
                // Промпт сохраняем и для неудачи — без него нечем будет повторить
                // генерацию по кнопке на затычке
                item.imagePrompt = prompt;
                delete item.imageQueuePos;
                delete item.imageQueueTotal;
                delete item.imageQueueActive;
                // Дальше не идём: если провайдер отвалился, остальные попытки только тянут время.
                // Но у оставшихся «в ожидании» постов спиннер не должен крутиться вечно —
                // они получат затычку в блоке ниже.
                break;
            } finally {
                delete item.image_prompt;
            }
        }

        // Всё, что осталось «в ожидании» — не начатое из-за break выше — получает затычку
        // вместо спиннера, который иначе крутился бы до следующей перезагрузки страницы.
        // Промпт для них ещё жив (их итерация цикла так и не наступила) — сохраняем
        // его тоже, чтобы кнопка «Повторить» знала, что генерировать.
        targets.forEach(item => {
            if (item.imagePending) {
                delete item.imagePending;
                delete item.imageQueuePos;
                delete item.imageQueueTotal;
                delete item.imageQueueActive;
                item.imageFailed = true;
                item.imagePrompt = String(item.image_prompt || item.imagePrompt || '').trim();
            }
        });
        if (onProgress) onProgress(done, targets.length, null);

        // Поле-инструкция не должно осесть в сохранённых постах
        (items || []).forEach(item => { if (item) delete item.image_prompt; });
        return done;
    }



    // Сам вызов — в lib/call-ai.js; внешние зависимости передаём отсюда
    const callAI = createCallAI({
        generateRaw, toastr, t, describeApiError,
        getContext: () => (typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null),
        getProxies: () => tavernOpenAI.proxies,
        getSecretState: () => tavernSecrets.secret_state,
    });

    // Разбор ответа — в lib/model-json.js; контекст Таверны и тост подставляем отсюда
    const getStContext = () => (typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null);

    function stripReasoningBlocks(text) {
        return stripReasoningBlocksCore(text, getStContext());
    }

    function parseJSONFromText(input) {
        return parseJSONFromTextCore(input, {
            ctx: getStContext(),
            onTruncated: () => toastr.warning(t('Ответ модели оборвался по лимиту токенов — часть постов потеряна. Увеличьте лимит или снизьте «Рассуждения».'), 'NOVA'),
        });
    }

    /**
     * Запрашивает у модели JSON и проверяет, что он годный — общий паттерн для
     * всех мест, где мы ждём строго JSON в ответ. Без автоматических пересдач:
     * на некоторых моделях/бэкендах невалидный JSON — не разовая случайность, а
     * систематика (например, конкретно на Gemini Flash через Vertex), и лишний
     * запрос там только жжёт токены и время, ничего не решая.
     * @param {string} prompt
     * @param {string[]} images
     * @param {(data: any) => boolean} isValid — true, если результат годится
     * @param {string} [errorMessage]
     * @returns {Promise<any>}
     */
    async function callAIForJson(prompt, images = [], isValid, errorMessage = 'Invalid JSON structure') {
        const responseText = await callAI(prompt, images);
        const data = parseJSONFromText(responseText);
        if (data && isValid(data)) return data;
        console.error('[NOVA] Модель вернула невалидный JSON:', responseText);
        throw new Error(errorMessage);
    }

    /**
     * Сжимаем ДО загрузки: с телефона прилетают снимки на 5-10 МБ, а в ленте картинка
     * всё равно показывается шириной с пост. Заодно это единственное, что уходит в модель
     * при vision-запросе, так что мегабайты там тоже ни к чему.
     */
    function compressImageFile(file, maxDim = 1280, quality = 0.82) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => reject(new Error('Не удалось открыть изображение'));
                img.onload = () => {
                    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.round(img.width * scale);
                    canvas.height = Math.round(img.height * scale);
                    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                    resolve(canvas.toDataURL('image/jpeg', quality));
                };
                img.src = String(reader.result);
            };
            reader.readAsDataURL(file);
        });
    }

    /**
     * Кладём картинку в папку пользователя Таверны и храним ПУТЬ, а не base64:
     * лента живёт в extensionSettings, которые целиком уходят на сервер при каждом сохранении.
     * @returns {Promise<string>} путь вида user/images/NOVA/....jpg
     */
    async function uploadNovaImage(dataUrl, suffix = '', ext = 'jpeg') {
        const base64 = String(dataUrl).split(',')[1];
        if (!base64) throw new Error('Пустое изображение');
        return await saveBase64AsFile(base64, 'NOVA', `nova_${Date.now()}${suffix}`, ext);
    }

    /**
     * Аватарка или шапка профиля после кадрирования — файлом, а не base64.
     *
     * Раньше кроппер отдавал data URL, и он ложился прямо в настройки: одна аватарка
     * на 162 КБ жила в charProfiles как строка. Картинки поста так не хранятся уже
     * давно (см. uploadNovaImage) — профили просто остались единственным исключением.
     *
     * Если загрузка не удалась, возвращаем исходный data URL: пусть лучше настройки
     * потолстеют, чем пользователь потеряет выбранную картинку.
     */
    async function storeProfileImage(dataUrl) {
        const value = String(dataUrl || '');
        if (!value.startsWith('data:')) return dataUrl;
        try {
            // Круглая обрезка отдаёт PNG ради прозрачности — расширение должно
            // совпасть с содержимым, иначе прозрачный угол уедет в чёрный квадрат
            const ext = value.startsWith('data:image/png') ? 'png' : 'jpeg';
            return await uploadNovaImage(value, '_profile', ext);
        } catch (e) {
            console.warn('[NOVA] Не удалось сохранить картинку профиля файлом — оставляем как есть', e);
            return dataUrl;
        }
    }

    // Поля, в которых может лежать картинка. Новые всегда пишутся файлом (см.
    // uploadNovaImage), так что base64 тут — это только наследие старых версий:
    // аватарки и шапки профилей, обои и превью стилей, картинки референсов,
    // предложенные аватарки в переписке. Список именно белый, а не «любая строка
    // с data:image» — чтобы уборка трогала ровно то, что мы проверили глазами.
    const NOVA_AVATAR_FIELDS = ['avatar', 'custom_avatar', 'banner', 'image', 'thumbnail', 'wallpaper', 'preview'];
    const isBase64Image = v => typeof v === 'string' && v.startsWith('data:image/') && v.includes('base64,');

    /**
     * Разовая уборка: аватарки/шапки, загруженные до появления storeProfileImage
     * (или переставшие совпадать с профилем после смены аватарки — см. комментарий
     * у slimForStorage), всё ещё лежат в настройках как base64-строки, зачастую
     * одна и та же — десятками копий сразу в нескольких местах (в самом профиле,
     * в старых постах ленты, и ещё раз в резервных копиях этой ленты).
     *
     * Загружает каждую УНИКАЛЬНУЮ картинку файлом ровно один раз, затем проходит
     * по всему дереву настроек NOVA и подменяет каждое совпадающее вхождение на
     * путь к файлу. Ничего не удаляет и не оценивает "нужна ли ещё эта аватарка" —
     * просто перестаёт хранить один и тот же файл по многу раз текстом.
     */
    async function compactStorage() {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        const nova = ctx?.extensionSettings?.NOVA;
        if (!nova) return { uniqueImages: 0, fieldsUpdated: 0 };

        const uniqueImages = new Set();
        (function collect(obj, seen) {
            if (!obj || typeof obj !== 'object') return;
            if (seen.has(obj)) return;
            seen.add(obj);
            if (Array.isArray(obj)) { obj.forEach(v => collect(v, seen)); return; }
            for (const [key, v] of Object.entries(obj)) {
                if (NOVA_AVATAR_FIELDS.includes(key) && isBase64Image(v)) uniqueImages.add(v);
                else if (v && typeof v === 'object') collect(v, seen);
            }
        })(nova, new WeakSet());

        if (uniqueImages.size === 0) return { uniqueImages: 0, fieldsUpdated: 0 };

        const pathMap = new Map();
        for (const dataUrl of uniqueImages) {
            try {
                pathMap.set(dataUrl, await storeProfileImage(dataUrl));
            } catch (e) {
                console.warn('[NOVA] compactStorage: не удалось загрузить картинку', e);
            }
        }

        let fieldsUpdated = 0;
        (function replace(obj, seen) {
            if (!obj || typeof obj !== 'object') return;
            if (seen.has(obj)) return;
            seen.add(obj);
            if (Array.isArray(obj)) { obj.forEach(v => replace(v, seen)); return; }
            for (const key of Object.keys(obj)) {
                const v = obj[key];
                if (NOVA_AVATAR_FIELDS.includes(key) && pathMap.has(v)) {
                    obj[key] = pathMap.get(v);
                    fieldsUpdated++;
                } else if (v && typeof v === 'object') {
                    replace(v, seen);
                }
            }
        })(nova, new WeakSet());

        if (fieldsUpdated > 0) ctx.saveSettingsDebounced();
        return { uniqueImages: pathMap.size, fieldsUpdated };
    }

    /**
     * Уменьшенная копия картинки для превью в ленте/DM/галерее: пост сгенерирован
     * в 1К-4К, а превью в разметке не крупнее ~340px (лента) или ~150px (галерея) —
     * грузить и держать в памяти полный файл ради этого незачем. 640px с запасом
     * покрывает даже retina-экран на ширине панели. Полный файл открывается
     * только во вьюере на весь экран.
     */
    function makeThumbnailDataUrl(dataUrl, maxDim = 640, quality = 0.78) {
        return new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
                try {
                    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
                    const w = Math.max(1, Math.round(img.width * scale));
                    const h = Math.max(1, Math.round(img.height * scale));
                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
                    resolve(canvas.toDataURL('image/jpeg', quality));
                } catch {
                    resolve(null); // не вышло — вьюстрою обойдёмся без превью, покажем полный файл
                }
            };
            img.onerror = () => resolve(null);
            img.src = dataUrl;
        });
    }

    /**
     * Грузит и полную картинку, и её уменьшенное превью. Использовать вместо
     * uploadNovaImage везде, где результат становится image поста/DM-сообщения
     * (то есть попадёт в ленту/галерею) — аватарам и референсам превью не нужно.
     * @returns {Promise<{image: string, thumbnail: string}>}
     */
    async function uploadNovaImageWithThumbnail(dataUrl) {
        const image = await uploadNovaImage(dataUrl);
        let thumbnail = image;
        try {
            const thumbDataUrl = await makeThumbnailDataUrl(dataUrl);
            // Превью — в отдельную папку, чтобы в NOVA не лежало по две копии каждой картинки
            if (thumbDataUrl) thumbnail = await saveBase64AsFile(String(thumbDataUrl).split(',')[1], NOVA_THUMB_FOLDER, `nova_${Date.now()}_thumb`, 'jpeg');
        } catch (e) {
            console.warn('[NOVA] Превью не сгенерировано, будет показываться полный файл', e);
        }
        return { image, thumbnail };
    }

    // ─── Файлы картинок: удаление ненужных и уборка папки ─────────────────────
    //
    // Полные картинки лежат в user/images/NOVA, уменьшенные превью — отдельно, в
    // user/images/NOVA_thumbs: иначе в папке каждая картинка видна дважды.
    // Файл удаляется, только когда на него больше нет ни одной ссылки во всех
    // данных NOVA — включая резервные копии ленты, другие чаты, версии картинки и
    // стикерпаки. Поэтому картинка поста, который ещё лежит в резервной копии,
    // остаётся до тех пор, пока копия не сменится.

    const NOVA_IMAGE_FOLDER = 'NOVA';
    const NOVA_THUMB_FOLDER = 'NOVA_thumbs';
    // Свежие файлы уборка не трогает: их могли только что загрузить, а ссылку
    // ещё не успели записать (идёт генерация, сохраняется стикерпак)
    const NOVA_FRESH_FILE_MS = 10 * 60 * 1000;

    function novaReferencesJson() {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        return JSON.stringify(ctx?.extensionSettings?.NOVA || {});
    }


    async function deleteNovaFile(path) {
        if (!isNovaFilePath(path)) throw new Error('Недопустимый путь картинки');
        const ctx = SillyTavern.getContext();
        const res = await fetch('/api/images/delete', {
            method: 'POST',
            headers: ctx.getRequestHeaders(),
            body: JSON.stringify({ path }),
        });
        // 404 — файла уже нет, цель достигнута
        return res.ok || res.status === 404;
    }

    /**
     * Удалили пост, ответ, сообщение или переписку — убираем и их картинки из папки,
     * если на них больше ничего не ссылается. Звать ПОСЛЕ saveFeed(): ссылки
     * проверяются по сохранённым данным, где удалённого уже нет.
     */
    function releaseNovaImages(removed) {
        const paths = collectNovaFilePaths(removed);
        if (!paths.size) return;
        setTimeout(async () => {
            const refs = novaReferencesJson();
            for (const path of paths) {
                if (refs.includes(path)) continue;
                try {
                    await deleteNovaFile(path);
                } catch (e) {
                    console.warn('[NOVA] Не удалось удалить файл картинки', path, e);
                }
            }
        }, 0);
    }

    async function listNovaImageFolder(folder) {
        const ctx = SillyTavern.getContext();
        const res = await fetch('/api/images/list', {
            method: 'POST',
            headers: ctx.getRequestHeaders(),
            body: JSON.stringify({ folder }),
        });
        if (!res.ok) throw new Error(`${t('Не удалось прочитать папку')} ${folder}: ${res.status}`);
        const files = await res.json();
        return Array.isArray(files) ? files.map(String) : [];
    }

    const isFreshNovaFile = name => {
        const m = String(name).match(/^nova_(\d{12,14})/);
        return !!m && Date.now() - Number(m[1]) < NOVA_FRESH_FILE_MS;
    };

    /** Что уборка сделает: какие файлы не нужны и какие превью ещё лежат в общей папке. */
    async function scanNovaImageFolders() {
        saveFeed();
        const refs = novaReferencesJson();
        const unused = [];
        const thumbsToMove = [];
        for (const folder of [NOVA_IMAGE_FOLDER, NOVA_THUMB_FOLDER]) {
            for (const name of await listNovaImageFolder(folder)) {
                if (isFreshNovaFile(name)) continue;
                const path = `user/images/${folder}/${name}`;
                if (!refs.includes(path)) unused.push(path);
                else if (folder === NOVA_IMAGE_FOLDER && /_thumb\.[a-z]+$/i.test(name)) thumbsToMove.push(path);
            }
        }
        return { unused, thumbsToMove };
    }

    /** Заменяет пути во всех строках данных NOVA — после переноса превью в свою папку. */
    function rewriteNovaPaths(pathMap) {
        if (!pathMap.size) return 0;
        const ctx = SillyTavern.getContext();
        let changed = 0;
        const seen = new WeakSet();
        (function walk(obj) {
            if (!obj || typeof obj !== 'object' || seen.has(obj)) return;
            seen.add(obj);
            for (const key of Object.keys(obj)) {
                const v = obj[key];
                if (typeof v === 'string' && v.includes('user/images/NOVA/')) {
                    let next = v;
                    for (const [from, to] of pathMap) next = next.split(from).join(to);
                    if (next !== v) { obj[key] = next; changed++; }
                } else if (v && typeof v === 'object') {
                    walk(v);
                }
            }
        })(ctx.extensionSettings.NOVA);
        return changed;
    }

    async function cleanNovaImageFolders({ unused, thumbsToMove }) {
        const ctx = SillyTavern.getContext();
        const pathMap = new Map();

        if (thumbsToMove.length) {
            for (const oldPath of thumbsToMove) {
                try {
                    const name = oldPath.split('/').pop();
                    const ext = (name.split('.').pop() || 'jpeg').toLowerCase();
                    const base64 = await referenceToBase64(oldPath);
                    const newPath = await saveBase64AsFile(base64, NOVA_THUMB_FOLDER, name.replace(/\.[^.]+$/, ''), ext);
                    pathMap.set(oldPath, newPath);
                } catch (e) {
                    console.warn('[NOVA] Превью не перенесено, остаётся на месте', oldPath, e);
                }
            }
            // Сначала переписываем ссылки, и только потом удаляем старые копии:
            // живая лента берёт объекты из настроек, поэтому перечитываем её
            rewriteNovaPaths(pathMap);
            loadFeed({ reload: true });
            ctx.saveSettingsDebounced();
            // Таверна пишет настройки на диск с задержкой ~1 с — ждём, чтобы старый
            // файл не исчез раньше, чем на диске окажется ссылка на новый
            await new Promise(r => setTimeout(r, 2500));
        }

        const remove = async path => {
            try {
                return await deleteNovaFile(path);
            } catch (e) {
                console.warn('[NOVA] Не удалось удалить файл картинки', path, e);
                return false;
            }
        };
        let deleted = 0;
        // Пока окно было открыто, картинку могли снова поставить в пост
        const refs = novaReferencesJson();
        for (const path of unused) if (!refs.includes(path) && await remove(path)) deleted++;
        // Старые копии перенесённых превью
        for (const path of pathMap.keys()) await remove(path);
        return { deleted, moved: pathMap.size };
    }


    // Разметка картинки поста/сообщения — одна на все места вывода
    function renderAttachedImage(item, extraStyle = '') {
        if (!item) return '';

        // Эти координаты нужны не только готовой картинке (открыть вьюер), но и
        // затычке неудачной генерации (кнопка «Повторить») — считаем их один раз
        const type = item.type || (item.feedIndex !== undefined ? 'post' : (item.sender ? 'dm' : ''));
        const fIndex = item.feedIndex !== undefined ? item.feedIndex : '';
        const rPath = item.replyPath || '';
        const mIndex = item.msgIndex !== undefined ? item.msgIndex : '';
        const dataAttrs = `data-type="${type}" data-findex="${fIndex}" data-rpath="${rPath}" data-mindex="${mIndex}"`;

        // Текст поста показываем сразу, не дожидаясь картинки — на её месте крутится
        // спиннер, а если генерация упала, вместо вечного спиннера встаёт затычка
        if (!item.image && item.imagePending) {
            // Несколько картинок в пачке рисуются строго по очереди (см.
            // attachGeneratedImages), но без подписи это незаметно — все спиннеры
            // появляются разом и выглядят так, будто всё генерируется параллельно.
            const queueLabel = item.imageQueueTotal > 1
                ? `<span>${item.imageQueueActive ? t('Генерируется') : t('В очереди')} ${item.imageQueuePos}/${item.imageQueueTotal}</span>`
                : '';
            return `<div class="nova-image-pending" style="${extraStyle}"><i class="fa-solid fa-spinner fa-spin"></i>${queueLabel}</div>`;
        }
        if (!item.image && item.imageFailed) {
            return `<div class="nova-image-failed" style="${extraStyle}" title="${t('Не удалось сгенерировать картинку')}">
                <i class="fa-solid fa-image-slash"></i>
                <span>${t('Не удалось сгенерировать')}</span>
                <button type="button" class="nova-image-retry-btn" ${dataAttrs}><i class="fa-solid fa-rotate-right"></i> ${t('Повторить')}</button>
            </div>`;
        }
        if (!item.image) return '';

        if (!item.imageVersions) {
            item.imageVersions = [{ image: item.image, thumbnail: item.thumbnail, prompt: item.image_prompt || item.imagePrompt, opts: item.image_opts }];
            item.imageVersionIndex = 0;
        }

        // В разметке — только превью: полный файл открывается позже, во вьюере,
        // который сам подтянет item.image из настоящего объекта
        const thumbFallback = item.thumbnail && item.thumbnail !== item.image
            ? `data-full="${escapeHtml(item.image)}"`
            : '';
        const src = escapeHtml(item.thumbnail || item.image);

        // Превью: высокие фото обрезаны до 3:4 (style.css), целиком — во вьюере.
        // Перегенерация СУЩЕСТВУЮЩЕЙ картинки (🔄/✏️ во вьюере) не трогает imagePending:
        // старое изображение остаётся, пока не придёт новое, и о работе говорит только значок.
        return `<div class="nova-photo-frame ${type}" style="${extraStyle}"><div class="nova-photo">
            <img class="nova-attached-image" src="${src}" loading="lazy" ${dataAttrs} ${thumbFallback}>
            ${item.imageRegenerating ? `<div class="nova-image-regenerating-badge" title="${t('Генерируется новая версия')}"><i class="fa-solid fa-spinner fa-spin"></i></div>` : ''}
        </div></div>`;
    }

    /** Достаёт настоящий пост/ответ/DM-сообщение по координатам из data-атрибутов
     *  разметки — общий резолвер для открытия вьюера и для кнопки «Повторить». */
    function resolveRenderedItem(type, fIndex, rPath, mIndex) {
        if (type === 'post') {
            return feedPosts[fIndex] || null;
        }
        if (type === 'reply') {
            let targetArray = feedPosts[fIndex]?.replies;
            const pathParts = String(rPath).split(',').filter(Boolean).map(Number);
            for (let i = 0; i < pathParts.length - 1; i++) {
                if (targetArray) targetArray = targetArray[pathParts[i]]?.replies;
            }
            return targetArray ? (targetArray[pathParts[pathParts.length - 1]] || null) : null;
        }
        if (type === 'dm') {
            const threadHandle = $('#nova-view-single-dm').attr('data-thread-handle');
            const thread = dmThreads.find(t => t.handle === threadHandle);
            return thread?.messages ? (thread.messages[mIndex] || null) : null;
        }
        return null;
    }

    /**
     * Подгоняет высоту textarea под содержимое. Потолок берём из max-height в CSS,
     * чтобы поле не выросло на весь экран — дальше включается обычный скролл.
     *
     * Вызывать нужно не только на ввод, но и после программной подстановки значения
     * (.val() события input не порождает) — иначе загруженный пресет остаётся
     * схлопнутым в одну строку, хотя текста в нём на несколько.
     */
    function autoGrowTextarea(el) {
        if (!el) return;
        // У поля на скрытой вкладке scrollHeight равен нулю — подогнать высоту
        // сейчас значило бы схлопнуть его; пересчитаем, когда вкладку откроют
        if (!el.scrollHeight) return;
        const max = parseInt(window.getComputedStyle(el).maxHeight, 10);
        el.style.height = 'auto';
        const target = Number.isFinite(max) ? Math.min(el.scrollHeight, max) : el.scrollHeight;
        el.style.height = target + 'px';
        el.style.overflowY = el.scrollHeight > target ? 'auto' : 'hidden';
    }

    $(document).on('input', 'textarea.nova-autogrow', function() {
        autoGrowTextarea(this);
    });

    // Глобальная функция для обработки тапов на мобилках в обход кэша и багов делегирования
    window.novaOpenImageViewer = function(el) {
        const $el = $(el);
        const item = resolveRenderedItem($el.data('type'), $el.data('findex'), $el.data('rpath'), $el.data('mindex'));

        if (item) {
            openImageViewer(item);
        } else {
            openImageViewer({ image: $el.attr('src') });
        }
    };

    $(document).on('click', '.nova-attached-image', function(e) {
        if ($(this).closest('.nova-gallery-item').length) return; // Галерея обрабатывает сама
        if (feedSelectMode && $(this).closest('.nova-feed-post').length) return; // Тап отмечает пост
        window.novaOpenImageViewer(this);
    });

    /** Обновляет открытый тред/переписку, если картинка только что появилась или
     *  упала именно у него — иначе фон (лента/список DM) обновляется, а открытая
     *  поверх него страница поста/переписки остаётся со старым спиннером/затычкой. */
    function refreshOpenDetailViewsFor(items) {
        const list = (Array.isArray(items) ? items : [items]).filter(Boolean);
        if (!list.length) return;

        if ($('#nova-view-single-post').hasClass('active')) {
            const openIndex = Number($('#nova-single-post-main [data-item-type="main-post"]').data('index'));
            if (!Number.isNaN(openIndex) && list.some(it => {
                const ctx = locateItemContext(it);
                return (ctx.type === 'post' || ctx.type === 'reply') && ctx.feedIndex === openIndex;
            })) {
                openSinglePost(openIndex, { front: false });
            }
        }

        if ($('#nova-view-single-dm').hasClass('active')) {
            const threadHandle = $('#nova-view-single-dm').attr('data-thread-handle');
            const threadIndex = dmThreads.findIndex(t => t.handle === threadHandle);
            if (threadIndex !== -1 && list.some(it => locateItemContext(it).threadHandle === threadHandle)) {
                openSingleDM(threadIndex);
            }
        }
    }

    /** Повторная генерация одной конкретной картинки — с кнопки «Повторить» на
     *  затычке неудачной генерации. Промпт для неё сохранён в item.imagePrompt
     *  ещё в attachGeneratedImages, даже если попытка провалилась. */
    async function retryFailedImage(item) {
        if (!item) return;
        if (!String(item.imagePrompt || '').trim()) {
            // Затычки, упавшие ДО того, как мы стали сохранять промпт для повтора,
            // повторить нечем — молча ничего не делать хуже, чем объяснить, почему
            toastr.warning(t('У этой картинки не сохранился промпт — повторить нечем. Перегенерируйте пост целиком.'), 'NOVA');
            return;
        }
        item.image_prompt = item.imagePrompt;
        delete item.imageFailed;
        // Выставляем pending ЗДЕСЬ, а не полагаемся на то, что это сделает
        // attachGeneratedImages: тот факт становится true только на первой
        // итерации своего цикла, а между этой строкой и первым refresh() ниже
        // ничего не гарантирует, что рендер не поймает item без всех трёх
        // флагов сразу — ни затычки, ни спиннера, только пустое место
        // (ровно то, что показал скриншот бага).
        item.imagePending = true;

        const hold = holdFeed();
        const refresh = () => {
            hold.save();
            if (!hold.isOpen()) return;
            renderFeed();
            renderDMs();
            refreshOpenDetailViewsFor(item);
        };
        refresh(); // спиннер вместо затычки должен появиться сразу, не после ответа сервера
        const done = await attachGeneratedImages([item], refresh, hold);
        // Бюджет картинок мог за это время обнулиться в настройках — тогда
        // attachGeneratedImages выходит рано, ничего в item не трогая. imagePending,
        // который мы выставили выше, так и останется висеть, а рендер спиннера
        // проверяется РАНЬШЕ затычки — картинка застряла бы с крутящимся
        // спиннером навсегда вместо понятной ошибки.
        if (!done && !item.image) {
            delete item.imagePending;
            item.imageFailed = true;
            delete item.image_prompt;
            refresh();
        }
        hold.release();
    }

    $(document).on('click', '.nova-image-retry-btn', function(e) {
        e.stopPropagation();
        const $el = $(this);
        const item = resolveRenderedItem($el.data('type'), $el.data('findex'), $el.data('rpath'), $el.data('mindex'));
        if (item) retryFailedImage(item);
    });
    const pendingImages = { dm: null };

    async function attachPendingImage(slot, file, previewSelector) {
        if (!file) return;
        if (!/^image\//.test(file.type)) {
            toastr.warning(t('Это не изображение.'));
            return;
        }
        try {
            const dataUrl = await compressImageFile(file);
            pendingImages[slot] = dataUrl;
            $(previewSelector).show().find('img').attr('src', dataUrl);
        } catch (e) {
            console.error('[NOVA] Не удалось подготовить изображение', e);
            toastr.error(t('Не удалось обработать изображение:') + ' ' + errorText(e));
        }
    }

    function clearPendingImage(slot) {
        pendingImages[slot] = null;
        $('#nova-dm-image-preview').hide().find('img').attr('src', '');
    }


    // Битая картинка: превью подменяем полным файлом, аватар прячем. Раньше это делали
    // inline-обработчики onerror в разметке — теперь один делегированный на страницу.
    document.addEventListener('error', e => {
        const img = e.target;
        if (!(img instanceof HTMLImageElement)) return;
        if (img.dataset.full && !img.dataset.fallbackTried) {
            img.dataset.fallbackTried = '1';
            img.src = img.dataset.full;
            return;
        }
        if (img.classList.contains('nova-profile-avatar')) img.style.display = 'none';
    }, true);

    /**
     * Находит, откуда вообще взялся item — пост, ответ или DM-сообщение — по ссылке
     * на сам объект, а не по служебным полям вроде item.type/item.feedIndex: их
     * проставляют только на ВРЕМЕННЫХ копиях для рендера ({...post, type: 'post', ...}),
     * а openImageViewer получает настоящий объект из feedPosts/dmThreads, где этих
     * полей никогда не было. Раньше проверка на item.type === 'post' была всегда
     * false, и открытый просмотр поста/переписки не обновлялся после смены версии —
     * пользователь выбирал понравившуюся картинку, закрывал вьюер, а под ним
     * по-прежнему висела старая (первая сгенерированная).
     */
    function locateItemContext(item) {
        const findInReplies = (replies) => {
            for (const r of (replies || [])) {
                if (r === item) return true;
                if (findInReplies(r.replies)) return true;
            }
            return false;
        };
        for (let i = 0; i < feedPosts.length; i++) {
            const post = feedPosts[i];
            if (post === item) return { type: 'post', feedIndex: i };
            if (findInReplies(post.replies)) return { type: 'reply', feedIndex: i };
        }
        for (let i = 0; i < dmThreads.length; i++) {
            const thread = dmThreads[i];
            if ((thread.messages || []).includes(item)) return { type: 'dm', threadIndex: i, threadHandle: thread.handle };
        }
        return {};
    }

    function openImageViewer(item, galleryNav = null) {
        if (!item || !item.image) return;

        $('#nova-image-viewer').remove();

        const ctx = locateItemContext(item);
        // Досоздаёт актуальную картинку под открытым постом/перепиской после
        // смены или перегенерации версии — вьюер и список за ним не должны разъезжаться.
        const refreshOpenViews = () => {
            postComposer?.photoChanged(item);
            if ((ctx.type === 'post' || ctx.type === 'reply') && $('#nova-view-single-post').hasClass('active')) {
                const { feedIndex } = locateItemContext(item);
                if (feedPosts[feedIndex] && feedPosts[feedIndex] === currentSinglePost) openSinglePost(feedIndex, { front: false });
            }
            const thread = ctx.type === 'dm' && dmThreads.find(th => th.messages?.includes(item));
            if (thread && isViewingThread(thread)) {
                openSingleDM(thread);
            }
        };

        // Убедимся, что история версий инициализирована
        if (!item.imageVersions) {
            item.imageVersions = [{ image: item.image, thumbnail: item.thumbnail, prompt: item.image_prompt || item.imagePrompt, opts: item.image_opts }];
            item.imageVersionIndex = 0;
        }

        // Размер вьюера снимаем ОДИН раз при открытии и держим его: 100dvh/100svh
        // пересчитывается, когда на мобилке открывается клавиатура (для поля
        // промпта) — фон-картинка то сжималась, то отпускалась при каждом фокусе
        // на textarea. Обновляем размер только при РЕАЛЬНОМ повороте экрана
        // (у него меняется ширина), а не когда меняется только высота из-за клавиатуры.
        let viewerWidth = window.innerWidth;
        let viewerHeight = window.visualViewport ? window.visualViewport.height : window.innerHeight;

        // Пользователь закрыл вьюер, пока в фоне ещё шла перегенерация — нельзя
        // молча затащить его обратно во весь экран, когда картинка придёт.
        // Лента/тред и так обновятся сами (refreshOpenViews/renderFeed).
        let viewerClosed = false;

        // Открыть другую картинку ИЗ ЭТОГО ЖЕ вьюера, листая список галереи, а не
        // версии одной картинки — отдельная навигация, не путать с prev/next версий.
        const openGalleryAt = (index) => {
            const total = galleryNav.items.length;
            const nextIndex = ((index % total) + total) % total;
            const nextItem = galleryNav.items[nextIndex];
            viewerClosed = true; // подавляем renderViewer() у текущего замыкания, открываем новое
            $(window).off('resize.novaImageViewer resize.novaEditPanel');
            if (window.visualViewport) $(window.visualViewport).off('resize.novaEditPanel scroll.novaEditPanel');
            $('#nova-image-viewer').remove();
            if (nextItem) openImageViewer(nextItem, { items: galleryNav.items, index: nextIndex });
        };

        const handleViewerResize = () => {
            const newWidth = window.innerWidth;
            if (Math.abs(newWidth - viewerWidth) < 40) return;
            viewerWidth = newWidth;
            viewerHeight = window.visualViewport ? window.visualViewport.height : window.innerHeight;
            $('#nova-image-viewer').css({ width: `${viewerWidth}px`, height: `${viewerHeight}px` });
        };
        $(window).off('resize.novaImageViewer').on('resize.novaImageViewer', handleViewerResize);

        // Панель промпта, в отличие от фона, ДОЛЖНА следовать за клавиатурой: она
        // position:fixed сама по себе, а её позицию держим синхронно с
        // visualViewport (единственный источник, который реально знает, сколько
        // экрана осталось видно над клавиатурой на мобилке).
        const positionEditPanel = () => {
            const $panel = $('#nova-image-viewer-edit-panel');
            if (!$panel.length) return;
            const vv = window.visualViewport;
            const visibleHeight = vv ? vv.height : window.innerHeight;
            const visibleTop = vv ? vv.offsetTop : 0;
            $panel.css({
                top: `${visibleTop + visibleHeight / 2}px`,
                left: '50%',
                transform: 'translate(-50%, -50%)',
                maxHeight: `${Math.max(160, visibleHeight - 32 - getSafeInsets().top - getSafeInsets().bottom)}px`,
            });
        };
        if (window.visualViewport) {
            $(window.visualViewport).off('resize.novaEditPanel scroll.novaEditPanel')
                .on('resize.novaEditPanel scroll.novaEditPanel', positionEditPanel);
        } else {
            $(window).off('resize.novaEditPanel').on('resize.novaEditPanel', positionEditPanel);
        }

        const renderViewer = () => {
            const currentVersion = item.imageVersions[item.imageVersionIndex];
            const text = String(currentVersion.prompt || '').trim();

            const versionCount = item.imageVersions.length;
            // Листалка версий и листалка галереи занимают одно и то же место —
            // показывать разом обе избыточно, а открыт вьюер всегда из чего-то
            // одного: либо из поста (там смысл имеют версии), либо из галереи
            // (там смысл имеет соседняя фотка, у неё свой собственный item).
            const showGalleryNav = galleryNav && galleryNav.items.length > 1;
            const hasVersions = !showGalleryNav && versionCount > 1;
            // Своя загруженная фотка — не сгенерированная, перерисовывать нечего
            // и незачем: у неё нет промпта генерации, а imagePrompt (если есть) —
            // это подпись модели, а не инструкция для перерисовки.
            const canRegenerate = !item.userPhoto;

            const $overlay = $(`
                <div id="nova-image-viewer" class="active" style="display: flex !important; z-index: 100030; background: black; flex-direction: column; position: fixed; top: 0; left: 0; margin: 0 !important; width: ${viewerWidth}px; height: ${viewerHeight}px;">
                    <div class="nova-photo-viewer-image-container" style="width: 100%; height: 100%; flex: 1 1 auto; position: relative; overflow: hidden;">
                        <img src="${escapeHtml(currentVersion.image)}" alt="" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; object-fit: contain; transition: transform 0.1s ease-out; transform-origin: center center; will-change: transform;">
                    </div>

                    <div class="nova-icon-btn" id="nova-image-viewer-close" title="${t('Закрыть')}" style="position: absolute; top: calc(16px + var(--nova-safe-top)); right: calc(16px + var(--nova-safe-right)); background: rgba(255,255,255,0.12); z-index: 20; color: white; border-radius: 50%; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; cursor: pointer;">
                        <i class="fa-solid fa-xmark"></i>
                    </div>

                    <div class="nova-photo-edit-prompt-overlay" id="nova-image-viewer-edit-panel" style="position: fixed; width: min(92vw, 480px); box-sizing: border-box; background: rgba(30, 30, 30, 0.97); border: 1px solid var(--nova-border); border-radius: 14px; padding: 16px; display: none; flex-direction: column; gap: 12px; z-index: 20; pointer-events: auto; backdrop-filter: blur(10px); overflow-y: auto;">
                        <textarea id="nova-image-viewer-prompt-input" style="width: 100%; height: 160px; background: rgba(0,0,0,0.5); border: 1px solid var(--nova-border); border-radius: 8px; padding: 12px; color: white; font-family: inherit; font-size: 14px; line-height: 1.4; resize: vertical; box-sizing: border-box;"></textarea>
                        <div style="display: flex; gap: 10px; justify-content: space-between; align-items: center;">
                            <button id="nova-image-viewer-copy-prompt" title="${t('Копировать промпт')}" style="background: transparent; color: var(--nova-text-muted); border: 1px solid var(--nova-border); border-radius: 8px; width: 38px; height: 38px; flex: 0 0 auto; cursor: pointer; display: flex; align-items: center; justify-content: center;"><i class="fa-regular fa-copy"></i></button>
                            <div style="display: flex; gap: 10px;">
                                <button id="nova-image-viewer-edit-cancel" style="background: transparent; color: white; border: none; padding: 8px 16px; cursor: pointer;">${t('Отмена')}</button>
                                <button id="nova-image-viewer-edit-confirm" style="background: var(--nova-accent); color: white; border: none; padding: 8px 16px; border-radius: 6px; cursor: pointer; font-weight: bold; white-space: nowrap;">${t('Сохранить')}</button>
                            </div>
                        </div>
                    </div>

                    ${hasVersions ? `
                    <!-- Раньше тут была ОДНА кнопка «откатить», которая крутит версии только назад
                         по кругу — пролистав мимо понравившейся, вернуться к ней можно было только
                         докрутив весь список заново, и без счётчика непонятно было даже сколько версий
                         вообще есть. Теперь — обе стороны и видно, где именно ты находишься. -->
                    <div class="nova-photo-viewer-versions" style="position: absolute; bottom: 96px; left: 0; right: 0; display: flex; justify-content: center; align-items: center; gap: 14px; z-index: 10; pointer-events: none;">
                        <div class="nova-icon-btn" id="nova-image-viewer-prev" title="${t('Предыдущая версия')}" style="pointer-events: auto; width: 40px; height: 40px; border-radius: 50%; background: rgba(255,255,255,0.15); color: white; font-size: 15px; display: flex; align-items: center; justify-content: center; cursor: pointer; backdrop-filter: blur(8px);">
                            <i class="fa-solid fa-chevron-left"></i>
                        </div>
                        <div style="pointer-events: none; color: white; font-size: 13px; font-weight: 600; min-width: 46px; text-align: center; background: rgba(0,0,0,0.45); padding: 5px 10px; border-radius: 12px; text-shadow: 0 1px 2px rgba(0,0,0,0.6);">${item.imageVersionIndex + 1} / ${versionCount}</div>
                        <div class="nova-icon-btn" id="nova-image-viewer-next" title="${t('Следующая версия')}" style="pointer-events: auto; width: 40px; height: 40px; border-radius: 50%; background: rgba(255,255,255,0.15); color: white; font-size: 15px; display: flex; align-items: center; justify-content: center; cursor: pointer; backdrop-filter: blur(8px);">
                            <i class="fa-solid fa-chevron-right"></i>
                        </div>
                    </div>` : ''}

                    ${showGalleryNav ? `
                    <div class="nova-photo-viewer-versions" style="position: absolute; bottom: 96px; left: 0; right: 0; display: flex; justify-content: center; align-items: center; gap: 14px; z-index: 10; pointer-events: none;">
                        <div class="nova-icon-btn" id="nova-image-viewer-gallery-prev" title="${t('Предыдущее фото')}" style="pointer-events: auto; width: 40px; height: 40px; border-radius: 50%; background: rgba(255,255,255,0.15); color: white; font-size: 15px; display: flex; align-items: center; justify-content: center; cursor: pointer; backdrop-filter: blur(8px);">
                            <i class="fa-solid fa-chevron-left"></i>
                        </div>
                        <div style="pointer-events: none; color: white; font-size: 13px; font-weight: 600; min-width: 46px; text-align: center; background: rgba(0,0,0,0.45); padding: 5px 10px; border-radius: 12px; text-shadow: 0 1px 2px rgba(0,0,0,0.6);">${galleryNav.index + 1} / ${galleryNav.items.length}</div>
                        <div class="nova-icon-btn" id="nova-image-viewer-gallery-next" title="${t('Следующее фото')}" style="pointer-events: auto; width: 40px; height: 40px; border-radius: 50%; background: rgba(255,255,255,0.15); color: white; font-size: 15px; display: flex; align-items: center; justify-content: center; cursor: pointer; backdrop-filter: blur(8px);">
                            <i class="fa-solid fa-chevron-right"></i>
                        </div>
                    </div>` : ''}

                    <div class="nova-photo-viewer-actions" style="position: absolute; bottom: 0; left: 0; right: 0; padding: 16px; padding-bottom: max(32px, calc(var(--nova-safe-bottom) + 24px)); background: linear-gradient(to top, rgba(0,0,0,0.8), transparent); display: flex; justify-content: center; gap: 24px; z-index: 10; pointer-events: none;">
                        ${canRegenerate ? `
                        <div class="nova-icon-btn" id="nova-image-viewer-regenerate" title="${t('Перегенерировать (тот же промпт)')}" style="pointer-events: auto; width: 48px; height: 48px; border-radius: 50%; background: rgba(255, 255, 255, 0.15); color: white; font-size: 18px; display: flex; align-items: center; justify-content: center; cursor: pointer; backdrop-filter: blur(8px); transition: background 0.2s, transform 0.1s;">
                            <i class="fa-solid fa-sync-alt"></i>
                        </div>
                        <div class="nova-icon-btn" id="nova-image-viewer-edit" title="${t('Изменить промпт')}" style="pointer-events: auto; width: 48px; height: 48px; border-radius: 50%; background: rgba(255, 255, 255, 0.15); color: white; font-size: 18px; display: flex; align-items: center; justify-content: center; cursor: pointer; backdrop-filter: blur(8px); transition: background 0.2s, transform 0.1s;">
                            <i class="fa-solid fa-edit"></i>
                        </div>` : ''}
                        <div class="nova-icon-btn" id="nova-image-viewer-download" title="${t('Скачать в полном качестве')}" style="pointer-events: auto; width: 48px; height: 48px; border-radius: 50%; background: rgba(255, 255, 255, 0.15); color: white; font-size: 18px; display: flex; align-items: center; justify-content: center; cursor: pointer; backdrop-filter: blur(8px); transition: background 0.2s, transform 0.1s;">
                            <i class="fa-solid fa-download"></i>
                        </div>
                    </div>
                </div>
            `);

            $('#nova-image-viewer').remove();
            $('#nova-backdrop').append($overlay);

            // Логика жестов (pinch-to-zoom, drag)
            const $img = $overlay.find('img');
            let scale = 1;
            let currentX = 0;
            let currentY = 0;
            let startDistance = 0;
            let initialScale = 1;
            
            // Состояние drag
            let isDragging = false;
            let startX = 0;
            let startY = 0;
            let imgStartX = 0;
            let imgStartY = 0;

            // Был ли в ТЕКУЩЕМ жесте момент с двумя пальцами. Когда щипок отпускают,
            // пальцы поднимаются по одному, каждый — отдельным touchend. Без этого флага
            // подъём ВТОРОГО пальца (0 оставшихся касаний) читался обработчиком двойного
            // тапа как одиночный тап и дёргал/сбрасывал зум сразу после того, как
            // пользователь его выставил щипком.
            let pinchActive = false;

            const updateTransform = (animate = false) => {
                $img.css('transition', animate ? 'transform 0.2s cubic-bezier(0.25, 0.46, 0.45, 0.94)' : 'none');
                $img.css('transform', `translate3d(${currentX}px, ${currentY}px, 0) scale(${scale})`);
            };

            const getDistance = (touches) => {
                if (touches.length < 2) return 0;
                return Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
            };
            
            // Панель редактирования промпта и кнопки действий — это ДЕТИ $overlay,
            // а touch-события всплывают. Без этой проверки жесты картинки (свайп вниз
            // закрывает вьювер, drag двигает её) перехватывают тап или свайп по textarea —
            // pointer-events тут не спасает, он влияет на хит-тест, а не на всплытие.
            const isViewerChrome = e => !!$(e.target).closest('.nova-photo-edit-prompt-overlay, .nova-photo-viewer-actions').length;

            // Touch события
            $overlay.on('touchstart', (e) => {
                if (isViewerChrome(e)) return;
                const touches = e.originalEvent?.touches || e.touches;
                if (!touches) return;

                // Сбрасывается тут, а не в touchend: обработчику двойного тапа для ЭТОГО
                // же touchend ещё нужно значение true, а сброс должен случиться только
                // на следующем, действительно НОВОМ жесте
                pinchActive = false;

                if (touches.length === 2) {
                    isDragging = false;
                    pinchActive = true;
                    startDistance = getDistance(touches);
                    initialScale = scale;

                    // Точка между пальцами становится центром зума, а не центр картинки —
                    // иначе щипок у края фото всё равно "тянет" изображение к середине
                    const rect = $img[0].getBoundingClientRect();
                    if (rect.width > 0 && rect.height > 0) {
                        const midX = (touches[0].clientX + touches[1].clientX) / 2;
                        const midY = (touches[0].clientY + touches[1].clientY) / 2;
                        const originX = Math.min(100, Math.max(0, ((midX - rect.left) / rect.width) * 100));
                        const originY = Math.min(100, Math.max(0, ((midY - rect.top) / rect.height) * 100));
                        $img.css('transform-origin', `${originX}% ${originY}%`);
                    }
                } else if (touches.length === 1 && scale > 1) {
                    isDragging = true;
                    startX = touches[0].clientX;
                    startY = touches[0].clientY;
                    imgStartX = currentX;
                    imgStartY = currentY;
                } else if (touches.length === 1 && scale === 1) {
                    // Проверка на свайп вниз для закрытия
                    isDragging = true;
                    startX = touches[0].clientX;
                    startY = touches[0].clientY;
                    imgStartX = currentX;
                    imgStartY = currentY;
                }
            });

            $overlay.on('touchmove', (e) => {
                if (isViewerChrome(e)) return;
                const touches = e.originalEvent?.touches || e.touches;
                if (!touches) return;

                if (touches.length === 2) {
                    e.preventDefault(); // Остановить скролл страницы
                    const currentDistance = getDistance(touches);
                    if (startDistance > 0) {
                        scale = Math.max(1, Math.min(initialScale * (currentDistance / startDistance), 5));
                    }
                    
                    if (scale === 1) {
                        currentX = 0;
                        currentY = 0;
                    }
                    updateTransform(false);
                } else if (touches.length === 1 && isDragging) {
                    const deltaX = touches[0].clientX - startX;
                    const deltaY = touches[0].clientY - startY;
                    
                    if (scale > 1) {
                        e.preventDefault();
                        currentX = imgStartX + deltaX;
                        currentY = imgStartY + deltaY;
                        updateTransform(false);
                    } else if (scale === 1 && deltaY > 50 && Math.abs(deltaY) > Math.abs(deltaX)) {
                        e.preventDefault();
                        $overlay.css('opacity', Math.max(0, 1 - (deltaY - 50) / 200));
                        $img.css('transform', `translateY(${deltaY}px) scale(${1 - deltaY/1000})`);
                    }
                }
            });

            $overlay.on('touchend', (e) => {
                if (isViewerChrome(e)) return;
                const touches = e.originalEvent?.touches || e.touches;
                const changedTouches = e.originalEvent?.changedTouches || e.changedTouches;

                if (touches && touches.length < 2) {
                    if (scale > 1) {
                        updateTransform(true);
                    }
                }
                
                if (scale === 1 && isDragging && changedTouches && changedTouches[0]) {
                    const deltaY = changedTouches[0].clientY - startY;
                    const deltaX = changedTouches[0].clientX - startX;
                    // Горизонтальный свайп — это листалка галереи, а не закрытие;
                    // отличаем по тому, какая ось "победила" в этом жесте.
                    if (galleryNav && galleryNav.items.length > 1 && Math.abs(deltaX) > 60 && Math.abs(deltaX) > Math.abs(deltaY)) {
                        $overlay.css('opacity', 1);
                        updateTransform(true);
                        openGalleryAt(galleryNav.index + (deltaX < 0 ? 1 : -1));
                    } else if (deltaY > 100) {
                        closeViewer();
                    } else {
                        $overlay.css('opacity', 1);
                        updateTransform(true);
                    }
                }
                isDragging = false;
            });

            // Double tap zoom
            let lastTap = 0;
            $overlay.on('touchend', (e) => {
                if (isViewerChrome(e)) return;
                const touches = e.originalEvent?.touches || e.touches;
                const currentTime = new Date().getTime();
                const tapLength = currentTime - lastTap;
                // pinchActive исключает подъём второго пальца после щипка — см. комментарий
                // у объявления флага
                if (!pinchActive && tapLength < 300 && tapLength > 0 && (!touches || touches.length === 0)) {
                    scale = scale > 1 ? 1 : 2;
                    currentX = 0;
                    currentY = 0;
                    $img.css('transform-origin', 'center center');
                    updateTransform(true);
                }
                lastTap = currentTime;
            });

            // Мышь: увеличенную картинку двигаем, двойной клик приближает и возвращает
            $overlay.on('mousedown', (e) => {
                if (e.button !== 0 || scale === 1 || $(e.target).closest('button, .nova-icon-btn').length || isViewerChrome(e)) return;
                e.preventDefault();
                const from = { x: e.clientX - currentX, y: e.clientY - currentY };
                $overlay.on('mousemove.novaPan', (move) => {
                    currentX = move.clientX - from.x;
                    currentY = move.clientY - from.y;
                    updateTransform(false);
                }).one('mouseup.novaPan mouseleave.novaPan', () => $overlay.off('.novaPan'));
            });
            $img.on('dblclick', () => {
                scale = scale > 1 ? 1 : 2.5;
                currentX = 0;
                currentY = 0;
                $img.css('transform-origin', 'center center');
                updateTransform(true);
            });

            // Wheel zoom for desktop
            $overlay.on('wheel', (e) => {
                if (isViewerChrome(e)) return;
                e.preventDefault();
                const delta = e.originalEvent.deltaY > 0 ? -0.25 : 0.25;
                scale = Math.max(1, Math.min(scale + delta, 5));
                if (scale === 1) {
                    currentX = 0;
                    currentY = 0;
                }
                updateTransform(true);
            });

            const closeViewer = () => {
                viewerClosed = true;
                $(window).off('resize.novaImageViewer resize.novaEditPanel');
                if (window.visualViewport) $(window.visualViewport).off('resize.novaEditPanel scroll.novaEditPanel');
                $overlay.remove();
            };
            $('#nova-image-viewer-close').on('click', closeViewer);

            $('#nova-image-viewer-gallery-prev').on('click', () => openGalleryAt(galleryNav.index - 1));
            $('#nova-image-viewer-gallery-next').on('click', () => openGalleryAt(galleryNav.index + 1));

            $('#nova-image-viewer-download').on('click', async () => {
                try {
                    if (!isLocalImagePath(currentVersion.image)) throw new Error(t('скачать можно только сохранённую картинку'));
                    const res = await fetch(currentVersion.image);
                    const blob = await res.blob();
                    const blobUrl = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = blobUrl;
                    a.download = `nova_${(item.handle || 'photo').replace(/[^a-z0-9_-]/gi, '_')}_${Date.now()}.jpg`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
                } catch (e) {
                    console.error('[NOVA] Не удалось скачать картинку', e);
                    toastr.error(t('Не удалось скачать картинку:') + ' ' + errorText(e));
                }
            });

            // Переключение версий — общая точка для «назад» и «вперёд»: обе кнопки
            // просто выбирают новый индекс и применяют версию по нему одинаково
            const applyVersionAt = (index) => {
                item.imageVersionIndex = index;
                const version = item.imageVersions[index];
                item.image = version.image;
                // Превью тоже переключаем на выбранную версию — иначе в ленте
                // после навигации по версиям остаётся картинка версии №1
                item.thumbnail = version.thumbnail || version.image;
                item.imagePrompt = version.prompt;
                item.image_prompt = version.prompt;
                item.image_opts = version.opts;
                saveFeed();
                renderFeed();
                refreshOpenViews();
                renderViewer(); // Перерисовка вьюера с новой картинкой и актуальным счётчиком
            };

            $('#nova-image-viewer-prev').on('click', () => {
                applyVersionAt((item.imageVersionIndex - 1 + item.imageVersions.length) % item.imageVersions.length);
            });
            $('#nova-image-viewer-next').on('click', () => {
                applyVersionAt((item.imageVersionIndex + 1) % item.imageVersions.length);
            });

            $('#nova-image-viewer-edit').on('click', () => {
                $('#nova-image-viewer-prompt-input').val(text);
                $('#nova-image-viewer-edit-panel').css('display', 'flex');
                positionEditPanel();
            });

            $('#nova-image-viewer-edit-cancel').on('click', () => {
                $('#nova-image-viewer-edit-panel').hide();
            });

            $('#nova-image-viewer-copy-prompt').on('click', async () => {
                const value = $('#nova-image-viewer-prompt-input').val();
                try {
                    await navigator.clipboard.writeText(value);
                    toastr.success(t('Промпт скопирован'));
                } catch (e) {
                    toastr.error(t('Не удалось скопировать промпт'));
                }
            });

            const triggerRegenerate = async (newPromptText = null) => {
                if (!getActiveImageProfile()) return toastr.warning(t('Не настроено подключение для генерации'));

                const promptText = newPromptText !== null ? newPromptText : text;
                const opts = currentVersion.opts || {};
                
                $('#nova-image-viewer-edit-panel').hide();
                $overlay.find('.nova-photo-viewer-actions').css('opacity', 0.5);
                const $loader = $('<div class="nova-loader" style="position: absolute; inset: 0; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center;"><i class="fa-solid fa-circle-notch fa-spin fa-3x" style="color: white;"></i></div>');
                $overlay.append($loader);

                // Старое фото никуда не девается, пока не придёт новое — тут нет
                // "нет картинки" момента, который включил бы обычный imagePending.
                // Если сейчас закрыть вьюер и уйти в ленту/тред, там должно быть
                // видно, что с картинкой что-то происходит, а не старая версия
                // как ни в чём не бывало.
                item.imageRegenerating = true;
                const hold = holdFeed();
                renderFeed();
                refreshOpenViews();

                try {
                    const dataUrl = await drawShot(promptText, opts);
                    const uploaded = await uploadNovaImageWithThumbnail(dataUrl);

                    // Добавляем новую версию
                    item.imageVersions.push({
                        image: uploaded.image,
                        thumbnail: uploaded.thumbnail,
                        prompt: promptText,
                        opts: opts
                    });
                    item.imageVersionIndex = item.imageVersions.length - 1;
                    item.image = uploaded.image;
                    item.thumbnail = uploaded.thumbnail;
                    item.imagePrompt = promptText;
                    item.image_prompt = promptText;
                    delete item.imageRegenerating;

                    hold.save();
                    renderFeed();
                    refreshOpenViews();

                    // Пока генерация шла, пользователь мог закрыть вьюер и уйти читать
                    // ленту/переписку — новую картинку он уже увидел бы в них через
                    // refreshOpenViews/renderFeed. Затаскивать его обратно во весь
                    // экран против воли не нужно.
                    if (!viewerClosed) renderViewer();
                } catch (e) {
                    console.error('[NOVA] Ошибка перегенерации', e);
                    toastr.error(t('Ошибка:') + ' ' + errorText(e));
                    delete item.imageRegenerating;
                    // Значок в фоне мог уже показаться (пользователь успел закрыть
                    // вьюер и уйти) — без этого он так и остался бы крутиться там
                    // вечно, хотя попытка давно провалилась
                    renderFeed();
                    refreshOpenViews();
                    $overlay.find('.nova-photo-viewer-actions').css('opacity', 1);
                    $loader.remove();
                } finally {
                    hold.release();
                }
            };

            $('#nova-image-viewer-regenerate').on('click', () => triggerRegenerate());
            $('#nova-image-viewer-edit-confirm').on('click', () => {
                const newText = $('#nova-image-viewer-prompt-input').val().trim();
                if (!newText) return toastr.warning(t('Промпт не может быть пустым'));
                triggerRegenerate(newText);
            });
        };

        renderViewer();
    }
    


    function formatPostText(text) {
        return formatPostTextCore(text, t('Открыть профиль'));
    }

    // ---- Персоны юзера ----
    //
    // Раньше профиль юзера в соцсети жил под одним фиксированным ключом
    // charProfiles['user_persona'] — общим на ВСЕ персоны Таверны сразу. Смена
    // персоны в Таверне никак его не трогала: один и тот же ник/аватар/био
    // висел везде. Теперь у каждой персоны Таверны — свой профиль, а сами
    // профили (name/handle/desc/style/avatar_desc/custom_avatar/banner)
    // по-прежнему живут в charProfiles, просто под id персоны из NOVA.personas,
    // а не под общей строкой — это сохраняет весь механизм сохранения/аватарки/
    // шапки в renderCharsTab нетронутым.

    /** Живой ID аватарки активной СЕЙЧАС в Таверне персоны (не снимок). */
    function currentPersonaAvatarId() {
        return typeof livePersonaAvatarId === 'string' ? livePersonaAvatarId : '';
    }

    /** Список сохранённых NOVA-персон, с миграцией старого единственного профиля один раз. */
    function getPersonasList() {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!ctx?.extensionSettings) return [];
        if (!ctx.extensionSettings.NOVA) ctx.extensionSettings.NOVA = {};
        const store = ctx.extensionSettings.NOVA;
        if (!Array.isArray(store.personas)) store.personas = [];
        if (!store.charProfiles) store.charProfiles = {};

        if (store.personas.length === 0 && store.charProfiles['user_persona']) {
            const id = `persona_${Date.now()}`;
            store.charProfiles[id] = store.charProfiles['user_persona'];
            delete store.charProfiles['user_persona'];
            store.personas.push({ id, avatarId: currentPersonaAvatarId() || null });
        }
        return store.personas;
    }

    /**
     * Активная персона: явный пин (выбрана руками) важнее автоопределения,
     * иначе — та, что привязана к персоне, реально выбранной сейчас в Таверне.
     * Ничего не найдено — вызывающий код сам подставит live-имя из Таверны,
     * как и раньше, до появления списка персон.
     */
    function getActivePersonaEntry() {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        const list = getPersonasList();
        const pinnedId = ctx?.extensionSettings?.NOVA?.activePersonaId;
        if (pinnedId) {
            const pinned = list.find(p => p.id === pinnedId);
            if (pinned) return pinned;
        }
        const avatarId = currentPersonaAvatarId();
        return (avatarId && list.find(p => p.avatarId === avatarId)) || null;
    }

    /** Как getActivePersonaEntry, но заводит персону под текущую живую Таверна-персону, если её ещё нет. */
    function ensureActivePersonaId() {
        const existing = getActivePersonaEntry();
        if (existing) return existing.id;
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!ctx?.extensionSettings) return null;
        const list = getPersonasList();
        const id = `persona_${Date.now()}`;
        list.push({ id, avatarId: currentPersonaAvatarId() || null });
        return id;
    }

    // Collect all active NPCs and characters (с учётом отключённых персонажей)
    function getActiveProfiles({ withDisabled = false } = {}) {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        return buildActiveProfiles(stContext, {
            personaAvatarId: stContext ? currentPersonaAvatarId() : null,
            activePersona: stContext ? getActivePersonaEntry() : null,
            disabledGroupChars: withDisabled ? new Set() : disabledGroupChars, defaultFolder, customFolders,
        });
    }


    function resolveAuthorProfile(rawHandle, activeProfiles, rawName) {
        return resolveAuthorProfileFrom(rawHandle, activeProfiles, rawName, t('Вы'));
    }

    function mapRepliesRecursive(rawReplies, activeProfiles, depth = 0) {
        return mapRepliesCore(rawReplies, activeProfiles, depth, t('Вы'));
    }

    /** @param {Object} [thread] переписка, чья история идёт в промпт отдельно, — её строки из чата убираем */
    async function getChatContext(thread = null) {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!stContext || !stContext.chat) return "No context.";

        const settings = stContext.extensionSettings?.NOVA || {};
        const depth = parseInt($('#nova-context-size').val()) || 50;
        const powerUser = stContext.powerUserSettings || {};
        // Скрытое в Таверне скрыто и от NOVA
        const visibleChat = stContext.chat.filter(m => !m.is_system);
        let contextParts = [];

        // 1. Persona (User)
        if (settings.include_persona !== false) {
            // Персоны живут в power_user, а не в extensionSettings и не в самом контексте.
            // persona_description — описание ТЕКУЩЕЙ персоны, остальное на случай, если оно пустое.
            const desc = powerUser.persona_description
                || powerUser.persona_descriptions?.[powerUser.default_persona]?.description
                || '';
            const name = stContext.name1 || 'Persona';
            if (desc) {
                contextParts.push(`USER PERSONA — "${name}" (the player themselves):\n${desc}`);
            }
        }

        // 2. Character Cards
        if (settings.include_char_card !== false) {
            const { characters, characterId, groupId, groups } = stContext;
            let activeChars = [];
            if (groupId && groups) {
                const group = groups.find(g => g.id === groupId);
                if (group?.members) {
                    activeChars = group.members.map(m => characters.find(c => c.avatar === m)).filter(Boolean);
                }
            } else if (characterId !== undefined && characters[characterId]) {
                activeChars = [characters[characterId]];
            }

            activeChars.forEach(char => {
                const parts = [];
                if (char.description) parts.push(`Description: ${char.description}`);
                if (char.personality) parts.push(`Personality: ${char.personality}`);
                if (char.scenario) parts.push(`Scenario: ${char.scenario}`);
                if (char.mes_example) parts.push(`Example dialogue: ${char.mes_example}`);
                if (parts.length > 0) {
                    contextParts.push(`CHARACTER CARD — "${char.name}":\n${parts.join('\n')}`);
                }
            });
        }

        // 3. Lorebooks (World Info)
        if (settings.include_lorebooks !== false && typeof stContext.getWorldInfoPrompt === 'function') {
            try {
                // Формат как в script.js: строки «имя: сообщение», новые первыми.
                // isDryRun = true — только читаем, без событий и без сдвига таймеров у записей.
                const chatForWI = visibleChat
                    .slice(-depth)
                    .map(m => `${m.name}: ${m.mes}`)
                    .reverse();
                const wi = await stContext.getWorldInfoPrompt(chatForWI, stContext.maxContext, true);
                const worldInfoString = String(wi?.worldInfoString || '').trim();
                if (worldInfoString) {
                    contextParts.push(`LORE / WORLD INFO:\n${worldInfoString}`);
                }
            } catch (e) {
                console.warn('[NOVA] Не удалось собрать World Info', e);
            }
        }

        // 4. Авторские заметки — и общая для чата, и привязанная к персонажу
        if (settings.include_author_note !== false) {
            const notes = [];

            const chatNote = String(stContext.chatMetadata?.note_prompt || '').trim();
            if (chatNote) notes.push(chatNote);

            const charAvatar = stContext.characters?.[stContext.characterId]?.avatar;
            if (charAvatar) {
                const charaKey = charAvatar.replace(/\.[^/.]+$/, '');
                const charaNote = stContext.extensionSettings?.note?.chara?.find(n => n?.name === charaKey);
                const charaPrompt = String(charaNote?.prompt || '').trim();
                if (charaPrompt && !notes.includes(charaPrompt)) notes.push(charaPrompt);
            }

            if (notes.length) {
                contextParts.push(`AUTHOR'S NOTE (the author's directions for the current scene — follow them):\n${notes.join('\n\n')}`);
            }
        }

        // 5. Recent Chat History
        const recent = visibleChat.slice(-depth)
            .map(m => ({ name: m.name, mes: thread ? withoutMirrored(m, thread.messages) : m.mes }))
            .filter(m => m.mes)
            .map(m => `${m.name}: ${m.mes}`).join('\n');
        contextParts.push(`CHAT HISTORY (last ${depth} messages):\n${recent || "No messages in the chat yet."}`);

        return contextParts.join('\n\n---\n\n');
    }

    /**
     * Единственная точка правды по видимости плавающих кнопок ленты.
     * Раньше их дёргали и переключение вкладок, и renderFeed — а renderFeed
     * вызывается откуда угодно (синхронизация, приход ЛС, сохранение ленты),
     * и кнопки всплывали поверх «Памяти» и остальных вкладок.
     */
    function updateFeedFabs() {
        const $fabs = $('#nova-feed-fabs');
        // stop(true, true) добивает предыдущую анимацию: без него быстрые
        // переключения вкладок оставляли кнопки залипшими на полпути
        $fabs.stop(true, true);
        if ($('#nova-view-feed').hasClass('active') && !feedSelectMode) {
            $fabs.fadeIn(200);
        } else {
            $fabs.fadeOut(200);
        }
    }

    /** Копия ленты, лички и отношений из другого чата; тот чат не меняется. */
    function takeFeedFrom(sourceId) {
        const store = SillyTavern.getContext().extensionSettings.NOVA;
        const source = store.chatFeeds?.[sourceId];
        if (!source || feedPosts.length) return;
        const chatId = getCurrentChatId();
        // Своя переписка этого чата важнее; пришедшее из текста ролевой вернёт сверка
        const ownDms = dmThreads.some(thread => (thread.messages || []).some(m => !m.chat));
        store.chatFeeds[chatId] = {
            ...structuredClone(source),
            ...(ownDms ? { dmThreads: store.chatFeeds[chatId]?.dmThreads || [], smsHidden } : {}),
            ...(stories.length ? { stories } : {}),
        };
        const relationships = store.relationshipsByChat?.[sourceId];
        if (relationships && !getRelationshipSettings().tracked.length) store.relationshipsByChat[chatId] = structuredClone(relationships);
        loadFeed({ reload: true });
        saveFeed();
        chatBridge.scheduleSync(false);
        renderFeed();
        updateUnreadBadge();
        updateRelationshipBadge();
    }

    // Кружки, просмотр и «Новая сторис» (lib/stories-view.js) — создаётся вместе с панелью
    let storiesView = null;

    const getUser = () => getActiveProfiles().find(p => p.isUser) || { name: SillyTavern.getContext().name1 || t('Вы'), handle: '@user', color: '#1da1f2' };

    function renderStories() {
        storiesView?.renderTray(document.getElementById('nova-feed-container'));
    }

    function setupStories() {
        const person = p => getActiveProfiles().find(a => normHandle(a.handle) === normHandle(p.handle)) || p;
        const getStory = id => stories.find(s => s.id === id);
        const drawing = new Map();
        const drawStory = async id => {
            const { imagePrompt, image_opts } = getStory(id);
            const startedIn = loadedFeedChatId;
            const uploaded = await uploadNovaImageWithThumbnail(await drawShot(imagePrompt, image_opts));
            // Пока рисовалось, сторис удалили или открыли другой чат
            const story = loadedFeedChatId === startedIn ? getStory(id) : null;
            if (!story) return releaseNovaImages(uploaded);
            story.image = uploaded.image;
            story.thumbnail = uploaded.thumbnail;
            // В личке могла ждать отметка в этой сторис — теперь у неё есть картинка
            const refs = dmThreads.flatMap(th => (th.messages || []).map(m => m.storyMention || m.storyReply)).filter(ref => ref?.id === id);
            refs.forEach(ref => { ref.thumbnail = story.thumbnail || story.image; });
            saveFeed();
            const open = dmThreads.find(th => th.messages === openDMMessages);
            if (refs.length && open && isViewingThread(open)) openSingleDM(open);
        };

        storiesView = createStoriesView({
            t, getStory,
            host: document.getElementById('nova-panel-container'),
            getGroups: () => groupStories(stories, rpClock, getUser()),
            age: story => describePostAge(story),
            avatar: (p, size) => renderThreadAvatar(person(p), size),
            emoji: e => reactionEmoji(e),
            userHandle: () => getUser().handle,
            people: () => getActiveProfiles().filter(p => !p.isUser),
            canDraw: () => !!getActiveImageProfile(),
            // Закрыли и открыли снова — ждём ту же картинку, а не рисуем вторую
            draw: (id) => {
                if (!drawing.has(id)) drawing.set(id, drawStory(id).finally(() => drawing.delete(id)));
                return drawing.get(id);
            },
            onSeen: story => { story.seen = true; saveFeed(); renderStories(); },
            onReply: replyToStory,
            onDelete: (story) => {
                stories = stories.filter(s => s.id !== story.id);
                saveFeed();
                releaseNovaImages(story);
                renderStories();
            },
            onViewer: viewer => (viewer.replied ? openDMWith(person(viewer)) : openPublicProfile(person(viewer))),
            menu: showItemActionMenu,
            confirm: novaConfirm,
            readImage: file => compressImageFile(file),
            askPrompt: () => novaPrompt(t('Что нарисовать?'), t('Опишите фото'), 'text', true),
            drawImage: prompt => drawShot(prompt, { aspect_ratio: STORY_ASPECT }),
            makeRepost: repostRef,
            publish: async ({ text, bg, friends, image, prompt, repost, mentions }) => {
                const startedIn = loadedFeedChatId;
                const photo = image ? await uploadNovaImageWithThumbnail(image) : null;
                if (loadedFeedChatId !== startedIn) {
                    releaseNovaImages(photo);
                    throw new Error(t('чат сменился, сторис не добавлена'));
                }
                const user = getUser();
                stories.push({
                    id: newStoryId(), handle: user.handle, name: user.name, avatar: user.avatar || '', color: user.color,
                    text, bg, rpMinutes: rpClock,
                    ...(friends ? { friends: true } : {}),
                    ...(repost ? { repost } : {}),
                    ...(mentions.length ? { mentions } : {}),
                    ...(photo ? { image: photo.image, thumbnail: photo.thumbnail } : {}),
                    ...(photo && prompt ? { imagePrompt: prompt, image_opts: { aspect_ratio: STORY_ASPECT } } : {}),
                    ...(photo && !prompt ? { userPhoto: true } : {}),
                });
                saveFeed();
                renderStories();
            },
            onError: message => toastr.error(message, 'NOVA'),
        });
        renderStories();
    }

    /** Сообщение от персонажа по поводу сторис: переписка поднимается наверх. */
    function receiveStoryDM(author, fields, toast) {
        let thread = dmThreads.find(th => !th.isGroup && normHandle(th.handle) === normHandle(author.handle));
        dmThreads = dmThreads.filter(th => th !== thread);
        thread ??= { name: author.name, handle: author.handle, avatar: author.avatar, color: author.color, unread: 0, messages: [] };
        dmThreads.unshift(thread);
        thread.messages.push({
            text: '', ...fields,
            sender: 'npc', sender_name: author.name, sender_handle: author.handle,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
        thread.unread += 1;
        toastr.success(`${author.name}: ${toast}`);
        updateUnreadBadge();
    }

    /** Ответ или реакция на сторис уходит автору в личку. */
    function replyToStory(story, text) {
        openDMWith(getActiveProfiles().find(p => normHandle(p.handle) === normHandle(story.handle)) || story);
        const index = dmThreads.findIndex(th => !th.isGroup && normHandle(th.handle) === normHandle(story.handle));
        if (index === -1) return;
        dmThreads[index].messages.push({
            text, storyReply: storyRef(story), sender: 'user',
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
        saveFeed();
        openSingleDM(index);
        generateDMResponse(index);
    }

    /** Живые сторис игрока для промпта ленты — и его новые фото, которые модель ещё не видела. */
    async function collectOwnStories(userHandle, firstImage) {
        const own = stories.filter(s => isStoryAlive(s, rpClock) && normHandle(s.handle) === normHandle(userHandle));
        const images = [];
        const notes = [];
        for (const story of own) {
            // Фото показываем один раз: дальше его заменяет описание от модели
            const dataUrl = story.userPhoto && !story.imagePrompt && !story.photoShown && images.length < 3 ? await readPostPhoto(story.image) : '';
            if (dataUrl) {
                images.push(dataUrl);
                story.photoShown = true;
            }
            notes.push({
                what: describeStory(story, NovaPrompts.rp().chat),
                friends: !!story.friends,
                tagged: !!story.mentions?.length,
                seenBy: (story.viewers || []).map(v => `${v.handle}${v.replied ? ' (answered)' : ''}`).join(', '),
                photoNote: dataUrl ? `[its photo is image #${firstImage + images.length} attached to this request]` : '',
            });
        }
        return { own, images, notes };
    }

    function renderFeed() {
        syncSummaryMarkers();
        const $container = $('#nova-feed-container');
        $container.empty();

        $('#nova-panel-container').toggleClass('nova-selecting', feedSelectMode);
        if (feedSelectMode) {
            $('#nova-feed-cancel-select-btn').show();
            $('#nova-feed-confirm-delete-btn').show().text(`${t('Удалить')} (${selectedFeedPosts.size})`);
        } else {
            $('#nova-feed-cancel-select-btn').hide();
            $('#nova-feed-confirm-delete-btn').hide();
        }
        updateFeedFabs();
        renderStories();
        syncOpenPostIndex();
        if (isFeedGenerating()) showFeedLoader();

        if (feedPosts.length === 0) {
            const siblings = findSiblingFeeds(SillyTavern.getContext().extensionSettings?.NOVA?.chatFeeds, getCurrentChatId(), SillyTavern.getContext().name2);
            $container.append(`<div class="nova-feed-empty"><div>${t('Лента ожидает постов...')}${siblings.length ? `<button type="button" class="nova-pill" id="nova-feed-take">${t('Взять из другого чата')}</button>` : ''}</div></div>`);
            $('#nova-feed-take').on('click', function() {
                showItemActionMenu(siblings.map(s => ({
                    icon: 'fa-clone',
                    label: `${s.label} · ${pluralUi(s.posts, { ru: ['пост', 'поста', 'постов'], en: ['post', 'posts'] })}`,
                    onClick: () => takeFeedFrom(s.chatId),
                })), this);
            });
            return;
        }

        const activeProfiles = getActiveProfiles();
        const userProfile = activeProfiles.find(ap => ap.isUser);

        const patchProfile = (item) => {
            if (userProfile && item.handle && item.handle.toLowerCase() === userProfile.handle.toLowerCase()) {
                item.avatar = userProfile.avatar;
                item.name = userProfile.name;
            }
        };

        feedPosts.forEach(post => {
            patchProfile(post);
            if (post.replies) {
                const patchReplies = (replies) => {
                    replies.forEach(r => {
                        patchProfile(r);
                        if (r.replies) patchReplies(r.replies);
                    });
                };
                patchReplies(post.replies);
            }
        });

        feedPosts.forEach((post, index) => {
            const avatarHtml = post.avatar 
                ? `<img src="${escapeHtml(post.avatar)}" class="nova-profile-avatar nova-clickable-profile" data-handle="${escapeHtml(post.handle)}">` 
                : `<div class="nova-profile-avatar nova-clickable-profile" data-handle="${escapeHtml(post.handle)}" style="${letterStyle(post.color, '#333')} font-weight: bold; font-size: 18px;">${escapeHtml((post.name || '?').charAt(0).toUpperCase())}</div>`;
            
            const repliesCount = countRepliesDeep(post.replies);

            const checkboxHtml = feedSelectMode 
                ? `<div style="display: flex; align-items: center; justify-content: center; width: 48px;"><input type="checkbox" class="nova-feed-checkbox" data-index="${index}" ${selectedFeedPosts.has(index) ? 'checked' : ''} style="width: 20px; height: 20px; cursor: pointer;"></div>`
                : '';

            $container.append(renderContextMarkers(post));
            
            const html = `
                <div class="nova-post nova-feed-post nova-long-pressable" data-item-type="post" data-index="${index}" style="cursor: pointer; transition: background 0.2s; ${feedSelectMode ? 'padding-left: 0;' : ''}">
                    ${checkboxHtml}
                    ${avatarHtml}
                    <div class="nova-post-content">
                        <div class="nova-post-header">
                            <div class="nova-post-name nova-clickable-profile" data-handle="${escapeHtml(post.handle)}">${escapeHtml(post.name)}</div>
                            <div class="nova-post-handle nova-clickable-profile" data-handle="${escapeHtml(post.handle)}">${escapeHtml(post.handle)}</div>
                            <div class="nova-post-time">· ${describePostAge(post)}</div>
                        </div>
                        <div class="nova-post-text">${formatPostText(post.text)}</div>
                        ${renderPoll(post)}
                        ${renderAttachedImage({...post, type: 'post', feedIndex: index})}
                        ${renderMusicShare(post)}
                        <div class="nova-post-stats">
                            <span title="${t('Ответы')}"><i class="fa-regular fa-comment"></i> ${repliesCount}</span>
                            <span title="${t('Репосты')}"><i class="fa-solid fa-retweet"></i> ${safeCount(post.retweets)}</span>
                            <span title="${t('Лайки')}"><i class="fa-regular fa-heart"></i> ${safeCount(post.likes)}</span>
                        </div>
                    </div>
                </div>
            `;
            $container.append(html);
        });

        $('.nova-feed-post').on('click', function(e) {
            if (feedSelectMode) {
                const idx = $(this).data('index');
                if (e.target.type !== 'checkbox') {
                    const $cb = $(this).find('.nova-feed-checkbox');
                    $cb.prop('checked', !$cb.prop('checked')).trigger('change');
                }
            } else if (!$(e.target).closest(POST_OWN_CLICKS).length) {
                openSinglePost($(this).data('index'));
            }
        });

        let lastCheckedFeedIndex = null;
        $('.nova-feed-checkbox').on('change', function() {
            const currentIndex = $(this).data('index');
            
            if (this.checked) {
                if (lastCheckedFeedIndex !== null && lastCheckedFeedIndex !== currentIndex) {
                    const minIdx = Math.min(lastCheckedFeedIndex, currentIndex);
                    const maxIdx = Math.max(lastCheckedFeedIndex, currentIndex);
                    
                    $('.nova-feed-checkbox').each(function() {
                        const idx = $(this).data('index');
                        if (idx >= minIdx && idx <= maxIdx) {
                            $(this).prop('checked', true);
                            selectedFeedPosts.add(idx);
                        }
                    });
                } else {
                    selectedFeedPosts.add(currentIndex);
                }
                lastCheckedFeedIndex = currentIndex;
            } else {
                lastCheckedFeedIndex = null;
                selectedFeedPosts.delete(currentIndex);
            }
            $('#nova-feed-confirm-delete-btn').text(`${t('Удалить')} (${selectedFeedPosts.size})`);
        });
    }

    const isViewingPost = post => currentSinglePost === post && $('#nova-view-single-post').hasClass('active');

    /** Лента сдвинулась — номера в разметке открытого поста указывали бы на чужой. */
    function syncOpenPostIndex() {
        if (!currentSinglePost) return;
        const index = feedPosts.indexOf(currentSinglePost);
        if (index === -1) return;
        for (const name of ['index', 'top-index', 'findex']) {
            $('#nova-view-single-post').find(`[data-${name}]`).attr(`data-${name}`, index).data(name, index);
        }
    }

    /** @param {boolean} [opts.front] false — только обновить, не поднимая поверх остального */
    function openSinglePost(index, { front = true } = {}) {
        const post = feedPosts[index];
        if (!post) return;

        // Открытие ДРУГОГО поста сбрасывает выбор — иначе плашка «Удалить (3)»
        // могла бы выжить из прошлого треда и удалить не то
        if (currentSinglePost !== post) {
            replySelectMode = false;
            selectedReplyKeys.clear();
        }
        currentSinglePost = post;

        if (replySelectMode) {
            $('#nova-reply-cancel-select-btn').show();
            $('#nova-reply-confirm-delete-btn').show().text(`${t('Удалить')} (${selectedReplyKeys.size})`);
            $('#nova-reply-select-mode-btn').hide();
        } else {
            $('#nova-reply-cancel-select-btn').hide();
            $('#nova-reply-confirm-delete-btn').hide();
            $('#nova-reply-select-mode-btn').show();
        }

        const avatarHtml = post.avatar
            ? `<img src="${escapeHtml(post.avatar)}" class="nova-profile-avatar nova-clickable-profile" data-handle="${escapeHtml(post.handle)}">` 
            : `<div class="nova-profile-avatar nova-clickable-profile" data-handle="${escapeHtml(post.handle)}" style="${letterStyle(post.color, '#333')} font-weight: bold; font-size: 18px;">${escapeHtml((post.name || '?').charAt(0).toUpperCase())}</div>`;
        
        const repliesCount = countRepliesDeep(post.replies);
        if (!post.replies) post.replies = [];
        const postForPrompt = `${post.text || ''}${describePostExtras(post)}`.trim();
        let replyTarget = { handle: post.handle, text: postForPrompt, targetArray: post.replies };

        const mainHtml = `
            <div class="nova-post nova-long-pressable" data-item-type="main-post" data-index="${index}" style="border: none; flex-direction: column; gap: 12px; padding: 16px; padding-bottom: 0;">
                <div style="display: flex; align-items: center; gap: 12px;">
                    ${avatarHtml.replace('class="nova-profile-avatar"', 'class="nova-profile-avatar" style="width: 48px; height: 48px; min-width: 48px; font-size: 24px;"')}
                    <div style="display: flex; flex-direction: column;">
                        <span class="nova-clickable-profile" data-handle="${escapeHtml(post.handle)}" style="font-weight: 800; font-size: 16px; color: var(--nova-text);">${escapeHtml(post.name)}</span>
                        <span class="nova-clickable-profile" data-handle="${escapeHtml(post.handle)}" style="color: var(--nova-text-muted); font-size: 15px;">${escapeHtml(post.handle)}</span>
                    </div>
                </div>
                ${post.text ? `<div class="nova-post-text" style="font-size: 18px; line-height: 1.5; margin: 4px 0;">${formatPostText(post.text)}</div>` : ''}
                ${renderPoll(post)}
                ${renderAttachedImage({...post, type: 'post', feedIndex: index})}
                ${renderMusicShare(post)}
                <div class="nova-post-stats" style="display: flex; gap: 20px; padding: 16px 0; margin: 0; font-size: 15px; color: var(--nova-text-muted); border-top: 1px solid var(--nova-border);">
                    <span title="${t('Ответить')}" class="nova-action-reply" data-handle="${escapeHtml(post.handle)}" data-text="${escapeHtml(post.text)}" style="display: flex; align-items: center; gap: 6px; cursor: pointer;"><i class="fa-regular fa-comment"></i> <b style="color: var(--nova-text);">${repliesCount}</b></span>
                    <span title="${t('Ретвиты')}" style="display: flex; align-items: center; gap: 6px;"><i class="fa-solid fa-retweet"></i> <b style="color: var(--nova-text);">${safeCount(post.retweets)}</b></span>
                    <span title="${t('Лайки')}" style="display: flex; align-items: center; gap: 6px;"><i class="fa-regular fa-heart"></i> <b style="color: var(--nova-text);">${safeCount(post.likes)}</b></span>
                </div>
            </div>
        `;
        $('#nova-single-post-main').html(mainHtml);

        const $repliesContainer = $('#nova-single-post-replies');
        $repliesContainer.empty();

        function renderRepliesList(repliesArray, $container, isNested = false, parentPath = []) {
            if (!repliesArray || repliesArray.length === 0) return;
            
            repliesArray.forEach((reply, i) => {
                const currentPath = [...parentPath, i];
                if (!reply.replies) reply.replies = [];
                const rAvatarHtml = reply.avatar 
                    ? `<img src="${escapeHtml(reply.avatar)}" class="nova-profile-avatar nova-clickable-profile" data-handle="${escapeHtml(reply.handle)}" style="width: 32px; height: 32px; min-width: 32px;">` 
                    : `<div class="nova-profile-avatar nova-clickable-profile" data-handle="${escapeHtml(reply.handle)}" style="width: 32px; height: 32px; min-width: 32px; ${letterStyle(reply.color, '#333')} font-weight: bold; font-size: 14px;">${escapeHtml((reply.name || '?').charAt(0).toUpperCase())}</div>`;
                
                const hasReplies = reply.replies && reply.replies.length > 0;
                const replyKey = currentPath.join(',');
                const checkboxHtml = replySelectMode
                    ? `<div style="display: flex; align-items: center; justify-content: center; width: 24px; flex-shrink: 0;"><input type="checkbox" class="nova-reply-checkbox" data-key="${replyKey}" ${selectedReplyKeys.has(replyKey) ? 'checked' : ''} style="width: 18px; height: 18px; cursor: pointer;"></div>`
                    : '';
                const $replyHtml = $(`
                    <div class="nova-reply-wrapper nova-long-pressable" data-item-type="reply" data-top-index="${index}" data-reply-path="${currentPath.join(',')}" style="position: relative; ${isNested ? 'padding-top: 12px;' : 'padding: 12px 16px; border-bottom: 1px solid var(--nova-border);'}">
                        ${!isNested && hasReplies ? `<div style="position: absolute; top: 44px; bottom: 32px; left: 31px; width: 2px; background: var(--nova-border); z-index: 0;"></div>` : ''}
                        <div class="nova-reply-main" style="display: flex; gap: 12px; position: relative; z-index: 1;">
                            ${checkboxHtml}
                            <div class="nova-reply-avatar-col" style="width: 32px; flex-shrink: 0;">
                                ${rAvatarHtml}
                            </div>
                            <div class="nova-reply-content" style="flex: 1; font-size: 14px;">
                                <div class="nova-reply-header" style="display: flex; align-items: baseline; gap: 6px;">
                                    <span class="nova-clickable-profile" data-handle="${escapeHtml(reply.handle)}" style="font-weight: bold; color: var(--nova-text);">${escapeHtml(reply.name)}</span>
                                    <span class="nova-clickable-profile" data-handle="${escapeHtml(reply.handle)}" style="color: var(--nova-text-muted); font-size: 13px;">${escapeHtml(reply.handle)}</span>
                                </div>
                                <div class="nova-reply-text" style="color: var(--nova-text); margin-top: 4px;">${formatPostText(reply.text)}</div>
                                ${renderAttachedImage({...reply, type: 'reply', feedIndex: index, replyPath: currentPath.join(',')})}
                                ${renderMusicShare(reply)}
                                <div class="nova-reply-actions" style="margin-top: 8px; display: flex; gap: 16px; color: var(--nova-text-muted);">
                                    <span class="nova-action-reply-to-comment" style="cursor: pointer; display: flex; align-items: center; gap: 6px;"><i class="fa-solid fa-reply"></i> ${t('Ответить')}</span>
                                    ${hasReplies ? `<span class="nova-action-toggle-thread" style="cursor: pointer; display: flex; align-items: center; gap: 6px;"><i class="fa-solid fa-chevron-up"></i> ${t('Свернуть')}</span>` : ''}
                                </div>
                            </div>
                        </div>
                        <div class="nova-reply-thread-container" style="${isNested ? '' : 'margin-top: 0;'}"></div>
                    </div>
                `);

                $replyHtml.find('.nova-action-reply-to-comment').on('click', function(e) {
                    e.stopPropagation();
                    replyTarget = {
                        handle: reply.handle,
                        text: reply.text,
                        targetArray: reply.replies
                    };
                    $('#nova-single-post-reply-input').attr('placeholder', `${t('Ответить')} ${replyTarget.handle}...`).focus();
                });

                // В режиме выбора тап по телу ответа переключает его чекбокс — как
                // у постов в основной ленте. Вне режима выбора клик ничего не делает.
                $replyHtml.find('.nova-reply-main').on('click', function(e) {
                    if (!replySelectMode) return;
                    if ($(e.target).closest('.nova-action-reply-to-comment, .nova-action-toggle-thread, .nova-clickable-profile').length) return;
                    if (e.target.type === 'checkbox') return;
                    const $cb = $(this).find('.nova-reply-checkbox');
                    $cb.prop('checked', !$cb.prop('checked')).trigger('change');
                });

                $replyHtml.find('.nova-reply-checkbox').on('change', function() {
                    const key = String($(this).attr('data-key') || '');
                    if (this.checked) selectedReplyKeys.add(key);
                    else selectedReplyKeys.delete(key);
                    $('#nova-reply-confirm-delete-btn').text(`${t('Удалить')} (${selectedReplyKeys.size})`);
                });

                $replyHtml.find('.nova-action-toggle-thread').on('click', function(e) {
                    e.stopPropagation();
                    const $container = $replyHtml.find('.nova-reply-thread-container').first();
                    const $text = $(this);
                    $container.slideToggle(200, function() {
                        if ($container.is(':visible')) {
                            $text.html(`<i class="fa-solid fa-chevron-up"></i> ${t('Свернуть')}`);
                        } else {
                            $text.html(`<i class="fa-solid fa-chevron-down"></i> ${t('Развернуть')}`);
                        }
                    });
                });

                if (reply.replies && reply.replies.length > 0) {
                    const $threadContainer = $replyHtml.find('.nova-reply-thread-container');
                    $threadContainer.addClass('nova-reply-thread');
                    // Путь обязателен: без него вложенные ответы считали себя веткой первого
                    // уровня, и удаление сносило чужой тред с тем же индексом
                    renderRepliesList(reply.replies, $threadContainer, true, currentPath);
                }

                $container.append($replyHtml);
            });
        }

        if (repliesCount === 0) {
            $repliesContainer.append(`<div style="padding: 32px; text-align: center; color: var(--nova-text-muted);">${t('Здесь пока нет ответов. Будьте первыми!')}</div>`);
        } else {
            renderRepliesList(post.replies, $repliesContainer);
        }

        $('.nova-action-reply').on('click', function() {
            if (!post.replies) post.replies = [];
            replyTarget = {
                handle: post.handle,
                text: postForPrompt,
                targetArray: post.replies
            };
            $('#nova-single-post-reply-input').attr('placeholder', `${t('Ответить')} ${replyTarget.handle}...`).focus();
        });

        $('#nova-single-post-reply-btn').off('click').on('click', async () => {
            const text = $('#nova-single-post-reply-input').val().trim();
            if (!text) return;
            
            if (!replyTarget.targetArray) replyTarget.targetArray = [];
            
            const stContext = SillyTavern.getContext();
            const activeProfiles = getActiveProfiles();
            const userProfile = activeProfiles.find(ap => ap.isUser) || { name: stContext.name1 || t('Вы'), handle: '@user', avatar: currentPersonaAvatarId() ? `/User Avatars/${currentPersonaAvatarId()}` : '', color: '#1da1f2' };
            
            // Держим ссылку на реплай юзера: ответы ИИ должны стать ЕГО веткой
            const userReply = {
                name: userProfile.name,
                handle: userProfile.handle,
                text: text,
                avatar: userProfile.avatar,
                color: userProfile.color || 'var(--nova-accent)',
                replies: []
            };
            replyTarget.targetArray.push(userReply);
            
            saveFeed();
            $('#nova-single-post-reply-input').val('');
            openSinglePost(feedPosts.indexOf(post));
            renderFeed();

            const $loader = $(`<div class="nova-reply"><div class="nova-typing-dots"><div class="nova-typing-dot"></div><div class="nova-typing-dot"></div><div class="nova-typing-dot"></div></div></div>`);
            $('#nova-single-post-replies').append($loader);

            const hold = holdFeed();
            // Ушли с поста — ответ ляжет в ветку молча
            const refresh = () => {
                if (!hold.isOpen()) return;
                if (isViewingPost(post)) openSinglePost(feedPosts.indexOf(post), { front: false });
                renderFeed();
            };
            const target = replyTarget;
            try {
                const chatContext = await getChatContext();
                const profilesInfo = activeProfiles.map(p => promptProfileLine(p, { bullet: true })).join('\n');
                
                // Весь этот батч — реакции НА конкретный реплай юзера в треде, не обычная
                // лента вперемешку с чужими темами: строгий фильтр релевантности тут не нужен
                const prompt = NovaPrompts.generateFeedReply(profilesInfo, chatContext, replyTarget.text, text, replyTarget.handle, userProfile.handle, buildRelationshipInstruction(userProfile.handle, 'feed-reaction') + buildMusicInstruction() + buildFeedFreshness(userProfile.handle, 'feed-reaction', post.replies));
                let result = await callAI(prompt);
                let parsed = parseJSONFromText(result);
                if (parsed && Array.isArray(parsed.posts) && parsed.posts.length > 0) {
                    // Один и тот же маппинг для всех уровней вложенности
                    const mappedPosts = mapRepliesRecursive(parsed.posts, activeProfiles).filter(p => p.text);
                    if (mappedPosts.length === 0) throw new Error("В ответе ИИ нет текста");

                    // Тег симпатии — тем же проходом, что и у обычной ленты/ЛС. Раньше эта
                    // ветка вообще не вызывала absorbRelationshipTag, и ответы в тредах
                    // никогда не двигали симпатию, даже если модель честно прислала тег
                    const flatReplies = [];
                    const collectReplies = list => (list || []).forEach(p => {
                        flatReplies.push(p);
                        if (p.replies) collectReplies(p.replies);
                    });
                    collectReplies(mappedPosts);
                    flatReplies.forEach(r => absorbRelationshipTag(r, hold.chatId));
                    flatReplies.forEach(absorbMusicTag);

                    // Всё сгенерированное — ветка ПОД реплаем юзера. Раньше первый ответ
                    // становился его соседом, а остальные уезжали в корень поста, из-за чего
                    // ветка выглядела как разговор с первым отвечающим, а не с юзером.
                    userReply.replies.push(...mappedPosts);

                    hold.save();
                    refresh();
                }
            } catch (e) {
                console.error(e);
                toastr.error(t("Ошибка при генерации ответа:") + " " + describeApiError(e));
                // Возвращаем текст в поле, если оно ещё перед глазами и свободно; иначе ответ остаётся в ветке
                const $input = $('#nova-single-post-reply-input');
                if (hold.isOpen() && isViewingPost(post) && !$input.val().trim()) {
                    const failedIdx = target.targetArray.indexOf(userReply);
                    if (failedIdx !== -1) target.targetArray.splice(failedIdx, 1);
                    $input.val(text);
                }
                hold.save();
                refresh();
            } finally {
                hold.release();
                $loader.remove();
            }
        });

        const $replyAvatar = $('#nova-single-post-reply-avatar');
        if ($replyAvatar.length) {
            const stContext = SillyTavern.getContext();
            const activeProfiles = getActiveProfiles();
            const userProfile = activeProfiles.find(ap => ap.isUser) || { name: stContext.name1 || t('Вы'), color: '#1da1f2' };
            if (userProfile.avatar) {
                $replyAvatar.replaceWith(`<img id="nova-single-post-reply-avatar" src="${escapeHtml(userProfile.avatar)}" class="nova-profile-avatar" style="width: 32px; height: 32px; min-width: 32px; border-radius: 50%; object-fit: cover;">`);
            } else {
                $replyAvatar.replaceWith(`<div id="nova-single-post-reply-avatar" class="nova-profile-avatar" style="width: 32px; height: 32px; min-width: 32px; ${letterStyle(userProfile.color, '#1da1f2')} display: flex; align-items: center; justify-content: center; font-size: 14px; font-weight: bold; border-radius: 50%;">${escapeHtml((userProfile.name || '?').charAt(0).toUpperCase())}</div>`);
            }
        }

        if (front) bringOverlayToFront(document.getElementById('nova-view-single-post'));
        $('#nova-view-single-post').addClass('active');
    }

    /**
     * Тред и профиль открываются друг из друга, а z-index у них фиксированный —
     * профиль, открытый из треда, оказывался под ним. Открытый последним кладём
     * поверх уже открытых экранов панели.
     */
    function bringOverlayToFront(el) {
        if (!el) return;
        // Свой z-index из разметки запоминаем один раз и каждый раз начинаем с него
        if (el.dataset.novaBaseZ === undefined) el.dataset.novaBaseZ = el.style.zIndex || '';
        el.style.zIndex = el.dataset.novaBaseZ;
        const own = parseInt(getComputedStyle(el).zIndex, 10) || 0;
        const top = [...document.querySelectorAll('#nova-panel-container > .nova-folder-overlay.active')]
            .filter(other => other !== el)
            .reduce((max, other) => Math.max(max, parseInt(getComputedStyle(other).zIndex, 10) || 0), 0);
        if (top >= own) el.style.zIndex = String(top + 1);
    }

    function updateUnreadBadge() {
        const totalUnread = dmThreads.reduce((sum, t) => sum + (t.unread || 0), 0);
        const $tab = $('.nova-nav-btn[data-target="dms"]');
        let $badge = $tab.find('.nova-unread-badge');
        
        if (totalUnread > 0) {
            if ($badge.length === 0) {
                $tab.append(`<div class="nova-unread-badge" style="position: absolute; top: -4px; right: -4px; background: var(--nova-accent); color: white; border-radius: 50%; min-width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: bold; padding: 0 4px; pointer-events: none;">${totalUnread}</div>`);
            } else {
                $badge.text(totalUnread);
            }
        } else {
            $badge.remove();
        }
    }

    /** Тот же бейдж, что у непрочитанных ЛС, но на иконке «Отношения» — вместо тостов на каждую смену статуса. */
    function updateRelationshipBadge() {
        const count = getRelationshipSettings().unreadCount || 0;
        const $tab = $('.nova-nav-btn[data-target="relationships"]');
        let $badge = $tab.find('.nova-unread-badge');

        if (count > 0) {
            if ($badge.length === 0) {
                $tab.append(`<div class="nova-unread-badge" style="position: absolute; top: -4px; right: -4px; background: var(--nova-accent); color: white; border-radius: 50%; min-width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: bold; padding: 0 4px; pointer-events: none;">${count}</div>`);
            } else {
                $badge.text(count);
            }
        } else {
            $badge.remove();
        }
    }

    /** Открывает переписку с профилем; если её нет — заводит пустую. */
    function openDMWith(profile) {
        let index = dmThreads.findIndex(th => !th.isGroup && normHandle(th.handle) === normHandle(profile.handle));
        if (index === -1) {
            dmThreads.unshift({ isGroup: false, name: profile.name, handle: profile.handle, avatar: profile.avatar, color: profile.color, unread: 0, messages: [] });
            index = 0;
            saveFeed();
            renderDMs();
        }
        openSingleDM(index);
    }

    function renderDMs() {
        refreshThreadProfiles();
        const $container = $('#nova-view-dms');
        $container.empty();
        $container.append('<div id="nova-dms-list"></div>');

        $('#nova-new-dm-btn').off('click').on('click', () => {
            const $listContainer = $('#nova-new-dm-profiles-list');
            $listContainer.empty();
            $('#nova-new-dm-group-details').hide();
            $('#nova-new-group-name').val('');
            $('#nova-new-dm-create-group-btn').removeClass('active');
            
            const activeProfiles = getActiveProfiles().filter(p => !p.isUser);
            if (activeProfiles.length === 0) {
                $listContainer.append(`<div style="color: var(--nova-text-muted); text-align: center; padding: 20px;">${t('Нет доступных персонажей.')}</div>`);
            } else {
                activeProfiles.forEach(p => {
                    const phtml = `
                        <div class="nova-row nova-new-dm-profile-card" role="button" tabindex="0" data-handle="${escapeHtml(p.handle)}">
                            <input type="checkbox" class="nova-new-group-checkbox" value="${escapeHtml(p.handle)}" style="display:none;">
                            ${renderThreadAvatar(p, 40)}
                            <span class="nova-row-main">
                                <span class="nova-row-title">${escapeHtml(p.name)}</span>
                                <span class="nova-row-sub">${escapeHtml(p.handle)}</span>
                            </span>
                        </div>
                    `;
                    $listContainer.append(phtml);
                });
            }

            let isGroupMode = false;
            let newGroupAvatar = null; // data URL до создания, грузим на сервер только при подтверждении

            const resetNewGroupAvatar = () => {
                newGroupAvatar = null;
                $('#nova-new-group-avatar').html('<i class="fa-solid fa-camera"></i>').css('background-image', 'none');
            };
            resetNewGroupAvatar();

            $('#nova-new-group-avatar').off('click').on('click', () => $('#nova-new-group-avatar-input').trigger('click'));
            $('#nova-new-group-avatar-input').off('change').on('change', async function() {
                const file = this.files?.[0];
                this.value = '';
                if (!file) return;
                try {
                    newGroupAvatar = await compressImageFile(file, 512);
                    $('#nova-new-group-avatar').empty().css({
                        'background-image': `url("${newGroupAvatar}")`,
                        'background-size': 'cover',
                        'background-position': 'center',
                        'border-style': 'solid',
                    });
                } catch (e) {
                    console.error('[NOVA] Не удалось подготовить аватар группы', e);
                    toastr.error(t('Не удалось обработать изображение:') + ' ' + errorText(e));
                }
            });

            $('#nova-new-dm-create-group-btn').off('click').on('click', function() {
                isGroupMode = !isGroupMode;
                if (isGroupMode) {
                    $('#nova-new-dm-group-details').slideDown();
                    $('.nova-new-group-checkbox').show().prop('checked', false);
                    $(this).addClass('active');
                } else {
                    $('#nova-new-dm-group-details').slideUp();
                    $('.nova-new-group-checkbox').hide().prop('checked', false);
                    $(this).removeClass('active');
                }
            });

            $('#nova-new-group-cancel').off('click').on('click', function() {
                isGroupMode = false;
                $('#nova-new-dm-group-details').slideUp();
                $('.nova-new-group-checkbox').hide().prop('checked', false);
                $('#nova-new-dm-create-group-btn').removeClass('active');
                resetNewGroupAvatar();
            });

            $('#nova-new-group-confirm').off('click').on('click', async function() {
                const groupName = $('#nova-new-group-name').val().trim();
                const selectedHandles = [];
                $('.nova-new-group-checkbox:checked').each(function() {
                    selectedHandles.push($(this).val());
                });

                if (selectedHandles.length < 2) {
                    toastr.warning(t('Выберите хотя бы двух участников.'));
                    return;
                }
                if (!groupName) {
                    toastr.warning(t('Введите название группы.'));
                    return;
                }

                const $confirm = $(this).prop('disabled', true);
                let avatarPath = null;
                if (newGroupAvatar) {
                    try {
                        avatarPath = await uploadNovaImage(newGroupAvatar);
                    } catch (e) {
                        console.error('[NOVA] Не удалось загрузить аватар группы', e);
                        toastr.warning(t('Группа создана без аватара: не удалось загрузить изображение.'));
                    }
                }
                $confirm.prop('disabled', false);

                $('#nova-view-new-dm-overlay').removeClass('active');

                const newThread = {
                    isGroup: true,
                    name: groupName,
                    handle: "@group_" + Math.random().toString(36).substr(2, 6),
                    avatar: avatarPath,
                    color: "#6c5ce7",
                    participants: selectedHandles,
                    unread: 0,
                    messages: []
                };
                resetNewGroupAvatar();
                dmThreads.unshift(newThread);
                saveFeed();
                renderDMs();
                openSingleDM(0);
            });
            
            $('.nova-new-dm-profile-card').off('click').on('click', function(e) {
                if (isGroupMode) {
                    if (!$(e.target).is('input[type="checkbox"]')) {
                        const $cb = $(this).find('input[type="checkbox"]');
                        $cb.prop('checked', !$cb.prop('checked'));
                    }
                    return;
                }

                const profile = activeProfiles.find(p => p.handle === $(this).data('handle'));
                if (!profile) return;
                $('#nova-view-new-dm-overlay').removeClass('active');
                openDMWith(profile);
            });
            
            $('#nova-view-new-dm-overlay').addClass('active');
        });

        const $list = $('#nova-dms-list');
        if (dmThreads.length === 0) {
            $list.append(`<div style="color: var(--nova-text-muted); text-align: center; padding: 40px;">${t('Нет новых сообщений.')}</div>`);
            updateUnreadBadge();
            return;
        }

        dmThreads.forEach((dm, index) => {
            const lastMsg = dm.messages.length > 0 ? dm.messages[dm.messages.length - 1] : { text: '', time: '' };
            const avatarHtml = renderThreadAvatar(dm, 48);

            const unreadBadge = dm.unread > 0 ? `<div style="background: var(--nova-accent); color: white; border-radius: 50%; min-width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: bold; padding: 0 6px;">${dm.unread}</div>` : '';

            const html = `
                <div class="nova-dm-card" data-index="${index}" style="display: flex; align-items: center; gap: 12px; padding: 12px 8px 12px 16px; border-bottom: 1px solid var(--nova-border); cursor: pointer; transition: background 0.2s; position: relative;">
                    ${avatarHtml}
                    <div style="flex: 1; overflow: hidden;">
                        <div style="display: flex; justify-content: space-between; align-items: baseline; gap: 8px;">
                            <div class="nova-truncate" style="font-weight: 700; font-size: 15px; flex-shrink: 1;">${escapeHtml(dm.name)} <span style="font-size: 13px; font-weight: normal; color: var(--nova-text-muted);">${describeThreadSubtitle(dm)}</span></div>
                            <div style="font-size: 12px; color: var(--nova-text-muted); flex-shrink: 0;">${lastMsg.time || ''}</div>
                        </div>
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 4px;">
                            <div class="nova-dm-text" style="color: var(--nova-text-muted); font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 80%;">
                                ${lastMsg.sender === 'user' ? `${t('Вы')}: ` : ''}${lastMsg.sticker ? `${t('Стикер')} «${escapeHtml(lastMsg.sticker.name)}»` : lastMsg.voice ? `<i class="fa-solid fa-microphone"></i> ${t('Голосовое')}` : lastMsg.storyMention ? t('Отметка в сторис') : escapeHtml(lastMsg.text)}
                            </div>
                            ${unreadBadge}
                        </div>
                    </div>
                    <button type="button" class="nova-row-btn nova-dm-card-menu" title="${t('Действия')}" aria-label="${t('Действия')}"><i class="fa-solid fa-ellipsis"></i></button>
                </div>
            `;
            $list.append(html);
        });

        $('.nova-dm-card').on('click', function(e) {
            const idx = $(this).data('index');
            const menuBtn = $(e.target).closest('.nova-dm-card-menu')[0];
            if (!menuBtn) {
                openSingleDM(idx);
                return;
            }
            showItemActionMenu([{
                icon: 'fa-trash-can', label: t('Удалить чат'), danger: true, onClick: () => {
                    novaConfirm(`${t('Вы уверены, что хотите удалить весь чат?')} ${t('Это действие необратимо.')}`, () => {
                        (dmThreads[idx]?.messages || []).forEach(revertRelationshipsDeep);
                        const [removed] = dmThreads.splice(idx, 1);
                        saveFeed();
                        releaseNovaImages(removed);
                        renderDMs();
                    });
                },
            }], menuBtn);
        });

        updateUnreadBadge();
    }
    
    // ─── Команды юзера в поле ввода ЛС ─────────────────────────────────────────
    // Юзер физически не может сам приложить сгенерированное фото или собрать
    // карточку трека/плейлиста — это либо настоящий вызов к картиночному
    // провайдеру, либо разметка, которую до сих пор строила только модель в
    // СВОИХ сообщениях. Команду разбираем ЛОКАЛЬНО, и само сообщение игрока тоже
    // собираем сами (buildUserCommandMessage) — так карточка гарантированно
    // выглядит как надо и появляется мгновенно. От модели тем же запросом нужны
    // только промпт для фото и реакция персонажа (userCommandInstructionBlock).
    //
    //   /фото <описание>
    //   /музыка <запрос>
    //   /плейлист "<название>" <трек1>, <трек2>, ...
    const NOVA_DM_COMMANDS = [
        { name: '/фото', icon: 'fa-camera', get hint() { return t('описание'); }, get desc() { return t('Отправить своё фото'); } },
        { name: '/музыка', icon: 'fa-music', get hint() { return t('исполнитель — трек'); }, get desc() { return t('Поделиться треком'); } },
        { name: '/плейлист', icon: 'fa-list', get hint() { return t('"название" трек1, трек2'); }, get desc() { return t('Собрать плейлист'); } },
    ];

    /**
     * Подсказка со списком команд. Показываем, пока набирают САМО имя команды
     * (в строке ещё нет пробела) — как только пошли аргументы, подсказка не нужна
     * и только закрывает переписку.
     */
    function renderDMCommandHints() {
        const $box = $('#nova-dm-command-hints');
        if (!$box.length) return;

        // Команда может быть не единственной строкой в поле — подпись до или после
        // неё идёт обычным текстом (см. обработчик отправки). Подсказку смотрим
        // только по ПОСЛЕДНЕЙ строке — той, что сейчас набирают.
        const matches = matchDMCommands(NOVA_DM_COMMANDS, $('#nova-single-dm-reply-input').val());
        if (!matches.length) return hideDMCommandHints();

        $box.html(matches.map(c => `
            <button type="button" class="nova-command-hint" data-command="${escapeHtml(c.name)}">
                <i class="fa-solid ${c.icon}"></i>
                <span class="nova-command-hint-body">
                    <span class="nova-command-hint-top">
                        <span class="nova-command-hint-name">${escapeHtml(c.name)}</span>
                        <span class="nova-command-hint-arg">${escapeHtml(c.hint)}</span>
                    </span>
                    <span class="nova-command-hint-desc">${escapeHtml(c.desc)}</span>
                </span>
            </button>
        `).join(''));
        // Именно flex, а не .show(): тот подставил бы display:block и поломал
        // колоночную раскладку, заданную для .nova-command-hints в CSS
        $box.css('display', 'flex');
    }

    function hideDMCommandHints() {
        $('#nova-dm-command-hints').css('display', 'none').empty();
    }

    // Делегированные — поле ввода переживает перерисовку переписки (openSingleDM)
    $(document).on('input.novaCmdHints', '#nova-single-dm-reply-input', renderDMCommandHints);
    $(document).on('click.novaCmdHints', '.nova-command-hint', function() {
        // Подставляем только в ПОСЛЕДНЮЮ строку — остальные (подпись до команды)
        // остаются как есть. Пробел сразу: дальше идут аргументы, и подсказка
        // сама скроется (см. regexp выше).
        const $input = $('#nova-single-dm-reply-input');
        const valueLines = String($input.val() || '').split('\n');
        valueLines[valueLines.length - 1] = `${$(this).data('command')} `;
        $input.val(valueLines.join('\n')).trigger('focus');
        hideDMCommandHints();
    });
    $(document).on('keydown.novaCmdHints', '#nova-single-dm-reply-input', function(e) {
        if (e.key === 'Escape') hideDMCommandHints();
    });

    /**
     * Готовое сообщение игрока по команде. Строим САМИ, а не просим у модели:
     * названия треков должны попасть в карточку ровно теми, что игрок ввёл, и
     * сообщение обязано появиться в переписке сразу, не дожидаясь ответа модели.
     *
     * У фото промпта пока нет — его пишет модель тем же запросом
     * (user_photo_prompt, см. userCommandInstructionBlock). Пометка
     * awaitingCommandPhoto говорит generateDMResponseInner, в какое сообщение его
     * положить, а imagePending рисует спиннер на месте будущей картинки.
     */
    function buildUserCommandMessage(command) {
        const base = {
            text: '',
            sender: 'user',
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };
        if (command.type === 'photo') {
            return { ...base, awaitingCommandPhoto: true, imagePending: true, image_prompt: command.description };
        }
        // Карточка сразу видна с тем, что ввёл игрок — не пустой слот, как у фото,
        // ждать тут особо нечего. Но названия он мог набрать вольно ("монеточка нет
        // монет" вместо точного "Монеточка - Нет монет"), а MoodTube ищет по
        // текстовому запросу — чем точнее строка, тем вернее найдётся нужный трек.
        // awaitingTrackCorrection помечает карточку на подмену, когда ответ модели
        // придёт (см. generateDMResponseInner) — recordSharedTracks зовём уже ТАМ,
        // с итоговыми названиями, а не с черновыми.
        return {
            ...base,
            musicShare: { tracks: command.tracks, note: '', playlistName: command.playlistName || '' },
            awaitingTrackCorrection: true,
        };
    }

    // ─── Реакции и голосовые (lib/dm-extras.js) ────────────────────────────────

    const getNovaSettings = () => SillyTavern.getContext().extensionSettings.NOVA || {};
    const EMOJI_BASE = `scripts/extensions/${EXTENSION_PATH}/assets/emoji`;
    const reactionEmoji = (e, style = emojiStyle(getNovaSettings().emoji_style)) => renderEmoji(e, style, EMOJI_BASE);
    const renderMessageReactions = message => renderReactions(message, { emoji: e => reactionEmoji(e), youWord: t('Вы') });

    // Проигрывание и расшифровка — создаётся вместе с панелью
    let dmVoices = null;
    // Поле ввода сейчас записывает голосовое
    let dmVoiceMode = false;

    /** Реакция игрока. Запроса не делает: персонаж увидит её в истории при следующем ответе. */
    function reactToMessage(target, e) {
        setReaction(target.message, 'user', e, { toggle: true });
        saveFeed();
        const $box = $(`#nova-single-dm-messages .nova-dm-message-wrapper[data-msg-index="${target.msgIndex}"] .nova-msg-reactions`);
        $box.html(renderMessageReactions(target.message));
        $box.find('.mine').addClass('pop');
        const list = $('#nova-single-dm-messages')[0];
        if (target.msgIndex === target.thread.messages.length - 1) list.scrollTop = list.scrollHeight;
    }

    function setupMessageExtras() {
        const list = document.getElementById('nova-single-dm-messages');
        const locked = () => $(list).is('.delete-mode, .insert-mode');
        const targetOf = el => resolveLongPressDMTarget($(el));
        dmVoices = wireVoices(list, {
            locked,
            messageOf: el => targetOf(el)?.message,
            onHeard: message => { message.heard = true; saveFeed(); },
        });
        wireDoubleTap(list, wrapper => {
            const e = quickReaction(getNovaSettings().quick_reaction);
            const target = targetOf(wrapper);
            if (e && target && !locked() && canReact(target.message)) reactToMessage(target, e);
        });
        $(list).on('click', '.nova-msg-reaction', function() {
            const target = targetOf(this);
            if (target && !locked()) reactToMessage(target, this.dataset.e);
        }).on('click', '.nova-dm-react-btn', function() {
            const target = targetOf(this);
            if (target) openDMMessageMenu(target, $(this));
        });
        $('#nova-single-dm-reply-input').on('input.novaVoice', syncDMVoiceMode);
        $('#nova-dm-voice-cancel').on('click', () => setDMVoiceMode(false));
    }

    const isSystemMessage = m => !!(m.avatarSuggestion || m.wallpaperChange || m.themeChange);
    /** Персонаж мог ответить одной реакцией, без слов. */
    const isAnswered = m => !!m.reactions?.some(r => r.by !== 'user');
    const canReact = m => !isSystemMessage(m) && !m.storyMention;

    function setDMVoiceMode(on) {
        dmVoiceMode = on;
        syncDMVoiceMode();
        $('#nova-single-dm-reply-input').trigger('focus');
    }

    /** Пустое поле — микрофон, с текстом или фото — отправка. */
    function syncDMVoiceMode() {
        const $input = $('#nova-single-dm-reply-input');
        const mic = !dmVoiceMode && !String($input.val() || '').trim() && !pendingImages.dm;
        const label = mic ? t('Записать голосовое') : t('Отправить');
        $('#nova-single-dm-reply-btn').attr({ title: label, 'aria-label': label })
            .find('i').attr('class', `fa-solid ${mic ? 'fa-microphone' : 'fa-paper-plane'}`);
        $input.attr('placeholder', dmVoiceMode ? t('Что сказать в голосовом') : t('Написать сообщение...'));
        $('#nova-view-single-dm').toggleClass('nova-dm-voice', dmVoiceMode);
    }

    // Сообщения открытой переписки — чтобы не тащить выбранную картинку в соседнюю
    let openDMMessages = null;

    /**
     * Переписка по месту в списке или по ней самой. Держать место нельзя: пришло
     * сообщение от другого — список сдвинулся, и по старому месту уже чужая переписка.
     */
    function resolveThread(ref) {
        if (typeof ref === 'number') return dmThreads[ref];
        if (!ref || dmThreads.includes(ref)) return ref;
        // После перечитывания ленты объект новый, а сообщения те же
        return dmThreads.find(th => th.messages === ref.messages);
    }

    const isViewingThread = thread => dmThreads.includes(resolveThread(thread))
        && $('#nova-view-single-dm').hasClass('active') && $('#nova-view-single-dm').attr('data-thread-handle') === thread.handle;

    // Кому сейчас пишет модель — под перепиской точки «печатает»
    const dmTyping = new Set();

    function showDMTyping() {
        $('#nova-single-dm-loader').remove();
        const $messages = $('#nova-single-dm-messages');
        $messages.append(`
            <div id="nova-single-dm-loader" style="display: flex; flex-direction: column; align-items: flex-start; margin-bottom: 12px; align-self: flex-start;">
                <div style="background: var(--nova-dm-other-bubble, var(--nova-surface-hover)); color: var(--nova-dm-other-text, var(--nova-text)); padding: 14px 18px; border-radius: 16px 16px 16px 4px; display: flex; align-items: center; gap: 8px;">
                    <div class="nova-typing-dots">
                        <div class="nova-typing-dot"></div>
                        <div class="nova-typing-dot"></div>
                        <div class="nova-typing-dot"></div>
                    </div>
                </div>
            </div>`);
        $messages.scrollTop($messages[0].scrollHeight);
    }

    /** Запрос не прошёл, а сообщения с вложениями остались: повторяем с той же картинкой. */
    async function retryDM(thread) {
        if (isDMGenerating(thread)) return;
        const unanswered = thread.messages.slice(-countUnanswered(thread.messages) || thread.messages.length);
        const photo = unanswered.map(m => (m.userPhoto && m.image) || m.avatarSuggestion?.image || m.wallpaperChange?.image).find(Boolean);
        generateDMResponse(thread, photo ? await readPostPhoto(photo) : null);
    }

    function openSingleDM(ref) {
        const thread = resolveThread(ref);
        if (!thread) return;

        if (openDMMessages !== thread.messages) {
            clearPendingImage('dm');
            dmVoiceMode = false;
            openDMMessages = thread.messages;
        }

        thread.unread = 0;
        updateUnreadBadge();
        saveFeed();
        renderDMs();

        $('#nova-single-dm-name').text(thread.name);
        $('#nova-single-dm-handle').text(describeThreadSubtitle(thread));
        $('#nova-single-dm-person').toggleClass('nova-clickable-profile', !thread.isGroup)
            .attr(thread.isGroup
                ? { 'data-handle': null, role: null, tabindex: null, title: null }
                : { 'data-handle': thread.handle, role: 'button', tabindex: 0, title: t('Открыть профиль') });
        // Сравнение «этот ли тред открыт» раньше шло по тексту подписи — у групп он больше не хэндл
        $('#nova-view-single-dm').attr('data-thread-handle', thread.handle || '');

        // Тема красит весь экран переписки через CSS-переменные и даёт СВОЙ
        // фон-градиент — но только пока нет своей картинки-обоев, та в приоритете
        // всегда (см. ниже).
        const dmTheme = getDMTheme(thread.theme);
        applyDMThemeVars(dmTheme);

        // Обои чата — свои у каждого треда. Отдельный неподвижный слой позади
        // сообщений (не на самом скролл-контейнере — иначе картинка ездила бы вместе
        // с прокруткой), с лёгким затемнением, чтобы пузыри не терялись на пёстром фоне
        $('#nova-single-dm-wallpaper').css('background-image', thread.wallpaper
            ? `linear-gradient(rgba(0,0,0,0.35), rgba(0,0,0,0.35)), url("${encodeURI(thread.wallpaper)}")`
            : (dmTheme.background || 'none'));

        // У группы аватар можно сменить — жмём по нему
        const $avatarBox = $('#nova-single-dm-avatar-container').html(renderThreadAvatar(thread, 40));
        $avatarBox.toggleClass('nova-avatar-editable', !!thread.isGroup).toggleClass('nova-clickable-profile', !thread.isGroup)
            .attr('data-handle', thread.isGroup ? null : thread.handle)
            .attr('title', thread.isGroup ? t('Сменить аватар группы') : t('Открыть профиль'));

        $avatarBox.off('click').on('click', () => {
            if (!thread.isGroup) return;
            $('#nova-group-avatar-input').trigger('click');
        });

        $('#nova-group-avatar-input').off('change').on('change', async function() {
            const file = this.files?.[0];
            this.value = '';
            if (!file || !thread.isGroup) return;
            try {
                const dataUrl = await compressImageFile(file, 512);
                thread.avatar = await uploadNovaImage(dataUrl);
                saveFeed();
                openSingleDM(thread);
                renderDMs();
                toastr.success(t('Аватар группы обновлён'));
            } catch (e) {
                console.error('[NOVA] Не удалось сменить аватар группы', e);
                toastr.error(t('Не удалось обновить аватар:') + ' ' + errorText(e));
            }
        });

        const $messagesContainer = $('#nova-single-dm-messages');
        $messagesContainer.empty();

        // Контейнер и панели общие для всех тредов, а чекбоксы ниже рисуются заново —
        // без сброса режим выбора «переживал» уход из треда или перерисовку (ответ NPC)
        // с уже скрытыми чекбоксами, скрытым полем ввода и висящей панелью действий
        $messagesContainer.removeClass('delete-mode insert-mode');
        closeStickerPicker();
        $('#nova-single-dm-input-area').show();
        $('#nova-single-dm-delete-actions, #nova-single-dm-insert-actions').hide();
        $('#nova-single-dm-delete-mode-btn, #nova-single-dm-transcript-btn').removeClass('active');

        const stContext = SillyTavern.getContext();
        const activeProfiles = getActiveProfiles();
        const userProfile = activeProfiles.find(ap => ap.isUser) || { name: stContext.name1 || t('Вы'), color: '#1da1f2' };

        openDMMessages = thread.messages ??= [];

        // Голубая метка «докуда уже вставлено» — сообщения до и включая неё
        // повторно выбрать для вставки нельзя, чекбокс для них не рисуем вовсе
        let lastInsertedIdx = -1;
        for (let i = thread.messages.length - 1; i >= 0; i--) {
            if (thread.messages[i][MARK_INSERT]) { lastInsertedIdx = i; break; }
        }

        thread.messages.forEach((msg, msgIndex) => {
            const isUser = msg.sender === 'user';
            // Через переменные с фолбэком — тема 'default' их не задаёт, и пузыри
            // остаются обычными, без ветвлений в самом шаблоне
            const bgColor = isUser
                ? 'var(--nova-dm-user-bubble, var(--nova-accent))'
                : 'var(--nova-dm-other-bubble, var(--nova-surface-hover))';
            const textColor = isUser
                ? 'var(--nova-dm-user-text, #fff)'
                : 'var(--nova-dm-other-text, var(--nova-text))';
            // Предложение аватара/смена обоев/темы — не реплика ни от одной из сторон,
            // а системная карточка по центру, как в Телеграме: выравнивание "как у юзера" тут неуместно
            const isSystemCard = !!(msg.avatarSuggestion || msg.wallpaperChange || msg.themeChange);
            const alignSelf = isSystemCard ? 'center' : (isUser ? 'flex-end' : 'flex-start');
            const borderRadius = isUser ? '18px 18px 6px 18px' : '18px 18px 18px 6px';
            const rowDirection = isUser ? 'row-reverse' : 'row';

            const senderNameHtml = (thread.isGroup && !isUser)
                ? `<div style="font-size: 11px; color: var(--nova-accent); margin-bottom: 2px; padding-left: 4px; font-weight: bold;">${escapeHtml(msg.sender_name || msg.sender)}</div>`
                : '';

            // Пузырь с фото — всегда во всю ширину колонки, текст — не шире неё
            const text = formatPostText(msg.text);
            const music = renderMusicShare(msg);
            const photo = renderAttachedImage({...msg, type: 'dm', msgIndex: msgIndex}, msg.text ? '' : 'margin-top: 0;');
            const storyQuote = msg.storyReply || msg.storyMention;
            const quote = storyQuote ? renderStoryQuote(storyQuote, isUser, t, { mention: !!msg.storyMention }) : '';
            const bubbleHtml = msg.storyReply && !msg.image && !music && isReaction(msg.text)
                ? `<div class="nova-dm-reaction">${reactionEmoji(msg.text)}</div>`
                : msg.voice
                ? `<div class="nova-dm-voice-bubble" style="background: ${bgColor}; color: ${textColor}; border-radius: ${borderRadius};">${renderVoice(msg, { t, open: dmVoices?.isOpen(msg) })}</div>`
                : msg.image
                ? `<div class="nova-dm-photo-bubble" style="background: ${bgColor}; color: ${textColor}; border-radius: ${borderRadius};">
                        ${msg.text ? `<div class="nova-dm-photo-text">${text}</div>` : ''}
                        ${photo}
                        ${music ? `<div class="nova-dm-photo-text">${music}</div>` : ''}
                    </div>`
                : `<div style="background: ${bgColor}; color: ${textColor}; padding: 10px 14px; border-radius: ${borderRadius}; font-size: 15px; line-height: 1.4; word-break: break-word;">${text}${photo}${music}</div>`;

            const msgHtml = `
                <div class="nova-dm-message-wrapper" data-msg-index="${msgIndex}" style="display: flex; flex-direction: column; align-items: ${alignSelf}; margin-bottom: 12px; max-width: min(85%, 420px); ${msg.image ? 'width: 100%;' : ''} align-self: ${alignSelf};">
                    ${senderNameHtml}
                    ${quote}
                    <div class="nova-dm-row" style="display: flex; align-items: center; gap: 8px; ${msg.image ? 'width: 100%;' : ''} flex-direction: ${isSystemCard ? 'row' : rowDirection};">
                        <input type="checkbox" class="nova-dm-delete-checkbox" style="display: none; width: 18px; height: 18px; accent-color: #f44336; cursor: pointer; flex-shrink: 0;">
                        ${msgIndex > lastInsertedIdx ? `<input type="checkbox" class="nova-dm-insert-checkbox" style="display: none; width: 18px; height: 18px; accent-color: var(--nova-accent); cursor: pointer; flex-shrink: 0;">` : ''}
                        ${msg.sticker ? renderStickerMessage(msg.sticker) : msg.avatarSuggestion ? renderAvatarSuggestionCard(msg.avatarSuggestion, thread) : msg.wallpaperChange ? renderWallpaperChangeCard(msg.wallpaperChange, thread) : msg.themeChange ? renderThemeChangeCard(msg.themeChange, thread) : msg.transfer ? renderTransferCard(msg.transfer, isUser) : msg.storyMention ? '' : bubbleHtml}
                        ${isSystemCard || msg.storyMention ? '' : `<button type="button" class="nova-dm-react-btn" title="${t('Реакция')}" aria-label="${t('Реакция')}"><i class="fa-regular fa-face-smile"></i></button>`}
                    </div>
                    <div class="nova-msg-reactions">${renderMessageReactions(msg)}</div>
                    <div style="font-size: 11px; color: var(--nova-text-muted); margin-top: 4px; padding: 0 4px;">
                        ${escapeHtml(msg.time)}
                    </div>
                </div>
            `;
            $messagesContainer.append(msgHtml);
            $messagesContainer.append(renderContextMarkers(msg));
        });
        if (dmTyping.has(thread.messages)) showDMTyping();
        else if (thread.messages.at(-1)?.noReply && !isDMGenerating(thread)) {
            $messagesContainer.append(`<div class="nova-dm-retry"><span>${t('Нет ответа')}</span><button type="button" class="nova-pill">${t('Повторить')}</button></div>`);
            $messagesContainer.find('.nova-dm-retry button').on('click', () => retryDM(thread));
        }

        $messagesContainer.off('click', '.nova-story-quote').on('click', '.nova-story-quote', function() {
            if ($messagesContainer.is('.delete-mode, .insert-mode')) return;
            if (!storiesView.openStory(String($(this).data('story')))) toastr.info(t('Этой сторис уже нет.'));
        });

        $messagesContainer.off('click', '.nova-avatar-suggestion-photo, .nova-avatar-suggestion-view').on('click', '.nova-avatar-suggestion-photo, .nova-avatar-suggestion-view', function() {
            const src = $(this).closest('.nova-avatar-suggestion-card').find('img').attr('src');
            if (src) openImageViewer({ image: src });
        });

        let lastCheckedDMIndex = null;
        $messagesContainer.off('change', '.nova-dm-delete-checkbox').on('change', '.nova-dm-delete-checkbox', function() {
            const currentIdx = $(this).closest('.nova-dm-message-wrapper').data('msg-index');
            if (this.checked) {
                if (lastCheckedDMIndex !== null && lastCheckedDMIndex !== currentIdx) {
                    const minIdx = Math.min(lastCheckedDMIndex, currentIdx);
                    const maxIdx = Math.max(lastCheckedDMIndex, currentIdx);
                    
                    $('.nova-dm-message-wrapper').each(function() {
                        const idx = $(this).data('msg-index');
                        if (idx >= minIdx && idx <= maxIdx) {
                            $(this).find('.nova-dm-delete-checkbox').prop('checked', true);
                        }
                    });
                }
                lastCheckedDMIndex = currentIdx;
            } else {
                lastCheckedDMIndex = null;
            }
        });

        // Выбор сообщений для дословной вставки в чат ролеплея — не обязательно подряд
        const exitInsertMode = () => {
            $messagesContainer.removeClass('insert-mode');
            $('.nova-dm-insert-checkbox').hide().prop('checked', false);
            $('#nova-single-dm-input-area').show();
            $('#nova-single-dm-insert-actions').hide();
            $('#nova-single-dm-transcript-btn').removeClass('active');
        };
        const updateInsertCount = () => {
            const n = $('.nova-dm-insert-checkbox:checked').length;
            $('#nova-single-dm-confirm-insert').text(`${t('Вставить выбранное')} (${n})`).prop('disabled', n === 0);
        };

        $('#nova-single-dm-transcript-btn').off('click').on('click', function() {
            if ($messagesContainer.hasClass('insert-mode')) {
                exitInsertMode();
                return;
            }
            if (!$('.nova-dm-insert-checkbox').length) {
                toastr.info(t("В этой переписке пока нечего вставлять."));
                return;
            }
            // Выходим из режима удаления, если он был активен — оба режима разом не нужны
            $messagesContainer.removeClass('delete-mode');
            $('.nova-dm-delete-checkbox').hide().prop('checked', false);
            $('#nova-single-dm-delete-actions').hide();
            $('#nova-single-dm-delete-mode-btn').removeClass('active');

            $messagesContainer.addClass('insert-mode');
            // По умолчанию отмечены ВСЕ новые сообщения — просто нажать «Вставить
            // выбранное» без правок чекбоксов равнозначно старому «вставить всё новое»
            $('.nova-dm-insert-checkbox').show().prop('checked', true);
            $('#nova-single-dm-input-area').hide();
            $('#nova-single-dm-insert-actions').css('display', 'flex');
            updateInsertCount();
            $(this).addClass('active');
        });

        $messagesContainer.off('change', '.nova-dm-insert-checkbox').on('change', '.nova-dm-insert-checkbox', updateInsertCount);

        $('#nova-single-dm-cancel-insert').off('click').on('click', exitInsertMode);

        $('#nova-single-dm-confirm-insert').off('click').on('click', function() {
            const indices = [];
            $('.nova-dm-insert-checkbox:checked').each(function() {
                indices.push($(this).closest('.nova-dm-message-wrapper').data('msg-index'));
            });
            if (!indices.length) return;
            try {
                insertSelectedThreadMessages(thread, indices);
            } catch (e) {
                console.error('[NOVA] Selected transcript insert failed', e);
                toastr.error(t('Не удалось вставить переписку:') + ' ' + errorText(e));
            }
        });

        // Delete mode handlers
        $('#nova-single-dm-delete-mode-btn').off('click').on('click', function() {
            const isDeleteMode = $messagesContainer.hasClass('delete-mode');
            if (isDeleteMode) {
                $messagesContainer.removeClass('delete-mode');
                $('.nova-dm-delete-checkbox').hide().prop('checked', false);
                $('#nova-single-dm-input-area').show();
                $('#nova-single-dm-delete-actions').hide();
                $(this).removeClass('active');
            } else {
                // Выходим из режима вставки, если он был активен
                exitInsertMode();
                $messagesContainer.addClass('delete-mode');
                $('.nova-dm-delete-checkbox').show();
                $('#nova-single-dm-input-area').hide();
                $('#nova-single-dm-delete-actions').css('display', 'flex');
                $(this).addClass('active');
            }
        });

        $('#nova-single-dm-cancel-delete').off('click').on('click', function() {
            $messagesContainer.removeClass('delete-mode');
            $('.nova-dm-delete-checkbox').hide().prop('checked', false);
            $('#nova-single-dm-input-area').show();
            $('#nova-single-dm-delete-actions').hide();
            $('#nova-single-dm-delete-mode-btn').removeClass('active');
        });

        $('#nova-single-dm-confirm-delete').off('click').on('click', function() {
            const indicesToDelete = [];
            $('.nova-dm-delete-checkbox:checked').each(function() {
                indicesToDelete.push($(this).closest('.nova-dm-message-wrapper').data('msg-index'));
            });

            if (indicesToDelete.length === 0) return;

            const label = pluralUi(indicesToDelete.length, { ru: ['сообщение', 'сообщения', 'сообщений'], en: ['message', 'messages'] });
            novaConfirm(`${t('Удалить')} ${label}? ${t('Это действие необратимо.')}`, () => {
                indicesToDelete.sort((a, b) => b - a);
                const removed = [];
                indicesToDelete.forEach(idx => {
                    revertRelationshipsDeep(thread.messages[idx]);
                    revertWallpaperIfDeleted(thread, thread.messages[idx]);
                    revertThemeIfDeleted(thread, thread.messages[idx]);
                    removed.push(...thread.messages.splice(idx, 1));
                });

                saveFeed();
                releaseNovaImages(removed);

                // Exit delete mode state before re-rendering
                $messagesContainer.removeClass('delete-mode');
                $('#nova-single-dm-input-area').show();
                $('#nova-single-dm-delete-actions').hide();
                $('#nova-single-dm-delete-mode-btn').removeClass('active');

                openSingleDM(thread);
                toastr.success(`${t('Удалено:')} ${label}.`);
            });
        });

        // Выпадающее меню «плюс»: фото и перевод
        const closePlusMenu = () => {
            $('#nova-dm-plus-menu').removeClass('open');
            $('#nova-dm-plus').removeClass('open');
        };
        $('#nova-dm-plus').off('click').on('click', e => {
            e.stopPropagation();
            $('#nova-dm-plus-menu').toggleClass('open');
            $('#nova-dm-plus').toggleClass('open');
        });
        $(document).off('click.novaDmPlus').on('click.novaDmPlus', e => {
            if (!$(e.target).closest('.nova-dm-plus-wrap').length) closePlusMenu();
        });

        $('#nova-dm-stickers').off('click').on('click', e => {
            e.stopPropagation();
            closePlusMenu();
            openStickerPicker(thread);
        });

        $('#nova-dm-transfer').off('click').on('click', async () => {
            closePlusMenu();

            // В беседе получателя надо выбрать; в личке он один и вопрос не задаём
            const recipients = thread.isGroup
                ? (thread.participants || []).map(h => {
                    const p = getActiveProfiles().find(ap => normHandle(ap.handle) === normHandle(h));
                    return { handle: h, name: p?.name || h };
                })
                : [{ handle: thread.handle, name: thread.name }];

            const result = await novaTransferDialog(recipients);
            if (!result) return;

            const to = result.to || recipients[0]?.handle || thread.handle;
            const toName = recipients.find(r => normHandle(r.handle) === normHandle(to))?.name || thread.name;

            thread.messages.push({
                text: '',
                transfer: {
                    amount: result.amount,
                    currency: result.currency,
                    note: result.note,
                    to,
                    to_name: thread.isGroup ? toName : undefined,
                },
                sender: 'user',
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            });
            saveFeed();
            openSingleDM(thread);
            // Без уведомления: перевод уже виден карточкой в самой переписке
            generateDMResponse(thread);
        });

        // Предложить фото на аватар — только личка: групповой "чей аватар" неоднозначен
        $('#nova-dm-suggest-avatar').toggle(!thread.isGroup);
        $('#nova-dm-suggest-avatar').off('click').on('click', () => {
            closePlusMenu();
            if (thread.isGroup) return;
            $('#nova-dm-avatar-suggest-input').trigger('click');
        });
        $('#nova-dm-avatar-suggest-input').off('change').on('change', async function() {
            const file = this.files?.[0];
            this.value = '';
            if (!file) return;

            try {
                // 768px — как у референсов внешности: для аватарки достаточно, папка не раздувается
                const dataUrl = await compressImageFile(file, 768, 0.85);
                const uploaded = await uploadNovaImageWithThumbnail(dataUrl);
                thread.messages.push({
                    text: '',
                    avatarSuggestion: { image: uploaded.image, status: 'pending' },
                    sender: 'user',
                    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                });
                saveFeed();
                openSingleDM(thread);
                // Модель должна реально УВИДЕТЬ фото, а не просто узнать о нём — та же
                // схема передачи, что и у обычной прикреплённой картинки
                generateDMResponse(thread, dataUrl);
            } catch (e) {
                console.error('[NOVA] Не удалось предложить аватар', e);
                toastr.error(t('Не удалось отправить фото:') + ' ' + errorText(e));
            }
        });

        // Обои чата — тоже только личка, привязаны к конкретному собеседнику,
        // не к группе. В отличие от предложки аватара — не решение персонажа,
        // юзер просто ставит их сразу, а персонаж лишь реагирует на это в ответе.
        $('#nova-dm-set-wallpaper').toggle(!thread.isGroup);
        $('#nova-dm-set-wallpaper').off('click').on('click', () => {
            closePlusMenu();
            if (thread.isGroup) return;
            $('#nova-dm-wallpaper-input').trigger('click');
        });
        $('#nova-dm-wallpaper-input').off('change').on('change', async function() {
            const file = this.files?.[0];
            this.value = '';
            if (!file) return;

            try {
                // Фон на весь экран — сжимаем крупнее, чем аватарки/референсы
                const dataUrl = await compressImageFile(file, 1024, 0.85);
                const uploaded = await uploadNovaImageWithThumbnail(dataUrl);
                thread.wallpaper = uploaded.image;
                thread.messages.push({
                    text: '',
                    wallpaperChange: { image: uploaded.image },
                    sender: 'user',
                    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                });
                saveFeed();
                openSingleDM(thread);
                // Та же схема, что у предложки аватара — модель должна реально
                // УВИДЕТЬ картинку, чтобы реагировать на то, что на ней, а не абстрактно
                generateDMResponse(thread, dataUrl);
            } catch (e) {
                console.error('[NOVA] Не удалось установить обои', e);
                toastr.error(t('Не удалось установить обои:') + ' ' + errorText(e));
            }
        });

        // Тема чата — не своя картинка, а пресет из NOVA_DM_THEMES: пикер вместо
        // файлового диалога.
        $('#nova-dm-set-theme').toggle(!thread.isGroup);
        $('#nova-dm-set-theme').off('click').on('click', () => {
            closePlusMenu();
            if (thread.isGroup) return;
            openThemePickerModal(thread);
        });

        $('#nova-dm-attach').off('click').on('click', () => {
            closePlusMenu();
            $('#nova-dm-image-input').trigger('click');
        });
        $('#nova-dm-image-input').off('change').on('change', async function() {
            await attachPendingImage('dm', this.files?.[0], '#nova-dm-image-preview');
            this.value = '';
            syncDMVoiceMode();
        });
        $('#nova-dm-image-preview').off('click').on('click', '.nova-image-remove', () => { clearPendingImage('dm'); syncDMVoiceMode(); });

        // Поле стало textarea (раньше было однострочным <input>, где перенос строки
        // физически не наберёшь) — растёт вместе с текстом, а не прячет лишние строки
        // за внутренним скроллом
        $('#nova-single-dm-reply-input').off('input.novaGrow').on('input.novaGrow', function() {
            this.style.height = 'auto';
            this.style.height = Math.min(this.scrollHeight, 120) + 'px';
        });

        $('#nova-single-dm-reply-btn').off('click').on('click', async () => {
            // Строка — отдельное сообщение: несколько мыслей подряд, а не одна длинная
            // склейка, и персонаж отвечает на каждое по очереди, как в живой переписке
            // Проверяем ДО того, как заберём текст из поля: иначе повторное нажатие
            // (пока предыдущий ответ ещё идёт) очистило бы ввод, а генерацию не
            // запустило — набранное просто пропадало бы
            if (isDMGenerating(thread)) {
                toastr.info(t('Дождитесь ответа — по этой переписке уже идёт генерация.'));
                return;
            }

            const lines = $('#nova-single-dm-reply-input').val().split('\n').map(l => l.trim()).filter(Boolean);
            const image = pendingImages.dm;
            if (!lines.length && !image) return setDMVoiceMode(true);

            if (dmVoiceMode) {
                thread.messages.push({
                    text: lines.join(' '), voice: true, sender: 'user',
                    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                });
                $('#nova-single-dm-reply-input').val('').css('height', '');
                dmVoiceMode = false;
                saveFeed();
                openSingleDM(thread);
                generateDMResponse(thread);
                return;
            }

            // Команда ("/фото ...", "/музыка ...", "/плейлист ...") заменяет ОДНУ
            // свою строку карточкой, которую юзер физически не может собрать сам
            // (сгенерированное фото, оформленный трек) — но остальные строки вокруг
            // неё (подпись до или после, в любом порядке) идут как обычные реплики
            // в том же батче. Срабатывает только когда нет настоящего прикреплённого
            // фото и ровно ОДНА строка похожа на команду — если их несколько,
            // непонятно, какую выполнять, и весь ввод уходит как обычный текст.
            if (!image && lines.length) {
                const commandLines = lines
                    .map((line, i) => ({ i, command: parseUserDMCommand(line) }))
                    .filter(x => x.command);

                if (commandLines.length === 1) {
                    const { i: commandIndex, command } = commandLines[0];
                    // Без активного профиля картинок фото сгенерировать нечем — лучше
                    // сказать об этом сразу, чем тратить запрос к текстовой модели
                    // на промпт, по которому всё равно ничего не нарисуется
                    if (command.type === 'photo' && !getImageBudget()) {
                        toastr.warning(t('Генерация изображений выключена в настройках Nova.'));
                        return;
                    }
                    $('#nova-single-dm-reply-input').val('').css('height', '');
                    hideDMCommandHints();

                    // Сообщения игрока собираем САМИ и кладём сразу — они появляются
                    // в переписке мгновенно, ещё до ответа модели. Командную строку —
                    // карточкой (см. buildUserCommandMessage), остальные — обычным
                    // текстом, каждая в своём порядке набора.
                    lines.forEach((line, i) => {
                        thread.messages.push(i === commandIndex
                            ? buildUserCommandMessage(command)
                            : { text: line, sender: 'user', time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
                    });
                    saveFeed();
                    openSingleDM(thread);
                    generateDMResponse(thread, null, command);
                    return;
                }
            }

            const $btn = $('#nova-single-dm-reply-btn').prop('disabled', true);
            let imagePath = '';
            let imageThumb = '';
            if (image) {
                try {
                    const uploaded = await uploadNovaImageWithThumbnail(image);
                    imagePath = uploaded.image;
                    imageThumb = uploaded.thumbnail;
                } catch (e) {
                    console.error('[NOVA] Не удалось загрузить изображение', e);
                    toastr.error(t('Не удалось загрузить изображение:') + ' ' + errorText(e));
                    $btn.prop('disabled', false);
                    return;
                }
            }

            $('#nova-single-dm-reply-input').val('').css('height', '');
            hideDMCommandHints();
            clearPendingImage('dm');
            $btn.prop('disabled', false);

            // Каждая строка — своя пузырь-реплика, как серия сообщений в мессенджере,
            // но ВСЕ они уходят в ОДНОМ запросе к модели: сначала кладём их все в тред,
            // и только потом один раз зовём генерацию. Раньше на каждую строку уходил
            // отдельный запрос — персонаж отвечал между каждой репликой по очереди,
            // это было и медленно, и не тем, что имелось в виду.
            const queue = lines.length ? lines : [''];
            queue.forEach((line, i) => {
                thread.messages.push({
                    text: line,
                    image: (i === 0 && imagePath) || undefined,
                    thumbnail: (i === 0 && imageThumb) || undefined,
                    userPhoto: (i === 0 && !!imagePath) || undefined,
                    sender: 'user',
                    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                });
            });
            saveFeed();
            openSingleDM(thread); // Re-render instantly

            // Картинку отдаём модели один раз — она относится к первому сообщению серии
            await generateDMResponse(thread, image);
        });

        $('#nova-view-new-dm-overlay').removeClass('active');
        $('#nova-view-single-dm').addClass('active');
        // Зайти в переписку можно и посреди генерации (ушли в другую вкладку и
        // вернулись) — кнопка отправки должна отражать это состояние, а не быть
        // активной только потому, что вид перерисовался заново
        syncDMSendButton(thread);
        syncDMVoiceMode();

        // Scroll to bottom
        setTimeout(() => {
            $messagesContainer.scrollTop($messagesContainer[0].scrollHeight);
        }, 50);
    }

    /**
     * Сообщение для истории в промпте. Картинку саму по себе модель в истории не увидит
     * (в запрос уходит только последняя), но без пометки сообщение-картинка выглядит
     * как пустая строка — отсюда и «странное» поведение персонажей.
     */
    /**
     * Аватар треда — один рендер на список и на шапку.
     * У группы без картинки показываем иконку людей, а не первую букву: так группа
     * сразу отличается от личной переписки.
     */
    /**
     * Ответов у поста — вместе со всеми вложенными ветками.
     * Раньше считалась только верхушка, поэтому спор персонажей в глубине треда
     * не попадал в счётчик и цифра расходилась с тем, что видно.
     */


    /** Единицы для интерфейса — следуют языку панели, а не языку ролевой. */
    function getUiRelativeTimeUnits() {
        return getUiLanguage() === 'en' ? RELATIVE_TIME_UNITS_EN : RELATIVE_TIME_UNITS_RU;
    }

    function formatRelativeTime(minutes, units = getUiRelativeTimeUnits()) {
        return formatRelativeTimeCore(minutes, units);
    }

    // Насколько пост стар относительно самого свежего события в ленте
    function describePostAge(post, units) {
        if (typeof post?.rpMinutes !== 'number') return post?.time || '';
        const newest = feedPosts.reduce((max, p) => (typeof p?.rpMinutes === 'number' && p.rpMinutes > max ? p.rpMinutes : max), rpClock);
        return formatRelativeTime(newest - post.rpMinutes, units);
    }

    /**
     * Флаги «здесь заканчивается сохранённый контекст» живут в ленте, а сам саммари —
     * в сообщении чата. Если сообщение удалили, флаг осиротел и полоса висела навсегда.
     */
    /**
     * Блок из чата могли удалить руками — тогда полоска врёт, будто событие уже
     * ушло в ролеплей. Проверяем каждый вид отдельно: пересказ и вставка живут
     * в разных блоках, и удаление одного не должно снимать полоску второго.
     */
    function syncSummaryMarkers() {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        const chat = stContext?.chat || [];

        // Какие виды блоков реально лежат в чате прямо сейчас
        const present = new Set();
        chat.forEach(m => {
            if (typeof m?.mes !== 'string' || !m.mes.includes('nova-hidden-context')) return;
            const re = contextMarkerRegex();
            let match;
            while ((match = re.exec(m.mes)) !== null) present.add(contextKindByLabel(match[1]));
        });

        let changed = false;
        Object.entries(CONTEXT_KINDS).forEach(([name, kind]) => {
            if (present.has(name)) return;
            const hasFlag = feedPosts.some(p => p?.[kind.mark])
                || dmThreads.some(t => t?.messages?.some(m => m?.[kind.mark]))
                || stories.some(s => s[kind.mark]);
            if (!hasFlag) return;

            feedPosts.forEach(p => delete p[kind.mark]);
            dmThreads.forEach(t => t?.messages?.forEach(m => delete m[kind.mark]));
            stories.forEach(s => delete s[kind.mark]);
            changed = true;
            console.log(`[NOVA] «${kind.title}» в чате больше нет — метки сняты.`);
        });

        if (changed) saveFeed();
    }

    /**
     * Тред хранит снимок имени и аватара на момент создания. После переименования профиля
     * в списке DM оставалось старое имя — подтягиваем актуальное перед отрисовкой.
     * Группы не трогаем: у них собственные имя и аватар.
     */
    function refreshThreadProfiles() {
        const profiles = getActiveProfiles();
        let changed = false;

        dmThreads.forEach(thread => {
            if (!thread || thread.isGroup) return;
            const profile = profiles.find(p => normHandle(p.handle) === normHandle(thread.handle));
            if (!profile) return;

            if (profile.name && thread.name !== profile.name) { thread.name = profile.name; changed = true; }
            if (profile.avatar !== undefined && thread.avatar !== profile.avatar) { thread.avatar = profile.avatar; changed = true; }
            if (profile.color && thread.color !== profile.color) { thread.color = profile.color; changed = true; }
        });

        if (changed) saveFeed();
    }

    const renderThreadAvatar = (thread, size = 48, extraClass = '') => markup.renderThreadAvatar(thread, size, extraClass);

    // Подпись под названием: у человека — хэндл, у группы он бессмысленный, показываем состав
    function describeThreadSubtitle(thread) {
        if (!thread?.isGroup) return thread?.handle || '';
        const count = (thread.participants || []).length;
        return pluralUi(count, { ru: ['участник', 'участника', 'участников'], en: ['member', 'members'] });
    }

    /**
     * Модели любят подписываться прямо в тексте — «[@handle]: сообщение» или «Имя: сообщение».
     * В групповой беседе подпись рисуется отдельно, поэтому такой префикс это мусор.
     */
    // Склонение: 1 сообщение, 2 сообщения, 5 сообщений
    /** Число со склонённым словом — по языку панели (логика в lib/text-utils.js). */
    function pluralUi(count, forms) {
        return pluralForms(count, forms, getUiLanguage());
    }


    /**
     * Приводит ошибку API к понятному тексту. Таверна теряет HTTP-статус и часто отдаёт
     * голое «Response not OK», поэтому вытаскиваем причину из текста и переводим.
     */
    /**
     * Отдаёт текст ошибки ровно так, как его вернули Таверна и провайдер.
     * Свои формулировки не подставляем: подменённый текст скрывает настоящую причину.
     * Единственная работа тут — вытащить причину из обёртки ST («API request failed»).
     */
    function describeApiError(error) {
        return translateError(describeApiErrorCore(error, t('Провайдер не вернул текста ошибки — смотрите консоль Таверны.')), getUiLanguage());
    }

    const errorText = e => translateError(e?.message || e || '', getUiLanguage());

    // ─── Стикеры ──────────────────────────────────────────────────────────────
    //
    // Пак — до 12 картинок с именами. Пользователь видит их как обычный стикерпак,
    // а модели уходит один лист-коллаж на пак: стикеры сеткой, под каждым имя.
    // Отправляет персонаж стикер по имени — отдельным сообщением { "sticker": "имя" }.
    // Паки и переключатель общие на все чаты, в отличие от ленты и переписок.

    const NOVA_STICKERS_PER_PACK = 12;
    const NOVA_STICKER_NAME_MAX = 32;
    const NOVA_STICKER_MAX_DIM = 512;

    function getStickerSettings() {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!ctx?.extensionSettings) return { enabled: false, packs: [] };
        if (!ctx.extensionSettings.NOVA) ctx.extensionSettings.NOVA = {};
        const store = ctx.extensionSettings.NOVA;
        return ensureStickerSettings(store);
    }

    function saveStickerSettings() {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        ctx?.saveSettingsDebounced?.();
    }

    function getUsableStickerPacks() {
        return usableStickerPacks(getStickerSettings());
    }

    function resolveStickerByName(raw) {
        return findStickerByName(raw, getUsableStickerPacks());
    }

    function loadImageElement(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('Не удалось открыть изображение'));
            img.src = src;
        });
    }

    /** Подпись в ширину ячейки: сначала мельче шрифт, и только потом многоточие. */
    function fitCanvasText(ctx, text, maxWidth, maxSize, minSize) {
        let size = maxSize;
        for (; size >= minSize; size -= 2) {
            ctx.font = `bold ${size}px sans-serif`;
            if (ctx.measureText(text).width <= maxWidth) return text;
        }
        ctx.font = `bold ${minSize}px sans-serif`;
        let s = String(text);
        while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
        return `${s}…`;
    }

    /**
     * Лист для модели: стикеры пака сеткой до 4 в ряд, под каждым — имя, сверху
     * название пака. Фон ячейки серый, а не белый: белый стикер без фона на белом
     * просто пропал бы.
     */
    async function buildStickerCollage(packName, stickers) {
        const CELL = 220, LABEL = 36, GAP = 14, HEADER = 54;
        const cols = Math.min(4, stickers.length);
        const rows = Math.ceil(stickers.length / cols);
        const canvas = document.createElement('canvas');
        canvas.width = cols * CELL + (cols + 1) * GAP;
        canvas.height = HEADER + GAP + rows * (CELL + LABEL + GAP);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        ctx.fillStyle = '#111111';
        const title = fitCanvasText(ctx, packName, canvas.width - GAP * 2, 28, 18);
        ctx.fillText(title, canvas.width / 2, HEADER / 2 + 4);

        for (let i = 0; i < stickers.length; i++) {
            const x = GAP + (i % cols) * (CELL + GAP);
            const y = HEADER + GAP + Math.floor(i / cols) * (CELL + LABEL + GAP);
            ctx.fillStyle = '#d9d9d9';
            ctx.fillRect(x, y, CELL, CELL);
            try {
                const img = await loadImageElement(stickerSrc(stickers[i].image));
                const scale = Math.min((CELL - 12) / img.width, (CELL - 12) / img.height);
                const w = img.width * scale;
                const h = img.height * scale;
                ctx.drawImage(img, x + (CELL - w) / 2, y + (CELL - h) / 2, w, h);
            } catch (e) {
                console.warn(`[NOVA] Стикер «${stickers[i].name}» не попал на лист`, e);
            }
            ctx.fillStyle = '#111111';
            const label = fitCanvasText(ctx, stickers[i].name, CELL, 22, 14);
            ctx.fillText(label, x + CELL / 2, y + CELL + LABEL / 2 + 2);
        }
        return canvas.toDataURL('image/jpeg', 0.85);
    }

    /** Стикер из файла: не крупнее 512 px; прозрачность сохраняем (PNG), фото с фоном — JPEG. */
    function readStickerFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
            reader.onload = async () => {
                try {
                    const img = await loadImageElement(String(reader.result));
                    const scale = Math.min(1, NOVA_STICKER_MAX_DIM / Math.max(img.width, img.height));
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.max(1, Math.round(img.width * scale));
                    canvas.height = Math.max(1, Math.round(img.height * scale));
                    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                    resolve(file.type === 'image/jpeg'
                        ? canvas.toDataURL('image/jpeg', 0.88)
                        : canvas.toDataURL('image/png'));
                } catch (e) {
                    reject(e);
                }
            };
            reader.readAsDataURL(file);
        });
    }

    function stickerNameFromFile(fileName, taken) {
        return stickerNameFromFileCore(fileName, taken, { fallback: t('стикер'), max: NOVA_STICKER_NAME_MAX });
    }

    // Пути листов уникальны (в имени файла время сохранения) — кэш не устаревает
    const stickerSheetCache = new Map();
    async function stickerSheetDataUrl(path) {
        if (stickerSheetCache.has(path)) return stickerSheetCache.get(path);
        const dataUrl = `data:image/jpeg;base64,${await referenceToBase64(path)}`;
        stickerSheetCache.set(path, dataUrl);
        return dataUrl;
    }

    /**
     * Блок про стикеры и листы-коллажи к запросу лички/беседы. Листы прикладываем
     * только при профиле подключения: главный API Таверны картинки не передаёт и
     * на каждый ответ показывал бы предупреждение — там модель выбирает по именам.
     */
    async function prepareStickerContext(isGroup) {
        const packs = getUsableStickerPacks();
        if (!packs.length) return { instruction: '', images: [] };

        const packsList = packs
            .map(p => `- "${p.name}": ${p.stickers.map(s => s.name).join(', ')}`)
            .join('\n');

        const images = [];
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (getSelectedConnectionProfile(ctx)) {
            for (const pack of packs) {
                if (!pack.collage) continue;
                try {
                    images.push(await stickerSheetDataUrl(pack.collage));
                } catch (e) {
                    console.warn(`[NOVA] Лист стикеров «${pack.name}» не прочитан — модель выберет по имени`, e);
                }
            }
        }
        return {
            instruction: NovaPrompts.stickerInstructionBlock({ packsList, sheetCount: images.length, target: isGroup ? 'group' : 'dm' }),
            images,
        };
    }

    const renderStickerMessage = (sticker) => markup.renderStickerMessage(sticker);

    // ── Выбор стикера в переписке — он же единственное место настроек ──
    //
    // Вкладки паков, сетка, а внизу — общий переключатель и правка/создание пака.
    // Отдельного экрана в «Настройках» нет: всё, что касается стикеров, тут.

    let stickerPickerPackId = null;
    let stickerPickerTarget = null; // { index, thread } открытой переписки

    function closeStickerPicker() {
        $('#nova-dm-sticker-picker').remove();
        $(document).off('click.novaStickerPicker');
        stickerPickerTarget = null;
    }

    function renderStickerPicker() {
        const $picker = $('#nova-dm-sticker-picker');
        if (!$picker.length) return;
        const cfg = getStickerSettings();
        const packs = cfg.packs.filter(p => Array.isArray(p.stickers) && p.stickers.length);
        if (!packs.some(p => p.id === stickerPickerPackId)) stickerPickerPackId = packs[0]?.id || null;
        const pack = packs.find(p => p.id === stickerPickerPackId) || null;

        let body;
        if (!cfg.enabled) {
            body = `<div class="nova-sticker-picker-empty">${t('Стикеры выключены.')}</div>`;
        } else if (!pack) {
            body = `<div class="nova-sticker-picker-empty">${t('Пока нет ни одного набора.')}<br><button type="button" class="nova-sticker-picker-create">${t('Создать стикерпак')}</button></div>`;
        } else {
            body = `
                <div class="nova-sticker-picker-tabs">
                    ${packs.map(p => `<button type="button" class="nova-sticker-picker-tab ${p.id === pack.id ? 'active' : ''}" data-pack="${escapeHtml(p.id)}" style="${p.enabled === false ? 'opacity: 0.5; text-decoration: line-through;' : ''}">${escapeHtml(p.name)}</button>`).join('')}
                </div>
                <div class="nova-sticker-picker-grid" style="${pack.enabled === false ? 'opacity: 0.35; pointer-events: none;' : ''}">
                    ${pack.stickers.map(s => `<button type="button" class="nova-sticker-picker-item" data-sticker="${escapeHtml(s.id)}" title="${escapeHtml(s.name)}"><img src="${escapeHtml(stickerSrc(s.image))}" alt="" draggable="false"></button>`).join('')}
                </div>`;
        }

        $picker.html(`
            ${body}
            <div class="nova-sticker-picker-footer">
                <div style="display: flex; flex-wrap: wrap; gap: 4px 14px; min-width: 0;">
                    <label class="nova-sticker-picker-toggle" title="${t('Один переключатель на все чаты')}">
                        <input type="checkbox" class="nova-sticker-enabled" ${cfg.enabled ? 'checked' : ''}>
                        <span>${t('Стикеры включены')}</span>
                    </label>
                    ${cfg.enabled && pack ? `<label class="nova-sticker-picker-toggle">
                        <input type="checkbox" class="nova-sticker-pack-enabled" ${pack.enabled !== false ? 'checked' : ''}>
                        <span>${t('Этот набор')}</span>
                    </label>` : ''}
                </div>
                <div class="nova-sticker-picker-actions">
                    ${cfg.enabled && pack ? `<button type="button" class="nova-sticker-picker-edit" title="${t('Изменить набор')}"><i class="fa-solid fa-pen"></i></button>` : ''}
                    <button type="button" class="nova-sticker-picker-new" title="${t('Новый стикерпак')}"><i class="fa-solid fa-plus"></i></button>
                </div>
            </div>
        `);
    }

    function openStickerPicker(thread) {
        closeStickerPicker();
        stickerPickerTarget = { thread };
        const $picker = $('<div id="nova-dm-sticker-picker" class="nova-sticker-picker"></div>');
        $('#nova-single-dm-input-bar').append($picker);
        renderStickerPicker();

        $picker.on('click', e => e.stopPropagation());
        $picker.on('click', '.nova-sticker-picker-tab', function() {
            stickerPickerPackId = String($(this).attr('data-pack'));
            renderStickerPicker();
        });
        $picker.on('click', '.nova-sticker-picker-item', function() {
            const pack = getUsableStickerPacks().find(p => p.id === stickerPickerPackId);
            const sticker = pack?.stickers.find(s => s.id === String($(this).attr('data-sticker')));
            if (pack && sticker && stickerPickerTarget) sendUserSticker(stickerPickerTarget.thread, pack, sticker);
        });
        $picker.on('change', '.nova-sticker-enabled', function() {
            getStickerSettings().enabled = this.checked;
            saveStickerSettings();
            renderStickerPicker();
        });
        $picker.on('change', '.nova-sticker-pack-enabled', function() {
            const pack = getStickerSettings().packs.find(p => p.id === stickerPickerPackId);
            if (!pack) return;
            pack.enabled = this.checked;
            saveStickerSettings();
            renderStickerPicker();
        });
        $picker.on('click', '.nova-sticker-picker-new, .nova-sticker-picker-create', () => openStickerPackEditor());
        $picker.on('click', '.nova-sticker-picker-edit', () => {
            if (stickerPickerPackId) openStickerPackEditor(stickerPickerPackId);
        });

        // Со следующего тика: иначе тот же клик, что открыл выбор, сразу бы его закрыл.
        // Клики в редакторе пака и в его подтверждениях выбор не закрывают — после
        // «Назад» человек возвращается ровно туда, откуда ушёл
        setTimeout(() => {
            $(document).on('click.novaStickerPicker', e => {
                if (!$(e.target).closest('#nova-dm-sticker-picker, #nova-dm-stickers, #nova-view-sticker-pack, #nova-confirm-overlay, .nova-cropper, .nova-sticker-editor').length) closeStickerPicker();
            });
        }, 0);
    }

    // Стикер уходит сразу, как в мессенджерах; набранный текст остаётся в поле
    function sendUserSticker(thread, pack, sticker) {
        if (isDMGenerating(thread)) {
            toastr.info(t('Дождитесь ответа — по этой переписке уже идёт генерация.'));
            return;
        }
        closeStickerPicker();
        thread.messages.push({
            text: '',
            sticker: stickerSnapshot(pack, sticker),
            sender: 'user',
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
        saveFeed();
        openSingleDM(thread);
        generateDMResponse(thread);
    }

    // ── Редактор пака: открывается поверх переписки ──

    // Редактируемый пак. Новые картинки до сохранения живут тут data URL —
    // в папку пользователя попадают только при «Сохранить», без брошенных файлов
    let stickerDraft = null;

    function openStickerPackEditor(packId = null) {
        const pack = packId ? getStickerSettings().packs.find(p => p.id === packId) : null;
        stickerDraft = pack
            ? { id: pack.id, isNew: false, savedName: pack.name, name: pack.name, collage: pack.collage || '', stickers: pack.stickers.map(s => ({ ...s })), dirty: false }
            : { id: `stpack_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, isNew: true, savedName: '', name: '', collage: '', stickers: [], dirty: false };
        $('#nova-sticker-pack-name').val(stickerDraft.name);
        $('#nova-sticker-pack-delete').toggle(!stickerDraft.isNew);
        renderStickerPackGrid();
        $('#nova-view-sticker-pack').addClass('active');
    }

    function renderStickerPackGrid() {
        const d = stickerDraft;
        if (!d) return;
        const full = d.stickers.length >= NOVA_STICKERS_PER_PACK;
        $('#nova-sticker-pack-count').text(` (${d.stickers.length}/${NOVA_STICKERS_PER_PACK})`);
        $('#nova-sticker-pack-add').prop('disabled', full);

        const $grid = $('#nova-sticker-pack-grid').empty();
        if (!d.stickers.length) {
            $grid.append(`<div style="grid-column: 1 / -1; color: var(--nova-text-muted); font-size: 14px; text-align: center; padding: 16px;">${t('Добавьте стикеры кнопкой «Добавить».')}</div>`);
        }
        d.stickers.forEach(s => {
            $grid.append(`
                <div class="nova-sticker-edit-cell" data-sticker="${escapeHtml(s.id)}">
                    <div class="nova-sticker-edit-thumb" title="${t('Изменить стикер')}" style="cursor: pointer;">
                        <img src="${escapeHtml(stickerSrc(s.image))}" alt="" draggable="false">
                    </div>
                    <input type="text" class="nova-sticker-edit-name" maxlength="${NOVA_STICKER_NAME_MAX}" value="${escapeHtml(s.name)}" placeholder="${t('Имя')}">
                </div>
            `);
        });
        $('#nova-sticker-pack-collage-wrap').css('display', d.collage ? 'flex' : 'none');
        $('#nova-sticker-pack-collage').attr('src', d.collage ? stickerSrc(d.collage) : '');
    }

    // Любая правка делает сохранённый лист устаревшим — прячем его до «Сохранить»
    function markStickerDraftChanged() {
        if (!stickerDraft) return;
        stickerDraft.dirty = true;
        if (stickerDraft.collage) {
            stickerDraft.collage = '';
            $('#nova-sticker-pack-collage-wrap').css('display', 'none');
        }
    }

    async function addStickerFiles(files) {
        const d = stickerDraft;
        if (!d) return;
        const room = NOVA_STICKERS_PER_PACK - d.stickers.length;
        const list = [...files].filter(f => !f.type || f.type.startsWith('image/'));
        if (!list.length) return;
        if (list.length > room) toastr.warning(t('В наборе максимум 12 стикеров — лишние не добавлены.'));

        const taken = new Set(d.stickers.map(s => normStickerName(s.name)));
        for (const file of list.slice(0, Math.max(0, room))) {
            try {
                const image = await readStickerFile(file);
                const name = stickerNameFromFile(file.name, taken);
                taken.add(normStickerName(name));
                d.stickers.push({ id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, name, image });
            } catch (e) {
                console.warn('[NOVA] Стикер не прочитан', file.name, e);
                toastr.error(`${t('Не удалось прочитать файл:')} ${file.name}`);
            }
        }
        // Пока читались файлы, редактор могли закрыть или открыть другой пак
        if (stickerDraft !== d) return;
        markStickerDraftChanged();
        renderStickerPackGrid();
    }

    async function saveStickerPackDraft() {
        const d = stickerDraft;
        const $btn = $('#nova-sticker-pack-save');
        if (!d || $btn.prop('disabled')) return;

        const name = String(d.name || '').trim();
        if (!name) return toastr.warning(t('Назовите набор.'));
        if (!d.stickers.length) return toastr.warning(t('Добавьте хотя бы один стикер.'));
        const seen = new Set();
        for (const s of d.stickers) {
            const stickerName = String(s.name || '').trim();
            if (!stickerName) return toastr.warning(t('У каждого стикера должно быть имя.'));
            const key = normStickerName(stickerName);
            if (seen.has(key)) return toastr.warning(`${t('Имя повторяется:')} «${stickerName}»`);
            seen.add(key);
        }
        const cfg = getStickerSettings();
        if (cfg.packs.some(p => p.id !== d.id && normStickerName(p.name) === normStickerName(name))) {
            return toastr.warning(t('Набор с таким названием уже есть.'));
        }

        $btn.prop('disabled', true).text(t('Сохраняю...'));
        try {
            const stickers = [];
            for (const s of d.stickers) {
                let image = s.image;
                if (String(image).startsWith('data:')) {
                    // Расширение — по содержимому: прозрачный PNG под .jpeg потерял бы фон.
                    // id в имени файла: стикеры грузятся подряд, и одно время в миллисекундах
                    // дало бы двум файлам одно имя
                    image = await uploadNovaImage(image, '_' + s.id, image.startsWith('data:image/png') ? 'png' : 'jpeg');
                    s.image = image;
                }
                stickers.push({ id: s.id, name: String(s.name).trim(), image });
            }
            const collage = await uploadNovaImage(await buildStickerCollage(name, stickers), '_' + d.id);

            // Пересохранение пака не должно молча включать выключенный
            const saved = { id: d.id, name, stickers, collage, enabled: cfg.packs.find(p => p.id === d.id)?.enabled !== false };
            const at = cfg.packs.findIndex(p => p.id === d.id);
            if (at >= 0) cfg.packs[at] = saved;
            else cfg.packs.push(saved);
            // Новый пак — сразу и включаем: создали его, чтобы пользоваться
            cfg.enabled = true;
            saveStickerSettings();

            if (stickerDraft === d) {
                Object.assign(d, { isNew: false, savedName: name, name, collage, dirty: false, stickers: stickers.map(s => ({ ...s })) });
                $('#nova-sticker-pack-delete').show();
                renderStickerPackGrid();
            }
            stickerPickerPackId = d.id;
            renderStickerPicker();
            toastr.success(`${t('Набор')} «${name}» ${t('сохранён')}`);
        } catch (e) {
            console.error('[NOVA] Не удалось сохранить стикерпак', e);
            toastr.error(`${t('Не удалось сохранить набор:')} ${errorText(e)}`);
        } finally {
            $btn.prop('disabled', false).text(t('Сохранить'));
        }
    }

    function deleteStickerPackDraft() {
        const d = stickerDraft;
        if (!d || d.isNew) return;
        novaConfirm(`${t('Удалить набор')} «${escapeHtml(d.savedName)}»? ${t('Уже отправленные стикеры останутся в переписках.')}`, () => {
            const cfg = getStickerSettings();
            cfg.packs = cfg.packs.filter(p => p.id !== d.id);
            saveStickerSettings();
            stickerDraft = null;
            $('#nova-view-sticker-pack').removeClass('active');
            renderStickerPicker();
        });
    }

    function closeStickerPackEditor() {
        const close = () => {
            stickerDraft = null;
            $('#nova-view-sticker-pack').removeClass('active');
            renderStickerPicker();
        };
        if (stickerDraft?.dirty) novaConfirm(t('Выйти без сохранения? Изменения в наборе пропадут.'), close, t('Выйти'));
        else close();
    }

    // ── Вырез однотонного фона у стикера ──
    //
    // Фон — самый частый цвет по краю картинки. Стирается всё, что похоже на него и
    // соединено с краем (или вообще всё похожее — галочка «и внутри контура»).
    // Без нейросети: мгновенно и офлайн, но только для однотонного фона.

    // ── Окно одного стикера: обрезка и вырез фона ──
    //
    // Открывается тапом по стикеру в редакторе пака. Раскладка задана прямо в
    // разметке, а не в style.css: на телефоне браузер может держать старый файл
    // стилей в кэше, и окно без него разваливалось.

    const stickerMayHaveAlpha = image => {
        const s = String(image || '');
        return s.startsWith('data:') ? !s.startsWith('data:image/jpeg') : !/\.jpe?g$/i.test(s);
    };

    const SE_BTN = 'flex: 1; padding: 11px 8px; border-radius: 12px; cursor: pointer; font-size: 14px; font-weight: 600; font-family: inherit; display: flex; align-items: center; justify-content: center; gap: 6px;';
    const SE_BTN_PLAIN = `${SE_BTN} background: var(--nova-surface-hover, #192734); color: var(--nova-text, #e7e9ea); border: 1px solid var(--nova-border, #38444d);`;

    function openStickerEditor(sticker, onDone, onDelete) {
        const initial = String(sticker.image || '');
        let base = initial;        // картинка после обрезок, без выреза фона
        let baseData = null;
        let bgOn = false;
        let tol = 12;
        let everywhere = false;

        const $overlay = $(`
            <div class="nova-sticker-editor" style="position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; height: 100dvh; z-index: 100015; display: flex; flex-direction: column; box-sizing: border-box; padding: var(--nova-safe-top, 0px) var(--nova-safe-right, 0px) 0 var(--nova-safe-left, 0px); background: rgba(0,0,0,0.92); font-family: var(--nova-font, sans-serif); color: var(--nova-text, #e7e9ea); overscroll-behavior: contain;">
                <div style="flex: 0 0 auto; padding: 14px 16px 8px; text-align: center; font-size: 15px; font-weight: 600; color: #fff; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(sticker.name || t('Стикер'))}</div>
                <div style="flex: 1 1 auto; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 8px 12px; overflow: hidden;">
                    <canvas class="nova-se-preview" style="display: block; max-width: 100%; max-height: 100%; border-radius: 8px; background-color: #fff; background-image: conic-gradient(#cfcfcf 25%, #fff 0 50%, #cfcfcf 0 75%, #fff 0); background-size: 20px 20px;"></canvas>
                </div>
                <div style="flex: 0 0 auto; display: flex; flex-direction: column; gap: 10px; background: var(--nova-surface, #15202b); border-top: 1px solid var(--nova-border, #38444d); padding: 12px 16px; padding-bottom: calc(12px + var(--nova-safe-bottom, 0px));">
                    <div style="display: flex; gap: 8px;">
                        <button type="button" class="nova-se-crop" style="${SE_BTN_PLAIN}"><i class="fa-solid fa-crop-simple"></i> ${t('Обрезать')}</button>
                        <button type="button" class="nova-se-reset" style="${SE_BTN_PLAIN}"><i class="fa-solid fa-rotate-left"></i> ${t('Сбросить')}</button>
                    </div>
                    <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; color: var(--nova-text, #e7e9ea);">
                        <input type="checkbox" class="nova-se-bg" style="width: 18px; height: 18px; margin: 0; accent-color: var(--nova-accent, #1da1f2);">
                        <span>${t('Убрать фон')}</span>
                    </label>
                    <div class="nova-se-bgopts" style="display: none; flex-direction: column; gap: 8px; padding-left: 26px;">
                        <label style="display: flex; flex-direction: column; gap: 6px; font-size: 14px; color: var(--nova-text, #e7e9ea);">
                            <span>${t('Порог')}: <b class="nova-se-val">${tol}</b></span>
                            <input type="range" class="nova-se-tol" min="0" max="50" step="1" value="${tol}" style="width: 100%; accent-color: var(--nova-accent, #1da1f2);">
                        </label>
                        <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; color: var(--nova-text, #e7e9ea);">
                            <input type="checkbox" class="nova-se-inside" style="width: 18px; height: 18px; margin: 0; accent-color: var(--nova-accent, #1da1f2);">
                            <span>${t('И внутри контура')}</span>
                        </label>
                    </div>
                    <div style="display: flex; gap: 8px;">
                        <button type="button" class="nova-se-delete" style="${SE_BTN} flex: 0 0 auto; padding: 11px 14px; background: transparent; color: #f44336; border: 1px solid #f44336;" title="${t('Убрать стикер')}"><i class="fa-solid fa-trash"></i></button>
                        <button type="button" class="nova-se-cancel" style="${SE_BTN_PLAIN}">${t('Отмена')}</button>
                        <button type="button" class="nova-se-apply" style="${SE_BTN} background: var(--nova-accent, #1da1f2); color: #fff; border: none; font-weight: 700;">${t('Готово')}</button>
                    </div>
                </div>
            </div>
        `);
        ($('#nova-backdrop').length ? $('#nova-backdrop') : $('body')).append($overlay);
        $('body').addClass('nova-cropper-open');

        const preview = $overlay.find('.nova-se-preview')[0];
        const pctx = preview.getContext('2d');
        let raf = 0;
        const render = () => {
            if (!baseData) return;
            pctx.putImageData(bgOn ? eraseBackground(baseData, tol, everywhere) : baseData, 0, 0);
        };
        const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); };
        const load = () => loadImageElement(stickerSrc(base)).then(img => {
            const c = document.createElement('canvas');
            c.width = img.naturalWidth;
            c.height = img.naturalHeight;
            const g = c.getContext('2d', { willReadFrequently: true });
            g.drawImage(img, 0, 0);
            baseData = g.getImageData(0, 0, c.width, c.height);
            preview.width = c.width;
            preview.height = c.height;
            render();
        }).catch(() => toastr.error(t('Не удалось прочитать изображение')));
        load();

        const close = () => {
            cancelAnimationFrame(raf);
            $overlay.remove();
            $(document).off('keydown.novaStickerEditor');
            if (!$('.nova-cropper').length) $('body').removeClass('nova-cropper-open');
        };

        $overlay.find('.nova-se-crop').on('click', () => {
            openImageCropper(base, { free: true, keepAlpha: stickerMayHaveAlpha(base), outMax: NOVA_STICKER_MAX_DIM, title: t('Обрежьте стикер') }, dataUrl => {
                base = dataUrl;
                // кроппер снял блокировку прокрутки, а окно стикера ещё открыто
                $('body').addClass('nova-cropper-open');
                load();
            });
        });
        $overlay.find('.nova-se-reset').on('click', () => {
            base = initial;
            bgOn = false;
            $overlay.find('.nova-se-bg').prop('checked', false);
            $overlay.find('.nova-se-bgopts').hide();
            load();
        });
        $overlay.find('.nova-se-bg').on('change', function() {
            bgOn = this.checked;
            $overlay.find('.nova-se-bgopts').css('display', bgOn ? 'flex' : 'none');
            schedule();
        });
        $overlay.find('.nova-se-tol').on('input', function() {
            tol = Number(this.value) || 0;
            $overlay.find('.nova-se-val').text(tol);
            schedule();
        });
        $overlay.find('.nova-se-inside').on('change', function() {
            everywhere = this.checked;
            schedule();
        });
        $overlay.find('.nova-se-cancel').on('click', close);
        $overlay.find('.nova-se-delete').on('click', () => { close(); onDelete(); });
        $overlay.find('.nova-se-apply').on('click', () => {
            if (!bgOn && base === initial) { close(); return; }
            let out = base;
            if (bgOn && baseData) {
                const c = document.createElement('canvas');
                c.width = baseData.width;
                c.height = baseData.height;
                c.getContext('2d').putImageData(eraseBackground(baseData, tol, everywhere), 0, 0);
                out = c.toDataURL('image/png');
            }
            close();
            onDone(out);
        });
        // Escape закрывает только верхнее окно: при открытом кроппере — его
        $(document).on('keydown.novaStickerEditor', e => {
            if (e.key === 'Escape' && !$('.nova-cropper').length) close();
        });
    }

    function bindStickerEvents() {
        $('#nova-sticker-pack-back-btn').on('click', closeStickerPackEditor);
        $('#nova-sticker-pack-name').on('input', function() {
            if (!stickerDraft) return;
            stickerDraft.name = $(this).val();
            markStickerDraftChanged();
        });

        $('#nova-sticker-pack-add').on('click', () => {
            if (stickerDraft && stickerDraft.stickers.length < NOVA_STICKERS_PER_PACK) $('#nova-sticker-pack-files').trigger('click');
        });
        $('#nova-sticker-pack-files').on('change', async function() {
            const files = [...(this.files || [])];
            this.value = '';
            await addStickerFiles(files);
        });

        // Имя правим без перерисовки сетки — иначе поле теряло бы фокус на каждой букве
        $('#nova-sticker-pack-grid').on('input', '.nova-sticker-edit-name', function() {
            const id = String($(this).closest('.nova-sticker-edit-cell').attr('data-sticker'));
            const sticker = stickerDraft?.stickers.find(s => s.id === id);
            if (!sticker) return;
            sticker.name = $(this).val();
            markStickerDraftChanged();
        });
        $('#nova-sticker-pack-grid').on('click', '.nova-sticker-edit-thumb', function() {
            const d = stickerDraft;
            const id = String($(this).closest('.nova-sticker-edit-cell').attr('data-sticker'));
            const sticker = d?.stickers.find(s => s.id === id);
            if (!sticker) return;
            openStickerEditor(sticker, image => {
                if (stickerDraft !== d) return;
                sticker.image = image;
                markStickerDraftChanged();
                renderStickerPackGrid();
            }, () => {
                if (stickerDraft !== d) return;
                d.stickers = d.stickers.filter(s => s.id !== id);
                markStickerDraftChanged();
                renderStickerPackGrid();
            });
        });

        $('#nova-sticker-pack-save').on('click', saveStickerPackDraft);
        $('#nova-sticker-pack-delete').on('click', deleteStickerPackDraft);
    }

    /**
     * Сообщение ЛС одной строкой — для истории переписки в промпте и для вставки в чат.
     * Служебные пометки на языке ролевой: в чат они попадают как есть.
     */
    function describeDMMessage(msg) {
        return describeDMMessageCore(msg, { L: NovaPrompts.rp(), getDMTheme, formatMoney });
    }

    /** Валюта перевода от персонажа (логика в lib/text-utils.js). */
    function resolveTransferCurrency(raw, thread) {
        return resolveTransferCurrencyCore(raw, thread, NOVA_CURRENCIES, DEFAULT_CURRENCY);
    }

    function formatMoney(amount, currency = DEFAULT_CURRENCY, locale = 'ru-RU') {
        return formatMoneyCore(amount, currency, locale, NOVA_CURRENCIES);
    }

    // Перевод рисуем карточкой, а не текстом — это отдельное событие, а не реплика
    const renderTransferCard = (transfer, isUser) => markup.renderTransferCard(transfer, isUser);

    // Единая карточка по центру переписки — как системное сообщение «предложить фото
    // профиля» в Телеграме: круглое превью, текст и кнопка «Посмотреть фото» внутри
    // одной плашки, а не пузырь диалога ни от одной из сторон.
    const renderAvatarSuggestionCard = (a, b) => markup.renderAvatarSuggestionCard(a, b);

    // Та же карточка, что у предложки аватара (переиспользуем классы .nova-avatar-suggestion-*
    // целиком — визуально это тот же стиль уведомления по центру переписки), просто другой
    // текст и без статуса pending/accepted/declined — тут нечего решать, юзер уже поставил обои.
    const renderWallpaperChangeCard = (a, b) => markup.renderWallpaperChangeCard(a, b);

    // Та же карточка-уведомление, но вместо фото — сам свотч темы (её градиент),
    // без кнопки "посмотреть фото" — смотреть тут особо не на что, фон уже виден вокруг.
    const renderThemeChangeCard = (a, b) => markup.renderThemeChangeCard(a, b);

    // Пикер тем — сетка превьюшек (свотч из фона темы + два кружка цветов пузырей),
    // та же оверлей-механика, что у модалки плейлиста (append/remove из #nova-backdrop).
    function openThemePickerModal(thread) {
        $('#nova-theme-picker-overlay').remove();
        const activeId = thread.theme || 'default';
        const tiles = NOVA_DM_THEMES.map(t => `
            <div class="nova-theme-tile ${t.id === activeId ? 'active' : ''}" data-theme-id="${t.id}">
                <div class="nova-theme-swatch nova-theme-art nova-theme-art-${escapeHtml(t.id)}" style="background: ${t.background || 'var(--nova-bg)'};">
                    <span class="nova-theme-swatch-bubble" style="background: ${t.userBubble || 'var(--nova-accent)'};"></span>
                    <span class="nova-theme-swatch-bubble" style="background: ${t.otherBubble || 'var(--nova-surface-hover)'};"></span>
                </div>
                <div class="nova-theme-tile-name">${escapeHtml(t.name)}</div>
            </div>
        `).join('');
        const html = `
            <div id="nova-theme-picker-overlay" class="nova-folder-overlay active" style="z-index: 9999; justify-content: center; align-items: center; padding: 20px; box-sizing: border-box; background: rgba(0,0,0,0.6);">
                <div class="nova-theme-picker-modal">
                    <div class="nova-playlist-modal-header">
                        <div class="nova-playlist-modal-title">${t('Тема чата')}</div>
                        <i class="fa-solid fa-xmark nova-playlist-modal-close"></i>
                    </div>
                    <div class="nova-theme-picker-grid">${tiles}</div>
                </div>
            </div>
        `;
        $('#nova-backdrop').append(html);

        $('#nova-theme-picker-overlay').on('click', function(e) { if (e.target === this) $(this).remove(); });
        $('.nova-theme-picker-modal .nova-playlist-modal-close').on('click', () => $('#nova-theme-picker-overlay').remove());
        $('.nova-theme-tile').on('click', function() {
            const themeId = $(this).data('theme-id');
            $('#nova-theme-picker-overlay').remove();
            applyDMTheme(thread, themeId);
        });
    }

    /** Применяет тему, кладёт уведомление в переписку и зовёт персонажа отреагировать. */
    function applyDMTheme(thread, themeId) {
        chatBridge.scheduleSync(false); // карточки SMS в чате — в цветах переписки
        if ((thread.theme || 'default') === themeId) return;
        thread.theme = themeId;
        thread.messages.push({
            text: '',
            themeChange: { themeId },
            sender: 'user',
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
        saveFeed();
        openSingleDM(thread);
        // Тут нечего показывать модели — не картинка, просто факт смены темы;
        // характер должен сам среагировать на её название/настроение из истории.
        generateDMResponse(thread);
    }

    /** Инструкция про решение по аватару — пусто, если в треде нет нерешённого предложения. */
    function buildAvatarSuggestionInstruction(thread) {
        const pending = [...(thread?.messages || [])].reverse().find(m => m.avatarSuggestion?.status === 'pending');
        if (!pending) return '';
        return NovaPrompts.avatarSuggestionInstructionBlock();
    }

    /**
     * Ищет NPC-редактируемого персонажа по хэндлу в реальных карточках чата —
     * то же самое, что строит "Персонажи чата" (renderCharsTab), только без рендера.
     * Нужен, чтобы записать custom_avatar в charProfiles на верный ключ (memberId).
     */
    function findCharMemberIdByHandle(handle) {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!stContext) return null;
        const charProfiles = stContext.extensionSettings?.NOVA?.charProfiles || {};
        const { characters, groups, characterId, groupId } = stContext;
        const key = normHandle(handle);

        const activePersona = getActivePersonaEntry();
        const personaProfile = (activePersona && charProfiles[activePersona.id]) || {};
        const personaHandle = personaProfile.handle || `@${transliterate(stContext.name1 || 'user')}`;
        if (normHandle(personaHandle) === key) return activePersona ? activePersona.id : ensureActivePersonaId();

        const matchChar = char => {
            const genProfile = charProfiles[char.avatar] || {};
            const h = genProfile.handle || `@${transliterate(char.name || 'user')}`;
            return normHandle(h) === key ? char.avatar : null;
        };

        if (groupId && groups) {
            const group = groups.find(g => g.id === groupId || String(g.id) === String(groupId));
            for (const memberId of (group?.members || [])) {
                const char = characters?.find(c => c.avatar === memberId || String(c.id) === String(memberId));
                if (char) {
                    const found = matchChar(char);
                    if (found) return found;
                }
            }
        } else if (characterId !== undefined && characters?.[characterId]) {
            const found = matchChar(characters[characterId]);
            if (found) return found;
        }
        return null;
    }

    /**
     * Применяет принятый аватар — NPC или реальному персонажу/персоне чата,
     * и синхронизирует уже сохранённые посты/переписку, где старая аватарка
     * могла закешироваться (см. syncProfilePosts).
     */
    function applySuggestedAvatar(handle, imagePath) {
        const npc = getAllFolders().flatMap(f => f.npcs).find(n => normHandle(n.handle) === normHandle(handle));
        if (npc) {
            npc.avatar = imagePath;
            saveFolders();
            syncProfilePosts(handle, { handle, name: npc.name, avatar: imagePath });
            return true;
        }

        const memberId = findCharMemberIdByHandle(handle);
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (memberId && ctx) {
            if (!ctx.extensionSettings.NOVA) ctx.extensionSettings.NOVA = {};
            if (!ctx.extensionSettings.NOVA.charProfiles) ctx.extensionSettings.NOVA.charProfiles = {};
            const existing = ctx.extensionSettings.NOVA.charProfiles[memberId] || {};
            ctx.extensionSettings.NOVA.charProfiles[memberId] = { ...existing, custom_avatar: imagePath };
            ctx.saveSettingsDebounced();
            syncProfilePosts(handle, { handle, name: existing.name, avatar: imagePath });
            return true;
        }

        return false;
    }

    /**
     * Разбирает решение по предложенному аватару, вычищает тег из текста, при
     * согласии применяет новый аватар. Ищет ПОСЛЕДНЕЕ нерешённое предложение в
     * треде — при обычной переписке 1-на-1 оно всегда единственное.
     */
    function absorbAvatarDecision(item, thread) {
        if (!item) return;
        const found = extractAvatarDecisionTag(item.text);
        if (!found) return;
        // См. комментарий в absorbRelationshipTag — режем относительно found.source
        item.text = String(found.source).replace(found.tag, '').replace(/\s{2,}/g, ' ').trim();

        const pending = [...(thread?.messages || [])].reverse().find(m => m.avatarSuggestion?.status === 'pending');
        if (!pending) return;

        const accepted = !!found.data.accept;
        pending.avatarSuggestion.status = accepted ? 'accepted' : 'declined';
        if (accepted) applySuggestedAvatar(thread.handle, pending.avatarSuggestion.image);
    }

    /**
     * Лента для промпта личных сообщений. Раньше в DM уходил только контекст РП и переписка,
     * поэтому персонажи не знали о постах игрока и переспрашивали то, что он уже написал в ленте.
     * Посты самого игрока помечаем отдельно — на них и реагируют.
     */
    function buildFeedContextForDM(userHandle, limit = getHistoryLimit('feed_history_size')) {
        const lines = [];
        for (const post of feedPosts.slice(0, limit)) {
            if (!post) continue;
            const text = String(post.text || '').replace(/\s+/g, ' ').trim();
            const extras = describePostExtras(post);
            if (!text && !extras) continue;
            const isUser = normHandle(post.handle) === normHandle(userHandle);
            const image = post.image ? ' [with image]' : '';
            // Маркер должен дословно совпадать с тем, на который ссылается промпт ЛС
            lines.push(`${isUser ? ">>> PLAYER'S POST" : post.handle}: ${text.slice(0, 200)}${image}${extras}`);
        }
        for (const story of stories.filter(s => isStoryAlive(s, rpClock))) {
            const isUser = normHandle(story.handle) === normHandle(userHandle);
            lines.push(`${isUser ? ">>> PLAYER'S STORY" : `${story.handle} (story)`}${story.friends ? ' (close friends only)' : ''}: ${describeStory(story, NovaPrompts.rp().chat)}`);
        }
        return lines.join('\n');
    }

    /**
     * Хвост переписки для промпта. Раньше уходил ВЕСЬ тред: промпт рос с каждым
     * сообщением, пока не упирался в лимит провайдера — отсюда 429 и обрывы JSON
     * на длинных переписках. Режем с конца: свежие сообщения важнее давних, а то,
     * что выпало, всё равно попадает в основной чат через синхронизацию.
     */
    function recentDMMessages(thread) {
        const limit = getHistoryLimit('dm_history_size');
        const messages = thread?.messages || [];
        return limit === Infinity ? messages : messages.slice(-limit);
    }

    /**
     * Переписки, по которым прямо сейчас идёт запрос к модели.
     *
     * Раньше защиты не было вовсе: два быстрых нажатия «отправить» (или отправка
     * поверх ещё не пришедшего ответа) запускали два параллельных запроса. Оба
     * вешали свой «печатает…», оба потом писали в thread.messages и звали saveFeed —
     * кто последний, тот и прав, а лишние реплики оставались висеть.
     *
     * Ключ — ХЭНДЛ, а не индекс: пока идёт запрос, тред может переехать в списке
     * (он сортируется по свежести), и индекс начнёт указывать на другую переписку.
     */
    const dmGenerationInFlight = new Set();

    function dmGenerationKey(thread) {
        return `${loadedFeedChatId}|` + (normHandle(thread?.handle || '') || String(thread?.name || ''));
    }

    function isDMGenerating(thread) {
        return dmGenerationInFlight.has(dmGenerationKey(thread));
    }

    /** Кнопка отправки заблокирована, пока по ОТКРЫТОЙ переписке идёт генерация. */
    function syncDMSendButton(thread) {
        if (!thread || $('#nova-view-single-dm').attr('data-thread-handle') !== thread.handle) return;
        $('#nova-single-dm-reply-btn').prop('disabled', isDMGenerating(thread));
    }

    /**
     * @param {object|null} userCommand — результат parseUserDMCommand, когда этот
     *   заход запущен командой (/фото, /музыка, /плейлист): модель сначала
     *   оформляет ЕГО сообщение нужным тегом, потом как обычно реагирует.
     */
    async function generateDMResponse(ref, imageDataUrl = null, userCommand = null) {
        const thread = resolveThread(ref);
        if (!thread) return;

        // Страховка для остальных точек входа (перевод, обои, аватарка, перегенерация):
        // сообщение оттуда уже лежит в треде, поэтому просто не даём запустить второй
        // запрос поверх первого — ответ придёт на весь накопившийся хвост разом.
        const key = dmGenerationKey(thread);
        if (dmGenerationInFlight.has(key)) return;
        dmGenerationInFlight.add(key);
        syncDMSendButton(thread);
        const hold = holdFeed();
        thread.messages.forEach(m => delete m.noReply);
        dmTyping.add(thread.messages);
        try {
            await generateDMResponseInner(hold, imageDataUrl, thread, userCommand);
        } catch (e) {
            failDMResponse(e, hold, thread, userCommand);
        } finally {
            dmTyping.delete(thread.messages);
            dmGenerationInFlight.delete(key);
            hold.release();
            chatBridge.scheduleFlush();
            syncDMSendButton(thread);
            // Кнопка «Повторить» ждала конца запроса
            if (thread.messages.at(-1)?.noReply && hold.isOpen() && isViewingThread(thread)) openSingleDM(thread);
        }
    }

    /**
     * Запрос не прошёл. Простой текст возвращаем в поле ввода — его удобно поправить.
     * Всё остальное (вложения, занятое поле, открыта другая переписка) остаётся
     * в переписке с кнопкой «Повторить»: так ничего не теряется.
     */
    function failDMResponse(e, hold, thread, userCommand) {
        console.error("[NOVA] DM generation failed", e);
        toastr.error(t("Ошибка в DM:") + " " + describeApiError(e));
        dmTyping.delete(thread.messages);

        const count = countUnanswered(thread.messages);
        const sent = thread.messages.slice(thread.messages.length - count);
        const viewing = hold.isOpen() && isViewingThread(thread);
        const $input = $('#nova-single-dm-reply-input');
        const free = viewing && !String($input.val() || '').trim() && !pendingImages.dm;
        const text = free ? textToRestore(sent, userCommand?.raw) : null;
        if (text !== null) {
            thread.messages.splice(-count);
            $input.val(text);
            dmVoiceMode = !!sent.at(-1).voice;
        } else {
            // Описание кадра писала бы модель — без неё рисуем по словам игрока
            sent.forEach(settleImage);
            if (count) sent.at(-1).noReply = true;
        }
        hold.save();
        if (viewing) openSingleDM(thread);
    }

    async function generateDMResponseInner(hold, imageDataUrl, thread, userCommand = null) {

        // Своя картинка уходит непосредственно перед этим вызовом, но не обязательно
        // ПОСЛЕДНИМ сообщением треда — при серии из нескольких строк фото висит на
        // первой, а следом могли лечь ещё текстовые реплики. Ищем именно сообщение
        // с картинкой и без подписи, а не «последнее», чтобы подпись не улетела не туда.
        const ownImageMsg = imageDataUrl
            ? [...thread.messages].reverse().find(m => m.sender === 'user' && m.image && !m.imagePrompt)
            : null;

        const activeProfiles = getActiveProfiles();
        const userProfile = activeProfiles.find(ap => ap.isUser) || { name: 'User', handle: '@user', desc: '' };
        const userInfo = `${userProfile.name} (${userProfile.handle}) — THIS IS THE USER YOU ARE TEXTING. ${userProfile.desc || ''}`;
        
        let profileInfo = '';
        let prompt = '';
        const stickerCtx = await prepareStickerContext(!!thread.isGroup);

        if (thread.isGroup) {
            const participantsProfiles = activeProfiles.filter(p => thread.participants.includes(p.handle));
            profileInfo = participantsProfiles.map(p => promptProfileLine(p)).join('\n\n');

            const messageHistory = recentDMMessages(thread).map(m => {
                const senderName = m.sender === 'user' ? userProfile.handle : (m.sender_handle || m.sender);
                return `${senderName}: ${describeDMMessage(m)}`;
            }).join('\n');

            const chatContext = await getChatContext(thread);
            prompt = NovaPrompts.generateGroupDMReply(profileInfo, messageHistory, chatContext, userInfo, thread.name, !!imageDataUrl, buildFeedContextForDM(userProfile.handle), buildImageInstruction('dm') + buildRelationshipInstruction(userProfile.handle, 'dm', thread.isGroup ? thread.participants : [thread.handle]) + buildAvatarSuggestionInstruction(thread) + buildMusicInstruction() + buildUserCommandInstruction(userCommand) + stickerCtx.instruction + NovaPrompts.messageExtrasBlock(REACTIONS, !!thread.isGroup) + buildDMFreshness(thread));
        } else {
            const profile = activeProfiles.find(ap => ap.handle.toLowerCase() === thread.handle.toLowerCase());
            
            profileInfo = profile
                ? promptProfileLine(profile)
                : `${thread.name} (${thread.handle}): Unknown profile.`;

            const messageHistory = recentDMMessages(thread).map(m => {
                return `${m.sender === 'user' ? userProfile.handle : thread.handle}: ${describeDMMessage(m)}`;
            }).join('\n');

            const chatContext = await getChatContext(thread);
            prompt = NovaPrompts.generateDMReply(profileInfo, messageHistory, chatContext, userInfo, !!imageDataUrl, buildFeedContextForDM(userProfile.handle), buildImageInstruction('dm') + buildRelationshipInstruction(userProfile.handle, 'dm', thread.isGroup ? thread.participants : [thread.handle]) + buildAvatarSuggestionInstruction(thread) + buildMusicInstruction() + buildUserCommandInstruction(userCommand) + stickerCtx.instruction + NovaPrompts.messageExtrasBlock(REACTIONS, !!thread.isGroup) + buildDMFreshness(thread));
        }

        if (hold.isOpen() && isViewingThread(thread)) showDMTyping();

        // Листы стикеров — последними: промпт так и говорит модели, где они
        const requestImages = [...(imageDataUrl ? [imageDataUrl] : []), ...stickerCtx.images];
        const data = await callAIForJson(prompt, requestImages, d => d && (d.text || d.messages || d.reaction || d.reactions));

        dmTyping.delete(thread.messages);

        // Кладём в то же поле, что читает кнопка «промпт» у сгенерированных фото —
        // одна и та же кнопка показывает и промпт ИИ, и подпись собственного фото
        const caption = String(data.image_caption || '').trim();
        if (ownImageMsg && caption) ownImageMsg.imagePrompt = caption;

        // Фото по команде /фото: слот игрока уже лежит в треде со спиннером
        // (buildUserCommandMessage), модель этим же ответом прислала для него
        // "user_photo" — те же поля, что и в её собственном теге фото
        // (imageInstructionBlock), просто отдельным объектом, а не <img>-тегом
        // внутри текста: тут ему и вкладывать некуда, сообщение игрока уже своё.
        const commandPhotoMsg = userCommand?.type === 'photo'
            ? [...thread.messages].reverse().find(m => m.awaitingCommandPhoto)
            : null;
        if (commandPhotoMsg) {
            delete commandPhotoMsg.awaitingCommandPhoto;
            const userPhoto = (data.user_photo && typeof data.user_photo === 'object') ? data.user_photo : {};
            // Промпта нет — рисуем по описанию самого игрока, оно хуже как
            // промпт для генератора, но лучше, чем не сгенерировать вообще
            commandPhotoMsg.image_prompt = String(userPhoto.prompt || '').trim() || userCommand.description;
            commandPhotoMsg.image_opts = {
                aspect_ratio: String(userPhoto.aspect_ratio || '').trim(),
                image_size: String(userPhoto.image_size || '').trim(),
                style: String(userPhoto.style || '').trim(),
            };
        }

        // /музыка и /плейлист: карточка уже видна с тем, что игрок ввёл дословно —
        // подменяем названия на нормализованные модель ("user_tracks"), если она
        // их прислала. Считаем совпадением только ТОЧНО то же число строк: если
        // модель вернула больше/меньше, чем было треков, доверять порядку нельзя —
        // остаётся то, что ввёл игрок, целым и невредимым.
        const commandMusicMsg = (userCommand && userCommand.type !== 'photo')
            ? [...thread.messages].reverse().find(m => m.awaitingTrackCorrection)
            : null;
        if (commandMusicMsg) {
            delete commandMusicMsg.awaitingTrackCorrection;
            const corrected = Array.isArray(data.user_tracks)
                ? data.user_tracks.map(t => String(t || '').trim()).filter(Boolean)
                : [];
            if (corrected.length === commandMusicMsg.musicShare.tracks.length) {
                commandMusicMsg.musicShare.tracks = corrected;
            }
            recordSharedTracks(commandMusicMsg.musicShare.tracks);
        }

        const reacted = applyModelReactions(thread.messages, data, handle => {
            if (!thread.isGroup) return { handle: thread.handle, name: thread.name };
            const author = handle && resolveAuthorProfile(handle, activeProfiles);
            return author && !author.isUser && (thread.participants || []).some(h => normHandle(h) === normHandle(author.handle)) ? author : null;
        });

        let newMessages = data.messages ? data.messages : [data.text];
        // Считаем реально добавленные: часть ответов модели отсеивается как пустая,
        // и по длине исходного массива потом не найти, что именно легло в тред
        const addedMessages = [];

        newMessages.forEach(msgItem => {
            if (!msgItem) return;

            let text = '';
            let senderName = thread.name;
            let senderHandle = thread.handle;

            if (thread.isGroup && typeof msgItem === 'object') {
                // Find actual profile from active profiles based on handle (регистр/@ не важны)
                let rawHandle = msgItem.sender_handle ?? msgItem.author_handle;
                // Хэндл самой беседы вместо участника — берём первого из состава
                if (rawHandle && normHandle(rawHandle) === normHandle(thread.handle)) {
                    rawHandle = (thread.participants || [])[0] || rawHandle;
                }
                const p = resolveAuthorProfile(rawHandle, activeProfiles, msgItem.sender_name);
                senderHandle = p.handle;
                senderName = p.name;
                text = stripInlineSenderPrefix(msgItem.text, p.handle);
            } else if (typeof msgItem === 'object') {
                text = msgItem.text;
            } else {
                text = msgItem;
            }

            // Персонаж может прислать перевод вместо/вместе с текстом
            const transferAmount = Math.round(Number(msgItem?.transfer?.amount ?? msgItem?.transfer));
            const hasTransfer = Number.isFinite(transferAmount) && transferAmount > 0;
            // Фото по команде юзера ("image_prompt" полем, не тегом в тексте — см.
            // "Equivalent alternative" в imageInstructionBlock) может прийти с пустым
            // "text" — это ожидаемо для одиночного фото. Раньше пустой text без
            // перевода отбрасывал сообщение целиком, теряя это самое фото.
            const hasImagePrompt = typeof msgItem === 'object' && !!String(msgItem.image_prompt || '').trim();
            // Неизвестное имя или выключенные стикеры — поле просто игнорируется
            const sticker = typeof msgItem === 'object' ? resolveStickerByName(msgItem.sticker) : null;

            if (!text && !hasTransfer && !hasImagePrompt && !sticker) return;

            const pushSticker = () => {
                if (!sticker) return;
                const stickerMsg = {
                    text: '',
                    sticker,
                    sender: 'npc',
                    sender_name: senderName,
                    sender_handle: senderHandle,
                    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                };
                thread.messages.push(stickerMsg);
                addedMessages.push(stickerMsg);
            };
            // Стикер без текста — сообщение целиком; с текстом — отдельным следом за ним
            if (!text && !hasTransfer && !hasImagePrompt) {
                pushSticker();
                return;
            }

            const transferCurrency = resolveTransferCurrency(msgItem?.transfer?.currency, thread);

            const added = {
                text: text,
                transfer: hasTransfer ? {
                    amount: transferAmount,
                    currency: transferCurrency,
                    note: String(msgItem?.transfer?.note || '').trim(),
                } : undefined,
                sender: 'npc',
                sender_name: senderName,
                sender_handle: senderHandle,
                // Описание фото от модели — картинку дорисовываем ниже, когда
                // весь пакет сообщений уже разобран
                image_prompt: typeof msgItem === 'object' ? msgItem.image_prompt : undefined,
                voice: (typeof msgItem === 'object' && msgItem.voice === true) || undefined,
                time: new Date().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})
            };
            thread.messages.push(added);
            addedMessages.push(added);
            pushSticker();

            // Про перевод не уведомляем: карточка в переписке и так его показывает
        });

        // Тег вырезаем всегда, даже если генерация выключена или бюджет исчерпан —
        // см. комментарий у аналогичного места в generateFeed
        addedMessages.forEach(absorbImageTag);
        addedMessages.forEach(m => absorbRelationshipTag(m, hold.chatId));
        addedMessages.forEach(absorbMusicTag);
        addedMessages.forEach(m => absorbAvatarDecision(m, thread));
        // Голосовое — только голос: с фото, переводом или треком остаётся обычным сообщением
        addedMessages.forEach(m => { if (m.voice && (m.image_prompt || m.transfer || m.musicShare || !m.text)) delete m.voice; });

        // Отсеиваем те, кому нельзя картинки, и вычисляем, кто реально получит
        // фото в этом заходе — ДО рендера, чтобы у них сразу стоял спиннер, а не
        // пустое место, которое через секунду дёрнется. Фото игрока по команде
        // /фото лежит не в addedMessages (оно попало в тред ещё до запроса), но
        // рисуется тем же конвейером — добавляем его сюда явно и первым.
        const photoTargets = [
            ...(commandPhotoMsg ? [commandPhotoMsg] : []),
            ...addedMessages.filter(m => canAttachPhoto(m.sender_handle || m.handle || '')),
        ];
        const imageTargets = getImageGenTargets(photoTargets);
        imageTargets.forEach(m => { m.imagePending = true; });
        addedMessages.forEach(m => { if (!imageTargets.includes(m)) delete m.image_prompt; });

        // Текст показываем сразу, не дожидаясь картинок: пользователь читает
        // ответ, пока фото ещё генерируются на своих местах.
        // Чат уже другой: сверка с чатом ролевой эти сообщения не увидит — помечаем сами
        if (!hold.isOpen() && getChatBridgeSettings().out) addedMessages.forEach(m => { m.toChat = 1; });
        hold.save();
        const viewing = () => hold.isOpen() && isViewingThread(thread);
        const renderThread = () => {
            if (viewing()) openSingleDM(thread);
            else if (hold.isOpen()) renderDMs();
        };

        if (viewing()) {
            openSingleDM(thread);
        } else {
            thread.unread += addedMessages.length;
            updateUnreadBadge();
            renderDMs();
            if (addedMessages.length) toastr.success(`${t('Новое сообщение от')} ${thread.name}!`);
            else reacted.forEach(r => toastr.info(`${r.name}: ${r.e}`));
        }

        if (imageTargets.length) {
            await attachGeneratedImages(photoTargets, () => {
                hold.save();
                renderThread();
            }, hold);
        }
    }

    /**
     * Что уже было в ленте. Без этого модель не видит собственных прошлых постов
     * и на каждой генерации заходит на те же темы по новому кругу.
     */
    function buildRecentPostsContext(limit = getHistoryLimit('feed_history_size')) {
        const lines = [];
        for (const post of feedPosts.slice(0, limit)) {
            if (!post) continue;
            const text = String(post.text || '').replace(/\s+/g, ' ').trim();
            const extras = describePostExtras(post);
            if (text || extras) lines.push(`${post.handle}: ${text.slice(0, 160)}${extras}`);
            for (const reply of (post.replies || []).slice(0, 2)) {
                const replyText = String(reply?.text || '').replace(/\s+/g, ' ').trim();
                if (replyText) lines.push(`  ${reply.handle}: ${replyText.slice(0, 100)}`);
            }
        }
        const user = normHandle(getUser().handle);
        for (const story of stories.filter(s => isStoryAlive(s, rpClock) && normHandle(s.handle) !== user)) {
            lines.push(`${story.handle} (story): ${describeStory(story, NovaPrompts.rp().chat)}`);
        }
        return lines.join('\n');
    }

    // Окно «Новый пост» (lib/composer.js) — создаётся вместе с панелью, в bindPanelEvents
    let postComposer = null;

    /** Поля картинки поста — то, что переезжает из черновика в пост и обратно. */
    function pickPostPhoto(item) {
        if (!item?.image) return null;
        const photo = { image: item.image, thumbnail: item.thumbnail || item.image };
        // Своя фотка: промпта генерации нет, перегенерировать и листать версии нечего
        if (item.userPhoto) return { ...photo, userPhoto: true };
        if (item.imagePrompt) photo.imagePrompt = item.imagePrompt;
        if (item.imageVersions) {
            photo.imageVersions = item.imageVersions;
            photo.imageVersionIndex = item.imageVersionIndex || 0;
        }
        return photo;
    }

    /** Файл картинки → data URL: без него модель не увидит фото и отреагирует вслепую. */
    async function readPostPhoto(path) {
        try {
            return `data:image/jpeg;base64,${await referenceToBase64(path)}`;
        } catch (e) {
            console.warn('[NOVA] Не удалось прочитать фото поста', e);
            return '';
        }
    }

    // Чаты, в которых сейчас обновляется лента. Раньше замком служил сам значок загрузки,
    // а он пропадал при любой перерисовке — и запускался второй запрос
    const feedGenerating = new Set();
    const isFeedGenerating = () => feedGenerating.has(loadedFeedChatId);

    function showFeedLoader() {
        $('#nova-feed-loader').remove();
        $('#nova-feed-container').prepend(`<div id="nova-feed-loader" class="nova-loading" style="padding: 16px; border-bottom: 1px solid var(--nova-border); display: flex; justify-content: center; gap: 12px; align-items: center;"><i class="fa-solid fa-spinner fa-spin nova-spinner" style="font-size: 20px; color: var(--nova-accent);"></i><span style="color: var(--nova-text-muted);">${t('Генерация ленты...')}</span></div>`);
    }

    /** @param {(hold: object) => void} [attachment.onFail] что сделать при ошибке вместо возврата поста в окно */
    async function generateFeed(userPostText = null, attachment = {}) {
        if (isFeedGenerating()) return;
        const hold = holdFeed();
        const key = hold.chatId;
        let placed = false;
        const finish = () => {
            feedGenerating.delete(key);
            if (!isFeedGenerating()) $('#nova-feed-loader').remove();
        };
        feedGenerating.add(key);
        showFeedLoader();
        try {
            await generateFeedInner(userPostText, attachment || {}, hold, () => { placed = true; finish(); });
        } catch (e) {
            console.error("[NOVA] AI processing failed", e);
            toastr.error(t("Ошибка генерации:") + " " + describeApiError(e));
            // Пост не ушёл — возвращаем его в окно вместе с вложениями
            const { onFail, photo = null, music = null, poll = null } = attachment || {};
            if (placed) console.warn('[NOVA] Посты уже в ленте, возвращать нечего');
            else if (onFail) onFail(hold);
            else if (userPostText || photo || music || poll) postComposer?.restore({ text: userPostText || '', photo, music, poll });
            if (hold.isOpen()) renderFeed();
        } finally {
            finish();
            hold.release();
        }
    }

    async function generateFeedInner(userPostText, attachment, hold, finish) {
        const { photo = null, imageDataUrl = '', music = null, poll = null } = attachment;
        const hasUserPost = !!(userPostText || photo || music || poll);

        const activeProfiles = getActiveProfiles();
        if (activeProfiles.length === 0) {
            toastr.warning(t("Нет активных профилей для генерации постов."));
            attachment.onFail?.(hold);
            return;
        }

        const profilesInfo = activeProfiles.map(p => promptProfileLine(p, { bullet: true })).join('\n');

        // Эти сообщения уйдут ниже отдельным блоком — из текста чата их строки убираем
        const chatContext = await getChatContext({ messages: dmThreads.flatMap(thread => (thread.messages || []).slice(-RECENT_DMS)) });
        const userHandle = activeProfiles.find(ap => ap.isUser)?.handle || '@user';
        
        const recentDMsContext = dmThreads.map(t => {
            if (!t.messages || t.messages.length === 0) return null;
            const msgs = t.messages.slice(-RECENT_DMS).map(m => `[${m.sender === 'user' ? userHandle : (m.sender_handle || t.handle)}]: ${describeDMMessage(m)}`).join('\n');
            // Групповые беседы называем по имени и перечисляем состав — иначе модель
            // не знает, что это группа, и пишет в неё как в личку
            const header = t.isGroup
                ? `GROUP CHAT «${t.name}» (group_handle: ${t.handle}, members: ${(t.participants || []).join(', ') || '—'})`
                : `DM Thread with ${t.name} (${t.handle})`;
            return `${header}:\n${msgs}`;
        }).filter(Boolean).join('\n\n');

        const recentPostsContext = buildRecentPostsContext();

        // С конкретным userPostText вся пачка — реакции НА этот пост (создание поста,
        // «Перегенерировать»), а не обычное обновление ленты вперемешку с чужими темами —
        // строгий фильтр релевантности тут только душит тег, который и так уместен почти всегда
        const relTarget = hasUserPost ? 'feed-reaction' : 'feed';
        const { own: ownStories, images: storyImages, notes: storyNotes } = await collectOwnStories(userHandle, imageDataUrl ? 1 : 0);
        const storiesInfo = {
            canDraw: getImageBudget() > 0,
            allowedHandles: getImageSettings().photo_blocked?.length ? getPhotoAllowedProfiles().map(p => p.handle).join(', ') : '',
            own: storyNotes,
        };
        const prompt = NovaPrompts.generateFeed(profilesInfo, chatContext, userPostText, userHandle, recentDMsContext, recentPostsContext, !!photo, buildImageInstruction('feed') + buildRelationshipInstruction(userHandle, relTarget) + buildMusicInstruction() + buildFeedFreshness(userHandle, relTarget), { music, poll, stories: storiesInfo });

        const data = await callAIForJson(prompt, [...(imageDataUrl ? [imageDataUrl] : []), ...storyImages], d => d && d.posts);
        // Пока модель писала, открыли другой чат — его ленту чужими постами не трогаем
        if (!hold.isOpen()) throw new Error(t('чат сменился, посты не добавлены'));

        const batchId = Date.now();

        // Двигаем виртуальные часы РП. Сколько прошло — говорит модель, глядя на сцену;
        // если не сказала, считаем, что прошёл час: лучше, чем вечные «15 минут назад».
        const elapsed = Number(data.elapsed_minutes);
        rpClock += Number.isFinite(elapsed) && elapsed >= 0 ? Math.min(elapsed, 60 * 24 * 30) : 60;

        const rawPosts = data.posts.filter(p => p && typeof p === 'object');
        const newPosts = rawPosts.map(p => {
            const profile = resolveAuthorProfile(p.author_handle ?? p.authorHandle ?? p.handle, activeProfiles, p.name);
            const replies = mapRepliesRecursive(p.replies, activeProfiles);

            return {
                ...pickModelItemFields(p),
                handle: profile.handle,
                name: profile.name,
                avatar: profile.avatar || '',
                color: profile.color || '#333',
                text: p.text || '',
                replies: replies,
                batchId: batchId,
                // Модель видит в контексте чата картинки от других расширений и
                // возвращает поле image с чужим путём. Спред тащил его в пост,
                // и в ленте появлялось фото из ролеплея. Ставить image имеет
                // право только код — после того, как реально что-то нарисовал
                image: undefined,
                // «15м» из ответа — это возраст ВНУТРИ пачки, отсчитываем его от текущих часов
                rpMinutes: rpClock - parseRelativeTime(p.time),
            };
        });

        // Пост игрока модель возвращает первым — вложения прикрепляем к нему
        if (hasUserPost) {
            let ownIndex = newPosts.findIndex(p => normHandle(p.handle) === normHandle(userHandle));
            if (ownIndex === -1) {
                // Модель забыла его вернуть — восстанавливаем сами, иначе пост пропал бы
                const profile = resolveAuthorProfile(userHandle, activeProfiles);
                rawPosts.unshift({});
                newPosts.unshift({
                    text: '', likes: 0, retweets: 0, handle: profile.handle, name: profile.name,
                    avatar: profile.avatar || '', color: profile.color || '#333', replies: [], batchId, rpMinutes: rpClock,
                });
                ownIndex = 0;
            }
            const ownPost = newPosts[ownIndex];
            // Текст — ровно тот, что написал игрок, а не пересказ модели
            ownPost.text = userPostText || '';
            ownPost.rpMinutes = rpClock;
            if (poll) ownPost.poll = applyPollVotes(poll, rawPosts[ownIndex].poll_votes);
            if (music) {
                ownPost.musicShare = music;
                recordSharedTracks(music.tracks);
            }
            if (photo) {
                Object.assign(ownPost, photo);
                // Модель уже смотрела на фото, отвечая на пост — просили описание
                // в том же ответе. Кладём в то же поле, что показывает кнопка
                // «промпт» у сгенерированных картинок: одна кнопка на все фото.
                const caption = String(ownPost.image_caption || '').trim();
                if (photo.userPhoto && caption) ownPost.imagePrompt = caption;
            }
            delete ownPost.image_caption;
        }

        // Фото от персонажей. Пост игрока пропускаем: его картинку выбирает он сам.
        const allPostsFlat = [];
        const collectAll = (list) => {
            (list || []).forEach(p => {
                allPostsFlat.push(p);
                if (p.replies) collectAll(p.replies);
            });
        };
        collectAll(newPosts);

        // Тег вырезаем из текста ВСЕГДА, а не только когда генерация включена и есть
        // бюджет: иначе при выключенной фиче или превышенном лимите сырой
        // <img data-iig-instruction=...> остаётся в посте — виден в подписи и, что хуже,
        // уезжает в скрытый саммари чата, где его подхватит sillyimages и нарисует
        // дубль прямо в ролеплее
        allPostsFlat.forEach(absorbImageTag);
        allPostsFlat.forEach(p => absorbRelationshipTag(p, hold.chatId));
        allPostsFlat.forEach(absorbMusicTag);

        const photoTargets = allPostsFlat.filter(p => normHandle(p.handle || p.author_handle) !== normHandle(userHandle));

        // Кто из них реально получит картинку в этом заходе — вычисляем ДО вставки
        // в ленту, чтобы на первом же рендере у них сразу стоял спиннер, а не
        // пустое место, которое через секунду дёрнется.
        const imageTargets = getImageGenTargets(photoTargets);
        imageTargets.forEach(item => { item.imagePending = true; });
        // Кому фото не досталось — за лимитом, заблокирован, или это пост самого
        // игрока (его картинку он выбирает сам): служебное поле им не нужно,
        // иначе оно зависает в сохранённом объекте навсегда
        allPostsFlat.forEach(p => { if (!imageTargets.includes(p)) delete p.image_prompt; });

        // Текст показываем сразу, не дожидаясь картинок: пользователь читает ленту,
        // пока фото ещё генерируются на её местах.
        // Свежие сверху — по времени поста, а не по порядку в ответе модели
        newPosts.sort((a, b) => b.rpMinutes - a.rpMinutes);
        feedPosts = [...newPosts, ...feedPosts];

        const storyEnv = {
            clock: rpClock, batchId, userHandle,
            resolveAuthor: (handle, name) => (handle || name ? resolveAuthorProfile(handle, activeProfiles, name) : null),
            canPhoto: handle => storiesInfo.canDraw && canAttachPhoto(handle),
        };
        const storyReplies = applyStoryViews(ownStories, data.story_views, storyEnv);
        const rawStories = Array.isArray(data.stories) ? data.stories.filter(s => s && typeof s === 'object') : [];
        rawStories.forEach(absorbImageTag);
        const newStories = buildStories(rawStories, storyEnv);
        stories = dropExpired([...stories, ...newStories], rpClock);
        saveFeed();
        finish();
        renderFeed();

        storyReplies.forEach(({ author, text, story }) => {
            receiveStoryDM(author, { text: stripInlineSenderPrefix(text, author.handle), storyReply: storyRef(story) }, t('ответ на вашу сторис'));
        });
        newStories.filter(s => s.mention).forEach(story => receiveStoryDM(story, { storyMention: storyRef(story) }, t('отметка в сторис')));

        if (data.dm && data.dm.author_handle && data.dm.text) {
            // Модель может адресовать сообщение в существующую групповую беседу —
            // тогда автор и тред это РАЗНЫЕ сущности, и отправителя надо сохранить отдельно.
            // Хэндл группы иногда приезжает прямо в author_handle, поэтому ищем и по нему.
            const groupHandle = data.dm.group_handle || data.dm.thread_handle || data.dm.author_handle;
            let thread = dmThreads.find(t => t.isGroup && normHandle(t.handle) === normHandle(groupHandle));

            // Автор — участник группы, а не сама беседа. Иначе отправителем показывался «@group_xxxx».
            let authorHandle = data.dm.author_handle;
            if (thread && normHandle(authorHandle) === normHandle(thread.handle)) {
                authorHandle = (thread.participants || [])[0] || authorHandle;
            }
            const profile = resolveAuthorProfile(authorHandle, activeProfiles, data.dm.name);

            if (!thread) thread = dmThreads.find(t => !t.isGroup && normHandle(t.handle) === normHandle(profile.handle));

            // Личная переписка — разговор РОВНО ДВОИХ: игрока и владельца треда.
            // Модель регулярно присылает сюда болтовню персонажей МЕЖДУ СОБОЙ
            // («[@kid]: ты видел? [@bepo]: ага»), и раньше это раскладывалось в
            // личку игрока от чужого имени: ему приходило то, что адресовано не ему.
            // В группе третий голос законен — там участников много, режем только
            // один на один. Тред при этом ещё НЕ создан и не поднят наверх: если
            // после отсева писать нечего, список сообщений не должен даже дрогнуть.
            const ownerHandle = thread ? thread.handle : profile.handle;
            const isGroupThread = !!thread?.isGroup;

            // В одном text может лежать целая перепалка с пометками [@handle] —
            // раскладываем её на отдельные сообщения от нужных участников
            const chunks = splitMultiSpeakerText(data.dm.text).map(chunk => {
                const chunkProfile = chunk.handle
                    ? resolveAuthorProfile(chunk.handle, activeProfiles, null)
                    : profile;
                if (!isGroupThread && normHandle(chunkProfile.handle) !== normHandle(ownerHandle)) {
                    console.warn('[NOVA] В личный тред', ownerHandle, 'пришла реплика от', chunkProfile.handle, '— это разговор персонажей между собой, пропускаем');
                    return null;
                }
                const text = stripInlineSenderPrefix(chunk.text, chunkProfile.handle);
                return text ? { profile: chunkProfile, text } : null;
            }).filter(Boolean);

            if (chunks.length) {
                if (!thread) {
                    thread = {
                        name: profile.name,
                        handle: profile.handle,
                        avatar: profile.avatar,
                        color: profile.color,
                        unread: 0,
                        messages: []
                    };
                    dmThreads.unshift(thread);
                } else {
                    dmThreads = dmThreads.filter(t => t !== thread);
                    dmThreads.unshift(thread);
                }

                chunks.forEach(({ profile: chunkProfile, text }) => {
                    thread.messages.push({
                        // Имя и хэндл автора обязательны: в группе подпись берётся именно отсюда,
                        // а без них рендер показывал служебное «npc»
                        text,
                        sender: 'npc',
                        sender_name: chunkProfile.name,
                        sender_handle: chunkProfile.handle,
                        time: new Date().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})
                    });
                    thread.unread += 1;
                });

                toastr.success(`${t('Новое сообщение от')} ${profile.name}${thread.isGroup ? ` ${t('в')} «${thread.name}»` : ''}!`);
                updateUnreadBadge();
            }
        }

        saveFeed();
        renderDMs();

        // Картинки — уже после того, как текст и переписка показаны. Каждая
        // готовая (или не сгенерировавшаяся) картинка перерисовывает ленту сама:
        // спиннер на её месте сменяется результатом, не дожидаясь конца пачки.
        if (imageTargets.length) {
            await attachGeneratedImages(photoTargets, () => {
                hold.save();
                if (!hold.isOpen()) return;
                renderFeed();
                // Фон (лента) обновился, но если пользователь уже открыл этот
                // пост в треде, страница треда сама себя не перерисует —
                // спиннер/затычка там иначе висели бы до следующего открытия
                refreshOpenDetailViewsFor(photoTargets);
            }, hold);
        }
    }

    async function generateNPCFolder(note = '') {
        toastr.info(t("ИИ анализирует мир для создания NPC..."));

        const chatContext = await getChatContext();
        const prompt = NovaPrompts.generateNPCFolder(chatContext, note);

        try {
            const parsed = await callAIForJson(prompt, [], d => d && d.folder_name && d.npcs);

            const stContext = SillyTavern.getContext();
            // Название папки — резервное на случай, если модель его не вернула:
            // содержимое папки на языке РОЛЕВОЙ (это NPC, а не интерфейс), значит и это тоже
            const newFolder = {
                id: 'folder_' + Date.now(),
                name: cleanLabel(parsed.folder_name) || (NovaPrompts.rp().code === 'en' ? 'Generated NPCs' : 'Сгенерированные NPC'),
                icon: 'fa-robot',
                chatIds: [stContext.chatId],
                active: true,
                // Всё от модели чистим: имя/хэндл — без разметки, цвет — только #hex, аватар —
                // без внешних сервисов (в карточке рисуется инициал на цветном фоне)
                npcs: parsed.npcs.filter(n => n && typeof n === 'object').map((n, i) => ({
                    id: 'npc_' + Date.now() + '_' + i,
                    name: cleanLabel(n.name) || `NPC ${i + 1}`,
                    handle: cleanHandle(n.handle) || `@npc_${i + 1}`,
                    avatar: '',
                    color: safeColor(n.color, '#' + Math.floor(Math.random() * 16777215).toString(16).padStart(6, '0')),
                    desc: cleanFreeText(n.desc, 500),
                    style: cleanFreeText(n.style, 300),
                    active: true
                }))
            };

            customFolders.push(newFolder);
            toastr.success(`${t('Создана папка:')} ${newFolder.name}`);
            renderProfilesTab();

        } catch (e) {
            console.error("[NOVA] NPC generation failed", e);
            toastr.error(t("Ошибка при генерации NPC:") + " " + describeApiError(e));
        }
    }

    function loadStylesheet() {
        const cssId = 'nova-stylesheet';
        if (!$(`#${cssId}`).length) {
            $('head').append(`<link id="${cssId}" rel="stylesheet" href="scripts/extensions/${EXTENSION_PATH}/style.css?v=${Date.now()}">`);
        }
    }

    function injectWandButton() {
        $('#nova-options-button').remove();
        
        const $btn = $(`
            <a id="nova-options-button" title="${t('Открыть NOVA (Social Feed)')}">
                <i class="fa-lg fa-solid fa-star"></i>
                <span>NOVA</span>
            </a>
        `);

        $btn.on('click', () => {
            openNovaPanel();
            $('#options').hide();
        });

        $('#options .options-content').append($btn);
        console.log("[NOVA] Options button injected.");
    }

    // ─── Язык интерфейса (RU/EN) ──────────────────────────────────────────────
    //
    // Отдельная настройка от «Языка ролевой» (NovaPrompts.rp_language): та решает,
    // на каком языке пишут персонажи, эта — на каком языке сам интерфейс NOVA.
    //
    // Статическая разметка panel.html не редактируется под каждый язык — вместо
    // этого t()/applyUiLanguageToStaticPanel() переводят её на лету по словарю,
    // ключом которого служит сам русский текст (нормализованный по пробелам, а
    // не как он записан в HTML — там сентенции часто разбиты на несколько строк
    // отступами, а браузер всё равно схлопывает эти пробелы при отрисовке).
    // Динамические строки (тосты, карточки, собираемые в JS) оборачиваются в t()
    // прямо в месте использования.

    function getUiLanguage() {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        return ctx?.extensionSettings?.NOVA?.ui_language === 'en' ? 'en' : 'ru';
    }

    // Custom CSS Таверны может с !important задавать цвета, рамки, шрифты и размеры
    // полям, кнопкам и заголовкам на всей странице — обычный style="" такому правилу
    // проигрывает. Поэтому визуальные свойства из инлайн-стилей NOVA переводим в
    // !important: так они сильнее любых таблиц стилей, в том числе слоёв NOVA из style.css.
    // Раскладку (display/position/transform/opacity) не трогаем — её меняют show/hide и анимации.
    const NOVA_VISUAL_PROP = /^(color|caret-color|accent-color|background(-[a-z-]+)?|border(-[a-z-]+)?|outline(-[a-z-]+)?|box-shadow|text-shadow|font(-[a-z-]+)?|line-height|letter-spacing|text-transform|text-decoration(-[a-z-]+)?|padding(-[a-z-]+)?|margin(-[a-z-]+)?|width|height|min-width|min-height|max-width|max-height|appearance|-webkit-appearance|filter|-webkit-text-fill-color)$/;

    // Через строку, а не el.style: у шорткатов с var() CSSOM отдаёт пустые лонгхенды,
    // и перезапись через setProperty стёрла бы, например, рамку целиком
    function promoteInlineStyles(el) {
        const text = el.getAttribute('style');
        if (!text || !text.includes(':')) return;
        let changed = false;
        const decls = splitCssDeclarations(text).map(decl => {
            const idx = decl.indexOf(':');
            if (idx < 0) return decl;
            const prop = decl.slice(0, idx).trim().toLowerCase();
            const value = decl.slice(idx + 1).trim();
            if (!value || !NOVA_VISUAL_PROP.test(prop) || /!\s*important$/i.test(value)) return decl;
            changed = true;
            return `${prop}: ${value} !important`;
        });
        if (changed) el.setAttribute('style', decls.join('; ') + ';');
    }

    /** Держит инлайн-стили внутри root важными — и уже отрисованные, и всё, что добавится или поменяется потом. */
    function watchNovaIsolation(root) {
        if (!root || root.__novaIsolated) return;
        root.__novaIsolated = true;
        const sweep = node => {
            if (node.nodeType !== 1) return;
            if (node.hasAttribute('style')) promoteInlineStyles(node);
            node.querySelectorAll('[style]').forEach(promoteInlineStyles);
        };
        sweep(root);
        new MutationObserver(records => {
            for (const r of records) {
                if (r.type === 'attributes') promoteInlineStyles(r.target);
                else r.addedNodes.forEach(sweep);
            }
        }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
    }

    function isLightTheme() {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        return ctx?.extensionSettings?.NOVA?.theme === 'light';
    }

    /** Тема вешается на <html>, чтобы задевать и то, что NOVA кладёт прямо в <body>. */
    function applyNovaTheme() {
        document.documentElement.setAttribute('data-nova-theme', isLightTheme() ? 'light' : 'dark');
    }

    /** Локаль для дат/чисел в самом интерфейсе — от языка панели, а не от языка ролевой. */
    function getUiLocale() {
        return getUiLanguage() === 'en' ? 'en-US' : 'ru-RU';
    }


    /** Перевод одной строки — для JS-строк, собираемых динамически. RU остаётся RU, если словарь молчит. */
    function t(ru) {
        return translateUi(ru, getUiLanguage());
    }

    /**
     * Переводит статическую разметку panel.html на лету — без правок самого файла.
     * Оригинал (по нормализованным пробелам) кэшируется на самом узле при первом
     * проходе, поэтому повторный вызов (смена языка обратно на русский) всегда
     * восстанавливает точный исходный текст, а не переводит уже переведённое.
     */
    const novaUiOriginals = new WeakMap();
    function applyUiLanguageToStaticPanel() {
        const root = document.getElementById('nova-backdrop');
        if (!root) return;
        const lang = getUiLanguage();

        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            const raw = node.nodeValue;
            if (!raw || !raw.trim()) continue;
            if (!novaUiOriginals.has(node)) novaUiOriginals.set(node, normalizeWs(raw));
            const original = novaUiOriginals.get(node);
            node.nodeValue = lang === 'en' ? (NOVA_UI_DICT[original] || original) : original;
        }

        ['title', 'placeholder', 'aria-label'].forEach(attr => {
            root.querySelectorAll(`[${attr}]`).forEach(el => {
                const cacheKey = 'novaUi_' + attr;
                const $el = $(el);
                if ($el.data(cacheKey) === undefined) $el.data(cacheKey, normalizeWs(el.getAttribute(attr)));
                const original = $el.data(cacheKey);
                el.setAttribute(attr, lang === 'en' ? (NOVA_UI_DICT[original] || original) : original);
            });
        });

        // Заголовок в шапке ставится из подписи вкладки уже переведённым — обходом выше его
        // назад не вернуть. Берём заново из подписи активной вкладки на новом языке.
        syncHeaderTitle();
        // Значения в списке настроек — копии текста выбранных пунктов
        updateSettingsSummaries();
    }

    async function openNovaPanel() {
        if ($('#nova-backdrop').length === 0) {
            const { renderExtensionTemplateAsync } = SillyTavern.getContext();
            try {
                const html = await renderExtensionTemplateAsync(TEMPLATES_PATH, 'panel');
                $('body').append(html);
                watchNovaIsolation(document.getElementById('nova-backdrop'));
                applyUiLanguageToStaticPanel();
                bindPanelEvents();
                bindImageSettingsEvents();
                bindReferenceEvents();
                bindPhotoPermissionEvents();
                bindRelationshipEvents();
                bindMusicShareEvents();
                bindStickerEvents();
            } catch (err) {
                console.error("[NOVA] Error loading template:", err);
                return;
            }
        }
        
        loadSettings();
        loadFolders();
        loadFeed();

        const bridge = getChatBridgeSettings();
        $('#nova-bridge-in').prop('checked', !!bridge.in);
        $('#nova-bridge-out').prop('checked', !!bridge.out);
        const bridgeDepth = $('#nova-bridge-depth').val(bridge.depth ?? DEFAULT_SMS_DEPTH).val();
        $('#nova-bridge-depth-val').text(bridgeDepth);
        $('#nova-bridge-depth-row').toggle(!!bridge.in);
        $('#nova-settings-summary-size').val(novaSummarySize);
        renderImageSettings();
        updateRelationshipBadge();

        // Музыка могла уже играть до открытия панели — подтягиваем название и состояние
        // разово, дальше их держат события moodtube:trackchange/statechange. Плашку это
        // само по себе НЕ покажет: пока не придёт реальное подтверждение воспроизведения
        // (trackchange или тик прогресса), она остаётся скрытой — см. moodTubePlaybackConfirmed.
        withMoodTube(api => {
            if (typeof api.getCurrentTrack === 'function') moodTubeNowPlaying = api.getCurrentTrack();
            if (typeof api.isPlaying === 'function') moodTubeIsPlaying = !!api.isPlaying();
            renderMoodTubeNowPlaying();
        });
        // Опрос живёт только пока панель открыта — при закрытии он останавливается
        // (см. stopMoodTubeStatePoll), поэтому поднимаем его на каждом открытии,
        // а не один раз при инициализации обработчиков
        startMoodTubeStatePoll();

        renderFeed();
        $('#nova-backdrop').fadeIn(200);
        $('.nova-nav-btn[data-target="feed"]').click();
    }

    function bindPanelEvents() {
        // Панель закрывают, не выходя из переписки — тему всё равно снимаем, иначе
        // при следующем открытии её цвета висели бы на ленте и модалках
        $('#nova-close-btn').on('click', () => {
            $('#nova-backdrop').fadeOut(200);
            clearDMThemeVars();
            stopMoodTubeStatePoll();
        });

        $('#nova-backdrop').on('click', function(e) {
            if (e.target === this) {
                $(this).fadeOut(200);
                storiesView?.close();
                clearDMThemeVars();
                stopMoodTubeStatePoll();
            }
        });
        
        $(document).on('click', '.nova-clickable-handle', function(e) {
            e.stopPropagation();
            const handle = $(this).data('handle');
            const profile = getActiveProfiles().find(p => p.handle.toLowerCase() === handle.toLowerCase());
            if (profile) {
                openPublicProfile(profile);
            } else {
                toastr.info(`${t('Профиль')} ${handle} ${t('не найден.')}`);
            }
        });
        
        // Tab switching
        const openTab = (target) => {
            $('.nova-nav-btn').removeClass('active').removeAttr('aria-current');
            $(`.nova-nav-btn[data-target="${target}"]`).addClass('active').attr('aria-current', 'page');
            // «Память» и «Настройки» живут в меню шапки, своей вкладки внизу у них нет
            $('#nova-header-menu').toggleClass('active', target in NOVA_MENU_TABS);

            // Кнопки выбора постов видны только на ленте — см. data-nova-tab в стилях
            $('#nova-panel-container').attr('data-nova-tab', target);
            openSettingsPage('');

            $('.nova-tab-view').removeClass('active');

            $(`#nova-view-${target}`).addClass('active');

            updateFeedFabs();

            if (target === 'settings') {
                if ($('#nova-proxy-list option').length <= 1) refreshConnectionProfiles();
                updateSettingsSummaries();
                // Состав персонажей меняется вместе с чатом — список разрешений
                // и привязки референсов пересобираем при каждом заходе в настройки
                renderPhotoPermissions();
                renderReferenceSlots();
            }
            if (target === 'chars') {
                renderCharsTab();
                // NPC переехали на эту же вкладку, под список персонажей чата —
                // сетку папок нужно перерисовывать вместе с ним
                renderProfilesTab();
            }
            if (target === 'dms') {
                renderDMs();
            }
            if (target === 'history') {
                renderHistoryTab();
                renderFeedBackups();
            }
            if (target === 'gallery') {
                renderGalleryTab();
            }
            if (target === 'relationships') {
                relationshipPickerOpen = false;
                renderRelationshipsTab();
            }
        };
        $('.nova-nav-btn').on('click', function() { openTab($(this).data('target')); });

        $('#nova-header-menu').on('click', function() {
            const onFeed = $('#nova-view-feed').hasClass('active');
            showItemActionMenu([
                ...(onFeed ? [{ icon: 'fa-arrows-rotate', label: t('Обновить ленту'), onClick: () => generateFeed() }] : []),
                { icon: 'fa-book-journal-whills', label: t('Память'), onClick: () => openTab('history') },
                { icon: 'fa-gear', label: t('Настройки'), onClick: () => openTab('settings') },
                ...(onFeed ? [{ icon: 'fa-trash', label: t('Удалить посты'), danger: true, onClick: () => $('#nova-delete-options-modal').css('display', 'flex').hide().fadeIn(200) }] : []),
            ], this);
        });
        
        $('#nova-bridge-depth').on('input', function() { $('#nova-bridge-depth-val').text($(this).val()); });
        $('#nova-bridge-in, #nova-bridge-out, #nova-bridge-depth').on('change', () => {
            const { extensionSettings, saveSettingsDebounced } = SillyTavern.getContext();
            extensionSettings.NOVA ??= {};
            extensionSettings.NOVA.chat_bridge = {
                in: $('#nova-bridge-in').is(':checked'),
                out: $('#nova-bridge-out').is(':checked'),
                depth: Number($('#nova-bridge-depth').val()),
            };
            $('#nova-bridge-depth-row').toggle($('#nova-bridge-in').is(':checked'));
            saveSettingsDebounced();
            chatBridge.applySettings();
            chatBridge.scheduleSync(false);
        });

        $(document).off('click', '#nova-settings-manual-sync-btn').on('click', '#nova-settings-manual-sync-btn', async function() {
            const $btn = $(this);
            if ($btn.prop('disabled')) return;
            
            $btn.prop('disabled', true);
            const originalHtml = $btn.html();
            $btn.html(`<i class="fa-solid fa-spinner fa-spin"></i> ${t('Синтез...')}`);
            
            console.log("[NOVA] Manual sync button clicked");
            try {
                await generateContextSummary(false);
            } catch(e) {
                console.error(e);
            } finally {
                $btn.prop('disabled', false);
                $btn.html(originalHtml);
            }
        });

        // Дословная вставка: без ИИ, поэтому и без спиннера — отрабатывает мгновенно
        $(document).off('click', '#nova-settings-transcript-btn').on('click', '#nova-settings-transcript-btn', function() {
            console.log("[NOVA] Transcript button clicked");
            try {
                insertEventsTranscript();
            } catch (e) {
                console.error('[NOVA] Transcript insert failed', e);
                toastr.error(t('Не удалось вставить переписку:') + ' ' + errorText(e));
            }
        });

        $('#nova-settings-summary-size').on('change', function() {
            novaSummarySize = $(this).val();
            saveFolders();
        });

        // Кроме самой настройки — перевести стандартных NPC и открытую папку
        $('#nova-rp-language').on('change', function() {
            const { extensionSettings, saveSettingsDebounced } = SillyTavern.getContext();
            if (!extensionSettings.NOVA) extensionSettings.NOVA = {};
            extensionSettings.NOVA.rp_language = $(this).val();
            defaultFolder.npcs = syncDefaultNpcsLanguage(defaultFolder.npcs);
            saveFolders();
            renderProfilesTab();
            if (currentOpenFolderId === 'default' && $('#nova-view-folder-overlay').hasClass('active')) {
                openFolderOverlay(defaultFolder);
            }
        });

        // Тот же принцип: сохраняем сразу, и applyUiLanguageToStaticPanel() тут же
        // перекрашивает всю уже открытую панель, а не только то, что перерисуется позже
        $('#nova-ui-language').on('change', function() {
            const { extensionSettings, saveSettingsDebounced } = SillyTavern.getContext();
            if (!extensionSettings.NOVA) extensionSettings.NOVA = {};
            extensionSettings.NOVA.ui_language = $(this).val();
            saveSettingsDebounced();
            applyUiLanguageToStaticPanel();
            $('#nova-options-button').attr('title', t('Открыть NOVA (Social Feed)'));
        });

        $('#nova-theme').on('change', function() {
            const { extensionSettings, saveSettingsDebounced } = SillyTavern.getContext();
            if (!extensionSettings.NOVA) extensionSettings.NOVA = {};
            extensionSettings.NOVA.theme = $(this).val() === 'light' ? 'light' : 'dark';
            saveSettingsDebounced();
            applyNovaTheme();
        });

        $('#nova-refresh-proxy-btn').on('click', (e) => {
            e.preventDefault();
            refreshConnectionProfiles();
            toastr.info(t("Список профилей обновлен"));
        });

        $(document).off('click', '.nova-history-jump-btn').on('click', '.nova-history-jump-btn', function() {
            const index = $(this).data('index');
            $('#nova-backdrop').fadeOut(200);
            // Третий путь закрытия панели, помимо крестика и клика по фону — тоже
            // должен гасить опрос MoodTube, иначе он тикает вхолостую до конца жизни
            // вкладки, ровно то, от чего избавлялись в первых двух местах
            clearDMThemeVars();
            stopMoodTubeStatePoll();
            const el = document.querySelector(`.mes[mesid="${index}"]`);
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });

        $(document).off('click', '.nova-history-save-btn').on('click', '.nova-history-save-btn', function() {
            const index = $(this).data('index');
            const subindex = $(this).data('subindex');
            const newText = $(`.nova-history-textarea[data-index="${index}"][data-subindex="${subindex}"]`).val();
            const stContext = SillyTavern.getContext();
            if (stContext && stContext.chat && stContext.chat[index]) {
                const localRegex = contextMarkerRegex(true);
                let matches = [];
                let match;
                while ((match = localRegex.exec(stContext.chat[index].mes)) !== null) {
                    matches.push(match);
                }
                if (matches[subindex]) {
                    // Подпись берём из самого блока: правка не должна превращать
                    // дословную переписку в пересказ и наоборот — и не должна молча
                    // переводить подпись на другой язык, если ролевую успели переключить
                    const originalLabel = matches[subindex][1];
                    const kind = CONTEXT_KINDS[contextKindByLabel(originalLabel)];
                    stContext.chat[index].mes = stContext.chat[index].mes.replace(
                        matches[subindex][0],
                        `\n<span class="nova-hidden-context" style="display:none;" title="NOVA Context">[${originalLabel}: ${sanitizeContextPayload(newText)}]</span>\n`
                    );
                    stContext.saveChat();
                    if (typeof stContext.updateChatUI === 'function') stContext.updateChatUI();
                    toastr.success(`${kind.title}: ${t('изменения сохранены')}`);
                }
            }
        });

        $(document).off('click', '.nova-history-delete-btn').on('click', '.nova-history-delete-btn', function() {
            const index = $(this).data('index');
            const subindex = $(this).data('subindex');
            novaConfirm(t("Удалить этот блок из памяти чата?"), () => {
                const stContext = SillyTavern.getContext();
                if (stContext && stContext.chat && stContext.chat[index]) {
                    const localRegex = contextMarkerRegex(true);
                    let matches = [];
                    let match;
                    while ((match = localRegex.exec(stContext.chat[index].mes)) !== null) {
                        matches.push(match);
                    }
                    if (matches[subindex]) {
                        const kind = CONTEXT_KINDS[contextKindByLabel(matches[subindex][1])];
                        stContext.chat[index].mes = stContext.chat[index].mes.replace(matches[subindex][0], '').trim();
                        stContext.saveChat();
                        if (typeof stContext.updateChatUI === 'function') stContext.updateChatUI();

                        // Снимаем метку только того вида, который удалили: вторая
                        // полоска относится к другому блоку и остаётся в силе
                        if (feedPosts && feedPosts.length > 0) feedPosts.forEach(p => delete p[kind.mark]);
                        if (dmThreads && dmThreads.length > 0) dmThreads.forEach(t => t.messages?.forEach(m => delete m[kind.mark]));
                        saveFeed();
                        renderFeed();
                        renderDMs();

                        toastr.success(`${kind.title}: ${t('блок удалён')}`);
                        renderHistoryTab();
                    }
                }
            });
        });

        $('#nova-view-settings').on('click', '[data-settings-page]', function() { openSettingsPage($(this).attr('data-settings-page')); });
        $('#nova-header-back').on('click', () => openSettingsPage(''));
        wireSelectMenus($('#nova-backdrop'));
        wireChoices($('#nova-backdrop'));
        $('#nova-settings-images-btn').on('click', () => $('#nova-gallery-image-settings-btn').trigger('click'));
        // Всё сохраняется сразу — отдельной кнопки нет, забыть нажать её нельзя
        $('#nova-view-settings').on('change', 'input, select, textarea', () => {
            saveNovaSettings();
            updateSettingsSummaries();
        });

        $('#nova-compact-storage-btn').on('click', async function() {
            const $btn = $(this);
            const $result = $('#nova-compact-storage-result');
            if ($btn.prop('disabled')) return;
            $btn.prop('disabled', true).find('i').addClass('fa-spin');
            $result.text(t('Ищу дубликаты...'));
            try {
                const { uniqueImages, fieldsUpdated } = await compactStorage();
                $result.text(uniqueImages === 0
                    ? t('Ничего не нашлось — всё уже хранится файлами.')
                    : `${t('Готово:')} ${uniqueImages} ${t('картинок перенесено в файлы, заменено')} ${fieldsUpdated} ${t('вхождений.')}`);
                if (fieldsUpdated > 0) toastr.success(t('Хранилище сжато'), 'NOVA');
            } catch (e) {
                console.error('[NOVA] compactStorage failed', e);
                $result.text(t('Не получилось:') + ' ' + errorText(e));
            } finally {
                $btn.prop('disabled', false).find('i').removeClass('fa-spin');
            }
        });

        $('#nova-image-cleanup-btn').on('click', async function() {
            const $btn = $(this);
            const $result = $('#nova-image-cleanup-result');
            if ($btn.prop('disabled')) return;
            $btn.prop('disabled', true);
            $result.text(t('Проверяю папку...'));
            try {
                const scan = await scanNovaImageFolders();
                if (!scan.unused.length && !scan.thumbsToMove.length) {
                    $result.text(t('Лишних картинок нет.'));
                    return;
                }
                $result.text('');
                const items = groupUnusedImages(scan.unused);
                // Перенос превью ничего не удаляет — спрашивать не о чем
                const chosen = items.length
                    ? await pickImagesToDelete({ host: $('#nova-backdrop')[0], items, t, onView: src => openImageViewer({ image: src }) })
                    : [];
                if (!chosen) return;
                $result.text(t('Убираю...'));
                const { deleted, moved } = await cleanNovaImageFolders({ unused: chosen, thumbsToMove: scan.thumbsToMove });
                const removed = items.filter(i => chosen.includes(i.src)).length;
                $result.text([
                    removed && deleted ? `${t('Удалено:')} ${removed}` : '',
                    moved ? `${t('превью перенесено:')} ${moved}` : '',
                ].filter(Boolean).join(', ') || t('Не получилось удалить.'));
                if ($('#nova-view-feed').hasClass('active')) renderFeed();
            } catch (e) {
                console.error('[NOVA] Уборка картинок не удалась', e);
                $result.text(t('Не получилось:') + ' ' + errorText(e));
            } finally {
                $btn.prop('disabled', false);
            }
        });


        $('#nova-delete-cancel').on('click', () => {
            $('#nova-delete-options-modal').fadeOut(200);
        });

        $('#nova-delete-last-batch').on('click', () => {
            $('#nova-delete-options-modal').fadeOut(200);
            if (feedPosts.length === 0) return;
            const maxBatchId = Math.max(...feedPosts.map(p => p.batchId || 0));
            if (maxBatchId === 0 || !isFinite(maxBatchId)) {
                toastr.warning(t('Нет постов с известной генерацией (старые посты).'));
                return;
            }
            const removedPosts = feedPosts.filter(p => p.batchId === maxBatchId);
            removedPosts.forEach(revertRelationshipsDeep);
            feedPosts = feedPosts.filter(p => p.batchId !== maxBatchId);
            const removedStories = stories.filter(s => s.batchId === maxBatchId);
            stories = stories.filter(s => s.batchId !== maxBatchId);
            saveFeed();
            releaseNovaImages([removedPosts, removedStories]);
            renderFeed();
            toastr.success(t('Последняя генерация удалена.'));
        });

        $('#nova-delete-select-mode').on('click', () => {
            $('#nova-delete-options-modal').fadeOut(200);
            feedSelectMode = true;
            selectedFeedPosts.clear();
            renderFeed();
        });

        $('#nova-delete-all').on('click', () => {
            $('#nova-delete-options-modal').fadeOut(200);
            if (feedPosts.length === 0 && dmThreads.length === 0 && stories.length === 0) return;
            novaConfirm(`${t('Удалить все посты, сторис и сообщения?')} ${t('Это действие необратимо.')}`, () => {
                const removedPosts = feedPosts.slice();
                const removedThreads = dmThreads.slice();
                removedPosts.forEach(revertRelationshipsDeep);
                removedThreads.forEach(th => (th?.messages || []).forEach(revertRelationshipsDeep));
                const removedStories = stories;
                feedPosts = [];
                dmThreads = [];
                stories = [];
                saveFeed();
                releaseNovaImages([removedPosts, removedStories]);
                releaseNovaImages(removedThreads);
                renderFeed();
                renderDMs();
                toastr.success(t('Посты и сообщения удалены.'));
            });
        });

        $('#nova-feed-cancel-select-btn').on('click', () => {
            feedSelectMode = false;
            selectedFeedPosts.clear();
            renderFeed();
        });

        $('#nova-feed-confirm-delete-btn').on('click', () => {
            if (selectedFeedPosts.size === 0) return;

            const label = pluralUi(selectedFeedPosts.size, { ru: ['пост', 'поста', 'постов'], en: ['post', 'posts'] });
            novaConfirm(`${t('Удалить')} ${label} ${t('вместе со всеми ответами?')} ${t('Это действие необратимо.')}`, () => {
                // Delete from highest index to lowest to avoid shifting issues
                const indices = Array.from(selectedFeedPosts).sort((a, b) => b - a);
                const removed = [];
                indices.forEach(idx => {
                    revertRelationshipsDeep(feedPosts[idx]);
                    removed.push(...feedPosts.splice(idx, 1));
                });

                saveFeed();
                releaseNovaImages(removed);
                feedSelectMode = false;
                selectedFeedPosts.clear();
                renderFeed();
                toastr.success(`${t('Удалено:')} ${label}.`);
            });
        });

        postComposer = createComposer({
            $, t, toastr,
            getUserProfile: () => getActiveProfiles().find(ap => ap.isUser)
                || { name: SillyTavern.getContext().name1 || t('Вы'), color: '#1da1f2' },
            readImage: file => compressImageFile(file),
            storeImage: dataUrl => uploadNovaImageWithThumbnail(dataUrl),
            releaseImage: photo => releaseNovaImages(photo),
            openViewer: photo => openImageViewer(photo),
            confirm: (text, onOk) => novaConfirm(text, onOk, t('Очистить')),
            loadDraft: () => SillyTavern.getContext().extensionSettings.NOVA?.postDraft || null,
            saveDraft: draft => {
                const { extensionSettings, saveSettingsDebounced } = SillyTavern.getContext();
                extensionSettings.NOVA ??= {};
                if (!draft && !extensionSettings.NOVA.postDraft) return;
                if (draft) extensionSettings.NOVA.postDraft = draft; else delete extensionSettings.NOVA.postDraft;
                saveSettingsDebounced();
            },
            canDraw: () => !!getActiveImageProfile(),
            drawImage: prompt => drawShot(prompt),
            onSubmit: async ({ text, photo: draftPhoto, music, poll }) => {
                // Пока лента обновляется, второй запрос не уйдёт — пост бы потерялся
                if (isFeedGenerating()) {
                    toastr.info(t('Лента ещё обновляется, подождите.'));
                    return false;
                }
                const photo = pickPostPhoto(draftPhoto);
                const imageDataUrl = photo ? await readPostPhoto(photo.image) : '';
                generateFeed(text, { photo, imageDataUrl, music, poll });
                return true;
            },
        });
        $('#nova-create-post-btn').on('click', () => postComposer.open());
        setupStories();
        setupMessageExtras();
        bindReactionSettings();

        $('#nova-context-size').on('input', function() {
            $('#nova-context-size-val').text($(this).val());
        });
        
        $('#nova-max-tokens').on('input', function() {
            const val = $(this).val();
            $('#nova-max-tokens-val').text(val === '0' ? t('0 (Авто)') : val);
        });

        $('#nova-feed-history-size').on('input', function() {
            const val = $(this).val();
            $('#nova-feed-history-size-val').text(val === '0' ? t('без лимита') : val);
        });

        $('#nova-dm-history-size').on('input', function() {
            const val = $(this).val();
            $('#nova-dm-history-size-val').text(val === '0' ? t('без лимита') : val);
        });

        $('#nova-new-dm-back-btn').on('click', () => {
            $('#nova-view-new-dm-overlay').removeClass('active');
        });

        $('#nova-overlay-back-btn, .nova-overlay-back').on('click', function() {
            const $overlay = $(this).closest('.nova-folder-overlay');
            $overlay.removeClass('active');
            // Уходим из переписки — снимаем её тему, иначе её цвета останутся на
            // модалках подтверждения в ленте и других вкладках
            if ($overlay.attr('id') === 'nova-view-single-dm') clearDMThemeVars();
        });

        $(document).on('click', '#nova-persona-delete-btn', () => {
            const { extensionSettings, saveSettingsDebounced } = SillyTavern.getContext();
            const store = extensionSettings.NOVA || {};
            const personaId = store.activePersonaId || getActivePersonaEntry()?.id;
            if (!personaId) return;
            novaConfirm(t('Удалить эту персону? Профиль (имя, ник, био) будет потерян.'), () => {
                store.personas = (store.personas || []).filter(p => p.id !== personaId);
                if (store.charProfiles) delete store.charProfiles[personaId];
                if (store.activePersonaId === personaId) store.activePersonaId = '';
                saveSettingsDebounced();
                renderCharsTab();
            });
        });

        const createNpcFolder = async () => {
            const folderName = await Popup.show.input(t('Новая папка'), t('Название папки'));
            if (folderName) {
                const stContext = SillyTavern.getContext();
                const newFolder = {
                    id: 'folder_' + Date.now(),
                    name: folderName,
                    icon: 'fa-folder',
                    active: true,
                    chatIds: [stContext.chatId],
                    npcs: []
                };
                customFolders.push(newFolder);
                saveFolders();
                renderProfilesTab();
                toastr.success(`${t('Папка')} "${folderName}" ${t('создана')}`);
            }
        };

        const askAndGenerateNpcs = async () => {
            // Пустая строка — обычная генерация по контексту, как раньше. Отмена
            // (null) — не генерируем вовсе, иначе кнопка «Отмена» тратила бы запрос
            const note = await novaPrompt(
                t('Сгенерировать NPC'),
                t('Указания (необязательно): кого добавить, сколько, какие они...'),
                'text',
                true,
            );
            if (note === null) return;
            generateNPCFolder(note);
        };

        $('#nova-persona-switch').on('click', e => openPersonaMenu(e.currentTarget));
        $('#nova-npc-add-btn').on('click', e => showItemActionMenu([
            { label: t('Сгенерировать папку'), icon: 'fa-wand-magic-sparkles', onClick: askAndGenerateNpcs },
            { label: t('Создать NPC'), icon: 'fa-user-plus', onClick: () => openNpcEditor(null, 'default') },
            { label: t('Создать папку'), icon: 'fa-folder-plus', onClick: createNpcFolder },
        ], e.currentTarget));

        $('#nova-create-npc-back-btn').on('click', () => {
            $('#nova-view-create-npc').removeClass('active');
        });

        $('#nova-create-npc-avatar-wrapper').on('click', () => {
            $('#nova-create-npc-avatar-input').click();
        });

        $('#nova-create-npc-avatar-input').on('change', function(e) {
            const file = e.target.files[0];
            if (!file) return;
            openImageCropper(file, { aspect: 1, outWidth: 256, allowShape: true, title: t('Выберите область для аватарки') }, async (dataUrl) => {
                // Превью сразу из data URL, путь подставляем после загрузки — иначе
                // картинка «залипает» пустой на время обращения к серверу
                npcEditorState.avatar = dataUrl;
                renderNpcEditorAvatar();
                npcEditorState.avatar = await storeProfileImage(dataUrl);
                renderNpcEditorAvatar();
            });
            $(this).val('');
        });

        $('#nova-create-npc-banner-wrapper').on('click', (e) => {
            if ($(e.target).closest('#nova-create-npc-banner-clear').length) return;
            $('#nova-create-npc-banner-input').click();
        });

        $('#nova-create-npc-banner-input').on('change', function(e) {
            const file = e.target.files[0];
            if (!file) return;
            openImageCropper(file, { aspect: 3, outWidth: 900, title: t('Выберите область для шапки') }, async (dataUrl) => {
                // См. аватарку выше — сначала превью, потом путь
                npcEditorState.banner = dataUrl;
                renderNpcEditorBanner();
                npcEditorState.banner = await storeProfileImage(dataUrl);
                renderNpcEditorBanner();
            });
            $(this).val('');
        });

        $('#nova-create-npc-banner-clear').on('click', (e) => {
            e.stopPropagation();
            npcEditorState.banner = null;
            $('#nova-create-npc-banner-input').val('');
            renderNpcEditorBanner();
        });

        $('#nova-create-npc-avatar-clear').on('click', (e) => {
            e.stopPropagation();
            npcEditorState.avatar = null;
            $('#nova-create-npc-avatar-input').val('');
            renderNpcEditorAvatar();
        });

        // Заглушка аватара живёт по имени и цвету
        $('#nova-create-npc-color').on('input', renderNpcEditorAvatar);
        $('#nova-create-npc-name').on('input', renderNpcEditorAvatar);

        $('#nova-save-manual-npc-btn').on('click', saveNpcFromEditor);

        $('#nova-delete-npc-btn').on('click', async () => {
            const { npc } = npcEditorState;
            if (!npc) return;
            await deleteNpc(npc, () => {
                $('#nova-view-create-npc').removeClass('active');
                renderProfilesTab();
                refreshOpenProfile(getOpenThread(), npc.handle);
                const openFolder = getAllFolders().find(f => f.id === currentOpenFolderId);
                if (openFolder && $('#nova-view-folder-overlay').hasClass('active')) openFolderOverlay(openFolder);
            });
        });

        // Archive
        $('#nova-archive-btn').on('click', () => {
            $('#nova-view-archive').addClass('active');
        });
        $('#nova-archive-back-btn').on('click', () => {
            $('#nova-view-archive').removeClass('active');
        });

        // Настройки генерации изображений — теперь отдельный экран, открывается
        // из галереи, а не свёрнутая секция среди общих настроек
        // Страницу генератора открывают прямо из настроек — тогда и «назад» ведёт туда же
        const openImageSettings = (page) => {
            renderImageSettings();
            openImagePage(page);
            $('#nova-view-image-settings').addClass('active');
            // Расширения могли включить или обновить, пока Таверна открыта
            detectImageExtensions().then(() => { renderImageSource(); updateImageSummaries(); });
        };
        $('#nova-gallery-image-settings-btn').on('click', () => openImageSettings(''));
        $('#nova-settings-generator-btn').on('click', () => openImageSettings('conn'));
        $('#nova-image-settings-back-btn').on('click', () => {
            const page = $('#nova-view-image-settings').attr('data-page');
            if (page && page !== 'conn') return openImagePage('');
            $('#nova-view-image-settings').removeClass('active');
            updateSettingsSummaries();
        });
        $('#nova-view-image-settings').on('click', '[data-image-page]', function() { openImagePage($(this).attr('data-image-page')); });

        $('#nova-folder-back-btn').on('click', () => {
            closeNpcActionsMenu();
            $('#nova-view-folder-overlay').removeClass('active');
            npcSelectMode = false;
            selectedNpcIds.clear();
            currentOpenFolderId = null;
            $('#nova-folder-bulk-bar').hide();
            $('#nova-folder-select-mode-btn').removeClass('active');
        });
        
        $('#nova-public-profile-back-btn').off('click').on('click', () => {
            $('#nova-view-public-profile').removeClass('active');
        });
        
        $('#nova-single-post-back-btn').off('click').on('click', () => {
            $('#nova-view-single-post').removeClass('active');
            replySelectMode = false;
            selectedReplyKeys.clear();
            currentSinglePost = null;
        });

        $('#nova-reply-select-mode-btn').on('click', () => {
            if (!currentSinglePost) return;
            replySelectMode = true;
            selectedReplyKeys.clear();
            openSinglePost(feedPosts.indexOf(currentSinglePost));
        });

        $('#nova-reply-cancel-select-btn').on('click', () => {
            replySelectMode = false;
            selectedReplyKeys.clear();
            if (currentSinglePost) openSinglePost(feedPosts.indexOf(currentSinglePost));
        });

        $('#nova-reply-confirm-delete-btn').on('click', () => {
            if (selectedReplyKeys.size === 0 || !currentSinglePost) return;
            const post = currentSinglePost;

            const label = pluralUi(selectedReplyKeys.size, { ru: ['ответ', 'ответа', 'ответов'], en: ['reply', 'replies'] });
            novaConfirm(`${t('Удалить')} ${label} ${t('вместе со всеми вложенными?')} ${t('Это действие необратимо.')}`, () => {
                // Глубже — раньше: если сначала убрать родителя, путь до отдельно
                // выбранного потомка станет невалидным ДО того, как мы до него дойдём
                const paths = Array.from(selectedReplyKeys)
                    .map(k => k.split(',').filter(Boolean).map(Number))
                    .filter(p => p.length > 0)
                    .sort((a, b) => {
                        if (a.length !== b.length) return b.length - a.length;
                        for (let i = 0; i < a.length; i++) {
                            if (a[i] !== b[i]) return b[i] - a[i];
                        }
                        return 0;
                    });

                const removed = [];
                paths.forEach(path => {
                    let arr = post.replies;
                    for (let i = 0; i < path.length - 1; i++) {
                        arr = arr?.[path[i]]?.replies;
                    }
                    if (!arr) return;
                    const idx = path[path.length - 1];
                    if (idx >= 0 && idx < arr.length) {
                        revertRelationshipsDeep(arr[idx]);
                        removed.push(...arr.splice(idx, 1));
                    }
                });

                saveFeed();
                releaseNovaImages(removed);
                replySelectMode = false;
                selectedReplyKeys.clear();
                openSinglePost(feedPosts.indexOf(post));
                renderFeed();
                toastr.success(`${t('Удалено:')} ${label}.`);
            });
        });

        $('.nova-profile-tab').off('click').on('click', function() {
            $('.nova-profile-tab').removeClass('active').css('color', 'var(--nova-text-muted)');
            $('.nova-profile-tab-indicator').hide();
            
            $(this).addClass('active').css('color', 'var(--nova-text)');
            $(this).find('.nova-profile-tab-indicator').show();
        });
    }

    function saveNovaSettings() {
        const { extensionSettings, saveSettingsDebounced } = SillyTavern.getContext();
        if (!extensionSettings.NOVA) extensionSettings.NOVA = {};
        
        const selectedProfileName = $('#nova-proxy-list').val();
        extensionSettings.NOVA.connection_profile = selectedProfileName;
        // Запоминаем id — имя профиля пользователь может поменять в Connection Manager
        extensionSettings.NOVA.connection_profile_id = $('#nova-proxy-list option:selected').data('profile-id') || '';
        extensionSettings.NOVA.context_size = $('#nova-context-size').val();
        extensionSettings.NOVA.max_tokens = $('#nova-max-tokens').val();
        extensionSettings.NOVA.feed_history_size = $('#nova-feed-history-size').val();
        extensionSettings.NOVA.dm_history_size = $('#nova-dm-history-size').val();
        extensionSettings.NOVA.thinking_budget = $('#nova-thinking-budget').val();
        extensionSettings.NOVA.include_char_card = $('#nova-include-char-card').is(':checked');
        extensionSettings.NOVA.include_persona = $('#nova-include-user-persona').is(':checked');
        extensionSettings.NOVA.include_lorebooks = $('#nova-include-world-info').is(':checked');
        extensionSettings.NOVA.include_author_note = $('#nova-include-author-note').is(':checked');
        extensionSettings.NOVA.rp_language = $('#nova-rp-language').val() || 'ru';
        extensionSettings.NOVA.ui_language = $('#nova-ui-language').val() || 'ru';
        extensionSettings.NOVA.theme = $('#nova-theme').val() === 'light' ? 'light' : 'dark';

        saveSettingsDebounced();
    }

    /** Заголовок шапки: открытая страница настроек, иначе — активная вкладка. */
    function syncHeaderTitle() {
        const page = $('#nova-view-settings').attr('data-page');
        const title = page
            ? $(`.nova-row[data-settings-page="${page}"] .nova-row-title`).text()
            : (t(NOVA_MENU_TABS[$('#nova-panel-container').attr('data-nova-tab')] || '') || $('.nova-nav-btn.active').attr('aria-label'));
        if (title) $('#nova-header-title').text(title);
        $('#nova-header-back').css('display', page ? 'grid' : 'none');
    }

    /** Страница внутри «Настроек»; пустое имя — общий список. */
    function openSettingsPage(page) {
        $('#nova-view-settings').attr('data-page', page);
        $('#nova-panel-container > .nova-content').scrollTop(0);
        updateSettingsSummaries();
        syncHeaderTitle();
    }

    /**
     * Варианты выбора: выпадающим списком, переключателем или кнопками. Значение
     * по-прежнему держит скрытый <select>, поэтому загрузка и сохранение не меняются.
     */
    function renderChoices() {
        $('.nova-choice').each(function() {
            const select = document.getElementById(this.dataset.choice);
            if (this.classList.contains('dropdown')) {
                this.innerHTML = buildCustomSelect(`${select.id}-dropdown`, [...select.options].map((o, i) => ({ value: String(i), label: escapeHtml(o.text) })), String(select.selectedIndex));
                return;
            }
            this.innerHTML = [...select.options].map((o, i) => `
                <button type="button" role="radio" aria-checked="${o.selected}" data-index="${i}">${escapeHtml(o.text)}</button>`).join('');
        });
    }

    function wireChoices($root) {
        wireCustomSelects($('#nova-view-settings'));
        $root.on('click', '.nova-choice.dropdown .nova-select-option', function() {
            const select = document.getElementById(this.closest('.nova-choice').dataset.choice);
            const index = Number(this.dataset.value);
            if (select.selectedIndex === index) return;
            select.selectedIndex = index;
            $(select).trigger('change');
        });
        $root.on('click', '.nova-choice:not(.dropdown) button', function() {
            const select = document.getElementById(this.parentElement.dataset.choice);
            const index = Number(this.dataset.index);
            if (select.selectedIndex === index) return;
            select.selectedIndex = index;
            $(select).trigger('change');
            renderChoices();
            $root.find(`[data-choice="${select.id}"] [data-index="${index}"]`).trigger('focus');
        });
    }

    /** Предупреждение под уровнем рассуждений: не всякая модель его слушает. */
    function describeThinkingCaveat() {
        const ctx = SillyTavern.getContext();
        const profile = (ctx.extensionSettings?.connectionManager?.profiles || []).find(p => p.name === $('#nova-proxy-list').val());
        const source = profile ? ctx.CONNECT_API_MAP?.[profile.api]?.source : ctx.chatCompletionSettings?.chat_completion_source;
        const caveat = reasoningCaveat($('#nova-thinking-budget').val(), source, profile?.model || getSourceModel(ctx, source));
        if (caveat === 'ignored') return t('Таверна не передаёт этой модели уровень, решает сам сервис.');
        if (caveat === 'always') return t('Эта модель думает всегда — уйдёт минимальный уровень.');
        return '';
    }

    function renderReactionSettings() {
        const style = emojiStyle(getNovaSettings().emoji_style);
        const quick = quickReaction(getNovaSettings().quick_reaction);
        $('#nova-quick-reaction').html([...REACTIONS, ''].map(e => `
            <button type="button" role="radio" aria-checked="${e === quick}" data-e="${e}">${e ? reactionEmoji(e, style) : t('Выкл')}</button>`).join(''));
        $('#nova-emoji-styles').html(Object.entries(EMOJI_STYLES).map(([id, name]) => `
            <button type="button" class="nova-row" role="radio" aria-checked="${id === style}" data-style="${id}">
                <span class="nova-row-main"><span class="nova-row-title">${escapeHtml(t(name))}</span><span class="nova-emoji-row">${REACTIONS.map(e => reactionEmoji(e, id)).join('')}</span></span>
                <i class="fa-solid fa-check"></i>
            </button>`).join(''));
    }

    function bindReactionSettings() {
        const save = (key, value, focus) => {
            const { extensionSettings, saveSettingsDebounced } = SillyTavern.getContext();
            extensionSettings.NOVA ??= {};
            extensionSettings.NOVA[key] = value;
            saveSettingsDebounced();
            updateSettingsSummaries();
            $(focus).trigger('focus');
        };
        $('#nova-quick-reaction').on('click', 'button', function() { save('quick_reaction', this.dataset.e, `#nova-quick-reaction [data-e="${this.dataset.e}"]`); });
        $('#nova-emoji-styles').on('click', 'button', function() { save('emoji_style', this.dataset.style, `#nova-emoji-styles [data-style="${this.dataset.style}"]`); });
    }

    /** Текущие значения под строками списка настроек — чтобы не открывать страницу ради проверки. */
    function updateSettingsSummaries() {
        renderChoices();
        const picked = id => $(`#${id} option:selected`).text();
        const amount = id => { const v = String($(`#${id}`).val()); return v === '0' ? '∞' : v; };
        $('#nova-sum-model').text(`${picked('nova-proxy-list')} · ${t('рассуждения')}: ${picked('nova-thinking-budget').toLowerCase()}`);
        $('#nova-sum-context').text(`${t('Ролевая')} ${amount('nova-context-size')} · ${t('лента')} ${amount('nova-feed-history-size')} · ${t('личка')} ${amount('nova-dm-history-size')}`);
        $('#nova-thinking-note').text(describeThinkingCaveat());
        $('#nova-sum-look').text(`${picked('nova-ui-language')} · ${picked('nova-theme')}`);
        $('#nova-sum-reactions').text(t(EMOJI_STYLES[emojiStyle(getNovaSettings().emoji_style)]));
        if ($('#nova-view-settings').attr('data-page') === 'reactions') renderReactionSettings();
        const image = getImageSettings();
        const profile = getActiveImageProfile();
        $('#nova-sum-generator').text(profile ? [profile.name, profile.model].filter(Boolean).join(' · ') : t('Не подключён'));
        $('#nova-sum-images').text(image.enabled ? `${t('До')} ${image.max_per_batch} ${t('за раз')}` : t('Выключено'));
    }

    // ─── UI генерации изображений ─────────────────────────────────────────────

    /** Страница внутри «Фото и референсов»; пустое имя — общий список. */
    function openImagePage(page) {
        const $view = $('#nova-view-image-settings').attr('data-page', page);
        const title = page === 'conn' ? t('Генератор картинок') : page ? $view.find(`[data-image-page="${page}"] .nova-row-title`).text() : t('Фото и референсы');
        $('#nova-image-settings-title').text(title);
        $view.find('> .nova-content').scrollTop(0);
        updateImageSummaries();
        // Высоту растущих полей можно измерить только на видимой странице
        $view.find(`.nova-img-page[data-page="${page}"] textarea.nova-autogrow`).each(function() { autoGrowTextarea(this); });
    }

    /** Текущие значения под строками общего списка. */
    function updateImageSummaries() {
        const cfg = getImageSettings();
        const people = getActiveProfiles().filter(p => !p.isUser);
        const allowed = people.filter(p => canAttachPhoto(p.handle)).length;
        $('#nova-img-sum-who').text(allowed === people.length ? t('Всем') : allowed ? `${allowed} ${t('из')} ${people.length}` : t('Никому'));
        const source = getImageSource(currentImageSource());
        const foreignStyle = source && cfg.source_style !== false ? readSourceStyle(source.id, getAllExtensionSettings()) : null;
        const foreignRefs = getSourceReferences().length;
        $('#nova-img-sum-style').text(foreignStyle?.text ? `${foreignStyle.name || t('Свой')} · ${source.title}` : getActiveImageStyle()?.name || '');
        $('#nova-image-style-external').text(foreignStyle?.text ? `${t('Сейчас действует стиль из')} ${source.title}${foreignStyle.name ? `: ${foreignStyle.name}` : ''}.` : '');
        $('#nova-image-refs-external').text(foreignRefs ? `${t('И ещё из')} ${source.title}: ${foreignRefs}` : '');
        $('#nova-img-sum-preset').text(getActiveImagePreset()?.name || '');
        const refs = getReferences().filter(r => !r.archived).length;
        $('#nova-img-sum-refs').text(cfg.references_enabled === false ? t('Выключено') : refs ? `${t('Фото:')} ${refs}` : t('Пока не добавлены'));
    }

    /** Меню «Сменить»: готовые варианты и создание нового. */
    function openImageVariantMenu(anchor, list, activeId, createLabel, onPick, onCreate) {
        showItemActionMenu([
            ...list.map(v => ({
                label: v.name || t('Без названия'),
                icon: v.id === activeId ? 'fa-check' : '',
                onClick: () => {
                    onPick(v.id);
                    saveImageSettings();
                    renderImageSettings();
                },
            })),
            { label: createLabel, icon: 'fa-plus', onClick: onCreate },
        ], anchor);
    }

    /** Верх страницы генератора: откуда настройки и что именно оттуда пришло. */
    function renderImageSource() {
        const cfg = getImageSettings();
        const settings = getAllExtensionSettings();
        const state = id => installedImageExtensions && (installedImageExtensions[id] === 'on' ? '' : installedImageExtensions[id] === 'off' ? t('выключено') : t('не установлено'));
        const options = [
            { value: 'own', label: t('Свои настройки') },
            { value: 'auto', label: t('Определить автоматически') },
            ...IMAGE_SOURCES.map(s => ({ value: s.id, label: [`${s.title} — ${s.author}`, state(s.id)].filter(Boolean).join(' · ') })),
        ];
        $('#nova-image-source').empty().append(options.map(o => $('<option>', { value: o.value, text: o.label }))).val(cfg.source);
        renderChoices();

        const source = getImageSource(currentImageSource());
        $('#nova-image-external').css('display', source ? 'block' : 'none');
        $('#nova-image-profile-test').css('display', getActiveImageProfile() ? '' : 'none');
        $('#nova-image-profile-delete').css('display', cfg.source === 'own' && cfg.profiles.length ? '' : 'none');
        if (cfg.source === 'own') return void $('#nova-image-source-note').text('');
        if (!source) return void $('#nova-image-source-note').text(t('Ни одного подходящего расширения не нашлось.'));

        const { profile, problem, detail } = readSourceProfile(source.id, settings);
        const host = profile && (() => { try { return new URL(profile.endpoint).host; } catch { return ''; } })();
        const about = profile ? [profile.model, host].filter(Boolean).join(' · ')
            : problem === 'unsupported' ? `${detail}: ${t('через NOVA пока не рисует')}`
            : t('Там не заполнены адрес, ключ или модель.');
        $('#nova-image-source-note').text(cfg.source === 'auto' ? `${source.title} — ${source.author}. ${about}` : about);

        const refs = listSourceReferences(source.id, settings, imageSourceEnv()).length;
        const style = readSourceStyle(source.id, settings);
        $('#nova-image-source-refs').prop('checked', cfg.source_refs !== false);
        $('#nova-image-source-refs-sub').text(refs ? `${t('Для этого чата:')} ${refs}` : t('Для этого чата там пусто'));
        $('#nova-image-source-style').prop('checked', cfg.source_style !== false);
        $('#nova-image-source-style-sub').text(style.text ? style.name || t('Выбран') : t('Там не выбран, будет стиль NOVA'));
    }

    /** Подставляет сохранённые настройки во все страницы экрана. */
    function renderImageSettings() {
        const cfg = getImageSettings();

        $('#nova-image-enabled').prop('checked', !!cfg.enabled);
        $('#nova-image-max').val(cfg.max_per_batch);
        $('#nova-image-max-val').text(cfg.max_per_batch);

        const active = getOwnImageProfile();
        renderImageSource();

        // Подключение может быть заимствовано — тогда свой редактор не нужен вовсе
        $('#nova-image-own-profile').css('display', cfg.source === 'own' ? 'block' : 'none');
        $('#nova-image-profile-editor').css('display', active ? 'flex' : 'none');
        $('#nova-image-profile-create').css('display', cfg.profiles.length ? 'none' : 'flex');

        const type = ['gemini', 'naistera'].includes(active?.apiType) ? active.apiType : 'openai';
        $('#nova-image-type-select-wrap').html(buildCustomSelect('nova-image-profile-type', [
            { value: 'openai', label: t('OpenAI-совместимый') },
            { value: 'gemini', label: 'Gemini / nano-banana' },
            { value: 'naistera', label: 'Naistera' },
        ], type));

        renderModelSelect(active);

        $('#nova-image-aspect-select-wrap').html(buildCustomSelect(
            'nova-image-profile-aspect',
            NOVA_ASPECT_RATIOS.map(v => ({ value: v, label: v })),
            NOVA_ASPECT_RATIOS.includes(active?.aspect_ratio) ? active.aspect_ratio : '1:1',
        ));
        $('#nova-image-imagesize-select-wrap').html(buildCustomSelect(
            'nova-image-profile-imagesize',
            ['1K', '2K', '4K'].map(v => ({ value: v, label: v })),
            active?.image_size || '1K',
        ));

        if (active) {
            $('#nova-image-profile-name').val(active.name || '');
            $('#nova-image-profile-endpoint').val(active.endpoint || '');
            // Сам ключ в поле не кладём (он остаётся в DOM): пустое поле = «не менять»
            $('#nova-image-profile-key').val('').attr('placeholder', active.apiKey ? t('Ключ сохранён') : t('API-ключ'));
        }
        updateImageTypeRows();

        // Последний вариант удалить нельзя — кнопки тогда нет
        $('#nova-image-preset-delete').css('display', cfg.presets.length > 1 ? 'block' : 'none');
        $('#nova-image-style-delete').css('display', cfg.styles.length > 1 ? 'block' : 'none');

        const preset = getActiveImagePreset();
        if (preset) {
            $('#nova-image-preset-name').val(preset.name || '');
            $('#nova-image-preset-prompt').val(preset.prompt || '');
        }

        const style = getActiveImageStyle();
        if (style) {
            $('#nova-image-style-name').val(style.name || '');
            // .val() не порождает input — высоту после подстановки пресета ставим сами
            $('#nova-image-style-text').val(style.style || '').each(function() { autoGrowTextarea(this); });
            $('#nova-image-style-thumb').html(style.preview
                ? `<img src="${escapeHtml(style.preview)}" alt="">`
                : '<i class="fa-solid fa-image"></i>');
        }

        renderPhotoPermissions();
        renderReferenceSlots();
        updateImageSummaries();
    }

    // Списки моделей, подтянутые с провайдера, по id профиля. Живут до перезагрузки:
    // дёргать /v1/models на каждую перерисовку настроек незачем
    const imageModelCache = new Map();

    async function loadNaisteraModels(profile) {
        // Метка до запроса: перерисовка экрана не должна запускать второй такой же
        imageModelCache.set(profile.id, NAISTERA_MODELS);
        try {
            imageModelCache.set(profile.id, await fetchNaisteraModels(profile.endpoint, profile.apiKey));
            const own = getOwnImageProfile();
            if (own?.id === profile.id && own.apiType === 'naistera') renderModelSelect(own);
        } catch (e) {
            console.warn('[NOVA] Список моделей Naistera не загрузился, показываю запасной', e);
        }
    }

    /** Модель — списком. Пока список не подтянут, показываем то, что уже выбрано. */
    function renderModelSelect(profile) {
        const $wrap = $('#nova-image-model-select-wrap');
        if (!$wrap.length) return;

        const current = String(profile?.model || '').trim();
        const isNaistera = profile?.apiType === 'naistera';
        const cached = imageModelCache.get(profile?.id);
        let list = (cached || (isNaistera ? NAISTERA_MODELS : [])).map(m => (typeof m === 'string' ? { id: m, name: m } : m));
        // Список Naistera открытый — подтягиваем сами, без кнопки
        if (isNaistera && !cached) loadNaisteraModels(profile);

        // Сохранённая модель может не встретиться в списке — не теряем её
        if (current && !list.some(m => m.id === current)) list = [{ id: current, name: isNaistera && cached ? `${current} · ${t('нет в списке')}` : current }, ...list];

        const $hint = $('#nova-image-model-hint');
        if (!list.length) {
            $wrap.html(buildCustomSelect('nova-image-profile-model', [{ value: '', label: t('— нажмите обновить —') }], ''));
            $hint.text(t('Впишите адрес и ключ, затем обновите список.'));
        } else {
            $wrap.html(buildCustomSelect('nova-image-profile-model', list.map(m => ({ value: escapeHtml(m.id), label: escapeHtml(m.name) })), current || list[0].id));
            $hint.text('');
        }
    }

    /**
     * Список «кому можно фото» — ровно те, кто участвует в ТЕКУЩЕМ чате:
     * персонажи карточки/группы плюс NPC из активных папок этого чата.
     *
     * Сам запрет хранится по хэндлам и НЕ чистится при смене чата: иначе,
     * заглянув в другой чат, вы бы потеряли расставленные тут галочки.
     * Запись про персонажа из другого чата просто не показывается.
     */
    function renderPhotoPermissions() {
        const $box = $('#nova-photo-permissions');
        if (!$box.length) return;
        $box.empty();

        const profiles = getActiveProfiles().filter(p => !p.isUser);
        if (!profiles.length) {
            $box.append(`<p class="nova-note">${t('Нет активных персонажей и NPC.')}</p>`);
            return;
        }

        profiles.forEach(p => {
            const handle = normHandle(p.handle);
            const allowed = canAttachPhoto(p.handle);
            $box.append(`
                <label class="nova-row">
                    ${renderThreadAvatar(p, 40)}
                    <span class="nova-row-main"><span class="nova-row-title">${escapeHtml(p.name)}</span><span class="nova-row-sub">${escapeHtml(p.handle)}</span></span>
                    <span class="nova-switch"><input type="checkbox" class="nova-photo-allow" data-handle="${escapeHtml(handle)}" ${allowed ? 'checked' : ''}><span class="nova-slider"></span></span>
                </label>
            `);
        });
    }

    function setPhotoAllowed(handle, allowed) {
        const cfg = getImageSettings();
        const key = normHandle(handle);
        const blocked = new Set(cfg.photo_blocked.map(normHandle).filter(Boolean));
        if (allowed) blocked.delete(key);
        else blocked.add(key);
        cfg.photo_blocked = Array.from(blocked);
        saveImageSettings();
    }

    function bindPhotoPermissionEvents() {
        $(document).on('change', '.nova-photo-allow', function() {
            setPhotoAllowed($(this).data('handle'), $(this).is(':checked'));
        });

        $('#nova-photo-allow-all').on('click', () => {
            const cfg = getImageSettings();
            // Чистим весь запрет, а не только видимых: заодно уходят хвосты от старых чатов
            cfg.photo_blocked = [];
            saveImageSettings();
            renderPhotoPermissions();
        });

        $('#nova-photo-deny-all').on('click', () => {
            getActiveProfiles().filter(p => !p.isUser).forEach(p => setPhotoAllowed(p.handle, false));
            renderPhotoPermissions();
        });
    }

    // Какой слот сейчас ждёт файл: один input[type=file] обслуживает и добавление,
    // и замену картинки в существующем референсе
    let pendingRefSlotId = null;

    /**
     * Короткая сводка для свёрнутой карточки: по ней референс должен опознаваться
     * не разворачивая — иначе список из десятка одинаковых полосок бесполезен.
     */
    function describeReferenceBinding(ref, profiles) {
        const bound = ref.handles[0] || '';
        if (!bound) return '';
        const profile = profiles.find(p => normHandle(p.handle) === bound);
        return profile ? profile.name : `@${bound}`;
    }

    function buildReferenceCard(ref, profiles) {
        const bound = ref.handles[0] || '';
        const inChat = profiles.some(p => normHandle(p.handle) === bound);

        // Привязка к персонажу из ДРУГОГО чата — не ошибка: референс Нанами
        // работает везде, где он постит. Но молча показывать «не привязан»
        // нельзя, иначе интерфейс врёт про сохранённое состояние
        const options = [`<option value="">${t('— не привязан —')}</option>`]
            .concat(bound && !inChat
                ? [`<option value="${escapeHtml(bound)}" selected>@${escapeHtml(bound)} ${t('нет в этом чате')}</option>`]
                : [])
            .concat(profiles.map(p => {
                const selected = normHandle(p.handle) === bound ? ' selected' : '';
                return `<option value="${escapeHtml(normHandle(p.handle))}"${selected}>${escapeHtml(p.name)} (${escapeHtml(p.handle)})</option>`;
            }))
            .join('');

        return `
            <details class="nova-ref-item" data-id="${ref.id}">
                <summary class="nova-row nova-ref-summary">
                    <span class="nova-ref-mini">${ref.image
                        ? `<img src="${escapeHtml(ref.image)}" alt="">`
                        : '<i class="fa-solid fa-image"></i>'}</span>
                    <span class="nova-row-main">
                        <span class="nova-row-title">${escapeHtml(ref.name || t('Без имени'))}</span>
                        <span class="nova-row-sub">${escapeHtml(referenceSummary(ref, profiles))}</span>
                    </span>
                    <i class="fa-solid fa-chevron-down nova-row-go"></i>
                </summary>
                <div class="nova-form nova-ref-card" data-id="${ref.id}">
                    <div class="nova-field-thumb">
                        <button type="button" class="nova-ref-thumb" title="${t('Заменить изображение')}" aria-label="${t('Заменить изображение')}">${ref.image ? `<img src="${escapeHtml(ref.image)}" alt="">` : '<i class="fa-solid fa-image"></i>'}</button>
                        <label class="nova-field"><span>${t('Имя')}</span><input type="text" class="nova-field-input nova-ref-name" value="${escapeHtml(ref.name)}"></label>
                    </div>
                    <label class="nova-field"><span>${t('Чья внешность')}</span><select class="nova-field-input nova-ref-handle">${options}</select></label>
                    <label class="nova-field"><span>${t('Слова, по которым узнавать в кадре')}</span><textarea class="nova-field-input nova-autogrow nova-ref-keywords" rows="1" placeholder="${t('Через запятую')}">${escapeHtml(ref.keywords.join(', '))}</textarea></label>
                    <label class="nova-row">
                        <span class="nova-row-main"><span class="nova-row-title">${t('Прикладывать всегда')}</span><span class="nova-row-sub">${t('Иначе — только когда назван в кадре')}</span></span>
                        <span class="nova-switch"><input type="checkbox" class="nova-ref-mode" ${ref.mode === 'always' ? 'checked' : ''}><span class="nova-slider"></span></span>
                    </label>
                    <label class="nova-row">
                        <span class="nova-row-main"><span class="nova-row-title">${t('Подписать имя на картинке')}</span></span>
                        <span class="nova-switch"><input type="checkbox" class="nova-ref-label" ${ref.label ? 'checked' : ''}><span class="nova-slider"></span></span>
                    </label>
                    <div class="nova-edit-actions">
                        <button type="button" class="nova-pill nova-ref-archive">${t('В архив')}</button>
                        <button type="button" class="nova-text-danger nova-ref-delete">${t('Удалить')}</button>
                    </div>
                </div>
            </details>
        `;
    }

    /** Подпись свёрнутого референса: чей он и когда прикладывается. */
    function referenceSummary(ref, profiles) {
        return [
            describeReferenceBinding(ref, profiles),
            ref.mode === 'always' ? t('Всегда') : t('Когда в кадре'),
        ].filter(Boolean).join(' · ');
    }

    function renderReferenceSlots() {
        const $list = $('#nova-image-refs-list');
        if (!$list.length) return;

        const cfg = getImageSettings();
        const all = getReferences();
        const active = all.filter(r => !r.archived);
        const archived = all.filter(r => r.archived);
        $('#nova-image-refs-enabled').prop('checked', cfg.references_enabled !== false);
        $list.empty();

        const profiles = getActiveProfiles();

        if (!active.length) {
            $list.append(`<p class="nova-note">${archived.length ? t('Все в архиве.') : t('Пока ничего нет.')}</p>`);
        } else {
            active.forEach(ref => $list.append(buildReferenceCard(ref, profiles)));
        }

        renderReferenceArchive(archived, profiles);
    }

    function renderReferenceArchive(archived, profiles) {
        const $wrap = $('#nova-image-refs-archive-wrap');
        const $box = $('#nova-image-refs-archive');
        if (!$wrap.length || !$box.length) return;

        // Пустой архив не показываем вовсе — пока туда ничего не убирали,
        // лишний раздел в настройках только мешает
        $wrap.toggle(archived.length > 0);
        $box.empty();

        archived.forEach(ref => {
            const boundLabel = describeReferenceBinding(ref, profiles);
            $box.append(`
                <div class="nova-row nova-row-static nova-ref-archived" data-id="${ref.id}">
                    <span class="nova-ref-mini">${ref.image
                        ? `<img src="${escapeHtml(ref.image)}" alt="">`
                        : '<i class="fa-solid fa-image"></i>'}</span>
                    <span class="nova-row-main">
                        <span class="nova-row-title">${escapeHtml(ref.name || t('Без имени'))}</span>
                        <span class="nova-row-sub">${escapeHtml(boundLabel)}</span>
                    </span>
                    <button type="button" class="nova-row-btn nova-ref-delete" title="${t('Удалить навсегда')}" aria-label="${t('Удалить навсегда')}"><i class="fa-solid fa-trash"></i></button>
                    <button type="button" class="nova-pill nova-ref-restore">${t('Вернуть')}</button>
                </div>
            `);
        });
    }

    function bindReferenceEvents() {
        // Ссылка на слот берётся и из редактируемой карточки, и из строки архива —
        // у них разная разметка, но кнопка удаления общая
        const findRef = el => {
            const id = $(el).closest('.nova-ref-card, .nova-ref-archived').data('id');
            return getReferences().find(r => r.id === id) || null;
        };
        const commit = () => { saveImageSettings(); updateImageSummaries(); };
        const refreshRefSummary = (el, ref) => {
            const $summary = $(el).closest('.nova-ref-item').find('.nova-ref-summary');
            $summary.find('.nova-row-title').text(ref.name || t('Без имени'));
            $summary.find('.nova-row-sub').text(referenceSummary(ref, getActiveProfiles()));
        };

        $('#nova-image-refs-enabled').on('change', function() {
            getImageSettings().references_enabled = $(this).is(':checked');
            commit();
        });

        // Добавление и замена идут через один input: новый слот создаётся только
        // после того, как файл реально выбран, иначе в списке копятся пустышки
        $('#nova-image-ref-add').on('click', () => {
            pendingRefSlotId = null;
            $('#nova-image-ref-file').trigger('click');
        });

        // Селектор привязан к списку референсов не для красоты: превью стиля
        // (#nova-image-style-thumb) переиспользует и класс .nova-ref-thumb, и
        // обёртку .nova-ref-card, поэтому без этой привязки клик по нему открывал
        // ДВА диалога выбора файла разом — свой и этот, — а выбранная картинка
        // заодно создавала пустой референс на ровном месте
        $(document).on('click', '#nova-image-refs-list .nova-ref-thumb', function() {
            pendingRefSlotId = $(this).closest('.nova-ref-card').data('id');
            $('#nova-image-ref-file').trigger('click');
        });

        $('#nova-image-ref-file').on('change', async function() {
            const file = this.files?.[0];
            this.value = '';
            if (!file) return;

            try {
                // 768px хватает, чтобы модель разобрала лицо, и не раздувает папку
                const dataUrl = await compressImageFile(file, 768, 0.85);
                const path = await uploadNovaImage(dataUrl);
                const cfg = getImageSettings();

                let addedId = '';
                if (pendingRefSlotId) {
                    const ref = getReferences().find(r => r.id === pendingRefSlotId);
                    if (ref) ref.image = path;
                } else {
                    const added = normalizeReference({ name: '', image: path, mode: 'auto' });
                    cfg.references.push(added);
                    addedId = added.id;
                }
                commit();
                renderReferenceSlots();
                // Карточки теперь свёрнуты — только что добавленную сразу раскрываем
                // и ставим курсор в имя, иначе после загрузки фото пришлось бы ещё
                // искать и разворачивать безымянный слот вручную
                if (addedId) {
                    const $added = $(`.nova-ref-item[data-id="${addedId}"]`).prop('open', true);
                    $added.find('.nova-ref-name').trigger('focus');
                    $added.find('textarea.nova-autogrow').each(function() { autoGrowTextarea(this); });
                }
            } catch (e) {
                console.error('[NOVA] Не удалось загрузить референс', e);
                toastr.error(t('Не удалось загрузить референс:') + ' ' + errorText(e));
            } finally {
                pendingRefSlotId = null;
            }
        });

        $(document).on('change', '.nova-ref-name', function() {
            const ref = findRef(this);
            if (ref) { ref.name = $(this).val().trim(); commit(); refreshRefSummary(this, ref); }
        });

        $(document).on('change', '.nova-ref-handle', function() {
            const ref = findRef(this);
            if (!ref) return;
            const handle = normHandle($(this).val());
            ref.handles = handle ? [handle] : [];
            commit();
            refreshRefSummary(this, ref);
        });

        $(document).on('change', '.nova-ref-keywords', function() {
            const ref = findRef(this);
            if (!ref) return;
            ref.keywords = String($(this).val()).split(',').map(k => k.trim()).filter(Boolean);
            commit();
        });

        $(document).on('change', '.nova-ref-mode', function() {
            const ref = findRef(this);
            if (ref) { ref.mode = $(this).is(':checked') ? 'always' : 'auto'; commit(); refreshRefSummary(this, ref); }
        });

        $(document).on('change', '.nova-ref-label', function() {
            const ref = findRef(this);
            if (ref) { ref.label = $(this).is(':checked'); commit(); }
        });

        // Пока карточка свёрнута, у полей внутри scrollHeight = 0 и автовысоту
        // посчитать нельзя (см. autoGrowTextarea). Событие toggle у <details> не
        // всплывает, поэтому ловим клик по шапке и меряем уже после разворота.
        $(document).on('click', '.nova-ref-summary', function() {
            const $item = $(this).closest('.nova-ref-item');
            requestAnimationFrame(() => {
                if (!$item.prop('open')) return;
                $item.find('textarea.nova-autogrow').each(function() { autoGrowTextarea(this); });
            });
        });

        $(document).on('click', '.nova-ref-archive', function() {
            const ref = findRef(this);
            if (!ref) return;
            // Без подтверждения: действие обратимо одним нажатием в архиве,
            // в отличие от удаления
            ref.archived = true;
            commit();
            renderReferenceSlots();
            toastr.info(`«${ref.name || t('Без имени')}» ${t('— в архиве.')}`);
        });

        $(document).on('click', '.nova-ref-restore', function() {
            const ref = findRef(this);
            if (!ref) return;
            ref.archived = false;
            commit();
            renderReferenceSlots();
        });

        $(document).on('click', '.nova-ref-delete', function() {
            const ref = findRef(this);
            if (!ref) return;
            novaConfirm(`${t('Удалить референс')}${ref.name ? ` «${ref.name}»` : ''}?`, () => {
                const cfg = getImageSettings();
                cfg.references = cfg.references.filter(r => r.id !== ref.id);
                commit();
                renderReferenceSlots();
            });
        });
    }

    /** Размер против соотношения сторон — у двух типов API поля разные. */
    function updateImageTypeRows() {
        const type = String($('#nova-image-profile-type').attr('data-value') || 'openai');
        // Соотношение сторон есть и у Gemini, и у Naistera; попиксельный размер — только у OpenAI.
        // Разрешение (1K/2K/4K) понимает лишь Gemini
        const hasAspect = type === 'gemini' || type === 'naistera';
        $('#nova-image-gemini-rows').css('display', hasAspect ? 'flex' : 'none');
        $('#nova-image-imagesize-row').css('display', type === 'gemini' ? 'flex' : 'none');
        $('#nova-image-size-row').css('display', hasAspect ? 'none' : 'flex');
    }

    function bindImageSettingsEvents() {
        $('#nova-image-source').on('change', function() {
            getImageSettings().source = String($(this).val() || 'own');
            saveImageSettings();
            renderImageSettings();
        });
        $('#nova-image-source-refs, #nova-image-source-style').on('change', function() {
            getImageSettings()[this.id === 'nova-image-source-refs' ? 'source_refs' : 'source_style'] = this.checked;
            saveImageSettings();
            updateImageSummaries();
        });

        $('#nova-image-enabled').on('change', function() {
            const cfg = getImageSettings();
            cfg.enabled = $(this).is(':checked');
            if (cfg.enabled && !getActiveImageProfile()) {
                toastr.warning(t('Подключите генератор: Настройки → Генератор картинок.'), 'NOVA');
            }
            saveImageSettings();
            updateImageSummaries();
        });

        $('#nova-image-max').on('input', function() {
            const cfg = getImageSettings();
            cfg.max_per_batch = parseInt($(this).val(), 10) || 1;
            $('#nova-image-max-val').text(cfg.max_per_batch);
            saveImageSettings();
            updateImageSummaries();
        });

        // Раскрытие/выбор в кастомных списках блока картинок. Экран генерации
        // изображений — ОТДЕЛЬНЫЙ оверлей (#nova-view-image-settings), а не часть
        // вкладки "Настройки" (#nova-view-settings, в которой вообще нет кастомных
        // списков) — из-за этой опечатки в ID триггер списков ни разу не получал
        // класс .open, и все 7 выпадающих списков на этом экране (профиль, тип,
        // модель, соотношение сторон, размер, пресет, стиль) не открывались по клику
        wireCustomSelects($('#nova-view-image-settings'));

        $('#nova-image-model-refresh').on('click', async function() {
            const $btn = $(this);
            if ($btn.prop('disabled')) return;

            // Тянем по тому, что сейчас в полях, а не по сохранённому профилю:
            // иначе сначала пришлось бы сохранять, а потом обновлять
            const cfg = getImageSettings();
            const active = getOwnImageProfile();
            const draft = {
                id: active?.id || '__draft',
                apiType: String($('#nova-image-profile-type').attr('data-value') || 'openai'),
                endpoint: $('#nova-image-profile-endpoint').val().trim() || active?.endpoint || '',
                apiKey: $('#nova-image-profile-key').val().trim() || active?.apiKey || '',
                model: String($('#nova-image-profile-model').attr('data-value') || ''),
            };

            $btn.prop('disabled', true).find('i').addClass('fa-spin');
            try {
                const models = await fetchImageModels(draft);
                imageModelCache.set(draft.id, models);
                renderModelSelect({ ...draft, model: draft.model || models[0]?.id || models[0] });
                saveImageProfile();
                toastr.success(`${t('Загружено моделей:')} ${models.length}`, 'NOVA');
            } catch (e) {
                console.error('[NOVA] Не удалось получить список моделей', e);
                toastr.error(errorText(e), 'NOVA', { timeOut: 12000 });
            } finally {
                $btn.prop('disabled', false).find('i').removeClass('fa-spin');
            }
        });

        // Кастомный список — это div: значение лежит в data-value, а событие
        // приходит от клика по пункту, а не от change нативного <select>
        $('#nova-image-profile-editor').on('click', '.nova-select-option', function() {
            const isType = $(this).closest('#nova-image-profile-type').length > 0;
            setTimeout(() => {
                if (!isType) return saveImageProfile();
                // Модели у каждого типа свои — прежняя к новому не подходит
                const profile = getOwnImageProfile();
                imageModelCache.delete(profile?.id);
                const $endpoint = $('#nova-image-profile-endpoint');
                const type = String($('#nova-image-profile-type').attr('data-value'));
                if (type === 'naistera' && !$endpoint.val().trim()) $endpoint.val(NAISTERA_URL);
                else if (type !== 'naistera' && $endpoint.val().trim() === NAISTERA_URL) $endpoint.val('');
                $('#nova-image-profile-model').attr('data-value', '');
                saveImageProfile();
                updateImageTypeRows();
                renderModelSelect(profile);
                saveImageProfile();
            }, 0);
        });
        $('#nova-image-profile-editor').on('change', 'input', e => saveImageProfile(e.target.id));

        $('.nova-image-profile-switch').on('click', (e) => {
            const cfg = getImageSettings();
            if (!cfg.profiles.length) return createImageProfile();
            openImageVariantMenu(e.currentTarget, cfg.profiles, cfg.active_profile || cfg.profiles[0].id, t('Новый профиль'), id => { cfg.active_profile = id; }, createImageProfile);
        });

        const createImageProfile = async () => {
            const name = await novaPrompt(t('Новый профиль'), t('Название профиля'));
            if (!name) return;
            const cfg = getImageSettings();
            const profile = {
                id: `imgprof_${Date.now()}`,
                name: name.trim(),
                apiType: 'openai',
                endpoint: '',
                apiKey: '',
                model: '',
                size: '1024x1024',
                aspect_ratio: '1:1',
                image_size: '1K',
            };
            cfg.profiles.push(profile);
            cfg.active_profile = profile.id;
            saveImageSettings();
            renderImageSettings();
        };

        // Без перерисовки полей: она съела бы клик, которым человек ушёл из поля
        const saveImageProfile = (changedId = '') => {
            const cfg = getImageSettings();
            const profile = getOwnImageProfile();
            if (!profile || cfg.source !== 'own') return;
            profile.name = $('#nova-image-profile-name').val().trim() || t('Без названия');
            profile.apiType = String($('#nova-image-profile-type').attr('data-value') || 'openai');
            const endpointInput = $('#nova-image-profile-endpoint').val().trim();
            if (!endpointInput || isAllowedImageEndpoint(endpointInput)) profile.endpoint = endpointInput;
            else if (changedId === 'nova-image-profile-endpoint') toastr.error(t('Нужен https:// (http — только для своей сети).'), 'NOVA');
            const typedKey = $('#nova-image-profile-key').val().trim();
            if (typedKey) {
                profile.apiKey = typedKey;
                $('#nova-image-profile-key').val('').attr('placeholder', t('Ключ сохранён'));
            }
            profile.model = String($('#nova-image-profile-model').attr('data-value') || '').trim();
            profile.aspect_ratio = String($('#nova-image-profile-aspect').attr('data-value') || '1:1');
            profile.image_size = String($('#nova-image-profile-imagesize').attr('data-value') || '1K');
            cfg.active_profile = profile.id;
            saveImageSettings();
            updateImageSummaries();
        };

        $('#nova-image-profile-delete').on('click', () => {
            const cfg = getImageSettings();
            const profile = getOwnImageProfile();
            if (!profile) return;
            novaConfirm(`${t('Удалить профиль')} «${profile.name}»?`, () => {
                cfg.profiles = cfg.profiles.filter(p => p.id !== profile.id);
                cfg.active_profile = cfg.profiles[0]?.id || '';
                saveImageSettings();
                renderImageSettings();
            });
        });

        // Проверка боем: один реальный запрос дешевле, чем ловить опечатку в эндпоинте
        // посреди генерации ленты
        $('#nova-image-profile-test').on('click', async function() {
            const $btn = $(this);
            if ($btn.prop('disabled')) return;
            const profile = getActiveImageProfile();
            if (!profile) return toastr.warning(t('Генератор картинок не подключён'), 'NOVA');

            $btn.prop('disabled', true).text(t('Проверяю...'));
            try {
                const dataUrl = await generateNovaImageCore(
                    'A simple test photo: a red apple on a wooden table, natural window light.',
                    profile,
                );
                openImageViewer({ image: dataUrl, prompt: t('Тестовая генерация прошла успешно') });
                toastr.success(t('Профиль работает'), 'NOVA');
            } catch (e) {
                console.error('[NOVA] Проверка профиля картинок не прошла', e);
                toastr.error(errorText(e), 'NOVA', { timeOut: 12000 });
            } finally {
                $btn.prop('disabled', false).text(t('Проверить'));
            }
        });

        $('#nova-image-preset-switch').on('click', (e) => {
            const cfg = getImageSettings();
            openImageVariantMenu(e.currentTarget, cfg.presets, getActiveImagePreset()?.id, t('Новый промпт'), id => { cfg.active_preset = id; }, createImagePreset);
        });

        const createImagePreset = async () => {
            const name = await novaPrompt(t('Новый промпт'), t('Название промпта'));
            if (!name) return;
            const cfg = getImageSettings();
            const preset = {
                id: `preset_${Date.now()}`,
                name: name.trim(),
                // Пустое поле, а не копия дефолта — иначе новый промпт выглядит уже
                // заполненным чужим текстом, и непонятно, что вообще поменялось
                prompt: '',
            };
            cfg.presets.push(preset);
            cfg.active_preset = preset.id;
            saveImageSettings();
            renderImageSettings();
        };

        $('#nova-image-preset-name, #nova-image-preset-prompt').on('change', () => {
            const cfg = getImageSettings();
            const preset = getActiveImagePreset();
            if (!preset) return;
            preset.name = $('#nova-image-preset-name').val().trim() || t('Без названия');
            preset.prompt = $('#nova-image-preset-prompt').val();
            cfg.active_preset = preset.id;
            saveImageSettings();
            updateImageSummaries();
        });

        $('#nova-image-preset-delete').on('click', () => {
            const cfg = getImageSettings();
            const preset = getActiveImagePreset();
            if (!preset) return;
            if (cfg.presets.length <= 1) {
                toastr.info(t('Это последний промпт — удалить его нельзя.'));
                return;
            }
            novaConfirm(`${t('Удалить промпт')} «${preset.name}»?`, () => {
                cfg.presets = cfg.presets.filter(p => p.id !== preset.id);
                cfg.active_preset = cfg.presets[0]?.id || '';
                saveImageSettings();
                renderImageSettings();
            });
        });

        $('#nova-image-style-switch').on('click', (e) => {
            const cfg = getImageSettings();
            openImageVariantMenu(e.currentTarget, cfg.styles, getActiveImageStyle()?.id, t('Новый стиль'), id => { cfg.active_style = id; }, createImageStyle);
        });

        const createImageStyle = async () => {
            const name = await novaPrompt(t('Новый стиль'), t('Название стиля'));
            if (!name) return;
            const cfg = getImageSettings();
            const style = {
                id: `style_${Date.now()}`,
                name: name.trim(),
                style: '',
                preview: '',
            };
            cfg.styles.push(style);
            cfg.active_style = style.id;
            saveImageSettings();
            renderImageSettings();
        };

        $('#nova-image-style-name, #nova-image-style-text').on('change', () => {
            const cfg = getImageSettings();
            const style = getActiveImageStyle();
            if (!style) return;
            style.name = $('#nova-image-style-name').val().trim() || t('Без названия');
            style.style = $('#nova-image-style-text').val().trim();
            cfg.active_style = style.id;
            saveImageSettings();
            updateImageSummaries();
        });

        $('#nova-image-style-delete').on('click', () => {
            const cfg = getImageSettings();
            const style = getActiveImageStyle();
            if (!style) return;
            if (cfg.styles.length <= 1) {
                toastr.info(t('Это последний стиль — удалить его нельзя.'));
                return;
            }
            novaConfirm(`${t('Удалить стиль')} «${style.name}»?`, () => {
                cfg.styles = cfg.styles.filter(s => s.id !== style.id);
                cfg.active_style = cfg.styles[0]?.id || '';
                saveImageSettings();
                renderImageSettings();
            });
        });

        $(document).off('click.novaImgStyleThumb').on('click.novaImgStyleThumb', '#nova-image-style-thumb', () => {
            $('#nova-image-style-file').trigger('click');
        });

        $('#nova-image-style-file').on('change', async function() {
            const file = this.files?.[0];
            this.value = '';
            if (!file) return;
            const style = getActiveImageStyle();
            if (!style) return;

            try {
                const dataUrl = await compressImageFile(file, 512, 0.85);
                const path = await uploadNovaImage(dataUrl);
                style.preview = path;
                saveImageSettings();
                renderImageSettings();
            } catch (e) {
                console.error('[NOVA] Не удалось загрузить превью стиля', e);
                toastr.error(t('Не удалось загрузить превью:') + ' ' + errorText(e));
            }
        });
    }

    function refreshConnectionProfiles() {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!stContext) return;
        
        const { extensionSettings } = stContext;
        
        let profileEntries = [];

        const cmProfiles = extensionSettings?.connectionManager?.profiles || window.extension_settings?.connectionManager?.profiles || [];
        if (Array.isArray(cmProfiles)) {
            profileEntries = cmProfiles
                .filter(p => p && p.name)
                .map(p => ({ name: p.name, id: p.id || '', supported: true }));
        }

        if (profileEntries.length === 0 && window.system_settings?.api_profiles) {
            const pObj = window.system_settings.api_profiles;
            if (Array.isArray(pObj)) {
                pObj.forEach(p => { if (p.name) profileEntries.push({ name: p.name, id: p.id || '', supported: true }); });
            } else {
                Object.keys(pObj).forEach(k => profileEntries.push({ name: k, id: '', supported: true }));
            }
        }

        const profileNames = profileEntries.map(p => p.name);

        const $select = $('#nova-proxy-list');
        if (!$select.length) return;

        $select.empty();
        $select.append($('<option>', { value: '', text: t('Главный API') }));
        profileEntries.forEach(entry => {
            const $option = $('<option>', {
                value: entry.name,
                text: entry.name,
            });
            $option.attr('data-profile-id', entry.id);
            $select.append($option);
        });

        if (!extensionSettings.NOVA) extensionSettings.NOVA = {};
        const saved = extensionSettings.NOVA.connection_profile || '';
        const savedId = extensionSettings.NOVA.connection_profile_id || '';
        const byId = savedId ? profileEntries.find(p => p.id === savedId) : null;

        if (byId) {
            // Профиль мог быть переименован — ориентируемся на id
            $select.val(byId.name);
            extensionSettings.NOVA.connection_profile = byId.name;
        } else if (profileNames.includes(saved)) {
            $select.val(saved);
            const entry = profileEntries.find(p => p.name === saved);
            if (entry?.id) extensionSettings.NOVA.connection_profile_id = entry.id;
        } else {
            $select.val('');
            if (saved) {
                toastr.warning(`${t('Профиль подключения')} «${saved}» ${t('больше не существует — NOVA переключён на Главный API.')}`);
                extensionSettings.NOVA.connection_profile = '';
                extensionSettings.NOVA.connection_profile_id = '';
                stContext.saveSettingsDebounced?.();
            }
        }
        
        if (extensionSettings.NOVA.context_size) {
            $('#nova-context-size').val(extensionSettings.NOVA.context_size);
            $('#nova-context-size-val').text(extensionSettings.NOVA.context_size);
        }
        // Значения не из настроек, а через getGenSetting — иначе новый юзер увидит одно, а получит другое
        // Слайдер округляет значение до своего шага — читаем обратно, чтобы подпись не расходилась
        const maxTokensValue = String($('#nova-max-tokens').val(String(getGenSetting(stContext, 'max_tokens'))).val());
        $('#nova-max-tokens-val').text(maxTokensValue === '0' ? t('0 (Авто)') : maxTokensValue);
        const feedHistoryValue = String($('#nova-feed-history-size').val(String(getGenSetting(stContext, 'feed_history_size'))).val());
        $('#nova-feed-history-size-val').text(feedHistoryValue === '0' ? t('без лимита') : feedHistoryValue);
        const dmHistoryValue = String($('#nova-dm-history-size').val(String(getGenSetting(stContext, 'dm_history_size'))).val());
        $('#nova-dm-history-size-val').text(dmHistoryValue === '0' ? t('без лимита') : dmHistoryValue);
        // Через normalize — иначе сохранённое от старых версий 'disabled' оставит селект пустым
        $('#nova-thinking-budget').val(normalizeReasoningEffort(getGenSetting(stContext, 'thinking_budget')));
        if (extensionSettings.NOVA.include_char_card !== undefined) {
            $('#nova-include-char-card').prop('checked', extensionSettings.NOVA.include_char_card);
        }
        if (extensionSettings.NOVA.include_persona !== undefined) {
            $('#nova-include-user-persona').prop('checked', extensionSettings.NOVA.include_persona);
        }
        if (extensionSettings.NOVA.include_lorebooks !== undefined) {
            $('#nova-include-world-info').prop('checked', extensionSettings.NOVA.include_lorebooks);
        }
        $('#nova-include-author-note').prop('checked', extensionSettings.NOVA.include_author_note !== false);
        $('#nova-rp-language').val(extensionSettings.NOVA.rp_language === 'en' ? 'en' : 'ru');
        $('#nova-ui-language').val(extensionSettings.NOVA.ui_language === 'en' ? 'en' : 'ru');
        $('#nova-theme').val(extensionSettings.NOVA.theme === 'light' ? 'light' : 'dark');

        updateSettingsSummaries();
        console.log(`[NOVA] Loaded ${profileNames.length} connection profiles.`);
    }

    const DEFAULT_NPCS_SEED = DEFAULT_NPCS_SEED_DATA;

    function buildDefaultNpc(seed) {
        return buildDefaultNpcCore(seed, NovaPrompts.rp().code);
    }

    function syncDefaultNpcsLanguage(npcs) {
        return syncDefaultNpcsLanguageCore(npcs, NovaPrompts.rp().code);
    }

    const defaultFolder = {
        id: 'default',
        name: 'Default',
        icon: 'fa-folder',
        active: true,
        npcs: DEFAULT_NPCS_SEED.map(buildDefaultNpc),
    };

    async function generateCharProfile(char, $el) {
        const stContext = SillyTavern.getContext();
        
            $el.find('.nova-generate-profile-btn').html(`<i class="fa-solid fa-spinner nova-spinner"></i> ${t('Генерация...')}`).prop('disabled', true);
            
            $el.data('backup', {
                name: $el.find('.npc-name').val(),
                handle: $el.find('.npc-handle').val(),
                desc: $el.find('.npc-desc').val(),
                style: $el.find('.npc-style').val(),
                custom_avatar: $el.data('custom-avatar') || null
            });

            const charDesc = [char.description, char.personality, char.scenario].filter(Boolean).join('\n');
            const prompt = NovaPrompts.generateCharProfile(char.name, charDesc);

            try {
                const data = await callAIForJson(prompt, [], d => d && d.handle && d.desc);

            $el.find('.npc-name').val(data.name || char.name);
            $el.find('.npc-handle').val(data.handle);
            $el.find('.npc-desc').val(data.desc);
            $el.find('.npc-style').val(data.style || "");

            $el.find('.nova-revert-profile-btn').show();
            toastr.success(`${t('Профиль для')} ${char.name} ${t('сгенерирован! Не забудьте сохранить.')}`);
        } catch (e) {
            console.error("[NOVA] Char profile generation failed", e);
        } finally {
            $el.find('.nova-generate-profile-btn').html(`<i class="fa-solid fa-wand-magic-sparkles"></i> ${t('Сгенерировать')}`).prop('disabled', false);
        }
    }

    function openPublicProfile(profile) {
        $('#nova-public-profile-name').text(profile.name);
        $('#nova-public-profile-name-large').text(profile.name);
        $('#nova-public-profile-handle').text(profile.handle);
        $('#nova-public-profile-bio').text(profile.desc || '');
        // Писать можно тем, кто участвует в ленте: себе и случайному прохожему — нет
        const contact = getActiveProfiles().find(p => !p.isUser && normHandle(p.handle) === normHandle(profile.handle));
        const alreadyInChat = contact && normHandle(getOpenThread()?.handle) === normHandle(contact.handle);
        $('#nova-public-profile-message').toggle(!!contact && !alreadyInChat).off('click').on('click', () => {
            $('#nova-view-public-profile, #nova-view-single-post').removeClass('active');
            $('.nova-nav-btn[data-target="dms"]').click();
            openDMWith(contact);
        });
        $('#nova-public-profile-avatar').html(renderThreadAvatar(profile, 72));
        const known = profile.memberId || findNpcByHandle(getAllFolders(), profile.handle, getCurrentChatId());
        $('#nova-public-profile-edit').text(known ? t('Изменить') : t('Создать профиль'))
            .off('click').on('click', () => editProfile(profile));

        // Шапка профиля: своя картинка либо однотонная заливка
        const $banner = $('#nova-public-profile-banner');
        if (profile.banner) {
            $banner.css({ 'background-image': cssImageUrl(profile.banner), 'background-color': 'transparent' });
        } else {
            $banner.css({ 'background-image': 'none', 'background-color': 'var(--nova-surface-hover)' });
        }

        const userPosts = [];
        const userReplies = [];

        feedPosts.forEach((p, index) => {
            if (p.handle && p.handle.toLowerCase() === profile.handle.toLowerCase()) {
                userPosts.push({ ...p, feedIndex: index });
            }
            
            const findReplies = (replies, parentObj) => {
                if (!replies) return;
                replies.forEach(r => {
                    if (r.handle && r.handle.toLowerCase() === profile.handle.toLowerCase()) {
                        userReplies.push({ 
                            ...r, 
                            feedIndex: index,
                            parentPost: parentObj 
                        });
                    }
                    if (r.replies) findReplies(r.replies, r);
                });
            };
            if (p.replies) findReplies(p.replies, p);
        });

        $('#nova-public-profile-stats').text(
            `${pluralUi(userPosts.length, { ru: ['пост', 'поста', 'постов'], en: ['post', 'posts'] })}, ` +
            pluralUi(userReplies.length, { ru: ['ответ', 'ответа', 'ответов'], en: ['reply', 'replies'] })
        );
        
        const $feed = $('#nova-public-profile-feed');
        
        const renderItems = (items) => {
            $feed.empty();
            if (items.length === 0) {
                $feed.append(`<div style="text-align:center; padding: 32px; color: var(--nova-text-muted);">${t('Здесь пока нет записей.')}</div>`);
                return;
            }
            items.forEach(item => {
                let parentHtml = '';
                if (item.parentPost) {
                    const parent = item.parentPost;
                    parentHtml = `
                        <div class="nova-post-parent" style="padding: 12px 16px; border-bottom: 1px solid var(--nova-border); background: var(--nova-inset); margin-bottom: 0;">
                            <div style="font-size: 12px; color: var(--nova-text-muted); margin-bottom: 6px;"><i class="fa-solid fa-reply"></i> ${t('В ответ на')} ${escapeHtml(parent.handle)}</div>
                            <div style="display: flex; gap: 12px;">
                                ${parent.avatar ? `<img src="${escapeHtml(parent.avatar)}" style="width: 24px; height: 24px; border-radius: 50%; object-fit: cover;">` : `<div style="width: 24px; height: 24px; border-radius: 50%; ${letterStyle(parent.color, '#333')} display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: bold;">${escapeHtml((parent.name || '?').charAt(0).toUpperCase())}</div>`}
                                <div style="flex: 1;">
                                    <div style="font-size: 13px; font-weight: 600; display: inline-block;">${escapeHtml(parent.name)}</div>
                                    <div style="font-size: 13px; margin-top: 2px; color: var(--nova-text-muted);">${formatPostText(parent.text)}</div>
                                </div>
                            </div>
                        </div>
                    `;
                }

                const html = `
                    <div class="nova-post-container nova-long-pressable" data-item-type="post" data-index="${item.feedIndex}" style="cursor: pointer; border-bottom: 1px solid var(--nova-border); transition: background 0.2s;">
                        ${parentHtml}
                        <div class="nova-post" style="border-bottom: none; border-radius: 0;">
                            ${item.avatar ? `<img src="${escapeHtml(item.avatar)}" class="nova-profile-avatar">` : `<div class="nova-profile-avatar" style="${letterStyle(item.color, '#333')} font-weight: bold; font-size: 18px;">${escapeHtml((item.name || '?').charAt(0).toUpperCase())}</div>`}
                            <div class="nova-post-content">
                                <div class="nova-post-header">
                                    <div class="nova-post-name">${escapeHtml(item.name)}</div>
                                    <div class="nova-post-handle">${escapeHtml(item.handle)}</div>
                                    <div class="nova-post-time">· ${describePostAge(item)}</div>
                                </div>
                                <div class="nova-post-text">${formatPostText(item.text)}</div>
                                ${renderPoll(item)}
                                ${renderAttachedImage({...item, type: 'post', feedIndex: item.feedIndex})}
                                ${renderMusicShare(item)}
                                <div class="nova-post-stats">
                                    <span title="${t('Ответы')}"><i class="fa-regular fa-comment"></i> ${item.replies ? item.replies.length : Math.floor(Math.random() * 20)}</span>
                                    <span title="${t('Репосты')}"><i class="fa-solid fa-retweet"></i> ${safeCount(item.retweets)}</span>
                                    <span title="${t('Лайки')}"><i class="fa-regular fa-heart"></i> ${safeCount(item.likes)}</span>
                                </div>
                            </div>
                        </div>
                    </div>
                `;
                $feed.append(html);
            });
        };
        
        $feed.off('click', '.nova-post-container').on('click', '.nova-post-container', function(e) {
            if ($(e.target).closest(POST_OWN_CLICKS).length) return;
            const idx = $(this).data('index');
            openSinglePost(idx);
        });
        
        $('#nova-view-public-profile .nova-profile-tab').off('click').on('click', function() {
            $('#nova-view-public-profile .nova-profile-tab').removeClass('active').css('color', 'var(--nova-text-muted)');
            $('#nova-view-public-profile .nova-profile-tab-indicator').hide();
            
            $(this).addClass('active').css('color', 'var(--nova-text)');
            $(this).find('.nova-profile-tab-indicator').show();
            
            const tab = $(this).data('tab');
            if (tab === 'posts') {
                renderItems(userPosts);
            } else if (tab === 'replies') {
                renderItems(userReplies);
            }
        });
        
        // Reset tabs to Posts on open
        $('#nova-view-public-profile .nova-profile-tab[data-tab="posts"]').click();
        
        bringOverlayToFront(document.getElementById('nova-view-public-profile'));
        $('#nova-view-public-profile').addClass('active');
    }

    /** Случайный прохожий из ленты: карточки у него нет, берём имя и аватар из его поста. */
    function findPostAuthor(posts, handle) {
        for (const post of posts || []) {
            if (normHandle(post.handle) === normHandle(handle)) {
                return { name: post.name, handle: post.handle, avatar: post.avatar, color: post.color };
            }
            const inReplies = findPostAuthor(post.replies, handle);
            if (inReplies) return inReplies;
        }
        return null;
    }

    /** Открытая сейчас личная переписка. */
    function getOpenThread() {
        const $dm = $('#nova-view-single-dm');
        if (!$dm.hasClass('active')) return null;
        return dmThreads.find(th => !th.isGroup && th.handle === $dm.attr('data-thread-handle')) || null;
    }

    /** Чей это хэндл: участник ленты, выключенный герой, NPC из папок, собеседник без профиля, прохожий. */
    function findProfile(handle) {
        const same = p => p.handle && normHandle(p.handle) === normHandle(handle);
        return getActiveProfiles().find(same)
            || getActiveProfiles({ withDisabled: true }).find(same)
            || findNpcByHandle(getAllFolders(), handle, getCurrentChatId())
            || dmThreads.find(th => !th.isGroup && same(th))
            || findPostAuthor(feedPosts, handle);
    }

    function editProfile(profile) {
        if (profile.memberId) {
            clearDMThemeVars();
            $('#nova-view-public-profile, #nova-view-single-post, #nova-view-single-dm').removeClass('active');
            $('.nova-nav-btn[data-target="chars"]').click();
            const $card = $('.nova-char-card').filter((_, el) => el.dataset.memberId === String(profile.memberId)).addClass('expanded');
            const scroller = $card.closest('.nova-content')[0];
            if (scroller) scroller.scrollTop += $card[0].getBoundingClientRect().top - scroller.getBoundingClientRect().top - 12;
            return;
        }
        const npc = findNpcByHandle(getAllFolders(), profile.handle, getCurrentChatId());
        if (npc) return openNpcEditor(npc);

        const thread = dmThreads.find(th => !th.isGroup && normHandle(th.handle) === normHandle(profile.handle));
        // Ролевая и дальше зовёт его прежним именем, как бы его ни назвали в NOVA
        const fromChat = thread?.messages?.some(m => m.chat);
        openNpcEditor(null, null, {
            name: profile.name, handle: profile.handle, avatar: profile.avatar, color: profile.color,
            chatName: fromChat ? thread.name : undefined,
        });
    }

    /** После правки или удаления NPC: переписка и профиль под редактором показывают новое. */
    function refreshOpenProfile(thread, handle) {
        if (thread) {
            const index = dmThreads.indexOf(thread);
            if (index !== -1) openSingleDM(index);
        }
        if (!$('#nova-view-public-profile').hasClass('active')) return;
        const profile = findProfile(handle);
        if (profile) openPublicProfile(profile);
        else $('#nova-view-public-profile').removeClass('active');
    }

    $(document).on('keydown', '#nova-single-dm-person[data-handle]', e => {
        if (e.key === 'Enter') $(e.currentTarget).trigger('click');
    });

    $(document).on('click', '.nova-clickable-profile', function(e) {
        e.stopPropagation();
        const handle = $(this).attr('data-handle');
        if (!handle) return;
        const profile = findProfile(handle);
        if (profile) {
            openPublicProfile(profile);
        } else {
            toastr.info(t("Профиль персонажа или NPC не найден"));
        }
    });


    async function createPersona() {
        const name = await novaPrompt(t('Новая персона'), t('Название (необязательно)'));
        if (name === null) return;
        const { extensionSettings, saveSettingsDebounced } = SillyTavern.getContext();
        if (!extensionSettings.NOVA) extensionSettings.NOVA = {};
        const store = extensionSettings.NOVA;
        if (!Array.isArray(store.personas)) store.personas = [];
        if (!store.charProfiles) store.charProfiles = {};
        const id = `persona_${Date.now()}`;
        // Не привязана ни к какой персоне Таверны — самостоятельная, для ручного
        // переключения. Привязывается автоматически, если вдруг совпадёт по аватарке
        store.personas.push({ id, avatarId: null });
        if (name && name.trim()) store.charProfiles[id] = { name: name.trim() };
        store.activePersonaId = id;
        saveSettingsDebounced();
        renderCharsTab();
        toastr.success(t('Персона создана'));
    }

    /** Меню «Сменить»: все персоны и создание новой. */
    function openPersonaMenu(anchor) {
        const stContext = SillyTavern.getContext();
        const { extensionSettings, saveSettingsDebounced } = stContext;
        const liveAvatarId = currentPersonaAvatarId();
        const currentId = getActivePersonaEntry()?.id;
        showItemActionMenu([
            ...getPersonasList().map(p => ({
                label: personaLabel(p, stContext, !!p.avatarId && p.avatarId === liveAvatarId),
                icon: p.id === currentId ? 'fa-check' : '',
                onClick: () => {
                    if (p.id === currentId) return;
                    extensionSettings.NOVA.activePersonaId = p.id;
                    saveSettingsDebounced();
                    renderCharsTab();
                },
            })),
            { label: t('Новая персона'), icon: 'fa-plus', onClick: createPersona },
        ], anchor);
    }

    /** Подпись персоны для выпадающего списка: своё имя, иначе — живое из Таверны/её реестра персон. */
    function personaLabel(p, stContext, isLive) {
        const personaName = stContext.name1 || 'User';
        const charProfiles = stContext.extensionSettings?.NOVA?.charProfiles || {};
        const saved = charProfiles[p.id]?.name;
        return saved || (isLive ? personaName : (p.avatarId && stContext.powerUserSettings?.personas?.[p.avatarId])) || t('Персона');
    }

    function renderCharsTab() {
        const $charList = $('#nova-chars-list');
        const $personaSlot = $('#nova-persona-card-slot');
        $charList.empty();
        $personaSlot.empty();

        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!stContext) {
            $charList.append(`<div class="nova-note">${t('Ожидание загрузки чата...')}</div>`);
            return;
        }

        const charProfiles = stContext.extensionSettings?.NOVA?.charProfiles || {};
        const { characters, groups, characterId, groupId } = stContext;
        const isGroup = !!(groupId && groups);

        const currentChars = [];
        try {
            const personaName = stContext.name1 || 'User';
            const liveAvatarId = currentPersonaAvatarId();
            const personaList = getPersonasList();
            // Гарантируем запись под ТЕКУЩЕЙ живой персоной Таверны — без этого
            // именно тут и был исходный баг: один общий профиль на всех
            if (liveAvatarId && !personaList.some(p => p.avatarId === liveAvatarId)) {
                personaList.push({ id: `persona_${Date.now()}`, avatarId: liveAvatarId });
            }
            const activeEntry = getActivePersonaEntry();
            const selectedId = activeEntry?.id || personaList[0]?.id || null;

            if (!selectedId) {
                // Персона Таверны не определена вовсе — прежнее поведение как заглушка
                currentChars.push({ name: personaName, avatar: '', _memberId: null, isUser: true });
            } else {
                const p = personaList.find(x => x.id === selectedId);
                const isLive = !!p.avatarId && p.avatarId === liveAvatarId;
                currentChars.push({
                    name: isLive ? personaName : (p.avatarId && stContext.powerUserSettings?.personas?.[p.avatarId]) || t('Персона'),
                    avatar: p.avatarId || '',
                    _memberId: p.id,
                    isUser: true,
                    _personaId: p.id,
                });
            }

            if (isGroup) {
                const group = groups.find(g => g.id === groupId || String(g.id) === String(groupId));
                if (group && group.members) {
                    group.members.forEach(memberId => {
                        const char = characters.find(c => c.avatar === memberId || String(c.id) === String(memberId));
                        if (char) currentChars.push({ ...char, _memberId: memberId });
                    });
                }
            } else if (characterId !== undefined && characters && characters[characterId]) {
                const char = characters[characterId];
                currentChars.push({ ...char, _memberId: char.avatar });
            }
        } catch (e) {
            console.warn("[NOVA] Failed to parse chat characters", e);
        }

        if (currentChars.length === 0) {
            $charList.append(`<div class="nova-note">${t('Нет активных персонажей в чате.')}</div>`);
        } else {
            currentChars.forEach(char => {
                // Крайний случай: у Таверны вообще нет активной персоны (user_avatar
                // пуст) — тогда currentChars получил заглушку без id. Заводим персону
                // прямо тут, чтобы сохранение карточки было куда писать
                const memberId = (char.isUser && !char._memberId) ? ensureActivePersonaId() : char._memberId;
                const memberIdStr = String(memberId);
                const genProfile = charProfiles[memberId];
                
                let avatarUrl = char.avatar ? (char.isUser ? `/User Avatars/${char.avatar}` : `/characters/${char.avatar}`) : '';
                if (genProfile && genProfile.custom_avatar) {
                    avatarUrl = genProfile.custom_avatar;
                }

                const isDisabled = disabledGroupChars.has(memberIdStr);
                const handle = genProfile && genProfile.handle ? genProfile.handle : `@${(char.name || 'user').toLowerCase().replace(/[^a-z0-9а-яА-Я_]/gi, '')}`;
                const name = genProfile && genProfile.name ? genProfile.name : (char.name || 'Unknown');
                
                const html = `
                    <div class="nova-profile-card nova-char-card" data-member-id="${memberId}" style="${isDisabled ? 'opacity: 0.5;' : ''}">
                        <div class="nova-profile-header">
                            ${avatarUrl ? `<img src="${escapeHtml(avatarUrl)}" class="nova-profile-avatar">` : `<div class="nova-profile-avatar"><i class="fa-solid fa-user"></i></div>`}
                            <div class="nova-profile-info" style="cursor:pointer;" title="${t('Открыть публичный профиль')}">
                                <div class="nova-profile-name">${escapeHtml(name)}</div>
                                <div class="nova-profile-handle">${escapeHtml(handle)}</div>
                            </div>

                            ${char.isUser ? '' : `
                            <label class="nova-switch nova-char-toggle-label" title="${t('Включить/Отключить персонажа в ленте')}">
                                <input type="checkbox" class="nova-char-active-toggle" ${isDisabled ? '' : 'checked'}>
                                <span class="nova-slider"></span>
                            </label>
                            `}

                            <button type="button" class="nova-profile-toggle nova-row-btn" title="${t('Изменить профиль')}" aria-label="${t('Изменить профиль')}"><i class="fa-solid fa-pen"></i></button>
                        </div>
                        <div class="nova-profile-body">
                            <div class="nova-edit-cover">
                                <div class="nova-banner-upload-wrapper" title="${t('Загрузить шапку профиля')}">
                                    <img class="nova-banner-preview" alt="" src="${escapeHtml(genProfile?.banner || '')}" style="${genProfile?.banner ? '' : 'display: none;'}">
                                    <i class="fa-solid fa-image nova-banner-empty-icon" style="${genProfile?.banner ? 'display: none;' : ''}"></i>
                                    <button type="button" class="nova-banner-clear-btn" title="${t('Убрать шапку')}" style="${genProfile?.banner ? '' : 'display: none;'}"><i class="fa-solid fa-xmark"></i></button>
                                </div>
                                <div class="nova-avatar-upload-wrapper" title="${t('Загрузить новый аватар')}">
                                    <img class="nova-profile-avatar-preview" alt="" src="${escapeHtml(avatarUrl)}" style="${avatarUrl ? '' : 'display: none;'}">
                                    <i class="fa-solid fa-camera"></i>
                                </div>
                                <input type="file" class="nova-avatar-upload-input" accept="image/*" style="display: none;">
                                <input type="file" class="nova-banner-upload-input" accept="image/*" style="display: none;">
                            </div>
                            <div class="nova-field-pair">
                                <label class="nova-field"><span>${t('Имя')}</span><input type="text" class="nova-field-input npc-name" value="${escapeHtml(name)}"></label>
                                <label class="nova-field"><span>${t('Юзернейм')}</span><input type="text" class="nova-field-input npc-handle" value="${escapeHtml(handle)}"></label>
                            </div>
                            <label class="nova-field"><span>${t('Описание (био)')}</span><textarea class="nova-field-input npc-desc" rows="3">${escapeHtml(genProfile?.desc || '')}</textarea></label>
                            <label class="nova-field"><span>${t('Стиль постов')}</span><input type="text" class="nova-field-input npc-style" value="${escapeHtml(genProfile?.style || '')}"></label>
                            <label class="nova-field"><span>${t('Что изображено на аватарке')}</span><textarea class="nova-field-input npc-avatar-desc" rows="2">${escapeHtml(genProfile?.avatar_desc || '')}</textarea></label>
                            <div class="nova-edit-actions">
                                <button type="button" class="nova-pill nova-generate-profile-btn"><i class="fa-solid fa-wand-magic-sparkles"></i> ${t('Сгенерировать')}</button>
                                <button type="button" class="nova-pill nova-revert-profile-btn" style="display: none;"><i class="fa-solid fa-rotate-left"></i> ${t('Откатить')}</button>
                                <button type="button" class="nova-pill primary nova-save-profile-btn">${t('Сохранить')}</button>
                            </div>
                            ${char.isUser ? `<button type="button" id="nova-persona-delete-btn" class="nova-text-danger">${t('Удалить персону')}</button>` : ''}
                        </div>
                    </div>
                `;
                const $el = $(html);

                $el.find('.nova-profile-toggle').on('click', function(e) {
                    e.stopPropagation();
                    $el.toggleClass('expanded');
                });

                $el.find('.nova-profile-info').on('click', function(e) {
                    e.stopPropagation();
                    const bannerEdit = $el.data('custom-banner');
                    const profileData = {
                        name: $el.find('.npc-name').val(),
                        handle: $el.find('.npc-handle').val(),
                        desc: $el.find('.npc-desc').val(),
                        avatar: $el.find('img.nova-profile-avatar').attr('src') || $el.find('img.nova-profile-avatar-preview').attr('src'),
                        banner: bannerEdit === undefined ? (genProfile ? genProfile.banner : null) : (bannerEdit || null),
                        memberId: memberId
                    };
                    openPublicProfile(profileData);
                });

                $el.find('.nova-profile-body').on('click', function(e) {
                    e.stopPropagation();
                });

                $el.find('.nova-char-active-toggle').on('change', function(e) {
                    const enabled = $(this).is(':checked');
                    if (enabled) {
                        disabledGroupChars.delete(memberIdStr);
                    } else {
                        disabledGroupChars.add(memberIdStr);
                    }
                    saveFolders();
                    $el.css('opacity', enabled ? '1' : '0.5');
                });

                $el.find('.nova-generate-profile-btn').on('click', () => {
                    generateCharProfile(char, $el);
                });

                $el.find('.nova-revert-profile-btn').on('click', () => {
                    const backup = $el.data('backup');
                    if (backup) {
                        $el.find('.npc-name').val(backup.name);
                        $el.find('.npc-handle').val(backup.handle);
                        $el.find('.npc-desc').val(backup.desc);
                        $el.find('.npc-style').val(backup.style);
                        if (backup.custom_avatar) {
                            $el.data('custom-avatar', backup.custom_avatar);
                            setCardAvatar($el, backup.custom_avatar);
                        } else {
                            $el.removeData('custom-avatar');
                            setCardAvatar($el, char.avatar ? (char.isUser ? `/User Avatars/${char.avatar}` : `/characters/${char.avatar}`) : '');
                        }
                        $el.find('.nova-revert-profile-btn').hide();
                        toastr.info(t('Изменения отменены'));
                    }
                });

                $el.find('.nova-save-profile-btn').on('click', () => {
                    const { extensionSettings, saveSettingsDebounced } = SillyTavern.getContext();
                    if (!extensionSettings.NOVA) extensionSettings.NOVA = {};
                    if (!extensionSettings.NOVA.charProfiles) extensionSettings.NOVA.charProfiles = {};
                    
                    let newHandle = $el.find('.npc-handle').val().trim();
                    if (newHandle && !newHandle.startsWith('@')) newHandle = '@' + newHandle;
                    const oldHandle = $el.find('.nova-profile-handle').text();
                    
                    // undefined — шапку не трогали, '' — намеренно убрали
                    const bannerEdit = $el.data('custom-banner');
                    const bannerValue = bannerEdit === undefined
                        ? (genProfile ? genProfile.banner || null : null)
                        : (bannerEdit || null);

                    extensionSettings.NOVA.charProfiles[memberId] = {
                        name: $el.find('.npc-name').val(),
                        handle: newHandle,
                        desc: $el.find('.npc-desc').val(),
                        style: $el.find('.npc-style').val(),
                        avatar_desc: $el.find('.npc-avatar-desc').val(),
                        custom_avatar: $el.data('custom-avatar') || (genProfile ? genProfile.custom_avatar : null),
                        banner: bannerValue
                    };
                    saveSettingsDebounced();
                    toastr.success(`${t('Профиль')} ${name} ${t('сохранён!')}`);
                    
                    // Обновить аватар и имя в превью
                    $el.find('.nova-profile-name').text($el.find('.npc-name').val());
                    $el.find('.nova-profile-handle').text($el.find('.npc-handle').val());
                    const savedAvatar = extensionSettings.NOVA.charProfiles[memberId].custom_avatar;
                    if (savedAvatar) setCardAvatar($el, savedAvatar);
                    
                    syncProfilePosts(oldHandle, {
                        handle: newHandle,
                        name: $el.find('.npc-name').val(),
                        avatar: $el.data('custom-avatar') || (genProfile ? genProfile.custom_avatar : null) || (char.isUser && char.avatar ? `/User Avatars/${char.avatar}` : (char.avatar ? `/characters/${char.avatar}` : ''))
                    }, { allChats: true });
                    
                    $el.removeClass('expanded');
                });
                
                $el.find('.nova-avatar-upload-wrapper').on('click', () => {
                    $el.find('.nova-avatar-upload-input').click();
                });

                $el.find('.nova-banner-upload-wrapper').on('click', function(e) {
                    if ($(e.target).closest('.nova-banner-clear-btn').length) return;
                    $el.find('.nova-banner-upload-input').click();
                });

                $el.find('.nova-banner-upload-input').on('change', function(e) {
                    const file = e.target.files[0];
                    if (!file) return;
                    openImageCropper(file, { aspect: 3, outWidth: 900, title: t('Выберите область для шапки') }, async (dataUrl) => {
                        // Превью сразу, путь вместо base64 — после загрузки (см. storeProfileImage)
                        $el.data('custom-banner', dataUrl);
                        $el.find('.nova-banner-preview').attr('src', dataUrl).show();
                        $el.find('.nova-banner-empty-icon').hide();
                        $el.find('.nova-banner-clear-btn').show();
                        $el.find('.nova-banner-upload-wrapper').css('border-style', 'solid');
                        toastr.info(t('Не забудьте сохранить профиль'));
                        const stored = await storeProfileImage(dataUrl);
                        $el.data('custom-banner', stored);
                        $el.find('.nova-banner-preview').attr('src', stored);
                    });
                    $(this).val('');
                });

                $el.find('.nova-banner-clear-btn').on('click', function(e) {
                    e.stopPropagation();
                    $el.data('custom-banner', '');
                    $el.find('.nova-banner-preview').attr('src', '').hide();
                    $el.find('.nova-banner-empty-icon').show();
                    $(this).hide();
                    $el.find('.nova-banner-upload-wrapper').css('border-style', 'dashed');
                    toastr.info(t('Не забудьте сохранить профиль'));
                });
                
                $el.find('.nova-avatar-upload-input').on('change', function(e) {
                    const file = e.target.files[0];
                    if (!file) return;
                    openImageCropper(file, { aspect: 1, outWidth: 256, allowShape: true, title: t('Выберите область для аватарки') }, async (dataUrl) => {
                        // Превью сразу, путь вместо base64 — после загрузки (см. storeProfileImage)
                        $el.data('custom-avatar', dataUrl);
                        setCardAvatar($el, dataUrl);
                        toastr.info(t('Не забудьте сохранить профиль'));
                        const stored = await storeProfileImage(dataUrl);
                        $el.data('custom-avatar', stored);
                        setCardAvatar($el, stored);
                    });
                    $(this).val('');
                });

                (char.isUser ? $personaSlot : $charList).append($el);
            });
        }
        // Чат не открыт — раздел был бы пустым заголовком
        $('#nova-chars-section').toggle($charList.children().length > 0);
    }

    // Обновляет аватарку карточки персонажа: и превью в теле, и картинку в шапке.
    // В шапке может стоять <div> с иконкой (когда аватарки нет) — тогда меняем сам элемент.
    function setCardAvatar($el, dataUrl) {
        $el.find('.nova-profile-avatar-preview').attr('src', dataUrl).show();

        const $headerAvatar = $el.find('.nova-profile-header .nova-profile-avatar').not('.nova-profile-avatar-preview').first();
        if (!$headerAvatar.length) return;

        if ($headerAvatar.is('img')) {
            $headerAvatar.attr('src', dataUrl).show();
        } else {
            $headerAvatar.replaceWith(`<img src="${escapeHtml(dataUrl)}" class="nova-profile-avatar">`);
        }
    }

    // ---- NPC: общие хелперы ----

    function getAllFolders() {
        return [defaultFolder, ...customFolders];
    }

    function findNpcFolder(npcId) {
        return getAllFolders().find(f => f.npcs.some(n => n.id === npcId)) || null;
    }

    function fillFolderSelect($select, selectedId) {
        $select.empty();
        getAllFolders().forEach(f => {
            $select.append($('<option>', { value: f.id, text: f.name }));
        });
        if (selectedId) $select.val(selectedId);
    }

    // Переносит NPC в другую папку, сохраняя посты и настройки
    function moveNpcToFolder(npc, targetFolderId) {
        const source = findNpcFolder(npc.id);
        const target = getAllFolders().find(f => f.id === targetFolderId);
        if (!target || !source || source.id === target.id) return false;

        const idx = source.npcs.findIndex(n => n.id === npc.id);
        if (idx !== -1) source.npcs.splice(idx, 1);
        target.npcs.push(npc);
        saveFolders();
        return true;
    }

    // Копия NPC в другой папке: тот же персонаж, но независимая запись
    function copyNpcToFolder(npc, targetFolderId) {
        const target = getAllFolders().find(f => f.id === targetFolderId);
        if (!target) return false;

        const copy = JSON.parse(JSON.stringify(npc));
        copy.id = 'npc_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
        target.npcs.push(copy);
        saveFolders();
        return true;
    }

    /**
     * Кадрирование изображения с фиксированным соотношением сторон.
     * Рамку можно двигать и тянуть за углы (мышь и тач), результат — data URL.
     * Размер картинки задаёт сам браузер (max-width/max-height), мы его лишь измеряем —
     * так ничего не уезжает за экран на телефоне.
     */
    function openImageCropper(file, options, onDone) {
        const aspect = options.aspect || 3;
        const outWidth = options.outWidth || 900;
        const title = options.title || t('Выберите область');
        const allowShape = !!options.allowShape;
        // Свободные пропорции (стикер не обязан быть квадратным): углы тянут ширину
        // и высоту независимо, результат — в натуральном размере, не крупнее outMax
        const free = !!options.free;
        const outMax = options.outMax || 0;
        // Прозрачный фон сохраняется только в PNG — JPEG залил бы его чёрным
        const keepAlpha = !!options.keepAlpha;

        const loadSrc = src => {
            const img = new Image();
            img.onload = () => buildCropper(img);
            img.onerror = () => toastr.error(t('Не удалось прочитать изображение'));
            img.src = src;
        };
        // Можно передать уже готовую картинку — data URL или путь к файлу — а не только File
        if (typeof file === 'string') {
            // Только своя картинка: путь из папки Таверны или data:image
            if (!isLocalImagePath(file)) {
                toastr.error(t('Не удалось прочитать изображение'));
                return;
            }
            loadSrc(file.startsWith('data:') || file.startsWith('/') ? file : `/${file}`);
        } else {
            const reader = new FileReader();
            reader.onload = (event) => loadSrc(event.target.result);
            reader.readAsDataURL(file);
        }

        function buildCropper(img) {
            let shape = 'square';

            const $overlay = $(`
                <div class="nova-cropper" style="position: fixed; top: 0; left: 0; right: 0; bottom: 0; box-sizing: border-box; padding-left: var(--nova-safe-left); padding-right: var(--nova-safe-right); width: 100%; height: 100%; height: 100dvh; z-index: 100020; background: rgba(0,0,0,0.92); display: flex; flex-direction: column; font-family: var(--nova-font); color: var(--nova-text); overscroll-behavior: contain; touch-action: none;">
                    <div style="flex: 0 0 auto; padding: calc(14px + var(--nova-safe-top)) 16px 8px; text-align: center; font-size: 15px; font-weight: 600;">${title}</div>
                    <div class="nova-cropper-body" style="flex: 1 1 auto; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 8px 12px; overflow: hidden;">
                        <div class="nova-cropper-stage" style="position: relative; line-height: 0; touch-action: none; user-select: none; max-width: 100%; max-height: 100%;">
                            <img class="nova-cropper-img" src="${escapeHtml(img.src)}" style="display: block; max-width: 100%; max-height: 100%; width: auto; height: auto; pointer-events: none;">
                            <div class="nova-cropper-box" style="position: absolute; border: 2px solid var(--nova-accent); box-shadow: 0 0 0 9999px rgba(0,0,0,0.6); cursor: move; box-sizing: border-box; display: none;">
                                <div class="nova-crop-handle" data-corner="nw" style="position: absolute; width: 24px; height: 24px; top: -12px; left: -12px; background: var(--nova-accent); border: 2px solid #fff; border-radius: 50%; cursor: nwse-resize; touch-action: none;"></div>
                                <div class="nova-crop-handle" data-corner="ne" style="position: absolute; width: 24px; height: 24px; top: -12px; right: -12px; background: var(--nova-accent); border: 2px solid #fff; border-radius: 50%; cursor: nesw-resize; touch-action: none;"></div>
                                <div class="nova-crop-handle" data-corner="sw" style="position: absolute; width: 24px; height: 24px; bottom: -12px; left: -12px; background: var(--nova-accent); border: 2px solid #fff; border-radius: 50%; cursor: nesw-resize; touch-action: none;"></div>
                                <div class="nova-crop-handle" data-corner="se" style="position: absolute; width: 24px; height: 24px; bottom: -12px; right: -12px; background: var(--nova-accent); border: 2px solid #fff; border-radius: 50%; cursor: nwse-resize; touch-action: none;"></div>
                            </div>
                        </div>
                    </div>
                    <div style="flex: 0 0 auto; background: var(--nova-surface); border-top: 1px solid var(--nova-border); padding: 12px 16px; padding-bottom: calc(12px + var(--nova-safe-bottom)); display: flex; flex-direction: column; gap: 10px;">
                        ${allowShape ? `
                        <div style="display: flex; gap: 8px; justify-content: center;">
                            <button class="nova-crop-shape" data-shape="square" style="flex: 1; max-width: 160px; background: var(--nova-accent); color: white; border: 1px solid var(--nova-accent); padding: 8px; border-radius: 10px; cursor: pointer; font-size: 13px; font-weight: 600;">
                                <i class="fa-regular fa-square"></i> ${t('Квадрат')}
                            </button>
                            <button class="nova-crop-shape" data-shape="circle" style="flex: 1; max-width: 160px; background: var(--nova-surface-hover); color: var(--nova-text); border: 1px solid var(--nova-border); padding: 8px; border-radius: 10px; cursor: pointer; font-size: 13px; font-weight: 600;">
                                <i class="fa-regular fa-circle"></i> ${t('Кружок')}
                            </button>
                        </div>` : ''}
                        <div style="font-size: 12px; color: var(--nova-text-muted); text-align: center;">${t('Двигайте рамку и тяните за углы')}</div>
                        <div style="display: flex; gap: 12px;">
                            <button class="nova-cropper-cancel" style="flex: 1; background: var(--nova-surface-hover); color: var(--nova-text); border: 1px solid var(--nova-border); padding: 12px; border-radius: 12px; cursor: pointer; font-weight: 600;">${t('Отмена')}</button>
                            <button class="nova-cropper-apply" style="flex: 1; background: var(--nova-accent); color: white; border: none; padding: 12px; border-radius: 12px; cursor: pointer; font-weight: 700;">${t('Готово')}</button>
                        </div>
                    </div>
                </div>
            `);
            // Append to #nova-backdrop to stay within the same stacking context on mobile
            const $container = $('#nova-backdrop');
            if ($container.length) {
                $container.append($overlay);
            } else {
                $('body').append($overlay);
            }
            // Block background scroll while cropper is open
            $('body').addClass('nova-cropper-open');

            const $stage = $overlay.find('.nova-cropper-stage');
            const $imgEl = $overlay.find('.nova-cropper-img');
            const $box = $overlay.find('.nova-cropper-box');

            const MIN = 40;
            let dispW = 0, dispH = 0;
            let box = { x: 0, y: 0, w: 0, h: 0 };

            function applyBox() {
                $box.css({ left: box.x + 'px', top: box.y + 'px', width: box.w + 'px', height: box.h + 'px' });
            }

            function resetBox() {
                if (free) {
                    box = { x: 0, y: 0, w: dispW, h: dispH };
                    return;
                }
                box.w = dispW;
                box.h = dispW / aspect;
                if (box.h > dispH) {
                    box.h = dispH;
                    box.w = dispH * aspect;
                }
                box.x = (dispW - box.w) / 2;
                box.y = (dispH - box.h) / 2;
            }

            // Если браузер не дал размеров (скрытый контейнер, нулевой вьюпорт) — считаем сами
            function fallbackSize() {
                const viewW = window.innerWidth || document.documentElement.clientWidth || 360;
                const viewH = window.innerHeight || document.documentElement.clientHeight || 640;
                const maxW = Math.max(240, Math.min(viewW - 32, 820));
                const maxH = Math.max(160, viewH * 0.5);
                const natW = img.naturalWidth || 1;
                const natH = img.naturalHeight || 1;
                const ratio = Math.min(maxW / natW, maxH / natH, 1);
                const w = Math.max(1, Math.round(natW * ratio));
                const h = Math.max(1, Math.round(natH * ratio));
                $imgEl.css({ width: w + 'px', height: h + 'px' });
                return { w, h };
            }

            // Размер картинки считает браузер — мы просто измеряем результат
            function measure(keepSelection) {
                // Снимаем свои размеры, чтобы дать CSS посчитать заново
                $imgEl.css({ width: '', height: '' });
                const rect = $imgEl[0].getBoundingClientRect();
                let newW = rect.width || $imgEl[0].clientWidth;
                let newH = rect.height || $imgEl[0].clientHeight;
                if (!newW || !newH) {
                    const fb = fallbackSize();
                    newW = fb.w;
                    newH = fb.h;
                }
                if (!newW || !newH) return false;

                const scale = dispW ? newW / dispW : 0;
                dispW = newW;
                dispH = newH;
                $stage.css({ width: dispW + 'px', height: dispH + 'px' });

                if (keepSelection && scale) {
                    box.x *= scale; box.y *= scale; box.w *= scale; box.h *= scale;
                } else {
                    resetBox();
                }
                applyBox();
                $box.show();
                return true;
            }

            // Сразу — чтобы рамка была даже без раскладки (вкладка в фоне: rAF не вызывается),
            // затем уточняем, когда браузер посчитает реальные размеры
            measure(false);
            requestAnimationFrame(() => measure(true));
            setTimeout(() => measure(true), 150);

            const onResize = () => measure(true);
            $(window).on('resize.novaCropper orientationchange.novaCropper', onResize);

            function pointerPos(e) {
                const rect = $stage[0].getBoundingClientRect();
                const src = e.touches ? e.touches[0] : e;
                return { x: src.clientX - rect.left, y: src.clientY - rect.top };
            }

            let drag = null;

            $box.on('pointerdown', function(e) {
                if ($(e.target).hasClass('nova-crop-handle')) return;
                e.preventDefault();
                const p = pointerPos(e);
                drag = { type: 'move', dx: p.x - box.x, dy: p.y - box.y };
                $stage[0].setPointerCapture?.(e.pointerId);
            });

            $box.find('.nova-crop-handle').on('pointerdown', function(e) {
                e.preventDefault();
                e.stopPropagation();
                drag = { type: 'resize', corner: $(this).data('corner') };
                $stage[0].setPointerCapture?.(e.pointerId);
            });

            $stage.on('pointermove', function(e) {
                if (!drag) return;
                e.preventDefault();
                const p = pointerPos(e);

                if (drag.type === 'move') {
                    box.x = Math.max(0, Math.min(p.x - drag.dx, dispW - box.w));
                    box.y = Math.max(0, Math.min(p.y - drag.dy, dispH - box.h));
                } else {
                    // Противоположный угол остаётся на месте
                    const anchorX = drag.corner.includes('w') ? box.x + box.w : box.x;
                    const anchorY = drag.corner.includes('n') ? box.y + box.h : box.y;
                    const goingLeft = drag.corner.includes('w');
                    const goingUp = drag.corner.includes('n');

                    let w = goingLeft ? anchorX - p.x : p.x - anchorX;
                    w = Math.max(MIN, w);
                    w = Math.min(w, goingLeft ? anchorX : dispW - anchorX);
                    const limitH = goingUp ? anchorY : dispH - anchorY;
                    let h;
                    if (free) {
                        h = goingUp ? anchorY - p.y : p.y - anchorY;
                        h = Math.min(Math.max(MIN, h), limitH);
                    } else {
                        h = w / aspect;
                        if (h > limitH) {
                            h = limitH;
                            w = h * aspect;
                        }
                    }
                    box.w = w;
                    box.h = h;
                    box.x = goingLeft ? anchorX - w : anchorX;
                    box.y = goingUp ? anchorY - h : anchorY;
                }
                applyBox();
            });

            $stage.on('pointerup pointercancel', () => { drag = null; });

            $overlay.find('.nova-crop-shape').on('click', function() {
                shape = $(this).data('shape');
                $overlay.find('.nova-crop-shape').each(function() {
                    const active = $(this).data('shape') === shape;
                    $(this).css({
                        background: active ? 'var(--nova-accent)' : 'var(--nova-surface-hover)',
                        color: active ? '#fff' : 'var(--nova-text)',
                        'border-color': active ? 'var(--nova-accent)' : 'var(--nova-border)',
                    });
                });
                $box.css('border-radius', shape === 'circle' ? '50%' : '0');
            });

            function close() {
                $overlay.remove();
                $(document).off('keydown.novaCropper');
                $(window).off('.novaCropper');
                $('body').removeClass('nova-cropper-open');
            }

            $overlay.find('.nova-cropper-cancel').on('click', close);
            $(document).on('keydown.novaCropper', (e) => { if (e.key === 'Escape') close(); });

            $overlay.find('.nova-cropper-apply').on('click', () => {
                if (!dispW || !dispH) { close(); return; }
                const scale = img.naturalWidth / dispW;
                const canvas = document.createElement('canvas');
                if (free) {
                    const srcW = box.w * scale;
                    const srcH = box.h * scale;
                    const k = outMax ? Math.min(1, outMax / Math.max(srcW, srcH)) : 1;
                    canvas.width = Math.max(1, Math.round(srcW * k));
                    canvas.height = Math.max(1, Math.round(srcH * k));
                } else {
                    canvas.width = outWidth;
                    canvas.height = Math.round(outWidth / aspect);
                }
                const ctx2d = canvas.getContext('2d');
                ctx2d.drawImage(
                    img,
                    box.x * scale, box.y * scale, box.w * scale, box.h * scale,
                    0, 0, canvas.width, canvas.height,
                );

                let dataUrl;
                if (shape === 'circle') {
                    // Круглая маска — прозрачные углы, поэтому PNG
                    ctx2d.globalCompositeOperation = 'destination-in';
                    ctx2d.beginPath();
                    ctx2d.arc(canvas.width / 2, canvas.height / 2, Math.min(canvas.width, canvas.height) / 2, 0, Math.PI * 2);
                    ctx2d.fill();
                    dataUrl = canvas.toDataURL('image/png');
                } else if (keepAlpha) {
                    dataUrl = canvas.toDataURL('image/png');
                } else {
                    dataUrl = canvas.toDataURL('image/jpeg', 0.85);
                }
                close();
                onDone(dataUrl);
            });
        }
    }

    // Единый редактор: npc === null → создание, иначе редактирование
    let npcEditorState = { npc: null, folderId: 'default', avatar: null, banner: null };

    const NEW_CHAT_FOLDER = '__chat';

    /** Знакомый из ролевой — в папку этого чата, чтобы не появлялся в чужих историях. */
    function pickChatFolderId() {
        const chatId = getCurrentChatId();
        return customFolders.find(f => f.active && f.chatIds?.includes(chatId))?.id || (chatId ? NEW_CHAT_FOLDER : 'default');
    }

    /** @param {Object} [draft] заготовка для того, кто уже писал, но профиля не имеет */
    function openNpcEditor(npc, folderId, draft = null) {
        const isEdit = !!npc;
        if (draft) folderId = pickChatFolderId();
        const source = npc || draft || {};
        const sourceFolder = isEdit ? findNpcFolder(npc.id) : null;
        npcEditorState = {
            npc: npc,
            folderId: sourceFolder?.id || folderId || 'default',
            avatar: source.avatar || null,
            banner: source.banner || null,
            draft,
        };

        $('#nova-npc-editor-title').text(isEdit ? t('Редактировать NPC') : draft ? t('Создать профиль') : t('Создать NPC'));
        $('#nova-save-manual-npc-text').text(isEdit ? t('Сохранить') : t('Создать'));
        $('#nova-delete-npc-btn').toggle(isEdit);

        const $folders = $('#nova-create-npc-folder-select');
        fillFolderSelect($folders);
        if (folderId === NEW_CHAT_FOLDER) $folders.prepend($('<option>', { value: NEW_CHAT_FOLDER, text: t('Новая: «Знакомые»') }));
        $folders.val(npcEditorState.folderId);
        $('#nova-create-npc-name').val(source.name || '');
        $('#nova-create-npc-handle').val(source.handle || '');
        $('#nova-create-npc-desc').val(isEdit ? (npc.desc || '') : '');
        $('#nova-create-npc-style').val(isEdit ? (npc.style || '') : '');
        $('#nova-create-npc-color').val(source.color || '#607d8b');
        $('#nova-create-npc-active').prop('checked', isEdit ? npc.active !== false : true);
        $('#nova-create-npc-avatar-input').val('');

        renderNpcEditorAvatar();
        renderNpcEditorBanner();
        bringOverlayToFront(document.getElementById('nova-view-create-npc'));
        $('#nova-view-create-npc').addClass('active');
    }

    function renderNpcEditorBanner() {
        const banner = npcEditorState.banner;
        $('#nova-create-npc-banner-preview').attr('src', banner || '').toggle(!!banner);
        $('#nova-create-npc-banner-empty').toggle(!banner);
        $('#nova-create-npc-banner-clear').toggle(!!banner);
    }

    function renderNpcEditorAvatar() {
        const avatar = npcEditorState.avatar;
        const $preview = $('#nova-create-npc-avatar-preview');
        const $placeholder = $('#nova-create-npc-avatar-placeholder');
        const name = $('#nova-create-npc-name').val() || '?';
        $('#nova-create-npc-avatar-clear').toggle(!!avatar);

        if (avatar) {
            $preview.attr('src', avatar).show();
            $placeholder.attr('style', 'display:none;');
        } else {
            $preview.hide().attr('src', '');
            $placeholder
                .attr('style', `display:flex;${letterStyle($('#nova-create-npc-color').val(), '#607d8b')}`)
                .text(String(name).charAt(0).toUpperCase());
        }
    }

    function saveNpcFromEditor() {
        const name = $('#nova-create-npc-name').val().trim();
        let handle = $('#nova-create-npc-handle').val().trim();
        if (!name || !handle) {
            toastr.error(t('Имя и юзернейм обязательны'));
            return;
        }
        if (!handle.startsWith('@')) handle = '@' + handle;

        const targetFolderId = $('#nova-create-npc-folder-select').val();
        let targetFolder = getAllFolders().find(f => f.id === targetFolderId);
        if (targetFolderId === NEW_CHAT_FOLDER) {
            targetFolder = { id: 'folder_' + Date.now(), name: t('Знакомые'), icon: 'fa-folder', active: true, chatIds: [getCurrentChatId()], npcs: [] };
            customFolders.push(targetFolder);
        }
        if (!targetFolder) {
            toastr.error(t('Папка не найдена'));
            return;
        }
        const openThread = getOpenThread();

        const fields = {
            name: name,
            handle: handle,
            avatar: npcEditorState.avatar || null,
            banner: npcEditorState.banner || null,
            color: $('#nova-create-npc-color').val() || '#607d8b',
            desc: $('#nova-create-npc-desc').val(),
            style: $('#nova-create-npc-style').val(),
            active: $('#nova-create-npc-active').is(':checked'),
        };

        if (npcEditorState.npc) {
            const npc = npcEditorState.npc;
            const oldHandle = npc.handle;
            Object.assign(npc, fields);

            const currentFolder = findNpcFolder(npc.id);
            if (currentFolder && currentFolder.id !== targetFolderId) {
                moveNpcToFolder(npc, targetFolderId);
                toastr.success(`«${npc.name}» ${t('перемещён в')} «${targetFolder.name}»`);
            } else {
                toastr.success(t('Изменения сохранены'));
            }
            saveFolders();
            // Подтягиваем новое имя/аватар в уже опубликованные посты
            syncProfilePosts(oldHandle, npc);
        } else {
            const { draft } = npcEditorState;
            const npc = { id: 'npc_' + Date.now(), ...fields, ...(draft?.chatName ? { chatName: draft.chatName } : {}) };
            targetFolder.npcs.push(npc);
            saveFolders();
            if (draft) syncProfilePosts(draft.handle, npc);
            toastr.success(draft ? t('Профиль создан') : t('NPC создан!'));
        }

        $('#nova-view-create-npc').removeClass('active');
        renderProfilesTab();
        renderDMs();
        refreshOpenProfile(openThread, handle);
        chatBridge.scheduleSync(false);
        if ($('#nova-view-folder-overlay').hasClass('active')) {
            const openFolder = getAllFolders().find(f => f.id === (currentOpenFolderId || 'default'));
            if (openFolder) openFolderOverlay(openFolder);
        }
    }

    async function deleteNpc(npc, onDone) {
        const result = await Popup.show.confirm(t('Удалить NPC?'), `${t('Вы точно хотите удалить')} "${escapeHtml(npc.name)}"?`);
        if (result !== POPUP_RESULT.AFFIRMATIVE) return;

        const folder = findNpcFolder(npc.id);
        if (folder) {
            const idx = folder.npcs.findIndex(n => n.id === npc.id);
            if (idx !== -1) folder.npcs.splice(idx, 1);
            saveFolders();
        }
        toastr.success(`NPC "${npc.name}" ${t('удалён')}`);
        if (onDone) onDone();
    }

    function renderProfilesTab() {
        const $foldersGrid = $('#nova-folders-grid');
        const $archiveGrid = $('#nova-archive-folders-grid');
        
        $foldersGrid.empty();
        if ($archiveGrid.length) $archiveGrid.empty();

        const stContext = SillyTavern.getContext();
        const currentChatId = stContext ? stContext.chatId : null;

        const allFolders = [defaultFolder, ...customFolders];
        
        allFolders.forEach(folder => {
            const isArchive = Array.isArray(folder.chatIds) && currentChatId && !folder.chatIds.includes(currentChatId);
            
            const checkedAttr = folder.active ? 'checked' : '';
            const isCustom = folder.id !== 'default';
            
            const html = `
                <div class="nova-row nova-folder-row" role="button" tabindex="0" data-folder-id="${folder.id}">
                    <span class="nova-row-ico"><i class="fa-solid ${folder.icon}"></i></span>
                    <span class="nova-row-main">
                        <span class="nova-row-title">${escapeHtml(folder.name)}</span>
                        <span class="nova-row-sub">${folder.npcs.length} NPC</span>
                    </span>
                    ${isCustom ? `<button type="button" class="nova-row-btn nova-folder-menu-btn" title="${t('Действия')}" aria-label="${t('Действия')}"><i class="fa-solid fa-ellipsis"></i></button>` : ''}
                    ${isArchive ? `<button type="button" class="nova-pill nova-folder-unarchive-btn">${t('Вернуть')}</button>` : `
                    <label class="nova-switch" title="${t('Вкл/Выкл папку')}">
                        <input type="checkbox" class="folder-master-toggle-outside" ${checkedAttr}>
                        <span class="nova-slider"></span>
                    </label>`}
                </div>
            `;
            const $el = $(html);

            const unarchive = () => {
                // Добавляем этот чат к списку — папка остаётся активной и во всех,
                // где уже была, а не переезжает сюда одна
                if (!Array.isArray(folder.chatIds)) folder.chatIds = [];
                if (!folder.chatIds.includes(currentChatId)) folder.chatIds.push(currentChatId);
                saveFolders();
                toastr.success(`${t('Папка')} "${folder.name}" ${t('добавлена в этот чат')}`);
                renderProfilesTab();
            };
            const archive = () => {
                // Убираем только текущий чат из списка — в остальных, где папка
                // была активна, она активной и остаётся
                folder.chatIds = (Array.isArray(folder.chatIds) ? folder.chatIds : [])
                    .filter(id => id !== currentChatId);
                saveFolders();
                toastr.success(`${t('Папка')} "${folder.name}" ${t('перемещена в Архив')}`);
                renderProfilesTab();
            };
            const remove = async () => {
                const result = await Popup.show.confirm(t('Удалить папку?'), `${t('Вы точно хотите удалить')} "${escapeHtml(folder.name)}"? ${t('Все её NPC будут удалены.')}`);
                if (result !== POPUP_RESULT.AFFIRMATIVE) return;
                const idx = customFolders.findIndex(f => f.id === folder.id);
                if (idx !== -1) customFolders.splice(idx, 1);
                saveFolders();
                toastr.success(`${t('Папка')} "${folder.name}" ${t('удалена')}`);
                renderProfilesTab();
            };

            $el.find('.nova-switch').on('click', e => e.stopPropagation());
            $el.find('.folder-master-toggle-outside').on('change', (e) => {
                folder.active = e.target.checked;
                saveFolders();
            });
            $el.find('.nova-folder-unarchive-btn').on('click', (e) => { e.stopPropagation(); unarchive(); });
            $el.find('.nova-folder-menu-btn').on('click', (e) => {
                e.stopPropagation();
                showItemActionMenu([
                    ...(isArchive ? [] : [{ label: t('В архив'), icon: 'fa-box-archive', onClick: archive }]),
                    { label: t('Удалить папку'), icon: 'fa-trash', danger: true, onClick: remove },
                ], e.currentTarget);
            });
            $el.on('keydown', (e) => { if (e.key === 'Enter' && e.target === $el[0]) openFolderOverlay(folder); });

            $el.on('click', () => openFolderOverlay(folder));
            
            if (isArchive && $archiveGrid.length) {
                $archiveGrid.append($el);
            } else {
                $foldersGrid.append($el);
            }
        });
        const archived = $archiveGrid.children().length;
        $('#nova-archive-btn').toggle(archived > 0).text(`${t('Архив')} · ${archived}`);
        if (!archived) $archiveGrid.append(`<p class="nova-note">${t('Архив пуст.')}</p>`);
    }

    let currentOpenFolderId = null;
    let npcSelectMode = false;
    const selectedNpcIds = new Set();

    function refreshBulkBar(folder) {
        const $bar = $('#nova-folder-bulk-bar');
        if (!npcSelectMode) {
            $bar.hide();
            return;
        }
        $bar.css('display', 'flex');
        const empty = selectedNpcIds.size === 0;
        const nowhere = getAllFolders().every(f => f.id === folder.id);
        $('#nova-folder-bulk-count').text(`${t('Выбрано:')} ${selectedNpcIds.size}`);
        $('#nova-folder-bulk-move-btn, #nova-folder-bulk-copy-btn').prop('disabled', empty || nowhere).attr('title', nowhere ? t('Нет других папок') : '');
        $('#nova-folder-bulk-delete-btn').prop('disabled', empty);
    }

    function openFolderOverlay(folder) {
        closeNpcActionsMenu();
        currentOpenFolderId = folder.id;
        $('#nova-folder-title').text(folder.name);

        // Папку Default не переименовываем: её имя — опора для «Вернуть стандартных»
        const isDefaultFolder = folder.id === 'default';
        $('#nova-folder-rename-btn').toggle(!isDefaultFolder).off('click').on('click', async () => {
            const name = await novaPrompt(t('Название папки'), t('Как назвать эту папку?'));
            if (name === null) return;
            const trimmed = String(name).trim();
            if (!trimmed) {
                toastr.warning(t('Название не может быть пустым.'));
                return;
            }
            folder.name = trimmed;
            saveFolders();
            $('#nova-folder-title').text(trimmed);
            renderProfilesTab();
            toastr.success(t('Папка переименована'));
        });

        const $masterToggle = $('#nova-folder-master-toggle');
        $masterToggle.prop('checked', folder.active);
        $masterToggle.off('change').on('change', function() {
            folder.active = $(this).is(':checked');
            saveFolders();
            renderProfilesTab();
        });

        // Создать NPC сразу в этой папке
        $('#nova-folder-add-npc-btn').off('click').on('click', () => openNpcEditor(null, folder.id));

        // Режим множественного выбора
        $('#nova-folder-select-mode-btn').off('click').on('click', () => {
            npcSelectMode = !npcSelectMode;
            selectedNpcIds.clear();
            openFolderOverlay(folder);
        });
        $('#nova-folder-select-mode-btn').toggleClass('active', npcSelectMode);

        const bulkTo = (anchor, action, doneText) => {
            const targets = getAllFolders().filter(f => f.id !== folder.id);
            showItemActionMenu(targets.map(target => ({
                icon: 'fa-folder', label: target.name, onClick: () => {
                    const chosen = folder.npcs.filter(n => selectedNpcIds.has(n.id));
                    chosen.forEach(n => action(n, target.id));
                    toastr.success(`${doneText} «${escapeHtml(target.name)}»: ${chosen.length}`);
                    selectedNpcIds.clear();
                    npcSelectMode = false;
                    renderProfilesTab();
                    openFolderOverlay(folder);
                },
            })), anchor);
        };
        $('#nova-folder-bulk-move-btn').off('click').on('click', function() { bulkTo(this, moveNpcToFolder, t('Перемещено в')); });
        $('#nova-folder-bulk-copy-btn').off('click').on('click', function() { bulkTo(this, copyNpcToFolder, t('Скопировано в')); });

        $('#nova-folder-bulk-delete-btn').off('click').on('click', () => {
            if (selectedNpcIds.size === 0) return;
            novaConfirm(`${t('Будет удалено NPC:')} ${selectedNpcIds.size}`, () => {
                folder.npcs = folder.npcs.filter(n => !selectedNpcIds.has(n.id));
                if (folder.id === 'default') defaultFolder.npcs = folder.npcs;
                saveFolders();
                selectedNpcIds.clear();
                npcSelectMode = false;
                renderProfilesTab();
                openFolderOverlay(folder);
            });
        });

        refreshBulkBar(folder);

        // Кнопка восстановления стандартных NPC — только в папке Default
        const $restoreBtn = $('#nova-folder-restore-defaults-btn');
        if (folder.id === 'default') {
            const missing = DEFAULT_NPCS_SEED.filter(seed => !folder.npcs.some(n => n.id === seed.id));
            if (missing.length > 0) {
                $restoreBtn.css('display', 'block').off('click').on('click', () => {
                    missing.forEach(seed => folder.npcs.push(buildDefaultNpc(seed)));
                    saveFolders();
                    toastr.success(`${t('Возвращено NPC:')} ${missing.length}`);
                    renderProfilesTab();
                    openFolderOverlay(folder);
                });
            } else {
                $restoreBtn.hide();
            }
        } else {
            $restoreBtn.hide();
        }

        const $list = $('#nova-folder-npcs-list');
        $list.empty();

        folder.npcs.forEach(npc => {
            const otherFolders = getAllFolders().filter(f => f.id !== folder.id);

            const $el = $(`
                <div class="nova-row nova-npc-row" data-npc="${npc.id}">
                    ${npcSelectMode ? `<input type="checkbox" class="nova-npc-select" ${selectedNpcIds.has(npc.id) ? 'checked' : ''}>` : ''}
                    ${renderThreadAvatar({ ...npc, color: npc.color || '#607d8b' }, 40)}
                    <span class="nova-row-main">
                        <span class="nova-row-title">${escapeHtml(npc.name)}</span>
                        <span class="nova-row-sub">${escapeHtml(npc.handle)}</span>
                    </span>
                    ${npcSelectMode ? '' : `<button type="button" class="nova-row-btn nova-npc-menu-btn" title="${t('Действия')}" aria-label="${t('Действия')}"><i class="fa-solid fa-ellipsis"></i></button>
                    <label class="nova-switch" title="${t('Включить NPC в ленте')}">
                        <input type="checkbox" class="npc-toggle-active" ${npc.active ? 'checked' : ''}>
                        <span class="nova-slider"></span>
                    </label>`}
                </div>
            `);

            // Тап по карточке: в режиме выбора — отметить, иначе — открыть редактор
            $el.on('click', function(e) {
                if ($(e.target).closest('.nova-switch, .nova-npc-menu-btn, .nova-npc-menu, .nova-npc-select').length) return;
                if (npcSelectMode) {
                    $el.find('.nova-npc-select').prop('checked', !$el.find('.nova-npc-select').prop('checked')).trigger('change');
                    return;
                }
                openNpcEditor(npc, folder.id);
            });

            $el.find('.nova-npc-select').on('change', function() {
                if ($(this).is(':checked')) selectedNpcIds.add(npc.id);
                else selectedNpcIds.delete(npc.id);
                refreshBulkBar(folder);
            });

            $el.find('.npc-toggle-active').on('change', function() {
                npc.active = $(this).is(':checked');
                saveFolders();
            });

            $el.find('.nova-npc-menu-btn').on('click', function(e) {
                e.stopPropagation();
                openNpcActionsMenu(npc, folder, this, otherFolders);
            });

            $list.append($el);
        });

        if (folder.npcs.length === 0) {
            $list.append(`
                <div style="color: var(--nova-text-muted); text-align: center; padding: 32px 16px;">
                    <div style="margin-bottom: 12px;">${t('Папка пуста')}</div>
                    <button type="button" class="nova-pill primary nova-folder-empty-add">${t('Создать NPC')}
                    </button>
                </div>
            `);
            $list.find('.nova-folder-empty-add').on('click', () => openNpcEditor(null, folder.id));
        }

        $('#nova-view-folder-overlay').addClass('active');
    }

    function closeNpcActionsMenu() {
        $('.nova-npc-menu').remove();
        $(document).off('.novaNpcMenu');
        $(window).off('.novaNpcMenu');
        $('#nova-view-folder-overlay, #nova-view-folder-overlay .nova-content').off('.novaNpcMenu');
    }

    /**
     * Меню действий NPC. Рендерится в <body> с position: fixed —
     * у карточки стоит overflow: hidden, внутри неё выпадашку обрезает.
     */
    /**
     * Меню действий NPC. Рендерится в <body> с position: fixed —
     * у карточки стоит overflow: hidden, внутри неё выпадашку обрезает.
     * Двухшаговое: сначала действие, потом выбор папки (иначе при десятке папок список нечитаем).
     */
    // Безопасная зона для расчёта позиций в JS: читаем через невидимый элемент,
    // потому что var()/env() в getPropertyValue приходят строкой, а не числом
    let safeInsetProbe = null;
    function getSafeInsets() {
        if (!safeInsetProbe || !safeInsetProbe.isConnected) {
            safeInsetProbe = document.createElement('div');
            safeInsetProbe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;width:0;height:0;'
                + 'padding:var(--nova-safe-top) var(--nova-safe-right) var(--nova-safe-bottom) var(--nova-safe-left);';
            document.body.appendChild(safeInsetProbe);
        }
        const cs = getComputedStyle(safeInsetProbe);
        return {
            top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0,
            bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0,
        };
    }

    function openNpcActionsMenu(npc, folder, buttonEl, otherFolders) {
        const alreadyOpen = $('.nova-npc-menu').data('npc-id') === npc.id;
        closeNpcActionsMenu();
        if (alreadyOpen) return;

        const itemStyle = 'padding: 10px 14px; cursor: pointer; font-size: 14px; display: flex; align-items: center; gap: 10px;';
        const SEARCH_THRESHOLD = 7;

        const $menu = $(`<div class="nova-npc-menu" style="position: fixed; background: var(--nova-surface); border: 1px solid var(--nova-border); border-radius: 12px; box-shadow: 0 8px 24px rgba(0,0,0,0.5); z-index: 100010; min-width: 220px; max-width: min(320px, 90vw); font-family: var(--nova-font); color: var(--nova-text); overflow: hidden;"></div>`);
        $menu.data('npc-id', npc.id);
        $('body').append($menu);
        watchNovaIsolation($menu[0]);

        function positionMenu() {
            const rect = buttonEl.getBoundingClientRect();
            const menuW = $menu.outerWidth();
            const menuH = $menu.outerHeight();
            const margin = 8;
            const safe = getSafeInsets();
            const minLeft = margin + safe.left;
            const minTop = margin + safe.top;
            const maxRight = window.innerWidth - margin - safe.right;
            const maxBottom = window.innerHeight - margin - safe.bottom;

            let left = rect.right - menuW;
            left = Math.max(minLeft, Math.min(left, maxRight - menuW));

            let top = rect.bottom + 4;
            if (top + menuH > maxBottom) {
                const above = rect.top - menuH - 4;
                top = above >= minTop ? above : Math.max(minTop, maxBottom - menuH);
            }
            $menu.css({ left: left + 'px', top: top + 'px' });
        }

        function renderRoot() {
            $menu.html(`
                <div style="padding: 4px 0;">
                    <div class="nova-npc-menu-item" data-action="edit" style="${itemStyle}">
                        <i class="fa-solid fa-pen" style="width: 16px;"></i> ${t('Редактировать')}
                    </div>
                    ${otherFolders.length ? `
                    <div class="nova-npc-menu-item" data-action="submenu" data-mode="move" style="${itemStyle}">
                        <i class="fa-solid fa-right-left" style="width: 16px;"></i>
                        <span style="flex: 1;">${t('Переместить в…')}</span>
                        <i class="fa-solid fa-chevron-right" style="font-size: 11px; color: var(--nova-text-muted);"></i>
                    </div>
                    <div class="nova-npc-menu-item" data-action="submenu" data-mode="copy" style="${itemStyle}">
                        <i class="fa-regular fa-copy" style="width: 16px;"></i>
                        <span style="flex: 1;">${t('Копировать в…')}</span>
                        <i class="fa-solid fa-chevron-right" style="font-size: 11px; color: var(--nova-text-muted);"></i>
                    </div>` : `
                    <div style="padding: 10px 14px; font-size: 12px; color: var(--nova-text-muted);">${t('Других папок пока нет')}</div>`}
                    <div class="nova-npc-menu-item" data-action="delete" style="${itemStyle} color: #f44336; border-top: 1px solid var(--nova-border); margin-top: 4px;">
                        <i class="fa-solid fa-trash" style="width: 16px;"></i> ${t('Удалить')}
                    </div>
                </div>
            `);
            positionMenu();
        }

        function renderFolderPicker(mode) {
            const isMove = mode === 'move';
            const showSearch = otherFolders.length >= SEARCH_THRESHOLD;

            $menu.html(`
                <div class="nova-npc-submenu-header" style="display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-bottom: 1px solid var(--nova-border); background: var(--nova-surface-hover);">
                    <i class="fa-solid fa-arrow-left nova-npc-menu-back" style="cursor: pointer; padding: 2px 4px; color: var(--nova-text-muted);"></i>
                    <span style="font-size: 13px; font-weight: 600;">${isMove ? t('Переместить в') : t('Копировать в')}</span>
                </div>
                ${showSearch ? `
                <div style="padding: 8px 10px; border-bottom: 1px solid var(--nova-border);">
                    <input type="text" class="nova-npc-folder-search" placeholder="${t('Поиск папки…')}" style="width: 100%; background: var(--nova-bg); border: 1px solid var(--nova-border); color: var(--nova-text); padding: 6px 10px; border-radius: 8px; font-size: 13px; outline: none; font-family: var(--nova-font);">
                </div>` : ''}
                <div class="nova-npc-folder-list" style="max-height: min(320px, 50vh); overflow-y: auto; padding: 4px 0;">
                    ${otherFolders.map(f => `
                    <div class="nova-npc-menu-item" data-action="${mode}" data-folder="${f.id}" data-name="${escapeHtml(String(f.name).toLowerCase())}" style="${itemStyle}">
                        <i class="fa-solid ${f.icon || 'fa-folder'}" style="width: 16px; color: var(--nova-text-muted);"></i>
                        <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(f.name)}</span>
                    </div>`).join('')}
                    <div class="nova-npc-folder-empty" style="display: none; padding: 12px 14px; font-size: 13px; color: var(--nova-text-muted);">${t('Ничего не найдено')}</div>
                </div>
            `);
            positionMenu();
            if (showSearch) $menu.find('.nova-npc-folder-search').trigger('focus');
        }

        // Обработчики делегированы — содержимое меню перерисовывается
        $menu.on('mouseenter', '.nova-npc-menu-item', function() {
            $(this).css('background', 'var(--nova-surface-hover)');
        }).on('mouseleave', '.nova-npc-menu-item', function() {
            $(this).css('background', 'transparent');
        });

        $menu.on('click', '.nova-npc-menu-back', function(e) {
            e.stopPropagation();
            renderRoot();
        });

        $menu.on('input', '.nova-npc-folder-search', function() {
            const q = String($(this).val()).trim().toLowerCase();
            let visible = 0;
            $menu.find('.nova-npc-folder-list .nova-npc-menu-item').each(function() {
                const match = !q || String($(this).data('name')).includes(q);
                $(this).toggle(match);
                if (match) visible++;
            });
            $menu.find('.nova-npc-folder-empty').toggle(visible === 0);
            positionMenu();
        });

        $menu.on('click', '.nova-npc-menu-item', async function(e) {
            e.stopPropagation();
            const action = $(this).data('action');

            if (action === 'submenu') {
                renderFolderPicker(String($(this).data('mode')));
                return;
            }

            const targetId = $(this).data('folder') !== undefined ? String($(this).data('folder')) : null;
            closeNpcActionsMenu();

            if (action === 'edit') {
                openNpcEditor(npc, folder.id);
            } else if (action === 'move') {
                const target = getAllFolders().find(f => f.id === targetId);
                if (moveNpcToFolder(npc, targetId)) {
                    toastr.success(`«${npc.name}» → «${target.name}»`);
                    renderProfilesTab();
                    openFolderOverlay(folder);
                }
            } else if (action === 'copy') {
                const target = getAllFolders().find(f => f.id === targetId);
                if (copyNpcToFolder(npc, targetId)) {
                    toastr.success(`${t('Копия')} «${npc.name}» ${t('создана в')} «${target.name}»`);
                    renderProfilesTab();
                }
            } else if (action === 'delete') {
                await deleteNpc(npc, () => {
                    renderProfilesTab();
                    openFolderOverlay(folder);
                });
            }
        });

        renderRoot();

        // Закрытие: клик мимо, Esc, скролл списка или ресайз
        setTimeout(() => {
            $(document).on('click.novaNpcMenu', function(e) {
                if (!$(e.target).closest('.nova-npc-menu, .nova-npc-menu-btn').length) closeNpcActionsMenu();
            });
            $(document).on('keydown.novaNpcMenu', function(e) {
                if (e.key !== 'Escape') return;
                // Esc внутри подменю — шаг назад, а не полное закрытие
                if ($menu.find('.nova-npc-submenu-header').length) renderRoot();
                else closeNpcActionsMenu();
            });
            $(window).on('resize.novaNpcMenu', closeNpcActionsMenu);
            $('#nova-view-folder-overlay').on('scroll.novaNpcMenu', closeNpcActionsMenu);
            $('#nova-view-folder-overlay .nova-content').on('scroll.novaNpcMenu', closeNpcActionsMenu);
        }, 0);
    }

    loadStylesheet();
    
    $(document).ready(() => {
        injectWandButton();
        migrateLegacySettings();
        loadSettings();
        loadFolders();
        applyNovaTheme();

        // Персона в Таверне сменилась — активная NOVA-персона (если не запиннена
        // руками) должна подхватиться сама, без переоткрытия панели
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (ctx?.eventSource && ctx?.eventTypes?.PERSONA_CHANGED) {
            ctx.eventSource.on(ctx.eventTypes.PERSONA_CHANGED, () => {
                if ($('#nova-view-chars').hasClass('active')) renderCharsTab();
            });
        }

        // Чат сменился — лента/ЛС/отношения в памяти иначе продолжают указывать на
        // прежний чат до следующего открытия панели, а saveFeed() тем временем может
        // затереть НОВЫЙ чат данными старого (см. защиту в saveFeed самой). loadFeed()
        // тут держит loadedFeedChatId в норме почти всегда, а не только когда повезёт.
        Object.values(ctx?.extensionSettings?.NOVA?.chatFeedBackups || {}).forEach(list => list.splice(0, list.length - FEED_BACKUPS_MAX));
        detectImageExtensions();
        if (ctx?.eventSource && ctx?.eventTypes?.CHAT_CHANGED) {
            chatBridge.start();
            ctx.eventSource.on(ctx.eventTypes.CHAT_CHANGED, () => refreshAfterChatChange());
            const { CHAT_RENAMED, CHAT_DELETED, GROUP_CHAT_DELETED } = ctx.eventTypes;
            if (CHAT_RENAMED) ctx.eventSource.on(CHAT_RENAMED, e => renameChatData(chatIdFromFile(e?.oldFileName), chatIdFromFile(e?.newFileName)));
            [CHAT_DELETED, GROUP_CHAT_DELETED].filter(Boolean).forEach(name => ctx.eventSource.on(name, chatId => forgetChatData(String(chatId))));
        }
    });

    // --- HISTORY TAB ---
    /**
     * Все картинки текущего чата — из постов, ответов и личных сообщений.
     * Собирается на лету, а не хранится отдельным списком: так галерея не может
     * разойтись с лентой и не оставляет мёртвых записей после удаления поста.
     */
    // «Только NOVA» или «все». NOVA складывает свои картинки в user/images/NOVA —
    // чужой путь означает, что файл пришёл откуда-то ещё
    let galleryScope = 'nova';
    // Прячет свои же загруженные фотки — иногда в галерее интересны только
    // сгенерированные картинки персонажей, а не то, что сам туда прикрепил
    let hideUserPhotosInGallery = false;

    function isNovaImage(path) {
        return /(^|\/)user\/images\/NOVA\//i.test(String(path || '')) || String(path || '').startsWith('user/images/NOVA/');
    }

    function collectGalleryItems() {
        const items = [];

        const walkReplies = (replies, post) => {
            (replies || []).forEach(r => {
                if (!r) return;
                // reply — ссылка на САМ ответ, а не на пост: у ответа своя история версий
                // (imageVersions). Раньше здесь хранился только post, и открытие ответа
                // из галереи показывало картинку поста — обычно с одной, «первой» версией
                if (r.image) items.push({ image: r.image, thumbnail: r.thumbnail, prompt: r.imagePrompt, author: r.name || r.handle, source: t('Ответ'), reply: r, post, userPhoto: !!r.userPhoto });
                walkReplies(r.replies, post);
            });
        };

        (feedPosts || []).forEach(post => {
            if (!post) return;
            if (post.image) items.push({ image: post.image, thumbnail: post.thumbnail, prompt: post.imagePrompt, author: post.name || post.handle, source: t('Пост'), post, userPhoto: !!post.userPhoto });
            walkReplies(post.replies, post);
        });

        stories.forEach(story => {
            if (story.image) items.push({ image: story.image, thumbnail: story.thumbnail, prompt: story.imagePrompt, author: story.name || story.handle, source: t('Сторис'), story, userPhoto: !!story.userPhoto });
        });

        (dmThreads || []).forEach(thread => {
            (thread?.messages || []).forEach(msg => {
                if (!msg?.image) return;
                const who = msg.sender === 'user' ? t('Вы') : (msg.sender_name || thread.name);
                items.push({ image: msg.image, thumbnail: msg.thumbnail, prompt: msg.imagePrompt, author: who, source: `${t('Личка ·')} ${thread.name}`, msg: msg, userPhoto: !!msg.userPhoto });
            });
        });

        let filtered = galleryScope === 'nova' ? items.filter(i => isNovaImage(i.image)) : items;
        if (hideUserPhotosInGallery) filtered = filtered.filter(i => !i.userPhoto);
        return filtered;
    }

    function renderGalleryTab() {
        const $grid = $('#nova-gallery-grid');
        if (!$grid.length) return;
        $grid.empty();

        // Вешаем до раннего выхода по пустому списку: иначе в пустой галерее
        // переключатель мёртв, а именно там он и нужен, чтобы увидеть остальное
        $(document).off('click', '.nova-gallery-scope').on('click', '.nova-gallery-scope', function() {
            galleryScope = $(this).data('scope') === 'all' ? 'all' : 'nova';
            renderGalleryTab();
        });

        $('.nova-gallery-scope').each(function() {
            const on = $(this).data('scope') === galleryScope;
            $(this).toggleClass('active', on);
        });

        $(document).off('click', '#nova-gallery-hide-user').on('click', '#nova-gallery-hide-user', function() {
            hideUserPhotosInGallery = !hideUserPhotosInGallery;
            renderGalleryTab();
        });
        $('#nova-gallery-hide-user').toggleClass('active', hideUserPhotosInGallery);

        const items = collectGalleryItems();
        $('#nova-gallery-count').text(items.length ? pluralUi(items.length, { ru: ['изображение', 'изображения', 'изображений'], en: ['image', 'images'] }) : '');

        if (!items.length) {
            $grid.append(`<div style="grid-column: 1 / -1; color: var(--nova-text-muted); text-align: center; padding: 40px; line-height: 1.5;">
                ${t('Пока пусто.')}<br>${galleryScope === 'nova'
                    ? t('Здесь будут картинки, созданные и приложенные в NOVA.')
                    : t('Здесь будут все картинки этого чата.')}
            </div>`);
            return;
        }

        items.forEach((item, index) => {
            // Подпись — описание от модели, если картинку рисовала она, иначе автор
            const caption = String(item.prompt || '').trim() || `${item.source} · ${item.author}`;
            const $cell = $(`
                <div class="nova-gallery-item" data-index="${index}" title="${escapeHtml(caption)}">
                    <img src="${escapeHtml(item.thumbnail || item.image)}" loading="lazy" alt="" ${item.thumbnail && item.thumbnail !== item.image ? `data-full="${escapeHtml(item.image)}"` : ''}>
                    <div class="nova-gallery-caption">${escapeHtml(item.author || '')}</div>
                </div>
            `);
            $grid.append($cell);
        });

        // Реальные объекты (пост/ответ/сообщение), а не обёртки items[] — только
        // они дают locateItemContext возможность найти вещь и обновить открытый
        // тред/переписку, да и листать галерею вперёд-назад нужно по ним же
        const realItems = items.map(it => it.reply || it.post || it.msg || it.story || { image: it.image, prompt: it.prompt });

        $grid.off('click', '.nova-gallery-item').on('click', '.nova-gallery-item', function() {
            const index = $(this).data('index');
            const item = realItems[index];
            if (item) openImageViewer(item, { items: realItems, index });
        });
    }

    // Список «за кем следить» открыт: пока никого не выбрали — всегда, потом — по кнопке
    let relationshipPickerOpen = false;

    function renderRelationshipsTab() {
        const $picker = $('#nova-relationship-picker');
        const $list = $('#nova-relationship-list');
        if (!$picker.length || !$list.length) return;

        const rel = getRelationshipSettings();
        // Открыли вкладку — значит увидели изменения. Бейдж на иконке гасим тут же,
        // а не по отдельному клику: так же ведут себя непрочитанные ЛС.
        if (rel.unreadCount) {
            rel.unreadCount = 0;
            saveRelationshipSettings();
        }
        updateRelationshipBadge();

        const profiles = getActiveProfiles().filter(p => !p.isUser);

        const isTracked = p => rel.tracked.includes(normHandle(p.handle));
        const tracked = profiles.filter(isTracked);
        const others = profiles.filter(p => !isTracked(p));

        const showPicker = !tracked.length || (relationshipPickerOpen && others.length > 0);
        $('#nova-relationship-others').toggle(showPicker);
        $('#nova-relationship-add').css('display', tracked.length && others.length && !showPicker ? 'flex' : 'none');
        $picker.html(others.map(p => `
            <button type="button" class="nova-row nova-relationship-track" data-handle="${escapeHtml(normHandle(p.handle))}" title="${t('Следить')}">
                ${renderThreadAvatar(p, 40)}
                <span class="nova-row-main"><span class="nova-row-title">${escapeHtml(p.name)}</span><span class="nova-row-sub">${escapeHtml(p.handle)}</span></span>
                <i class="fa-solid fa-plus nova-row-go"></i>
            </button>`).join('') || `<p class="nova-note">${t('Нет активных персонажей и NPC.')}</p>`);

        $list.empty();
        tracked.forEach(p => {
            const rec = getRelationshipRecord(p.handle);
            // Статус от модели приоритетнее — он приходит, только когда ей есть что
            // сказать точнее числа. Иначе — вычисленный из симпатии ярлык.
            const status = rec.status || relationshipStatusForAffinity(rec.affinity);
            const color = relationshipColorForAffinity(rec.affinity);
            // Дельта — только у самой реакции, которая её вызвала. Раньше та же
            // цифра дублировалась ещё и в шапке карточки рядом с процентом, что
            // выглядело избыточно и без единиц измерения было непонятно к чему
            const deltaChip = delta => {
                if (!delta) return '';
                const deltaColor = delta > 0
                    ? (isLightTheme() ? '#2e8b4a' : '#8ecf9e')
                    : (isLightTheme() ? '#c2414b' : '#e0888f');
                return `<span style="font-size: 11px; font-weight: 700; color: ${deltaColor}; flex-shrink: 0;">${delta > 0 ? '+' : ''}${formatAffinity(delta)}</span>`;
            };

            const renderReaction = r => `<div class="nova-rel-reaction">${deltaChip(r.delta)}<span>${escapeHtml(r.text)}</span></div>`;
            // Только 3 последние сразу — остальное копится в истории (до 50 штук),
            // но захламляло бы карточку. Разворачивается по клику.
            const visibleReactions = rec.reactions.slice(0, 3);
            const extraReactions = rec.reactions.slice(3);
            const reactionsHtml = visibleReactions.map(renderReaction).join('')
                || `<div class="nova-rel-reaction"><span>${t('Пока нет реакций.')}</span></div>`;
            const moreHtml = extraReactions.length ? `
                <div class="nova-relationship-toggle-more">${t('Ещё')} ${extraReactions.length}</div>
                <div class="nova-relationship-more" style="display: none; flex-direction: column; gap: 6px;">${extraReactions.map(renderReaction).join('')}</div>
            ` : '';

            // Число упирается в потолок/дно (0/100) и дальше просто не двигается,
            // но событие всё равно настоящее — оно уходит в rec.tier (см.
            // absorbRelationshipTag). Реальный счётчик уровня, а не разовая вспышка:
            // растёт с каждым новым тёплым моментом уже на максимуме, симметрично
            // падает на самом дне.
            const tier = rec.tier || 0;
            const tierBadge = tier > 0
                ? ` <span class="nova-relationship-tier-badge positive" title="${t('Уровень отношений сверх 100% — цифра сама больше не растёт, а это продолжает')}">✨ ${t('ур.')} ${tier}</span>`
                : tier < 0
                ? ` <span class="nova-relationship-tier-badge negative" title="${t('Уровень отношений глубже дна — цифра сама больше не падает, а это продолжает')}">💔 ${t('ур.')} ${Math.abs(tier)}</span>`
                : '';

            // Статус — на своей строке во всю ширину, а не втиснут в узкую правую
            // колонку рядом с процентом: длинная фраза от модели («лучшие друзья
            // с ноткой паники») там выталкивала имя персонажа в обрезанное «Трафа…»
            $list.append(`
                <div class="nova-rel-card" data-handle="${escapeHtml(normHandle(p.handle))}">
                    <div class="nova-rel-head">
                        ${renderThreadAvatar(p, 44)}
                        <div class="nova-row-main">
                            <span class="nova-row-title">${escapeHtml(p.name)}</span>
                            <span class="nova-row-sub">${escapeHtml(status)}${tierBadge}</span>
                        </div>
                        <b style="color: ${color};">${formatAffinity(rec.affinity)}%</b>
                        <button type="button" class="nova-row-btn nova-rel-menu" title="${t('Действия')}" aria-label="${t('Действия')}"><i class="fa-solid fa-ellipsis"></i></button>
                    </div>
                    <div class="nova-rel-bar"><div style="width: ${rec.affinity}%; background: ${color};"></div></div>
                    ${reactionsHtml}
                    ${moreHtml}
                </div>
            `);
        });
    }

    /**
     * Пересчитывает симпатию персонажа заново по всему контексту РП — в отличие от
     * обычных тегов, которые только докидывают дельту, тут модель прямо перезаписывает
     * число. Нужно, когда стартовая калибровка при первом теге промахнулась мимо
     * очевидного из карточки/сюжета — например, супруг стартовал с нейтральных 50%.
     */
    async function reassessRelationship(profile) {
        const chatContext = await getChatContext();
        const userProfile = getActiveProfiles().find(p => p.isUser) || { handle: '@user', name: 'User' };
        const profileInfo = promptProfileLine(profile);

        const prompt = NovaPrompts.relationshipReassessPrompt(profileInfo, chatContext, userProfile.handle);
        const data = await callAIForJson(prompt, [], d => d && Number.isFinite(Number(d.affinity)), t('Модель не вернула оценку'));
        const affinity = Number(data.affinity);

        const rec = getRelationshipRecord(profile.handle);
        rec.affinity = Math.max(0, Math.min(100, Math.round(affinity)));
        // Пересчёт — это свежая оценка с нуля по всей истории РП, а не ещё одно
        // событие поверх старого; накопленный сверх-уровень тут не при чём.
        rec.tier = 0;
        const status = String(data.status || '').trim();
        if (status) rec.status = status;
        const reason = String(data.reason || '').trim();
        if (reason) {
            rec.reactions.unshift({ id: `relev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, text: `${t('Сейчас:')} ${reason}`, delta: 0, time: Date.now() });
            rec.reactions = rec.reactions.slice(0, 50);
        }
        saveRelationshipSettings();
        renderRelationshipsTab();
    }

    function bindRelationshipEvents() {
        $(document).on('click', '.nova-relationship-toggle-more', function() {
            const $more = $(this).next('.nova-relationship-more');
            const wasOpen = $more.is(':visible');
            $more.slideToggle(150);
            $(this).text(wasOpen ? `${t('Ещё')} ${$more.children().length}` : t('Свернуть'));
        });
        const setTracked = (key, on) => {
            const rel = getRelationshipSettings();
            rel.tracked = rel.tracked.filter(h => h !== key);
            if (on) rel.tracked.push(key);
            saveRelationshipSettings();
            renderRelationshipsTab();
        };
        $('#nova-relationship-add').on('click', () => {
            relationshipPickerOpen = true;
            renderRelationshipsTab();
        });
        $(document).on('click', '.nova-relationship-track', function() {
            const key = String($(this).attr('data-handle') || '');
            relationshipPickerOpen = false;
            if (key) setTracked(key, true);
        });

        // Стартовая калибровка при первом теге иногда промахивается мимо очевидного
        // из карточки/сюжета (например, супруг стартует с нейтральных 50%) — пересчёт
        // просит модель оценить отношения заново по всему контексту РП.
        const reassess = async (profile, $btn) => {
            $btn.prop('disabled', true).find('i').removeClass('fa-ellipsis').addClass('fa-spinner fa-spin');
            try {
                await reassessRelationship(profile);
                toastr.success(`${t('Отношения с')} «${profile.name}» ${t('пересчитаны')}`, 'NOVA');
            } catch (err) {
                console.error('[NOVA] Не удалось пересчитать отношения', err);
                toastr.error(t('Не удалось пересчитать:') + ' ' + (err.message || ''));
            } finally {
                $btn.prop('disabled', false).find('i').removeClass('fa-spinner fa-spin').addClass('fa-ellipsis');
            }
        };

        // Сброс возвращает к нейтральным 50% и стирает историю реакций. Ссылки
        // item.relationshipEvent на старые посты просто перестанут что-то находить
        // при удалении — это безвредно, не ошибка.
        const reset = (handle, name) => novaConfirm(`${t('Сбросить отношения с')} «${escapeHtml(name)}»? ${t('Симпатия вернётся к 50%, история реакций сотрётся.')}`, () => {
            const rel = getRelationshipSettings();
            delete rel.data[handle];
            saveRelationshipSettings();
            renderRelationshipsTab();
        }, t('Сбросить'));

        $(document).on('click', '.nova-rel-menu', function() {
            const $btn = $(this);
            const handle = $btn.closest('.nova-rel-card').attr('data-handle');
            const profile = getActiveProfiles().find(ap => normHandle(ap.handle) === handle);
            if (!profile) return;
            showItemActionMenu([
                { label: t('Пересчитать по ролевой'), icon: 'fa-wand-magic-sparkles', onClick: () => reassess(profile, $btn) },
                { label: t('Сбросить до 50%'), icon: 'fa-rotate-left', onClick: () => reset(handle, profile.name) },
                { label: t('Не следить'), icon: 'fa-eye-slash', onClick: () => setTracked(handle, false) },
            ], this);
        });
    }

    function renderFeedBackups() {
        const $list = $('#nova-feed-backups-list');
        if (!$list.length) return;
        $list.empty();

        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        const chatId = getCurrentChatId();
        const backups = ctx?.extensionSettings?.NOVA?.chatFeedBackups?.[chatId] || [];
        if (!backups.length) {
            $list.append(`<p class="nova-note">${t('Пока нет резервных копий для этого чата.')}</p>`);
            return;
        }
        // Новые сверху — так актуальные варианты восстановления видно без прокрутки
        const locale = getUiLocale();
        backups.forEach((b, idx) => {
            const date = new Date(b.time).toLocaleString(locale, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
            const $row = $(`
                <div class="nova-row nova-row-static">
                    <span class="nova-row-main">
                        <span class="nova-row-title">${date}</span>
                        <span class="nova-row-sub">${pluralUi(b.postsCount, { ru: ['пост', 'поста', 'постов'], en: ['post', 'posts'] })}, ${pluralUi(b.threadsCount, { ru: ['переписка', 'переписки', 'переписок'], en: ['chat', 'chats'] })}</span>
                    </span>
                    <button type="button" class="nova-pill nova-feed-backup-restore-btn">${t('Восстановить')}</button>
                </div>`);
            $row.find('.nova-feed-backup-restore-btn').on('click', () => restoreFeedBackup(chatId, idx));
            $list.prepend($row);
        });
    }

    function restoreFeedBackup(chatId, idx) {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        const backups = ctx?.extensionSettings?.NOVA?.chatFeedBackups?.[chatId] || [];
        const backup = backups[idx];
        if (!backup) return;
        const date = new Date(backup.time).toLocaleString(getUiLocale());
        const msg = `${t('Восстановить снимок от')} ${date} (${backup.postsCount} ${t('постов')}, ${backup.threadsCount} ${t('переписок')})? ${t('Текущее состояние ленты и переписки в этом чате будет заменено.')}`;
        novaConfirm(msg, () => {
            if (!ctx.extensionSettings.NOVA.chatFeeds) ctx.extensionSettings.NOVA.chatFeeds = {};
            ctx.extensionSettings.NOVA.chatFeeds[chatId] = structuredClone(backup.data);
            ctx.saveSettingsDebounced();
            if (chatId === getCurrentChatId()) {
                loadFeed({ reload: true });
                renderFeed();
                renderDMs();
            }
            toastr.success(t('Лента восстановлена из резервной копии'));
        }, t('Восстановить'), 'var(--nova-accent)');
    }

    function renderHistoryTab() {
        const stContext = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        if (!stContext || !stContext.chat) return;

        const historyContainer = $('#nova-history-list');
        if (!historyContainer.length) return;
        historyContainer.empty();

        let count = 0;

        stContext.chat.forEach((msg, index) => {
            if (!msg.mes) return;
            const localRegex = contextMarkerRegex(true);
            let match;
            let subIndex = 0;

            while ((match = localRegex.exec(msg.mes)) !== null) {
                count++;
                const kind = CONTEXT_KINDS[contextKindByLabel(match[1])];
                const summaryText = match[2];

                const card = $(`
                    <div class="nova-history-card" style="--nova-marker-color: ${kind.color};">
                        <div class="nova-history-head">
                            <span>${kind.title}</span> ${t('· сообщение #')}${index}
                            <button type="button" class="nova-row-btn nova-history-jump-btn" data-index="${index}" title="${t('Перейти к сообщению')}"><i class="fa-solid fa-arrow-up-right-from-square"></i></button>
                            <button type="button" class="nova-row-btn nova-history-delete-btn" data-index="${index}" data-subindex="${subIndex}" title="${t('Удалить из памяти')}"><i class="fa-solid fa-trash"></i></button>
                        </div>
                        <textarea class="nova-field-input nova-history-textarea" rows="4" data-index="${index}" data-subindex="${subIndex}">${escapeHtml(summaryText)}</textarea>
                        <button type="button" class="nova-pill primary nova-history-save-btn" data-index="${index}" data-subindex="${subIndex}" style="display: none;">${t('Сохранить изменения')}</button>
                    </div>
                `);
                // Кнопка сохранения нужна, только когда текст правда изменили
                card.find('.nova-history-textarea').on('input', () => card.find('.nova-history-save-btn').show());
                historyContainer.append(card);
                subIndex++;
            }
        });

        if (count === 0) {
            historyContainer.append(`<p class="nova-note">${t('Пока ничего не вставлено.')}</p>`);
        }
    }

    // --- LONG PRESS: КОНТЕКСТНОЕ МЕНЮ ПОСТА/ОТВЕТА/DM-СООБЩЕНИЯ ---

    /** Достаёт реальный объект поста/ответа из feedPosts по атрибутам зажатого элемента. */
    function resolveLongPressTarget($el) {
        const itemType = $el.data('itemType');

        if (itemType === 'post' || itemType === 'main-post') {
            const index = Number($el.data('index'));
            const post = feedPosts[index];
            return post ? { kind: 'feed-post', item: post, feedIndex: index } : null;
        }

        if (itemType === 'reply') {
            const topIndex = Number($el.data('topIndex'));
            const pathParts = String($el.data('replyPath') || '').split(',').filter(Boolean).map(Number);
            let container = feedPosts[topIndex];
            let parentArray = container?.replies;
            for (let i = 0; i < pathParts.length - 1; i++) {
                container = parentArray?.[pathParts[i]];
                parentArray = container?.replies;
            }
            if (!parentArray || !pathParts.length) return null;
            const replyIndex = pathParts[pathParts.length - 1];
            const reply = parentArray[replyIndex];
            return reply ? { kind: 'feed-reply', item: reply, feedIndex: topIndex, parentArray, replyIndex } : null;
        }

        return null;
    }

    function isOwnFeedItem(item) {
        const userProfile = getActiveProfiles().find(p => p.isUser);
        return !!userProfile && !!item?.handle && normHandle(item.handle) === normHandle(userProfile.handle);
    }

    function deleteLongPressTarget(target) {
        const wasOpenAsSinglePost = $('#nova-view-single-post').hasClass('active');
        let removed;
        if (target.kind === 'feed-post') {
            revertRelationshipsDeep(feedPosts[target.feedIndex]);
            [removed] = feedPosts.splice(target.feedIndex, 1);
        } else {
            revertRelationshipsDeep(target.parentArray[target.replyIndex]);
            [removed] = target.parentArray.splice(target.replyIndex, 1);
        }
        saveFeed();
        releaseNovaImages(removed);
        // Верхний пост удалили, пока был открыт его отдельный вид — там больше
        // нечего показывать, закрываем, а не оставляем показывать несуществующий индекс
        if (wasOpenAsSinglePost && target.kind === 'feed-post') {
            $('#nova-view-single-post').removeClass('active');
        } else if (wasOpenAsSinglePost) {
            openSinglePost(target.feedIndex);
        }
        renderFeed();
        toastr.success(t('Удалено.'));
    }

    /**
     * Убирает СВОЙ пост и запрашивает у модели новую реакцию на тот же текст/фото —
     * не нужно вручную удалять и свой пост, и все ответы персонажей, чтобы переписать заново.
     */
    async function regenerateOwnFeedPost(feedIndex) {
        const post = feedPosts[feedIndex];
        if (!post) return;
        if (isFeedGenerating()) {
            toastr.info(t('Лента ещё обновляется, подождите.'));
            return;
        }
        const text = String(post.text || '');
        const photo = pickPostPhoto(post);
        const imageDataUrl = photo ? await readPostPhoto(photo.image) : '';

        const wasOpenAsSinglePost = $('#nova-view-single-post').hasClass('active');
        // Реакции NPC на этот пост сгенерировались в ТОЙ ЖЕ пачке (общий batchId) —
        // они отдельные посты верхнего уровня, а не replies этого поста. Удаляя
        // только сам пост, старые твиты-реакции оставались висеть в ленте рядом
        // с новыми после перегенерации.
        const batchId = post.batchId;
        const toRemove = batchId ? feedPosts.filter(p => p.batchId === batchId) : [post];
        const place = feedPosts.indexOf(toRemove[0]);
        const relationshipsBefore = structuredClone(getRelationshipSettings());
        toRemove.forEach(revertRelationshipsDeep);
        feedPosts = batchId ? feedPosts.filter(p => p.batchId !== batchId) : feedPosts.filter(p => p !== post);
        saveFeed();
        if (wasOpenAsSinglePost) $('#nova-view-single-post').removeClass('active');
        renderFeed();

        await generateFeed(text, {
            photo, imageDataUrl,
            music: post.musicShare || null,
            poll: createPoll((post.poll?.options || []).map(o => o.text)),
            // Не вышло — пост и прежние реакции возвращаются на место
            onFail: hold => {
                hold.posts.splice(place, 0, ...toRemove);
                Object.assign(getRelationshipSettings(hold.chatId), relationshipsBefore);
                hold.save();
            },
        });
        releaseNovaImages(toRemove);
    }

    /** Один и тот же список кнопок для постов, ответов и DM-сообщений. */
    /**
     * Выбор в <select> — нашим меню: системный список не слушается стилей и вылезает за
     * панель. Сам <select> остаётся источником значения, обработчики change не меняются.
     */
    function openSelectMenu(select) {
        showItemActionMenu([...select.options].map(option => ({
            label: option.text,
            icon: option.selected ? 'fa-check' : '',
            onClick: () => {
                if (option.selected) return;
                select.value = option.value;
                $(select).trigger('change');
            },
        })), select);
    }

    function wireSelectMenus($root) {
        $root.on('click', '.nova-row, .nova-field', function(e) {
            const select = this.querySelector('select:not(.nova-choice-source)');
            if (!select || $(e.target).closest('button').length) return;
            // Без этого <label> повторит клик на самом <select>, и меню откроется дважды
            e.preventDefault();
            e.stopPropagation();
            openSelectMenu(select);
        });
        $root.on('keydown', '.nova-row select, .nova-field select', function(e) {
            if (!['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
            e.preventDefault();
            openSelectMenu(this);
        });
    }

    /**
     * Меню действий. С anchor — выпадает прямо у нажатого элемента, без него (долгое
     * нажатие на пост) — внизу экрана.
     */
    function showItemActionMenu(actions, anchor = null) {
        $('#nova-item-action-menu').remove();
        if (!actions.length) return;

        const $menu = $(`
            <div id="nova-item-action-menu">
                <div class="nova-item-action-list"></div>
            </div>
        `);
        // find('div > div') возвращает пусто, пока $menu не вставлен в document —
        // комбинаторы вроде ">" не матчатся на отсоединённом узле в этой версии
        // jQuery, а простой селектор по классу работает всегда. Из-за этого меню
        // рисовалось пустым: сама обёртка появлялась, а кнопки внутрь не попадали.
        const $list = $menu.find('.nova-item-action-list');
        actions.forEach(action => {
            const $btn = $(`
                <button type="button"${action.danger ? ' class="danger"' : ''}>
                    <i class="fa-solid ${action.icon}" style="width: 20px;"></i> ${escapeHtml(action.label)}
                </button>
            `);
            $btn.on('click', () => { $menu.remove(); action.onClick(); });
            $list.append($btn);
        });

        $menu.on('click', (e) => { if (e.target === $menu[0]) $menu.remove(); });
        $('#nova-backdrop').append($menu);
        if (anchor) placeMenuAt($menu, $list, anchor);
    }

    /** Ставит меню под элементом (или над ним, если снизу тесно), не выходя за панель. */
    function placeMenuAt($menu, $list, anchor) {
        const GAP = 4;
        const EDGE = 8;
        $menu.addClass('anchored');
        const list = $list[0];
        const origin = $menu[0].getBoundingClientRect();
        const panel = document.getElementById('nova-panel-container').getBoundingClientRect();
        const at = anchor.getBoundingClientRect();
        list.style.minWidth = `${Math.min(Math.max(at.width, 180), panel.width - EDGE * 2)}px`;
        list.style.maxWidth = `${Math.min(340, panel.width - EDGE * 2)}px`;
        if (at.width > 340) list.style.maxWidth = list.style.minWidth;

        const below = panel.bottom - EDGE - at.bottom - GAP;
        const above = at.top - GAP - panel.top - EDGE;
        const up = list.offsetHeight > below && above > below;
        list.style.maxHeight = `${up ? above : below}px`;
        const top = up ? at.top - GAP - list.offsetHeight : at.bottom + GAP;
        const left = Math.max(panel.left + EDGE, Math.min(at.right, panel.right - EDGE) - list.offsetWidth);
        list.style.top = `${top - origin.top}px`;
        list.style.left = `${left - origin.left}px`;

        list.querySelector('.fa-check')?.closest('button').scrollIntoView({ block: 'nearest' });
        // Размер окна изменился — меню оказалось бы не у своего элемента
        $(window).one('resize', () => $menu.remove());
    }

    function openDMMessageMenu(dmMsg, $el) {
            const actions = [
                { label: t('Удалить'), icon: 'fa-trash', danger: true, onClick: () => deleteLongPressDMTarget(dmMsg) },
            ];
            // Аватарка/обои/тема — уже применённое действие с собственным revert-путём
            // (см. revertWallpaperIfDeleted/revertThemeIfDeleted), а не просто текст,
            // который можно тупо пересобрать через generateDMResponse — плашка карточки
            // отвязана от реального состояния треда (thread.wallpaper/theme), и без
            // повторного применения самого действия перегенерация ломала сообщение
            // (оно пересобиралось пустым и зависало в отправке).
            if (dmMsg.message.sender === 'user' && !isSystemMessage(dmMsg.message)) {
                actions.unshift({ label: t('Перегенерировать'), icon: 'fa-rotate', onClick: () => regenerateOwnDMMessage(dmMsg) });
            }
            if (dmMsg.message.text) {
                actions.unshift({ label: t('Копировать'), icon: 'fa-copy', onClick: () => copyText(dmMsg.message.text) });
            }
            const bubble = $el.closest('.nova-dm-message-wrapper').find('.nova-dm-row').children(':not(input, .nova-dm-react-btn)')[0]
                || $el.closest('.nova-dm-message-wrapper').find('.nova-story-quote')[0];
            if (!bubble) return showItemActionMenu(actions);
            openMessageMenu({
                host: document.getElementById('nova-view-single-dm'),
                bubble, actions,
                mine: dmMsg.message.sender === 'user',
                reactions: canReact(dmMsg.message) ? REACTIONS.map(e => ({ e, html: reactionEmoji(e) })) : [],
                current: ownReaction(dmMsg.message),
                onPick: e => reactToMessage(dmMsg, e),
            });
    }

    function showDeleteContextMenu(e, $el) {
        const dmMsg = resolveLongPressDMTarget($el);
        if (dmMsg) return openDMMessageMenu(dmMsg, $el);

        const target = resolveLongPressTarget($el);
        if (!target) return;

        const actions = [
            { label: t('Удалить'), icon: 'fa-trash', danger: true, onClick: () => deleteLongPressTarget(target) },
        ];
        // Перегенерация — только для СВОИХ постов. У ответа своей реакции модель
        // не переписывает отдельно, только весь пост целиком со всей веткой.
        if (target.kind === 'feed-post' && isOwnFeedItem(target.item)) {
            actions.unshift({
                label: t('Перегенерировать'),
                icon: 'fa-rotate',
                onClick: () => regenerateOwnFeedPost(target.feedIndex),
            });
        }
        showItemActionMenu(actions);
    }

    // --- LONG PRESS: DM-СООБЩЕНИЯ (своя ветка, у них нет .nova-long-pressable) ---

    function resolveLongPressDMTarget($el) {
        const $wrapper = $el.closest('.nova-dm-message-wrapper');
        if (!$wrapper.length) return null;
        const handle = $('#nova-view-single-dm').attr('data-thread-handle');
        const threadIndex = dmThreads.findIndex(t => t.handle === handle);
        const thread = dmThreads[threadIndex];
        const msgIndex = Number($wrapper.data('msgIndex'));
        const message = thread?.messages?.[msgIndex];
        return message ? { threadIndex, thread, msgIndex, message } : null;
    }

    function deleteLongPressDMTarget(target) {
        revertRelationshipsDeep(target.message);
        revertWallpaperIfDeleted(target.thread, target.message);
        revertThemeIfDeleted(target.thread, target.message);
        const [removed] = target.thread.messages.splice(target.msgIndex, 1);
        saveFeed();
        releaseNovaImages(removed);
        openSingleDM(target.threadIndex);
        toastr.success(t('Удалено.'));
    }

    /** Своё сообщение убираем вместе с тем, что персонаж ответил НА НЕГО (до следующего своего). */
    async function regenerateOwnDMMessage(target) {
        const { thread, msgIndex } = target;
        const msg = thread.messages[msgIndex];
        if (!msg) return;
        if (isDMGenerating(thread)) {
            toastr.info(t('Дождитесь ответа — по этой переписке уже идёт генерация.'));
            return;
        }

        // Несколько строк, отправленных разом через Enter (см. #nova-single-dm-reply-btn),
        // лежат в треде как отдельные подряд идущие сообщения юзера без ответа между
        // ними — клик на ЛЮБУЮ строку такой группы должен поднимать весь блок целиком,
        // а не только кликнутую строку, иначе соседние строки остаются висеть без
        // ответа модели (раньше это работало только если жать на самую последнюю).
        let start = msgIndex;
        while (start > 0 && thread.messages[start - 1].sender === 'user' && !isAnswered(thread.messages[start - 1])) start--;
        let userEnd = msgIndex;
        while (userEnd + 1 < thread.messages.length && thread.messages[userEnd + 1].sender === 'user' && !isAnswered(thread.messages[userEnd])) userEnd++;

        // Убираем и всё, что шло ПОСЛЕ него до следующего сообщения юзера — это
        // реакция именно на него, а не вся дальнейшая переписка
        let end = userEnd + 1;
        while (end < thread.messages.length && thread.messages[end].sender !== 'user') end++;
        const removed = thread.messages.splice(start, end - start);
        // Сами сообщения остаются теми же, со всеми вложениями — просто уходят заново
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const batch = removed.splice(0, userEnd - start + 1);
        batch.forEach(m => { resetOwnMessage(m).time = time; });
        thread.messages.push(...batch);
        removed.forEach(revertRelationshipsDeep);
        saveFeed();
        releaseNovaImages(removed);
        openSingleDM(thread);

        // Картинку отдаём модели один раз — она относится к первому сообщению серии
        // (см. тот же принцип в отправке новых сообщений)
        const photo = batch.map(m => m.image || m.avatarSuggestion?.image || m.wallpaperChange?.image).find(Boolean);
        await generateDMResponse(thread, photo ? await readPostPhoto(photo) : null);
    }

    let longPressTimer;
    let longPressStartX = 0;
    let longPressStartY = 0;
    // Элемент текущего долгого нажатия — нужен слушателю scroll ниже, у которого
    // нет доступа к делегированному $(this).
    let longPressEl = null;
    // Если палец за время удержания уехал дальше этого порога — это скролл/свайп,
    // а не долгое нажатие на месте, таймер отменяется.
    const LONG_PRESS_MOVE_THRESHOLD = 10;
    $(document).on('pointerdown', '.nova-long-pressable, .nova-dm-message-wrapper', function(e) {
        // Вложенный ответ (ответ на ответ) физически лежит ВНУТРИ .nova-long-pressable
        // родителя — без остановки распространения делегированный обработчик сработал
        // бы ДВАЖДЫ на одно и то же касание (для дочернего и для родительского блока).
        // Оба используют общие longPressTimer/longPressEl, и второе срабатывание
        // затирало ссылку на таймер первого — тот таймер уже никто не мог отменить,
        // и он стрелял через 600мс, что бы палец ни делал дальше.
        e.stopPropagation();
        if (e.originalEvent && e.originalEvent.button === 2) return;
        const $el = $(this);
        if (feedSelectMode && $el.hasClass('nova-feed-post')) return;
        if (replySelectMode && $el.hasClass('nova-reply-wrapper')) return;
        if ($(this).hasClass('nova-dm-message-wrapper') && $('#nova-single-dm-messages').is('.delete-mode, .insert-mode')) return;

        // На картинке Android Chrome готовит своё нативное меню («сохранить», «поделиться»)
        // ПАРАЛЛЕЛЬНО с нашим таймером — если ждать 600 мс и ставить preventDefault только
        // на contextmenu ПОСЛЕ срабатывания таймера, нативное меню чаще всего успевает
        // выскочить первым. preventDefault тут же, в pointerdown, глушит его с самого
        // начала жеста и не мешает обычному короткому тапу — click всё равно долетает.
        if (e.target && e.target.tagName === 'IMG') e.preventDefault();

        longPressStartX = e.clientX;
        longPressStartY = e.clientY;
        longPressEl = $el;
        $el.data('longPressFired', false);
        $el.data('dragged', false);
        longPressTimer = setTimeout(() => {
            $el.data('longPressFired', true);
            longPressEl = null;
            showDeleteContextMenu(e, $el);
        }, 600);
    }).on('pointermove', '.nova-long-pressable, .nova-dm-message-wrapper', function(e) {
        e.stopPropagation();
        const dx = e.clientX - longPressStartX;
        const dy = e.clientY - longPressStartY;
        if (Math.hypot(dx, dy) > LONG_PRESS_MOVE_THRESHOLD) {
            clearTimeout(longPressTimer);
            $(this).data('dragged', true);
            longPressEl = null;
        }
    }).on('pointerup pointerleave pointercancel', '.nova-long-pressable, .nova-dm-message-wrapper', function(e) {
        e.stopPropagation();
        clearTimeout(longPressTimer);
        longPressEl = null;
    });

    // Подстраховка поверх pointermove: на тачскринах при медленной прокрутке список
    // реально едет, а палец за время удержания может не выехать за 10px — движение
    // копится маленькими шагами дольше, чем идёт таймер. pointermove в таком случае
    // не спасает, а вот сам факт скролла контейнера — надёжный сигнал «это не долгое
    // нажатие». scroll не всплывает, поэтому слушаем document на фазе перехвата —
    // так долетает scroll от ЛЮБОГО прокручиваемого предка.
    document.addEventListener('scroll', () => {
        if (!longPressEl) return;
        clearTimeout(longPressTimer);
        longPressEl.data('dragged', true);
        longPressEl = null;
    }, true);

    document.addEventListener('click', function(e) {
        const $el = $(e.target).closest('.nova-long-pressable, .nova-dm-message-wrapper');
        if ($el.length && $el.data('longPressFired')) {
            e.preventDefault();
            e.stopPropagation();
        }
    }, true); // Capture phase to intercept before specific handlers

    document.addEventListener('contextmenu', function(e) {
        const $el = $(e.target).closest('.nova-long-pressable, .nova-dm-message-wrapper');
        if ($el.length && $el.data('longPressFired')) {
            e.preventDefault();
        }
    }, true);

})();
