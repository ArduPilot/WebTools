const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const FFTJS = require('../modules/fft.js/lib/fft.js');

const sampleRate = 64;
const frequency = 8;
const time = Array.from({length: 192}, (_, i) => i / sampleRate);
const TimeUS = time.map(t => t * 1e6);
const zero = time.map(() => 0);
const sine = amplitude => time.map(t => amplitude * Math.sin(2 * Math.PI * frequency * t));

function rateMessage(RDes) {
    return {TimeUS, RDes, R: zero, ROut: zero, AOut: zero};
}

function pidMessage(Tar) {
    return {TimeUS, Tar, Act: zero, Err: zero, P: zero, I: zero, D: zero, FF: zero};
}

function params(...Name) {
    const zeros = Name.map(() => 0);
    return {TimeUS: zeros, Name, Value: zeros};
}

const radians = degrees => degrees.map(value => value * Math.PI / 180);

async function loadReview(messages) {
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

    return {
        targetTraces: context.target_filter_plot.data,
        filtersVisible: () => elements.get('FilterPlotsSection').style.display !== 'none',
        selectAxis(axis) {
            const id = `type_${axis}`;
            assert.equal(elements.get(id).disabled, false, `${axis} should be available`);
            for (const [key, element] of elements) {
                if (key.startsWith('type_')) element.checked = key === id;
            }
            context.setup_axis();
        },
    };
}

function assertTargetPeaks([unfiltered, filtered], amplitude) {
    for (const [label, trace] of [['RATE target', unfiltered], ['PID target', filtered]]) {
        const peak = trace.y[trace.x.indexOf(frequency)];
        assert.ok(Math.abs(peak - amplitude) < 0.01, `${label}: expected ${amplitude} deg/s, got ${peak}`);
    }
}

test('Copter target spectra agree with the filters off when RATE is logged in degrees per second', async () => {
    // Both 4.6.3 and 4.7.3 log RATE in degrees per second and Copter PID targets in radians per second.
    const signal = sine(5);
    const review = await loadReview({
        VER: {FWS: ['ArduCopter'], BU: [2]},
        PARM: params('ATC_RAT_RLL_FLTT', 'ATC_RAT_RLL_NTF'),
        RATE: rateMessage(signal),
        PIDR: pidMessage(radians(signal)),
    });
    assertTargetPeaks(review.targetTraces, 5);
});

function quadPlaneMessages() {
    const vtolTarget = sine(5);
    return {
        VER: {FWS: ['ArduPlane'], BU: [3]},
        PARM: params('RLL_RATE_FLTT', 'Q_A_RAT_RLL_FLTT'),
        RATE: rateMessage(vtolTarget),
        PIQR: pidMessage(radians(vtolTarget)),
        PIDR: pidMessage(sine(20)),
    };
}

test('QuadPlane RATE and PIQR selections compare the VTOL target spectra', async () => {
    const review = await loadReview(quadPlaneMessages());
    for (const axis of ['RATE_R', 'PIQR']) {
        review.selectAxis(axis);
        assert.ok(review.filtersVisible(), `filter plots should be visible for ${axis}`);
        assertTargetPeaks(review.targetTraces, 5);
    }
});

test('fixed-wing PID and unpaired QuadPlane RATE selections do not show filter comparisons', async () => {
    const mixed = quadPlaneMessages();
    const review = await loadReview(mixed);
    review.selectAxis('PIDR');
    assert.equal(review.filtersVisible(), false, 'fixed-wing PID cannot be compared to VTOL RATE');

    delete mixed.PIQR;
    const missingVtolPid = await loadReview(mixed);
    missingVtolPid.selectAxis('RATE_R');
    assert.equal(missingVtolPid.filtersVisible(), false, 'RATE cannot fall back to the fixed-wing PID');
});
