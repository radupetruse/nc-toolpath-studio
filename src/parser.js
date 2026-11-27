// ===== NC PARSER: ISO (Fanuc/Haas/Mazak/Mach3/LinuxCNC/GRBL), Siemens 840D, Heidenhain TNC =====
const NC = (() => {
  'use strict';
  const TAU = Math.PI * 2;
  const NUM = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)';

  function detectDialect(text) {
    const t = text.slice(0, 300000).replace(/(^|\s)\([^)\n]*\)/gm, '$1');
    let h = 0, s = 0;
    if (/BEGIN\s+PGM/i.test(t)) h += 5;
    if (/TOOL\s+CALL/i.test(t)) h += 3;
    if (/^\s*\d+\s+L\s+[IXYZABCRF]/im.test(t)) h += 3;
    if (/^\s*\d*\s*L\s+.*\bFMAX\b/im.test(t)) h += 2;
    if (/^\s*\d*\s*CC\s+I?[XYZ]/im.test(t)) h += 2;
    if (/CYCL\s+DEF/i.test(t)) h += 2;
    if (/CYCLE\d{2,3}\s*\(/i.test(t)) s += 4;
    if (/\bMCALL\b/i.test(t)) s += 3;
    if (/\bCR\s*=/i.test(t)) s += 3;
    if (/=\s*(AC|IC)\s*\(/i.test(t)) s += 3;
    if (/\bT\s*=\s*"/i.test(t)) s += 3;
    if (/\b(MSG|WORKPIECE|CYCLE832|CYCLE800)\s*\(/i.test(t)) s += 2;
    if (/\bG64[0-5]\b/i.test(t)) s += 2;
    if (/^\s*(TRANS|ATRANS|AROT|TRAORI|TRAFOOF|SUPA)\b/im.test(t)) s += 2;
    if (h >= 4 && h >= s) return 'heidenhain';
    if (s >= 3) return 'siemens';
    if (/(?:^|[^0-9])G79(?!\d)/m.test(t) || /^\s*%\s*PM\b/m.test(t)) return 'maho';
    if (/^\s*%\S+\s+G7[01]\b/m.test(t) || /^N9{6}\s*%/m.test(t)) return 'heidiso';
    return 'iso';
  }

  function prescanMaxZ(text) {
    const re = /(?:^|[^A-Z_I])Z\s*=?\s*([-+]?(?:\d+\.?\d*|\.\d+))/gim;
    let m, mx = -Infinity, c = 0;
    while ((m = re.exec(text)) && c < 400000) { const v = parseFloat(m[1]); if (v > mx && v < 1e5) mx = v; c++; }
    return isFinite(mx) ? mx : 50;
  }

  function toolHints(str) {
    const r = {};
    let m = str.match(/(?:\bD(?:IA(?:METER)?)?\.?\s*[=:\-]?\s*|Ø\s*|\bDIAM\.?\s*[=:]?\s*|(?:^|[_\s])D(?=\d))(\d*\.?\d+)/i);
    if (m) { const v = parseFloat(m[1]); if (v > 0 && v < 2000) r.dia = v; }
    if (!r.dia && /TAP|THREAD|GEW/i.test(str)) { m = str.match(/(?:^|[_\s\-])M(\d+(?:\.\d+)?)/i); if (m) r.dia = parseFloat(m[1]); }
    m = str.match(/(\d+)\s*(?:FL\b|FLT\b|FLUTES?\b|TEETH\b|-?FLUTE)/i) || str.match(/(?:FLUTES?|TEETH|\bZ)\s*[=:]\s*(\d+)/i);
    if (m) { const v = parseInt(m[1], 10); if (v > 0 && v < 40) r.flutes = v; }
    return r;
  }

  const MISMATCH = 'Arc end point not on the programmed radius';
  function parse(text, opts) {
    opts = opts || {};
    const dialect = (!opts.dialect || opts.dialect === 'auto') ? detectDialect(text) : opts.dialect;
    const ac = opts.arcCenter || 'auto';
    if (dialect !== 'iso' && dialect !== 'maho' && dialect !== 'heidiso') return parseOnce(text, dialect, false);
    if (ac !== 'auto') { const r = parseOnce(text, dialect, ac === 'abs'); r.arcMode = ac; return r; }
    const def = dialect === 'maho';
    const mis = r => { const w = r.warnings.find(x => x.msg === MISMATCH); return w ? w.count : 0; };
    let r = parseOnce(text, dialect, def); r.arcMode = def ? 'abs' : 'inc';
    if (mis(r) > 0 && r.arcCount > 0) {
      const r2 = parseOnce(text, dialect, !def);
      if (mis(r2) < mis(r)) { r = r2; r.arcMode = def ? 'inc' : 'abs'; }
    }
    r.arcAuto = true;
    return r;
  }
  function parseOnce(text, dialect, arcAbs0) {
    const lines = text.split('\n');
    const N = lines.length;
    const homeZ = prescanMaxZ(text);
    const hasM6 = dialect === 'heidenhain' ? false : /(?:^|[^A-Z0-9])M0*6(?!\d)/im.test(text);

    // output buffers
    const P = [], SL = [], ST = [], SF = [], SS = [], STL = [], SD = [], SA = [];
    const lineFirst = new Int32Array(N).fill(-1), lineCount = new Int32Array(N);
    const lnX = new Float32Array(N), lnY = new Float32Array(N), lnZ = new Float32Array(N);
    const lnF = new Float32Array(N), lnS = new Float32Array(N), lnT = new Int16Array(N), lnM = new Int8Array(N);
    const tools = [{ label: '—', name: 'no tool', dia: NaN, flutes: NaN, firstLine: -1, comment: '' }];
    const toolIndex = new Map();
    const warnMap = new Map();
    let stock = null;
    let pendingComment = null;

    const st = {
      x: 0, y: 0, z: homeZ, kx: false, ky: false, kz: false,
      motion: 0, plane: 17, abs: true, arcAbs: !!arcAbs0, units: 'mm', maho: dialect === 'maho', heidIso: dialect === 'heidiso', g20Line: -1, mcyc: null, mref: null,
      f: 0, feedMode: 94, s: 0, spOn: false, toolIdx: 0, nextTool: 0, toolF: 0,
      cycle: null, retMode: 98, mcall: null, hcyc: null, cc: null, lastDir: null
    };

    function warn(i, msg) {
      let w = warnMap.get(msg);
      if (!w) { w = { msg, count: 0, lines: [] }; warnMap.set(msg, w); }
      w.count++; if (w.lines.length < 8) w.lines.push(i);
    }
    const known = () => st.kx && st.ky && st.kz;
    function effFeed() {
      if (st.feedMode === 95) return st.f * (st.spOn ? st.s : 0);
      return st.f;
    }
    function seg(x0, y0, z0, x1, y1, z1, type, i, fo, la) {
      if (x0 === x1 && y0 === y1 && z0 === z1) return;
      const k = SL.length;
      P.push(x0, y0, z0, x1, y1, z1); SL.push(i); ST.push(type);
      SF.push(type === 0 ? 0 : (fo != null ? fo : effFeed()));
      SS.push(st.spOn ? st.s : 0); STL.push(st.toolIdx); SD.push(0); SA.push(la != null ? la : -1);
      if (lineFirst[i] < 0) lineFirst[i] = k;
      lineCount[i]++;
    }
    function dwell(sec, i) {
      if (!(sec > 0) || !SD.length) return;
      if (lineFirst[i] < 0 && SL.length && SL[SL.length - 1] !== i) { /* dwell on its own line: attach to last motion */ }
      SD[SD.length - 1] += sec;
    }
    const dwellT = (sec, i) => dwell(sec, i);
    function planeAxes() { return st.plane === 18 ? [2, 0, 1] : st.plane === 19 ? [1, 2, 0] : [0, 1, 2]; }
    function feedChecks(type, i) {
      if (type === 0) return;
      if (!(effFeed() > 0)) warn(i, 'Feed move without a valid feed rate (F)');
      if (!st.spOn) warn(i, 'Feed move with spindle stopped');
    }
    function moveTo(nx, ny, nz, type, i, fo) {
      if (!known()) { st.x = nx; st.y = ny; st.z = nz; return; }
      if (type !== 0 && fo == null) feedChecks(type, i);
      const p = [st.x, st.y, st.z], q = [nx, ny, nz];
      const [a, b] = planeAxes();
      const da = q[a] - p[a], db = q[b] - p[b], dl = Math.hypot(da, db);
      if (dl > 1e-9) st.lastDir = [da / dl, db / dl];
      seg(st.x, st.y, st.z, nx, ny, nz, type, i, fo);
      st.x = nx; st.y = ny; st.z = nz;
    }
    // center: world xyz array, or null with rad (signed: + minor arc, - major arc)
    function arcTo(ex, ey, ez, cw, center, rad, i) {
      if (!known()) { st.x = ex; st.y = ey; st.z = ez; return; }
      arcCount++;
      feedChecks(2, i);
      const [a, b, c] = planeAxes();
      const p0 = [st.x, st.y, st.z], p1 = [ex, ey, ez];
      let ca, cb;
      const chord = Math.hypot(p1[a] - p0[a], p1[b] - p0[b]);
      if (rad != null) {
        if (chord < 1e-9) { warn(i, 'Arc with radius word and identical start/end point ignored'); moveTo(ex, ey, ez, 1, i); return; }
        const r = Math.abs(rad);
        let h2 = r * r - chord * chord / 4;
        if (h2 < 0) { if (h2 < -1e-3 * r * r) warn(i, 'Arc radius smaller than half the chord (corrected)'); h2 = 0; }
        const h = Math.sqrt(h2), mx = (p0[a] + p1[a]) / 2, my = (p0[b] + p1[b]) / 2;
        const nx = -(p1[b] - p0[b]) / chord, ny = (p1[a] - p0[a]) / chord;
        let side = cw ? -1 : 1; if (rad < 0) side = -side;
        ca = mx + side * h * nx; cb = my + side * h * ny;
      } else { ca = center[a]; cb = center[b]; }
      const r0 = Math.hypot(p0[a] - ca, p0[b] - cb), r1 = Math.hypot(p1[a] - ca, p1[b] - cb);
      if (r0 < 1e-9) { warn(i, 'Arc with zero radius drawn as line'); moveTo(ex, ey, ez, 1, i); return; }
      const tolR = (st.units === 'in' ? 0.0001 : 0.002) + r0 * 0.0005;
      if (Math.abs(r0 - r1) > tolR) warn(i, MISMATCH);
      const a0 = Math.atan2(p0[b] - cb, p0[a] - ca), a1 = Math.atan2(p1[b] - cb, p1[a] - ca);
      let sw;
      if (chord < 1e-7 && rad == null) sw = cw ? -TAU : TAU;
      else { sw = a1 - a0; if (cw) { while (sw >= 0) sw -= TAU; } else { while (sw <= 0) sw += TAU; } }
      const tol = st.units === 'in' ? 0.0002 : 0.005, rr = Math.max(r0, r1);
      let step = rr > tol ? 2 * Math.acos(1 - tol / rr) : Math.PI / 12;
      step = Math.min(Math.PI / 12, Math.max(Math.PI / 180, step));
      const n = Math.min(1440, Math.max(2, Math.ceil(Math.abs(sw) / step)));
      let px = p0[0], py = p0[1], pz = p0[2];
      for (let k = 1; k <= n; k++) {
        const t = k / n, ang = a0 + sw * t, r = r0 + (r1 - r0) * t, q = [0, 0, 0];
        if (k === n) { q[0] = ex; q[1] = ey; q[2] = ez; }
        else { q[a] = ca + r * Math.cos(ang); q[b] = cb + r * Math.sin(ang); q[c] = p0[c] + (p1[c] - p0[c]) * t; }
        seg(px, py, pz, q[0], q[1], q[2], 2, i, undefined, Math.hypot((r0 + r1) / 2 * Math.abs(sw) / n, (p1[c] - p0[c]) / n));
        px = q[0]; py = q[1]; pz = q[2];
      }
      const ea = a0 + sw, sg = sw < 0 ? -1 : 1;
      st.lastDir = [-Math.sin(ea) * sg, Math.cos(ea) * sg];
      st.x = ex; st.y = ey; st.z = ez;
    }
    function homeZMove(i) {
      if (known()) seg(st.x, st.y, st.z, st.x, st.y, homeZ, 0, i);
      st.z = homeZ; st.kz = true;
      warn(i, 'Machine-coordinate / reference return approximated as Z to highest programmed Z');
    }
    function getTool(label, i) {
      let idx = toolIndex.get(label);
      if (idx === undefined) {
        idx = tools.length;
        tools.push({ label, name: '', dia: NaN, flutes: NaN, firstLine: i, comment: '' });
        toolIndex.set(label, idx);
        const hints = toolHints(label);
        if (hints.dia) tools[idx].dia = hints.dia;
        if (hints.flutes) tools[idx].flutes = hints.flutes;
      }
      return idx;
    }
    function applyComment(idx, c) {
      const t = tools[idx]; if (!t) return;
      if (!t.comment) t.comment = c.trim().slice(0, 80);
      const h = toolHints(c);
      if (h.dia && !(t.dia > 0)) t.dia = h.dia;
      if (h.flutes && !(t.flutes > 0)) t.flutes = h.flutes;
    }
    function activateTool(idx, i) {
      st.toolIdx = idx;
      if (pendingComment && i - pendingComment.i <= 4) applyComment(idx, pendingComment.c);
      pendingComment = null;
    }
    function selectTool(label, i, immediate) {
      const idx = getTool(label, i);
      if (immediate || !hasM6) activateTool(idx, i); else st.nextTool = idx;
      return idx;
    }
    function handleComment(c, i, toolChanged) {
      if (!c || !c.trim()) return;
      const tm = c.match(/\bT\s*[-#:]?\s*(\d{1,4})\b/i) || c.match(/\bTOOL\s*(?:NO\.?|NUMBER|#)?\s*[-:=]?\s*(\d{1,4})\b/i);
      if (tm && (/D(?:IA)?|Ø|MILL|DRILL|TAP|REAM|BORE|FLUTE|CHAMF|SPOT|BALL|RADIUS|TOOL/i.test(c))) {
        const label = 'T' + parseInt(tm[1], 10);
        if (toolChanged && tools[st.toolIdx] && tools[st.toolIdx].label !== label && !toolIndex.has(label)) { applyComment(st.toolIdx, c); return; }
        applyComment(getTool(label, i), c); return;
      }
      if (toolChanged) { applyComment(st.toolIdx, c); return; }
      if (/D(?:IA)?\.?\s*[=:\-]?\s*\d|Ø|MILL|DRILL|TAP|REAM|FLUTE/i.test(c)) pendingComment = { c, i };
    }

    // ---------- canned cycles ----------
    function isoCycle(nx, ny, i) {
      const c = st.cycle;
      if (!(isFinite(c.z) && isFinite(c.r))) { warn(i, 'Canned cycle without Z or R'); moveTo(nx, ny, st.z, 0, i); return; }
      moveTo(nx, ny, st.z, 0, i);
      if (!known()) return;
      moveTo(nx, ny, c.r, 0, i);
      const g = c.g, fo = effFeed();
      if (!(fo > 0)) warn(i, 'Feed move without a valid feed rate (F)');
      if (!st.spOn && g !== 84 && g !== 74) warn(i, 'Feed move with spindle stopped');
      if ((g === 83 || g === 73) && c.q > 0 && c.r > c.z) {
        let d = c.r;
        while (d > c.z + 1e-9) {
          const nd = Math.max(c.z, d - c.q);
          if (d !== c.r) { moveTo(nx, ny, g === 83 ? d + 0.5 * Math.min(1, c.q) : d, 0, i); }
          moveTo(nx, ny, nd, 3, i, fo);
          d = nd;
          if (d > c.z + 1e-9) moveTo(nx, ny, g === 83 ? c.r : d + Math.min(0.5, c.q * 0.2), 0, i);
        }
      } else moveTo(nx, ny, c.z, 3, i, fo);
      if ((g === 82 || g === 89 || g === 88) && c.p > 0) dwell(c.p, i);
      const ret = st.retMode === 99 ? c.r : Math.max(c.init, c.r);
      const feedOut = g === 84 || g === 74 || g === 85 || g === 89;
      if (feedOut) { moveTo(nx, ny, c.r, 3, i, fo); moveTo(nx, ny, ret, 0, i); }
      else moveTo(nx, ny, ret, 0, i);
    }
    function mahoCycle(nx, ny, ref, i) {
      const c = st.mcyc;
      moveTo(nx, ny, st.z, 0, i);
      if (!known()) return;
      const safe = ref + c.clr, bottom = ref + c.depth, fo = effFeed();
      if (!(fo > 0)) warn(i, 'Feed move without a valid feed rate (F)');
      if (!st.spOn) warn(i, 'Feed move with spindle stopped');
      moveTo(nx, ny, safe, 0, i);
      if (c.g === 83 && c.first > 0 && c.first < -c.depth) {
        let cur = ref, step = c.first, n = 0;
        while (cur > bottom + 1e-9 && n++ < 500) {
          const nxt = Math.max(bottom, cur - step);
          if (cur < ref) moveTo(nx, ny, cur + 0.5, 0, i);
          moveTo(nx, ny, nxt, 3, i, fo);
          cur = nxt;
          if (cur > bottom + 1e-9) moveTo(nx, ny, safe, 0, i);
          step = Math.max(c.dec > 0 ? c.dec : step, step - c.dec);
        }
      } else moveTo(nx, ny, bottom, 3, i, fo);
      dwell(c.dwell, i);
      if (c.g === 84 || c.g === 85 || c.g === 89) moveTo(nx, ny, safe, 3, i, fo);
      moveTo(nx, ny, safe + c.ret, 0, i);
    }
    function siemensCycle(p, i) {
      const safe = p.rfp + (isFinite(p.sdis) ? p.sdis : 0);
      const depth = isFinite(p.dp) ? p.dp : p.rfp - Math.abs(p.dpr || 0);
      if (!known()) { warn(i, 'Cycle called before the position is known'); return; }
      moveTo(st.x, st.y, safe, 0, i);
      const fo = p.ffr > 0 ? p.ffr : effFeed();
      if (!(fo > 0)) warn(i, 'Feed move without a valid feed rate (F)');
      if (!st.spOn) warn(i, 'Feed move with spindle stopped');
      const first = isFinite(p.fdep) ? p.rfp - p.fdep : (p.fdpr > 0 ? p.fdpr : 0);
      if (p.num === 83 && first > 0 && first < p.rfp - depth) {
        let cur = p.rfp, step = first, n = 0;
        while (cur > depth + 1e-9 && n++ < 500) {
          const nxt = Math.max(depth, cur - step);
          if (cur < p.rfp) moveTo(st.x, st.y, cur + (p.vari === 0 ? 0 : 0.5), 0, i);
          moveTo(st.x, st.y, nxt, 3, i, fo);
          if (p.dtb > 0) dwell(p.dtb, i);
          cur = nxt;
          if (cur > depth + 1e-9) moveTo(st.x, st.y, p.vari === 0 ? cur + 1 : safe, 0, i);
          if (p.dam > 0) step = Math.max(p.dam, step - p.dam);
        }
      } else {
        moveTo(st.x, st.y, depth, 3, i, fo);
        if (p.dtb > 0) dwell(p.dtb, i);
      }
      if (p.num === 84 || p.num === 840 || p.num === 85 || p.num === 89) moveTo(st.x, st.y, safe, 3, i, p.rff > 0 ? p.rff : fo);
      moveTo(st.x, st.y, isFinite(p.rtp) ? p.rtp : safe, 0, i);
    }
    const HEID_SUPPORTED = new Set([200, 201, 202, 203, 204, 205, 206, 207, 208, 209, 240, 241]);
    function heidCycle(i) {
      const c = st.hcyc;
      if (!c) { warn(i, 'Cycle call without CYCL DEF'); return; }
      if (!HEID_SUPPORTED.has(c.num)) { warn(i, 'Heidenhain cycle ' + c.num + ' not simulated'); return; }
      if (!known()) { warn(i, 'Cycle called before the position is known'); return; }
      const q = c.q, surf = q[203] ?? 0, clr = q[200] ?? 2, depth = q[201] ?? 0, clr2 = q[204] ?? 0;
      const fo = q[206] ?? q[207] ?? q[208] ?? st.f;
      if (st.z < surf + clr) moveTo(st.x, st.y, surf + Math.max(clr, clr2), 0, i);
      moveTo(st.x, st.y, surf + clr, 0, i);
      if (!st.spOn) warn(i, 'Feed move with spindle stopped');
      moveTo(st.x, st.y, surf + depth, 3, i, fo);
      if (q[211] > 0) dwell(q[211], i);
      if (c.num === 207 || c.num === 209 || c.num === 201 || c.num === 202) moveTo(st.x, st.y, surf + clr, 3, i, fo);
      moveTo(st.x, st.y, surf + Math.max(clr, clr2), 0, i);
    }

    // ---------- ISO / Fanuc family ----------
    const ISO_RE = /([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g;
    function parseISO(raw, i) {
      let s = raw, comment = '';
      if (s.indexOf('(') >= 0) s = s.replace(/\(([^)]*)\)?/g, (m, c) => { comment += (comment ? ' ' : '') + c; return ' '; });
      const sc = s.indexOf(';');
      if (sc >= 0) { comment += (comment ? ' ' : '') + s.slice(sc + 1); s = s.slice(0, sc); }
      s = s.trim().toUpperCase();
      let toolChanged = false;
      if (st.heidIso && s[0] === '%') { if (/\bG70\b/.test(s)) st.units = 'in'; else if (/\bG71\b/.test(s)) st.units = 'mm'; }
      if (s && s[0] !== '%') {
        if (s[0] === '/') { s = s.slice(1); warn(i, 'Block-delete (/) lines are executed'); }
        s = s.replace(/^O\d+/, ' ').replace(/^:\d+/, ' ');
        if (/[#\[]/.test(s)) warn(i, 'Macro variables / expressions not evaluated');
        toolChanged = execISO(s, i);
      }
      handleComment(comment, i, toolChanged);
    }
    function execISO(s, i) {
      const w = {}, gs = [], ms = [];
      let m; ISO_RE.lastIndex = 0;
      while ((m = ISO_RE.exec(s))) {
        const L = m[1], v = parseFloat(m[2]);
        if (L === 'G') gs.push(Math.round(v * 10) / 10);
        else if (L === 'M') ms.push(Math.round(v));
        else w[L] = v;
      }
      let nonModal = null, newCycle = null, toolChanged = false;
      if (st.heidIso && gs.includes(99) && w.T !== undefined) {
        const idx = getTool('T' + Math.round(w.T), i);
        if (w.R !== undefined && !(tools[idx].dia > 0)) tools[idx].dia = Math.abs(w.R) * 2;
        if (!tools[idx].comment) tools[idx].comment = 'G99 tool definition' + (w.R !== undefined ? ' R' + Math.abs(w.R) : '');
        return false;
      }
      if (st.heidIso) { if (gs.includes(70)) st.units = 'in'; if (gs.includes(71)) st.units = 'mm'; }
      for (const g of gs) {
        switch (g) {
          case 0: case 1: case 2: case 3: st.motion = g; if (st.cycle) st.cycle = null; break;
          case 4: nonModal = 'dwell'; break;
          case 17: case 18: case 19: st.plane = g; break;
          case 20: st.units = 'in'; if (st.g20Line < 0) st.g20Line = i; break;
          case 21: st.units = 'mm'; break;
          case 28: case 30: nonModal = 'home'; break;
          case 53: nonModal = 'machine'; break;
          case 41: case 42: warn(i, 'Cutter radius compensation (G41/G42) not applied: programmed path shown'); break;
          case 10: nonModal = 'skip'; break;
          case 12: case 13: warn(i, 'G12/G13 circular pocket not simulated'); nonModal = 'skip'; break;
          case 51: case 68: case 52: case 51.1: warn(i, 'Scaling / rotation / local coordinates (G51/G52/G68) not applied'); break;
          case 65: case 66: warn(i, 'Macro calls (G65/G66) not expanded'); break;
          case 73: case 74: case 76: case 81: case 82: case 83: case 84: case 85: case 86: case 87: case 88: case 89:
            newCycle = g; break;
          case 79: if (st.maho) nonModal = 'call79'; break;
          case 80: st.cycle = null; st.mcyc = null; break;
          case 90: st.abs = true; break;
          case 91: st.abs = false; break;
          case 90.1: st.arcAbs = true; break;
          case 91.1: st.arcAbs = false; break;
          case 93: st.feedMode = 93; warn(i, 'Inverse-time feed (G93) shown as programmed F'); break;
          case 94: st.feedMode = 94; break;
          case 95: st.feedMode = 95; break;
          case 98: st.retMode = 98; break;
          case 99: st.retMode = 99; break;
        }
      }
      if (nonModal === 'skip') return false;
      if (w.F !== undefined && nonModal !== 'dwell') st.f = w.F;
      if (w.S !== undefined) st.s = w.S;
      if (w.T !== undefined) { selectTool('T' + Math.round(w.T), i, false); if (!hasM6) toolChanged = true; }
      for (const mm of ms) {
        if (mm === 3 || mm === 4) st.spOn = true;
        else if (mm === 6) { activateTool(st.nextTool || st.toolIdx, i); toolChanged = true; }
        else if (mm === 98) warn(i, 'Subprogram calls (M98) not expanded');
        else if (mm === 0 || mm === 1) { /* stop */ }
      }
      if (nonModal === 'dwell') {
        const pm = s.match(/P\s*(\d*\.?\d+)/);
        dwell(w.X !== undefined ? w.X : w.U !== undefined ? w.U : pm ? (pm[1].includes('.') ? parseFloat(pm[1]) : parseFloat(pm[1]) / 1000) : 0, i);
        for (const mm of ms) if (mm === 5 || mm === 30 || mm === 2) st.spOn = false; return toolChanged; }
      const has = k => w[k] !== undefined;
      if (nonModal === 'home' || nonModal === 'machine') {
        if (has('Z')) homeZMove(i);
        if (has('X') || has('Y')) warn(i, 'X/Y reference or machine moves not simulated');
        for (const mm of ms) if (mm === 5 || mm === 30 || mm === 2) st.spOn = false;
        return toolChanged;
      }
      if (st.maho && newCycle !== null) {
        st.mcyc = { g: newCycle, dwell: w.X || 0, clr: Math.abs(w.Y || 0), depth: -Math.abs(w.Z || 0), ret: Math.abs(w.B || 0), dec: Math.abs(w.I || 0), first: Math.abs(w.K || 0) };
        for (const mm of ms) if (mm === 5 || mm === 30 || mm === 2) st.spOn = false;
        return toolChanged;
      }
      if (nonModal === 'call79') {
        const nx = has('X') ? (st.abs ? w.X : st.x + w.X) : st.x;
        const ny = has('Y') ? (st.abs ? w.Y : st.y + w.Y) : st.y;
        if (has('X')) st.kx = true; if (has('Y')) st.ky = true;
        const c = st.mcyc;
        if (!c) { warn(i, 'G79 cycle call without a cycle definition'); moveTo(nx, ny, st.z, 0, i); return toolChanged; }
        const ref = has('Z') ? (st.abs ? w.Z : st.z + w.Z) : (st.mref != null ? st.mref : st.z - c.clr);
        st.mref = ref;
        mahoCycle(nx, ny, ref, i);
        return toolChanged;
      }
      if (newCycle !== null) {
        const fresh = !st.cycle;
        st.cycle = st.cycle || {};
        const c = st.cycle; c.g = newCycle;
        if (fresh) { c.init = st.z; c.q = 0; c.r = NaN; c.z = NaN; }
        if (!st.abs) warn(i, 'Incremental (G91) canned cycles approximated');
      }
      if (st.cycle) {
        const c = st.cycle;
        if (has('R')) c.r = st.abs ? w.R : st.z + w.R;
        if (has('Z')) c.z = st.abs ? w.Z : c.r + w.Z;
        if (has('Q')) c.q = Math.abs(w.Q);
        if (has('P')) { const pm = s.match(/P\s*(\d*\.?\d+)/); c.p = pm && pm[1].includes('.') ? w.P : w.P / 1000; }
        if (newCycle !== null || has('X') || has('Y')) {
          const nx = has('X') ? (st.abs ? w.X : st.x + w.X) : st.x;
          const ny = has('Y') ? (st.abs ? w.Y : st.y + w.Y) : st.y;
          if (has('X')) st.kx = true; if (has('Y')) st.ky = true;
          if (has('K') && w.K === 0) { /* K0: store only */ } else isoCycle(nx, ny, i);
        }
      } else {
        const anyAxis = has('X') || has('Y') || has('Z');
        const arcOnly = (st.motion === 2 || st.motion === 3) && (has('I') || has('J') || has('K'));
        if (anyAxis || arcOnly) {
          const nx = has('X') ? (st.abs ? w.X : st.x + w.X) : st.x;
          const ny = has('Y') ? (st.abs ? w.Y : st.y + w.Y) : st.y;
          const nz = has('Z') ? (st.abs ? w.Z : st.z + w.Z) : st.z;
          const wasKnown = known();
          if (has('X')) st.kx = true; if (has('Y')) st.ky = true; if (has('Z')) st.kz = true;
          if (!wasKnown) { st.x = nx; st.y = ny; st.z = nz; }
          else if (st.motion === 0) moveTo(nx, ny, nz, 0, i);
          else if (st.motion === 1) moveTo(nx, ny, nz, 1, i);
          else {
            const cw = st.motion === 2;
            if (has('R') && !(has('I') || has('J') || has('K'))) arcTo(nx, ny, nz, cw, null, w.R, i);
            else {
              ijkCount++;
              const off = [w.I || 0, w.J || 0, w.K || 0];
              const cen = st.arcAbs ? [has('I') ? w.I : st.x, has('J') ? w.J : st.y, has('K') ? w.K : st.z]
                : [st.x + off[0], st.y + off[1], st.z + off[2]];
              arcTo(nx, ny, nz, cw, cen, null, i);
            }
          }
        }
      }
      for (const mm of ms) if (mm === 5 || mm === 30 || mm === 2) st.spOn = false;
      return toolChanged;
    }

    // ---------- Siemens Sinumerik ----------
    const SIE_RE = new RegExp('(?<![A-Z_$])(CR|AR|TURN|[GMTSFDXYZABCIJKH])\\s*(=)?\\s*(?:(AC|IC)\\s*\\(\\s*(' + NUM + ')\\s*\\)|(' + NUM + '))', 'g');
    function parseSiemens(raw, i) {
      let s = raw, comment = '';
      let inStr = false, cut = -1;
      for (let k = 0; k < s.length; k++) { const ch = s[k]; if (ch === '"') inStr = !inStr; else if (ch === ';' && !inStr) { cut = k; break; } }
      if (cut >= 0) { comment = s.slice(cut + 1); s = s.slice(0, cut); }
      s = s.trim().toUpperCase().replace(/^N\d+\s*/, '').replace(/^:\d+\s*/, '');
      let toolChanged = false;
      if (s && s[0] !== '%') toolChanged = execSiemens(s, i);
      handleComment(comment, i, toolChanged);
    }
    function execSiemens(s, i) {
      if (/^(PROC|DEF|IF|ELSE|ENDIF|WHILE|ENDWHILE|FOR|ENDFOR|LOOP|ENDLOOP|REPEAT|GOTO\w*|RET|STOPRE|EXTCALL|CALL|PCALL)\b/.test(s)) {
        if (!/^(PROC|DEF|STOPRE|RET)\b/.test(s)) warn(i, 'Program flow (IF/GOTO/REPEAT/CALL) not evaluated'); return false;
      }
      if (/^(TRANS|ATRANS|ROT|AROT|SCALE|ASCALE|MIRROR|AMIRROR)\b/.test(s)) {
        if (/[XYZ]/.test(s.replace(/^\w+/, ''))) warn(i, 'Frames (TRANS/ROT/SCALE/MIRROR) not applied'); return false;
      }
      if (/^\w+\s*=/.test(s) && !/^[GMTSFDXYZABCIJK]\s*=\s*[-+.\d"A(]/.test(s)) return false;
      let toolChanged = false;
      const tm = s.match(/\bT\s*=\s*"([^"]*)"/);
      if (tm) { selectTool(tm[1] || '?', i, false); s = s.replace(tm[0], ' '); if (!hasM6) toolChanged = true; }
      const wp = s.match(/WORKPIECE\s*\(([^)]*)\)/);
      if (wp) {
        const a = wp[1].split(',').map(v => parseFloat(v));
        if (/BOX/.test(wp[1]) && a.length >= 12 && [5, 6, 8, 9, 10, 11].every(k => isFinite(a[k])))
          stock = { min: [Math.min(a[8], a[10]), Math.min(a[9], a[11]), Math.min(a[5], a[6])], max: [Math.max(a[8], a[10]), Math.max(a[9], a[11]), Math.max(a[5], a[6])] };
      }
      let cyc = null, cycMcall = false;
      const cm = s.match(/(MCALL\s*)?CYCLE(\d+)\s*\(([^)]*)\)/);
      if (cm) {
        const num = parseInt(cm[2], 10), a = cm[3].split(',').map(v => parseFloat(v));
        if ((num >= 81 && num <= 89) || num === 840 || num === 830) {
          cyc = { num, rtp: a[0], rfp: a[1] || 0, sdis: a[2], dp: a[3], dpr: a[4], dtb: (num === 82 || num === 85 || num === 86 || num === 88 || num === 89) ? a[5] : NaN, ffr: num === 85 ? a[6] : NaN, rff: num === 85 ? a[7] : NaN };
          if (num === 83) { cyc.dtb = a[8]; cyc.fdep = a[5]; cyc.fdpr = a[6]; cyc.dam = a[7]; cyc.vari = a[11]; }
          if (!isFinite(a[1])) cyc.rfp = 0;
        } else if (num !== 832 && num !== 800) warn(i, 'Siemens CYCLE' + num + ' not simulated');
        else if (num === 800) warn(i, 'CYCLE800 swivel plane not applied');
        cycMcall = !!cm[1];
        s = s.replace(cm[0], ' ');
      } else if (/\bMCALL\b/.test(s)) { st.mcall = null; s = s.replace(/\bMCALL\b/, ' '); }
      if (/\b(HOLES1|HOLES2|CYCLE801|CYCLE802|POCKET\d|SLOT\d|LONGHOLE|CYCLE61|CYCLE62|CYCLE63|CYCLE64)\b/.test(s)) warn(i, 'Siemens pattern / pocket cycles not simulated');
      if (/\bCIP\b|\bCT\b/.test(s)) warn(i, 'CIP / CT circles not simulated');
      s = s.replace(/"[^"]*"/g, ' ').replace(/\b(?!AC\b|IC\b)[A-Z_][A-Z0-9_]*\s*\([^)]*\)/g, ' ');
      const supa = /\b(SUPA|G153)\b/.test(s);
      if (/(?<![A-Z_])[XYZF]\s*=\s*[A-Z$(]/.test(s.replace(/=\s*(AC|IC)\s*\(/g, '=0'))) warn(i, 'Parametric expressions not evaluated');
      const w = {}, wm = {}, gs = [], ms = [];
      let m; SIE_RE.lastIndex = 0;
      while ((m = SIE_RE.exec(s))) {
        const L = m[1], mode = m[3], v = parseFloat(m[4] !== undefined ? m[4] : m[5]);
        if (L === 'G') gs.push(Math.round(v));
        else if (L === 'M') ms.push(Math.round(v));
        else { w[L] = v; if (mode) wm[L] = mode; }
      }
      let dwell = false, machine = supa;
      for (const g of gs) {
        switch (g) {
          case 0: case 1: case 2: case 3: st.motion = g; break;
          case 4: dwell = true; break;
          case 17: case 18: case 19: st.plane = g; break;
          case 70: case 700: st.units = 'in'; break;
          case 71: case 710: st.units = 'mm'; break;
          case 90: st.abs = true; break;
          case 91: st.abs = false; break;
          case 94: st.feedMode = 94; break;
          case 95: st.feedMode = 95; break;
          case 41: case 42: warn(i, 'Cutter radius compensation (G41/G42) not applied: programmed path shown'); break;
          case 53: case 153: machine = true; break;
          case 74: case 75: machine = true; break;
          case 33: case 331: case 332: warn(i, 'Thread cutting (G33/G331) not simulated'); break;
        }
      }
      if (w.AR !== undefined) warn(i, 'Arc by opening angle (AR=) not simulated');
      if (w.F !== undefined && !dwell) st.f = w.F;
      if (w.S !== undefined && !dwell) st.s = w.S;
      if (w.T !== undefined) { selectTool('T' + Math.round(w.T), i, false); if (!hasM6) toolChanged = true; }
      for (const mm of ms) {
        if (mm === 3 || mm === 4) st.spOn = true;
        else if (mm === 6) { activateTool(st.nextTool || st.toolIdx, i); toolChanged = true; }
      }
      const has = k => w[k] !== undefined;
      const off = mm => { for (const x of ms) if (x === 5 || x === 30 || x === 2 || x === 17) st.spOn = false; };
      if (dwell) { if (w.F !== undefined) dwellT(w.F, i); else if (w.S !== undefined && st.s > 0) dwellT(w.S / st.s * 60, i); off(); return toolChanged; }
      if (machine) { if (has('Z')) homeZMove(i); if (has('X') || has('Y')) warn(i, 'X/Y reference or machine moves not simulated'); off(); return toolChanged; }
      const coord = (L, cur) => {
        if (!has(L)) return cur;
        const mode = wm[L];
        if (mode === 'AC') return w[L];
        if (mode === 'IC') return cur + w[L];
        return st.abs ? w[L] : cur + w[L];
      };
      const anyAxis = has('X') || has('Y') || has('Z');
      const arcOnly = (st.motion === 2 || st.motion === 3) && (has('I') || has('J') || has('K'));
      let moved = false;
      if (anyAxis || arcOnly) {
        const nx = coord('X', st.x), ny = coord('Y', st.y), nz = coord('Z', st.z);
        const wasKnown = known();
        if (has('X')) st.kx = true; if (has('Y')) st.ky = true; if (has('Z')) st.kz = true;
        if (!wasKnown) { st.x = nx; st.y = ny; st.z = nz; }
        else if (st.motion === 0) moveTo(nx, ny, nz, 0, i);
        else if (st.motion === 1) moveTo(nx, ny, nz, 1, i);
        else {
          const cw = st.motion === 2;
          if (has('CR')) arcTo(nx, ny, nz, cw, null, w.CR, i);
          else {
            if (has('TURN') && w.TURN > 0) warn(i, 'Multi-turn helix (TURN=) drawn as one turn');
            const cc = (L, cur) => !has(L) ? cur : (wm[L] === 'AC' ? w[L] : cur + w[L]);
            arcTo(nx, ny, nz, cw, [cc('I', st.x), cc('J', st.y), cc('K', st.z)], null, i);
          }
        }
        moved = true;
      }
      if (cyc) { if (cycMcall) st.mcall = cyc; else siemensCycle(cyc, i); }
      else if (moved && st.mcall) siemensCycle(st.mcall, i);
      off();
      return toolChanged;
    }

    // ---------- Heidenhain TNC (Klartext) ----------
    const HCOORD = new RegExp('(?<![A-Z])(I?)([XYZABC])\\s*(' + NUM + ')', 'g');
    function parseHeid(raw, i) {
      let s = raw.replace(/^\s*\d+\s*/, '');
      let comment = '';
      if (/^\s*\*/.test(s)) { handleComment(s.replace(/^\s*\*\s*-?/, ''), i, false); return; }
      const sc = s.indexOf(';');
      if (sc >= 0) { comment = s.slice(sc + 1); s = s.slice(0, sc); }
      s = s.replace(/~\s*$/, '').trim().toUpperCase();
      let toolChanged = false;
      if (s) toolChanged = execHeid(s, i);
      handleComment(comment, i, toolChanged);
    }
    function coordsOf(s) {
      const r = {}; let m; HCOORD.lastIndex = 0;
      while ((m = HCOORD.exec(s))) r[m[2]] = { v: parseFloat(m[3]), inc: m[1] === 'I' };
      return r;
    }
    function execHeid(s, i) {
      let m;
      if ((m = s.match(/^BEGIN\s+PGM\s+\S+\s+(MM|INCH)/))) { st.units = m[1] === 'INCH' ? 'in' : 'mm'; return false; }
      if (/^END\s+PGM/.test(s)) return false;
      if (/^BLK\s+FORM\s+0\.1/.test(s)) { const c = coordsOf(s); stock = stock || { min: [0, 0, 0], max: [0, 0, 0] }; ['X', 'Y', 'Z'].forEach((k, j) => { if (c[k]) stock.min[j] = c[k].v; }); return false; }
      if (/^BLK\s+FORM\s+0\.2/.test(s)) { const c = coordsOf(s); stock = stock || { min: [0, 0, 0], max: [0, 0, 0] }; ['X', 'Y', 'Z'].forEach((k, j) => { if (c[k]) stock.max[j] = c[k].inc ? stock.min[j] + c[k].v : c[k].v; }); return false; }
      if (/^TOOL\s+CALL/.test(s)) {
        const tm = s.match(/^TOOL\s+CALL\s+(?:"([^"]*)"|(\d+))?/);
        const label = tm && (tm[1] || tm[2]) ? (tm[1] ? tm[1] : 'T' + parseInt(tm[2], 10)) : null;
        if (label) selectTool(label, i, true);
        const ax = s.match(/^TOOL\s+CALL\s+(?:"[^"]*"|\d+)?\s*([XYZ])\b/);
        if (ax) st.plane = ax[1] === 'Z' ? 17 : ax[1] === 'Y' ? 18 : 19;
        const sm = s.match(/(?<![A-Z])S\s*(\d*\.?\d+)/); if (sm) st.s = parseFloat(sm[1]);
        const fm = s.match(/(?<![A-Z])F\s*(\d*\.?\d+)/); if (fm) { st.f = parseFloat(fm[1]); st.toolF = st.f; }
        return !!label;
      }
      if (/^TOOL\s+DEF/.test(s)) return false;
      if ((m = s.match(/^CYCL\s+DEF\s+(\d+)(\.\d+)?/))) {
        if (m[2]) { warn(i, 'Old-style Heidenhain cycles (CYCL DEF n.x) not simulated'); st.hcyc = null; return false; }
        st.hcyc = { num: parseInt(m[1], 10), q: {} };
        const qre = /Q(\d+)\s*=\s*([-+]?(?:\d+\.?\d*|\.\d+))/g; let q;
        while ((q = qre.exec(s))) st.hcyc.q[q[1]] = parseFloat(q[2]);
        return false;
      }
      if ((m = s.match(/^Q(\d+)\s*=\s*([-+]?(?:\d+\.?\d*|\.\d+))\s*$/))) { if (st.hcyc) st.hcyc.q[m[1]] = parseFloat(m[2]); return false; }
      if (/^CYCL\s+CALL/.test(s)) {
        if (/\bPAT\b/.test(s)) { warn(i, 'CYCL CALL PAT (point tables) not simulated'); return false; }
        if (/\bPOS\b/.test(s)) {
          const c = coordsOf(s);
          const nx = c.X ? (c.X.inc ? st.x + c.X.v : c.X.v) : st.x, ny = c.Y ? (c.Y.inc ? st.y + c.Y.v : c.Y.v) : st.y;
          moveTo(nx, ny, st.z, 0, i);
        }
        heidCycle(i); return false;
      }
      if (/^(LBL|CALL\s+LBL|CALL\s+PGM|FN\s*\d|FUNCTION|PLANE|TCH\s+PROBE|SEL|STOP|APPR|DEP|LP|CP|CTP|RND|CHF|D\d+|Q\d+)/.test(s)) {
        if (/^CALL\s+(LBL|PGM)/.test(s)) warn(i, 'Label / program calls not expanded');
        else if (/^(RND|CHF)/.test(s)) warn(i, 'RND/CHF corner blocks not drawn');
        else if (/^(LP|CP|CTP)/.test(s)) warn(i, 'Polar-coordinate blocks (LP/CP/CTP) not simulated');
        else if (/^(APPR|DEP)/.test(s)) warn(i, 'APPR/DEP approach blocks not simulated');
        else if (/^PLANE/.test(s) && !/RESET/.test(s)) warn(i, 'Tilted working plane (PLANE) not applied');
        else if (/^(FN|Q\d+|D\d+)/.test(s)) warn(i, 'Q-parameter programming not evaluated');
        return false;
      }
      const kw = s.match(/^(CC|CR|CT|C|L)\b/);
      const ms = []; let mm; const mre = /(?<![A-Z])M\s*(\d+)/g;
      while ((mm = mre.exec(s))) ms.push(parseInt(mm[1], 10));
      if (!kw) {
        for (const x of ms) { if (x === 3 || x === 4 || x === 13 || x === 14) st.spOn = true; if (x === 5 || x === 30 || x === 2) st.spOn = false; }
        return false;
      }
      const k = kw[1];
      const body = s.slice(k.length);
      const fm = body.match(/(?<![A-Z])F\s*(MAX|AUTO|[-+]?(?:\d+\.?\d*|\.\d+))/);
      let rapid = false;
      if (fm) { if (fm[1] === 'MAX') rapid = true; else if (fm[1] === 'AUTO') st.f = st.toolF; else st.f = parseFloat(fm[1]); }
      if (/\bR[LR]\b/.test(body)) warn(i, 'Cutter radius compensation (RL/RR) not applied: programmed path shown');
      for (const x of ms) if (x === 3 || x === 4 || x === 13 || x === 14) st.spOn = true;
      const c = coordsOf(body);
      const tgt = (L, cur) => c[L] ? (c[L].inc ? cur + c[L].v : c[L].v) : cur;
      if (k === 'CC') {
        const [a, b] = planeAxes(); const cur = [st.x, st.y, st.z]; const names = ['X', 'Y', 'Z'];
        const cc = cur.slice();
        if (c[names[a]] || c[names[b]]) { cc[a] = tgt(names[a], cur[a]); cc[b] = tgt(names[b], cur[b]); }
        st.cc = cc;
      } else {
        const nx = tgt('X', st.x), ny = tgt('Y', st.y), nz = tgt('Z', st.z);
        const anyAxis = c.X || c.Y || c.Z;
        const machine = ms.includes(91) || ms.includes(92);
        const wasKnown = known();
        if (k === 'L') {
          if (machine && c.Z && !c.X && !c.Y) homeZMove(i);
          else if (anyAxis) {
            if (c.X) st.kx = true; if (c.Y) st.ky = true; if (c.Z) st.kz = true;
            if (!wasKnown) { st.x = nx; st.y = ny; st.z = nz; } else moveTo(nx, ny, nz, rapid ? 0 : 1, i);
          }
        } else if (k === 'C' || k === 'CR' || k === 'CT') {
          if (rapid) warn(i, 'FMAX on a circular block: drawn at feed');
          const dr = body.match(/DR\s*([+-])/);
          const cw = dr ? dr[1] === '-' : false;
          if (!wasKnown) { st.x = nx; st.y = ny; st.z = nz; }
          else if (k === 'C') {
            if (!st.cc) warn(i, 'Circle C without CC: centre assumed at origin');
            arcTo(nx, ny, nz, cw, st.cc || [0, 0, 0], null, i);
          } else if (k === 'CR') {
            const rm = body.match(/(?<![A-Z])R\s*([-+]?(?:\d+\.?\d*|\.\d+))/);
            if (!rm) { warn(i, 'CR without radius'); moveTo(nx, ny, nz, 1, i); }
            else arcTo(nx, ny, nz, cw, null, parseFloat(rm[1]), i);
          } else {
            const [a, b] = planeAxes(); const p0 = [st.x, st.y, st.z], p1 = [nx, ny, nz];
            const t = st.lastDir;
            if (!t) { warn(i, 'CT without previous direction drawn as line'); moveTo(nx, ny, nz, 1, i); }
            else {
              const d = [p1[a] - p0[a], p1[b] - p0[b]], n = [-t[1], t[0]];
              const dn = d[0] * n[0] + d[1] * n[1];
              if (Math.abs(dn) < 1e-9) moveTo(nx, ny, nz, 1, i);
              else {
                const rho = (d[0] * d[0] + d[1] * d[1]) / (2 * dn);
                const cen = p0.slice(); cen[a] = p0[a] + n[0] * rho; cen[b] = p0[b] + n[1] * rho;
                arcTo(nx, ny, nz, rho < 0, cen, null, i);
              }
            }
          }
          if (c.X) st.kx = true; if (c.Y) st.ky = true; if (c.Z) st.kz = true;
        }
      }
      if (ms.includes(99)) heidCycle(i);
      if (ms.includes(89)) warn(i, 'Modal cycle call M89 treated as single call');
      if (ms.includes(89)) heidCycle(i);
      for (const x of ms) if (x === 5 || x === 30 || x === 2) st.spOn = false;
      return false;
    }

    const exec = dialect === 'heidenhain' ? parseHeid : dialect === 'siemens' ? parseSiemens : parseISO;
    let arcCount = 0, ijkCount = 0;
    for (let i = 0; i < N; i++) {
      try { exec(lines[i], i); } catch (e) { warn(i, 'Parser error: ' + e.message); }
      lnX[i] = st.x; lnY[i] = st.y; lnZ[i] = known() ? st.z : NaN;
      if (!known()) lnX[i] = lnY[i] = NaN;
      lnF[i] = st.f; lnS[i] = st.spOn ? st.s : 0; lnT[i] = st.toolIdx; lnM[i] = st.cycle || st.mcall ? 9 : st.motion;
    }

    if (st.g20Line >= 0) {
      let mx = 0, fmax = 0;
      for (let k = 0; k < P.length; k += 3) if (Math.abs(P[k]) > mx) mx = Math.abs(P[k]);
      for (let k = 0; k < P.length; k += 3) if (Math.abs(P[k + 1]) > mx) mx = Math.abs(P[k + 1]);
      for (const f of SF) if (f > fmax) fmax = f;
      if (mx > 60 || fmax > 400) warn(st.g20Line, 'Inch mode (G20) but values look metric (coordinates up to ' + Math.round(mx) + ', F up to ' + Math.round(fmax) + '): check the postprocessor units');
    }
    const n = SL.length;
    const pos = new Float32Array(P);
    const len = new Float32Array(n);
    const bbox = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    const cutBox = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (let k = 0; k < n; k++) {
      const o = k * 6;
      len[k] = SA[k] >= 0 ? SA[k] : Math.hypot(P[o + 3] - P[o], P[o + 4] - P[o + 1], P[o + 5] - P[o + 2]);
      for (let j = 0; j < 3; j++) {
        const a = P[o + j], b = P[o + 3 + j];
        const lo = Math.min(a, b), hi = Math.max(a, b);
        if (lo < bbox.min[j]) bbox.min[j] = lo; if (hi > bbox.max[j]) bbox.max[j] = hi;
        if (ST[k] !== 0) { if (lo < cutBox.min[j]) cutBox.min[j] = lo; if (hi > cutBox.max[j]) cutBox.max[j] = hi; }
      }
    }
    if (!n) { bbox.min = [-50, -50, -10]; bbox.max = [50, 50, 10]; }
    if (!isFinite(cutBox.min[0])) { cutBox.min = bbox.min.slice(); cutBox.max = bbox.max.slice(); }
    return {
      dialect, units: st.units, nLines: N, n, homeZ,
      pos, len, line: new Int32Array(SL), type: new Uint8Array(ST), feed: new Float32Array(SF),
      spindle: new Float32Array(SS), tool: new Uint16Array(STL), dwell: new Float32Array(SD),
      lineFirst, lineCount, ln: { x: lnX, y: lnY, z: lnZ, f: lnF, s: lnS, t: lnT, m: lnM },
      tools, warnings: [...warnMap.values()], stock, bbox, cutBox, arcCount, ijkCount
    };
  }

  // ---------- word editing (F / S values) that preserves formatting ----------
  function fmtLike(v, orig) {
    const plus = /^\+/.test(orig);
    const dot = orig.indexOf('.');
    let out;
    if (dot < 0) out = String(Math.round(v));
    else {
      const dec = orig.length - dot - 1;
      out = dec === 0 ? Math.round(v) + '.' : (+v.toFixed(Math.max(dec, 0))).toFixed(dec);
      if (/^[-+]?\./.test(orig) && Math.abs(v) < 1) out = out.replace(/^(-?)0\./, '$1.');
    }
    if (plus && v >= 0) out = '+' + out;
    return out;
  }
  function splitCode(line, dialect) {
    // returns array of [text, isCode]
    if (dialect === 'heidenhain') {
      if (/^\s*\d*\s*\*/.test(line)) return [[line, false]];
      const k = line.indexOf(';'); return k < 0 ? [[line, true]] : [[line.slice(0, k), true], [line.slice(k), false]];
    }
    if (dialect === 'siemens') {
      const parts = []; let cur = '', inStr = false;
      for (let k = 0; k < line.length; k++) {
        const ch = line[k];
        if (ch === ';' && !inStr) { parts.push([cur, true]); parts.push([line.slice(k), false]); return parts; }
        if (ch === '"') { if (!inStr) { parts.push([cur, true]); cur = ''; } else { parts.push([cur + ch, false]); cur = ''; inStr = false; continue; } inStr = true; }
        cur += ch;
      }
      parts.push([cur, !inStr]); return parts;
    }
    const parts = []; let cur = '';
    for (let k = 0; k < line.length; k++) {
      const ch = line[k];
      if (ch === ';') { parts.push([cur, true]); parts.push([line.slice(k), false]); return parts; }
      if (ch === '(') { parts.push([cur, true]); const e = line.indexOf(')', k); const end = e < 0 ? line.length : e + 1; parts.push([line.slice(k, end), false]); k = end - 1; cur = ''; continue; }
      cur += ch;
    }
    parts.push([cur, true]); return parts;
  }
  // letter: 'F' or 'S'; fn(value)->newValue|null; linePred(i)->bool
  function editWords(text, dialect, letter, fn, linePred) {
    const lines = text.split('\n');
    const re = letter === 'F'
      ? (dialect === 'heidenhain' ? /(^|[^A-Z_])(F|Q20[678]|Q25[34])(\s*=?\s*)([-+]?(?:\d+\.?\d*|\.\d+))/gi : /(^|[^A-Z_])(F)(\s*=?\s*)([-+]?(?:\d+\.?\d*|\.\d+))/gi)
      : /(^|[^A-Z_])(S)(\s*=?\s*)([-+]?(?:\d+\.?\d*|\.\d+))(?!\s*=)/gi;
    let changed = 0, linesChanged = 0;
    for (let i = 0; i < lines.length; i++) {
      if (!linePred(i)) continue;
      const line = lines[i];
      if (dialect !== 'heidenhain' && letter === 'F' && /G0*4(?!\d)/i.test(line.replace(/\([^)]*\)/g, ''))) continue;
      const parts = splitCode(line, dialect);
      let did = false;
      const outLine = parts.map(([t, code]) => {
        if (!code) return t;
        if (dialect === 'heidenhain' && letter === 'S' && !/TOOL\s+CALL/i.test(t)) return t;
        return t.replace(re, (all, pre, L, sep, num) => {
          if (dialect !== 'heidenhain' && dialect !== 'siemens' && sep.includes('=')) return all;
          const v = parseFloat(num), nv = fn(v);
          if (nv == null || !isFinite(nv) || Math.abs(nv - v) < 1e-9) return all;
          did = true; changed++;
          return pre + L + sep + fmtLike(nv, num);
        });
      }).join('');
      if (did) { lines[i] = outLine; linesChanged++; }
    }
    return { text: lines.join('\n'), changed, linesChanged };
  }

  return { parse, detectDialect, editWords, fmtLike, toolHints };
})();
if (typeof module !== 'undefined') module.exports = NC;
