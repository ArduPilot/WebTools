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
const sine = (amplitude, times = time) => times.map(t => amplitude * Math.sin(2 * Math.PI * frequency * t));

function rateMessage(RDes, timeUs = TimeUS) {
    const zero = timeUs.map(() => 0);
    return {TimeUS: timeUs, RDes, R: zero, ROut: zero, AOut: zero};
}

function pidMessage(Tar, timeUs = TimeUS) {
    const zero = timeUs.map(() => 0);
    return {TimeUS: timeUs, Tar, Act: zero, Err: zero, P: zero, I: zero, D: zero, FF: zero};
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

    const elements = new Map([
        ['FFTWindow_size', {value: sampleRate}],
        ['Tar_ShowNotch', {disabled: true}],
        ['Err_ShowNotch', {disabled: true}],
    ]);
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
        filterLayouts: {target: context.target_filter_plot.layout, error: context.error_filter_plot.layout},
        filtersVisible: () => elements.get('FilterPlotsSection').style.display !== 'none',
        selectTimeRange(start, end) {
            elements.get('TimeStart').value = start;
            elements.get('TimeEnd').value = end;
            context.setup_axis();
        },
        showPSD() {
            context.amplitude_scale = context.fft_amplitude_scale(false, true);
            context.setup_axis();
        },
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

function copterMessages(signal, timeUs = TimeUS) {
    return {
        VER: {FWS: ['ArduCopter'], BU: [2]},
        PARM: params('ATC_RAT_RLL_FLTT', 'ATC_RAT_RLL_NTF'),
        RATE: rateMessage(signal, timeUs),
        PIDR: pidMessage(radians(signal), timeUs),
    };
}

test('Copter target spectra agree with the filters off when RATE is logged in degrees per second', async () => {
    // Both 4.6.3 and 4.7.3 log RATE in degrees per second and Copter PID targets in radians per second.
    const review = await loadReview(copterMessages(sine(5)));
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

// Two evenly sampled sections, separated by a gap so they become distinct log batches.
const slowTimes = Array.from({length: 258}, (_, i) => i / sampleRate);
const fastTimes = Array.from({length: 258}, (_, i) => 10 + i / (2 * sampleRate));
const timestamps = times => times.map(t => Math.round(t * 1e6));

test('filter spectra keep the same tone at its true frequency across logging rates', async () => {
    const times = [...slowTimes, ...fastTimes];
    const mixed = await loadReview(copterMessages(sine(5, times), timestamps(times)));
    for (const trace of mixed.targetTraces) {
        const peakFrequency = trace.x[trace.y.indexOf(Math.max(...trace.y))];
        assert.ok(Math.abs(peakFrequency - frequency) < 0.01, `expected a peak at ${frequency} Hz, got ${peakFrequency} Hz`);
        assert.ok(Math.abs(trace.x.at(-1) - sampleRate / 2) < 0.01, 'only frequencies below both Nyquist limits can be compared');
    }
    assertTargetPeaks(mixed.targetTraces, 5);

    const slow = await loadReview(copterMessages(sine(5, slowTimes), timestamps(slowTimes)));
    mixed.showPSD();
    slow.showPSD();
    const atTone = trace => trace.y[trace.x.indexOf(frequency)];
    // Both sections contribute the same number of windows. Doubling the bin width
    // halves the density at the peak, so the mean density is 3/4 of the slower section's.
    const expected = atTone(slow.targetTraces[0]) + 10 * Math.log10(0.75);
    assert.ok(Math.abs(atTone(mixed.targetTraces[0]) - expected) < 0.02, 'PSD must use each batch’s bin width');

    mixed.selectTimeRange(10.75, 11.25);
    assert.ok(Math.abs(mixed.targetTraces[0].x.at(-1) - sampleRate) < 0.01,
        'selecting just the faster batch should restore its full frequency range');
});

test('filter time selection still finds a transient after a different logging rate is added', async () => {
    const transient = sine(5, slowTimes).map((value, i) => slowTimes[i] < 1 ? value : 0);
    const reference = await loadReview(copterMessages(transient, timestamps(slowTimes)));
    const mixed = await loadReview(copterMessages([...transient, ...sine(0, fastTimes)], timestamps([...slowTimes, ...fastTimes])));
    reference.selectTimeRange(0.9, 1.1);
    mixed.selectTimeRange(0.9, 1.1);
    const peak = review => Math.max(...review.targetTraces[0].y);
    assert.ok(peak(reference) > 1, 'the selected interval includes the transient');
    assert.ok(Math.abs(peak(mixed) - peak(reference)) < 0.01, 'the later batch must not shift the selected windows');
});

test('target and error plots shade a 20 Hz band around an 80 Hz notch with Q=4', async () => {
    const times = Array.from({length: 192}, (_, i) => i / 256);
    const messages = copterMessages(sine(5, times), timestamps(times));
    const notch = {ATC_RAT_RLL_NTF: 1, ATC_RAT_RLL_NEF: 1, FILT1_NOTCH_FREQ: 80, FILT1_NOTCH_Q: 4, FILT1_NOTCH_ATT: 40};
    const Name = Object.keys(notch);
    messages.PARM = {TimeUS: Name.map(() => 0), Name, Value: Object.values(notch)};
    const review = await loadReview(messages);

    for (const [plot, {shapes}] of Object.entries(review.filterLayouts)) {
        const band = shapes.find(shape => shape.type === 'rect');
        const center = shapes.find(shape => shape.type === 'line');
        assert.deepEqual([band?.x0, band?.x1], [70, 90], `${plot} notch band`);
        assert.deepEqual([center?.x0, center?.x1], [80, 80], `${plot} notch center`);
    }
});
