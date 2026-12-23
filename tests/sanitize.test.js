import test from 'node:test';
import assert from 'node:assert/strict';
import {
    escapeHtml, cleanLabel, cleanFreeText, cleanHandle, safeColor, cssImageUrl, safeCount,
    isLocalImagePath, pickModelItemFields, formatPostText, normHandle,
} from '../lib/sanitize.js';

test('escapeHtml: все пять опасных символов, null и числа', () => {
    assert.equal(escapeHtml(`<a href="x" onclick='y'>&`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;');
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
    assert.equal(escapeHtml(5), '5');
});

test('cleanLabel: убирает разметку, кавычки и бэкслеши, схлопывает пробелы, режет длину', () => {
    assert.equal(cleanLabel('  <b>Ан"н</b>\\  `x`  \n y '), 'bАнн/b x y');
    assert.equal(cleanLabel('a'.repeat(100)).length, 60);
    assert.equal(cleanLabel('abcdef', 3), 'abc');
    assert.equal(cleanLabel(null), '');
});

test('cleanFreeText: без угловых скобок, кавычки остаются', () => {
    assert.equal(cleanFreeText('  <script>alert("x")</script> '), 'scriptalert("x")/script');
    assert.equal(cleanFreeText('a'.repeat(500)).length, 400);
});

test('cleanHandle: только буквы, цифры, _ и ., один @', () => {
    assert.equal(cleanHandle('@@anna_k.1'), '@anna_k.1');
    assert.equal(cleanHandle('ан на<>!'), '@анна');
    assert.equal(cleanHandle('<>!?'), '');
    assert.equal(cleanHandle(null), '');
    assert.equal(cleanHandle('a'.repeat(80)).length, 41);
});

test('safeColor: только #hex, остальное — запасной цвет', () => {
    assert.equal(safeColor('#1da1f2'), '#1da1f2');
    assert.equal(safeColor('#abc'), '#abc');
    assert.equal(safeColor('red; background:url(x)'), '#333');
    assert.equal(safeColor('url(javascript:1)', '#000'), '#000');
    assert.equal(safeColor(null), '#333');
});

test('cssImageUrl: кавычки, скобки, пробелы и слэши кодируются — из url("…") не выйти', () => {
    const out = cssImageUrl('a b").x{}(\\\'');
    assert.ok(out.startsWith('url("') && out.endsWith('")'));
    const inner = out.slice(5, -2);
    for (const bad of ['"', "'", '(', ')', '\\', ' ']) assert.ok(!inner.includes(bad), `символ ${bad} в ${inner}`);
});

test('safeCount: целое неотрицательное, мусор и минус → 0, потолок 1e12', () => {
    assert.equal(safeCount(7.6), 8);
    assert.equal(safeCount('12'), 12);
    assert.equal(safeCount(-3), 0);
    assert.equal(safeCount('много'), 0);
    assert.equal(safeCount(NaN), 0);
    assert.equal(safeCount(Infinity), 0);
    assert.equal(safeCount(1e20), 1e12);
});

test('isLocalImagePath: своя папка и data:image — да; внешние, ".." и чужие data — нет', () => {
    for (const ok of ['user/images/NOVA/a.png', '/user/images/NOVA/a.png', 'data:image/png;base64,AAAA', 'data:image/jpeg;base64,Zm9v']) assert.equal(isLocalImagePath(ok), true, ok);
    for (const bad of ['https://evil.com/x.png', 'http://tracker/p.gif', 'user/images/../../etc/passwd', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,AAAA', 'javascript:alert(1)', '', null]) assert.equal(isLocalImagePath(bad), false, String(bad));
});

test('pickModelItemFields: только известные поля, числа очищены, лишнее выброшено', () => {
    const out = pickModelItemFields({ text: 'привет', likes: '5', retweets: -1, time: 't'.repeat(100), image_prompt: ' кот ', image_caption: 'c'.repeat(900), evil: '<x>', __proto__: { y: 1 } });
    assert.deepEqual(Object.keys(out).sort(), ['image_caption', 'image_prompt', 'likes', 'retweets', 'text', 'time']);
    assert.equal(out.likes, 5);
    assert.equal(out.retweets, 0);
    assert.equal(out.time.length, 40);
    assert.equal(out.image_caption.length, 500);
    assert.equal(out.image_prompt, ' кот ');
    assert.deepEqual(pickModelItemFields(null), { text: '', likes: 0, retweets: 0 });
    assert.equal('image_prompt' in pickModelItemFields({ image_prompt: '   ' }), false);
});

test('formatPostText: HTML из ответа модели показывается текстом', () => {
    const out = formatPostText('<img src=x onerror=alert(1)> <script>1</script>');
    assert.ok(!/<img|<script/i.test(out));
    assert.ok(out.includes('&lt;img'));
});
test('formatPostText: @упоминания становятся кликабельными с подсказкой', () => {
    const out = formatPostText('привет @anna_k!', 'Открыть профиль');
    assert.ok(out.includes('class="nova-clickable-handle"'));
    assert.ok(out.includes('data-handle="@anna_k"'));
    assert.ok(out.includes('title="Открыть профиль"'));
});
test('formatPostText: картинка только из своей папки, внешняя остаётся текстом', () => {
    const own = formatPostText('![фото](user/images/NOVA/a.png)');
    assert.ok(own.includes('<img src="user/images/NOVA/a.png"'));
    const ext = formatPostText('![фото](https://evil.com/p.gif)');
    assert.ok(!ext.includes('<img'));
    assert.ok(ext.includes('evil.com'));
});
test('formatPostText: кавычка в подписи картинки не вырывается из атрибута', () => {
    const out = formatPostText('![a" onerror="x](user/images/NOVA/a.png)');
    assert.ok(!/alt="a" onerror/.test(out));
    assert.ok(out.includes('alt="a&quot; onerror=&quot;x"'));
});
test('formatPostText: пустое', () => {
    assert.equal(formatPostText(''), '');
    assert.equal(formatPostText(null), '');
});

test('normHandle: без @, пробелов и регистра', () => {
    assert.equal(normHandle(' @@Anna_K '), 'anna_k');
    assert.equal(normHandle(null), '');
});
