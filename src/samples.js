// ===== SAMPLE PROGRAMS: one part, posted for three controllers =====
const SAMPLES = (() => {
  'use strict';
  const r3 = v => Math.round(v * 1000) / 1000;
  const fmt = {
    iso: v => { const s = String(r3(v)); return s.includes('.') ? s : s + '.'; },
    siemens: v => String(r3(v)),
    heidenhain: v => { const s = String(r3(v)); return v >= 0 ? '+' + s : s; }
  };

  function isoEmitter() {
    const out = []; let n = 10, lastG = null, lastF = null, pos = [0, 0, 0];
    const f = fmt.iso;
    const L = s => { out.push('N' + n + ' ' + s); n += 5; };
    const C = s => out.push('(' + s + ')');
    const axes = (x, y, z) => {
      let s = '';
      if (x != null && r3(x) !== r3(pos[0])) s += ' X' + f(x);
      if (y != null && r3(y) !== r3(pos[1])) s += ' Y' + f(y);
      if (z != null && r3(z) !== r3(pos[2])) s += ' Z' + f(z);
      if (x != null) pos[0] = x; if (y != null) pos[1] = y; if (z != null) pos[2] = z;
      return s;
    };
    const g = c => { const s = c === lastG ? '' : c + ' '; lastG = c; return s; };
    const fw = F => { if (F === lastF) return ''; lastF = F; return ' F' + f(F); };
    return {
      out,
      begin(name) { out.push('%', 'O1001 (' + name + ')', '(SAMPLE PROGRAM - FANUC / HAAS STYLE POST)', '(MACHINE: 3-AXIS VMC  UNITS: MM)'); L('G90 G94 G17 G21 G40 G49 G80'); L('G28 G91 Z0.'); L('G90'); },
      tool(t) {
        if (t.first !== true) { L('M5 M9'); L('G28 G91 Z0.'); L('G90'); }
        pos = [NaN, NaN, NaN];
        C('T' + t.n + ' D=' + f(t.d) + ' CR=0. - ' + t.flutes + 'FL ' + t.name);
        L('T' + t.n + ' M6'); L('S' + t.s + ' M3'); lastG = null; lastF = null;
      },
      spindle(s) { L('S' + s + ' M3'); },
      start(x, y, z, t) { L('G54 G0' + axes(x, y)); L('G43' + axes(null, null, z) + ' H' + t.n + ' M8'); lastG = 'G0'; },
      rapid(x, y, z) { const a = axes(x, y, z); if (a) L(g('G0') + a.trim()); },
      feed(x, y, z, F) { const a = axes(x, y, z); if (a) L(g('G1') + a.trim() + fw(F)); },
      arc(cw, x, y, z, cx, cy, F) {
        const i = cx - pos[0], j = cy - pos[1];
        let a = axes(x, y, z);
        if (!a) a = ' X' + f(x) + ' Y' + f(y);
        L(g(cw ? 'G2' : 'G3') + a.trim() + ' I' + f(i) + ' J' + f(j) + fw(F));
      },
      helix(cx, cy, r, z0, z1, turns, F) {
        for (let k = 1; k <= turns; k++) this.arc(false, cx + r, cy, z0 + (z1 - z0) * k / turns, cx, cy, F);
      },
      drill(holes, d) {
        const [x0, y0] = holes[0]; axes(x0, y0);
        L('G0 G98 G83 X' + f(x0) + ' Y' + f(y0) + ' Z' + f(d.z) + ' R' + f(d.r) + ' Q' + f(d.q) + ' F' + f(d.f));
        for (let k = 1; k < holes.length; k++) { L('X' + f(holes[k][0]) + ' Y' + f(holes[k][1])); pos[0] = holes[k][0]; pos[1] = holes[k][1]; }
        L('G80'); lastG = null; lastF = null;
      },
      end() { L('M5 M9'); L('G28 G91 Z0.'); L('G90'); L('M30'); out.push('%'); }
    };
  }

  function mahoEmitter() {
    const out = []; let n = 1, lastG = null, lastF = null, pos = [0, 0, 0];
    const f = fmt.siemens;
    const L = s => { out.push('N' + n + ' ' + s); n += 1; };
    const axes = (x, y, z) => {
      let s = '';
      if (x != null && r3(x) !== r3(pos[0])) s += ' X' + f(x);
      if (y != null && r3(y) !== r3(pos[1])) s += ' Y' + f(y);
      if (z != null && r3(z) !== r3(pos[2])) s += ' Z' + f(z);
      if (x != null) pos[0] = x; if (y != null) pos[1] = y; if (z != null) pos[2] = z;
      return s;
    };
    const g = c => { const s = c === lastG ? '' : c + ' '; lastG = c; return s; };
    const fw = F => { if (F === lastF) return ''; lastF = F; return ' F' + f(F); };
    return {
      out,
      begin(name) { out.push('% PM', 'N 1001'); L('(' + name + ')'); L('(SAMPLE PROGRAM - MAHO CNC 432 STYLE POST)'); L('G17 G90 G54'); },
      tool(t) {
        if (t.first !== true) { L('M9'); L('M5'); }
        pos = [NaN, NaN, NaN];
        L('(T' + t.n + ' ' + t.name + ' D' + t.d + ' ' + t.flutes + 'FL)');
        L('S' + t.s + ' T' + t.n + ' M6'); L('M3'); lastG = null; lastF = null;
      },
      spindle(s) { L('S' + s + ' M3'); },
      start(x, y, z) { L('G00' + axes(x, y, z) + ' M8'); lastG = 'G00'; },
      rapid(x, y, z) { const a = axes(x, y, z); if (a) L(g('G00') + a.trim()); },
      feed(x, y, z, F) { const a = axes(x, y, z); if (a) L(g('G01') + a.trim() + fw(F)); },
      arc(cw, x, y, z, cx, cy, F) {
        let a = axes(x, y, z);
        if (!a) a = ' X' + f(x) + ' Y' + f(y);
        L(g(cw ? 'G02' : 'G03') + a.trim() + ' I' + f(cx) + ' J' + f(cy) + fw(F));
      },
      helix(cx, cy, r, z0, z1, turns, F) {
        for (let k = 1; k <= turns; k++) this.arc(false, cx + r, cy, z0 + (z1 - z0) * k / turns, cx, cy, F);
      },
      drill(holes, d) {
        L('G00 Z' + f(d.r)); pos[2] = d.r;
        L('G83 Y' + f(d.r) + ' Z' + f(d.z) + ' B' + f(d.ret - d.r) + ' I0.5 K' + f(d.q) + ' F' + f(d.f)); lastF = d.f;
        for (const [x, y] of holes) { L('G79 X' + f(x) + ' Y' + f(y) + ' Z0'); pos[0] = x; pos[1] = y; }
        pos[2] = d.ret; lastG = null;
      },
      end() { L('M9'); L('M5'); L('M30'); }
    };
  }

  function siemensEmitter() {
    const out = []; let n = 10, lastG = null, lastF = null, pos = [0, 0, 0];
    const f = fmt.siemens;
    const L = s => { out.push('N' + n + ' ' + s); n += 10; };
    const axes = (x, y, z) => {
      let s = '';
      if (x != null && r3(x) !== r3(pos[0])) s += ' X' + f(x);
      if (y != null && r3(y) !== r3(pos[1])) s += ' Y' + f(y);
      if (z != null && r3(z) !== r3(pos[2])) s += ' Z' + f(z);
      if (x != null) pos[0] = x; if (y != null) pos[1] = y; if (z != null) pos[2] = z;
      return s;
    };
    const g = c => { const s = c === lastG ? '' : c + ' '; lastG = c; return s; };
    const fw = F => { if (F === lastF) return ''; lastF = F; return ' F' + f(F); };
    return {
      out,
      begin(name) {
        out.push('; ' + name, '; SAMPLE PROGRAM - SINUMERIK 840D STYLE POST');
        L('G17 G90 G94 G71 G40'); L('WORKPIECE(,"",,"BOX",112,0.5,-25,-80,-60,-40,60,40)'); L('G0 SUPA Z0 D0');
      },
      tool(t) {
        if (t.first !== true) { L('M5 M9'); L('G0 SUPA Z0 D0'); }
        pos = [NaN, NaN, NaN];
        L('T="' + t.sname + '" ; D=' + f(t.d) + ' ' + t.flutes + 'FL ' + t.name);
        L('M6'); L('D1'); L('S' + t.s + ' M3'); lastG = null; lastF = null;
      },
      spindle(s) { L('S' + s + ' M3'); },
      start(x, y, z) { L('G54 G0' + axes(x, y)); L('G0' + axes(null, null, z) + ' M8'); L('G642 SOFT'); lastG = 'G0'; },
      rapid(x, y, z) { const a = axes(x, y, z); if (a) L(g('G0') + a.trim()); },
      feed(x, y, z, F) { const a = axes(x, y, z); if (a) L(g('G1') + a.trim() + fw(F)); },
      arc(cw, x, y, z, cx, cy, F) {
        let a = axes(x, y, z);
        if (!a) a = ' X' + f(x) + ' Y' + f(y);
        L(g(cw ? 'G2' : 'G3') + a.trim() + ' I=AC(' + f(cx) + ') J=AC(' + f(cy) + ')' + fw(F));
      },
      helix(cx, cy, r, z0, z1, turns, F) {
        for (let k = 1; k <= turns; k++) this.arc(false, cx + r, cy, z0 + (z1 - z0) * k / turns, cx, cy, F);
      },
      drill(holes, d) {
        L('F' + f(d.f)); lastF = d.f;
        L('MCALL CYCLE83(' + f(d.ret) + ',0,' + f(d.r) + ',' + f(d.z) + ',,' + f(d.q) + ',,' + f(d.q) + ',0,0,1,0)');
        for (const [x, y] of holes) { const a = axes(x, y); L('G0' + a); }
        L('MCALL'); lastG = 'G0';
      },
      end() { L('M5 M9'); L('G0 SUPA Z0 D0'); L('M30'); }
    };
  }

  function heidEmitter() {
    const out = []; let n = 0, lastF = null, pos = [0, 0, 0], lastCC = null;
    const f = fmt.heidenhain;
    const L = s => { out.push(n + ' ' + s); n++; };
    const axes = (x, y, z) => {
      let s = '';
      if (x != null && r3(x) !== r3(pos[0])) s += ' X' + f(x);
      if (y != null && r3(y) !== r3(pos[1])) s += ' Y' + f(y);
      if (z != null && r3(z) !== r3(pos[2])) s += ' Z' + f(z);
      if (x != null) pos[0] = x; if (y != null) pos[1] = y; if (z != null) pos[2] = z;
      return s;
    };
    const fw = F => { if (F === lastF) return ''; lastF = F; return ' F' + Math.round(F); };
    return {
      out,
      begin(name) {
        L('BEGIN PGM PLATE MM'); L('BLK FORM 0.1 Z X-60 Y-40 Z-25'); L('BLK FORM 0.2  X+60  Y+40  Z+0.5');
        L(';' + name); L(';SAMPLE PROGRAM - HEIDENHAIN TNC STYLE POST');
      },
      tool(t) {
        L('L Z+0 R0 FMAX M91'); pos[2] = 100;
        L('TOOL CALL ' + t.n + ' Z S' + t.s + ' F' + Math.round(t.f || 1000) + ' ;' + t.name + ' D' + t.d + ' ' + t.flutes + 'FL');
        lastF = t.f || 1000;
      },
      spindle(s) { L('TOOL CALL Z S' + s); },
      start(x, y, z) { L('L' + axes(x, y) + ' R0 FMAX M3'); L('L' + axes(null, null, z) + ' R0 FMAX M8'); },
      rapid(x, y, z) { const a = axes(x, y, z); if (a) L('L' + a + ' R0 FMAX'); },
      feed(x, y, z, F) { const a = axes(x, y, z); if (a) L('L' + a + ' R0' + fw(F)); },
      arc(cw, x, y, z, cx, cy, F) {
        const key = r3(cx) + ',' + r3(cy);
        if (key !== lastCC) { L('CC X' + f(cx) + ' Y' + f(cy)); lastCC = key; }
        let a = axes(x, y, z); if (!a) a = ' X' + f(x) + ' Y' + f(y);
        L('C' + a + ' DR' + (cw ? '-' : '+') + ' R0' + fw(F));
      },
      helix(cx, cy, r, z0, z1, turns, F) {
        // TNC posts usually output helices as CP blocks; this post ramps linearly instead
        const steps = turns * 2;
        for (let k = 1; k <= steps; k++) this.feed(k % 2 ? cx - r : cx + r, cy, z0 + (z1 - z0) * k / steps, F);
      },
      drill(holes, d) {
        L('CYCL DEF 200 DRILLING ~');
        out.push('  Q200=+' + d.r + ' ;SET-UP CLEARANCE ~', '  Q201=' + d.z + ' ;DEPTH ~', '  Q206=+' + d.f + ' ;FEED RATE FOR PLNGNG ~',
          '  Q202=+' + d.q + ' ;PLUNGING DEPTH ~', '  Q210=+0 ;DWELL TIME AT TOP ~', '  Q203=+0 ;SURFACE COORDINATE ~',
          '  Q204=+' + (d.ret - 0) + ' ;2ND SET-UP CLEARANCE ~', '  Q211=+0 ;DWELL TIME AT DEPTH');
        for (const [x, y] of holes) { const a = axes(x, y); L('L' + a + ' R0 FMAX M99'); }
        pos[2] = d.ret;
      },
      end() { L('L Z+0 R0 FMAX M91'); L('M30'); L('END PGM PLATE MM'); }
    };
  }

  // rounded rectangle loop starting/ending at (cx+hx, cy), CCW unless cw
  function rrect(E, hx, hy, r, z, Fl, Fa, cw) {
    const pts = cw
      ? [['l', hx, -hy + r], ['a', hx - r, -hy, hx - r, -hy + r], ['l', -hx + r, -hy], ['a', -hx, -hy + r, -hx + r, -hy + r],
         ['l', -hx, hy - r], ['a', -hx + r, hy, -hx + r, hy - r], ['l', hx - r, hy], ['a', hx, hy - r, hx - r, hy - r], ['l', hx, 0]]
      : [['l', hx, hy - r], ['a', hx - r, hy, hx - r, hy - r], ['l', -hx + r, hy], ['a', -hx, hy - r, -hx + r, hy - r],
         ['l', -hx, -hy + r], ['a', -hx + r, -hy, -hx + r, -hy + r], ['l', hx - r, -hy], ['a', hx, -hy + r, hx - r, -hy + r], ['l', hx, 0]];
    for (const p of pts) {
      if (p[0] === 'l') E.feed(p[1], p[2], z, Fl);
      else E.arc(!!cw, p[1], p[2], z, p[3], p[4], Fa);
    }
  }

  function build(E) {
    const tools = [
      { n: 1, name: 'FACE MILL', sname: 'FACE_MILL_D50', d: 50, flutes: 5, s: 1800, f: 1500, first: true },
      { n: 2, name: 'FLAT END MILL', sname: 'EM_D10', d: 10, flutes: 3, s: 8000, f: 1200 },
      { n: 3, name: 'DRILL', sname: 'DRILL_D8.5', d: 8.5, flutes: 2, s: 2500, f: 250 }
    ];
    E.begin('PLATE 120X80 - POCKET, PROFILE, 4 HOLES');
    // OP1 facing
    let t = tools[0]; E.tool(t); E.start(-90, -35, 15, t);
    E.rapid(null, null, 2); E.feed(null, null, 0, 500);
    E.feed(90, -35, 0, 1500); E.feed(90, 0, 0, 1500); E.feed(-90, 0, 0, 1500); E.feed(-90, 35, 0, 1500); E.feed(90, 35, 0, 1500);
    E.rapid(null, null, 15);
    // OP2 pocket 60x40 R8, depth 10, D10
    t = tools[1]; E.tool(t); E.start(3, 0, 15, t);
    E.rapid(null, null, 3); E.feed(null, null, 1, 300);
    const levels = [-2.5, -5, -7.5, -10];
    let ztop = 1;
    for (const z of levels) {
      E.helix(0, 0, 3, ztop, z, 2, 600);
      for (let k = 3; k >= 0; k--) {
        const hx = 25 - 4 * k, hy = 15 - 4 * k;
        E.feed(hx, 0, z, 1200);
        rrect(E, hx, hy, 3, z, 1200, 900, false);
      }
      E.feed(3, 0, z, 1200);
      ztop = z + 0.5;
    }
    E.rapid(null, null, 15);
    // finishing pass, higher spindle speed
    E.spindle(9500);
    E.rapid(15, 0, null); E.rapid(null, null, 2); E.feed(null, null, -10, 300);
    E.feed(20, 0, -10, 800);
    E.arc(false, 25, 5, -10, 20, 5, 800);
    E.feed(25, 12, -10, 800);
    E.arc(false, 22, 15, -10, 22, 12, 700); E.feed(-22, 15, -10, 800); E.arc(false, -25, 12, -10, -22, 12, 700);
    E.feed(-25, -12, -10, 800); E.arc(false, -22, -15, -10, -22, -12, 700); E.feed(22, -15, -10, 800); E.arc(false, 25, -12, -10, 22, -12, 700);
    E.feed(25, 5, -10, 800);
    E.arc(false, 20, 10, -10, 20, 5, 800);
    E.rapid(null, null, 15);
    // OP3 outside profile, climb (CW), two depths
    E.spindle(8000);
    E.rapid(75, 0, null); E.rapid(null, null, 2);
    for (const z of [-4, -8]) {
      E.feed(75, 0, z, 400);
      E.feed(63, 0, z, 1000);
      rrect(E, 63, 43, 11, z, 1000, 850, true);
      E.feed(75, 0, z, 1000);
    }
    E.rapid(null, null, 15);
    // OP4 drilling
    t = tools[2]; E.tool(t); E.start(-48, -28, 15, t);
    E.drill([[-48, -28], [48, -28], [48, 28], [-48, 28]], { z: -20, r: 2, q: 3, f: 250, ret: 15 });
    E.end();
    return E.out.join('\n');
  }

  return {
    iso: () => build(isoEmitter()),
    siemens: () => build(siemensEmitter()),
    heidenhain: () => build(heidEmitter()),
    maho: () => build(mahoEmitter())
  };
})();
if (typeof module !== 'undefined') module.exports = SAMPLES;
