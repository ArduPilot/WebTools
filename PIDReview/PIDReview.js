// A js tool for plotting ArduPilot PID log data

var DataflashParser
const import_done = import('../modules/JsDataflashParser/parser.js').then((mod) => { DataflashParser = mod.default });

// Keys in data object to run FFT of
const fft_keys = ["Tar", "Act", "Err", "P", "I", "D", "FF", "DFF", "Out"]

function run_batch_fft(data_set) {

    // Window size from user
    const window_size = parseInt(document.getElementById("FFTWindow_size").value)
    if (!Number.isInteger(Math.log2(window_size))) {
        alert('Window size must be a power of two')
        throw new Error()
    }

    const num_sets = data_set.length

    // Hard code 50% overlap
    const window_overlap = 0.5
    const window_spacing = Math.round(window_size * (1 - window_overlap))

    // Get windowing function and correction factors for use later when plotting
    const windowing_function = hanning(window_size)
    const window_correction = window_correction_factors(windowing_function)

    // FFT library
    const fft = new FFTJS(window_size);

    // Calculate average sample time
    var sample_rate_sum = 0
    var sample_rate_count = 0
    for (let j=0; j<num_sets; j++) {
        if (data_set[j] == null) {
            continue
        }
        const num_batch = data_set[j].length
        for (let i=0;i<num_batch;i++) {
            if (data_set[j][i][fft_keys[0]].length < window_size) {
                // Log section is too short, skip
                continue
            }
            sample_rate_count++
            sample_rate_sum += data_set[j][i].sample_rate
        }
    }

    if (sample_rate_sum == 0) {
        // Not enough data to make up a window
        return
    }

    const sample_time = sample_rate_count / sample_rate_sum

    for (let j=0; j<num_sets; j++) {
        if (data_set[j] == null) {
            continue
        }
        let have_data = false
        const num_batch = data_set[j].length
        for (let i=0;i<num_batch;i++) {
            if (data_set[j][i].Tar.length < window_size) {
                // Log section is too short, skip
                continue
            }
            const valid_keys = fft_keys.filter(key => data_set[j][i][key] != null)
            var ret = run_fft(data_set[j][i], valid_keys, window_size, window_spacing, windowing_function, fft)

            // Initialize arrays
            if (!have_data) {
                have_data = true
                data_set[j].FFT = { time: [] }
                for (const key of fft_keys) {
                    data_set[j].FFT[key] = []
                }
            }

            data_set[j].FFT.time.push(...array_offset(array_scale(ret.center, sample_time), data_set[j][i].time[0]))
            for (const key of valid_keys) {
                data_set[j].FFT[key].push(...ret[key])
            }
        }
    }

    // Get bins and other useful stuff
    data_set.FFT = { bins: rfft_freq(window_size, sample_time),
                     average_sample_rate: 1/sample_time,
                     window_size: window_size,
                     correction: window_correction }

}

// Get index into FFT data array
function get_axis_index() {
    for (let i = 0; i < PID_log_messages.length; i++) {
        if (document.getElementById("type_" + PID_log_messages[i].id.join("_")).checked) {
            return i
        }
    }
}

// Attempt to put page back to for a new log
function reset() {

    document.title = "ArduPilot PID Review"

    const types = ["PIDP",   "PIDR",   "PIDY",
                   "PIQP",   "PIQR",   "PIQY",
                   "RATE_R", "RATE_P", "RATE_Y",
                   "PIDS", "PIDA"]
    for (const type of types) {
        let ele = document.getElementById("type_" + type)
        ele.disabled = true
        ele.checked = false
    }

    // Clear all plot data
    for (let i = 0; i < TimeInputs.data.length; i++) {
        TimeInputs.data[i].x = []
        TimeInputs.data[i].y = []
    }
    for (let i = 0; i < TimeOutputs.data.length; i++) {
        TimeOutputs.data[i].x = []
        TimeOutputs.data[i].y = []
    }
    for (let i = 0; i < fft_plot.data.length; i++) {
        fft_plot.data[i].x = []
        fft_plot.data[i].y = []
    }
    for (let i = 0; i < step_plot.data.length; i++) {
        step_plot.data[i].x = []
        step_plot.data[i].y = []
    }
    document.getElementById("step_note").hidden = true
    for (let i = 0; i < Spectrogram.data.length; i++) {
        Spectrogram.data[i].x = []
        Spectrogram.data[i].y = []
    }
    show_step_stats([])
    for (let i = 0; i < target_filter_plot.data.length; i++) {
        target_filter_plot.data[i].x = []
        target_filter_plot.data[i].y = []
    }
    for (let i = 0; i < error_filter_plot.data.length; i++) {
        error_filter_plot.data[i].x = []
        error_filter_plot.data[i].y = []
    }
    document.getElementById("FilterPlotsSection").style.display = "none"

    document.getElementById("calculate").disabled = true

    // Disable key checkboxes by default
    for (const key of fft_keys) {
        const FFT_checkbox = document.getElementById("PIDX_" + key)
        FFT_checkbox.checked = false
        FFT_checkbox.disabled = true

        const Spec_checkbox = document.getElementById("Spec_" + key)
        Spec_checkbox.checked = false
        Spec_checkbox.disabled = true
    }

    // Check target and actual
    document.getElementById("PIDX_Tar").checked = true
    document.getElementById("PIDX_Act").checked = true

    // Show output on spectrogram by default
    document.getElementById("Spec_Out").checked = true

}

// Setup plots with no data
var flight_data = {}
var TimeInputs = {}
var TimeOutputs = {}
var fft_plot = {}
var step_plot = {}
var Spectrogram = {}
var target_filter_plot = {}
var error_filter_plot = {}
function setup_plots() {

    const time_scale_label = "Time (s)"

    // Setup flight data plot
    const flight_data_plot = ["Roll", "Pitch", "Throttle", "Altitude"]
    const flight_data_unit = ["deg",  "deg",   "",         "m"]
    flight_data.data = []
    for (let i=0;i<flight_data_plot.length;i++) {
        let axi = "y"
        if (i > 0) {
            axi += (i+1)
        }
        flight_data.data[i] = { mode: "lines",
                                name: flight_data_plot[i],
                                meta: flight_data_plot[i],
                                yaxis: axi,
                                hovertemplate: "<extra></extra>%{meta}<br>%{x:.2f} s<br>%{y:.2f} " + flight_data_unit[i] }
    }

    flight_data.layout = {
        xaxis: { title: {text: time_scale_label },
                 domain: [0.07, 0.93],
                 type: "linear", 
                 zeroline: false, 
                 showline: true, 
                 mirror: true,
                 rangeslider: {} },
        showlegend: false,
        margin: { b: 50, l: 50, r: 50, t: 20 },
    }

    const flight_data_axis_pos = [0, 0.06, 0.94, 1]
    for (let i=0;i<flight_data_plot.length;i++) {
        let axi = "yaxis"
        if (i > 0) {
            axi += (i+1)
        }
        const side = i < 2 ? "left" : "right"
        flight_data.layout[axi] = {title: { text: flight_data_plot[i] },
                                            zeroline: false,
                                            showline: true,
                                            mirror: true,
                                            side: side,
                                            position: flight_data_axis_pos[i],
                                            color: plot_default_color(i) }
        if (i > 0) {
            flight_data.layout[axi].overlaying = 'y'
        }
    }

    var plot = document.getElementById("FlightData")
    Plotly.purge(plot)
    Plotly.newPlot(plot, flight_data.data, flight_data.layout, {displaylogo: false});

    // Update start and end time based on range
    document.getElementById("FlightData").on('plotly_relayout', function(data) {

        function range_update(range) {
            document.getElementById("TimeStart").value = Math.floor(range[0])
            document.getElementById("TimeEnd").value = Math.ceil(range[1])
            if ((PID_log_messages != null) && PID_log_messages.have_data) {
                // If we have data then enable re-calculate on updated range
                document.getElementById("calculate").disabled = false
            }
        }

        if ((data['xaxis.range'] !== undefined)) {
            range_update(data['xaxis.range'])
            return
        }

        const range_keys = ['xaxis.range[0]', 'xaxis.range[1]']
        if ((data[range_keys[0]] !== undefined) && (data[range_keys[1]] !== undefined)) {
            range_update([data[range_keys[0]], data[range_keys[1]]])
            return
        }

        const auto_range_key = 'xaxis.autorange'
        if ((data[auto_range_key] !== undefined) && (data[auto_range_key] == true)) {
            range_update([PID_log_messages.start_time, PID_log_messages.end_time])
        }

    })

    // Time domain plot
    const pid_inputs = ["Target","Actual","Error"]

    TimeInputs.data = []
    for (const item of pid_inputs) {
        TimeInputs.data.push({ mode: "lines",
                                name: item,
                                meta: item,
                                showlegend: true,
                                hovertemplate: "<extra></extra>%{meta}<br>%{x:.2f} s<br>%{y:.2f}" })
    }

    TimeInputs.layout = { legend: {itemclick: false, itemdoubleclick: false }, 
                                margin: { b: 50, l: 50, r: 50, t: 20 },
                                xaxis: { title: {text: time_scale_label } },
                                yaxis: { title: {text: "deg / s" } }}

    plot = document.getElementById("TimeInputs")
    Plotly.purge(plot)
    Plotly.newPlot(plot, TimeInputs.data, TimeInputs.layout, {displaylogo: false})


    const pid_outputs = ["P","I","D","FF","D FF","Output"]
    TimeOutputs.data = []
    for (const item of pid_outputs) {
        TimeOutputs.data.push({ mode: "lines",
                                name: item,
                                meta: item,
                                showlegend: true,
                                hovertemplate: "<extra></extra>%{meta}<br>%{x:.2f} s<br>%{y:.2f}" })
    }

    TimeOutputs.layout = { legend: {itemclick: false, itemdoubleclick: false }, 
                                margin: { b: 50, l: 50, r: 50, t: 20 },
                                xaxis: { title: {text: time_scale_label } },
                                yaxis: { title: {text: "" } }}

    plot = document.getElementById("TimeOutputs")
    Plotly.purge(plot)
    Plotly.newPlot(plot, TimeOutputs.data, TimeOutputs.layout, {displaylogo: false})


    amplitude_scale = get_amplitude_scale()
    frequency_scale = get_frequency_scale()

    // FFT plot setup
    fft_plot.data = []
    fft_plot.layout = {
        xaxis: {title: {text: frequency_scale.label }, type: "linear", zeroline: false, showline: true, mirror: true},
        yaxis: {title: {text: amplitude_scale.label }, zeroline: false, showline: true, mirror: true },
        showlegend: true,
        legend: {itemclick: false, itemdoubleclick: false },
        margin: { b: 50, l: 50, r: 50, t: 20 },
    }

    plot = document.getElementById("FFTPlot")
    Plotly.purge(plot)
    Plotly.newPlot(plot, fft_plot.data, fft_plot.layout, {displaylogo: false});

    // Step response setup
    step_plot.data = []
    step_plot.layout = {
        xaxis: {title: {text: "Time (s)" }, zeroline: false, showline: true, mirror: true},
        yaxis: {title: {text: "Response" }, zeroline: false, showline: true, mirror: true },
        showlegend: true,
        legend: {itemclick: false, itemdoubleclick: false },
        margin: { b: 50, l: 50, r: 50, t: 20 },
    }

    // Step response 1.0 line
    step_plot.layout.shapes = [{ type: 'line',
                                line: { dash: "dot" },
                                xref: 'paper',
                                x0: 0,
                                x1: 1,
                                y0: 1,
                                y1: 1 }]

    plot = document.getElementById("step_plot")
    Plotly.purge(plot)
    Plotly.newPlot(plot, step_plot.data, step_plot.layout, {displaylogo: false});

    // Spectrogram setup
    // Add surface
    Spectrogram.data = [{
        type:"heatmap",
        colorbar: {title: {side: "right", text: ""}, orientation: "h"},
        transpose: true,
        zsmooth: "best",
        hovertemplate: ""
    }]

    // Define Layout
    Spectrogram.layout = {
        xaxis: {title: {text: time_scale_label}, zeroline: false, showline: true, mirror: true },
        yaxis: {title: {text: frequency_scale.label }, type: "linear", zeroline: false, showline: true, mirror: true },
        showlegend: true,
        legend: {itemclick: false, itemdoubleclick: false },
        margin: { b: 50, l: 50, r: 50, t: 20 }
    }

    plot = document.getElementById("Spectrogram")
    Plotly.purge(plot)
    Plotly.newPlot(plot, Spectrogram.data, Spectrogram.layout, {displaylogo: false});

    // Target filter plot setup
    target_filter_plot.data = [
        { mode: "lines", name: "Unfiltered target (RATE)", meta: "Unfiltered target (RATE)",
          showlegend: true, hovertemplate: "" },
        { mode: "lines", name: "Filtered target (PID)",   meta: "Filtered target (PID)",
          showlegend: true, hovertemplate: "" }
    ]
    target_filter_plot.layout = {
        xaxis: {title: {text: frequency_scale.label }, type: "linear", zeroline: false, showline: true, mirror: true},
        yaxis: {title: {text: amplitude_scale.label }, zeroline: false, showline: true, mirror: true },
        showlegend: true,
        legend: {itemclick: false, itemdoubleclick: false },
        margin: { b: 50, l: 50, r: 50, t: 20 },
    }
    plot = document.getElementById("TargetFilterPlot")
    Plotly.purge(plot)
    Plotly.newPlot(plot, target_filter_plot.data, target_filter_plot.layout, {displaylogo: false});

    // Error filter plot setup
    error_filter_plot.data = [
        { mode: "lines", name: "Unfiltered error (Tar-Act)", meta: "Unfiltered error (Tar-Act)",
          showlegend: true, hovertemplate: "" },
        { mode: "lines", name: "Filtered error (PID Err)",  meta: "Filtered error (PID Err)",
          showlegend: true, hovertemplate: "" }
    ]
    error_filter_plot.layout = {
        xaxis: {title: {text: frequency_scale.label }, type: "linear", zeroline: false, showline: true, mirror: true},
        yaxis: {title: {text: amplitude_scale.label }, zeroline: false, showline: true, mirror: true },
        showlegend: true,
        legend: {itemclick: false, itemdoubleclick: false },
        margin: { b: 50, l: 50, r: 50, t: 20 },
    }
    plot = document.getElementById("ErrorFilterPlot")
    Plotly.purge(plot)
    Plotly.newPlot(plot, error_filter_plot.data, error_filter_plot.layout, {displaylogo: false});

    link_plots()
} 

function link_plots() {

    // Clear listeners
    document.getElementById("TimeInputs").removeAllListeners("plotly_relayout");
    document.getElementById("TimeOutputs").removeAllListeners("plotly_relayout");
    document.getElementById("FFTPlot").removeAllListeners("plotly_relayout");
    document.getElementById("Spectrogram").removeAllListeners("plotly_relayout");
    document.getElementById("step_plot").removeAllListeners("plotly_relayout");
    document.getElementById("TargetFilterPlot").removeAllListeners("plotly_relayout");
    document.getElementById("ErrorFilterPlot").removeAllListeners("plotly_relayout");


    // Link all frequency axis
    link_plot_axis_range([["FFTPlot", "x", "", fft_plot],
                          ["TargetFilterPlot", "x", "", target_filter_plot],
                          ["ErrorFilterPlot", "x", "", error_filter_plot],
                          ["Spectrogram", "y", "", Spectrogram]])

    // Link time axis
    link_plot_axis_range([["TimeInputs", "x", "", TimeInputs],
                          ["TimeOutputs", "x", "", TimeOutputs],
                          ["Spectrogram", "x", "", Spectrogram]])


    // Link all reset calls
    link_plot_reset([["TimeInputs", TimeInputs],
                     ["TimeOutputs", TimeOutputs],
                     ["FFTPlot", fft_plot],
                     ["step_plot", step_plot],
                     ["Spectrogram", Spectrogram],
                     ["TargetFilterPlot", target_filter_plot],
                     ["ErrorFilterPlot", error_filter_plot]])

}

// Add data sets to FFT plot
const plot_types = ["Target", "Actual", "Error", "P", "I", "D", "FF", "D FF", "Output"]
function get_FFT_data_index(set_num, plot_type) {
    return set_num*plot_types.length + plot_type
}

function setup_FFT_data() {

    const PID = PID_log_messages[get_axis_index()]
    document.getElementById("step_note").hidden = true

    // Clear existing data
    TimeInputs.layout.shapes = []
    TimeOutputs.layout.shapes = []
    fft_plot.data = []
    step_plot.data = []
    show_step_stats([])


    // Add group for each param set
    const num_sets = PID.params.sets.length
    for (let i = 0; i < num_sets; i++) {
        for (let j = 0; j < plot_types.length; j++) {
            const index = get_FFT_data_index(i, j)

            // Add set number if multiple sets
            var meta_prefix = ""
            if (num_sets > 1) {
                meta_prefix = (i+1) + " "
            }

            // For each axis
            fft_plot.data[index] = { mode: "lines",
                                     name: plot_types[j],
                                     meta: meta_prefix + plot_types[j],
                                     hovertemplate: "" }

            // Add legend groups if multiple sets
            if (num_sets > 1) {
                fft_plot.data[index].legendgroup = i
                fft_plot.data[index].legendgrouptitle =  { text: "Test " + (i+1) }
            }
        }

        const color = plot_default_color(i)

        // Each set gets mean step response and individual
        const name = "Test " + (i+1)
        const step_index = i*2
        step_plot.data[step_index] = { mode: "lines",
                                       line: {color: "rgba(100, 100, 100, 0.2)"},
                                       hoverinfo: 'none',
                                       showlegend: false }

        step_plot.data[step_index + 1] = { mode: "lines",
                                           line: { width: 4, color: color },
                                           name: name,
                                           meta: name,
                                           hovertemplate: "<extra></extra>%{meta}<br>%{x:.2f} s<br>%{y:.2f}",
                                           showlegend: num_sets > 1 }

        // Add rectangle for each param set to time domain plots
        const rect = {
            type: 'rect',
            line: { width: 0 },
            yref: 'paper',
            y0: 0,   y1: 1,
            fillcolor: color,
            opacity: 0.4,
            label: {
                text: i+1,
                textposition: 'top left',
            },
            layer: "below",
            visible: false
        }

        TimeInputs.layout.shapes.push(Object.assign({}, rect))
        TimeOutputs.layout.shapes.push(Object.assign({}, rect))

    }

    let plot = document.getElementById("TimeInputs")
    Plotly.purge(plot)
    Plotly.newPlot(plot, TimeInputs.data, TimeInputs.layout, {displaylogo: false})

    plot = document.getElementById("TimeOutputs")
    Plotly.purge(plot)
    Plotly.newPlot(plot, TimeOutputs.data, TimeOutputs.layout, {displaylogo: false})

    plot = document.getElementById("FFTPlot")
    Plotly.purge(plot)
    Plotly.newPlot(plot, fft_plot.data, fft_plot.layout, {displaylogo: false});

    plot = document.getElementById("step_plot")
    Plotly.purge(plot)
    Plotly.newPlot(plot, step_plot.data, step_plot.layout, {displaylogo: false});

    link_plots()

}

// Calculate if needed and re-draw, called from calculate button
function re_calc() {

    const start = performance.now()

    calculate()
    if (PID_log_messages.have_data) {
        refresh_test_selection(PID_log_messages[get_axis_index()])
    }

    redraw()

    const end = performance.now();
    console.log(`Re-calc took: ${end - start} ms`);
}

// Force full re-calc on next run, on window size change
function clear_calculation() {
    if (PID_log_messages == null) {
        return
    }
    // Enable button to fix
    document.getElementById("calculate").disabled = false
    document.getElementById("step_note").hidden = true

    for (let i = 0; i < PID_log_messages.length; i++) {
        if ((PID_log_messages[i] == null) || (PID_log_messages[i].sets == null)) {
            continue
        }
        for (const set of PID_log_messages[i].sets) {
            if (set != null) {
                set.FFT = null
            }
        }
        PID_log_messages[i].sets.FFT = null
        PID_log_messages[i].filter_fft = null
    }
}

// Re-run all FFT's
function calculate() {
    // Disable button, calculation is now upto date
    document.getElementById("calculate").disabled = true

    for (let i = 0; i < PID_log_messages.length; i++) {
        if (!PID_log_messages[i].have_data) {
            continue
        }
        run_batch_fft(PID_log_messages[i].sets)
    }

    calculate_filter_ffts()

}

// Compute per-window FFT data for filter comparison plots.
// Stores results on the rate PID entry paired with each RATE axis.
function calculate_filter_ffts() {

    const window_size = parseInt(document.getElementById("FFTWindow_size").value)
    if (!Number.isInteger(Math.log2(window_size))) {
        return
    }

    const window_overlap = 0.5
    const window_spacing = Math.round(window_size * (1 - window_overlap))
    const plans = new Map()

    function get_plan(count) {
        if (!plans.has(count)) {
            const window = hanning(count)
            const fft_size = 2 ** Math.ceil(Math.log2(count))
            // Pad non-power-of-two windows for a finer grid when interpolating to shared bins.
            const fft = new FFTJS(fft_size === count ? fft_size : fft_size * 2)
            plans.set(count, { fft, window, correction: window_correction_factors(window),
                               input: new Array(fft.size).fill(0), output: fft.createComplexArray(), bins: new Map() })
        }
        return plans.get(count)
    }

    function measure_window(batch, start, count, max_frequency = Infinity) {
        const { fft, window, correction, input, output, bins } = get_plan(count)
        for (let j = 0; j < count; j++) input[j] = batch.data[start + j] * window[j]
        fft.realTransform(output, input)

        // Keep the first bin above the shared range for interpolation, then discard the rest.
        const bin_count = Math.min(real_length(fft.size), Math.ceil(max_frequency * fft.size / batch.sample_rate) + 1)
        const bin_key = `${batch.sample_rate}:${bin_count}`
        if (!bins.has(bin_key)) {
            const frequency_bins = rfft_freq(fft.size, 1 / batch.sample_rate)
            frequency_bins.length = bin_count
            bins.set(bin_key, frequency_bins)
        }
        const frequency_bins = bins.get(bin_key)
        const magnitude = new Array(frequency_bins.length)
        for (let j = 0; j < magnitude.length; j++) {
            const re = output[j * 2], im = output[j * 2 + 1]
            // Normalize by the number of samples, excluding any zero padding.
            const scale = (j === 0 || j === fft.size / 2 ? 1 : 2) / count
            magnitude[j] = Math.sqrt(re * re + im * im) * scale
        }
        return { bins: frequency_bins, magnitude, correction, resolution: batch.sample_rate / count, set_index: batch.set_index }
    }

    // Compute per-window FFTs and retain each batch's native frequency grid.
    function run_windowed_fft(batches) {
        const time = []
        const spectra = []

        for (const b of batches) {
            for (let start = 0; start + window_size <= b.data.length; start += window_spacing) {
                time.push(b.time[start + window_size / 2])
                spectra.push(measure_window(b, start, window_size))
            }
        }

        return { time, spectra }
    }

    // Collect batches with their original test index, optionally transforming data.
    // key_fn: string key name or function(batch) => Array
    function get_batches(sets_arr, key_fn) {
        const batches = []
        if (sets_arr == null) return batches
        for (const [set_index, set] of sets_arr.entries()) {
            if (set == null) continue
            for (const batch of set) {
                const d = typeof key_fn === 'function' ? key_fn(batch) : batch[key_fn]
                if (!d || !Number.isFinite(batch.sample_rate) || batch.sample_rate <= 0) continue
                batches.push({ time: batch.time, data: d, sample_rate: batch.sample_rate, set_index })
            }
        }
        return batches
    }

    function lower_bound(time, value) {
        let lo = 0, hi = time.length
        while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2)
            if (time[mid] < value) lo = mid + 1
            else hi = mid
        }
        return lo
    }

    function run_target_comparison(rate_batches, pid_batches) {
        const time = [], spectra = []

        // Walk contiguous batches in time order, pairing only within the same test.
        let r = 0, p = 0
        while (r < rate_batches.length && p < pid_batches.length) {
            const raw = rate_batches[r], filtered = pid_batches[p]
            if (raw.set_index < filtered.set_index) { r++; continue }
            if (filtered.set_index < raw.set_index) { p++; continue }

            const raw_is_slower = raw.sample_rate <= filtered.sample_rate
            const slow = raw_is_slower ? raw : filtered
            const fast = raw_is_slower ? filtered : raw
            // Base the window duration and hop on the slower stream. Keep native samples on both sides.
            const fast_count = Math.round(window_size * fast.sample_rate / slow.sample_rate)
            const last_fast_start = fast.data.length - fast_count
            const tolerance = 0.5 / slow.sample_rate
            const first = lower_bound(slow.time, fast.time[0] - tolerance)

            for (let start = first; last_fast_start >= 0 && start + window_size <= slow.data.length; start += window_spacing) {
                const start_time = slow.time[start]
                const next = Math.min(lower_bound(fast.time, start_time), last_fast_start)
                const prev = next - 1
                const fast_start = prev >= 0 && start_time - fast.time[prev] < fast.time[next] - start_time ? prev : next
                const start_offset = start_time - fast.time[fast_start]
                if (start_offset > tolerance) break

                // Allow sub-sample timestamp skew but require the same span at both ends.
                const slow_end = slow.time[start + window_size - 1] + 1 / slow.sample_rate
                const fast_end = fast.time[fast_start + fast_count - 1] + 1 / fast.sample_rate
                if (start_offset < -tolerance || Math.abs(slow_end - fast_end) > 2 * tolerance) continue

                const slow_spectrum = measure_window(slow, start, window_size)
                const fast_spectrum = measure_window(fast, fast_start, fast_count, slow_spectrum.bins.at(-1))
                time.push(slow.time[start + window_size / 2])
                spectra.push({ raw: raw_is_slower ? slow_spectrum : fast_spectrum,
                               filtered: raw_is_slower ? fast_spectrum : slow_spectrum,
                               bins: slow_spectrum.bins, set_index: raw.set_index,
                               different_rates: fast_count !== window_size })
            }

            // Both batches may overlap another batch on the opposite side; advance past the earlier end.
            const raw_end = raw.time.at(-1), pid_end = filtered.time.at(-1)
            if (raw_end <= pid_end) r++
            if (pid_end <= raw_end) p++
        }
        return { time, spectra }
    }

    // Only compute standalone spectra if the selection cannot produce a paired comparison.
    function standalone_target(batches) {
        let result
        return () => result ??= run_windowed_fft(batches)
    }

    // Plane's RATE messages describe its QuadPlane controller, not the fixed-wing PID.
    for (const rate_entry of PID_log_messages) {
        if (rate_entry.filter_pid_id == null) continue
        const pid_entry = PID_log_messages.find(m => m.id[0] === rate_entry.filter_pid_id && m.have_data)
        if (pid_entry == null) continue

        pid_entry.filter_fft = {}

        // RATE desired rates and PID.Tar are both in degrees per second after loading.
        const raw = get_batches(rate_entry.sets, "Tar")
        const filtered = get_batches(pid_entry.sets, "Tar")
        pid_entry.filter_fft.tar_paired = run_target_comparison(raw, filtered)
        pid_entry.filter_fft.tar_unfiltered = standalone_target(raw)
        pid_entry.filter_fft.tar_filtered = standalone_target(filtered)

        // Unfiltered error: Tar - Act (before error filter, both already unit-scaled)
        pid_entry.filter_fft.err_unfiltered = run_windowed_fft(
            get_batches(pid_entry.sets, function(batch) {
                const arr = new Array(batch.Tar.length)
                for (let i = 0; i < arr.length; i++) arr[i] = batch.Tar[i] - batch.Act[i]
                return arr
            })
        )

        // Filtered error: PID.Err (already unit-scaled during load)
        pid_entry.filter_fft.err_filtered = run_windowed_fft(
            get_batches(pid_entry.sets, "Err")
        )
    }
}

// Get configured amplitude scale
function get_amplitude_scale() {
    const use_DB = document.getElementById("ScaleLog").checked
    const use_PSD = document.getElementById("ScalePSD").checked

    return fft_amplitude_scale(use_DB, use_PSD)
}


// Get configured frequency scale object
function get_frequency_scale() {
    const use_RPM = document.getElementById("freq_Scale_RPM").checked
    const log_scale = document.getElementById("freq_ScaleLog").checked

    return fft_frequency_scale(use_RPM, log_scale)
}

// Look through time array and return first index before start time
function find_start_index(time) {
    const start_time = parseFloat(document.getElementById("TimeStart").value)

    var start_index = 0
    for (let j = 0; j<time.length; j++) {
        // Move forward start index while time is less than start time
        if (time[j] < start_time) {
            start_index = j
        }
    }
    return start_index
}

// Look through time array and return first index after end time
function find_end_index(time) {
    const end_time = parseFloat(document.getElementById("TimeEnd").value)

    var end_index = 0
    for (let j = 0; j<time.length-1; j++) {
        // Move forward end index while time is less than end time
        if (time[j] <= end_time) {
            end_index = j + 1
        }
    }
    return end_index
}

function refresh_test_selection(PID) {
    const eligible = PID.params.sets.map((_, i) => PID.sets[i]?.FFT != null)
    const single_test = eligible.filter(Boolean).length === 1
    for (const [i, valid] of eligible.entries()) {
        const checkbox = document.getElementById("set_selection_" + i)
        // Select newly available tests and keep the user's choices for tests that still fit.
        checkbox.checked = valid && (checkbox.disabled || checkbox.checked)
        // A previously hidden test must remain selectable even if it is now the only valid test.
        checkbox.disabled = !valid || (single_test && checkbox.checked)
    }
}

function add_param_sets() {
    let fieldset = document.getElementById("test_sets")

    // Remove all children
    fieldset.replaceChildren(fieldset.children[0])

    const PID = PID_log_messages[get_axis_index()]

    // Add table
    let table = document.createElement("table")
    table.style.borderCollapse = "collapse"

    fieldset.appendChild(table)

    // Add headers
    let header = document.createElement("tr")
    table.appendChild(header)

    function set_cell_style(cell, color) {
        cell.style.border = "1px solid #000"
        cell.style.padding = "8px"
        if (color != null) {
            // add alpha, 40%
            cell.style.backgroundColor = color + '66'
        }
    }

    let index = document.createElement("th")
    header.appendChild(index)
    index.appendChild(document.createTextNode("Num"))
    set_cell_style(index)

    let item = document.createElement("th")
    header.appendChild(item)
    item.appendChild(document.createTextNode("Show"))
    set_cell_style(item)

    const names = get_PID_param_names(PID.params.prefix)
    for (const [name, param] of Object.entries(names)) {
        let item = document.createElement("th")
        header.appendChild(item)
        set_cell_style(item)

        item.appendChild(document.createTextNode(param.title))
        item.setAttribute('title', param.name)
    }

    // Add line for each param set
    const num_sets = PID.params.sets.length

    // Add line
    for (let i = 0; i < num_sets; i++) {
        const color = num_sets > 1 ? plot_default_color(i) : null

        const set = PID.params.sets[i]

        let row = document.createElement("tr")
        table.appendChild(row)

        let index = document.createElement("td")
        row.appendChild(index)
        set_cell_style(index, color)
        index.appendChild(document.createTextNode(i + 1))


        let item = document.createElement("td")
        row.appendChild(item)
        set_cell_style(item, color)

        let checkbox = document.createElement("input")
        checkbox.setAttribute('type', "checkbox")
        checkbox.setAttribute('id', "set_selection_" + i)
        checkbox.setAttribute('onchange', "update_hidden(this)")
        checkbox.disabled = true
        item.appendChild(checkbox)

        for (const [key, param] of Object.entries(names)) {
            let item = document.createElement("td")
            row.appendChild(item)
            set_cell_style(item, color)

            const value = set[key]
            if (value == null) {
                continue
            }

            const text = document.createTextNode(value.toFixed(param.decimalPlaces))

            let changed = false
            if (i > 0) {
                const last_value = PID.params.sets[i-1][key]
                if (value != last_value) {
                    changed = true
                }
            }
            if (changed) {
                // Make text bold
                let bold = document.createElement("b")
                bold.appendChild(text)
                item.appendChild(bold)

            } else {
                // Just add text
                item.appendChild(text)
            }
        }
    }

    refresh_test_selection(PID)

    // Enable/Disable plot types as required

    // Always have target, actual and output
    document.getElementById("PIDX_Tar").disabled = false
    document.getElementById("PIDX_Act").disabled = false
    document.getElementById("PIDX_Out").disabled = false

    document.getElementById("Spec_Tar").disabled = false
    document.getElementById("Spec_Act").disabled = false
    document.getElementById("Spec_Out").disabled = false

    // Only have others from a full PID log
    const have_all = PID.id[0] !== "RATE"
    document.getElementById("PIDX_Err").disabled = !have_all
    document.getElementById("PIDX_P").disabled = !have_all
    document.getElementById("PIDX_I").disabled = !have_all
    document.getElementById("PIDX_D").disabled = !have_all
    document.getElementById("PIDX_FF").disabled = !have_all
    document.getElementById("PIDX_DFF").disabled = !have_all

    document.getElementById("Spec_Err").disabled = !have_all
    document.getElementById("Spec_P").disabled = !have_all
    document.getElementById("Spec_I").disabled = !have_all
    document.getElementById("Spec_D").disabled = !have_all
    document.getElementById("Spec_FF").disabled = !have_all
    document.getElementById("Spec_DFF").disabled = !have_all

    // DFF is only available in newer firmware logs
    const have_DFF = have_all && PID.sets.some(set => set != null && set.some(batch => batch.DFF != null))
    document.getElementById("PIDX_DFF").disabled = !have_DFF
    document.getElementById("Spec_DFF").disabled = !have_DFF

    // Uncheck any that are disabled
    if (!have_all) {
        document.getElementById("PIDX_Err").checked = false
        document.getElementById("PIDX_P").checked = false
        document.getElementById("PIDX_I").checked = false
        document.getElementById("PIDX_D").checked = false
        document.getElementById("PIDX_FF").checked = false
    }
    if (!have_DFF) {
        document.getElementById("PIDX_DFF").checked = false
    }

    // Change to Out on spectrogram if disabled option is set
    const disabled_checked = document.getElementById("Spec_Err").checked ||
                             document.getElementById("Spec_P").checked ||
                             document.getElementById("Spec_I").checked ||
                             document.getElementById("Spec_D").checked ||
                             document.getElementById("Spec_FF").checked ||
                             document.getElementById("Spec_DFF").checked
    if ((!have_all || !have_DFF) && disabled_checked) {
        document.getElementById("Spec_Out").checked = true
    }


}

var amplitude_scale
var frequency_scale
function redraw() {
    if ((PID_log_messages == null) || !PID_log_messages.have_data) {
        return
    }

    const PID = PID_log_messages[get_axis_index()]

    // Time domain plots
    for (let i = 0; i < TimeInputs.data.length; i++) {
        TimeInputs.data[i].x = []
        TimeInputs.data[i].y = []
    }
    for (let i = 0; i < TimeOutputs.data.length; i++) {
        TimeOutputs.data[i].x = []
        TimeOutputs.data[i].y = []
    }
    for (const set of PID.sets) {
        if (set == null) {
            continue
        }
        for (let i = 0; i < set.length; i++) {
            if (i > 0) {
                // Push NaN to show gap in data
                for (let j = 0; j < TimeInputs.data.length; j++) {
                    TimeInputs.data[j].x.push(NaN)
                    TimeInputs.data[j].y.push(NaN)
                }
                for (let j = 0; j < TimeOutputs.data.length; j++) {
                    TimeOutputs.data[j].x.push(NaN)
                    TimeOutputs.data[j].y.push(NaN)
                }
            }
            // Same x axis for all
            for (let j = 0; j < TimeInputs.data.length; j++) {
                TimeInputs.data[j].x = TimeInputs.data[j].x.concat(set[i].time)
            }
            TimeInputs.data[0].y = TimeInputs.data[0].y.concat(set[i].Tar)
            TimeInputs.data[1].y = TimeInputs.data[1].y.concat(set[i].Act)
            if ("Err" in set[i]) {
                TimeInputs.data[2].y = TimeInputs.data[2].y.concat(set[i].Err)
            }

            for (let j = 0; j < TimeOutputs.data.length; j++) {
                TimeOutputs.data[j].x = TimeOutputs.data[j].x.concat(set[i].time)
            }
            if ("P" in set[i]) {
                TimeOutputs.data[0].y = TimeOutputs.data[0].y.concat(set[i].P)
            }
            if ("I" in set[i]) {
                TimeOutputs.data[1].y = TimeOutputs.data[1].y.concat(set[i].I)
            }
            if ("D" in set[i]) {
                TimeOutputs.data[2].y = TimeOutputs.data[2].y.concat(set[i].D)
            }
            if ("FF" in set[i]) {
                TimeOutputs.data[3].y = TimeOutputs.data[3].y.concat(set[i].FF)
            }
            if (set[i].DFF != null) {
                TimeOutputs.data[4].y = TimeOutputs.data[4].y.concat(set[i].DFF)
            }
            TimeOutputs.data[5].y = TimeOutputs.data[5].y.concat(set[i].Out)
        }
    }

    // Set X axis to selected time range
    const time_range = [ parseFloat(document.getElementById("TimeStart").value), parseFloat(document.getElementById("TimeEnd").value) ]

    TimeInputs.layout.yaxis.title.text = PID.units

    TimeInputs.layout.xaxis.autorange = false
    TimeInputs.layout.xaxis.range = time_range

    TimeOutputs.layout.xaxis.autorange = false
    TimeOutputs.layout.xaxis.range = time_range

    // Rectangles to show param changes
    if (PID.params.sets.length > 1) {
        for (let i = 0; i < PID.params.sets.length; i++) {
            const set_start = Math.max(PID_log_messages.start_time, PID.params.sets[i].start_time)
            const set_end = Math.min(PID_log_messages.end_time, PID.params.sets[i].end_time)

            TimeInputs.layout.shapes[i].x0 = set_start
            TimeInputs.layout.shapes[i].x1 = set_end
            TimeInputs.layout.shapes[i].visible = true

            TimeOutputs.layout.shapes[i].x0 = set_start
            TimeOutputs.layout.shapes[i].x1 = set_end
            TimeOutputs.layout.shapes[i].visible = true
        }
    }

    Plotly.redraw("TimeInputs")
    Plotly.redraw("TimeOutputs")

    if (PID.sets.FFT == null) {
        redraw_filter_plots()
        return
    }

    // Populate logging rate and frequency resolution
    document.getElementById("FFT_infoA").innerHTML = (PID.sets.FFT.average_sample_rate).toFixed(2)
    document.getElementById("FFT_infoB").innerHTML = (PID.sets.FFT.average_sample_rate / PID.sets.FFT.window_size).toFixed(2)

    // Graph config
    amplitude_scale = get_amplitude_scale()
    frequency_scale = get_frequency_scale()

    // Setup axes
    fft_plot.layout.xaxis.type = frequency_scale.type
    fft_plot.layout.xaxis.title.text = frequency_scale.label
    fft_plot.layout.yaxis.title.text = amplitude_scale.label

    const fft_hovertemplate = "<extra></extra>%{meta}<br>" + frequency_scale.hover("x") + "<br>" + amplitude_scale.hover("y")
    for (let i = 0; i < fft_plot.data.length; i++) {
        fft_plot.data[i].hovertemplate = fft_hovertemplate
    }

    // Windowing amplitude correction depends on spectrum of interest and resolution
    const FFT_resolution = PID.sets.FFT.average_sample_rate/PID.sets.FFT.window_size
    const window_correction = amplitude_scale.window_correction(PID.sets.FFT.correction, FFT_resolution)

     // Set scaled x data
    const scaled_bins = frequency_scale.fun(PID.sets.FFT.bins)

    const num_sets = PID.sets.length
    for (let i = 0; i < num_sets; i++) {
        const set = PID.sets[i]
        if ((set == null) || (set.FFT == null)) {
            continue
        }
        const show_set = document.getElementById("set_selection_" + i).checked

        // Find the start and end index
        const start_index = find_start_index(set.FFT.time)
        const end_index = find_end_index(set.FFT.time)+1

        // Number of windows averaged
        const mean_length = end_index - start_index

        for (let j = 0; j < fft_keys.length; j++) {
            const key = fft_keys[j]
            if (!(key in set.FFT) || (set.FFT[key][0] == null)) {
                continue
            }

            var mean = (new Array(set.FFT[key][0][0].length)).fill(0)
            for (let k=start_index;k<end_index;k++) {
                // Add to mean sum
                mean = array_add(mean, amplitude_scale.fun(complex_abs(set.FFT[key][k])))
            }

            // Apply window correction and divide by length to take mean
            const corrected = array_scale(mean, window_correction / mean_length)

            // Find the plot index
            const plot_index = get_FFT_data_index(i, j)

            // Apply selected scale, set to y axis
            fft_plot.data[plot_index].y = amplitude_scale.scale(corrected)

            // Set bins
            fft_plot.data[plot_index].x = scaled_bins

            // Work out if we should show this line
            const show_key = document.getElementById("PIDX_" + key).checked
            fft_plot.data[plot_index].visible = show_set && show_key

        }
    }

    Plotly.redraw("FFTPlot")

    redraw_Spectrogram()

    redraw_step()

    redraw_filter_plots()
}

function redraw_Spectrogram() {
    if ((PID_log_messages == null) || !PID_log_messages.have_data) {
        return
    }

    const PID = PID_log_messages[get_axis_index()]

    // Work which to plot
    var plot_key
    for (const key of fft_keys) {
        if (document.getElementById("Spec_" + key).checked) {
            plot_key = key
            break
        }
    }

    // Setup axes
    Spectrogram.layout.yaxis.type = frequency_scale.type
    Spectrogram.layout.yaxis.title.text = frequency_scale.label
    Spectrogram.layout.xaxis.autorange = false
    Spectrogram.layout.xaxis.range = [ parseFloat(document.getElementById("TimeStart").value),
                                       parseFloat(document.getElementById("TimeEnd").value)]

    Spectrogram.data[0].hovertemplate = "<extra></extra>" + "%{x:.2f} s<br>" + frequency_scale.hover("y") + "<br>" + amplitude_scale.hover("z")
    Spectrogram.data[0].colorbar.title.text = amplitude_scale.label

    // Setup xy data (x and y swapped because transpose flag is set)
    Spectrogram.data[0].y = frequency_scale.fun(PID.sets.FFT.bins)
    Spectrogram.data[0].x = []
    Spectrogram.data[0].z = []

    // Windowing amplitude correction depends on spectrum of interest
    const FFT_resolution = PID.sets.FFT.average_sample_rate/PID.sets.FFT.window_size
    const window_correction = amplitude_scale.window_correction(PID.sets.FFT.correction, FFT_resolution)

    const num_bins = Spectrogram.data[0].y.length
    const num_sets = PID.sets.length
    for (let i = 0; i < num_sets; i++) {
        const set = PID.sets[i]
        if ((set == null) || (set.FFT == null)) {
            continue
        }

        // look for gaps and add null
        const time_len = set.FFT.time.length
        let count = 0
        let last_time = set.FFT.time[0]
        let section_start = set.FFT.time[0]
        let skip_flag = []
        for (let j = 0; j < time_len; j++) {
            count++
            const this_time = set.FFT.time[j]
            const this_dt = this_time - last_time
            const average_dt = (this_time - section_start) / count

            if (this_dt > average_dt * 2.5) {
                // Add a gap
                count = 0;
                // start gap where next sample would have been expected
                Spectrogram.data[0].x.push(last_time + average_dt)
                skip_flag.push(true)

                // End gap when previous sample would be expected
                Spectrogram.data[0].x.push(this_time - average_dt)
                skip_flag.push(true)

                section_start = this_time
            }

            Spectrogram.data[0].x.push(this_time)
            skip_flag.push(false)
            last_time = this_time
        }

        // Setup z data
        const len = skip_flag.length
        let index = 0
        for (let j = 0; j<len; j++) {
            if (skip_flag[j] == true) {
                // Add null Z values, this results in a blank section in the plot
                Spectrogram.data[0].z.push(new Array(num_bins))

            } else {
                const amplitude = array_scale(complex_abs(set.FFT[plot_key][index]), window_correction)
                Spectrogram.data[0].z.push(amplitude_scale.scale(amplitude_scale.fun(amplitude)))
                index++
            }
        }
    }

    Plotly.redraw("Spectrogram")
}

// Step response stats, relative to the final value
const step_stats_end_time = 0.4
const step_stats_final_start = 0.2
const step_stats_final_min = 0.5
const step_stats_final_max = 1.5
// The response is taken as still rising if its peak is in this time at the end, it rose over this time, and it ends
// within the settling band of the peak
const step_stats_rising_time = 0.05
const step_stats_settle_band = 0.05
function get_step_stats(time, response) {
    // The end of the estimate is not used as it can turn up or down due to the method
    // No stats if the estimate is too short (small FFT window or high log rate)
    const end_index = time.findIndex((t) => t > step_stats_end_time)
    if (end_index < 0) {
        return
    }
    const len = end_index
    const final_start = time.findIndex((t) => t >= step_stats_final_start)
    if ((len < 20) || (final_start < 0) || (final_start >= len - 1)) {
        return
    }

    // Final value is the mean of the response over the final window
    let final = 0
    for (let i = final_start; i < len; i++) {
        final += response[i]
    }
    final /= len - final_start
    if (!(final >= step_stats_final_min) || !(final <= step_stats_final_max)) {
        // Estimate does not settle near 1, stats would be misleading
        return { final, unreliable: true }
    }

    // Rise time from 10% to 90%
    const i10 = response.findIndex((y) => y >= 0.1 * final)
    const i90 = response.findIndex((y) => y >= 0.9 * final)
    const rise_time = ((i10 >= 0) && (i90 >= 0) && (i90 < len)) ? time[i90] - time[i10] : null

    // Peak and overshoot
    let peak_index = 0
    for (let i = 1; i < len; i++) {
        if (response[i] > response[peak_index]) {
            peak_index = i
        }
    }
    const peak = response[peak_index]

    // Overshoot of the peak over the final value, none if the response is still rising at the end
    // Judged on the trend at the end rather than whether the last sample is the peak, so it does not flip on noise
    const rising_start = Math.max(0, time.findIndex((t) => t >= time[len - 1] - step_stats_rising_time))
    const rising = (peak_index >= rising_start) && (response[len - 1] > response[rising_start]) && ((peak - response[len - 1]) <= step_stats_settle_band * final)
    const overshoot = rising ? 0 : Math.max(0, (peak - final) / final) * 100

    // Settling time, last time outside 5% of the final value, must settle before the end of the final window
    let settling_index = 0
    for (let i = len - 1; i >= 0; i--) {
        if (Math.abs(response[i] - final) > step_stats_settle_band * final) {
            settling_index = i + 1
            break
        }
    }
    const settling_time = (settling_index < len) ? time[settling_index] : null

    return { final, rise_time, peak, peak_time: time[peak_index], overshoot, settling_time }
}

// Show table of step response stats, skipping tests that are not selected
let last_step_stats = []
function show_step_stats(all_stats) {
    last_step_stats = all_stats
    const stats = all_stats.filter((set) => document.getElementById("set_selection_" + set.set).checked)
    let div = document.getElementById("step_stats")
    div.replaceChildren()
    div.hidden = stats.length == 0
    if (stats.length == 0) {
        return
    }

    let table = document.createElement("table")
    table.style.borderCollapse = "collapse"
    table.style.margin = "0 auto"
    div.appendChild(table)

    function add_cell(row, type, text, color) {
        let cell = document.createElement(type)
        cell.style.border = "1px solid #000"
        cell.style.padding = "4px 8px"
        if (color != null) {
            cell.style.color = color
        }
        cell.appendChild(document.createTextNode(text))
        row.appendChild(cell)
    }
    // Times in seconds to match the plot, values as a percentage of the step
    function seconds(time) {
        return (time == null) ? "-" : time.toFixed(3) + " s"
    }
    function percent(value) {
        return (value * 100).toFixed(0) + " %"
    }

    let header = document.createElement("tr")
    table.appendChild(header)
    for (const title of ["", "Rise time (10-90%)", "Peak", "Peak time", "Overshoot", "Settling time (5%)", "Final value"]) {
        add_cell(header, "th", title)
    }
    for (const set of stats) {
        let row = document.createElement("tr")
        table.appendChild(row)
        add_cell(row, "td", set.name, set.color)
        if (set.unreliable) {
            for (let i = 0; i < 5; i++) {
                add_cell(row, "td", "-")
            }
            add_cell(row, "td", percent(set.final))
            continue
        }
        add_cell(row, "td", seconds(set.rise_time))
        add_cell(row, "td", percent(set.peak))
        add_cell(row, "td", seconds(set.peak_time))
        add_cell(row, "td", set.overshoot.toFixed(0) + " %")
        add_cell(row, "td", (set.settling_time == null) ? "> " + seconds(step_stats_end_time) : seconds(set.settling_time))
        add_cell(row, "td", percent(set.final))
    }

    let note = document.createElement("p")
    note.style.margin = "4px 0 0 0"
    note.style.textAlign = "center"
    note.appendChild(document.createTextNode("Measured on the mean response up to " + seconds(step_stats_end_time) + ". Rise time, overshoot and settling time are relative to the final value, the mean from " + seconds(step_stats_final_start) + " to " + seconds(step_stats_end_time) + ". Overshoot is 0 if the response is still rising at the end. Not shown if the final value is not between " + percent(step_stats_final_min) + " and " + percent(step_stats_final_max) + "."))
    div.appendChild(note)
}

// Redraw step response
function redraw_step() {
    if ((PID_log_messages == null) || !PID_log_messages.have_data) {
        return
    }

    const PID = PID_log_messages[get_axis_index()]

    // Stats for the mean step response of each set
    let step_stats = []

    // Although we re-calculate the FFT, because were just using larger window overlap the original FFT can still be checked for validity
    const num_sets = PID.sets.length
    var valid_sets = 0
    for (let i = 0; i < num_sets; i++) {
        if ((PID.sets[i] != null) && (PID.sets[i].FFT != null)) {
            valid_sets += 1
        }

        // Clear plot
        const plot_index = i*2
        step_plot.data[plot_index].x = []
        step_plot.data[plot_index].y = []
        step_plot.data[plot_index+1].x = []
        step_plot.data[plot_index+1].y = []
    }
    document.getElementById("step_note").hidden = true
    if (valid_sets == 0) {
        show_step_stats([])
        Plotly.redraw("step_plot")
        return
    }

    // FFT library, use window size and sample rate from original FFT
    const window_size = PID.sets.FFT.window_size
    const real_len = real_length(window_size)
    const fft = new FFTJS(window_size);
    var transfer_function = fft.createComplexArray()
    var impulse_response = fft.createComplexArray()

    // Get windowing function
    const windowing_function = hanning(window_size)

    // Large overlap to maximize data, 50% must be used to get valid amplitude over data set
    // Amplitude is not used here so larger overlap is OK
    const window_spacing = Math.round(window_size / 16)

    // Only plot the first 0.5s of the step
    const sample_time = 1 / PID.sets.FFT.average_sample_rate
    const step_end_index = Math.min(Math.ceil(0.5 / sample_time), window_size)

    // Create time array
    var time = new Array(step_end_index)
    for (let j=0;j<step_end_index;j++) {
        time[j] = j * sample_time
    }

    // Create noise estimate
    // Size gaussian based on 25 Hz cutoff freq
    const cutfreq = 25
    var len_lpf = PID.sets.FFT.bins.findIndex((x) => x > cutfreq)
    len_lpf += len_lpf - 2 // account for double sided spectrum, DC and Niquist are not copied
    const radius = Math.ceil(len_lpf * 0.5)
    const sigma = len_lpf / 6.0

    // convolution of gaussian and unit step is integral
    var sn = (new Array(real_len)).fill(1.0)
    var last_sn = 0
    for (let j=0;j<len_lpf;j++) {
        sn[j] = last_sn + Math.exp((-0.5/sigma**2) * (j-radius)**2)
        last_sn = sn[j]
    }
    // Normalize to 1
    for (let j=0;j<len_lpf;j++) {
        sn[j] /= last_sn
    }
    // Reflect for full spectrum
    sn = [...sn, ...sn.slice(1,real_len-1).reverse()]

    // Scale
    sn = array_scale(array_offset(array_scale(sn, -1.0), 1+1e-9), 10.0)

    // Pre-calculate inverse
    sn = array_inverse(sn)

    // True if there is at least one step estimate
    let have_steps = false

    // For each data set
    for (let j = 0; j < num_sets; j++) {
        if (PID.sets[j] == null) {
            continue
        }
        const num_batch = PID.sets[j].length
        const plot_index = j*2

        var Step_mean = (new Array(step_end_index)).fill(0)
        var mean_count = 0
        for (let i=0;i<num_batch;i++) {
            if (PID.sets[j][i].Tar.length < window_size) {
                // Log section is too short, skip
                continue
            }

            // FFT of target and actual
            const FFT_res = run_fft(PID.sets[j][i], ["Tar", "Act"], window_size, window_spacing, windowing_function, fft, true)
            const fft_time = array_offset(array_scale(FFT_res.center, sample_time), PID.sets[j][i].time[0])

            // Find the start and end index
            const start_index = find_start_index(fft_time)
            const end_index = find_end_index(fft_time)+1

            for (let k=start_index;k<end_index;k++) {

                // Skip any window with low input amplitude
                // 20 deg/s threshold
                if (FFT_res.TarMax[k] < 20.0) {
                    continue
                }

                // Step response calculation taken from PID-Analyzer/PIDtoolbox
                // https://github.com/Plasmatree/PID-Analyzer
                // https://github.com/bw1129/PIDtoolbox
                // Some other links that might be useful:
                // https://en.wikipedia.org/wiki/Wiener_filter
                // https://en.wikipedia.org/wiki/Ridge_regression#Relation_to_singular-value_decomposition_and_Wiener_filter
                // Numerical Recipes, Linear Regularization Methods, http://numerical.recipes/
                // Impact force reconstruction using the regularized Wiener filter method, https://www.tandfonline.com/doi/full/10.1080/17415977.2015.1101760

                const X = to_double_sided(FFT_res.Tar[k])
                const Y = to_double_sided(FFT_res.Act[k])

                const Xcon = complex_conj(X)
                const Pyx = complex_mul(Y, Xcon)
                var Pxx = complex_mul(X, Xcon)

                // Add SNR estimate
                Pxx[0] = array_add(Pxx[0], sn)

                const H = complex_div(Pyx, Pxx)

                // Populate transfer function in fft.js interleaved complex format
                to_fft_format(transfer_function, H)

                // Run inverse FFT
                fft.inverseTransform(impulse_response, transfer_function)

                // Integrate impulse to get step response
                var step = new Array(step_end_index)
                step[0] = impulse_response[0]
                for (let l=1;l<step_end_index;l++) {
                    // Just real component
                    step[l] = step[l - 1] + impulse_response[l*2]
                }

                // Add to mean
                mean_count += 1
                Step_mean = array_add(Step_mean, step)

                // add to plot of all
                step_plot.data[plot_index].x.push(...time)
                step_plot.data[plot_index].y.push(...step)

                // Add NaN to remove line back to start
                step_plot.data[plot_index].x.push(NaN)
                step_plot.data[plot_index].y.push(NaN)
            }

            if (mean_count <= 0) {
                // No good steps, skip this set
                continue
            }
            have_steps = true

            // Plot mean
            step_plot.data[plot_index+1].x = time
            step_plot.data[plot_index+1].y = array_scale(Step_mean, 1 / mean_count)
            step_plot.data[plot_index+1].visible = true

            // Show all estimates by default for single set
            step_plot.data[plot_index].visible = (valid_sets == 1)
        }

        // Stats of the final mean for this set
        if (mean_count > 0) {
            const stats = get_step_stats(time, step_plot.data[plot_index+1].y)
            if (stats != null) {
                step_stats.push(Object.assign({ set: j, name: "Test " + (j+1), color: plot_default_color(j) }, stats))
            }
        }

    }

    // Explain an empty plot, the threshold is in the units of the axis
    let note = document.getElementById("step_note")
    note.hidden = have_steps
    note.textContent = "No step response: not enough of the analysis time has a target above 20 " + PID.units + "."
    if (PID.units == "deg /s") {
        note.textContent += " Select a section with some sharp stick inputs."
    }

    step_plot.layout.yaxis.range = [0, 2]
    step_plot.layout.yaxis.autorange = false

    Plotly.redraw("step_plot")

    show_step_stats(step_stats)

} 

function get_notch_settings(set, notch_key) {
    const slot = Math.round(set[notch_key])
    return slot > 0 ? set.notches[slot] : undefined
}

function is_notch_slot(slot) {
    // Older logs may omit the type; fall back to the logged notch parameters.
    return slot?.TYPE == null || slot.TYPE === 1
}

function get_notch_band(set, notch_key) {
    const slot = get_notch_settings(set, notch_key)
    if (!is_notch_slot(slot)) return
    // Use the firmware defaults for Q and attenuation if the log omitted them.
    const { NOTCH_FREQ: f, NOTCH_Q: q = 2, NOTCH_ATT: att = 40 } = slot ?? {}
    const float_epsilon = 2 ** -23
    // ArduPilot rejects zero frequency or attenuation and requires f > bandwidth / 2.
    // The controller's own sample rate can differ from the logging rate.
    if (!Number.isFinite(f) || f < float_epsilon || !Number.isFinite(q) || q <= 0.5 ||
        !Number.isFinite(att) || Math.abs(att) < float_epsilon) return
    return { f, q }
}

// Redraw the target-filter and error-filter plots.
// Only shown when the selected controller has filter FFT data.
function redraw_filter_plots() {

    if ((PID_log_messages == null) || !PID_log_messages.have_data) {
        document.getElementById("FilterPlotsSection").style.display = "none"
        return
    }

    const selected = PID_log_messages[get_axis_index()]
    const pid_entry = selected.filter_pid_id == null ? selected :
        PID_log_messages.find(m => m.id[0] === selected.filter_pid_id)

    const show = pid_entry?.filter_fft != null
    document.getElementById("FilterPlotsSection").style.display = show ? "" : "none"
    if (!show) return

    // Paired RATE and PID entries share parameter intervals. Their data can have
    // different gaps, so use the original test index and the selected axis's checkboxes.
    const selected_sets = selected.params.sets.map((_, i) => document.getElementById("set_selection_" + i).checked)

    // --- Enable / disable frequency-line checkboxes ---
    let has_lpf_tar = false, has_notch_tar = false
    let has_lpf_err = false, has_notch_err = false
    for (let i = 0; i < pid_entry.params.sets.length; i++) {
        if (pid_entry.sets == null || pid_entry.sets[i] == null) continue
        const s = pid_entry.params.sets[i]
        if (s.Target_filter != null && s.Target_filter !== 0) has_lpf_tar = true
        if (s.Error_filter  != null && s.Error_filter  !== 0) has_lpf_err = true
        if (get_notch_band(s, "Notch_target")) has_notch_tar = true
        if (get_notch_band(s, "Notch_error")) has_notch_err = true
    }
    const tar_lpf_cb   = document.getElementById("Tar_ShowLPF")
    const tar_notch_cb = document.getElementById("Tar_ShowNotch")
    const err_lpf_cb   = document.getElementById("Err_ShowLPF")
    const err_notch_cb = document.getElementById("Err_ShowNotch")
    // Default to checked the first time each checkbox becomes enabled (disabled → enabled transition)
    if (tar_lpf_cb.disabled   && has_lpf_tar)   tar_lpf_cb.checked   = true
    if (tar_notch_cb.disabled && has_notch_tar) tar_notch_cb.checked = true
    if (err_lpf_cb.disabled   && has_lpf_err)   err_lpf_cb.checked   = true
    if (err_notch_cb.disabled && has_notch_err) err_notch_cb.checked = true
    tar_lpf_cb.disabled   = !has_lpf_tar;   if (!has_lpf_tar)   tar_lpf_cb.checked   = false
    tar_notch_cb.disabled = !has_notch_tar; if (!has_notch_tar) tar_notch_cb.checked = false
    err_lpf_cb.disabled   = !has_lpf_err;   if (!has_lpf_err)   err_lpf_cb.checked   = false
    err_notch_cb.disabled = !has_notch_err; if (!has_notch_err) err_notch_cb.checked = false

    // Build vertical-line shapes (and notch bandwidth shading) for a filter plot.
    // lpf_key / notch_key are property names in pid_entry.params.sets[i].
    function build_filter_shapes(test_indices, lpf_key, notch_key, show_lpf, show_notch) {
        const shapes = []
        const lpf_freqs  = new Set()
        const notch_bands = new Map()
        const notch_centres = new Set()
        for (const i of test_indices) {
            const s = pid_entry.params.sets[i]
            if (show_lpf) {
                const f = s[lpf_key]
                if (f != null && f !== 0) lpf_freqs.add(f)
            }
            if (show_notch) {
                const band = get_notch_band(s, notch_key)
                if (band) {
                    const { f, q } = band
                    notch_centres.add(f)
                    notch_bands.set(`${f}:${q}`, [f, q])
                }
            }
        }
        for (const f of lpf_freqs) {
            const x = frequency_scale.fun([f])[0]
            shapes.push({ type: 'line', x0: x, x1: x, y0: 0, y1: 1, yref: 'paper',
                           line: { color: 'rgba(30,120,255,0.75)', dash: 'dash', width: 1.5 } })
        }
        for (const [f, q] of notch_bands.values()) {
            // The configured bandwidth is f / q across both sides of the centre.
            const half_bw = f / (2 * q)
            const x_lo  = frequency_scale.fun([Math.max(f - half_bw, 0.01)])[0]
            const x_hi  = frequency_scale.fun([f + half_bw])[0]
            // Grey band covering the notch bandwidth
            shapes.push({ type: 'rect', x0: x_lo, x1: x_hi, y0: 0, y1: 1, yref: 'paper',
                           fillcolor: 'rgba(150,150,150,0.2)', line: { width: 0 }, layer: 'below' })
        }
        for (const f of notch_centres) {
            // Centre frequency line
            const x_ctr = frequency_scale.fun([f])[0]
            shapes.push({ type: 'line', x0: x_ctr, x1: x_ctr, y0: 0, y1: 1, yref: 'paper',
                           line: { color: 'rgba(220,80,0,0.75)', dash: 'dot', width: 2 } })
        }
        return shapes
    }

    const fft_cache = pid_entry.filter_fft

    // Include only FFT windows whose centers fall within the selected time range.
    const start_time = parseFloat(document.getElementById("TimeStart").value)
    const end_time = parseFloat(document.getElementById("TimeEnd").value)
    function select_filter_windows({ time, spectra }) {
        return spectra.filter((window, i) => selected_sets[window.set_index] && time[i] >= start_time && time[i] <= end_time)
    }

    function contributing_tests(...window_groups) {
        const tests = new Set()
        for (const windows of window_groups) {
            for (const { set_index } of windows) tests.add(set_index)
        }
        return tests
    }

    // These grids have the same length; the slowest covers only shared frequencies.
    function slowest_bins(windows) {
        let bins = windows[0].bins
        for (const { bins: native_bins } of windows) {
            if (native_bins[1] < bins[1]) bins = native_bins
        }

        return bins
    }

    function compute_mean_spectrum(windows, bins) {
        if (windows.length === 0) return { x: [], y: [] }
        bins ??= slowest_bins(windows)
        const sum = new Array(bins.length).fill(0)
        for (const { bins: native_bins, magnitude, correction, resolution } of windows) {
            const values = amplitude_scale.fun(magnitude)
            const aligned = native_bins === bins ? values : linear_interp(values, native_bins, bins)
            // PSD correction uses the resolution of the unpadded window.
            const scale = amplitude_scale.window_correction(correction, resolution)
            for (let j = 0; j < sum.length; j++) {
                sum[j] += aligned[j] * scale
            }
        }

        return { x: frequency_scale.fun(bins), y: amplitude_scale.scale(array_scale(sum, 1 / windows.length)) }
    }

    const hovertemplate = "<extra></extra>%{meta}<br>" + frequency_scale.hover("x") + "<br>" + amplitude_scale.hover("y")

    // --- Target filter plot ---
    const pairs = select_filter_windows(fft_cache.tar_paired)
    let raw_windows = [], filtered_windows = [], bins, target_status = ""
    if (pairs.length > 0) {
        bins = slowest_bins(pairs)
        raw_windows = pairs.map(pair => pair.raw)
        filtered_windows = pairs.map(pair => pair.filtered)
        if (pairs.some(pair => pair.different_rates)) {
            target_status = "RATE and PID have different logging rates in this selection. Aliasing can make the spectra differ even with filters off. Do not use this overlay to measure attenuation."
        }
    } else if (selected_sets.some(Boolean)) {
        const raw = select_filter_windows(fft_cache.tar_unfiltered())
        const filtered = select_filter_windows(fft_cache.tar_filtered())
        if (raw.length > 0 && filtered.length === 0) {
            raw_windows = raw
            target_status = "Only RATE has target FFT windows in this selection. No filter comparison is available."
        } else if (filtered.length > 0 && raw.length === 0) {
            filtered_windows = filtered
            target_status = "Only PID has target FFT windows in this selection. No filter comparison is available."
        } else {
            target_status = "No shared RATE and PID target FFT windows in this selection."
        }
    }
    const tar_unfilt = compute_mean_spectrum(raw_windows, bins)
    const tar_filt   = compute_mean_spectrum(filtered_windows, bins)
    // RATE alone does not show the PID filter settings.
    const target_tests = contributing_tests(filtered_windows)
    document.getElementById("TargetFilterStatus").textContent = target_status

    target_filter_plot.data[0].x = tar_unfilt.x
    target_filter_plot.data[0].y = tar_unfilt.y
    target_filter_plot.data[0].hovertemplate = hovertemplate

    target_filter_plot.data[1].x = tar_filt.x
    target_filter_plot.data[1].y = tar_filt.y
    target_filter_plot.data[1].hovertemplate = hovertemplate

    target_filter_plot.layout.xaxis.type       = frequency_scale.type
    target_filter_plot.layout.xaxis.title.text = frequency_scale.label
    target_filter_plot.layout.yaxis.title.text = amplitude_scale.label
    target_filter_plot.layout.shapes = build_filter_shapes(
        target_tests, "Target_filter", "Notch_target",
        tar_lpf_cb.checked, tar_notch_cb.checked)

    Plotly.redraw("TargetFilterPlot")

    // --- Target filter info ---
    render_filter_info("TargetFilterInfo", pid_entry, target_tests, "Target_filter", "Notch_target")

    // --- Error filter plot ---
    const unfiltered_error_windows = select_filter_windows(fft_cache.err_unfiltered)
    const filtered_error_windows = select_filter_windows(fft_cache.err_filtered)
    const err_unfilt = compute_mean_spectrum(unfiltered_error_windows)
    const err_filt   = compute_mean_spectrum(filtered_error_windows)
    const error_tests = contributing_tests(unfiltered_error_windows, filtered_error_windows)

    error_filter_plot.data[0].x = err_unfilt.x
    error_filter_plot.data[0].y = err_unfilt.y
    error_filter_plot.data[0].hovertemplate = hovertemplate

    error_filter_plot.data[1].x = err_filt.x
    error_filter_plot.data[1].y = err_filt.y
    error_filter_plot.data[1].hovertemplate = hovertemplate

    error_filter_plot.layout.xaxis.type       = frequency_scale.type
    error_filter_plot.layout.xaxis.title.text = frequency_scale.label
    error_filter_plot.layout.yaxis.title.text = amplitude_scale.label
    error_filter_plot.layout.shapes = build_filter_shapes(
        error_tests, "Error_filter", "Notch_error",
        err_lpf_cb.checked, err_notch_cb.checked)

    Plotly.redraw("ErrorFilterPlot")

    // --- Error filter info ---
    render_filter_info("ErrorFilterInfo", pid_entry, error_tests, "Error_filter", "Notch_error")
}

// Populate a filter-info div with LPF cut-off and optional notch parameters.
// lpf_key / notch_key are property names from get_PID_param_names().
function render_filter_info(element_id, pid_entry, visible_sets, lpf_key, notch_key) {
    const el = document.getElementById(element_id)
    if (!el) return

    const sets = pid_entry.params.sets
    const prefix = pid_entry.params.prefix || ""

    // Collect rows for the tests whose PID windows contribute to this plot.
    const rows = []
    let has_logged_notch = false
    for (const i of visible_sets) {
        const set = sets[i]
        const lpf_val    = set[lpf_key]
        const notch_idx  = set[notch_key]

        const lpf_param_name   = prefix + (lpf_key   === "Target_filter" ? "FLTT" : "FLTE")
        const notch_param_name = prefix + (notch_key === "Notch_target"  ? "NTF"  : "NEF")

        let html = ""

        // LPF line
        if (lpf_val != null) {
            html += `<b>${lpf_param_name}</b> = ${lpf_val.toFixed(1)} Hz — 1st-order LPF cut-off frequency`
        }

        // Notch line (only when index != 0)
        if (notch_idx != null && notch_idx !== 0) {
            const n = Math.round(notch_idx)
            const fp = get_notch_settings(set, notch_key) || {}
            html += `<br><b>${notch_param_name}</b> = ${n} — `
            if (!is_notch_slot(fp)) {
                html += `FILT${n}_TYPE = ${fp.TYPE} (no notch configured)`
            } else if (fp.NOTCH_FREQ == null) {
                html += "Notch frequency was not logged for this interval"
            } else {
                has_logged_notch = true
                const q = fp.NOTCH_Q != null ? fp.NOTCH_Q.toFixed(2) : "?"
                const att = fp.NOTCH_ATT != null ? fp.NOTCH_ATT.toFixed(1) + " dB" : "?"
                html += `Logged notch configuration: FILT${n}_NOTCH_FREQ = ${fp.NOTCH_FREQ.toFixed(1)} Hz, &nbsp;`
                html += `FILT${n}_NOTCH_Q = ${q}, &nbsp;`
                html += `FILT${n}_NOTCH_ATT = ${att}`
            }
        }

        rows.push({ label: sets.length > 1 ? `Test ${i + 1}` : null, html })
    }

    if (rows.length === 0) { el.innerHTML = ""; return }

    // Check whether all rows are identical (skip test labels in that case)
    const all_same = rows.every(r => r.html === rows[0].html)

    let out = ""
    for (const row of rows) {
        if (!all_same && row.label) out += `<b>${row.label}:</b> `
        out += row.html
        if (!all_same) out += "<br>"
    }
    if (has_logged_notch) {
        out += "<p>The shaded band shows the logged configuration. After an edit to Q or attenuation alone, ArduPilot may keep the previous coefficients until the center frequency or controller sample rate changes.</p>"
    }
    el.innerHTML = out
}

// Update lines that are shown in FFT plot
function update_hidden(source) {

    function set_all_from_id(id, set_to) {

        var index
        for (let j = 0; j < fft_keys.length; j++) {
            const key = fft_keys[j]
            if (id.endsWith("_" + key)) {
                index = j
                break
            }
        }

        var i = index
        var set = 0
        while (i < fft_plot.data.length) {
            const show_set = document.getElementById("set_selection_" + set).checked
            fft_plot.data[i].visible = set_to && show_set
            i += fft_keys.length
            set += 1
        }

    }

    if (source.constructor.name == "HTMLLegendElement") {
        // Enable/disable multiple
        // Get all child checkboxes
        let checkboxes = source.parentElement.querySelectorAll("input[type=checkbox]")
        var checked = 0
        var enabled = 0
        for (let i=0; i<checkboxes.length; i++) {
            if (checkboxes[i].checked) {
                checked++
            }
            if (checkboxes[i].disabled == false) {
                enabled++
            }
        }
        // Invert the majority
        const check = checked < (enabled * 0.5)
        for (let i=0; i<checkboxes.length; i++) {
            set_all_from_id(checkboxes[i].id, check)
            checkboxes[i].checked = check
        }

    } else if (source.id.startsWith("set_selection_")) {
        const set = parseFloat(source.id.match(/\d+/g))
        const check = source.checked
        for (let j = 0; j < fft_keys.length; j++) {
            const show_key = document.getElementById("PIDX_" + fft_keys[j]).checked
            fft_plot.data[get_FFT_data_index(set, j)].visible = check && show_key
        }

        const set_index = set*2

        // Set mean plot
        step_plot.data[set_index+1].visible = check
        show_step_stats(last_step_stats)

        // See how many mean lines are showing and hide plot of all
        let visible_mean = 0
        let visible_set
        let j = 0
        while (j < step_plot.data.length) {
            step_plot.data[j].visible = false
            if (step_plot.data[j+1].visible) {
                visible_mean++
                visible_set = j
            }
            j += 2
        }

        // If only one mean line is shown then show all estimates for the mean
        if (visible_mean == 1) {
            step_plot.data[visible_set].visible = true
        }

        Plotly.redraw("step_plot")
        redraw_filter_plots()

    } else {
        set_all_from_id(source.id, source.checked)
    }

    Plotly.redraw("FFTPlot")

}

// Update flight data range and enable calculate when time range inputs are updated
function time_range_changed() {

    flight_data.layout.xaxis.range = [ parseFloat(document.getElementById("TimeStart").value),
                                       parseFloat(document.getElementById("TimeEnd").value)]
    flight_data.layout.xaxis.autorange = false
    Plotly.redraw("FlightData")

    document.getElementById('calculate').disabled = false
}

function get_PID_param_names(prefix) {
    return { 
        KP: {
            title: "KP",
            name: prefix + "P",
            decimalPlaces: 4,
        },
        KI: {
            title: "KI",
            name: prefix + "I",
            decimalPlaces: 4,
        },
        KD: {
            title: "KD",
            name: prefix + "D",
            decimalPlaces: 4,
        },
        FF: {
            title: "KFF",
            name: prefix + "FF",
            decimalPlaces: 4,
        },
        D_FF: {
            title: "KDFF",
            name: prefix + "D_FF",
            decimalPlaces: 4,
        },
        I_max: {
            title: "I Max",
            name: prefix + "IMAX",
            decimalPlaces: 4,
        },
        Target_filter: {
            title: "Target Filter (Hz)",
            name: prefix + "FLTT",
            decimalPlaces: 4,
        },
        Notch_target: {
            title: "Target Notch Index",
            name: prefix + "NTF",
            decimalPlaces: 0,
        },
        Error_filter: {
            title: "Error Filter (Hz)",
            name: prefix + "FLTE",
            decimalPlaces: 4,
        },
        Notch_error: {
            title: "Error Notch Index",
            name: prefix + "NEF",
            decimalPlaces: 0,
        },
        D_filter: {
            title: "D Filter (Hz)",
            name: prefix + "FLTD",
            decimalPlaces: 4,
        },
        Slew_max: {
            title: "Slew Max",
            name: prefix + "SMAX",
            decimalPlaces: 4,
        }
    }
}

// Split log data at parameter changes, gaps and sustained changes in logging rate.
function split_into_batches(PID_log_messages, index, time) {

    const batches = []
    const len = time.length
    const cadence_intervals = 8
    const cadence_ratio = 1.2

    // Record start and end time
    PID_log_messages[index].start_time = time[0]
    PID_log_messages[index].end_time = time[len - 1]
    if ((PID_log_messages.start_time == null) || (PID_log_messages[index].start_time < PID_log_messages.start_time)) {
        PID_log_messages.start_time = PID_log_messages[index].start_time
    }
    if ((PID_log_messages.end_time == null) || (PID_log_messages[index].end_time > PID_log_messages.end_time)) {
        PID_log_messages.end_time = PID_log_messages[index].end_time
    }

    function add_batch(param_set, batch_start, batch_end) {
        const count = batch_end - batch_start
        if (count < 64) return
        const sample_rate = (count - 1) / (time[batch_end - 1] - time[batch_start])
        batches.push({ param_set, sample_rate, batch_start, batch_end })
    }

    function starts_new_cadence(j, interval, previous_interval, end_time) {
        const faster_limit = previous_interval / cadence_ratio
        const slower_limit = previous_interval * cadence_ratio
        if (!(interval > 0 && previous_interval > 0) || (interval >= faster_limit && interval <= slower_limit)) {
            return false
        }

        // Confirm several similar intervals on the same side of the old cadence.
        // This lets us split at the first change without treating a late sample as a new rate.
        const slower = interval > slower_limit
        const min = slower ? Math.max(slower_limit, interval / cadence_ratio) : interval / cadence_ratio
        const max = slower ? interval * cadence_ratio : Math.min(faster_limit, interval * cadence_ratio)
        for (let k = j + 1; k < j + cadence_intervals; k++) {
            if (k >= len || time[k] >= end_time) return false
            const next_interval = time[k] - time[k - 1]
            if (next_interval < min || next_interval > max) return false
        }
        return true
    }

    let j = 0
    for (const [param_set, { start_time, end_time }] of PID_log_messages[index].params.sets.entries()) {
        // Skip samples between the first and last changes of a grouped retune.
        while (j < len && time[j] < start_time) j++
        let batch_start = j
        for (; j < len && time[j] < end_time; j++) {
            const count = j - batch_start
            if (count === 0) continue
            const interval = time[j] - time[j - 1]
            // Split when a sample gap exceeds five times the running average.
            const gap = interval * count > (time[j] - time[batch_start]) * 5
            const rate_change = !gap && count > cadence_intervals &&
                starts_new_cadence(j, interval, (time[j - 1] - time[batch_start]) / (count - 1), end_time)
            if (gap || rate_change) {
                add_batch(param_set, batch_start, j)
                batch_start = j
            }
        }
        add_batch(param_set, batch_start, j)
    }

    return batches
}

var PID_log_messages = []
async function load(log_file) {

    // Make sure imports are fully loaded before starting
    // This is needed when called from "open in"
    await import_done

    const start = performance.now()

    // Reset buttons and labels
    reset()

    let log = new DataflashParser()
    log.processData(log_file , [])

    open_in_update(log)

    // Get vehicle type
    const { build_type } = get_version_and_board(log)

    // Get PID object avalavle for vehicle type
    const rad2deg = 180.0 / Math.PI
    const degUnits = "deg /s"
    switch (build_type) {
        case 1: // Rover
            PID_log_messages = [
                {id: ["PIDS"], prefixes: ["ATC_STR_RAT_"], unitScale: rad2deg, units: degUnits },
                {id: ["PIDA"], prefixes: ["ATC_SPEED_"],   unitScale: 1.0,     units: "m / s" }
            ]
            break

        case 2: // Copter
            PID_log_messages = [
                {id: ["PIDR"],      prefixes: ["ATC_RAT_RLL_"], unitScale: rad2deg, units: degUnits },
                {id: ["PIDP"],      prefixes: ["ATC_RAT_PIT_"], unitScale: rad2deg, units: degUnits },
                {id: ["PIDY"],      prefixes: ["ATC_RAT_YAW_"], unitScale: rad2deg, units: degUnits },
                {id: ["RATE", "R"], prefixes: ["ATC_RAT_RLL_"], unitScale: rad2deg, units: degUnits, filter_pid_id: "PIDR" },
                {id: ["RATE", "P"], prefixes: ["ATC_RAT_PIT_"], unitScale: rad2deg, units: degUnits, filter_pid_id: "PIDP" },
                {id: ["RATE", "Y"], prefixes: ["ATC_RAT_YAW_"], unitScale: rad2deg, units: degUnits, filter_pid_id: "PIDY" }
            ]
            break

        case 3: // Plane
            PID_log_messages = [
                {id: ["PIDR"],      prefixes: ["RLL_RATE_"],    unitScale: 1.0,     units: degUnits },
                {id: ["PIDP"],      prefixes: ["PTCH_RATE_"],   unitScale: 1.0,     units: degUnits },
                {id: ["PIDY"],      prefixes: ["YAW_RATE_"],    unitScale: 1.0,     units: degUnits },
                {id: ["PIQR"],      prefixes: ["Q_A_RAT_RLL_"], unitScale: rad2deg, units: degUnits },
                {id: ["PIQP"],      prefixes: ["Q_A_RAT_PIT_"], unitScale: rad2deg, units: degUnits },
                {id: ["PIQY"],      prefixes: ["Q_A_RAT_YAW_"], unitScale: rad2deg, units: degUnits },
                {id: ["RATE", "R"], prefixes: ["Q_A_RAT_RLL_"], unitScale: rad2deg, units: degUnits, filter_pid_id: "PIQR" },
                {id: ["RATE", "P"], prefixes: ["Q_A_RAT_PIT_"], unitScale: rad2deg, units: degUnits, filter_pid_id: "PIQP" },
                {id: ["RATE", "Y"], prefixes: ["Q_A_RAT_YAW_"], unitScale: rad2deg, units: degUnits, filter_pid_id: "PIQY" },
            ]
            break

        default:
            alert("Vehicle Type not supported")
            return
    }


    // Set flags for no data
    PID_log_messages.have_data = false
    for (let i = 0; i < PID_log_messages.length; i++) {
        PID_log_messages[i].have_data = false
    }

    // micro seconds to seconds helpers
    const US2S = 1 / 1000000
    function TimeUS_to_seconds(TimeUS) {
        return array_scale(TimeUS, US2S)
    }

    // Load params, split for any changes
    const PARM = log.get('PARM')

    // Identify the global notch parameters and replay their values alongside the axis parameters.
    const notch_params = new Map()
    for (const name of new Set(PARM.Name)) {
        const match = name.match(/^FILT(\d+)_(TYPE|NOTCH_FREQ|NOTCH_Q|NOTCH_ATT)$/)
        if (match) notch_params.set(name, { slot: Number(match[1]), field: match[2] })
    }
    const filter_pid_ids = new Set(PID_log_messages.map(entry => entry.filter_pid_id))
    let first_filter_sample_us = Infinity
    if (notch_params.size > 0) {
        for (const id of ["RATE", ...filter_pid_ids]) {
            if (id != null && id in log.messageTypes) {
                first_filter_sample_us = Math.min(first_filter_sample_us, log.get(id, "TimeUS")?.[0] ?? Infinity)
            }
        }
    }

    for (const entry of PID_log_messages) {
        entry.params = { prefix: null, sets: [] }
        const tracks_notches = entry.filter_pid_id != null || filter_pid_ids.has(entry.id[0])
        for (const prefix of entry.prefixes) {

            const names = get_PID_param_names(prefix)
            const pid_keys = new Map(Object.entries(names).map(([key, param]) => [param.name, key]))

            const param_values = { start_time: 0, notches: {} }
            for (const name in names) {
                param_values[name] = null
            }

            let found_param = false
            let last_set_end
            for (let j = 0; j < PARM.Name.length; j++) {
                const param_name = PARM.Name[j]
                const key = pid_keys.get(param_name)
                const notch = tracks_notches ? notch_params.get(param_name) : undefined
                if (key == null && notch == null) continue

                const time_us = PARM.TimeUS[j]
                const time = time_us * US2S
                const value = PARM.Value[j]
                const slot = notch == null ? undefined : param_values.notches[notch.slot]
                const previous = notch == null ? param_values[key] : slot?.[notch.field]
                const affects_test = notch == null || ((notch.field === "TYPE" || is_notch_slot(slot)) &&
                    (notch.slot === Math.round(param_values.Notch_target) || notch.slot === Math.round(param_values.Notch_error)))
                // Startup snapshots include the parameter default. Older logs may only have timestamps.
                // A first runtime value must not be assigned to windows before it was recorded.
                const runtime_notch = notch != null && time_us > first_filter_sample_us && !Number.isFinite(PARM.Default?.[j])
                if (affects_test && (previous != null || runtime_notch) && previous !== value) {
                    if (last_set_end == null || time - last_set_end > 1.0) {
                        // Save the old settings before the first change in a group.
                        last_set_end = time
                        entry.params.sets.push({ ...param_values, end_time: time })
                    }
                    // Group nearby changes and leave out the samples during the retune.
                    param_values.start_time = time
                }

                if (notch == null) {
                    found_param = true
                    param_values[key] = value
                } else if (previous !== value) {
                    // Replace only the changed slot so saved tests keep their snapshots.
                    param_values.notches = {
                        ...param_values.notches,
                        [notch.slot]: { ...slot, [notch.field]: value },
                    }
                }
            }
            if (found_param) {
                // Push the final set
                entry.params.sets.push({ ...param_values, end_time: Infinity })
                entry.params.prefix = prefix
                // could lock onto a set of param prefixes per vehicle to speed up the search
                break
            }
        }
    }

    // Load each log msg type
    PID_log_messages.start_time = null
    PID_log_messages.end_time = null
    for (let i = 0; i < PID_log_messages.length; i++) {
        if (PID_log_messages[i].params.prefix == null) {
            // Don't load if we don't have params
            continue
        }
        const id = PID_log_messages[i].id[0]
        if (!(id in log.messageTypes)) {
            // Dont have log message
            continue
        }
        const log_msg = log.get(id)

        const is_RATE_msg = id === "RATE"

        const time = TimeUS_to_seconds(log_msg.TimeUS)

        const batches = split_into_batches(PID_log_messages, i, time)

        if (batches.length > 0) {
            // load from batches
            PID_log_messages[i].sets = []
            for (const batch of batches) {
                if (PID_log_messages[i].sets[batch.param_set] == null) {
                    PID_log_messages[i].sets[batch.param_set] = []
                }
                if (is_RATE_msg) {
                    const axis_prefix = PID_log_messages[i].id[1]
                    // Note that is not quite the same, PID logs report the filtered target value where as RATE gets the raw
                    PID_log_messages[i].sets[batch.param_set].push({ time: time.slice(batch.batch_start, batch.batch_end),
                                                                     sample_rate: batch.sample_rate,
                                                                     Tar: Array.from(log_msg[axis_prefix + "Des"].slice(batch.batch_start, batch.batch_end)),
                                                                     Act: Array.from(log_msg[axis_prefix        ].slice(batch.batch_start, batch.batch_end)),
                                                                     Out: Array.from(log_msg[axis_prefix + "Out"].slice(batch.batch_start, batch.batch_end))})

                } else {
                    // Read in and apply unit scale
                    PID_log_messages[i].sets[batch.param_set].push({ time: time.slice(batch.batch_start, batch.batch_end),
                                                                     sample_rate: batch.sample_rate,
                                                                     Tar: array_scale(Array.from(log_msg.Tar.slice(batch.batch_start, batch.batch_end)), PID_log_messages[i].unitScale),
                                                                     Act: array_scale(Array.from(log_msg.Act.slice(batch.batch_start, batch.batch_end)), PID_log_messages[i].unitScale),
                                                                     Err: array_scale(Array.from(log_msg.Err.slice(batch.batch_start, batch.batch_end)), PID_log_messages[i].unitScale),
                                                                     P:   Array.from(log_msg.P.slice(batch.batch_start, batch.batch_end)),
                                                                     I:   Array.from(log_msg.I.slice(batch.batch_start, batch.batch_end)),
                                                                     D:   Array.from(log_msg.D.slice(batch.batch_start, batch.batch_end)),
                                                                     FF:  Array.from(log_msg.FF.slice(batch.batch_start, batch.batch_end)),
                                                                     DFF: ("DFF" in log_msg) ? Array.from(log_msg.DFF.slice(batch.batch_start, batch.batch_end)) : null,
                    })
                }
            }


            // Enable UI elements
            let ele = document.getElementById("type_" + PID_log_messages[i].id.join("_"))
            ele.disabled = false
            if (!PID_log_messages.have_data) {
                // This is the first item to have data, select it
                ele.checked = true
            }

            // Set valid data flags
            PID_log_messages[i].have_data = true
            PID_log_messages.have_data = true
        }
    }

    if (!PID_log_messages.have_data) {
        alert("No PID or RATE log messages found")
        return
    }

    // Plot flight data from log
    if ("ATT" in log.messageTypes) {
        const ATT_time = TimeUS_to_seconds(log.get("ATT", "TimeUS"))
        flight_data.data[0].x = ATT_time
        flight_data.data[0].y = log.get("ATT", "Roll")

        flight_data.data[1].x = ATT_time
        flight_data.data[1].y = log.get("ATT", "Pitch")
    }


    if ("RATE" in log.messageTypes) {
        flight_data.data[2].x = TimeUS_to_seconds(log.get("RATE", "TimeUS"))
        flight_data.data[2].y = log.get("RATE", "AOut")
    }

    if ("POS" in log.messageTypes) {
        flight_data.data[3].x = TimeUS_to_seconds(log.get("POS", "TimeUS"))
        flight_data.data[3].y = log.get("POS", "RelHomeAlt")
    }

    Plotly.redraw("FlightData")

    // Caculate output
    for (var PID of PID_log_messages) {
        if (!PID.have_data) {
            continue
        }
        for (var set of PID.sets) {
            if (set == null) {
                // No data for this set
                continue
            }
            for (var batch of set) {
                if ("Out" in batch) {
                    // Have output directly from log when using RATE msg
                    continue
                }
                const len = batch.P.length
                batch.Out = new Array(len)
                for (let i = 0; i<len; i++) {
                    batch.Out[i] = batch.P[i] + batch.I[i] + batch.D[i] + batch.FF[i] + (batch.DFF != null ? batch.DFF[i] : 0)
                }
            }
        }
    }

    // Update ranges of start and end time
    let start_time = Math.floor(PID_log_messages.start_time)
    let end_time = Math.ceil(PID_log_messages.end_time)

    var start_input = document.getElementById("TimeStart")
    start_input.disabled = false;
    start_input.min = start_time
    start_input.value = start_time
    start_input.max = end_time

    var end_input = document.getElementById("TimeEnd")
    end_input.disabled = false;
    end_input.min = start_time
    end_input.value = end_time
    end_input.max = end_time

    // Calculate FFT
    calculate()

    // Setup the selected axis
    setup_axis()

    const end = performance.now();
    console.log(`Load took: ${end - start} ms`);
}

// Setup the selected axis
function setup_axis() {

    // Show param values
    add_param_sets()

    // Setup FFT data
    setup_FFT_data()

    // Plot
    redraw()
}
