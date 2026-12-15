/**
 * Keyboard-first rotary control. Dragging is an enhancement, never the only route
 * (AGENT.md rule 7: keyboard-only completion of the whole experiment).
 *
 * Keyboard contract, identical for every slider in the lab:
 *   arrows      one step
 *   Shift+arrow ten steps
 *   PageUp/Down one page step
 *   Home/End    minimum / maximum
 */
export interface KnobSpec {
  id: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  pageStep: number;
  value: number;
  /** A multi-turn knob (the 3-turn beam-voltage supply) rotates more than once over its range. */
  turns?: number;
  linear?: boolean;
}

export interface KnobHandle {
  set(v: number): void;
  readonly value: number;
}

const decimals = (step: number): number => Math.max(0, Math.ceil(-Math.log10(step)));

export function mountKnob(host: HTMLElement, spec: KnobSpec, onChange: (v: number) => void, signal?: AbortSignal): KnobHandle {
  const events = signal ? { signal } : undefined;
  const dp = decimals(spec.step);
  const turns = spec.turns ?? 1;
  let value = spec.value;

  const snap = (v: number): number =>
    Number(Math.min(spec.max, Math.max(spec.min, Math.round(v / spec.step) * spec.step)).toFixed(dp));
  const limit = (v: number): number => Math.max(spec.min, Math.min(spec.max, v));

  const render = (): void => {
    host.setAttribute('aria-valuenow', String(value));
    host.setAttribute('aria-valuetext', `${value.toFixed(dp)} ${spec.unit}`.trim());
    host.style.setProperty('--angle', `${((value - spec.min) / (spec.max - spec.min)) * 360 * turns}deg`);
    const readout = host.querySelector('.knob-readout');
    if (readout) readout.textContent = `${value.toFixed(dp)}${spec.unit ? ' ' + spec.unit : ''}`;
  };

  const commit = (v: number): void => {
    const n = snap(v);
    if (n !== value) {
      value = n;
      render();
      onChange(n);
    }
  };

  host.tabIndex = 0;
  host.setAttribute('role', 'slider');
  host.setAttribute('aria-label', spec.label);
  host.setAttribute('aria-valuemin', String(spec.min));
  host.setAttribute('aria-valuemax', String(spec.max));
  host.style.touchAction = 'none';
  render();

  host.addEventListener('keydown', (e: KeyboardEvent) => {
    const m = e.shiftKey ? 10 : 1;
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowUp') commit(value + spec.step * m);
    else if (k === 'ArrowLeft' || k === 'ArrowDown') commit(value - spec.step * m);
    else if (k === 'PageUp') commit(value + spec.pageStep);
    else if (k === 'PageDown') commit(value - spec.pageStep);
    else if (k === 'Home') commit(spec.min);
    else if (k === 'End') commit(spec.max);
    else return;
    e.preventDefault();
  }, events);

  // Pointer: rotate about the centre; unwrap the angle so multi-turn knobs keep counting.
  let lastAngle = 0;
  let lastX = 0;
  let acc = 0;
  const angleAt = (e: PointerEvent): number => {
    const r = host.getBoundingClientRect();
    return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  };
  host.addEventListener('pointerdown', (e: PointerEvent) => {
    host.setPointerCapture(e.pointerId);
    lastAngle = angleAt(e);
    lastX = e.clientX;
    acc = value;
    host.focus();
  }, events);
  host.addEventListener('pointermove', (e: PointerEvent) => {
    if (!host.hasPointerCapture(e.pointerId)) return;
    if (spec.linear) {
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      acc = limit(acc + dx * (e.shiftKey ? spec.step : spec.pageStep / 12));
      commit(acc);
      return;
    }
    let d = angleAt(e) - lastAngle;
    lastAngle = angleAt(e);
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    acc = limit(acc + (d / (2 * Math.PI)) * ((spec.max - spec.min) / turns) * (e.shiftKey ? 0.1 : 1));
    commit(acc);
  }, events);
  host.addEventListener('pointerup', (e: PointerEvent) => {
    if (host.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId);
  }, events);

  return {
    set(v: number) {
      value = snap(v);
      render();
    },
    get value() {
      return value;
    },
  };
}
