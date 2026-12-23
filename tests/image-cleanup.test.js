import test from 'node:test';
import assert from 'node:assert/strict';
import { groupUnusedImages } from '../lib/image-cleanup.js';

test('превью едет вместе со своей картинкой, одинокое — отдельно', () => {
    const a = 'user/images/NOVA/nova_1786036791365.jpeg', at = 'user/images/NOVA/nova_1786036791620_thumb.jpeg';
    const b = 'user/images/NOVA/nova_1798038619617.jpeg', bt = 'user/images/NOVA_thumbs/nova_1798038619677_thumb.jpeg';
    const lone = 'user/images/NOVA_thumbs/nova_1790000000000_thumb.jpeg';
    const items = groupUnusedImages([a, at, b, bt, lone]);
    assert.deepEqual(items.map(i => i.paths), [[b, bt], [lone], [a, at]]);
    assert.deepEqual(groupUnusedImages(['user/images/NOVA/my.png']), [{ src: 'user/images/NOVA/my.png', paths: ['user/images/NOVA/my.png'], time: 0 }]);
});
