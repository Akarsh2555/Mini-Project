# Slotted-Line Bench Virtual Lab

A research-backed, fully functional virtual microwave bench. The student assembles an X-band
slotted-line setup, brings a reflex klystron into oscillation, measures the operating frequency
with a cavity wavemeter, locates successive voltage minima on the slotted line, and determines
the **guide wavelength λ_g** and the **cutoff frequency f_c** of a WR-90 rectangular waveguide.

The React lab stores accounts and runs in PostgreSQL. Both the hosted lab and the single-file
Virtual Labs build calculate readings and grades from the same closed-form engine.

---

## Quick start

### Docker Compose

Start Docker Desktop or Docker Engine with Compose v2, then run this command from the repository root.

```bash
docker compose up --build --wait
```

Compose starts PostgreSQL, applies the current migrations, and waits for the app's readiness check. The lab is available on loopback port `5174`. PostgreSQL is available on loopback port `5432` with the local connection string `postgresql://lab:lab@127.0.0.1:5432/microwave_lab`. Set `LAB_HTTP_PORT` or `LAB_DB_PORT` in your environment or `.env` to use different host ports. `docker compose down` stops the services and retains saved runs in the named database volume. [Open the local lab](http://127.0.0.1:5174)

Compose defaults to local development mode. For a production deployment, set `LAB_NODE_ENV=production`, supply a strong `SESSION_SECRET`, and initialize the database with a strong `POSTGRES_PASSWORD`. Serve the app over HTTPS for secure session cookies. Generate a session secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`.

### Local development and API

Use Node.js 20.12 or newer and a reachable PostgreSQL database. Copy `.env.example` to `.env`, then set `DATABASE_URL` and `SESSION_SECRET`. For local PostgreSQL via Compose, this starts just the database and waits for readiness.

```bash
docker compose up --wait db
```

```bash
npm ci
npm run db:migrate
npm run dev
```

`npm run dev` starts the API on port `5174` and Vite on port `5173`. Vite proxies `/api` to the API port. Set `LAB_API_TARGET` to override the proxy target. Use `npm run dev:api` or `npm run dev:ui` to run either process individually. To serve compiled assets directly, run `npm run build:hosted` and `npm start`. [Open the Vite development lab](http://localhost:5173)

`/healthz` checks the process, `/readyz` checks PostgreSQL connectivity, and `/api/v1/openapi.json` documents the API. For a separate frontend origin, set `CORS_ORIGIN` to that exact origin and send cookies with requests. Mutations require `X-Lab-CSRF: 1`. Registration creates student accounts with passwords of 12–256 characters. Sessions slide for seven days. Login and registration share process-local limiters of 10 requests per minute per IP and per normalized email. Action batches are limited to 120 requests per minute per user.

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

### Hosted React bench

After sign-in, the catalogue lists five experiments. Each uses the WR‑90 bench layout, equipment palette, rotary controls and CRO, with guided measurements, a tolerance-checked worksheet, and CSV export. Hosted runs reopen at their own URL and persist in PostgreSQL. A reset archives the current run and opens a new one. Offline runs stay in memory until the page closes or reloads.

| Practical | Student measurements |
|---|---|
| Reflex-klystron characteristics | Find the CW peak, tune the cavity wavemeter, measure electronic tuning range and sensitivity at the half-power points, and observe the live AM and FM signals. |
| TE₁₀ frequency and wavelength | Measure frequency at the wavemeter dip, locate adjacent minima on the slotted line, and use waveguide dispersion to compare the two frequency measurements. |
| Standing-wave ratio and reflection coefficient | Adjust the S-S tuner and measure low and medium SWR directly, then use the double-minimum method at high SWR. |
| Unknown impedance with a Smith chart | Record the unknown load's maximum and adjacent minimum, then switch to a reference short and record two minima. Use the measured SWR and signed shift to estimate normalized resistance and reactance. |

The source procedure follows the NV9004 manual and IIT Roorkee’s Virtual Labs workflow. The cavity and meter calibration parameters are documented in the experiment configs. The SWR experiment uses a lossless slotted line and an illustrative tuner-depth calibration. [IIT Roorkee reflex-klystron experiment](https://github.com/virtual-labs/exp-reflex-klystron-iitr) · [IIT Roorkee microwave lab catalogue](https://me-iitr.vlabs.ac.in/List%20of%20experiments.html)

The Smith chart uses the reflection radius `|Γ| = (SWR − 1)/(SWR + 1)`. The reference short uses the same load plane as the unknown load. With the carriage positions increasing toward the load, its signed displacement from the unknown minimum determines the phase `∠Γ = π + 4π(xshort − xload)/λg` modulo `2π`. The result in ohms uses the TE₁₀ transverse electric-to-magnetic field ratio as its reference impedance at the measured frequency. [Standing-wave impedance measurement](https://eng.libretexts.org/Bookshelves/Electrical_Engineering/Electronics/Microwave_and_RF_Design_II_-_Transmission_Lines_%28Steer%29/02%3A_Transmission_Lines/2.03%3A_The_Terminated_Lossless_Line) · [Impedance Smith chart](https://eng.libretexts.org/Bookshelves/Electrical_Engineering/Electronics/Fundamentals_of_Microwave_and_RF_Design_%28Steer%29/08%3A_Graphical_Network_Analysis/8.03%3A_Smith_Chart)

The browser and server use the same simulation engine as the offline release. A drag previews readings locally and saves on release. Server-accepted events restore the bench after reload. The beam-supply meter shows the calculated Child–Langmuir current. The two electron-gun dimensions are simulation assumptions pending hardware calibration.

Open **Run history** to filter, resume, or review saved runs. Submitted runs link to reports with plotted measurements and CSV downloads. The WR-90 cutoff report includes the uncertainty budget. Instructors can use **Instructor dashboard** to review their cohorts, filter grades, and replay a submission event by event. Students enrolled through the cohort command can choose that cohort when starting a run.

For the original file-backed hosted compatibility build, run `npm run build:legacy-hosted` followed by `npm run start:legacy`. Its port and data directory are controlled by `LAB_PORT` and `LAB_DATA_DIR`.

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
npm run dev:offline    # offline preview served by Vite
npm run build:offline  # -> dist/simulation/index.html (one offline file)
```

Open `dist/simulation/index.html` directly in your browser. The file includes all scripts and assets and runs offline.

## Release verification

```bash
npm ci
npx playwright install chromium
npm run ci
```

Use a new Compose project name for a clean release check. These alternate ports let the verification stack run alongside the development stack. The database account needs permission to create an isolated schema for the PostgreSQL suite. Playwright creates test accounts and runs in the database used by the app.

```powershell
$env:LAB_HTTP_PORT = '5274'
$env:LAB_DB_PORT = '5532'
docker compose -p microwave-release-check up --build --wait
$env:LAB_TEST_DATABASE_URL = 'postgresql://lab:lab@127.0.0.1:5532/microwave_lab'
$env:LAB_E2E_BASE_URL = 'http://127.0.0.1:5274'
npm run test:postgres
npm run test:e2e
docker compose -p microwave-release-check down
```

Adjust the URI for custom database credentials. The default `LAB_E2E_BASE_URL` is `http://127.0.0.1:5174`. Set `LAB_PLAYWRIGHT_CHANNEL=chrome` to use an installed Chrome for the hosted browser checks.

| Command | What it runs |
|---|---|
| `npm run ci` | Strict typecheck, Vitest, Monte Carlo, single-file build, and offline browser smoke check |
| `npm test` | Vitest unit and component tests without a database connection |
| `npm run mc` | 300 virtual students per scenario. The recommended procedure must pass at least 99% of the time. |
| `npm run test:postgres` | Live PostgreSQL migration and API tests in an isolated schema |
| `npm run test:e2e` | Playwright functional and axe accessibility checks against the running lab at 360 px and 1280 px |
| `npm run test:axe` | Accessibility specs only. The full Playwright run already includes these. |
| `npm run build:offline` | Vite single-file bundle |
| `node tools/bundlecheck.mjs` | PKG-01…03: no external URL, no `<script src>`, ≤ 400 kB, no `localStorage` |
| `node tools/filecheck.mjs` | PKG-04: opens from `file://` with all network blocked |
| `node tools/uicheck.mjs` | Keyboard controls, CRO, connection faults, accessibility, and catalogue navigation |
| `node tools/practicalcheck.mjs` | Complete the four NV9004 practicals at 360 and 1280 px, including answer checks and CSV export. Set `LAB_CHECK_URL` to the legacy hosted compatibility build to also check run resumption there. |
| `npm run publish:vl -- <template-dir>` | Guarded copy into a `ph3-exp-template` checkout |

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

The shared simulation layers serve both builds. The hosted build connects the React UI to the API and PostgreSQL.

```
packages/core       Pure physics
packages/engine     Session, noise, topology, grading, and replay over core
packages/contracts Public DTOs and run and report contracts over engine
packages/db         PostgreSQL schema, repositories, migrations, and import tools
packages/server     HTTP routes, sessions, permissions, and hosted assets
packages/ui         React lab, offline bench, SVG instruments, and CRO canvas
experiments/        Components, controls, bounds, provenance, and tasks
tests/e2e/          Hosted Playwright and axe checks
tools/              Publishing, Monte Carlo, and offline browser checks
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

Each accepted control change appends an event to the log. The physics core and measurement
channel are pure, so the stored seed, model configuration, and events reproduce the readings
an instructor sees during replay.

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
| `AGENTS.md` / `AGENT.md` | Workspace rules and release checks |
| `docs/TRACEABILITY.md` | Research evidence → requirement → component → test case → verification result |
| `docs/CONFLICTS-AND-ASSUMPTIONS.md` | Every contradiction between the three source documents, how it was resolved, and the assumptions made |
| `docs/MANUAL-TEST-GUIDE.md` | Step-by-step manual walkthrough with the expected reading at every step |
| `docs/TEST-FINDINGS.md` | Independent correctness check and the issues it found |
| `docs/VERIFICATION-REPORT.md` | What was actually executed, with real output |
| `docs/UI-DOM-CONTRACT.md` | The selector contract between the UI and the browser tests |
| `docs/source/` | Plain-text extracts of the three supplied documents |
| `experiments/cutoff-frequency/content/` | Student-facing aim, theory, procedure and quizzes |

---

## Virtual Labs publication

`npm run publish:vl -- <template-dir>` copies the offline artifact into the external
`ph3-exp-template` repository after checking the bundle. Template publication (`PKG-05`…`PKG-08`)
uses the external build workflow. Human acceptance (`UAT-01`…`UAT-10`) uses the separate
manual script and two testers.
