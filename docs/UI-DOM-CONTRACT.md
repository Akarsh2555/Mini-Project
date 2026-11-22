# UI DOM contract

The browser checks (`tools/uicheck.mjs`, UI-01…UI-14) drive the page the way a student would —
keys and pointer only, never internal calls. They therefore need stable hooks. This file is the
agreement between `packages/ui` and the test harness. Changing a hook means changing both.

## Control hooks

Every control in `experiments/cutoff-frequency/config.json` is rendered with:

```
data-control="<control id>"        e.g. data-control="beamV"
role="slider"  (kind: knob | drum | vernier)   or   role="switch" (kind: switch)
aria-label, aria-valuemin, aria-valuemax, aria-valuenow, aria-valuetext   (sliders)
aria-checked="true|false"                                                 (switches)
tabindex="0"
```

`aria-valuetext` is `"<value with the control's decimals> <unit>"`, e.g. `"300 V"`, `"12.34 mm"`.
Decimals follow the control's `step` (0.01 → two decimals).

Keyboard contract on every slider: arrows = one `step`, Shift+arrow = ten steps,
PageUp/PageDown = `pageStep`, Home/End = `min`/`max`. Switches toggle on Enter and Space.

Tab order follows the signal path: klystron → isolator → wavemeter → attenuator → slotted
section → termination.

## Other required hooks

| Selector | Meaning |
|---|---|
| `canvas[data-role="cro"]` | The oscilloscope canvas |
| `[data-role="stage"]` | Current stage name as text (`UNASSEMBLED` … `CALCULATED_AND_VERIFIED`) |
| `[data-role="meter-value"]` | Detector reading in mV, text |
| `[data-role="dip"]` | Wavemeter dip in dB, text |
| `[data-role="diagnostics"]` | Topology diagnostics list; each item `[data-code="<code>"]` |
| `[data-role="seed"]` | Session seed, text |
| `[data-action="<id>"]` | Buttons: `record-frequency`, `record-minimum`, `submit`, `reset`, `export-csv`, `export-report`, `bolt-all`, `profile-ideal`, `profile-realistic` |
| `[data-role="component"][data-id="<component id>"]` | A placed bench component |
| `[data-role="flange"][data-from="<id>"][data-to="<id>"]` | A flange joint; `data-bolted="true\|false"` |
| `[data-role="observations"] tbody tr` | One recorded observation per row |
| `[data-role="verdict"]` | Grade after a submission: `gold` / `pass` / `fail` |
| `[data-role="hints"] [data-code="<hint code>"]` | One element per fired hint |
| `[data-role="live"]` | The `aria-live="polite"` announcement region |
| `input[data-input="f_Hz"]`, `input[data-input="lambdaG_m"]`, `input[data-input="fc_Hz"]` | Submission fields (GHz, mm, GHz as labelled) |

## Rules the checks enforce

- No horizontal page scroll at 360×640, 768×1024 and 1280×900.
- Zero `console.error` and zero page errors during a full walk-through.
- Zero network requests of any kind when opened from `file://`.
- Every control reachable by Tab exactly once, with a visible focus ring.
- The live region announces settled values only (change above 2 %, at most once a second).

## Place-and-wire workflow (bench UX)

The lab starts with an empty bench. Controls only exist for equipment that has been placed, so a
test that needs a control must first place the parts (`[data-action="bolt-all"]` does it in one go).

| Selector | Meaning |
|---|---|
| `[data-role="palette"] [data-add="<id>"]` | Menu entry; click or drag it onto the bench. Disabled once placed |
| `.item[data-role="component"][data-id]` | A part standing on the bench (arrow keys move it, Delete removes it) |
| `[data-port="out"][data-id]` / `[data-port="in"][data-id]` | Output / input port of a part. Click an output, then an input, to wire them |
| `[data-action="remove-component"][data-id]` | Take a part off the bench |
| `[data-role="flange"][data-from][data-to][data-bolted]` | The joint on a wire. Click toggles bolted/loose; Shift+click or Delete removes the wire |
| `[data-action="check-connections"]` | Show a verdict on the wiring in `[data-role="check-result"]` |
| `[data-role="hint"]` | The next sensible step, derived from the bench and the stage |
| `[data-action="bolt-all"]` | "Quick assemble (demo)": places, wires and bolts the reference bench |

A newly made wire starts **loose**; bolting it is a deliberate step (UAT-01).
