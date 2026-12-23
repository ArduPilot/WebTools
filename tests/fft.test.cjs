const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const FFTJS = require('../modules/fft.js/lib/fft.js');

test('the shared window FFT preserves DC, Nyquist, and the complex amplitude of an interior bin', () => {
    const context = vm.createContext({});
    for (const file of ['Array_Math.js', 'fft.js']) {
        vm.runInContext(readFileSync(join(__dirname, '..', 'Libraries', file), 'utf8'), context, {filename: file});
    }

    const size = 8;
    const signal = Array.from({length: size}, (_, i) => {
        const phase = 2 * Math.PI * i / size;
        return 5 + 2 * Math.cos(phase) + 3 * Math.sin(phase) + 4 * Math.cos(Math.PI * i);
    });
    const spectrum = context.run_fft({signal}, ['signal'], size, size, new Array(size).fill(1), new FFTJS(size));
    const [real, imaginary] = spectrum.signal[0];
    for (const [bin, re, im] of [[0, 5, 0], [1, 2, -3], [4, 4, 0]]) {
        assert.ok(Math.abs(real[bin] - re) < 1e-12, `real part of bin ${bin}`);
        assert.ok(Math.abs(imaginary[bin] - im) < 1e-12, `imaginary part of bin ${bin}`);
    }
});
