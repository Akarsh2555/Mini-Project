/**
 * Waveguide components are two-port, so a valid bench is a simple directed path: at most one
 * outgoing and one incoming link per component, no cycles, the klystron first, a termination last.
 * The required order comes from config.json with one swappable group, so the report's order
 * (attenuator before wavemeter) and the spec's order both pass.
 *
 * Every failure returns a code and a physical reason, never a bare "wrong". A loose flange is a
 * warning, not an error: the bench is wired correctly but solveBench receives linkOk = false.
 * A reversed isolator is not a topology fault at all; it is 40 dB of loss in the physics.
 */
export type ComponentKind =
  | 'klystron'
  | 'isolator'
  | 'wavemeter'
  | 'attenuator'
  | 'slotted'
  | 'short'
  | 'matchedLoad';

export interface PlacedComponent {
  id: string;
  kind: ComponentKind;
}

/** The output flange of `from` is bolted (or not) to the input flange of `to`. The UI only allows out -> in. */
export interface Link {
  from: string;
  to: string;
  bolted: boolean;
}

export type Stage = ComponentKind | { anyOrder: ComponentKind[] };

export interface TopologyRule {
  required: Stage[];
  terminal: ComponentKind[];
  why: Record<string, string>;
}

export interface Diagnostic {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  components?: string[];
}

export interface TopologyResult {
  ok: boolean;
  allBolted: boolean;
  chain: string[] | null;
  terminal: ComponentKind | null;
  diagnostics: Diagnostic[];
}

export function validateTopology(
  components: PlacedComponent[],
  links: Link[],
  rule: TopologyRule,
): TopologyResult {
  const dx: Diagnostic[] = [];
  const err = (code: string, message: string, c?: string[]) =>
    dx.push({ code, severity: 'error', message, ...(c ? { components: c } : {}) });
  const byId = new Map(components.map((c) => [c.id, c]));
  // Safe: kindOf is only ever called with ids taken from `components` or from a validated chain.
  const kindOf = (id: string) => byId.get(id)!.kind;

  const next = new Map<string, string>();
  const indeg = new Map<string, number>();
  let allBolted = true;
  for (const l of links) {
    if (!byId.has(l.from) || !byId.has(l.to)) {
      err('dangling-link', 'A link refers to a component that is not on the bench.');
      continue;
    }
    if (l.from === l.to) {
      err('self-link', 'A component cannot be connected to itself.', [l.from]);
      continue;
    }
    if (next.has(l.from))
      err('branch', `${l.from} output feeds two components. Waveguide ports are two-port: use one chain.`, [l.from]);
    next.set(l.from, l.to);
    indeg.set(l.to, (indeg.get(l.to) ?? 0) + 1);
    if (!l.bolted) {
      allBolted = false;
      dx.push({
        code: 'flange-loose',
        severity: 'warning',
        message: `The flange between ${l.from} and ${l.to} is not bolted: the joint leaks and no power is delivered.`,
        components: [l.from, l.to],
      });
    }
  }
  for (const [id, n] of indeg) if (n > 1) err('merge', `${id} input is fed by ${n} components.`, [id]);

  for (const c of components) {
    // Cycle detection on the functional graph.
    const seen = new Set<string>();
    let cur: string | undefined = c.id;
    while (cur !== undefined && !seen.has(cur)) {
      seen.add(cur);
      cur = next.get(cur);
    }
    if (cur !== undefined) {
      err('cycle', 'The connections form a loop.', [...seen]);
      break;
    }
  }
  if (dx.some((d) => d.severity === 'error'))
    return { ok: false, allBolted, chain: null, terminal: null, diagnostics: dx };

  const sources = components.filter((c) => c.kind === 'klystron');
  if (sources.length !== 1) {
    err(
      'source-count',
      sources.length === 0
        ? 'There is no klystron mount on the bench.'
        : 'Only one klystron mount can drive the bench.',
    );
    return { ok: false, allBolted, chain: null, terminal: null, diagnostics: dx };
  }
  const src = sources[0]!; // length checked above
  if ((indeg.get(src.id) ?? 0) > 0)
    err('source-not-first', 'The klystron mount must be the first component: nothing may feed it.', [src.id]);

  const chain: string[] = [src.id];
  for (let cur = next.get(src.id); cur !== undefined; cur = next.get(cur)) chain.push(cur);
  const placedKinds = new Set(components.map((c) => c.kind));
  const chainKinds = chain.map(kindOf);

  let i = 1;
  for (const st of rule.required) {
    if (typeof st === 'string') {
      if (st === 'klystron') continue; // pinned first above
      if (chainKinds[i] !== st) {
        const found = chainKinds[i];
        err(
          placedKinds.has(st) ? 'wrong-order' : 'missing-component',
          (placedKinds.has(st)
            ? found
              ? `Expected the ${st} here, found the ${found}. `
              : `The ${st} is on the bench but is not connected after ${chain[chain.length - 1]}. `
            : `The ${st} is missing. `) + (rule.why[st] ?? ''),
          found ? [chain[i]!] : [],
        );
        break;
      }
      i++;
    } else {
      const group = chainKinds.slice(i, i + st.anyOrder.length);
      const ok = st.anyOrder.every((k) => group.includes(k)) && group.length === st.anyOrder.length;
      if (!ok) {
        const missing = st.anyOrder.filter((k) => !group.includes(k));
        err(
          missing.some((k) => !placedKinds.has(k)) ? 'missing-component' : 'wrong-order',
          `Between the isolator and the slotted section the bench needs the ${st.anyOrder.join(' and ')} (in either order). ` +
            missing.map((k) => rule.why[k] ?? '').join(' '),
        );
        break;
      }
      i += st.anyOrder.length;
    }
  }
  if (!dx.some((d) => d.severity === 'error')) {
    const last = chainKinds[chainKinds.length - 1]!; // chain always holds the source
    if (!rule.terminal.includes(last) || chain.length !== i + 1) {
      err(
        chain.length > i + 1 ? 'extra-components' : 'open-end',
        chain.length > i + 1
          ? 'There are components after the termination.'
          : (rule.why['terminal'] ?? 'The waveguide must end in a termination.'),
      );
    }
  }
  const ok = !dx.some((d) => d.severity === 'error');
  return { ok, allBolted, chain: ok ? chain : null, terminal: ok ? chainKinds[chainKinds.length - 1]! : null, diagnostics: dx };
}
