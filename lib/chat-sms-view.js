/** Вид SMS в чате ролевой: карточка-переписка. Только отображение: в самом сообщении остаётся короткая строка. */
import { SMS_PREFIX, isPlainLine } from './chat-sms.js';
import { VOICE_MARK } from './dm-extras.js';
import { letterStyle } from './sanitize.js';
import { NOVA_DM_THEME_VAR_KEYS } from './dm-themes.js';

const make = (tag, className, text = '') => {
    const node = document.createElement(tag);
    node.className = className;
    if (tag === 'button') node.type = 'button';
    if (text) node.textContent = text;
    return node;
};

/** Кружок собеседника: картинка или буква. */
export function smsAvatar({ title, avatar, color, isGroup }) {
    const node = make('span', 'nova-sms-ava');
    if (avatar) {
        const img = make('img', '');
        img.src = avatar;
        img.alt = '';
        node.append(img);
    } else {
        if (isGroup) node.append(make('i', 'fa-solid fa-user-group'));
        else node.textContent = [...String(title || '')][0]?.toUpperCase() || '?';
        node.style.cssText = letterStyle(color, '#1d9bf0');
    }
    return node;
}

/** Два кружка внахлёст — переписка двоих, в которой игрока нет. */
function pairAvatar(people) {
    const node = make('span', 'nova-sms-pair');
    node.append(...people.map((p, i) => smsAvatar({ ...p, color: p.color || ['#7856ff', '#1d9bf0'][i] })));
    return node;
}

/** Куски абзаца между <br>: каждая строка — своя SMS или обычный текст. */
function splitLines(block) {
    const lines = [[]];
    [...block.childNodes].forEach(node => {
        if (node.nodeName === 'BR') lines.push([]);
        else lines.at(-1).push(node);
    });
    return lines;
}

/** Цвета темы переписки NOVA; у «Обычной» своих нет — карточка остаётся в цветах темы Таверны. */
export function paintSms(card, theme) {
    NOVA_DM_THEME_VAR_KEYS.forEach(key => {
        const value = theme?.vars?.[key];
        if (value) card.style.setProperty(`--nova-dm-${key}`, value);
        else card.style.removeProperty(`--nova-dm-${key}`);
    });
    card.style.backgroundImage = theme?.background || '';
    card.classList.toggle('themed', !!theme?.vars);
}

const isCard = node => !!node?.classList?.contains('nova-sms');

/** Карточка одна в абзаце, а в предыдущем абзаце та же переписка — это один разговор. */
function joinWithPrevious(card) {
    const block = card.parentElement;
    const alone = block?.nodeName === 'P' && block.firstChild === card;
    const prev = card.previousSibling || (alone && block.previousElementSibling?.nodeName === 'P' ? block.previousElementSibling.lastChild : null);
    if (!isCard(prev) || prev.dataset.key !== card.dataset.key) return card;
    prev.querySelector('.nova-sms-body').append(...card.querySelector('.nova-sms-body').childNodes);
    card.remove();
    if (alone && !block.childNodes.length) block.remove();
    return prev;
}

/** Имя над пузырём — только там, где из шапки не ясно, кто пишет, и только при смене автора. */
function labelSpeakers(card) {
    let last = null;
    card.querySelectorAll('.nova-sms-text').forEach(text => {
        text.previousElementSibling?.classList.contains('nova-sms-name') && text.previousElementSibling.remove();
        const { speaker } = text.dataset;
        if (speaker !== last && card.dataset.names && !text.classList.contains('mine')) {
            text.before(make('span', `nova-sms-name${text.classList.contains('right') ? ' right' : ''}`, speaker));
        }
        last = speaker;
    });
}

const textOf = nodes => nodes.map(n => n.textContent).join('').trim();

/**
 * Приводит вольности модели к строкам «[SMS A → B] текст»: снимает код и выделение с тега,
 * подтягивает текст из цитаты или строки под тегом. Правила те же, что в scanSms.
 */
function straighten(root) {
    root.querySelectorAll('code, strong, em, b, i').forEach(node => {
        if (node.closest('pre') || !SMS_PREFIX.test(node.textContent)) return;
        const parent = node.parentNode;
        node.replaceWith(...node.childNodes);
        parent.normalize();
    });

    const blocks = [root, ...root.querySelectorAll('p')];
    // Имя вроде «Кенджи «База»»: Таверна красит кавычки, и тег рвётся на части
    blocks.forEach(block => {
        splitLines(block).forEach(nodes => {
            let left = nodes.map(n => n.textContent).join('').match(SMS_PREFIX)?.[0].trimEnd().length || 0;
            nodes.forEach(node => {
                const size = node.textContent.length;
                if (left > 0 && ['Q', 'EM', 'STRONG', 'CODE'].includes(node.nodeName)) node.replaceWith(...node.childNodes);
                left -= size;
            });
        });
        block.normalize();
    });

    blocks.forEach(block => {
        splitLines(block).forEach((nodes, index, all) => {
            const tag = textOf(nodes);
            const match = tag.match(SMS_PREFIX);
            if (!match || match[0].trim() !== tag || nodes.some(n => n.nodeType !== 3)) return;

            let bodies = [];
            let quote = null;
            const below = all[index + 1];
            const next = block === root ? null : block.nextElementSibling;
            if (below) {
                if (isPlainLine(textOf(below)) && !below.some(n => n.nodeName === 'EM' && textOf(below) === n.textContent.trim())) bodies = [below];
            } else if (next?.nodeName === 'BLOCKQUOTE') {
                quote = next;
                bodies = [...next.querySelectorAll('p')].flatMap(splitLines).filter(textOf);
                if (bodies.some(b => textOf(b).includes('['))) return;
            } else if (next?.nodeName === 'P') {
                const line = splitLines(next)[0];
                if (isPlainLine(textOf(line)) && line.find(n => textOf([n]))?.nodeName !== 'EM') bodies = [line];
            }
            if (!bodies.length) return;

            const anchor = nodes.find(n => n.data.trim());
            const br = below ? nodes.at(-1).nextSibling : null;
            const rest = !below && !quote ? bodies[0].at(-1).nextSibling : null;
            bodies.forEach((body, i) => {
                if (i) anchor.before(document.createElement('br'));
                anchor.before(`${match[0].trim()} `, ...body);
            });
            anchor.remove();
            if (br?.nodeName === 'BR') br.remove();
            if (rest?.nodeName === 'BR') rest.remove();
            quote?.remove();
            if (!below && !quote && !next.childNodes.length) next.remove();
            block.normalize();
        });
    });
}

/**
 * Превращает строки «[SMS A → B] текст» внутри .mes_text в карточки переписки.
 * @param {HTMLElement} root
 * @param {(sms: {from: string, to: string}) => {key: string, mine: boolean, title: string, avatar?: string, color?: string, names?: boolean, speaker?: string, right?: boolean, pair?: Array}} describe
 */
export function decorateSms(root, describe) {
    if (!/\[\s*(?:SMS|СМС)/iu.test(root.textContent) || root.querySelector('textarea')) return;
    straighten(root);
    const blocks = [root, ...root.querySelectorAll('p')].filter(el => [...el.childNodes].some(n => n.nodeType === 3 && SMS_PREFIX.test(n.data)));

    blocks.forEach(block => {
        splitLines(block).forEach(nodes => {
            const first = nodes.find(n => n.nodeType !== 3 || n.data.trim());
            const match = first?.nodeType === 3 && first.data.match(SMS_PREFIX);
            // Тег без текста — не сообщение
            if (!match || match[0].trim() === textOf(nodes)) return;

            const [, from, to] = match;
            const info = describe({ from, to });
            const card = make('span', 'nova-sms');
            Object.assign(card.dataset, { from, to, key: info.key }, info.names ? { names: '1' } : {});
            first.before(card);

            const head = make('button', 'nova-sms-head');
            head.append(info.pair ? pairAvatar(info.pair) : smsAvatar(info), make('span', 'nova-sms-title', info.title));
            const text = make('span', `nova-sms-text${info.mine ? ' mine' : info.right ? ' right' : ''}`);
            text.dataset.speaker = info.speaker || from;
            first.data = first.data.slice(match[0].length);
            text.append(...nodes.slice(nodes.indexOf(first)));
            if (VOICE_MARK.test(first.data)) {
                first.data = first.data.replace(VOICE_MARK, ' ');
                first.before(make('i', 'fa-solid fa-microphone'));
            }
            const body = make('span', 'nova-sms-body');
            body.append(text);
            card.append(head, body);

            // Перенос строки рядом с блоком дал бы пустую строку
            for (const side of ['previousSibling', 'nextSibling']) {
                while (card[side]?.nodeType === 3 && !card[side].data.trim()) card[side].remove();
                if (card[side]?.nodeName === 'BR') card[side].remove();
            }
            const joined = joinWithPrevious(card);
            Object.assign(joined.dataset, { from, to });
            labelSpeakers(joined);
        });
    });
}
