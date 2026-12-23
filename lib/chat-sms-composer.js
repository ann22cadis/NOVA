/** SMS внутри поста: кнопка у поля ввода Таверны ставит под курсор строку «SMS Имя: », дальше — обычный текст. */
import { convertSmsTags } from './chat-sms.js';
import { smsAvatar } from './chat-sms-view.js';

const el = (tag, className, text = '') => {
    const node = document.createElement(tag);
    node.className = className;
    if (tag === 'button') node.type = 'button';
    if (text) node.textContent = text;
    return node;
};

/** @param {{t: Function, getContext: Function, getContacts: () => Array<{name, title, avatar, color}>}} d */
export function createSmsComposer({ t, getContext, getContacts }) {
    let enabled = false;
    let lastTo = null;
    // Кому отвечали с карточки, хотя в контактах NOVA их нет
    const guests = new Map();
    let bar = null;
    let button = null;

    function close() {
        bar?.remove();
        bar = null;
        button?.classList.remove('active');
    }

    /** Строка «SMS Имя: » с новой строки под курсором; текст вокруг остаётся на месте. */
    function insert({ name, title }) {
        close();
        lastTo = name;
        const input = document.getElementById('send_textarea');
        if (!input) return;
        const before = input.value.slice(0, input.selectionStart);
        const after = input.value.slice(input.selectionEnd);
        // Такая же пустая строка уже стоит под курсором — вторую не добавляем
        if (before.split('\n').at(-1).trim() === `SMS ${title}:`) return input.focus();
        const tag = `${before && !before.endsWith('\n') ? '\n' : ''}SMS ${title}: `;
        input.value = before + tag + (after && !after.startsWith('\n') ? '\n' : '') + after;
        input.focus();
        input.setSelectionRange(before.length + tag.length, before.length + tag.length);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    function showContacts(contacts) {
        const form = document.getElementById('send_form');
        if (!form) return;
        bar = el('div', 'nova-sms-bar');
        const list = el('div', 'nova-sms-list');
        contacts.forEach(c => {
            const row = el('button', 'nova-sms-contact');
            row.append(smsAvatar(c), el('span', '', c.title));
            row.addEventListener('click', () => insert(c));
            list.append(row);
        });
        bar.append(list);
        form.before(bar);
        // Над кнопкой, но не за краем поля ввода
        const shift = button ? button.getBoundingClientRect().left - bar.getBoundingClientRect().left : 0;
        list.style.left = `${Math.max(0, Math.min(shift, bar.clientWidth - list.offsetWidth))}px`;
        button?.classList.add('active');
    }

    /** @param {string} [name] имя собеседника в ролевой; без него — выбор из списка */
    function open(name) {
        // Последний, кому писали, — сверху
        const contacts = getContacts().sort((a, b) => (b.name === lastTo) - (a.name === lastTo));
        let known = name ? contacts.find(c => c.name === name || c.title === name) : contacts.length === 1 && contacts[0];
        if (name && !known) guests.set(name, known = { name, title: name });
        close();
        if (known) insert(known);
        else if (contacts.length) showContacts(contacts);
        else toastr.info(t('Некому писать.'));
    }

    /** Кнопка у поля ввода — только когда связь с чатом включена. */
    function toggleButton(visible) {
        enabled = visible;
        if (!button) {
            const host = document.getElementById('leftSendForm');
            if (!host) return;
            button = el('div', 'fa-solid fa-comment-dots interactable');
            button.id = 'nova-sms-button';
            button.title = t('Вставить SMS');
            button.tabIndex = 0;
            button.addEventListener('click', () => (bar ? close() : open()));
            host.append(button);
            document.addEventListener('click', e => { if (bar && !bar.contains(e.target) && !button.contains(e.target)) close(); });
        }
        button.style.display = visible ? '' : 'none';
    }

    /** Строки «SMS Имя: …» в отправленном посте → сообщения. */
    async function convert(index) {
        if (!enabled) return;
        const ctx = getContext();
        const message = ctx.chat[index];
        if (!message?.is_user || message.extra?.nova_sms || !message.mes) return;
        const mes = convertSmsTags(message.mes, ctx.name1, [...getContacts(), ...guests.values()], lastTo || undefined);
        if (mes === message.mes) return;
        message.mes = mes;
        await ctx.saveChat();
    }

    return { open, close, toggleButton, convert };
}
