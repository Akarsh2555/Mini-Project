import { BENCH_W, BENCH_H, TABLE_Y } from './catalog';

export function benchBackdrop(prefix: string): string {
  return `<svg class="bench-bg" viewBox="0 0 ${BENCH_W} ${BENCH_H}" preserveAspectRatio="none" aria-hidden="true">
  <defs>
    <pattern id="${prefix}-brick" width="64" height="32" patternUnits="userSpaceOnUse">
      <rect width="64" height="32" fill="#e6e8ea"/>
      <path d="M0 0H64M0 16H64M0 32H64M32 0V16M0 16V32M64 16V32" stroke="#c6cbcf" stroke-width="2" fill="none"/>
    </pattern>
    <linearGradient id="${prefix}-shade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#000" stop-opacity=".14"/>
    </linearGradient>
    <linearGradient id="${prefix}-wood" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#d9b77c"/><stop offset="1" stop-color="#b98e50"/>
    </linearGradient>
  </defs>
  <rect width="${BENCH_W}" height="${TABLE_Y - 10}" fill="url(#${prefix}-brick)"/>
  <rect width="${BENCH_W}" height="${TABLE_Y - 10}" fill="url(#${prefix}-shade)"/>
  <g fill="#fff"><rect x="90" width="150" height="9"/><rect x="420" width="150" height="9"/><rect x="750" width="150" height="9"/></g>
  <rect y="${TABLE_Y + 10}" width="${BENCH_W}" height="${BENCH_H - TABLE_Y - 10}" fill="#d3d6da"/>
  <path d="M0 352H${BENCH_W}M0 388H${BENCH_W}" stroke="#bcc1c6" stroke-width="2"/>
  <rect x="40" y="${TABLE_Y - 10}" width="920" height="20" rx="3" fill="url(#${prefix}-wood)" stroke="#8a6a37" stroke-width="1.5"/>
  <rect x="40" y="${TABLE_Y + 10}" width="920" height="7" fill="#946f3a"/>
  <rect x="78" y="${TABLE_Y + 17}" width="22" height="${BENCH_H - TABLE_Y - 17}" fill="#b78d4f"/>
  <rect x="900" y="${TABLE_Y + 17}" width="22" height="${BENCH_H - TABLE_Y - 17}" fill="#b78d4f"/>
</svg>`;
}
