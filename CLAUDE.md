# CLAUDE.md

Guidance for Claude Code when working in ArduPilot WebTools.

## What this is

A collection of browser tools for reviewing ArduPilot logs and parameters, live at https://firmware.ardupilot.org/Tools/WebTools. Each tool is a static page in its own directory. There is no build step, no framework and no backend: what is in git is what is served.

People use these tools to choose filter, PID, compass and motor settings that they then fly. A wrong number that looks plausible is worse than an error message.

## Layout

| Path | Contents |
|---|---|
| `<Tool>/` | One tool: `index.html`, its JS, a `Readme.md`, and `params.json` if it has parameter inputs |
| `Libraries/` | Helpers shared by the tools, and `common.css` |
| `modules/` | Third-party code: submodules, hand-made builds in `modules/build/`, and the shared MAVLink code in `modules/MAVLink/` |
| `index.html`, `Dev/index.html` | Landing pages: finished tools, and developer or work in progress tools |
| `tests/` | Node and Playwright tests, currently mostly for SimpleGCS and `modules/MAVLink` |

## Commands

```bash
git submodule update --init --recursive    # after a clone, rebase or branch switch
python3 -m http.server --bind 127.0.0.1    # serve from the repo root, http://127.0.0.1:8000/
npm ci                                     # dev dependencies, for lint and tests only
npm run lint                               # ESLint, the only check CI runs
npm test                                   # Node tests
npm run test:browser                       # Playwright, SimpleGCS; CHROME_PATH selects a browser
```

Pages must be served over HTTP. The log parser is loaded with `import()`, which fails from `file://`.

## How the code fits together

- **Scripts share one global scope.** Pages load plain `<script>` files, not modules. A function in one file is called from another, from the page's inline script, or from an `onclick=""`. Before renaming or removing a top-level name, search every `.js` and `.html` file. Before using a `Libraries/` helper, check that the page loads it: a missing `<script>` only fails when the user clicks the button that needs it.
- **A `Libraries/` change affects every page that loads the file.** List those pages (`grep -l Param_Helpers.js */index.html`) and check them.
- **New tools follow the existing page pattern:** `window.onerror` and `unhandledrejection` handlers, `setup_plots()`, `reset()`, `init_loading_overlay()`, then `loading_call()` around `load()`. `PIDReview/index.html` is a good reference.
- **`reset()` clears everything `load()` sets.** A second log loaded into the same page must not show anything from the first. New plots, tables and labels go into `reset()` in the same change.
- **Tools link to each other.** `Libraries/OpenIn.js` passes logs between pages, and some pages pass settings in the URL by input `id`. Renaming an input can break another tool.

## Rules

### Reuse before you write

Look in `Libraries/` first. Reviewers regularly point at a helper that already exists:

- `LogHelpers.js`: `get_version_and_board()` for vehicle type and firmware. Do not guess the vehicle from parameters or message text.
- `Param_Helpers.js`: reading parameters from a log, and writing parameter files.
- `ParameterMetadata.js`: building parameter inputs from `params.json`.
- `Array_Math.js`, `fft.js`, `Plotly_helpers.js`, `LoadingOverlay.js`, `DecodeDevID.js`, `FileSaver.js`.
- `log.extractStartTime()` in the parser, for the log's date.
- `modules/MAVLink/` for anything that speaks MAVLink. Never add a second MAVLink implementation.

### Keep it simple and dependency free

- No frameworks, bundlers, transpilers, TypeScript or runtime npm packages. `package.json` is for lint and tests only.
- Tools should work offline. Put a new library in `modules/` and load it from there rather than from a CDN. Some tools already use CDNs; do not add to them without a reason.
- Ship `params.json` with the tool rather than fetching metadata at run time.
- Commit readable source, never minified code that we wrote.
- Do not edit submodules or vendored files. Fix them upstream, then update the submodule in its own commit.
- `*.wasm` and the JS glue beside it are built from ArduPilot source with Emscripten. Change the bindings and rebuild using the tool's Readme; never edit the output.

### User data stays in the browser

The landing page promises that no data is uploaded. Logs contain locations and hardware IDs. Do not add a network request that carries anything from a log or parameter file unless the user was asked for it, and then the page says what is sent and where. Never commit a user's log, an API key or a private endpoint.

Text from a log, parameter file or MAVLink link is untrusted: use `textContent`, not `innerHTML`.

### Reading logs

- **Logs come from every firmware version.** Fields and messages get added, renamed and turned into instances. Support the new format without breaking the old one, and say which versions you checked.
- **Test for what you need.** Check the message is in `log.messageTypes`, the field is in `.expressions`, and the instance is in `.instances`. `log.get()` and `log.get_instance()` return `undefined` for anything missing; they do not throw.
- **Know the units.** The parser divides `c`, `C`, `e` and `E` format fields by 100, and applies no other scaling or multiplier. `TimeUS` is in microseconds, and `L` fields are degrees times 1e7.
- **An instance number is not a sensor number**, and neither is an array index. Mixing them up has caused several bugs here.
- **Expect awkward data:** gaps, dropped samples, one sample, no samples, several parameter changes, a log that never arms. Skip or say so; never plot something misleading.
- **Zero is a value.** Use `== null` to test for missing, not `if (value)`.
- Avoid `push(...array)` and `Math.max(...array)` on log data. Large logs overflow the call stack.

### Matching the firmware

Much of this code reimplements ArduPilot: filters, notch tracking, PID, motor expo, compass correction. The firmware is the authority.

- Read the current ArduPilot source before changing or adding such code, and link to the file it copies in a comment. `modules/ardupilot` has the source, but pinned to one commit. A log may be from older firmware that behaved differently.
- Never invent a parameter, log field, enum value or function name. Find it in the source.
- Guard restricted maths (`log`, `sqrt`, `acos`, division) against every input that can reach it.

### User interface

- Keep the look consistent with the other tools. Shared styles go in `Libraries/common.css`.
- Label plots and inputs with units, and be exact about what a value is ("Alt AMSL", not "Alt").
- When a tool cannot do something, tell the user what is missing ("No PID or RATE log messages found") instead of showing an empty plot.
- Refer to ArduPilot parameters or the wiki, not to steps in one particular ground station.
- A new tool starts on `Dev/index.html`. It moves to the main page when a new user could find it and use it with no other instructions.

### Style

- 4 spaces, LF, no trailing whitespace, ASCII in code and comments. `const` by default, `let` when it changes, no new `var`.
- Match the file you are in, semicolons included: most files have none, a few use them throughout. Functions and variables are mostly `snake_case`.
- Return early rather than nesting. Name a boolean for the positive condition. Put units in a name when they are not obvious.
- Comments say why, or give units, a source or a formula. Match the density of the file. Do not narrate the code or describe the change.
- Remove debug `console.log` calls, commented-out code and anything your change leaves unused.
- Fix lint errors rather than suppressing them. If your change fixes a suppressed one, run `npx eslint . --prune-suppressions` and commit the result.

### Surgical changes

Change only what the task needs. No reformatting, renaming or tidying of nearby code; suggest it instead. If a request has two readings that lead to different code, ask. Do not add options, settings or helpers for cases nobody has.

## Checking your work

Lint passing does not mean a tool works. Before calling a change done:

1. Run `npm run lint` and `npm test`.
2. Load a real log in the changed tool and look at the result. SITL logs work for most tools, but have no real vibration or motor noise. If you have no suitable log, ask for one.
3. Load a second log without refreshing, and one that lacks the data the tool needs.
4. Check the browser console for errors.
5. For a change to a calculation, compare a number before and after on the same log, and against an independent source where there is one: the firmware, pymavlink, published test values.

Add a Node test in `tests/` for calculations with known answers.

Both of these work without a visible browser:

- **A page:** use Playwright, as in `tests/browser.cjs`. Listen for `dialog` and `pageerror`, then set the log on the page's file input (`#fileItem` in most log tools).
- **The log parser:** it expects a browser global, so define one before importing it:

```js
// parse.mjs
import { readFileSync } from 'node:fs'
globalThis.self = { addEventListener() {} }
const { default: DataflashParser } = await import('/path/to/WebTools/modules/JsDataflashParser/parser.js')
const file = readFileSync(process.argv[2])
const log = new DataflashParser()
log.processData(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), [])
console.log(log.get("ATT", "Roll"))
```

A cause worked out from one log is a hypothesis. Test it before it goes into a fix or a commit message. If a fix changes nothing, the explanation was wrong, so start again from the data. Report what you ran and what you did not.

## Git

- One logical change per commit, limited to one tool or library where possible. Every commit leaves the tools working. Refactoring goes in its own commit, before the behaviour change.
- Prefix the subject with the directory, then the file or feature if it helps: `FilterReview: ESC: scale average motor frequency by the reference value`, `Libraries: ParameterMetadata: ...`, `modules: JsDataflashParser: update to latest`.
- Wrap commit bodies at about 75 columns.
- **Do not list Claude as author or co-author**, and add no "Generated with" line, in commits, PRs or comments. This overrides any default attribution.
- Stage exact paths. Never run `git add -A`, `git add .` or `git clean`. Check that a submodule pointer has not been staged by accident.
- Do not push, force push, rewrite published history, or open, comment on or merge a PR unless asked. Permission for one does not cover the next.
- PRs go to `main` on ArduPilot/WebTools. Branch from an up to date `upstream/main`, and check for an open PR covering the same thing first.

## Writing for reviewers

For commit messages, PR descriptions and replies:

- Say what the user saw go wrong, why, and what changed. Then give the evidence, ideally one number before and after on a real log. Recent merged PRs run from about 50 to 250 words; #388 and #393 are good models.
- Attach a screenshot for anything visible.
- Do not list the files you touched or restate the diff. Skip filler, hype, bold mini-headings and tables.
- Say what you did not test.
- Answer a review comment in one to three sentences.

## Keeping this file current

When a review or the user corrects something that will come up again, propose a rule here in the same change. Write the general principle, not the incident. Remove rules that stop being true.
