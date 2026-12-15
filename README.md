# Slotted-Line Bench Virtual Lab

A research-backed, fully functional virtual microwave bench. The student assembles an X-band
slotted-line setup, brings a reflex klystron into oscillation, measures the operating frequency
with a cavity wavemeter, locates successive voltage minima on the slotted line, and determines
the **guide wavelength λ_g** and the **cutoff frequency f_c** of a WR-90 rectangular waveguide.

Every number the student sees is computed from closed-form physics. There is no lookup table,
no dead control, no pre-baked report, and no network dependency: the lab ships as **one
self-contained HTML file** that runs from `file://`.

---

## Quick start

### PostgreSQL API

The full-stack pivot adds the Phase 1 API alongside the existing bench. The React client will use this API in the next phase. The current browser bench still uses the legacy hosted or offline build below.

Create a PostgreSQL database, copy `.env.example` to `.env`, then set `DATABASE_URL` and `SESSION_SECRET`. Set a random secret for production. A suitable value can be generated with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`.

```bash
npm ci
npm run db:migrate
npm run build:api
npm run start:api
```

Use `npm run dev:api` for an API server that reloads on edits. The default address is `http://127.0.0.1:5174`. `/healthz` checks the process, `/readyz` checks PostgreSQL connectivity, and `/api/v1/openapi.json` documents the API. For local development with a separate frontend origin, set `CORS_ORIGIN` to that exact origin and send cookies with requests. Mutations require `X-Lab-CSRF: 1`. Registration creates student accounts with passwords of 12–256 characters. Sessions slide for seven days. Login and registration share process-local limiters of 10 requests per minute per IP and per normalized email. Action batches are limited to 120 requests per minute per user.

A batch accepts up to 100 actions with a `baseRevision` and an `Idempotency-Key` header. When a request times out, retry with the same key and body to recover its original response. A stale revision returns the current revision and cached view. Browser clients can rebuild the engine from the run's `configSnapshot` and pages of `/api/v1/runs/:runId/events?snapshotSeq=<sequence>`. Pass a new key after rebasing a batch. Submit calculation answers in SI units to the run’s `/submit` endpoint. Report downloads use `?format=json` or `?format=csv`. Submitted reports are also addressable by submission ID.

The API stores a signed 64-bit run seed as PostgreSQL `bigint` and sends it as decimal text. The v1 adapter preserves existing 32-bit seeds and folds both words of other seeds into the existing engine seed. Each run stores its engine version and calibration snapshot. A change that affects replay must retain the previous engine version and add a versioned golden replay fixture.

#### Accounts, enrollments, and legacy import

Use `db:seed` for the first administrator or instructor. The command reads a compatible scrypt digest from `LAB_SEED_PASSWORD_HASH`. This PowerShell command masks the password at the prompt.

```powershell
$env:LAB_SEED_PASSWORD_HASH = Read-Host -Prompt 'Password' -MaskInput | node --import tsx --input-type=module -e 'import {hashPassword} from "./packages/server/src/v1/auth-password.ts"; let input = ""; for await (const chunk of process.stdin) input += chunk; console.log(await hashPassword(input.replace(/\r?\n$/, "")));'
npm run db:seed -- --email admin@example.test --role admin
Remove-Item Env:LAB_SEED_PASSWORD_HASH
```

For existing instructor and student accounts, enroll the student with `npm run db:seed -- --instructor teacher@example.test --student student@example.test --cohort "Microwave Engineering"`.

Legacy files have no account identity. Create an owner map with a `files` object keyed by each relative legacy filename and valued by the destination user UUID. Practical paths start with `practicals/`. Preview replay with `npm run db:import-bench-data -- --owner-map owners.json --dry-run`, then run the command without `--dry-run` to import. Repeat imports of the same file are safe. The practical files contain no calibration version, so they use the pinned baseline calibration.

The opt-in PostgreSQL verification suite runs with `LAB_TEST_DATABASE_URL` set and `npm run test:postgres`. Use a test database account with permission to create an isolated schema. The suite exercises migration up/down and uses a unique schema for each run. `npm test` does not connect to PostgreSQL.

### Server-backed bench

Run `npm run build:hosted` and `npm start`, then open [the local lab](http://127.0.0.1:5174). Node 20 or newer is required. `LAB_PORT` and `LAB_DATA_DIR` override the local port and the storage directory (`.bench-data` by default). This mode uses a same-origin API and a browser session cookie to restore a run after reload. The server stores a revision, the calibration configuration, and the deterministic event log per session. Reset starts a fresh experiment within the current session. The built-in file store is intended for a single server process.

The laboratory opens on an experiment catalogue. The first three entries follow the NV9004 manual. Each uses the WR‑90 bench layout, equipment palette, rotary controls and CRO, with guided measurements, a tolerance-checked worksheet, and CSV export. The original WR‑90 cutoff bench remains a supplementary experiment. Hosted practicals keep separate event logs under `.bench-data/practicals`. Offline runs stay in memory until the page closes or reloads.

| Practical | Student measurements |
|---|---|
| Reflex-klystron characteristics | Find the CW peak, tune the cavity wavemeter, measure electronic tuning range and sensitivity at the half-power points, and observe the live AM and FM signals. |
| TE₁₀ frequency and wavelength | Measure frequency at the wavemeter dip, locate adjacent minima on the slotted line, and use waveguide dispersion to compare the two frequency measurements. |
| Standing-wave ratio and reflection coefficient | Adjust the S-S tuner and measure low and medium SWR directly, then use the double-minimum method at high SWR. |

The source procedure follows the NV9004 manual and IIT Roorkee’s Virtual Labs workflow. The cavity and meter calibration parameters are documented in the experiment configs. The SWR experiment uses a lossless slotted line and an illustrative tuner-depth calibration. [IIT Roorkee reflex-klystron experiment](https://github.com/virtual-labs/exp-reflex-klystron-iitr) · [IIT Roorkee microwave lab catalogue](https://me-iitr.vlabs.ac.in/List%20of%20experiments.html)

The server uses the same `Session` and `solveBench()` engine as the offline release. It validates instrument actions and returns readings, observations, and report data. The beam-supply meter shows the calculated Child–Langmuir current, proportional to emitting area and beam voltage to the power of 3/2, and inversely proportional to the square of the gun gap. The two electron-gun dimensions are configurable simulation assumptions pending hardware calibration. `GET /api/config` exposes the configuration, `POST /api/session` starts or restores a session, and `POST /api/session/actions` applies an ordered batch against a session revision.

### CRO and student guidance

The [Virtual School Oscilloscope](https://github.com/greencushion/virtual-oscilloscope) provides the model for the scope controls and measurement bar. The [IIT Kharagpur experiment](https://github.com/virtual-labs/exp-oscilloscope-iitkgp) provides the academic workflow reference. The [WebAudioOscilloscope rendering notes](https://github.com/NielsLeenheer/WebAudioOscilloscope/blob/main/RENDERING.md) informed the trace halo. The original Canvas implementation uses the bench’s single detector channel. Its spectrum represents the 1 kHz modulation envelope. The step panel tracks progress from the engine and uses instructions from the experiment configuration.

| Reference considered | Fit for this bench |
| --- | --- |
| [Virtual School Oscilloscope](https://github.com/greencushion/virtual-oscilloscope) | Closest to the existing single-file Canvas design. Its front-panel organization, cursor controls, freeze, and measurement bar are useful. The repository documents simplified coupling and no simulated trigger. |
| [IIT Kharagpur scope experiment](https://github.com/virtual-labs/exp-oscilloscope-iitkgp) | Best match for the academic procedure and familiarisation workflow. The repository distributes its own code under AGPL-3.0. |
| [S.P.H.E.R.E.](https://github.com/cssofny2/sphere-control-room-v2) | Useful example of an embeddable metrology lab. The reviewed documentation describes a VNA and an app-wide React stack. |
| [WaveSense](https://github.com/hnajjar3/WaveSense) | Useful for streamed measurements and spectral displays. Its hardware-oriented WebSockets and separate PSD service add dependencies beyond this bench’s generated detector signal. |

### Offline Virtual Labs build

```bash
npm install
npm run dev            # live dev server at http://localhost:5173
npm run build          # -> dist/simulation/index.html (one offline file)
```

Then open `dist/simulation/index.html` in any browser — no server required.

To run the whole verification pipeline:

```bash
npm run ci             # typecheck + unit tests + Monte Carlo + build + offline check
```

| Command | What it runs |
|---|---|
| `npm run typecheck` | `tsc` strict, no emit |
| `npm test` | Vitest: CORE-01…24 and ENG-01…32 |
| `npm run mc` | MC-01…06, 300 virtual students per scenario; fails if the recommended procedure passes < 99 % |
| `npm run build` | Vite single-file bundle |
| `node tools/bundlecheck.mjs` | PKG-01…03: no external URL, no `<script src>`, ≤ 400 kB, no `localStorage` |
| `node tools/filecheck.mjs` | PKG-04: opens from `file://` with all network blocked |
| `node tools/uicheck.mjs` | Keyboard controls, CRO, connection faults, accessibility, and catalogue navigation |
| `node tools/practicalcheck.mjs` | Complete the three practicals at 360 and 1280 px, including answer checks and CSV export. Set `LAB_CHECK_URL` to a running hosted lab to also test resuming a saved run. |
| `npm run publish:vl -- <template-dir>` | Guarded copy into a `ph3-exp-template` checkout |

**Requirements:** Node 20 or newer (Node 23 was used here). Chromium for the browser checks:
`npx playwright install chromium`. No environment variables, no API keys, no backend, no paid
services — the lab is entirely client-side and offline.

---

## How the student uses it

The UX follows the original IITR Virtual Labs experiments: a bare **test bench** with a **menu of
equipment** at its side.

1. Put the parts on the bench one by one (click a menu entry, or drag it onto the table).
2. Wire them: click a part's orange **output** port, then the next part's green **input** port.
3. Click each red joint to **bolt** its flange. "Check connections" explains what is wrong.
4. Power the klystron, find the mode, tune the frequency meter, locate the minima, calculate, submit.

"Quick assemble (demo)" builds the reference bench in one click.

**Equipment images** come from the IIT Roorkee Virtual Labs repository (`exp-reflex-klystron-iitr`);
see `packages/ui/assets-src/SOURCES.md` for the file-by-file mapping, what is drawn rather than
copied, and a licence note (the repository has no LICENSE file - credit IIT Roorkee / Virtual Labs
and check before redistributing).

## Architecture

Three packages with strictly one-way dependencies, plus a data-only experiment folder.

```
packages/core     pure physics          imports nothing from this repo
      │
      ▼
packages/engine   session, noise,       imports core only
                  topology, FSM,
                  grader, report
      │
      ▼
packages/ui       SVG bench, knobs,     imports engine and core
                  CRO, panels              the only place with DOM

experiments/cutoff-frequency/config.json    components, controls, bounds,
                                            model parameters + provenance,
                                            noise profiles, tolerances, tasks
tools/            publish, virtual student, Monte Carlo, browser checks
```

### Data flow

```
knob move ──▶ Session.do(event)           append-only event log
                   │
                   ▼
            solveBench(controls, models, environment)        pure, noise-free
                   │
                   ▼
            MeasurementChannel.readMeter(trueV, eventId)     seeded imperfection
                   │
                   ▼
            UI renders · observation table · verify() · report
```

A control change is an **event in the log, not a mutation**. Because the core is a pure
function and the channel is a pure function of `(seed, channel, eventId)`, the log alone
reproduces everything the student saw — which is how an instructor regrades or audits a
submission.

### Key design decisions

| Decision | Why |
|---|---|
| Closed-form models only | The legacy IITR experiment's "simulation" was a piecewise lookup on knob angle (research report §7.2). A continuity test fails if a step is ever reintroduced. |
| Beam voltage drives the transit-time law | The legacy beam knob had no effect at all (research §7.3, user bug #19555). Here V₀ moves the mode centre, the power and the frequency. |
| Counter-based noise, drift as a function of time | Grading must be replayable. No `Math.random`, no `Date.now` anywhere in core or engine. |
| Stages derived, never latched | A student can unbolt a flange after reaching a stage; progress must fall back. |
| Two tolerance bands | A fixed percentage ignores error propagation: at 9.4 GHz, δf_c/f_c ≈ 2.06·δf/f + 1.06·δλ_g/λ_g. The pass band is the specification's; the gold band is 3× the GUM-propagated uncertainty. |
| One inlined IIFE bundle | ES-module bundles cannot load from `file://`, and offline autonomy is a stated requirement. |

---

## Research integration

The implementation follows the research report's chosen methodology — **approach D, hybrid:
analytic model + realistic instrument behaviour + visualisation** (report §9.1) — rather than a
full-wave numerical solve, which the report rejects as unjustified for quantities that all have
closed forms.

| Research finding | Where it lives in the code |
|---|---|
| WR-90 dispersion, λ_g, f_c (report §9.2; Pozar ch. 3) | `packages/core/src/waveguide.ts` |
| Standing wave \|V(d)\| = \|1 + Γe^{−j2βd}\| (report §9.2) | `packages/core/src/slottedline.ts` |
| Detector law V = KP/√(1+P/P_c) (report §9.3) | `packages/core/src/detector.ts` |
| MeasurementChannel wrapper, Ideal/Realistic switch (report §10) | `packages/engine/src/channel.ts` |
| Seeded reproducibility from a student ID (report §10) | `packages/core/src/prng.ts`, `Session` |
| Tolerance band instead of exact match (report §7.3, §10) | `packages/engine/src/verify.ts` |
| TypeScript + Vite + Vitest, bundle locally, no CDN (report §12) | the build setup |

**Honesty about provenance.** Two numbers are anchored to published or procedural sources: the
WR-90 golden values (Pozar) and the klystron mode anchor (the IITR reflex-klystron procedure —
peak at −205 V with V₀ = 300 V, window 197–215 V). **Everything else is a placeholder**, and
every model block in `config.json` carries a `provenance` string saying so; the JSON schema
rejects a model block without one. No claim is made that the noise magnitudes match a
particular physical bench. All data in the lab is simulated and is labelled as such in the UI.

---

## Documentation

| File | Contents |
|---|---|
| `AGENT.md` | The project's non-negotiable rules (also as `CLAUDE.md` / `AGENTS.md`) |
| `docs/TRACEABILITY.md` | Research evidence → requirement → component → test case → verification result |
| `docs/CONFLICTS-AND-ASSUMPTIONS.md` | Every contradiction between the three source documents, how it was resolved, and the assumptions made |
| `docs/MANUAL-TEST-GUIDE.md` | Step-by-step manual walkthrough with the expected reading at every step |
| `docs/TEST-FINDINGS.md` | Independent correctness check and the issues it found |
| `docs/VERIFICATION-REPORT.md` | What was actually executed, with real output |
| `docs/UI-DOM-CONTRACT.md` | The selector contract between the UI and the browser tests |
| `docs/source/` | Plain-text extracts of the three supplied documents |
| `experiments/cutoff-frequency/content/` | Student-facing aim, theory, procedure and quizzes |

---

## Scope of this prototype

Built and verified: the physics core, the simulation engine, the full bench UI, the grader with
its twelve diagnostic hints, the dynamic report with CSV export, the statistical validation
harness, and the offline single-file packaging.

Out of scope here (and reported as such, not as passing): the live Virtual Labs template build
(`PKG-05`…`PKG-08`), which needs the external `ph3-exp-template` and `ph3-lab-mgmt`
repositories, and the human acceptance script `UAT-01`…`UAT-10`, which needs two testers.
`tools/publish/publish.mjs` implements the guarded hand-off those steps consume.
