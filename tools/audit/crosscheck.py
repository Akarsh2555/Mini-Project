"""Independent check of the engine. Uses only textbook formulas (Pozar) - no project code."""
import json, math
E = json.load(open('docs/audit-output/engine.json'))
c = 299792458.0; a = 22.86e-3
fc = c/(2*a)
rows = []
def chk(name, got, want, tol, unit='', rel=True):
    err = abs(got-want)/abs(want) if rel and want else abs(got-want)
    rows.append((name, got, want, err, tol, 'PASS' if err <= tol else 'FAIL', unit))

# --- 1. waveguide ---------------------------------------------------------
for r in E['wg']:
    f = r['f']; l0 = c/f; lg = l0/math.sqrt(1-(fc/f)**2)
    chk(f'fc @{f/1e9:.1f} GHz', r['fc'], fc, 1e-12, 'Hz')
    chk(f'lambda_0 @{f/1e9:.1f}', r['l0'], l0, 1e-12, 'm')
    chk(f'lambda_g @{f/1e9:.1f}', r['lg'], lg, 1e-12, 'm')
    # sensitivity by finite difference of fc_exp = sqrt(f^2 - (c/lg)^2)
    fcx = lambda ff, ll: math.sqrt(ff*ff-(c/ll)**2)
    h = 1e-6
    kf = (math.log(fcx(f*(1+h), lg))-math.log(fcx(f*(1-h), lg)))/(math.log(1+h)-math.log(1-h))
    kl = (math.log(fcx(f, lg*(1+h)))-math.log(fcx(f, lg*(1-h))))/(math.log(1+h)-math.log(1-h))
    chk(f'd(fc)/fc per d(f)/f @{f/1e9:.1f}', r['kf'], kf, 1e-6)
    chk(f'd(fc)/fc per d(lg)/lg @{f/1e9:.1f}', r['kl'], kl, 1e-6)
ref = [r for r in E['wg'] if r['f'] == 9.4e9][0]
chk('book value fc (6.557 GHz)', ref['fc']/1e9, 6.557, 1e-4, 'GHz')
chk('book value lambda_g (44.51 mm)', ref['lg']*1e3, 44.51, 2e-4, 'mm')
chk('book value lambda_0 (31.89 mm)', ref['l0']*1e3, 31.89, 2e-4, 'mm')

# --- 2. klystron transit-time law ----------------------------------------
k = E['cfg']['k']; an = k['anchor']
Kc = (an['vrMag_V']+an['v0_V'])*(an['n']+0.75)/math.sqrt(an['v0_V'])
s = k['sigmaAnchor_V']*(an['n']+0.75)**2/(Kc*math.sqrt(an['v0_V']))
def centre(n, v0):
    m = Kc*math.sqrt(v0)/(n+0.75) - v0
    return -m if m > 0 else None
def gate(v0): return max(0.0, 1-(k['v0Threshold_V']/v0)**1.5)
def peak(n, v0):
    return k['pAnchor_W']*(v0/an['v0_V'])**k['powerExponent']*gate(v0)/gate(an['v0_V'])*((an['n']+.75)/(n+.75))**k['modeRolloff']
for blk in E['kly']:
    v0 = blk['v0']
    for m in blk['modes']:
        want = centre(m['n'], v0)
        if want is None: 
            rows.append((f'mode n={m["n"]} centre @V0={v0}', m['centre'], None, 0, 0, 'PASS' if m['centre'] is None else 'FAIL', 'V'))
        else:
            chk(f'mode n={m["n"]} centre @V0={v0}', m['centre'], want, 1e-9, 'V')
            chk(f'mode n={m["n"]} peak @V0={v0}', m['peak'], peak(m['n'], v0), 1e-9, 'W')
st = {(r['v0'], r['vr']): r for r in E['klyState']}
chk('anchor power 300 V / -205 V = 25 mW', st[(300, -205)]['power_W'], 0.025, 1e-9, 'W')
chk('half power at -214 V (~0.5)', st[(300, -214)]['power_W']/0.025, 0.5, 0.01)
rows.append(('beam 140 V < threshold: no oscillation', int(st[(140, -205)]['oscillating']), 0, 0, 0, 'PASS' if not st[(140, -205)]['oscillating'] else 'FAIL', ''))
# beam voltage must move the mode (the legacy dead-knob bug)
chk('V0 300->250 moves mode-1 centre (-205 -> ?)', [m for b in E['kly'] if b['v0']==250 for m in b['modes'] if m['n']==1][0]['centre'], centre(1, 250), 1e-9, 'V')

# --- 3. wavemeter -----------------------------------------------------------
w = E['cfg']['w']; A = w['A_dip']; Q = w['Q_L']
chk('dip depth at resonance = -10log10(1-A)', E['wm']['dip'], -10*math.log10(1-A), 1e-9, 'dB')
nom = lambda x: w['fLo_Hz']+(w['fHi_Hz']-w['fLo_Hz'])*((x/w['drumMax_mm'])+w['curvature']*(x/w['drumMax_mm'])*(1-x/w['drumMax_mm']))
chk('chart gives 9.4 GHz at the solved drum', nom(E['wm']['drum94']), 9.4e9, 1e-9, 'Hz')
scan = E['wm']['scan']; half = 1-A/2
inside = [x for x, T in scan if T <= half]
width_mm = max(inside)-min(inside) if inside else float('nan')
slope = (nom(E['wm']['drum94']+1e-4)-nom(E['wm']['drum94']-1e-4))/2e-4   # Hz per mm
want_w = (9.4e9/Q)/slope  # FWHM in mm (Hz / (Hz per mm))
rows.append(('dip FWHM in drum mm (theory %.3f mm)' % want_w, width_mm, want_w, abs(width_mm-want_w), 0.011, 'PASS' if abs(width_mm-want_w) <= 0.011 else 'FAIL', 'mm'))
DIP_WIDTH_MM = want_w; DIP_SLOPE = slope

# --- 4. slotted line ----------------------------------------------------------
beta = 2*math.pi/(c/math.sqrt(9.4e9**2-fc**2))
worst = max(abs(v-2*abs(math.sin(beta*d))) for d, v in E['line']['short0'])
rows.append(('|V(d)| for a lossless short = 2|sin(beta d)| (max abs err)', worst, 0, worst, 1e-9, 'PASS' if worst <= 1e-9 else 'FAIL', ''))
lg = c/math.sqrt(9.4e9**2-fc**2)
mm = E['line']['minima']
chk('spacing of adjacent minima = lambda_g/2', (mm[0]-mm[1])*1e-3, lg/2, 1e-9, 'm')
chk('first minimum at the load plane (200 mm)', mm[0], 200.0, 1e-9, 'mm')
alpha = E['cfg']['l']['alpha_NpPerM']
for d, v in E['line']['shortLoss'][1:]:
    chk(f'lossy short null depth 2 sinh(alpha d) @d={d*1e3:.1f}mm', v, 2*math.sinh(alpha*d), 1e-9)
sw = E['line']['swr2']
chk('SWR 2: |Gamma| = 1/3', sw['g']['re'], 1/3, 1e-12)
chk('SWR 2: return loss 9.54 dB', sw['rl'], -20*math.log10(1/3), 1e-9, 'dB')
chk('SWR 2: mismatch loss 0.51 dB', sw['ml'], -10*math.log10(1-1/9), 1e-9, 'dB')

# --- 5. detector --------------------------------------------------------------
d = E['cfg']['d']; K = d['K_V_per_W']; Pc = d['Pc_W']
for r in E['det']:
    P = r['P']
    chk(f'detector V @P={P:g} W', r['V'], K*P/math.sqrt(1+P/Pc), 1e-12, 'V')
    h = 1e-5
    n_fd = (math.log(K*P*(1+h)/math.sqrt(1+P*(1+h)/Pc))-math.log(K*P*(1-h)/math.sqrt(1+P*(1-h)/Pc)))/(math.log(1+h)-math.log(1-h))
    chk(f'detector local exponent @P={P:g} W', r['n'], n_fd, 1e-6)

bad = [r for r in rows if r[5] == 'FAIL']
print(f'{len(rows)} independent comparisons, {len(rows)-len(bad)} agree, {len(bad)} disagree')
for r in rows:
    if r[5] == 'FAIL': print('  FAIL', r[0], 'engine=', r[1], 'reference=', r[2], 'err=', r[3])
print(f'wavemeter dip full-width at half depth: {DIP_WIDTH_MM:.4f} mm of drum; chart slope {DIP_SLOPE/1e6:.1f} MHz/mm')
json.dump({'n': len(rows), 'bad': len(bad), 'dip_width_mm': DIP_WIDTH_MM, 'slope_MHz_per_mm': DIP_SLOPE/1e6,
           'rows': [[r[0], r[1], r[2], r[3], r[5]] for r in rows]}, open('docs/audit-output/cross.json', 'w'))
