import { readFileSync } from 'node:fs';
import { parseConfig, sessionFrequency_Hz } from '../../packages/engine/src/factory';
const CFG = parseConfig(JSON.parse(readFileSync('experiments/cutoff-frequency/config.json', 'utf8')));
const hits: number[] = [];
for (let s = 1; s < 5000 && hits.length < 3; s++) if (Math.abs(sessionFrequency_Hz(CFG, s) - 9.4e9) < 1) hits.push(s);
const others = [7, 123, 4243, 98765].map((s) => [s, sessionFrequency_Hz(CFG, s) / 1e9]);
console.log(JSON.stringify({ seeds_at_9p4GHz: hits, others }));
