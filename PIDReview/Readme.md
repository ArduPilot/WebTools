# PID Review

A browser-based tool for analysing ArduPilot flight logs and evaluating PID tuning and PID notch filters quality.

## Requirements

Set the **PID** bit of the `LOG_BITMASK` parameter before flying to record PID messages (`PIDR`, `PIDP`, `PIDY`, `PIQR`, `PIQP`, `PIQY`, `PIDS`, `PIDA`) and enable the full set of analysis features.
When PID messages are unavailable, the tool can fall back to the less detailed `RATE` messages where supported;
`RATE` logging is enabled by default.
Without either usable PID or RATE messages, the tool will have no data to analyse.

In Mission Planner, open **CONFIG → Full Parameter List** to edit `LOG_BITMASK`.
ArduPilot Methodic Configurator enables the PID bit automatically during [PID notch tuning](https://ardupilot.github.io/MethodicConfigurator/TUNING_GUIDE_ArduCopter#842-pid-notch-tuning).

### Logging for notch analysis

On ArduCopter without the fast rate thread, enabling **PID** alone can record PID messages at just 10 Hz. That gives an FFT limit of 5 Hz, below the documented notch center range.
To log both `RATE` and the rate PID messages faster, enable **Fast Attitude** (bit 0) as well as **PID** (bit 12) in `LOG_BITMASK`, keeping your other logging bits set. Without the fast rate thread, this normally logs both streams at the main loop rate.

After loading the log, choose the test and time range, set the frequency unit to **Hz**, and click **Calculate** if needed. Check that both traces in the filter plot extend past the upper edge of the notch band. Use the last data point on each trace; the plot axis or shaded band can extend beyond the measured data.
The upper edge is `center + center / (2 × Q)`. For example, an 80 Hz notch with Q=4 spans 70–90 Hz, so each stream used for the comparison needs to be logged above 180 Hz. The target plot is limited by the slower of `RATE` and PID; the error plot uses PID only.

If the traces stop short of the band, check for logging limits such as `LOG_FILE_RATEMAX` on file logs and record a new log at a sufficient rate. Changing the FFT window size changes frequency resolution, but does not raise the maximum frequency.

## Supported vehicles

| Vehicle | Axes / controllers |
|---------|--------------------|
| Copter | Roll, Pitch, Yaw rate PIDs (`PIDR/P/Y`) and raw RATE (`RATE R/P/Y`) |
| Plane | Roll, Pitch, Yaw rate PIDs (`PIDR/P/Y`), VTOL rate PIDs (`PIQR/P/Y`) and VTOL RATE |
| Rover | Steering rate (`PIDS`) and speed (`PIDA`) controllers |

### ArduCopter angle rate control loop

For this vehicle type, here is the annotated signal diagram:

![ArduCopter angle rate control loop](ArduCopter_angle_rate_control_loop.drawio.png)

## How to use

1. Open the tool in a browser and load a `.bin` log file using the file picker or the **Open In** button (when launched from a GCS).
2. Select the axis / controller to analyse using the radio buttons in the **Axis** panel.
3. Optionally narrow the analysis window using the **Start / End** time inputs or by zooming into the **Flight Data** plot and dragging the range slider.
4. Click **Calculate** to run the FFT. The button is re-enabled automatically whenever the time range or window size is changed.

## Plots

### Flight Data

Overview of roll, pitch, throttle and altitude for the whole flight.
Use the range slider to set the analysis time window.

### Time Domain

- **Inputs** – target, actual and error signals in the time domain, in deg/s.
- **Outputs** – individual PID components (P, I, D, FF) and total output in the time domain.

Multiple test sections (caused by in-flight parameter changes) are shown with coloured background rectangles and can be toggled on/off individually in the **Tests** table.

### Frequency Domain (FFT)

Averaged windowed FFT of the selected PID signals over the chosen time range.
Each signal (Target, Actual, Error, P, I, D, FF, DFF, Output) can be shown or hidden independently.

- **Amplitude scale** – Linear, dB, or Power Spectral Density (PSD).
- **Frequency scale** – Linear or logarithmic, in Hz or RPM.
- **Window size** – Controls FFT frequency resolution; must be a power of two. Changing it re-enables the Calculate button.

The **Logging rate** and **Frequency resolution** fields below the checkboxes reflect the actual sample rate and bin width of the computed FFT.

The target and error filter plots appear independently. Each requires a positive low-pass cutoff or a valid notch in at least one test in the selected time range.
For logs with multiple tests, each test has its own traces in the colour shown in the **Tests** table. Dashed lines show unfiltered signals and solid lines show filtered signals. PID Review averages FFT windows within each test separately.
The orange **Notch bandwidth** band spans the configured width around the dotted center line. Its width is the center frequency divided by Q.

### Rate PID Target Filters *(Copter and QuadPlane VTOL)*

These filters remove noise from the desired PID target input.
The (optional) low pass filter limits the bandwidth of the PID input signal.
The (optional) notch filter removes vehicle frame resonance (RPM independent noise).

This graph shows the effect of the **target filters** (`FLTT` and `NTF` under `ATC_RAT_*` for Copter and `Q_A_RAT_*` for QuadPlane VTOL) by overlaying:

- **Unfiltered target** – the raw rate demand from the `RATE` log message (`RDes`, `PDes`, `YDes`), processed at the RATE message sample rate.
- **Filtered target** – the demand after the target filter, as seen by the rate PID controller (`PIDR/P/Y.Tar` for Copter, `PIQR/P/Y.Tar` for QuadPlane VTOL).

The target comparison uses only FFT windows where both messages cover the same time interval within a selected test.
Both spectra use the same window duration at their native logging rates and show only frequencies supported by both streams.
If the streams require different sample counts for that duration, the plot warns that aliasing can make their spectra differ even with filters off. Use logs with matching RATE and PID sampling rates to assess target filter attenuation.
If only one stream has usable windows in a test, its spectrum is shown on its own with a notice.

### Rate PID Error Filters *(Copter and QuadPlane VTOL)*

These filters remove noise from the calculated control-loop error signal.
The (optional) low pass filter limits the bandwidth of the error signal.
The (optional) notch filter removes vehicle frame resonance (RPM independent noise).

This graph shows the effect of the **error filters** (`FLTE` and `NEF` under the same controller prefixes) by overlaying:

- **Unfiltered error** – the raw error (Tar − Act) computed from the PID log message, before the error filter.
- **Filtered error** – the error after the filter, as used by the rate PID controller (`PIDR/P/Y.Err` for Copter, `PIQR/P/Y.Err` for QuadPlane VTOL).

On QuadPlane, select a VTOL PID axis or its matching RATE axis. The filter comparisons are unavailable for fixed-wing PID axes.
Both filter plots share the same frequency axis zoom/pan as the main FFT plot.
A sustained change in sample spacing starts a new FFT batch within the same test, even when there is no gap in the log.
Each filter spectrum stops at half the lowest logging rate used in its average.
Use **Start / End** and the **Tests** checkboxes to choose which windows contribute to the filter spectra. The window's center must fall inside the selected time range.
The filter markers and settings below a plot describe only the tests whose PID windows contribute to that plot.
Changing the slot type, frequency, Q or attenuation of a selected notch starts a new test, even when its slot number stays the same. The plots leave the band unmarked if the slot was not configured as a notch or its frequency was not yet known.
The band describes the logged configuration. If only Q or attenuation changes, ArduPilot may keep using the previous filter coefficients until the notch center frequency or controller sample rate changes. The new test boundary marks the parameter edit; it does not establish when the new coefficients took effect.

### Step Response *(Roll / Pitch / Yaw axes only)*

Estimates the closed-loop step response from the flight data using a Wiener-filter / transfer-function approach between the target and actual signals.
Individual window estimates are shown in grey; the mean response is shown as a coloured line.
Useful for evaluating rise time, overshoot, and overall damping without requiring a dedicated step-input manoeuver.

### PID Spectrogram

Time–frequency heatmap of the selected PID component.
Shows how the spectral content of the control signal evolves throughout the flight, making it easy to spot resonances that appear only at certain throttle levels or flight phases.
