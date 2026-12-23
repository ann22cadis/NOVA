import test from 'node:test';
import assert from 'node:assert/strict';
import { tryParseJson, extractBalancedJson, sanitizeContextPayload, isAllowedImageEndpoint } from '../lib/pure.js';

test('tryParseJson: обычный JSON и пробелы вокруг', () => {
    assert.deepEqual(tryParseJson('  {"a":1}  '), { a: 1 });
    assert.deepEqual(tryParseJson('[1,2]'), [1, 2]);
});
test('tryParseJson: висящие запятые прощает', () => {
    assert.deepEqual(tryParseJson('{"a":[1,2,],}'), { a: [1, 2] });
});
test('tryParseJson: мусор, пустое и не-строки дают null', () => {
    for (const v of ['', '   ', 'не json', '{"a":', null, undefined, 42, {}]) assert.equal(tryParseJson(v), null);
});

test('extractBalancedJson: вырезает объект из болтовни модели', () => {
    assert.equal(extractBalancedJson('Вот ответ: {"a":{"b":1}} спасибо'), '{"a":{"b":1}}');
});
test('extractBalancedJson: берёт то, что открылось раньше', () => {
    assert.equal(extractBalancedJson('x [1,{"a":2}] {"z":0}'), '[1,{"a":2}]');
});
test('extractBalancedJson: скобки и кавычки внутри строк не считаются', () => {
    assert.equal(extractBalancedJson('{"t":"}} \\" {"}'), '{"t":"}} \\" {"}');
});
test('extractBalancedJson: нет скобок или не закрыто — null', () => {
    assert.equal(extractBalancedJson('просто текст'), null);
    assert.equal(extractBalancedJson('{"a":1'), null);
});

test('sanitizeContextPayload: квадратные и угловые скобки заменяются', () => {
    assert.equal(sanitizeContextPayload('[a] <b>'), '(a) ‹b›');
});
test('sanitizeContextPayload: пустое и не-строки', () => {
    assert.equal(sanitizeContextPayload(null), '');
    assert.equal(sanitizeContextPayload(undefined), '');
    assert.equal(sanitizeContextPayload(5), '5');
});

test('isAllowedImageEndpoint: https везде', () => {
    assert.equal(isAllowedImageEndpoint('https://api.example.com/v1'), true);
});
test('isAllowedImageEndpoint: http только для своей машины и домашней сети', () => {
    for (const u of ['http://localhost:7860', 'http://127.0.0.1:7860', 'http://[::1]:7860', 'http://192.168.1.5', 'http://10.0.0.2', 'http://172.16.0.1', 'http://172.31.255.1', 'http://pc.local']) {
        assert.equal(isAllowedImageEndpoint(u), true, u);
    }
    for (const u of ['http://example.com', 'http://172.32.0.1', 'http://8.8.8.8']) {
        assert.equal(isAllowedImageEndpoint(u), false, u);
    }
});
test('isAllowedImageEndpoint: чужой домен, похожий на локальный адрес, не проходит', () => {
    for (const u of ['http://127.0.0.1.evil.com', 'http://10.evil.com', 'http://192.168.1.1.evil.com', 'http://169.254.evil.com']) {
        assert.equal(isAllowedImageEndpoint(u), false, u);
    }
});
test('isAllowedImageEndpoint: другие схемы и мусор', () => {
    for (const u of ['ftp://localhost', 'file:///etc/passwd', 'javascript:alert(1)', '', null, 'не url']) {
        assert.equal(isAllowedImageEndpoint(u), false, String(u));
    }
});
