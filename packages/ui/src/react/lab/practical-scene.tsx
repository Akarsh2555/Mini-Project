import type { PracticalConfigSnapshot, RunAction } from '@lab/contracts';
import type { PracticalBenchState } from '@lab/engine';
import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { BENCH_H, BENCH_W, CATALOG, DETECTOR_IMG, TABLE_Y } from '../../catalog';
import { instrumentNames } from '../../practical-bench-view';
import { BenchBackdrop } from './Instruments';

const labelOf = (device: string) => instrumentNames[device] ?? device;
const emptyBench: PracticalBenchState = { installed: [], ready: false, connections: [] };

export function PracticalDeviceImage({ device }: { device: string }) {
  const img = device === 'detector' ? DETECTOR_IMG : CATALOG[device]?.img;
  if (img) return <img src={img} alt="" draggable={false} />;
  if (device === 'short') return <svg viewBox="0 0 100 52" aria-hidden="true">
    <rect x="0" y="6" width="10" height="40" rx="2" fill="#9bb7a2" stroke="#4d6b57" strokeWidth="1.5" />
    <rect x="10" y="12" width="58" height="28" fill="#b8cfbf" stroke="#4d6b57" strokeWidth="1.5" />
    <g className="short-plunger">
      <rect x="68" y="16" width="14" height="20" fill="#8c9aa0" stroke="#3f4a50" strokeWidth="1.5" />
      <rect x="82" y="10" width="16" height="32" rx="3" fill="#cfd5d8" stroke="#4f4a50" strokeWidth="1.5" />
      <path d="M86 14v24m4-24v24m4-24v24" stroke="#4f4a50" strokeWidth="1" />
    </g>
  </svg>;
  return <span className="bench-device-face" data-device-face={device} aria-hidden="true" />;
}

export function usePracticalWiring(bench: PracticalBenchState | undefined, commit: (actions: readonly RunAction[]) => void) {
  const current = bench ?? emptyBench;
  const [output, setOutput] = useState<number | null>(null);
  const [diagnostic, setDiagnostic] = useState<string>();
  const placed = new Set(current.installed);
  const byInput = new Map(current.connections.map((connection) => [connection.to, connection]));
  const byOutput = new Map(current.connections.map((connection) => [connection.from, connection]));
  const clear = () => { setOutput(null); setDiagnostic(undefined); };
  const control = (id: string, value: number) => {
    clear();
    commit([{ type: 'control', id: `bench:${id}`, value }]);
  };
  const diagnose = () => setDiagnostic(current.ready ? 'Connections verified. Start the source.'
    : current.connections.some(({ from, to }) => from !== to) ? 'A cable is on the wrong input. Use the connection guide to rewire it.'
      : 'Place all components, connect the ports in the guide, and bolt each joint.');

  return {
    bench: current, placed, byInput, byOutput, output, diagnostic, clear, control, diagnose,
    arm(index: number) { setDiagnostic(undefined); setOutput(output === index ? null : index); },
    wire(index: number, from = output) { if (from !== null) control(`wire:${index}`, from + 1); },
  };
}

type Wiring = ReturnType<typeof usePracticalWiring>;
type BenchConfig = PracticalConfigSnapshot['config']['bench'];

export function PracticalPalette({ config, wiring, disabled }: { config: BenchConfig; wiring: Wiring; disabled: boolean }) {
  return <section className="panel palette-panel">
    <h2>Components</h2>
    <p className="menu-help">Place the instruments. Select an output, select its input, then bolt the joint.</p>
    <ul className="palette" data-practical="palette">
      {config.devices.map((device) => {
        const placed = wiring.placed.has(device);
        return <li key={device}><button className={`pal-item${placed ? ' placed' : ''}`} data-setup-device={device} disabled={disabled}
          aria-pressed={placed} aria-label={`${placed ? 'Remove' : 'Place'} ${labelOf(device)}`}
          onClick={() => wiring.control(`place:${device}`, placed ? 0 : 1)}>
          <span className="pal-thumb"><PracticalDeviceImage device={device} /></span>
          <span className="pal-text"><b>{labelOf(device)}</b></span><span className="pal-state" aria-hidden="true">{placed ? '✓' : '+'}</span>
        </button></li>;
      })}
    </ul>
    <div className="side-actions">
      <button data-action="practical-check" onClick={wiring.diagnose}>Check connections</button>
      <button className="primary" data-action="practical-assemble" disabled={disabled}
        onClick={() => wiring.control('assemble', 1)}>Quick assemble (demo)</button>
    </div>
  </section>;
}

function Cable({ d, bolted, x, y }: { d: string; bolted: boolean; x: number; y: number }): ReactNode {
  const stroke = bolted ? '#167252' : '#a7422e';
  return <><path className="wire-shadow" d={d} /><path className="wire-main" d={d} stroke={stroke} />
    <circle cx={x} cy={y} r={6} fill={stroke} /></>;
}

const pct = (value: number, basis: number) => `${100 * value / basis}%`;

export function PracticalScene({ config, wiring, disabled }: { config: BenchConfig; wiring: Wiring; disabled: boolean }) {
  const { devices, wires, through } = config;
  const { byInput, byOutput, bench, placed } = wiring;
  const uid = useId().replaceAll(':', '');
  const branch = devices.filter((device) => !through.includes(device));
  const scene = useRef<HTMLDivElement>(null);
  const dragPath = useRef<SVGPathElement>(null);
  const gesture = useRef<{ index: number; pointer: number; startX: number; startY: number; moved: boolean }>();
  const frame = useRef<number>();
  const suppressClick = useRef(false);
  useEffect(() => () => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
  }, []);

  const x = (device: string) => {
    const index = through.indexOf(device);
    return index >= 0 ? 86 + 828 * index / Math.max(1, through.length - 1) : 197 + 195 * branch.indexOf(device);
  };
  const y = (device: string) => through.includes(device) ? TABLE_Y - 99 : TABLE_Y - 234;
  const portY = (device: string, position: number) => y(device) + BENCH_H * 0.23 * position / 100;
  const outputPorts = (device: string) => wires.flatMap(({ from }, index) => from === device ? [index] : []);
  const outputPosition = (index: number) => {
    const source = wires[index]?.from;
    const outputs = source ? outputPorts(source) : [];
    return outputs.length === 1 ? 55 : 40 + 23 * outputs.indexOf(index);
  };

  const endGesture = () => {
    gesture.current = undefined;
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    dragPath.current?.setAttribute('d', '');
  };
  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = gesture.current;
    const rect = scene.current?.getBoundingClientRect();
    if (!drag || drag.pointer !== event.pointerId || !rect?.width || !rect.height) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
    drag.moved = true;
    const from = wires[drag.index]?.from;
    if (!from) return;
    const targetX = (event.clientX - rect.left) * BENCH_W / rect.width;
    const targetY = (event.clientY - rect.top) * BENCH_H / rect.height;
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      dragPath.current?.setAttribute('d', `M${x(from) + 45} ${portY(from, outputPosition(drag.index))}L${targetX} ${targetY}`);
    });
  };
  const finish = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = gesture.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    endGesture();
    if (!drag.moved) return;
    suppressClick.current = true;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>('button[data-input]');
    if (target && !target.disabled && scene.current?.contains(target)) wiring.wire(Number(target.dataset['input']), drag.index);
  };
  const correct = bench.connections.filter(({ from, to, bolted }) => bolted && from === to).length;
  const hint = wiring.diagnostic ?? (bench.ready ? 'Bench assembled and bolted.' : wiring.output !== null ? 'Select the input that receives this output.'
    : `${bench.installed.length} of ${devices.length} instruments placed · ${correct} of ${wires.length} joints ready.`);

  return <section className="panel bench-panel" data-practical="bench-state" data-ready={bench.ready}
    onKeyDown={(event) => { if (event.key === 'Escape') { endGesture(); wiring.clear(); } }}>
    <h2>Test bench</h2>
    <div className="bench practical-bench-scene" ref={scene}>
      <BenchBackdrop prefix={`practical-${uid}`} />
      <svg className="bench-wires" viewBox={`0 0 ${BENCH_W} ${BENCH_H}`} preserveAspectRatio="none" data-practical="wires" aria-hidden="true">
        {bench.connections.map(({ from, to, bolted }) => {
          const a = wires[from]?.from;
          const b = wires[to]?.to;
          if (!a || !b) return null;
          const x1 = x(a) + 45;
          const x2 = x(b) - 45;
          const y1 = portY(a, outputPosition(from));
          const y2 = portY(b, 55);
          const mid = (x1 + x2) / 2;
          return <Cable key={to} d={`M${x1} ${y1} C${mid} ${y1 + 26},${mid} ${y2 + 26},${x2} ${y2}`} bolted={bolted} x={x2} y={y2} />;
        })}
        <path ref={dragPath} className="wire-main" d="" stroke="#12635a" strokeDasharray="7 5" />
      </svg>
      <div className="bench-items" data-practical="apparatus">
        {bench.installed.map((device) => {
          const portIn = wires.findIndex(({ to }) => to === device);
          const outputs = outputPorts(device);
          return <div className="item practical-apparatus" key={device} style={{ left: pct(x(device), BENCH_W), top: pct(y(device), BENCH_H) }}>
            <div className="item-media"><PracticalDeviceImage device={device} /></div>
            <span className="item-label">{labelOf(device)}</span>
            {portIn >= 0 && <button className={`port port-in${byInput.has(portIn) ? ' connected' : ''}`}
              data-input={portIn} aria-label={`${labelOf(device)} input`} disabled={disabled}
              onClick={() => wiring.wire(portIn)} />}
            {outputs.map((index, i) => <button key={index}
              className={`port port-out${byOutput.has(index) ? ' connected' : ''}${index === wiring.output ? ' armed' : ''}`}
              style={{ top: `${outputPosition(index)}%` }} data-output={index} aria-pressed={index === wiring.output}
              aria-label={`${labelOf(device)} output${outputs.length > 1 ? ` ${i + 1}` : ''}`} disabled={disabled}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                suppressClick.current = false;
                gesture.current = { index, pointer: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false };
                event.currentTarget.setPointerCapture?.(event.pointerId);
              }}
              onPointerMove={move} onPointerUp={finish} onPointerCancel={endGesture} onLostPointerCapture={endGesture}
              onClick={(event) => {
                if (suppressClick.current && event.detail > 0) { suppressClick.current = false; return; }
                wiring.arm(index);
              }} />)}
          </div>;
        })}
      </div>
    </div>
    <p className="bench-hint" data-practical="bench-hint" role="status">{hint}</p>
    <details className="practical-connections"><summary>Connection guide and flange controls</summary>
      <ol data-practical="connections">
        {wires.map(({ from, to }, index) => {
          const link = byInput.get(index);
          const linkedDevice = link ? wires[link.from]?.from : undefined;
          const group = `${labelOf(from)} → ${labelOf(to)}`;
          return <li key={group}>
            <span><strong>{group}</strong><small>{link ? `${linkedDevice ? labelOf(linkedDevice) : 'Output'} · ${link.bolted ? 'Bolted' : 'Loose'}` : 'Unconnected'}</small></span>
            <button data-output={index} aria-label={`Select ${labelOf(from)} output for ${labelOf(to)}`} aria-pressed={index === wiring.output}
              disabled={disabled || !placed.has(from)} onClick={() => wiring.arm(index)}>Output</button>
            <button data-input={index} aria-label={`Connect to ${labelOf(to)} input`} disabled={disabled || !placed.has(to)}
              onClick={() => wiring.wire(index)}>Input</button>
            <button data-flange={index} disabled={disabled || !link} aria-pressed={Boolean(link?.bolted)}
              aria-label={`${link?.bolted ? 'Loosen' : 'Bolt'} ${labelOf(to)} flange`}
              onClick={() => wiring.control(`bolt:${index}`, link?.bolted ? 0 : 1)}>{link?.bolted ? 'Loosen' : 'Bolt'}</button>
            <button data-unplug={index} disabled={disabled || !link} aria-label={`Disconnect ${labelOf(to)}`}
              onClick={() => wiring.control(`wire:${index}`, 0)}>Disconnect</button>
          </li>;
        })}
      </ol>
    </details>
  </section>;
}
