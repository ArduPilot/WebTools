const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

function setup(samples, windowSize = 1024) {
    const times = Array.from({ length: samples + 1 }, (_, i) => i * 10000)
    const fields = { FFTWindow_size: String(windowSize), starttime: '0', endtime: String(samples / 100) }
    const alerts = []
    const context = vm.createContext({
        performance,
        document: { forms: {}, getElementById: id => ({ value: fields[id] }) },
        alert: message => alerts.push(message),
        mockLog: { get: (_, key) => key === 'TimeUS' ? times : times.map(() => 0) },
        FFTJS: class { createComplexArray() { return [] } },
    })
    for (const file of ['Libraries/Array_Math.js', 'Libraries/fft.js', 'AnalyticTune/AnalyticTune.js']) {
        // The test provides log data directly instead of loading the browser parser.
        const source = fs.readFileSync(file, 'utf8').replace(/^import\(.*JsDataflashParser.*$/m, '')
        vm.runInContext(source, context, { filename: file })
    }
    vm.runInContext('log = mockLog', context)
    context.update_PID_filters = () => {}
    return { context, alerts }
}

for (const samples of [0, 256, 512, 1023]) {
    test(`AnalyticTune warns when only ${samples} samples are selected for a 1024-point FFT`, () => {
        const { context, alerts } = setup(samples)
        context.run_fft = () => assert.fail('A partial window must not reach run_fft')
        context.calculate_freq_resp()
        assert.equal(alerts.length, 1)
        assert.ok(alerts[0].includes(`${samples} samples`))
        assert.match(alerts[0], /1024 samples/)
    })
}

for (const windowSize of [512, 1024]) {
    test(`AnalyticTune accepts exactly one ${windowSize}-sample FFT window`, () => {
        const { context, alerts } = setup(windowSize, windowSize)
        const reachedFFT = new Error('reached FFT')
        context.run_fft = (data, keys, size) => {
            assert.equal(data.PilotInput.length, windowSize)
            assert.equal(size, windowSize)
            throw reachedFFT
        }
        assert.throws(() => context.calculate_freq_resp(), err => err === reachedFFT)
        assert.equal(alerts.length, 0)
    })
}
