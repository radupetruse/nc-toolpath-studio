"""
Independent reference interpreter for postprocessed NC programs (NC Toolpath Studio cross-check).

Scope: the command subset used in the CATIA V5 case study only -
  G0/G1/G2/G3 in the XY plane (G17), absolute/incremental (G90/G91), modal F/S/T,
  arcs by I/J (Fanuc, Haas, Mazak), CR=+-r (SINUMERIK) or R+-r (Heidenhain ISO),
  unit words G20/G21/G71. G28 reference returns and lone G53 blocks are skipped.
  NOT supported: cycles, cutter/length compensation, offsets, subprograms, macros, rotary axes.

Usage:
  python nc_reference_interpreter.py <folder>
The folder must hold the programs under these file names (no extension needed):
  Fanuc, Haas, Mazak, Sinumerik840D, Heidenhain_ISO
Any missing file is skipped. Output: per-program summary, feed groups with the time
concentration index I_TC, per-tool times, and arc agreement with the Fanuc program.

Written with AI assistance (Claude) - review before citing results.

v2 (26 Nov 2026): arc agreement now matches each arc to the Fanuc arc with the nearest
centre AND radius at the same Z. v1 matched on centre only and paired concentric arcs of
different radius, which reported spurious radius differences of ~20 mm on programs with
concentric offset passes. Per-block summaries are unchanged.
"""
import re, math, sys, os
from collections import defaultdict, OrderedDict

NAMES = OrderedDict([('Fanuc', 'Fanuc'), ('Haas', 'Haas'), ('Mazak', 'Mazak'),
                     ('Sinumerik 840D', 'Sinumerik840D'), ('Heidenhain ISO', 'Heidenhain_ISO')])
WORD = re.compile(r'(CR)\s*=\s*([+-]?[\d.]+)|([A-Z])\s*([+-]?[\d.]+)')


def parse(text, dialect):
    st = dict(x=0., y=0., z=0., mode=None, F=None, S=None, T=None, absmode=True, units=None)
    segs, nblocks, notes = [], 0, []
    for ln, raw in enumerate(text.splitlines(), 1):
        s = raw.strip()
        if 'G71' in s and dialect == 'Heidenhain ISO' and '%' in s:   # unit word in the % header
            st['units'] = 'mm'
        if not s or s.startswith('%') or re.match(r'^O\d+$', s):
            continue
        s = re.sub(r'\(.*?\)|;.*$', '', s)
        s = re.sub(r'^N\d+\s*', '', s)
        if s.startswith('%'):
            continue
        nblocks += 1
        words = []
        for m in WORD.finditer(s):
            words.append(('CR', float(m.group(2))) if m.group(1) else (m.group(3), float(m.group(4))))
        gs = [v for k, v in words if k == 'G']
        ms = [v for k, v in words if k == 'M']
        d = {k: v for k, v in words if k != 'G'}
        if dialect == 'Heidenhain ISO' and 99 in gs:          # G99 tool definition
            continue
        for g in gs:
            if g == 20: st['units'] = 'in'
            if g == 21 or (g == 71 and dialect == 'Heidenhain ISO'): st['units'] = 'mm'
            if g == 90: st['absmode'] = True
            if g == 91: st['absmode'] = False
        if 'F' in d: st['F'] = d['F']
        if 'S' in d: st['S'] = d['S']
        if 'T' in d and (6 in ms or dialect == 'Heidenhain ISO'):
            st['T'] = int(d['T'])
        if 28 in gs:
            notes.append(f'line {ln}: G28 reference return skipped')
            continue
        if 53 in gs and not any(k in d for k in 'XYZ'):
            continue
        for g in gs:
            if g in (0, 1, 2, 3): st['mode'] = int(g)
        if not any(k in d for k in 'XYZ'):
            continue
        p0 = (st['x'], st['y'], st['z'])
        tgt = lambda k, cur: cur if k not in d else (d[k] if st['absmode'] else cur + d[k])
        p1 = (tgt('X', st['x']), tgt('Y', st['y']), tgt('Z', st['z']))
        mode = st['mode']
        if mode in (2, 3):
            x0, y0, x1, y1 = p0[0], p0[1], p1[0], p1[1]
            if 'I' in d or 'J' in d:
                cx, cy = x0 + d.get('I', 0.), y0 + d.get('J', 0.)
                r = (math.hypot(x0 - cx, y0 - cy) + math.hypot(x1 - cx, y1 - cy)) / 2
                a0, a1 = math.atan2(y0 - cy, x0 - cx), math.atan2(y1 - cy, x1 - cx)
                sw = ((a1 - a0) if mode == 3 else (a0 - a1)) % (2 * math.pi) or 2 * math.pi
            else:
                R = d.get('CR', d.get('R'))
                r, ch = abs(R), math.hypot(x1 - x0, y1 - y0)
                base = 2 * math.asin(min(1.0, ch / (2 * r)))
                sw = base if R > 0 else 2 * math.pi - base
                h = math.sqrt(max(r * r - (ch / 2) ** 2, 0))
                ux, uy = -(y1 - y0) / ch, (x1 - x0) / ch
                sgn = 1 if (mode == 3) == (R > 0) else -1
                cx, cy = (x0 + x1) / 2 + sgn * h * ux, (y0 + y1) / 2 + sgn * h * uy
            L = math.hypot(r * sw, p1[2] - p0[2])
            segs.append(dict(line=ln, kind='arc', p0=p0, p1=p1, L=L, F=st['F'], T=st['T'],
                             sweep=math.degrees(sw), r=r, c=(cx, cy)))
        else:
            segs.append(dict(line=ln, kind='rapid' if mode == 0 else 'lin', p0=p0, p1=p1,
                             L=math.dist(p0, p1), F=st['F'], T=st['T']))
        st['x'], st['y'], st['z'] = p1
    return segs, nblocks, st['units'], notes


def mmss(minutes):
    s = round(minutes * 60)
    return f'{s // 60}:{s % 60:02d}'


def main(folder):
    results = OrderedDict()
    for name, fn in NAMES.items():
        path = os.path.join(folder, fn)
        if not os.path.exists(path):
            print(f'-- {name}: {fn} not found, skipped'); continue
        segs, nb, units, notes = parse(open(path, encoding='latin-1').read(), name)
        feed = [s for s in segs if s['kind'] != 'rapid']
        if any(s['F'] in (None, 0) for s in feed):
            print(f'!! {name}: feed moves without a feed value - times incomplete')
        feed = [s for s in feed if s['F']]
        Lf = sum(s['L'] for s in feed); Tf = sum(s['L'] / s['F'] for s in feed)
        arcs = [s for s in segs if s['kind'] == 'arc']
        print(f'\n=== {name}: {nb} NC blocks, {len(segs)} motion blocks '
              f'(G1 {sum(s["kind"]=="lin" for s in segs)}, arcs {len(arcs)}, G0 {sum(s["kind"]=="rapid" for s in segs)}), '
              f'unit word: {units or "none"}')
        print(f'    feed path {Lf:.2f}, nominal feed time {Tf:.4f} min ({mmss(Tf)}), '
              f'arc sweep {sum(s["sweep"] for s in arcs):.1f} deg, F_eff {Lf / Tf:.1f}')
        groups = defaultdict(lambda: [0., 0., 0])
        for s in feed:
            g = groups[s['F']]; g[0] += s['L']; g[1] += s['L'] / s['F']; g[2] += 1
        print('    feed group   motions   path      time(min)  path%   time%    I_TC')
        for F, (L, T, n) in sorted(groups.items()):
            print(f'    F={F:<9g} {n:>5} {L:>10.2f} {T:>10.3f} {100*L/Lf:>7.2f} {100*T/Tf:>7.2f} {(T/Tf)/(L/Lf):>8.3f}')
        tools = defaultdict(float)
        for s in feed: tools[s['T']] += s['L'] / s['F']
        print('    tool times: ' + ', '.join(f'T{t}: {mmss(v)}' for t, v in sorted(tools.items(), key=lambda x: (x[0] is None, x[0]))))
        for n in notes: print('    ' + n)
        results[name] = segs
    if 'Fanuc' in results:
        ref = [s for s in results['Fanuc'] if s['kind'] == 'arc']
        print('\nArc agreement with the Fanuc program (centre offset / radius difference, micrometres):')
        for name, segs in results.items():
            if name == 'Fanuc': continue
            wc = wr = 0.
            for s in (s for s in segs if s['kind'] == 'arc'):
                b = min(ref, key=lambda f: math.dist(f['c'], s['c']) + abs(f['r'] - s['r']) + 10 * abs(f['p0'][2] - s['p0'][2]))
                wc = max(wc, math.dist(b['c'], s['c'])); wr = max(wr, abs(b['r'] - s['r']))
            print(f'    {name}: max centre offset {wc*1000:.2f} um, max radius difference {wr*1000:.2f} um')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else '.')
