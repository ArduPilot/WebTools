// Generic Class to hold source for notch target
class NotchTarget {
    constructor(log, msg_name, key_name, name, mode_value) {
        this.name = name
        this.mode_value = mode_value
        this.data = []
        this.rotor_speeds = []

        // Don't always need log data (static notch)
        if (log == null) {
            return
        }

        if (!(msg_name in log.messageTypes)) {
            // Log message not found
            return
        }

        // Grab data from log
        this.data.time = TimeUS_to_seconds(log.get(msg_name, "TimeUS"))
        this.data.value = log.get(msg_name, key_name)
    }

    interpolate(instance, time) {
        if (!this.have_data()) {
            return
        }
        if (this.data.interpolated == null) {
            this.data.interpolated = []
        }
        this.data.interpolated[instance] = linear_interp(this.data.value, this.data.time, time)
    }

    get_target_freq(config) {
        if (!this.have_data(config) || (this.data.time == null)) {
            return
        }
        if (config.ref == 0) {
            return { freq:[config.freq, config.freq], time:[this.data.time[0], this.data.time[this.data.time.length-1]] }
        }
        const len = this.data.value.length
        var freq = new Array(len)
        for (let j=0;j<len;j++) {
            freq[j] = this.get_target_freq_index(config, j)
        }
        return { freq:freq, time:this.data.time }
    }

    get_interpolated_target_freq(instance, index, config) {
        if ((this.data.interpolated == null) || (this.data.interpolated[instance] == null) || (this.data.interpolated[instance].length == 0)) {
            return null
        }

        return [this.get_target(config, this.data.interpolated[instance][index])]
    }

    have_data(config) {
        return Object.keys(this.data).length > 0
    }

    no_data_error() {
        alert("No tracking data available for " + this.name + " notch")
    }

    get_mean_value(time, value) {
        // Find the start and end index
        const start_index = find_start_index(time)
        const end_index = find_end_index(time)

        // Take mean from start to end
        var mean = 0
        for (let j=start_index;j<end_index;j++) {
            mean += value[j]
        }
        mean /= (end_index - start_index)

        return mean
    }

    get_mean() {
        if (this.have_data()) {
            return this.get_mean_value(this.data.time, this.data.value)
        }
    }

    // Measured rotor speeds in RPM, or throttle in percent as a stand-in, worked out in the constructor of the sources
    // that have them
    get_rotor_speeds() {
        return this.rotor_speeds
    }

    // Prepare a logged rotor speed or throttle for use with linear_interp, which then gives NaN where it is not known.
    // Returns an empty array if there is no useful data.
    build_rotor_speed(name, unit, logged_time, logged_value, reject_glitches) {
        // Older speeds are stale, ESC_RPM_DATA_TIMEOUT_US in the firmware
        // https://github.com/ArduPilot/ardupilot/blob/master/libraries/AP_ESC_Telem/AP_ESC_Telem.h
        const max_gap = 1.0

        // Missing speeds are logged as NaN, sign is only direction
        const valid = []
        for (let i = 0; i < logged_value.length; i++) {
            if (Number.isFinite(logged_value[i])) {
                valid.push({ time: logged_time[i], value: Math.abs(logged_value[i]) })
            }
        }

        // Remove single sample telemetry glitches, one log has 0, 630933, 3233 RPM.
        // In flight a sample is never more than about twice the higher of the samples either side of it.
        const glitch_ratio = 4
        const samples = valid.filter((sample, i) => {
            const last = valid[i - 1]
            const next = valid[i + 1]
            if (!reject_glitches || (last == null) || (next == null) || ((sample.time - last.time) > max_gap) || ((next.time - sample.time) > max_gap)) {
                // Can't tell at the ends or next to a gap
                return true
            }
            return sample.value <= glitch_ratio * Math.max(last.value, next.value)
        })

        // A source that never turns is not set up, for example ESC telemetry RPM with no ESCs selected
        if (!samples.some((sample) => sample.value > 0)) {
            return []
        }

        // NaN before and after each continuous section. The last sample of a section is repeated just after it,
        // so that interpolating at exactly that time does not use the NaN.
        const time_step = 1e-6
        const len = samples.length
        const time = []
        const value = []
        for (let i = 0; i < len; i++) {
            const sample = samples[i]
            if ((i == 0) || ((sample.time - samples[i - 1].time) > max_gap)) {
                time.push(sample.time - time_step)
                value.push(NaN)
            }
            time.push(sample.time)
            value.push(sample.value)
            if ((i == len - 1) || ((samples[i + 1].time - sample.time) > max_gap)) {
                time.push(sample.time + time_step, sample.time + time_step * 2)
                value.push(sample.value, NaN)
            }
        }

        return [{ name, unit, time, value }]
    }

}
