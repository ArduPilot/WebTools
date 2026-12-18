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

test('PIDReview links directly to its notch analysis logging instructions', () => {
    const directory = join(__dirname, '..', 'PIDReview');
    const page = readFileSync(join(directory, 'index.html'), 'utf8');
    const readme = readFileSync(join(directory, 'Readme.md'), 'utf8');
    const anchor = 'logging-for-notch-analysis';

    assert.ok(page.includes(`/PIDReview/Readme.md#${anchor}"`), 'the page should link directly to the logging guide');
    const headings = Array.from(readme.matchAll(/^#{1,6} (.+)$/gm), ([, heading]) =>
        heading.trim().toLowerCase().replaceAll(' ', '-'));
    assert.ok(headings.includes(anchor), 'the link must resolve to a heading in the guide');
});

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

async function loadReview(messages, windowSize = sampleRate) {
    class ParsedLog {
        messageTypes = messages;
        processData() {}
        get(name, field) { return field === undefined ? messages[name] : messages[name][field]; }
    }

    const elements = new Map();
    function createElement() {
        return {
            style: {}, children: [],
            appendChild(child) { this.children.push(child); },
            replaceChildren(...children) { this.children = children; },
            setAttribute(name, value) {
                this[name] = value;
                if (name === 'id') elements.set(value, this);
            },
        };
    }
    const context = vm.createContext({
        FFTJS, ParsedLog, performance,
        Plotly: {redraw() {}, purge() {}, newPlot() {}},
        open_in_update() {},
        document: {
            createElement, createTextNode: text => text,
            getElementById(id) {
                if (!elements.has(id)) elements.set(id, createElement());
                return elements.get(id);
            },
        },
    });
    context.document.getElementById('FFTWindow_size').value = windowSize;
    for (const id of ['Tar_ShowLPF', 'Err_ShowLPF', 'Tar_ShowNotch', 'Err_ShowNotch']) {
        context.document.getElementById(id).disabled = true;
    }
    const read = path => readFileSync(join(__dirname, '..', path), 'utf8');
    for (const file of ['Libraries/Array_Math.js', 'Libraries/fft.js', 'Libraries/LogHelpers.js', 'Libraries/Plotly_helpers.js']) {
        vm.runInContext(read(file), context, {filename: file});
    }
    // Substitute the parser at the browser import boundary; use the real loading and spectral code.
    const file = 'PIDReview/PIDReview.js';
    const source = read(file).replace(/^const import_done = .*$/m,
        'const import_done = Promise.resolve(); DataflashParser = ParsedLog');
    vm.runInContext(source, context, {filename: file});
    for (const plot of [context.TimeInputs, context.TimeOutputs, context.fft_plot, context.step_plot, context.Spectrogram]) {
        plot.data = [];
        plot.layout = {};
    }
    context.flight_data.data = Array.from({length: 4}, () => ({}));
    for (const plot of [context.target_filter_plot, context.error_filter_plot]) {
        plot.data = [];
        plot.layout = {xaxis: {title: {}}, yaxis: {title: {}}};
    }
    context.frequency_scale = context.fft_frequency_scale(false, false);
    context.amplitude_scale = context.fft_amplitude_scale(false, false);
    context.link_plots = () => {};
    context.redraw = context.redraw_filter_plots;
    await context.load(new ArrayBuffer(0));

    return {
        targetTraces: context.target_filter_plot.data,
        errorTraces: context.error_filter_plot.data,
        filterLayouts: {target: context.target_filter_plot.layout, error: context.error_filter_plot.layout},
        filterInfo: plot => elements.get(plot === 'target' ? 'TargetFilterInfo' : 'ErrorFilterInfo').innerHTML,
        targetStatus: () => context.document.getElementById('TargetFilterStatus').textContent,
        filterVisible: plot => elements.get('FilterPlotsSection').style.display !== 'none' &&
            !elements.get(plot === 'target' ? 'TargetFilterSection' : 'ErrorFilterSection').hidden,
        toggleMarker(id) {
            const checkbox = elements.get(id);
            assert.equal(checkbox.disabled, false);
            checkbox.checked = !checkbox.checked;
            context.redraw();
        },
        recalculate(windowSize) {
            elements.get('FFTWindow_size').value = windowSize;
            context.clear_calculation();
            context.re_calc();
        },
        setTestVisible(testNumber, visible) {
            const checkbox = elements.get(`set_selection_${testNumber - 1}`);
            assert.ok(checkbox && !checkbox.disabled, `Test ${testNumber} should be selectable`);
            checkbox.checked = visible;
            context.update_hidden(checkbox);
        },
        selectTimeRange(start, end) {
            elements.get('TimeStart').value = start;
            elements.get('TimeEnd').value = end;
            context.redraw();
        },
        showPSD() {
            context.amplitude_scale = context.fft_amplitude_scale(false, true);
            context.redraw();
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
    assert.equal(review.filterVisible('target'), false);
    assert.equal(review.filterVisible('error'), false);
    assertTargetPeaks(review.targetTraces, 5);
});

test('Calculate shows filter spectra as soon as the window fits the log', async () => {
    const messages = copterMessages(sine(5));
    messages.PIDR.Err = messages.PIDR.Tar;
    const review = await loadReview(messages, 512);
    assert.equal(review.targetTraces.length + review.errorTraces.length, 0);

    review.recalculate(sampleRate);

    assertTargetPeaks(review.targetTraces, 5);
    assert.equal(review.errorTraces.length, 2);
    for (const trace of [...review.targetTraces, ...review.errorTraces]) {
        assert.equal(trace.x.length, 33);
        assert.ok(Math.abs(trace.y[trace.x.indexOf(frequency)] - 5) < 0.01);
    }
});

test('Calculate selects newly eligible tests and keeps existing choices', async () => {
    const runs = [time.slice(0, 96), time.map(t => t + 4), time.map(t => t + 8)];
    const messages = copterMessages(runs.flatMap((run, i) => sine(4 * (i + 1), run)), timestamps(runs.flat()));
    messages.PARM = {TimeUS: [0, 3.5e6, 7.5e6], Name: Array(3).fill('ATC_RAT_RLL_FLTT'), Value: [10, 20, 30]};
    const review = await loadReview(messages, 128);
    review.setTestVisible(3, false);

    review.recalculate(sampleRate);

    review.selectTimeRange(0, 2);
    assertTargetPeaks(review.targetTraces, 4);
    review.selectTimeRange(4, 7);
    assertTargetPeaks(review.targetTraces, 8);
    review.selectTimeRange(8, 11);
    assert.equal(review.targetTraces.length, 0, 'Test 3 should remain hidden');
});

test('target spectra exclude windows from intervals recorded by only one stream', async () => {
    const laterTimes = time.map(t => t + 4);
    const early = sine(4);
    const later = sine(12, laterTimes);

    for (const missingEarly of ['RATE', 'PIDR']) {
        const messages = copterMessages([...early, ...later], [...TimeUS, ...timestamps(laterTimes)]);
        messages[missingEarly] = missingEarly === 'RATE' ? rateMessage(later, timestamps(laterTimes)) :
            pidMessage(radians(later), timestamps(laterTimes));
        const review = await loadReview(messages);

        for (const axis of ['RATE_R', 'PIDR']) {
            review.selectAxis(axis);
            assertTargetPeaks(review.targetTraces, 12);
        }
    }
});

test('target spectra use the shared part of a partially logged batch', async () => {
    const messageTimes = [...time, ...time.map(t => t + time.length / sampleRate)];
    const mixedTarget = [...sine(20), ...sine(5)];
    const laterTimes = messageTimes.slice(time.length);
    const messages = copterMessages(mixedTarget, timestamps(messageTimes));
    messages.PIDR = pidMessage(radians(sine(5)), timestamps(laterTimes));

    const review = await loadReview(messages);
    assertTargetPeaks(review.targetTraces, 5);
});

test('paired target spectra use the same duration and frequency range at different logging rates', async () => {
    const pidTimes = Array.from({length: time.length * 2}, (_, i) => 0.0002 + i / (sampleRate * 2));
    const messages = copterMessages(sine(12));
    messages.PIDR = pidMessage(radians(sine(5, pidTimes)), timestamps(pidTimes));

    const review = await loadReview(messages);
    const [raw, filtered] = review.targetTraces;
    const peak = trace => trace.y[trace.x.indexOf(frequency)];
    assert.deepEqual(Array.from(filtered.x), Array.from(raw.x));
    assert.equal(raw.x.at(-1), sampleRate / 2);
    assert.ok(Math.abs(peak(raw) - 12) < 0.01);
    assert.ok(Math.abs(peak(filtered) - 5) < 0.01);

    review.showPSD();
    const [rawPSD, filteredPSD] = review.targetTraces;
    assert.ok(Math.abs(peak(filteredPSD) - peak(rawPSD) - 20 * Math.log10(5 / 12)) < 0.1,
        'different logging rates should not add a PSD offset to the measured attenuation');
});

test('a 64-sample RATE window matches 96 PID samples without a padding gain or PSD offset', async () => {
    const fast = Array.from({length: 288}, (_, i) => i / 96);
    const tone = times => times.map(t => 5 * Math.sin(2 * Math.PI * 12 * t));
    const messages = copterMessages(tone(time));
    messages.PIDR = pidMessage(radians(tone(fast)), timestamps(fast));
    const review = await loadReview(messages);
    const peak = trace => trace.y[trace.x.indexOf(12)];
    for (const trace of review.targetTraces) {
        assert.equal(trace.x.at(-1), 32);
        assert.ok(Math.abs(peak(trace) - 5) < 0.01);
    }
    review.showPSD();
    const [raw, filtered] = review.targetTraces;
    assert.ok(Math.abs(peak(raw) - peak(filtered)) < 0.1);
});

test('disjoint RATE and PID intervals do not appear as a filter comparison', async () => {
    const messages = copterMessages(sine(4));
    const laterTimes = time.map(t => t + 4);
    messages.PIDR = pidMessage(radians(sine(12, laterTimes)), timestamps(laterTimes));
    const review = await loadReview(messages);

    assert.equal(review.targetTraces.length, 0);
    assert.match(review.targetStatus(), /no shared/i);

    review.selectTimeRange(4, 7);
    assert.equal(review.targetTraces.length, 1);
    const [filtered] = review.targetTraces;
    assert.match(filtered.name, /Filtered target/);
    assert.ok(Math.abs(filtered.y[filtered.x.indexOf(frequency)] - 12) < 0.01);
    assert.match(review.targetStatus(), /only PID/i);
});

test('mixed-rate target windows warn about apparent attenuation from aliasing', async () => {
    const slow = time.map(t => t + 4);
    const fast = Array.from({length: 2 * slow.length}, (_, i) => 4 + i / (2 * sampleRate));
    const tone = times => times.map(t => 5 * Math.cos(2 * Math.PI * 40 * t));
    const messages = copterMessages([...sine(5), ...tone(slow)], timestamps([...time, ...slow]));
    messages.PIDR = pidMessage(radians([...sine(5), ...tone(fast)]), timestamps([...time, ...fast]));
    const review = await loadReview(messages);

    review.selectTimeRange(0, 3);
    assert.equal(review.targetStatus(), '');
    assertTargetPeaks(review.targetTraces, 5);

    review.selectTimeRange(4, 7);
    const [raw, filtered] = review.targetTraces;
    const alias = sampleRate - 40;
    assert.ok(raw.y[raw.x.indexOf(alias)] > 4.99);
    assert.ok(filtered.y[filtered.x.indexOf(alias)] < 0.001);
    assert.match(review.targetStatus(), /different logging rates.*aliasing.*do not use.*attenuation/i);
});

function quadPlaneMessages() {
    const vtolTarget = sine(5);
    return {
        VER: {FWS: ['ArduPlane'], BU: [3]},
        PARM: {TimeUS: [0, 0], Name: ['RLL_RATE_FLTT', 'Q_A_RAT_RLL_FLTT'], Value: [10, 10]},
        RATE: rateMessage(vtolTarget),
        PIQR: pidMessage(radians(vtolTarget)),
        PIDR: pidMessage(sine(20)),
    };
}

test('QuadPlane RATE and PIQR selections compare the VTOL target spectra', async () => {
    const review = await loadReview(quadPlaneMessages());
    for (const axis of ['RATE_R', 'PIQR']) {
        review.selectAxis(axis);
        assert.ok(review.filterVisible('target'), `target filters should be visible for ${axis}`);
        assert.equal(review.filterVisible('error'), false);
        assertTargetPeaks(review.targetTraces, 5);
    }
});

test('fixed-wing PID and unpaired QuadPlane RATE selections do not show filter comparisons', async () => {
    const mixed = quadPlaneMessages();
    const review = await loadReview(mixed);
    review.selectAxis('PIDR');
    assert.equal(review.filterVisible('target'), false, 'fixed-wing PID cannot be compared to VTOL RATE');

    delete mixed.PIQR;
    const missingVtolPid = await loadReview(mixed);
    missingVtolPid.selectAxis('RATE_R');
    assert.equal(missingVtolPid.filterVisible('target'), false, 'RATE cannot fall back to the fixed-wing PID');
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

for (const [firstRate, secondRate] of [[sampleRate, 2 * sampleRate], [2 * sampleRate, sampleRate]]) {
    test(`filter spectra preserve the tone through a continuous ${firstRate} to ${secondRate} Hz logging rate change`, async () => {
        const first = Array.from({length: 258}, (_, i) => i / firstRate);
        const second = first.map((_, i) => first.at(-1) + (i + 1) / secondRate);
        const times = [...first, ...second];
        const messages = copterMessages(sine(5, times), timestamps(times));
        messages.PIDR.Err = messages.PIDR.Tar;
        const review = await loadReview(messages);

        function assertSpectra(rate) {
            for (const trace of [...review.targetTraces, ...review.errorTraces]) {
                const peak = Math.max(...trace.y);
                const peakFrequency = trace.x[trace.y.indexOf(peak)];
                assert.ok(Math.abs(peakFrequency - frequency) < 0.01, `expected a peak at ${frequency} Hz, got ${peakFrequency} Hz`);
                assert.ok(Math.abs(peak - 5) < 0.01, `expected 5 deg/s at the peak, got ${peak}`);
                assert.ok(Math.abs(trace.x.at(-1) - rate / 2) < 0.01, `expected Nyquist limit at ${rate / 2} Hz`);
                assert.ok(Math.abs(trace.x[1] - rate / sampleRate) < 0.01, 'expected frequency bins at the selected rate');
            }
        }

        assertSpectra(sampleRate);
        review.selectTimeRange(first[0], first.at(-1));
        assertSpectra(firstRate);
        review.selectTimeRange(second[0], second.at(-1));
        assertSpectra(secondRate);
    });
}

test('a brief change in sample spacing does not interrupt the filter spectra', async () => {
    const times = slowTimes.map((t, i) => t + (i === 64 ? 0.8 / sampleRate : 0));
    const review = await loadReview(copterMessages(sine(5, times), timestamps(times)));

    // This window spans the late sample and the short interval that follows it.
    review.selectTimeRange(1, 1.02);
    assertTargetPeaks(review.targetTraces, 5);
});

test('one dropped sample does not split a batch into two unusable pieces', async () => {
    const times = time.filter((_, i) => i !== 96);
    const review = await loadReview(copterMessages(sine(5, times), timestamps(times)), 128);
    assert.equal(review.targetTraces.length, 2);
    for (const trace of review.targetTraces) {
        assert.equal(trace.x.length, 65);
        const peak = trace.x[trace.y.indexOf(Math.max(...trace.y))];
        assert.ok(Math.abs(peak - frequency) < 0.1);
    }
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
        assert.equal(band.name, 'Notch bandwidth');
        assert.equal(band.showlegend, true);
        assert.match(band.fillcolor, /^rgba\(220,80,0,/);
        assert.deepEqual([center?.x0, center?.x1], [80, 80], `${plot} notch center`);
    }
});

for (const [q, attenuation] of [[0, 40], [0.5, 40], [2, 0]]) {
    test(`target and error plots omit rejected notch bands (Q=${q}, attenuation=${attenuation})`, async () => {
        const review = await loadReview(twoFilterTests({
            ATC_RAT_RLL_NTF: 1, ATC_RAT_RLL_NEF: 1,
            FILT1_NOTCH_FREQ: 16, FILT1_NOTCH_Q: 2, FILT1_NOTCH_ATT: 40,
        }, {FILT1_NOTCH_FREQ: 24, FILT1_NOTCH_Q: q, FILT1_NOTCH_ATT: attenuation}));

        // The valid test still shows its band alongside the rejected notch.
        for (const plot of ['target', 'error']) {
            const bands = review.filterLayouts[plot].shapes.filter(shape => shape.type === 'rect');
            assert.deepEqual(Array.from(bands, shape => [shape.x0, shape.x1]), [[12, 20]]);
            assert.deepEqual(filterLines(review, plot), [16]);
        }

        review.selectTimeRange(4, 7);
        for (const plot of ['target', 'error']) {
            assert.equal(review.filterLayouts[plot].shapes.length, 0);
            const info = review.filterInfo(plot);
            assert.ok(info.includes('FILT1_NOTCH_FREQ = 24.0 Hz'));
            assert.ok(info.includes(`FILT1_NOTCH_Q = ${q.toFixed(2)}`));
            assert.ok(info.includes(`FILT1_NOTCH_ATT = ${attenuation.toFixed(1)} dB`));
        }
        assertTargetPeaks(review.targetTraces, 12);
    });
}

function twoFilterTests(initial, later) {
    const run = Array.from({length: 193}, (_, i) => i / sampleRate);
    const times = [...run, ...run.map(t => t + 4)];
    const messages = copterMessages([...sine(4, run), ...sine(12, run)], timestamps(times));
    messages.PIDR.Err = messages.PIDR.Tar;
    const changes = [...Object.entries(initial).map(([name, value]) => [0, name, value]),
                     ...Object.entries(later).map(([name, value]) => [3.5e6, name, value])];
    messages.PARM = {
        TimeUS: changes.map(([timestamp]) => timestamp),
        Name: changes.map(([, name]) => name),
        Value: changes.map(([, , value]) => value),
    };
    return messages;
}

function filterLines(review, plot) {
    return Array.from(review.filterLayouts[plot].shapes.filter(shape => shape.type === 'line'), shape => shape.x0);
}

test('each plot requires a configured filter in the tests contributing to its spectrum', async () => {
    const review = await loadReview(twoFilterTests({
        ATC_RAT_RLL_FLTT: 10, ATC_RAT_RLL_FLTE: 0, ATC_RAT_RLL_NEF: 0, FILT1_NOTCH_FREQ: 16,
    }, {ATC_RAT_RLL_FLTT: 0, ATC_RAT_RLL_NEF: 1}));

    for (const axis of ['PIDR', 'RATE_R']) {
        review.selectAxis(axis);
        review.selectTimeRange(0, 7);
        assert.equal(review.filterVisible('target'), true);
        assert.equal(review.filterVisible('error'), true);
        review.setTestVisible(2, false);
        assert.equal(review.filterVisible('target'), true);
        assert.equal(review.filterVisible('error'), false);
        review.toggleMarker('Tar_ShowLPF');
        assert.deepEqual(filterLines(review, 'target'), []);
        assert.equal(review.filterVisible('target'), true, 'hiding the marker should leave the plot visible');
        review.setTestVisible(2, true);
        review.selectTimeRange(4, 7);
        assert.equal(review.filterVisible('target'), false);
        assert.equal(review.filterVisible('error'), true);
        assert.deepEqual(filterLines(review, 'error'), [16]);
    }
});

test('a notch enabled during the log does not appear on earlier spectra', async () => {
    const review = await loadReview(twoFilterTests({
        ATC_RAT_RLL_NTF: 1, ATC_RAT_RLL_NEF: 1, FILT1_TYPE: 0,
    }, {FILT1_TYPE: 1, FILT1_NOTCH_FREQ: 16, FILT1_NOTCH_Q: 2, FILT1_NOTCH_ATT: 40}));

    for (const axis of ['PIDR', 'RATE_R']) {
        review.selectAxis(axis);
        review.selectTimeRange(0, 3);
        assertTargetPeaks(review.targetTraces, 4);
        for (const plot of ['target', 'error']) {
            assert.equal(review.filterVisible(plot), false);
            assert.equal(review.filterLayouts[plot].shapes.length, 0);
            assert.match(review.filterInfo(plot), /FILT1_TYPE = 0.*no notch configured/i);
            assert.doesNotMatch(review.filterInfo(plot), /16\.0 Hz/);
        }

        review.selectTimeRange(4, 7);
        assertTargetPeaks(review.targetTraces, 12);
        for (const plot of ['target', 'error']) {
            assert.equal(review.filterVisible(plot), true);
            assert.deepEqual(filterLines(review, plot), [16]);
            assert.match(review.filterInfo(plot), /FILT1_NOTCH_FREQ = 16\.0 Hz/);
        }
    }
});

test('without a slot type, the first runtime notch frequency applies only to later windows', async () => {
    const review = await loadReview(twoFilterTests({ATC_RAT_RLL_NTF: 1}, {FILT1_NOTCH_FREQ: 16}));
    review.selectTimeRange(0, 3);
    assert.deepEqual(filterLines(review, 'target'), []);
    assert.match(review.filterInfo('target'), /notch frequency was not logged/i);
    review.selectTimeRange(4, 7);
    assert.deepEqual(filterLines(review, 'target'), [16]);
});

test('late startup snapshot values still describe the first notch windows', async () => {
    const messages = twoFilterTests({ATC_RAT_RLL_NTF: 1, FILT1_TYPE: 1}, {FILT1_NOTCH_FREQ: 16});
    // ArduPilot can interleave startup PARM records (with finite defaults) and data packets.
    messages.PARM.TimeUS[2] = 0.75e6;
    messages.PARM.Default = [0, 0, 0];
    const review = await loadReview(messages);
    review.selectTimeRange(0, 0.5);
    assert.deepEqual(filterLines(review, 'target'), [16]);
    assertTargetPeaks(review.targetTraces, 4);
});

test('a time range inside a log gap clears both filter plots and their settings', async () => {
    const review = await loadReview(twoFilterTests({
        ATC_RAT_RLL_FLTT: 10, ATC_RAT_RLL_FLTE: 11,
    }, {ATC_RAT_RLL_FLTT: 20, ATC_RAT_RLL_FLTE: 21}));

    // The first batch ends at 3 s, and the next starts at 4 s.
    review.selectTimeRange(3.2, 3.4);
    for (const [plot, traces] of [['target', review.targetTraces], ['error', review.errorTraces]]) {
        assert.equal(traces.length, 0, `${plot} spectrum must not include windows outside the range`);
        assert.equal(review.filterVisible(plot), false);
    }
    for (const plot of ['target', 'error']) {
        assert.equal(review.filterLayouts[plot].shapes.length, 0, `${plot} filter markers`);
        assert.equal(review.filterInfo(plot), '', `${plot} filter settings`);
    }
});

test('filter annotations describe only tests with windows in the selected time range', async () => {
    const review = await loadReview(twoFilterTests({
        ATC_RAT_RLL_FLTT: 10, ATC_RAT_RLL_FLTE: 11, ATC_RAT_RLL_NTF: 1, ATC_RAT_RLL_NEF: 1,
        FILT1_NOTCH_FREQ: 16, FILT1_NOTCH_Q: 2, FILT2_NOTCH_FREQ: 24, FILT2_NOTCH_Q: 4,
    }, {ATC_RAT_RLL_FLTT: 20, ATC_RAT_RLL_FLTE: 21, ATC_RAT_RLL_NTF: 2, ATC_RAT_RLL_NEF: 2}));

    // Select only the last FFT window in Test 1, whose center is exactly at the start.
    review.selectTimeRange(2.5, 4);
    assert.deepEqual(filterLines(review, 'target'), [10, 16]);
    assert.deepEqual(filterLines(review, 'error'), [11, 16]);
    for (const plot of ['target', 'error']) {
        const bands = review.filterLayouts[plot].shapes.filter(shape => shape.type === 'rect');
        assert.deepEqual(Array.from(bands, shape => [shape.x0, shape.x1]), [[12, 20]]);
        assert.match(review.filterInfo(plot), /FILT1_NOTCH_FREQ = 16\.0 Hz/);
        assert.doesNotMatch(review.filterInfo(plot), /FILT2/);
    }
    assertTargetPeaks(review.targetTraces, 4);
    for (const trace of review.errorTraces) {
        assert.ok(Math.abs(trace.y[trace.x.indexOf(frequency)] - 4) < 0.01);
    }

    // Select only the first FFT window in Test 2, whose center is exactly at the end.
    review.selectTimeRange(4, 4.5);
    assert.deepEqual(filterLines(review, 'target'), [20, 24]);
    assert.deepEqual(filterLines(review, 'error'), [21, 24]);
    assertTargetPeaks(review.targetTraces, 12);
    for (const trace of review.errorTraces) {
        assert.ok(Math.abs(trace.y[trace.x.indexOf(frequency)] - 12) < 0.01);
    }
});

test('PID and RATE test checkboxes update both filter spectra, markers and details', async () => {
    const review = await loadReview(twoFilterTests({
        ATC_RAT_RLL_FLTT: 10, ATC_RAT_RLL_FLTE: 11, ATC_RAT_RLL_NTF: 1, ATC_RAT_RLL_NEF: 1,
        FILT1_NOTCH_FREQ: 16, FILT1_NOTCH_Q: 2, FILT2_NOTCH_FREQ: 24, FILT2_NOTCH_Q: 4,
    }, {ATC_RAT_RLL_FLTT: 20, ATC_RAT_RLL_FLTE: 21, ATC_RAT_RLL_NTF: 2, ATC_RAT_RLL_NEF: 2}));

    for (const axis of ['PIDR', 'RATE_R']) {
        review.selectAxis(axis);
        for (const traces of [review.targetTraces, review.errorTraces]) {
            assert.equal(traces.length, 4);
            for (const [index, amplitude] of [4, 12].entries()) {
                const pair = traces.slice(2 * index, 2 * index + 2);
                assertTargetPeaks(pair, amplitude);
                for (const trace of pair) {
                    assert.ok(trace.name.startsWith(`Test ${index + 1} · `));
                    assert.equal(trace.meta, trace.name);
                }
                assert.equal(pair[0].line.color, pair[1].line.color);
                assert.notEqual(pair[0].line.dash, pair[1].line.dash);
            }
            assert.notEqual(traces[0].line.color, traces[2].line.color);
        }
        review.setTestVisible(2, false);

        assertTargetPeaks(review.targetTraces, 4);
        for (const trace of review.errorTraces) {
            assert.ok(Math.abs(trace.y[trace.x.indexOf(frequency)] - 4) < 0.01, `${axis} error spectrum`);
        }
        assert.deepEqual(filterLines(review, 'target'), [10, 16]);
        assert.deepEqual(filterLines(review, 'error'), [11, 16]);
        for (const plot of ['target', 'error']) {
            assert.match(review.filterInfo(plot), /FILT1_NOTCH_FREQ = 16\.0 Hz/);
            assert.doesNotMatch(review.filterInfo(plot), /FILT2/);
        }

        review.setTestVisible(1, false);
        assert.equal(review.targetTraces.length + review.errorTraces.length, 0);
        for (const plot of ['target', 'error']) {
            assert.equal(review.filterLayouts[plot].shapes.length, 0);
            assert.equal(review.filterInfo(plot), '');
        }

        review.setTestVisible(2, true);
        assert.equal(review.targetTraces.length, 2);
        assert.match(review.targetTraces[0].name, /^Test 2 /);
        assertTargetPeaks(review.targetTraces, 12);
        assert.deepEqual(filterLines(review, 'target'), [20, 24]);
        assert.deepEqual(filterLines(review, 'error'), [21, 24]);
    }
});

test('existing tests show the notch settings logged for each interval', async () => {
    const review = await loadReview(twoFilterTests({
        ATC_RAT_RLL_FLTT: 10, ATC_RAT_RLL_NTF: 1, ATC_RAT_RLL_NEF: 1,
        FILT1_NOTCH_FREQ: 16, FILT1_NOTCH_Q: 2, FILT1_NOTCH_ATT: 20,
    }, {ATC_RAT_RLL_FLTT: 20, FILT1_NOTCH_FREQ: 24, FILT1_NOTCH_Q: 4, FILT1_NOTCH_ATT: 40}));

    assert.deepEqual(filterLines(review, 'target'), [10, 20, 16, 24]);
    assert.deepEqual(filterLines(review, 'error'), [16, 24]);
    for (const [hidden, freq, q, attenuation, band] of [[2, 16, 2, 20, [12, 20]], [1, 24, 4, 40, [21, 27]]]) {
        review.setTestVisible(hidden === 1 ? 2 : 1, true);
        review.setTestVisible(hidden, false);
        for (const plot of ['target', 'error']) {
            const rect = review.filterLayouts[plot].shapes.find(shape => shape.type === 'rect');
            assert.deepEqual([rect?.x0, rect?.x1], band);
            const info = review.filterInfo(plot);
            assert.ok(info.includes(`FILT1_NOTCH_FREQ = ${freq}.0 Hz`));
            assert.ok(info.includes(`FILT1_NOTCH_Q = ${q}.00`));
            assert.ok(info.includes(`FILT1_NOTCH_ATT = ${attenuation}.0 dB`));
        }
    }
});

test('changing Q on the same notch slot creates a new test and preserves both bandwidths', async () => {
    const review = await loadReview(twoFilterTests({
        ATC_RAT_RLL_NTF: 1, FILT1_NOTCH_FREQ: 16, FILT1_NOTCH_Q: 2,
    }, {FILT1_NOTCH_Q: 4}));

    review.setTestVisible(2, false);
    assertTargetPeaks(review.targetTraces, 4);
    assert.match(review.filterInfo('target'), /FILT1_NOTCH_Q = 2\.00/);
    review.setTestVisible(2, true);
    const bands = review.filterLayouts.target.shapes.filter(shape => shape.type === 'rect');
    assert.deepEqual(Array.from(bands, shape => [shape.x0, shape.x1]), [[12, 20], [14, 18]]);
    assert.equal(bands.filter(band => band.showlegend).length, 1);
});

for (const [field, value, displayed] of [['NOTCH_Q', 4, '4.00'], ['NOTCH_ATT', 30, '30.0 dB']]) {
    test(`a ${field} edit alone is presented as logged configuration, not a verified active notch`, async () => {
        const review = await loadReview(twoFilterTests({
            ATC_RAT_RLL_NTF: 1, ATC_RAT_RLL_NEF: 1,
            FILT1_TYPE: 1, FILT1_NOTCH_FREQ: 16, FILT1_NOTCH_Q: 2, FILT1_NOTCH_ATT: 40,
        }, {[`FILT1_${field}`]: value}));
        review.selectTimeRange(4, 7);
        for (const plot of ['target', 'error']) {
            const info = review.filterInfo(plot);
            assert.ok(info.includes(`FILT1_${field} = ${displayed}`));
            assert.match(info, /logged notch configuration/i);
            assert.match(info, /Q or attenuation.*previous coefficients.*center frequency or controller sample rate/i);
        }
    });
}

test('a RATE test keeps its own windows when its paired PID skips that interval', async () => {
    const run = (start, count) => Array.from({length: count}, (_, i) => start + i / sampleRate);
    const first = run(0, 193);
    const retune = run(4, 16);
    const middle = run(4.25, 64);
    const last = run(5.25, 193);
    const messages = copterMessages([...sine(4, first), ...sine(12, last)], timestamps([...first, ...last]));
    messages.RATE = rateMessage([...sine(4, first), ...sine(200, retune), ...sine(8, middle), ...sine(12, last)],
        timestamps([...first, ...retune, ...middle, ...last]));
    messages.PARM = {
        TimeUS: [0, 0, 0, 0, 3.5e6, 4.25e6, 5.25e6],
        Name: ['ATC_RAT_RLL_NTF', 'FILT1_NOTCH_FREQ', 'FILT1_NOTCH_Q', 'FILT1_NOTCH_ATT',
               'FILT1_NOTCH_Q', 'FILT1_NOTCH_ATT', 'FILT1_NOTCH_Q'],
        Value: [1, 16, 2, 20, 4, 40, 8],
    };
    const review = await loadReview(messages);
    review.selectAxis('RATE_R');
    // The unpaired test keeps its own RATE trace even while the other two have paired data.
    assert.equal(review.targetTraces.length, 5);
    assert.match(review.targetTraces[2].name, /^Test 2 · Unfiltered target/);
    assert.match(review.targetStatus(), /^Test 2: Only RATE/);
    assert.doesNotMatch(review.filterInfo('target'), /Test 2/);
    assert.equal(review.errorTraces.length, 4);
    review.setTestVisible(1, false);
    review.setTestVisible(3, false);

    assert.equal(review.targetTraces.length, 1);
    const [raw] = review.targetTraces;
    const peak = raw.y[raw.x.indexOf(frequency)];
    assert.ok(Math.abs(peak - 8) < 0.01, `expected only the middle RATE test, got ${peak} deg/s`);
    assert.equal(review.errorTraces.length, 0);
    assert.equal(review.filterVisible('target'), true);
    assert.match(review.targetStatus(), /only RATE/i);
    assert.deepEqual(filterLines(review, 'target'), []);

    review.setTestVisible(3, true);
    review.setTestVisible(2, false);
    assertTargetPeaks(review.targetTraces, 12);
    assert.equal(review.targetStatus(), '');
    assert.match(review.filterInfo('target'), /FILT1_NOTCH_Q = 8\.00/);
});
