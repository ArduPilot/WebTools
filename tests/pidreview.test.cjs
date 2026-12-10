const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const FFTJS = require('../modules/fft.js/lib/fft.js');

test('Copter target spectra agree with the filters off when RATE is logged in degrees per second', async () => {
    const sampleRate = 64;
    const frequency = 8;
    const amplitude = 5;
    const time = Array.from({length: 192}, (_, i) => i / sampleRate);
    const TimeUS = time.map(t => t * 1e6);
    const degreesPerSecond = time.map(t => amplitude * Math.sin(2 * Math.PI * frequency * t));
    const radiansPerSecond = degreesPerSecond.map(value => value * Math.PI / 180);
    const zero = time.map(() => 0);

    // The 4.6.3 and 4.7.3 log writers record the same signal in these two units.
    const messages = {
        VER: {FWS: ['ArduCopter'], BU: [2]},
        PARM: {TimeUS: [0, 0], Name: ['ATC_RAT_RLL_FLTT', 'ATC_RAT_RLL_NTF'], Value: [0, 0]},
        RATE: {TimeUS, RDes: degreesPerSecond, R: zero, ROut: zero, AOut: zero},
        PIDR: {TimeUS, Tar: radiansPerSecond, Act: zero, Err: zero, P: zero, I: zero, D: zero, FF: zero},
    };
    class ParsedLog {
        messageTypes = messages;
        processData() {}
        get(name, field) { return field === undefined ? messages[name] : messages[name][field]; }
    }

    const elements = new Map([['FFTWindow_size', {value: sampleRate}]]);
    const context = vm.createContext({
        FFTJS, ParsedLog, performance,
        Plotly: {redraw() {}},
        open_in_update() {},
        document: {getElementById(id) {
            if (!elements.has(id)) elements.set(id, {style: {}, replaceChildren() {}});
            return elements.get(id);
        }},
    });
    const read = path => readFileSync(join(__dirname, '..', path), 'utf8');
    for (const file of ['Libraries/Array_Math.js', 'Libraries/fft.js', 'Libraries/LogHelpers.js']) {
        vm.runInContext(read(file), context, {filename: file});
    }
    // Substitute the parser at the browser import boundary; use the real loading and spectral code.
    const file = 'PIDReview/PIDReview.js';
    const source = read(file).replace(/^const import_done = .*$/m,
        'const import_done = Promise.resolve(); DataflashParser = ParsedLog');
    vm.runInContext(source, context, {filename: file});
    for (const plot of [context.TimeInputs, context.TimeOutputs, context.fft_plot, context.step_plot, context.Spectrogram]) {
        plot.data = [];
    }
    context.flight_data.data = Array.from({length: 4}, () => ({}));
    for (const plot of [context.target_filter_plot, context.error_filter_plot]) {
        plot.data = [{}, {}];
        plot.layout = {xaxis: {title: {}}, yaxis: {title: {}}};
    }
    context.frequency_scale = context.fft_frequency_scale(false, false);
    context.amplitude_scale = context.fft_amplitude_scale(false, false);
    context.setup_axis = context.redraw_filter_plots;
    await context.load(new ArrayBuffer(0));

    const [unfiltered, filtered] = context.target_filter_plot.data;
    for (const [label, trace] of [['RATE target', unfiltered], ['PID target', filtered]]) {
        const peak = trace.y[trace.x.indexOf(frequency)];
        assert.ok(Math.abs(peak - amplitude) < 0.01, `${label}: expected ${amplitude} deg/s, got ${peak}`);
    }
});
