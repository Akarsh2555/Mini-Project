import { useEffect, useLayoutEffect, useRef } from 'react';
import { BENCH_H, BENCH_W, TABLE_Y } from '../../catalog';
import './instruments.css';

interface KnobProps {
  id: string;
  label: string;
  unit?: string;
  min: number;
  max: number;
  step: number;
  pageStep?: number;
  turns?: number;
  linear?: boolean;
  value: number;
  disabled?: boolean;
  testId?: string;
  onCommit: (value: number) => void;
  onPreview?: (value: number) => void;
  onCancel?: () => void;
  onGesturePreview?: (values: readonly number[]) => void;
  onGestureCommit?: (values: readonly number[]) => void;
}

interface Gesture {
  id: number;
  start: number;
  x: number;
  angle: number;
  raw: number;
  values: number[];
}

const bound = (value: number, { min, max }: KnobProps) => Math.min(max, Math.max(min, value));
const precision = (step: number) => {
  const [fraction, exponent = '0'] = step.toString().split('e');
  return Math.min(12, Math.max(0, (fraction?.split('.')[1]?.length ?? 0) - Number(exponent)));
};
const snapped = (value: number, spec: KnobProps) =>
  Number(bound(spec.min + Math.round((value - spec.min) / spec.step) * spec.step, spec).toFixed(precision(spec.step)));

function keyboardValue(event: KeyboardEvent, value: number, spec: KnobProps): number | undefined {
  const multiplier = event.shiftKey ? 10 : 1;
  const page = spec.pageStep ?? 10 * spec.step;
  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowUp': return value + spec.step * multiplier;
    case 'ArrowLeft':
    case 'ArrowDown': return value - spec.step * multiplier;
    case 'PageUp': return value + page;
    case 'PageDown': return value - page;
    case 'Home': return spec.min;
    case 'End': return spec.max;
    default: return undefined;
  }
}

function addTurningPoint(gesture: Gesture, next: number): void {
  const path = gesture.values;
  const previous = path.at(-1) ?? gesture.start;
  if (previous === next) return;
  const prior = path.at(-2) ?? gesture.start;
  // Coalesce monotone motion while retaining distinct reversals for the carriage backlash model.
  if (path.length && Math.sign(previous - prior) === Math.sign(next - previous)) path[path.length - 1] = next;
  else path.push(next);
  if (path.length > 100) path.shift();
}

export function Knob(props: KnobProps) {
  const root = useRef<HTMLDivElement>(null);
  const rotor = useRef<SVGGElement>(null);
  const display = useRef<HTMLSpanElement>(null);
  const announcement = useRef<HTMLSpanElement>(null);
  const latest = useRef(props);
  const value = useRef(props.value);
  const drag = useRef<Gesture | undefined>();
  const frame = useRef<number | undefined>();

  function paint(next: number, settled: boolean, speak = false) {
    const spec = latest.current;
    const angle = 360 * (spec.turns ?? 1) * ((next - spec.min) / (spec.max - spec.min || 1));
    const text = `${next.toFixed(precision(spec.step))}${spec.unit ? ` ${spec.unit}` : ''}`;
    rotor.current?.setAttribute('transform', `rotate(${angle} 28 28)`);
    if (display.current) display.current.textContent = text;
    if (settled) {
      root.current?.setAttribute('aria-valuenow', String(next));
      root.current?.setAttribute('aria-valuetext', text);
      if (speak && announcement.current) announcement.current.textContent = `${spec.label} ${text}`;
    }
  }

  useLayoutEffect(() => {
    latest.current = props;
    if (drag.current) return;
    value.current = bound(props.value, props);
    paint(value.current, true);
  });

  useEffect(() => {
    const target = root.current;
    if (!target) return;
    const host = target;
    const lifetime = new AbortController();
    const options = { signal: lifetime.signal };
    const angleAt = (event: PointerEvent) => {
      const box = host.getBoundingClientRect();
      return Math.atan2(event.clientY - box.top - box.height / 2, event.clientX - box.left - box.width / 2);
    };
    const cancelFrame = () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
    };
    function schedule() {
      if (frame.current !== undefined) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = undefined;
        const gesture = drag.current;
        const spec = latest.current;
        const next = gesture?.values.at(-1);
        if (next === undefined || !gesture) return;
        paint(next, false);
        if (spec.onGesturePreview) spec.onGesturePreview(gesture.values.slice());
        else spec.onPreview?.(next);
      });
    }
    function finish(event: PointerEvent, cancel: boolean) {
      const gesture = drag.current;
      if (!gesture || gesture.id !== event.pointerId) return;
      drag.current = undefined;
      cancelFrame();
      if (host.hasPointerCapture?.(event.pointerId)) host.releasePointerCapture(event.pointerId);
      const spec = latest.current;
      const next = gesture.values.at(-1);
      if (cancel || spec.disabled || next === undefined) {
        paint(value.current, true);
        spec.onCancel?.();
        return;
      }
      value.current = next;
      paint(next, true, true);
      if (spec.onGestureCommit) spec.onGestureCommit(gesture.values.slice());
      else if (next !== gesture.start) spec.onCommit(next);
      else spec.onCancel?.();
    }

    host.addEventListener('keydown', (event) => {
      const spec = latest.current;
      if (spec.disabled || drag.current) return;
      const requested = keyboardValue(event, value.current, spec);
      if (requested === undefined) return;
      event.preventDefault();
      const next = snapped(requested, spec);
      if (next === value.current) return;
      value.current = next;
      paint(next, true, true);
      spec.onCommit(next);
    }, options);
    host.addEventListener('pointerdown', (event) => {
      if (latest.current.disabled || drag.current || event.button !== 0) return;
      drag.current = { id: event.pointerId, start: value.current, raw: value.current,
        x: event.clientX, angle: angleAt(event), values: [] };
      host.setPointerCapture?.(event.pointerId);
      host.focus({ preventScroll: true });
    }, options);
    host.addEventListener('pointermove', (event) => {
      const gesture = drag.current;
      const spec = latest.current;
      if (!gesture || gesture.id !== event.pointerId || spec.disabled) return;
      if (spec.linear) {
        const dx = event.clientX - gesture.x;
        gesture.x = event.clientX;
        gesture.raw = bound(gesture.raw + dx * (event.shiftKey ? spec.step : (spec.pageStep ?? 10 * spec.step) / 12), spec);
      } else {
        const angle = angleAt(event);
        let delta = angle - gesture.angle;
        gesture.angle = angle;
        if (delta > Math.PI) delta -= 2 * Math.PI;
        if (delta < -Math.PI) delta += 2 * Math.PI;
        gesture.raw = bound(gesture.raw + delta * (spec.max - spec.min) /
          (2 * Math.PI * (spec.turns ?? 1)) * (event.shiftKey ? 0.1 : 1), spec);
      }
      addTurningPoint(gesture, snapped(gesture.raw, spec));
      schedule();
    }, options);
    host.addEventListener('pointerup', (event) => finish(event, false), options);
    host.addEventListener('pointercancel', (event) => finish(event, true), options);
    host.addEventListener('lostpointercapture', (event) => finish(event, true), options);
    return () => {
      lifetime.abort();
      cancelFrame();
      if (drag.current) latest.current.onCancel?.();
      drag.current = undefined;
    };
  }, []);

  return <div ref={root} className="knob-host react-knob" role="slider" tabIndex={props.disabled ? -1 : 0}
    aria-label={props.label} aria-valuemin={props.min} aria-valuemax={props.max} aria-valuenow={props.value}
    aria-disabled={props.disabled || undefined} data-control={props.id} data-testid={props.testId}>
    <svg className="react-knob-face" viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r="26" />
      <g ref={rotor}><path d="M28 7v9" /></g>
    </svg>
    <span ref={display} className="knob-readout" aria-hidden="true" />
    <span ref={announcement} className="sr-only" role="status" aria-live="polite" />
  </div>;
}

export function BenchBackdrop({ prefix }: { prefix: string }) {
  const fill = (name: string) => `url(#${prefix}-${name})`;
  return <svg className="bench-bg" viewBox={`0 0 ${BENCH_W} ${BENCH_H}`} preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <pattern id={`${prefix}-brick`} width="64" height="32" patternUnits="userSpaceOnUse">
        <rect width="64" height="32" fill="#e6e8ea" />
        <path d="M0 0H64M0 16H64M0 32H64M32 0V16M0 16V32M64 16V32" stroke="#c6cbcf" strokeWidth="2" fill="none" />
      </pattern>
      <linearGradient id={`${prefix}-shade`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fff" stopOpacity=".5" /><stop offset="1" stopColor="#000" stopOpacity=".14" />
      </linearGradient>
      <linearGradient id={`${prefix}-wood`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#d9b77c" /><stop offset="1" stopColor="#b98e50" />
      </linearGradient>
    </defs>
    <rect width={BENCH_W} height={TABLE_Y - 10} fill={fill('brick')} />
    <rect width={BENCH_W} height={TABLE_Y - 10} fill={fill('shade')} />
    <g fill="#fff"><rect x="90" width="150" height="9" /><rect x="420" width="150" height="9" /><rect x="750" width="150" height="9" /></g>
    <rect y={TABLE_Y + 10} width={BENCH_W} height={BENCH_H - TABLE_Y - 10} fill="#d3d6da" />
    <path d={`M0 352H${BENCH_W}M0 388H${BENCH_W}`} stroke="#bcc1c6" strokeWidth="2" />
    <rect x="40" y={TABLE_Y - 10} width="920" height="20" rx="3" fill={fill('wood')} stroke="#8a6a37" strokeWidth="1.5" />
    <rect x="40" y={TABLE_Y + 10} width="920" height="7" fill="#946f3a" />
    <rect x="78" y={TABLE_Y + 17} width="22" height={BENCH_H - TABLE_Y - 17} fill="#b78d4f" />
    <rect x="900" y={TABLE_Y + 17} width="22" height={BENCH_H - TABLE_Y - 17} fill="#b78d4f" />
  </svg>;
}
