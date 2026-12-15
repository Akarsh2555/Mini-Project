import { useEffect, useId, useRef, useState, type CSSProperties, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Link, PlacedComponent } from '@lab/engine';
import { BENCH_H, BENCH_W, CATALOG, TABLE_Y } from '../../catalog';
import { BenchBackdrop } from './Instruments';

const GAP = 26;
const BENCH_RIGHT = 960;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const left = (x: number) => `${100 * x / BENCH_W}%`;
const top = (y: number) => `${100 * y / BENCH_H}%`;
const widthOf = (id: string) => CATALOG[id]?.w ?? 80;
const jointKey = (wire: Link) => `${wire.from}:${wire.to}`;

export const benchPartType = 'application/x-lab-component';
export const quickChain = ['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short'] as const;

export function nearestPosition(layout: ReadonlyMap<string, number>, id: string, desired: number): number {
  const width = widthOf(id);
  const max = BENCH_RIGHT - width - GAP;
  for (let offset = 0; offset <= BENCH_W; offset += 4) {
    for (const trial of offset === 0 ? [desired] : [desired + offset, desired - offset]) {
      const position = clamp(trial, 4, max);
      if ([...layout].every(([other, x]) => other === id || position + width + GAP <= x ||
        position >= x + widthOf(other) + GAP)) return position;
    }
  }
  return clamp(desired, 4, max);
}

export function benchLayout(parts: readonly PlacedComponent[], offsets: ReadonlyMap<string, number>) {
  const positions = new Map<string, number>();
  for (const { id } of parts) {
    const offset = offsets.get(id);
    if (offset !== undefined) positions.set(id, offset);
  }
  for (const { id } of parts) if (!positions.has(id)) positions.set(id, nearestPosition(positions, id, 10));
  return positions;
}

export function PartImage({ id }: { id: string }) {
  const photo = CATALOG[id]?.img;
  if (photo) return <img src={photo} alt="" draggable={false} />;
  if (id !== 'short') return null;
  return <svg viewBox="0 0 100 52" aria-hidden="true">
    <rect x="0" y="6" width="10" height="40" rx="2" fill="#9bb7a2" stroke="#4d6b57" strokeWidth="1.5" />
    <rect x="10" y="12" width="58" height="28" fill="#b8cfbf" stroke="#4d6b57" strokeWidth="1.5" />
    <g className="short-plunger">
      <rect x="68" y="16" width="14" height="20" fill="#8c9aa0" stroke="#4f4a50" strokeWidth="1.5" />
      <rect x="82" y="10" width="16" height="32" rx="3" fill="#cfd5d8" stroke="#3f4a50" strokeWidth="1.5" />
      <path d="M86 14v24m4-24v24m4-24v24" stroke="#3f4a50" strokeWidth="1" />
    </g>
  </svg>;
}

function portPosition(layout: ReadonlyMap<string, number>, id: string, output: boolean) {
  const x = layout.get(id);
  const part = CATALOG[id];
  if (x === undefined || !part) return undefined;
  return { x: x + (output ? part.w : 0), y: TABLE_Y + 4 - part.h * 0.45 };
}

function wireGeometry(layout: ReadonlyMap<string, number>, wire: Link) {
  const a = portPosition(layout, wire.from, true);
  const b = portPosition(layout, wire.to, false);
  if (!a || !b) return undefined;
  const bend = clamp(Math.abs(b.x - a.x) / 3, 14, 90);
  const sag = 26;
  return {
    path: `M${a.x} ${a.y} C${a.x + bend} ${a.y + sag} ${b.x - bend} ${b.y + sag} ${b.x} ${b.y}`,
    joint: `translate(${(a.x + b.x) / 2} ${(a.y + b.y) / 2 + sag * 0.75})`,
  };
}

interface SceneProps {
  parts: readonly PlacedComponent[];
  links: readonly Link[];
  positions: ReadonlyMap<string, number>;
  label(id: string): string;
  readOnly: boolean;
  source: string | null;
  shortMm: number;
  add(id: string, x?: number): void;
  remove(id: string): void;
  move(id: string, x: number): void;
  arm(id: string | null): void;
  connect(from: string, to: string): void;
  bolt(wire: Link): void;
  removeWire(wire: Link): void;
}

type Gesture = {
  type: 'part' | 'wire';
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  grabOffset: number;
  clientX: number;
  clientY: number;
  moved: boolean;
};

export function CutoffScene(props: SceneProps) {
  const prefix = useId();
  const propsRef = useRef(props);
  propsRef.current = props;
  const bench = useRef<HTMLDivElement>(null);
  const rubber = useRef<SVGLineElement>(null);
  const partNodes = useRef(new Map<string, HTMLDivElement>());
  const wireNodes = useRef(new Map<string, SVGGElement>());
  const gesture = useRef<Gesture | null>(null);
  const skipOutputClick = useRef<string | null>(null);
  const [focusPart, setFocusPart] = useState<string | null>(null);

  function toBench(clientX: number, clientY: number) {
    const bounds = bench.current?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return { x: 0, y: 0 };
    return { x: (clientX - bounds.left) * BENCH_W / bounds.width, y: (clientY - bounds.top) * BENCH_H / bounds.height };
  }

  function setPartPosition(id: string, x: number) {
    const node = partNodes.current.get(id);
    if (node) node.style.left = left(x);
    const { links, positions } = propsRef.current;
    const layout = new Map(positions).set(id, x);
    for (const wire of links) {
      if (wire.from !== id && wire.to !== id) continue;
      const path = wireGeometry(layout, wire);
      const group = wireNodes.current.get(jointKey(wire));
      if (!path || !group) continue;
      for (const branch of group.querySelectorAll<SVGPathElement>('.wire-shadow, .wire')) branch.setAttribute('d', path.path);
      group.querySelector('.joint')?.setAttribute('transform', path.joint);
    }
  }

  useEffect(() => {
    let frame: number | undefined;
    let skipTimer: ReturnType<typeof setTimeout> | undefined;
    const removePreview = () => rubber.current?.setAttribute('visibility', 'hidden');

    const draw = () => {
      frame = undefined;
      const active = gesture.current;
      if (!active?.moved) return;
      const point = toBench(active.clientX, active.clientY);
      if (active.type === 'part') {
        const x = clamp(point.x - active.grabOffset, 4, BENCH_RIGHT - widthOf(active.id) - GAP);
        setPartPosition(active.id, x);
      } else {
        const a = portPosition(propsRef.current.positions, active.id, true);
        const line = rubber.current;
        if (!a || !line) return;
        line.setAttribute('x1', String(a.x));
        line.setAttribute('y1', String(a.y));
        line.setAttribute('x2', String(point.x));
        line.setAttribute('y2', String(point.y));
        line.setAttribute('visibility', 'visible');
      }
    };
    const pointerMove = (event: PointerEvent) => {
      const active = gesture.current;
      if (active?.pointerId !== event.pointerId) return;
      active.clientX = event.clientX;
      active.clientY = event.clientY;
      if (!active.moved && Math.hypot(event.clientX - active.startX, event.clientY - active.startY) < 4) return;
      if (!active.moved && active.type === 'part') partNodes.current.get(active.id)?.classList.add('dragging');
      active.moved = true;
      if (frame === undefined) frame = requestAnimationFrame(draw);
    };
    const stop = (event: PointerEvent | null) => {
      const active = gesture.current;
      if (!active || (event && event.pointerId !== active.pointerId)) return;
      gesture.current = null;
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      removePreview();
      if (!active.moved) return;
      const current = propsRef.current;
      if (active.type === 'part') {
        partNodes.current.get(active.id)?.classList.remove('dragging');
        const previous = current.positions.get(active.id);
        if (previous === undefined) return;
        const adjusted = event ? nearestPosition(
          current.positions, active.id, toBench(event.clientX, event.clientY).x - active.grabOffset,
        ) : previous;
        setPartPosition(active.id, adjusted);
        if (event) current.move(active.id, adjusted);
      } else {
        skipOutputClick.current = active.id;
        skipTimer = setTimeout(() => { skipOutputClick.current = null; }, 0);
        if (event) {
          const port = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>('[data-port="in"]');
          const destination = port && bench.current?.contains(port) ? port.dataset['id'] : undefined;
          if (destination) current.connect(active.id, destination);
          else current.arm(null);
        }
      }
    };
    const pointerUp = (event: PointerEvent) => stop(event);
    const cancel = () => stop(null);
    window.addEventListener('pointermove', pointerMove);
    window.addEventListener('pointerup', pointerUp);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('pointermove', pointerMove);
      window.removeEventListener('pointerup', pointerUp);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (skipTimer !== undefined) clearTimeout(skipTimer);
    };
  }, []);

  useEffect(() => {
    if (focusPart) {
      partNodes.current.get(focusPart)?.focus();
      setFocusPart(null);
    }
  }, [focusPart, props.parts]);

  function begin(event: ReactPointerEvent<HTMLElement>, id: string, type: Gesture['type']) {
    if (props.readOnly || event.button !== 0 || gesture.current) return;
    if (type === 'part' && (event.target as Element).closest('button')) return;
    gesture.current = {
      type, id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      clientX: event.clientX, clientY: event.clientY, moved: false,
      grabOffset: toBench(event.clientX, event.clientY).x - (props.positions.get(id) ?? 0),
    };
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const id = event.dataTransfer.getData(benchPartType);
    if (props.readOnly || !id) return;
    props.add(id, toBench(event.clientX, event.clientY).x - widthOf(id) / 2);
    setFocusPart(id);
  }

  return <div className="bench" data-role="bench" ref={bench} onDragOver={event => {
    if (!props.readOnly && event.dataTransfer.types.includes(benchPartType)) event.preventDefault();
  }} onDrop={drop} style={{ '--short-shift': `${-props.shortMm / 6}px` } as CSSProperties}>
    <BenchBackdrop prefix={`cutoff-${prefix}`} />
    <div className="bench-items" data-role="bench-items">
      {props.parts.map(({ id }) => {
        const part = CATALOG[id];
        if (!part) return null;
        const name = props.label(id);
        const x = props.positions.get(id) ?? 10;
        const input = props.links.some(link => link.to === id);
        const output = props.links.some(link => link.from === id);
        return <div key={id} ref={node => { if (node) partNodes.current.set(id, node); else partNodes.current.delete(id); }} className="item"
          data-role="component" data-id={id} tabIndex={0} role="group"
          aria-label={props.readOnly ? name : `${name}. Arrow keys move it along the bench, Delete removes it.`}
          style={{ left: left(x), top: top(TABLE_Y + 4 - part.h), width: left(part.w), height: top(part.h) }}
          onPointerDown={event => begin(event, id, 'part')}
          onKeyDown={event => {
            if (props.readOnly || event.target !== event.currentTarget) return;
            if (event.key === 'Delete' || event.key === 'Backspace') {
              event.preventDefault();
              props.remove(id);
            } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault();
              const shift = (event.shiftKey ? 40 : 8) * (event.key === 'ArrowLeft' ? -1 : 1);
              props.move(id, nearestPosition(props.positions, id, x + shift));
            }
          }}>
          <div className="item-media"><PartImage id={id} /></div>
          <span className="item-label">{name}</span>
          {part.hasIn && <button type="button" className={`port port-in${input ? ' connected' : ''}`} data-port="in" data-id={id}
            disabled={props.readOnly} aria-label={`Input port of ${name}`}
            onClick={() => { if (props.source) props.connect(props.source, id); }} />}
          {part.hasOut && <button type="button" className={`port port-out${output ? ' connected' : ''}${props.source === id ? ' armed' : ''}`}
            data-port="out" data-id={id} disabled={props.readOnly} aria-pressed={props.source === id}
            aria-label={`Output port of ${name}`} onPointerDown={event => begin(event, id, 'wire')}
            onClick={() => { if (skipOutputClick.current !== id) props.arm(props.source === id ? null : id); }} />}
          <button type="button" className="item-x" disabled={props.readOnly} aria-label={`Remove ${name} from the bench`}
            onClick={() => props.remove(id)}>×</button>
        </div>;
      })}
    </div>
    <svg className="bench-wires" viewBox={`0 0 ${BENCH_W} ${BENCH_H}`} preserveAspectRatio="none" data-role="wires" role="group" aria-label="Waveguide connections">
      {props.links.map(wire => {
        const geometry = wireGeometry(props.positions, wire);
        if (!geometry) return null;
        const key = jointKey(wire);
        const label = `Flange ${props.label(wire.from)} to ${props.label(wire.to)}, ${wire.bolted ? 'bolted' : 'loose'}`;
        return <g key={key} ref={node => { if (node) wireNodes.current.set(key, node); else wireNodes.current.delete(key); }}>
          <path d={geometry.path} className="wire-shadow" /><path d={geometry.path} className="wire" />
          <g transform={geometry.joint} className={`joint ${wire.bolted ? 'bolted' : 'loose'}`} tabIndex={props.readOnly ? -1 : 0} role="button"
            aria-disabled={props.readOnly} aria-label={label} data-role="flange" data-from={wire.from} data-to={wire.to} data-bolted={wire.bolted}
            onClick={() => { if (!props.readOnly) props.bolt(wire); }}
            onKeyDown={event => {
              if (props.readOnly) return;
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); props.bolt(wire); }
              else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); props.removeWire(wire); }
            }}>
            <rect x="-11" y="-11" width="22" height="22" rx="3" />
            {wire.bolted ? <path d="M-5 0l4 4l7-8" className="glyph" /> : <><path d="M0-6v7" className="glyph" /><circle cy="5" r="1.6" className="glyph-dot" /></>}
          </g>
        </g>;
      })}
      <line className="rubber" visibility="hidden" ref={rubber} />
    </svg>
  </div>;
}
