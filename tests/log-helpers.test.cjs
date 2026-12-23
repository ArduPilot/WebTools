const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({});
const file = join(__dirname, '..', 'Libraries', 'LogHelpers.js');
vm.runInContext(readFileSync(file, 'utf8'), context, {filename: file});

function range(time, start, end) {
    return Array.from(context.get_time_range_indices(time, start, end));
}

test('time range includes the neighboring samples outside the selected bounds', () => {
    const time = new Float64Array([0, 1, 2, 2, 3, 3, 4, 5]);

    assert.deepEqual(range(time, 2, 3), [1, 6]);
    assert.deepEqual(range(time, 2.5, 3.5), [3, 6]);
});

test('time range clamps to available samples', () => {
    assert.deepEqual(range([1, 2, 3], 0, 4), [0, 2]);
    assert.deepEqual(range([1, 2, 3], -1, 0), [0, 0]);
    assert.deepEqual(range([1, 2, 3], 4, 5), [2, 2]);
    assert.deepEqual(range([1], 0, 2), [0, 0]);
    assert.deepEqual(range([], 0, 2), [0, 0]);
});

test('time range keeps each boundary independent, even with missing or out-of-order timestamps', () => {
    const time = [1, 5, NaN, 2, 6];

    assert.deepEqual(range(time, 3, 2), [3, 4]);
    assert.deepEqual(range(time, NaN, 2), [0, 4]);
    assert.deepEqual(range(time, 3, NaN), [3, 0]);
});
