// Rotor speeds used by the FilterReview Campbell plot, from made up ESC and RPM log messages
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.resolve(__dirname, '..')
const context = vm.createContext({ TimeUS_to_seconds: (time) => time.map((t) => t / 1e6) })
for (const file of ['Libraries/Array_Math.js', 'Libraries/LogHelpers.js', 'FilterReview/tracking/BaseClass.js', 'FilterReview/tracking/RPM.js', 'FilterReview/tracking/ESC.js', 'FilterReview/tracking/Throttle.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context)
}
const { ESCTarget, RPMTarget, ThrottleTarget, linear_interp } = vm.runInContext('({ ESCTarget, RPMTarget, ThrottleTarget, linear_interp })', context)

// Log of one message type, instances is the fields of each instance
function fake_log(msg, instances) {
    return {
        messageTypes: { [msg]: { instances } },
        get_instance: (name, inst, field) => instances[inst][field]
    }
}

// Ten samples a second from zero
function esc(rpm) {
    return { TimeUS: rpm.map((_, i) => i * 1e5), RPM: rpm }
}

function get_speeds(target) {
    const ret = {}
    for (const speed of target.get_rotor_speeds()) {
        ret[speed.name] = (time) => linear_interp(speed.value, speed.time, [time])[0]
    }
    return ret
}

function assert_near(actual, expected) {
    assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`)
}

test('ESC speeds are numbered from one and averaged', () => {
    const speeds = get_speeds(new ESCTarget(fake_log('ESC', { 0: esc([6000, 6000, 6000]), 2: esc([9000, 9000, 9000]) })))
    assert.deepEqual(Object.keys(speeds), ['ESC average', 'ESC 1', 'ESC 3'])
    assert_near(speeds['ESC 1'](0.15), 6000)
    assert_near(speeds['ESC 3'](0.15), 9000)
    assert_near(speeds['ESC average'](0.15), 7500)
})

test('the ESC average uses readings from the same time', () => {
    // Two ESCs logged together and ramping, a new reading must not be averaged with the old one from the other
    const speeds = get_speeds(new ESCTarget(fake_log('ESC', { 0: esc([6000, 9000, 12000]), 1: esc([6000, 9000, 12000]) })))
    for (const [time, rpm] of [[0, 6000], [0.1, 9000], [0.2, 12000], [0.15, 10500]]) {
        assert_near(speeds['ESC average'](time), rpm)
    }
})

test('an ESC with no RPM does not stop the average', () => {
    const speeds = get_speeds(new ESCTarget(fake_log('ESC', { 0: esc([6000, 7000, 8000]), 1: esc([NaN, NaN, NaN]), 2: esc([8000, 9000, 10000]) })))
    assert_near(speeds['ESC average'](0.1), 8000)
})

test('a single ESC has no average', () => {
    const speeds = get_speeds(new ESCTarget(fake_log('ESC', { 0: esc([6000, 6000]) })))
    assert.deepEqual(Object.keys(speeds), ['ESC 1'])
})

test('a single sample glitch is removed', () => {
    const speeds = get_speeds(new ESCTarget(fake_log('ESC', { 0: esc([1000, 1100, 1200, 1300, 630933, 1500, 1600, 1700, 1800]) })))
    for (const time of [0.15, 0.3, 0.35, 0.4, 0.45, 0.5, 0.65]) {
        assert_near(speeds['ESC 1'](time), 1000 + time * 1000)
    }
})

test('samples that are not glitches are not changed', () => {
    // Jitter, and the largest peak found in flight logs, about twice the samples either side
    const rpm = [5000, 5100, 4900, 5200, 4800, 9550, 22516, 11116, 5000]
    const speeds = get_speeds(new ESCTarget(fake_log('ESC', { 0: esc(rpm) })))
    rpm.forEach((value, i) => { assert_near(speeds['ESC 1'](i * 0.1), value) })
})

test('a glitch next to a gap is kept as it cannot be told apart', () => {
    const time = [0, 0.1, 0.2, 2, 2.1]
    const rpm = [1000, 1000, 50000, 1000, 1000]
    const speeds = get_speeds(new ESCTarget(fake_log('ESC', { 0: { TimeUS: time.map((t) => t * 1e6), RPM: rpm } })))
    assert_near(speeds['ESC 1'](0.2), 50000)
})

test('the first and last samples are used at exactly their time', () => {
    const speeds = get_speeds(new ESCTarget(fake_log('ESC', { 0: esc([6000, 7000, 8000]) })))
    assert_near(speeds['ESC 1'](0), 6000)
    assert_near(speeds['ESC 1'](0.2), 8000)
})

test('reverse rotation is a positive speed', () => {
    const speeds = get_speeds(new ESCTarget(fake_log('ESC', { 0: esc([-6000, -6000, -6000]) })))
    assert_near(speeds['ESC 1'](0.15), 6000)
})

test('speed is not known in a gap, or before and after the data', () => {
    const time = [1, 1.5, 2, 5, 5.5, 6]
    const rpm = [6000, 6000, 6000, 9000, 9000, 9000]
    const speeds = get_speeds(new ESCTarget(fake_log('ESC', { 0: { TimeUS: time.map((t) => t * 1e6), RPM: rpm } })))
    for (const unknown of [0, 2.1, 3.5, 4.9, 7]) {
        assert.ok(Number.isNaN(speeds['ESC 1'](unknown)), `speed at ${unknown}`)
    }
    assert_near(speeds['ESC 1'](1.75), 6000)
    assert_near(speeds['ESC 1'](5.25), 9000)
})

test('a short run of missing NaN samples is bridged', () => {
    const speeds = get_speeds(new ESCTarget(fake_log('ESC', { 0: esc([6000, 6000, NaN, NaN, 6000, 6000]) })))
    assert_near(speeds['ESC 1'](0.25), 6000)
})

test('unhealthy RPM sensor samples are not used', () => {
    const n = 40
    const log = fake_log('RPM', { 0: {
        TimeUS: Array.from({ length: n }, (_, i) => i * 1e5),
        RPM: new Array(n).fill(1500),
        H: Array.from({ length: n }, (_, i) => (i >= 10 && i < 30) ? 0 : 1)
    } })
    const speeds = get_speeds(new RPMTarget(log, 1, 2))
    assert_near(speeds['RPM1'](0.55), 1500)
    assert.ok(Number.isNaN(speeds['RPM1'](2)))
})

test('a healthy reverse reading from an RPM sensor is used', () => {
    const log = fake_log('RPM', { 0: { TimeUS: [0, 1e5, 2e5, 3e5], RPM: [-1500, -1500, -1500, -1500], H: [1, 1, 1, 1] } })
    assert_near(get_speeds(new RPMTarget(log, 1, 2))['RPM1'](0.15), 1500)
})

test('throttle is offered in percent with no glitch check', () => {
    const log = {
        messageTypes: { RATE: { expressions: ['TimeUS', 'AOut'] } },
        get: (msg, field) => ({ TimeUS: [0, 1e5, 2e5, 3e5], AOut: [0.1, 0.5, 0.1, 0.1] })[field]
    }
    const speeds = new ThrottleTarget(log).get_rotor_speeds()
    assert.equal(JSON.stringify(speeds.map((speed) => [speed.name, speed.unit])), JSON.stringify([['Throttle', '%']]))
    assert_near(linear_interp(speeds[0].value, speeds[0].time, [0.1])[0], 50)
})

test('sources that are missing or never turn are not offered', () => {
    const stopped = { TimeUS: [0, 1e5, 2e5], RPM: [0, 0, 0], H: [1, 1, 1] }
    assert.equal(new RPMTarget(fake_log('RPM', { 0: stopped }), 1, 2).get_rotor_speeds().length, 0)
    assert.equal(new RPMTarget(fake_log('RPM', { 0: stopped }), 2, 5).get_rotor_speeds().length, 0)
    assert.equal(new ESCTarget(fake_log('ESC', { 0: stopped })).get_rotor_speeds().length, 0)
    assert.equal(new ESCTarget(fake_log('GYR', {})).get_rotor_speeds().length, 0)
})
