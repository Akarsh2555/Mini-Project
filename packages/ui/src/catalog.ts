/**
 * The bench equipment as it looks and plugs together on the bench.
 * Sizes are in "bench units": the bench scene is 1000 x 430 units and scales to fit its box.
 * Only presentation lives here - what each part DOES is decided by the engine and config.json.
 */
import klystronImg from './assets/klystron.webp';
import isolatorImg from './assets/isolator.webp';
import wavemeterImg from './assets/wavemeter.webp';
import attenuatorImg from './assets/attenuator.webp';
import slottedImg from './assets/slotted.webp';
import detectorImg from './assets/detector.webp';
import matchedImg from './assets/matched.webp';
import croImg from './assets/cro.webp';
import meta from './assets/catalog.json';

export const BENCH_W = 1000;
export const BENCH_H = 430;
/** y of the table top: parts stand with their bottom edge here. */
export const TABLE_Y = 312;

export interface CatalogEntry {
  id: string;
  /** Image URL (inlined data URI in the bundle), or null when drawn as SVG. */
  img: string | null;
  /** Inline SVG markup used when there is no photo. */
  svg?: string;
  w: number;
  h: number;
  blurb: string;
  /** Which waveguide ports the part has. A source has only an output, a termination only an input. */
  hasIn: boolean;
  hasOut: boolean;
}

type M = Record<string, { aspect: number; units: number; screen: number[] | null }>;
const m = meta as unknown as M;

const photo = (id: string, key: string, img: string, blurb: string, hasIn = true, hasOut = true): CatalogEntry => {
  const e = m[key]!; // key comes from the literal list below
  return { id, img, w: e.units, h: Math.round(e.units * e.aspect), blurb, hasIn, hasOut };
};

/** A plunger-style movable short is not in the source repository, so it is drawn. */
const SHORT_SVG = `<svg viewBox="0 0 100 52" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect x="0" y="6" width="10" height="40" rx="2" fill="#9bb7a2" stroke="#4d6b57" stroke-width="1.5"/>
  <rect x="10" y="12" width="58" height="28" fill="#b8cfbf" stroke="#4d6b57" stroke-width="1.5"/>
  <rect x="68" y="16" width="14" height="20" fill="#8c9aa0" stroke="#3f4a50" stroke-width="1.5"/>
  <rect x="82" y="10" width="16" height="32" rx="3" fill="#cfd5d8" stroke="#3f4a50" stroke-width="1.5"/>
  <g stroke="#3f4a50" stroke-width="1"><line x1="86" y1="14" x2="86" y2="38"/><line x1="90" y1="14" x2="90" y2="38"/><line x1="94" y1="14" x2="94" y2="38"/></g>
</svg>`;

export const CATALOG: Record<string, CatalogEntry> = {
  klystron: photo('klystron', 'klystron', klystronImg, 'Reflex-klystron microwave source. Output only.', false, true),
  isolator: photo('isolator', 'isolator', isolatorImg, 'One-way: passes forward power, absorbs reflections.'),
  wavemeter: photo('wavemeter', 'wavemeter', wavemeterImg, 'Cavity frequency meter: the signal dips when tuned to f.'),
  attenuator: photo('attenuator', 'attenuator', attenuatorImg, 'Sets how much power reaches the line.'),
  slotted: photo('slotted', 'slotted', slottedImg, 'Probe on a carriage reads the standing wave.'),
  short: { id: 'short', img: null, svg: SHORT_SVG, w: 92, h: 48, blurb: 'Terminates the line; the micrometer moves the load plane.', hasIn: true, hasOut: false },
  matched: photo('matched', 'matched', matchedImg, 'Absorbs all power: no reflection.', true, false),
};

export const DETECTOR_IMG = detectorImg;
export const CRO_IMG = croImg;
const cro = m['cro']!;
/** The scope photo's size (bench units) and where its green screen is, as fractions of the photo. */
export const CRO = {
  w: cro.units,
  h: Math.round(cro.units * cro.aspect),
  screen: cro.screen as number[],
};

export const entryFor = (id: string): CatalogEntry | undefined => CATALOG[id];
