import { readFileSync } from 'node:fs';
import { parseConfig } from '../../packages/engine/src/factory';
import { Session } from '../../packages/engine/src/session';
const CFG = parseConfig(JSON.parse(readFileSync('experiments/cutoff-frequency/config.json', 'utf8')));
const chain = ['klystron','isolator','wavemeter','attenuator','slotted','short'];
const kinds = Object.fromEntries(CFG.components.map((c) => [c.id, c.kind]));
let atT0 = [] as number[], worstLow = 99, worstHigh = 0, fcPass = 0;
for (let seed = 1; seed <= 300; seed++) {
  const S = new Session(CFG, seed, 'realistic'); let t = 1;
  S.do({ type: 'place', components: chain.map((id) => ({ id, kind: kinds[id] as any })) }, t++);
  S.do({ type: 'link', links: chain.slice(0,-1).map((from,i)=>({from,to:chain[i+1]!,bolted:true})) }, t++);
  S.do({ type:'control', id:'beamV', value:300 }, t++); S.do({ type:'control', id:'repellerV', value:-205 }, t++);
  const env0 = S.channel.environment(0);
  const o0 = S.outputs(0);
  // drum tuned to the frequency AT t=0 (what a student sees when they tune)
  const drum = S.models.wavemeter.drumForFreq_mm(o0.freq_Hz, env0.wavemeterCalErr);
  S.do({ type:'control', id:'wavemeterDrum_mm', value: Math.round(drum*200)/200 }, t++);   // 0.005 mm: finer than the 0.01 mm vernier would allow
  const dipAt = (tt: number) => S.outputs(tt).dip_dB;
  atT0.push(dipAt(0));
  for (let tt = 0; tt <= 3000; tt += 5) { const d = dipAt(tt); worstLow = Math.min(worstLow, d); worstHigh = Math.max(worstHigh, d); }
}
const m = atT0.reduce((a,b)=>a+b,0)/atT0.length;
console.log(JSON.stringify({ seeds: 300, dipAtTuneInstant_mean_dB: +m.toFixed(3), dipOverTime_min_dB: +worstLow.toFixed(3), dipOverTime_max_dB: +worstHigh.toFixed(3) }));
