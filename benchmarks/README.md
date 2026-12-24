# Naos runtime benchmarks

Browser benchmarks for the code Naos generates and the runtime kernel it
runs on. They measure execution time in the page, not compiler speed. The suite exists to compare two builds of Naos (A/B) reliably and to compare
Naos against a hand-optimized vanilla floor, against other frameworks
(Solid, Svelte, Vue, Vue Vapor, Lit, React, Preact, ivi, blockdom), and on
large virtualized lists against CSS `content-visibility` (`naos-cv`) and
`@tanstack/virtual-core` (`tanstack`).

All commands run from `benchmarks/` (or with `pnpm --filter @naos-ui/benchmarks`).
A fresh checkout or worktree needs `pnpm install` once.

## Quick start

```sh
pnpm bench:build                      # build dist/current (rebuilds the Naos toolchain first)
pnpm bench                            # full suite for dist/current, 15 samples per op
pnpm bench --quick --bench table      # 6 samples, one benchmark
pnpm bench --list                     # benchmarks, operations, repetitions, throttling factors
```

`pnpm bench:build` builds every framework in `apps/`; the reference
frameworks add about two seconds. For a Naos A/B run pass `--framework naos`
(or `naos,vanilla`) to `pnpm bench`, otherwise every framework in the variant
is measured.

### Compare two builds (A/B)

A built variant is a self-contained static directory (runtime bundled in). It
stays valid when the sources change, so keep a baseline around and compare
any later build, also from another worktree, against it:

```sh
# once, on the unmodified tree
pnpm bench:build --label baseline                 # -> benchmarks/dist/baseline

# after changing packages/runtime or the compiler (in any worktree)
pnpm bench:build --label current                  # -> <that worktree>/benchmarks/dist/current

pnpm bench --quick --framework naos \
  --variant base=/abs/path/to/benchmarks/dist/baseline \
  --variant exp=/abs/path/to/other-worktree/benchmarks/dist/current \
  --out results/exp.json
```

The first `--variant` is the reference. Samples of all variants are
interleaved (a seeded random order in even rounds, its mirror image in odd
rounds) so machine drift and position effects hit every variant equally. The comparison prints, per operation, the median per
variant, the relative delta and the 95% bootstrap interval of that delta,
followed by geometric means per framework and per benchmark. `*` marks a
delta whose 99% interval excludes 0, `**` one whose 99.9% interval does
(`**` needs at least 8 samples per variant, so `--quick` shows at most `*`). A
95% interval that merely excludes 0 is not marked: with about 50 operations
that happens by chance for a handful of them (2 to 6 of 52 in A/A runs of
identical builds, none at 99%). Randomly splitting the samples of an A/A run
flags about 0.7% of the operations with `*`, so expect one spurious `*` in
every two or three full runs and no spurious `**` (the runner prints the
expected number under each table). Trust `**`, effects that repeat, and the
geometric means; expect unmarked per-operation deltas of up to about ±4%
between identical builds on a busy machine. Operations under 1 ms can move
more (their frame time is bimodal when the machine load shifts; a 0.7 ms
operation showed 14% between identical builds, unmarked).

Passing the same directory twice (`--variant a=dir --variant b=dir`) is an
A/A test and shows the noise floor of the machine at that moment.

`pnpm bench:build` flags: `--label <name>` (default `current`), `--out <dir>`,
`--minify`, `--framework naos,vanilla` (rebuild only these), `--skip-deps`
(skip rebuilding the native compiler and the core/runtime/compiler/vite
packages; only safe when none of them changed).

`pnpm bench` flags: `--variant name=/abs/dir` (repeatable), `--bench`,
`--framework`, `--ops` (`op` or `bench/op`), `--samples N`, `--quick`,
`--throttle` / `--no-throttle`, `--memory`, `--metric total|script`,
`--out file.json`, `--seed N`, `--markdown`, `--details`, `--interleave`,
`--profile`, `--profile-dir`, `--list`.

### Compare frameworks

```sh
pnpm bench:build --label reference
pnpm bench --variant ref=$PWD/dist/reference --bench table,todomvc --interleave \
  --out results/reference.json
```

Without `--interleave` the samples of one framework are taken back to back,
framework after framework. That is fine for an A/B run (the two builds of a
framework are still interleaved), but between frameworks it lets machine
drift look like a difference. `--interleave` puts all frameworks of an
operation into the same rotation (random order in even rounds, mirrored in
odd rounds), so every framework is sampled once per round under the same
conditions. The per-variant table then lists total and script medians per
framework, the ratio to `vanilla` per operation and the geometric mean of
those ratios.

### Profile

```sh
pnpm bench --profile --framework naos --bench table --ops swap
node runner/profile-top.mjs profiles/current/naos-table-swap.cpuprofile --top 30
```

`--profile` records one V8 CPU profile (50 µs sampling interval) per
operation for the first variant, without CPU throttling, into
`profiles/<variant>/<framework>-<bench>-<op>.cpuprofile`. The files open in
Chrome DevTools (Performance panel) and `profile-top.mjs` prints the top
functions by self and total time. `(program)` is native browser work (style,
layout, paint), `(idle)` is excluded from the percentages, and so is the
driver's own verification work (reported as one number). A profile covers
all repetitions of the operation. Builds are unminified by default, so
function names are readable.

## What is measured

| benchmark          | what it stresses                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------- |
| `table`            | js-framework-benchmark keyed table: create/replace/append/update/select/swap/remove/clear rows in a `<For>`    |
| `table-components` | the same table, but the label cell of every row is a child component (per-instance component cost in a list)   |
| `todomvc`          | TodoMVC with a child component per item; Speedometer-3-style add/complete/delete of 100 items, filters, toggle |
| `components`       | mount 1,000 / 10,000 small stateful components, update props on all, update state on all, unmount              |
| `bindings`         | one component with 2,000 bindings over 20 state sources; one source changes per tick (fine-grained update)                                        |
| `virtual-list`     | fixed-height virtualized list of 10k / 100k / 1M rows: mount, page scroll, fling to end, jump to middle, filter 10%, update every 10th row (`<For virtual>`) |
| `form`             | registration form with 48 / 480 validated fields, one component per field: open, close, type, fill in and submit, show 320 errors, reset, add fields |
| `chat`             | five conversations of 200 messages: switch, type, send, and a reply that streams in 200 chunks               |
| `news`             | server-rendered page with 100 articles: hydrate, save an article, filter, load 100 more                        |
| `dbmon`            | 100 database rows whose data is completely replaced on every tick                                              |

`vanilla` implements `table`, `todomvc`, `form`, `chat`, `news` and `dbmon` by
hand (template cloning, event delegation, direct node writes) as the practical
speed floor.

The last four benchmarks are written for this suite. Their scenarios are
common in other suites: the benchmark apps of
[Octane](https://github.com/octanejs/octane) gave the idea for the form, the
streaming chat and the hydrated news page, and `dbmon` is the classic database
monitor demo. No code was taken over, and the numbers are not comparable with
those of other suites.

For `virtual-list`, two comparison apps live alongside `apps/naos/virtual-list`:

| app        | packages / approach                                                                 |
| ---------- | ----------------------------------------------------------------------------------- |
| `naos-cv`  | Naos `<For>` without `virtual`, using CSS `content-visibility: auto` (`.cv-mode`)   |
| `tanstack` | Vanilla JS + `@tanstack/virtual-core` (`Virtualizer`) with spacer elements          |

### Reference frameworks

`table`, `todomvc`, `form`, `chat`, `news` and `dbmon` are also implemented in
other frameworks, each in `apps/<framework>/` (`ivi` and `blockdom` only have
the table). The table apps are ports of the keyed implementations in
[js-framework-benchmark](https://github.com/krausest/js-framework-benchmark)
and keep their optimizations; the other apps are written for this suite,
with one component per item, field, message or article like the Naos apps.
They use the data model of the framework's TodoMVC app: immutable data for
React, Lit and Naos, a signal or ref per value that changes for the others.

| framework   | packages                                 | table (ported from)                                                 | todomvc data model                                          |
| ----------- | ---------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------- |
| `solid`     | `solid-js` 2, `@solidjs/web`             | `solid-next`: label signal per row, selection store, `textContent`  | list signal, `completed` signal per todo                    |
| `svelte`    | `svelte` 5 (runes)                       | `svelte`: `$state.raw` list, raw label state per row                | `$state.raw` list, class with a reactive `completed` field  |
| `vue`       | `vue` 3.5                                | `vue`: `shallowRef` list, `v-memo` rows                             | `shallowRef` list, `shallowReactive` todos                  |
| `vue-vapor` | `vue` 3.6 release candidate (Vapor mode) | `vue-vapor`: `shallowRef` list, label ref per row, delegated clicks | same source as `vue`, compiled with `<script setup vapor>`  |
| `lit`       | `lit` 3 (shadow DOM)                     | `lit`: `repeat` keyed by id, delegated click listener               | immutable todos, `repeat`, a custom element per item        |
| `react`     | `react` 19, `react-dom`                  | `react-hooks`: `useReducer`, memoized rows                          | `useReducer`, memoized `TodoItem`                           |
| `preact`    | `preact` 11, `@preact/signals`           | `preact-signals`: list signal, label signal per row, `<For>`        | list signal, `completed` signal per todo, computed bindings |
| `ivi`       | `ivi` 5                                  | `ivi`: precompiled templates, reducer, synchronous root             | not implemented                                             |
| `blockdom`  | `blockdom` 0.9                           | `blockdom`: block templates, per-row memo cache, synthetic handlers | not implemented                                             |

The exact versions are the ones in `pnpm-lock.yaml`. Notes:

- **Markup and data.** All apps render the markup of the Naos apps and take
  their rows from `shared/data.js`. Ports that keep a signal or ref per row
  wrap the generated rows after `buildData` returned.
- **No whitespace text nodes in rows.** Builds are not minified. Lit keeps
  the whitespace between tags as text nodes and Svelte keeps one space per
  gap. The original implementations avoid both (with a build step or by
  formatting), so the row templates of these two are written without
  whitespace between tags.
- **Lit.** `lit-html` is pinned to 3.3.0. Versions 3.3.1 to 3.3.3 leave one
  comment node in the DOM for every item that `repeat` removes; the leaked
  nodes make every later removal slower (clearing 1,000 rows took 46 ms
  instead of 3 ms after the five warmup rounds).
- **Vue Vapor** is not part of a stable Vue release yet. Vue 3.6 (release
  candidate) is installed under the alias `vue-vapor` next to the stable Vue;
  `apps/vue-vapor/build.mjs` compiles with its SFC compiler and resolves
  `vue` to it.
- **Preact.** `<For>` gets a `getKey` (the row id), unlike the original. Its
  default key is the index at which an item was first rendered, which is not
  unique after a removal followed by an append. The original clones the two
  swapped row objects to re-create their rows; with real keys the two rows
  are moved.
- **Solid, Svelte, Vue TodoMVC.** The list is a shallow signal/ref and each
  todo has its own reactive `completed`, the model of the table ports. The
  deeply reactive alternatives (a Solid store, `$state([])`, `ref([])`) were
  slower in script time for add, complete and delete: up to 4 times for
  Solid, up to 2.6 times for Svelte and up to 1.4 times for Vue.
- **`form`.** Fields are controlled and validated on every edit. Submitting
  reads the values from `new FormData(form)`. Naos and Lit fields are
  form-associated custom elements with their own shadow root, which belong to
  the form only when they are in the same tree. The Naos app therefore renders
  them directly in its own shadow root, and the participant component of the
  Lit app renders into its light DOM. Naos keeps all branches of a `<Switch>`
  in the DOM, so it has a component per kind of field instead of one that
  branches.
- **`chat`.** The driver plays the server and dispatches every chunk as a
  window event. It sends them in one task and only drains microtasks in
  between, so the React app applies each chunk with `flushSync`; otherwise it
  would render the whole reply once.
- **`news`.** The server HTML is rendered at build time (`renderOnServer` in
  `runner/vite-build.mjs`) and both sides generate the articles from
  `shared/news-data.js`, so no serialized state is sent. Naos prerenders single
  components and neither lists nor nested components. Its page consists of 100
  article elements with declarative shadow DOM in the slot of an app element
  (`apps/naos/news/prerender.mjs`), and filtering hides articles instead of
  removing them. Its server HTML does not mark the active filter yet, because
  the prerenderer leaves comparisons to the client. The driver starts the hydration and checks that the served
  nodes are still in place afterwards. React hydrates inside `flushSync`
  because it would start in a later task.
- **`dbmon`.** Naos does not support a list inside a list row, so its app
  writes out the five query columns.
- **React** applies the change of a controlled checkbox synchronously, so the
  `complete100` loop renders once per interaction even without a microtask
  in between. The `add100` loop is batched into one render.

Operations and warmup of the table follow js-framework-benchmark
(`webdriver-ts/src/benchmarksCommon.ts` and `benchmarksPlaywright.ts`): five
warmup iterations (three for the partial update) in a fresh page, then the
measured interaction. Run `pnpm bench --list` for all operations.
Differences: `select` warms up with five selections instead of one, row
labels come from a seeded PRNG so every sample renders identical text, short
operations are measured several times per page (see Metrics), and CPU
throttling is opt-in (see below).

TodoMVC operations come in two flavours. `add100`, `complete100` and
`delete100` dispatch all 100 interactions in one synchronous loop like
Speedometer 3 (a batching framework flushes once). The `*-stepped`
operations drain the microtask queue after every interaction, so every
interaction pays for its own flush, as real user input does.

### Metrics

Each sample runs in a fresh browser context and page: load, warmup, forced
GC, then the measured interaction.

Short operations are measured several times back to back in that page
(`reps` in `pnpm bench --list`, for example ten different row selections, or
three add-100-todos runs with an unmeasured reset in between); the sample is
the median repetition. A sample costs about a second of page load and warmup
whatever is measured, so the repetitions reduce noise almost for free.

- `script`: the interaction's synchronous work plus the complete microtask
  checkpoint that follows it. Naos flushes state changes in a microtask, so
  this covers event handling and the whole DOM update.
- `total`: `script` plus the main-thread rendering work of the frame that
  shows the result (style, layout, paint, commit). This is the headline
  number.
- `heap` (with `--memory`): used JS heap after the operation and a forced GC.

The interaction is dispatched from a `requestAnimationFrame` callback, so
rendering starts right after it. Timing an interaction from an arbitrary
task instead adds up to 16.7 ms of idle wait for the next vsync, which is
pure noise for short operations. Interactions are real DOM events
(`element.click()`, keyboard events), so listener and event-dispatch cost is
included.

Every result is verified against a complete model, not a spot check: each
row's id, label and selection class, each todo's title, state and checkbox
plus counter, filter and toggle-all, each component's label, value and
active class, all four bindings of every cell, each field, message, article and
query. The data comes from the modules in `shared/` (the runner generates the
expected values with the same modules), so a single wrong, stale or misplaced node fails the operation
instead of producing a fast number. Warmup steps are checked the same way.

Verification runs at the end of `script`, before the frame is rendered, and
again after it. The time it takes is subtracted (it reads the DOM without
forcing style or layout). Only a state that is complete before rendering
counts as rendered by that frame. An app that is not done by then (it
updates the DOM from a timer, a posted task or a later animation frame) is
followed until a frame starts with the expected state, and `total` runs to
the end of that frame. Deferring work can therefore not hide its rendering
cost; it costs the wait for the next frame instead (up to 16.7 ms). The
runner lists such results in a note and prints the number of frames.

The summary table prints the median and the half-width of its 95% bootstrap
interval. `--details` adds n, mean, standard deviation, minimum, maximum and
the interval bounds; the `--out` JSON contains these statistics and every
sample.

### CPU throttling

`--throttle` applies js-framework-benchmark's CPU slowdown through
`Emulation.setCPUThrottlingRate`: 4x for update, select, swap and clear, 2x
for remove, none for create/replace/append (the non-table benchmarks use 4x
for their short operations). Use it to produce numbers comparable to the
published js-framework-benchmark results.

Throttling is **off by default** because it roughly doubles the noise of an
A/B comparison without adding information: Chromium emulates the slowdown in
user space (a helper thread interrupts the main thread every 200 µs, which
then busy-waits), so scheduling jitter is multiplied along with the work, and
on a loaded machine a short operation occasionally slips through unthrottled.
Slowdown scales script and rendering alike, so ratios between variants or
frameworks are the same either way. `--no-throttle` is accepted and is the
default.

### Build mode

Variants are Vite production builds (`import.meta.env.DEV === false`),
`target: "esnext"`, **not minified** by default. The same build is used for
measuring and profiling. `pnpm bench:build --minify` produces a minified
variant to confirm that a result does not depend on it. Compare only
variants built the same way; the mode is recorded in `bench-manifest.json`
and printed by the runner.

### Machine-wide concurrency guard

Several agents may benchmark on one machine. Every `pnpm bench` run holds one
of three slots (lock directories in `$TMPDIR/naos-bench-slots`, stale locks
are detected by pid) for its whole duration and waits when all are taken.
Override the slot count with `NAOS_BENCH_SLOTS`. The runner prints the load
average at start; results taken while the load exceeds the core count are
noisier.

## Layout

```
benchmarks/
  apps/<framework>/build.mjs      build entry of a framework (see below)
  apps/naos/<bench>/              idiomatic .wc.tsx apps
  apps/naos-cv/virtual-list/      Naos CSS content-visibility baseline for virtual-list
  apps/tanstack/virtual-list/     @tanstack/virtual-core reference app for virtual-list
  apps/vanilla/<bench>/           hand-optimized reference apps
  apps/<framework>/<bench>/       reference frameworks (solid, svelte, vue, vue-vapor, lit,
                                  react, preact, ivi, blockdom)
  shared/                         data generator and CSS shared by all frameworks
  runner/run.mjs                  runner (pnpm bench)
  runner/build.mjs                builds all frameworks into a variant (pnpm bench:build)
  runner/page/harness.js          in-page driver + timing, injected by the runner
  runner/expected.mjs             expected content (from shared/) for verification
  runner/vite-build.mjs           shared Vite settings and server rendering at build time
  runner/profile-top.mjs          .cpuprofile summary
  dist/<label>/                   built variants (gitignored)
    bench-manifest.json           label, git sha, mode, apps with content hashes
    <framework>/<bench>/index.html
```

## Adding a framework

1. Create `apps/<framework>/build.mjs` exporting

   ```js
   export async function build({ outDir, minify }) {
     // write <outDir>/<bench>/index.html (+ assets), self-contained, relative URLs
     return [{ bench: "table", path: "table/" }]
   }
   ```

   Use `buildStaticApp` from `runner/vite-build.mjs` so all frameworks share
   the same build settings. Add the framework's packages to the
   `devDependencies` of `benchmarks/package.json`.

2. Implement the benchmarks you want (any subset of the names above) so they
   satisfy the DOM contract below. `pnpm bench:build --framework <name>`
   builds only your framework; the runner picks it up from the manifest.

Apps ship no driver code. `runner/page/harness.js` is injected into the page
and finds the elements below anywhere in the composed tree (it pierces open
shadow roots; closed shadow roots are not supported). The app must be ready
once the first listed element exists. Updates should be applied synchronously
or in a microtask of the triggering event; an app that renders in a later
task or frame is still measured (until the frame in which the expected state
appears) but pays for the extra frame.

### DOM contract

**`table`, `table-components`** (as js-framework-benchmark)

- Buttons `#run` (create 1,000 rows, replacing existing ones), `#runlots`
  (10,000), `#add` (append 1,000), `#update` (append `" !!!"` to the label of
  every 10th row, starting with the first), `#clear`, `#swaprows` (swap the
  2nd and the 999th row).
- One `tbody tr` per row, in order (wrapper elements between `tbody` and
  `tr` are tolerated). Use `buildData` from `shared/data.js` for the rows and
  call it once per button click, for exactly the rows that are created: ids
  start at 1 per page load and keep counting up, and the driver knows the
  label of every id.
- Four cells per row. Cell 1 renders the id, cell 2 contains the label inside
  an `a` whose click selects the row (`tr` gets the class `danger`, exactly
  one row at a time), cell 3 contains an `a` whose click removes the row.

**`todomvc`** (TodoMVC markup)

- `.new-todo` input: the driver sets `value` and dispatches `input`,
  `change`, `keydown` and `keyup` (key `Enter`). Add the todo exactly once,
  with the trimmed value, and clear the input.
- `.todo-list li` per visible todo in insertion order (`hidden` items are
  ignored); `li` has the class `completed` when done. Inside each `li`: a
  `.toggle` checkbox (its `checked` property must match), a `label` with the
  title, a `.destroy` button.
- `.toggle-all` checkbox (checked exactly when there are todos and all of
  them are completed), `.todo-count` reading `N items left` (`1 item left`),
  three filter controls `.filters a` in the order All, Active, Completed
  (the active one has the class `selected`; a click switches the filter),
  `.clear-completed` button.
- The driver keeps the elements it clicks across repetitions: the filter
  controls, the `.toggle` checkboxes of existing todos and the
  `.clear-completed` button. They must stay the same elements, so hide
  `.clear-completed` (`hidden`) when there is nothing to clear instead of
  removing and re-creating it.

**`components`**

- Buttons `#mount1k`, `#mount10k` (replace the list with that many
  components built from `buildCards` in `shared/data.js`), `#updateprops`
  (for every card: `value + 1` and `active` flipped), `#unmount`.
- One element with `data-bench-item` per component instance. Inside it
  (possibly in its shadow root): `.card` with the class `card--active` when
  `active`, `.label` with the label, `.value` showing `value` plus the number
  of clicks on its `.inc` button (instance-local state).
- Each instance must be a real component of the framework with its own
  stylesheet/scoped styles, not an inlined template.

**`bindings`**

- Button `#tick`; at least 100 (reference: 500) elements with
  `data-bench-cell`. There are 20 independent state sources starting at 0;
  the n-th click (from 0) increments source `n % 20`. Cell `i` is bound to
  source `i % 20` through four bindings: text content = value, attribute
  `data-value` = value, class `even` or `odd` by parity, inline style
  `--level` = `value % 10`.

**`form`** (see `shared/form-data.js`)

- Buttons `#open-small` (4 participants), `#open-large` (40), `#add` (one more
  participant), `#close` (none).
- A `form` with `.participant` per participant, `.participant-title` and its
  12 `.field` elements in the order of `fields`. Each has `data-field` with the
  key, a `.field-label`, its `.control` (three radio buttons for `contact`) and
  `.field-error` with the message of `fieldError`, plus the class
  `field--invalid` while there is one.
- `.progress` (`n of m required fields filled`), `.error-count`, `.submit`,
  `.reset` (empties all fields and keeps the participants) and `.result`:
  `Please fix n errors`, or what `submitForm` returns.

**`chat`** (see `shared/chat-data.js`)

- `.tab` per conversation (`tab--active` for the current one) and `.message`
  per message with `.message-author`, the class `message--own` for the user's
  messages and one `.message-block` per block (`message-block--code` for code).
- `.composer`, `.composer-count` (`n / 2000`) and `.send`, which is disabled
  without a text and while a reply arrives. Sending adds the message and an
  empty reply; the chunks come through `subscribeToChunks`.
- `.status`: `n messages`, or `Assistant is typing…` until the last chunk.

**`news`** (see `shared/news-data.js`)

- The built page contains the server-rendered articles. The app calls
  `whenHydrationStarts` and hydrates in its callback.
- `.article` per article with `.article-title`, `.article-meta`,
  `.article-excerpt` and `.bookmark` (`Save` or `Saved`, with `aria-pressed`).
  Articles of other categories are removed or `hidden`.
- `.filter` buttons (`All` and the categories, `aria-pressed` for the active
  one), `#load-more` (100 more articles), `.article-count` (`n articles`) and
  `.saved-count` (`n saved`).

**`dbmon`** (see `shared/dbmon-data.js`)

- Buttons `#mount` (tick 0), `#tick` (next tick) and `#unmount`. Take the rows
  from `databasesAt(tick)`.
- `.dbmon tbody tr` per database with seven cells: the name, the count in an
  element with the class `countClass`, and five queries with the class
  `className`, the elapsed time as text and the statement in `.popover`.

**`virtual-list`**

- Buttons `#create10k` (10,000 rows), `#create100k` (100,000), `#create1m`
  (1,000,000), `#filter10` (keep every 10th row), `#update10` (append `" !!!"`
  to every 10th row's label), and `#clear`. Rows come from `buildVirtualRows`
  in `shared/virtual-data.js`.
- Scroll container `#vlist` (`role="listbox"`, 640 px viewport, 32 px rows)
  containing `li[role="option"]` items with `aria-setsize`, `aria-posinset`,
  `.vid`, and `.vlabel`. Windowed apps emit spacer elements carrying
  `data-naos-virtual-spacer` whose `blockSize` plus rendered row heights equals
  `total * 32px`.

## Known limitations

- `total` covers main-thread work only. Raster and GPU work on the
  compositor happen off the main thread and are not included (neither are
  they in js-framework-benchmark's numbers beyond the commit).
- With `--throttle`, heavy machine load occasionally lets a short operation
  run unthrottled (a fast outlier). Medians absorb this; expect about twice
  the A/A noise of the default unthrottled mode.
- Absolute numbers are machine- and load-dependent. Only compare numbers from
  the same run (interleaved variants).
- `script` for frameworks that defer work to a later task is not meaningful;
  compare such frameworks by `total`, which then includes the wait for the
  frame that shows the result.
- Work that an app postpones beyond the measured frame without changing the
  verified DOM (cleanup in an idle callback or timer, for example) is not
  measured. Check a variant that introduces such work with `--profile`.
- Only Chromium is measured.
- The Naos `bindings` component is generated at build time
  (`apps/naos/bindings/generate.mjs`); the generated source is gitignored.
- The TodoMVC apps implement add, toggle, toggle-all, delete, filters,
  clear-completed and the counter; editing and persistence are left out.
