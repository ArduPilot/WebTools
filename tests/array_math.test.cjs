const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const context = {};
vm.runInNewContext(fs.readFileSync('Libraries/Array_Math.js', 'utf8'), context);

test('linear_interp follows query order when timestamps move backwards', () => {
    const times = [0, 1, 2, 3];
    const values = [0, 10, 0, 20];
    const queries = [2.5, 0.5, 1.5, 1, -1, 4, 0.25];
    const result = context.linear_interp(values, times, queries);
    assert.deepEqual(Array.from(result), [10, 5, 5, 10, 0, 20, 2.5]);
});
