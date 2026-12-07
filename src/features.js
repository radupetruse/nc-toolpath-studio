// ===== FEATURE TIME: toolpaths and nominal times for standard machining features =====
// Each generator lays out the tool-centre path implied by a feature, its tool and its strategy,
// as a list of moves (G0/G1/G2/G3, dwell). Times are nominal: length / programmed feed,
// rapids at the rapid rate, no acceleration. Coordinates: X/Y in the feature frame, Z = 0 at the
// top of the material, tool tip = Z. Climb milling with M3 (pockets and inner walls CCW, outer walls CW).
const FEAT = (() => {
  const EPS = 1e-6;
  const CATS = {
    rough: 'Roughing (cutting)',
    finish: 'Finishing (cutting)',
    entry: 'Entry: ramp / helix / plunge',
    air: 'Feed moves in air (approach, link, retract)',
    rapid: 'Rapid moves',
    dwell: 'Dwell',
  };

  // ---------------- move recorder ----------------
  function Path(o) {
    const P = { moves: [], x: 0, y: 0, z: o.zs, warn: [], rapid: o.rapid, notes: [], started: false };
    const push = m => { if (m.len > EPS || m.dwell) P.moves.push(m); };
    P.g0 = (x, y, z) => {
      x = x ?? P.x; y = y ?? P.y; z = z ?? P.z;
      const len = P.started ? Math.hypot(x - P.x, y - P.y, z - P.z) : 0; // start position unknown: first move not counted
      if (!P.started) { P.started = true; P.moves.push({ g: 0, x, y, z, len: 0, f: 0, cat: 'rapid' }); }
      else push({ g: 0, x, y, z, len, f: 0, cat: 'rapid' });
      P.x = x; P.y = y; P.z = z;
    };
    P.g1 = (x, y, z, f, cat) => {
      x = x ?? P.x; y = y ?? P.y; z = z ?? P.z;
      const len = Math.hypot(x - P.x, y - P.y, z - P.z);
      push({ g: 1, x, y, z, len, f, cat }); P.x = x; P.y = y; P.z = z;
    };
    // arc to (x,y,z) about centre (cx,cy); ccw=true -> G3. full=true for a 360 deg circle (end = start)
    P.arc = (x, y, z, cx, cy, ccw, f, cat, full) => {
      z = z ?? P.z;
      const r = Math.hypot(P.x - cx, P.y - cy);
      let a0 = Math.atan2(P.y - cy, P.x - cx), a1 = Math.atan2(y - cy, x - cx);
      let d = ccw ? a1 - a0 : a0 - a1;
      while (d < -EPS) d += 2 * Math.PI;
      if (full || d < EPS) d = full ? 2 * Math.PI : d;
      const len = Math.hypot(r * d, z - P.z);
      push({ g: ccw ? 3 : 2, x, y, z, i: cx - P.x, j: cy - P.y, len, f, cat, sweep: d, r });
      P.x = x; P.y = y; P.z = z;
    };
    P.dwell = (s, cat) => push({ dwell: s, len: 0, f: 0, cat: cat || 'dwell', g: 4, x: P.x, y: P.y, z: P.z });
    P.retract = () => P.g0(null, null, o.zs);
    return P;
  }

  // ---------------- shapes ----------------
  // rounded rectangle loop of the tool centre, [x0,x1]x[y0,y1], corner radius r,
  // starting and ending at (x0+r, y0). ccw: counter-clockwise.
  function rrLoop(P, x0, y0, x1, y1, r, z, ccw, f, cat, mid) {
    r = Math.max(0, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2));
    const C = [[x1 - r, y0 + r], [x1 - r, y1 - r], [x0 + r, y1 - r], [x0 + r, y0 + r]];
    if (mid) { // start and end at the middle of the bottom edge
      const xm = (x0 + x1) / 2;
      if (ccw) { rrLoopBody(true); P.g1(xm, y0, z, f, cat); }
      else { P.g1(x0 + r, y0, z, f, cat); rrLoopBody(false, true); P.g1(xm, y0, z, f, cat); }
      return;
    }
    rrLoopBody(ccw);
    function rrLoopBody(ccw, skipLast) {
    if (ccw) {
      P.g1(x1 - r, y0, z, f, cat); if (r > EPS) P.arc(x1, y0 + r, z, C[0][0], C[0][1], true, f, cat);
      P.g1(x1, y1 - r, z, f, cat); if (r > EPS) P.arc(x1 - r, y1, z, C[1][0], C[1][1], true, f, cat);
      P.g1(x0 + r, y1, z, f, cat); if (r > EPS) P.arc(x0, y1 - r, z, C[2][0], C[2][1], true, f, cat);
      P.g1(x0, y0 + r, z, f, cat); if (r > EPS) P.arc(x0 + r, y0, z, C[3][0], C[3][1], true, f, cat);
    } else {
      if (r > EPS) P.arc(x0, y0 + r, z, C[3][0], C[3][1], false, f, cat);
      P.g1(x0, y1 - r, z, f, cat); if (r > EPS) P.arc(x0 + r, y1, z, C[2][0], C[2][1], false, f, cat);
      P.g1(x1 - r, y1, z, f, cat); if (r > EPS) P.arc(x1, y1 - r, z, C[1][0], C[1][1], false, f, cat);
      P.g1(x1, y0 + r, z, f, cat); if (r > EPS) P.arc(x1 - r, y0, z, C[0][0], C[0][1], false, f, cat);
      if (!skipLast) P.g1(x0 + r, y0, z, f, cat);
    }
    }
  }
  const levels = (depth, apmax) => { const n = Math.max(1, Math.ceil(depth / apmax - 1e-9)); return { n, ap: depth / n, z: Array.from({ length: n }, (_, k) => -(k + 1) * depth / n) }; };
  // radial steps across 'width' with at most aemax each. Mode 'equal' spreads them evenly;
  // mode 'max' uses aemax and leaves the remainder for the last step (as many CAM systems do).
  let AEMODE = 'equal';
  const steps = (width, aemax) => {
    const n = Math.max(1, Math.ceil(width / aemax - 1e-9));
    const p = AEMODE === 'max' ? Array.from({ length: n }, (_, k) => Math.min(width, (k + 1) * aemax)) : Array.from({ length: n }, (_, k) => (k + 1) * width / n);
    return { n, ae: AEMODE === 'max' ? Math.min(aemax, width) : width / n, last: width - (n > 1 ? p[n - 2] : 0), p, at: k => k === 0 ? 0 : p[k - 1] };
  };

  // ---------------- entries ----------------
  // descend from ztop to z inside a cleared-or-solid region at point (cx,cy)
  function entry(P, o, cx, cy, ztop, z, room) {
    const fp = o.Fp, a = Math.max(0.5, o.rampAngle) * Math.PI / 180;
    if (o.entry === 'helix') {
      let rh = o.helixR;
      if (rh > room.r) { P.warn.push(`Helix radius reduced to ${room.r.toFixed(2)} mm to fit the pocket`); rh = room.r; }
      if (rh < 0.05) { P.g1(cx, cy, z, fp, 'entry'); return; }
      P.g1(cx + rh, cy, ztop, fp, 'air');
      const pitch = 2 * Math.PI * rh * Math.tan(a);
      let zc = ztop;
      while (zc - z > EPS) {
        const dz = Math.min(pitch, zc - z);
        if (dz < pitch - EPS) { // partial turn
          const ang = 2 * Math.PI * dz / pitch;
          const ex = cx + rh * Math.cos(ang), ey = cy + rh * Math.sin(ang);
          P.arc(ex, ey, zc - dz, cx, cy, true, fp, 'entry');
        } else P.arc(cx + rh, cy, zc - dz, cx, cy, true, fp, 'entry', true);
        zc -= dz;
      }
      P.arc(cx + rh, cy, z, cx, cy, true, fp, 'entry', Math.hypot(P.x - cx - rh, P.y - cy) < EPS); // close to start, flat
      return;
    }
    if (o.entry === 'ramp') {
      // zig-zag ramp along X centred at (cx,cy) over half-length room.l
      const hl = Math.max(0, room.l);
      if (hl < 0.05) { P.g1(cx, cy, z, fp, 'entry'); P.warn.push('No room to ramp: plunge used'); return; }
      const run = (ztop - z) / Math.tan(a);
      let zc = ztop, dir = 1; P.g1(cx - hl, cy, ztop, fp, 'air');
      let xc = cx - hl;
      while (zc - z > EPS) {
        const leg = Math.min(2 * hl, (zc - z) / Math.tan(a));
        const nz = zc - leg * Math.tan(a);
        xc += dir * leg; P.g1(xc, cy, Math.max(nz, z), fp, 'entry'); zc = nz; dir = -dir;
      }
      void run;
      return;
    }
    // plunge or pre-drilled
    P.g1(cx, cy, z, fp, o.entry === 'predrilled' ? 'air' : 'entry');
  }

  // ---------------- common checks ----------------
  function commonChecks(o, P) {
    if (o.D <= 0) throw new Error('Tool diameter must be positive');
    if (!(o.F > 0)) throw new Error('Feed F must be positive');
    if (o.ae > o.D + EPS) P.warn.push(`Stepover ae = ${o.ae} mm is larger than the tool diameter`);
    if (o.z > 0 && o.S > 0) {
      const fz = o.F / (o.S * o.z);
      if (fz > 0.5) P.warn.push(`Feed per tooth fz = ${fz.toFixed(3)} mm is unusually high`);
      if (fz < 0.005) P.warn.push(`Feed per tooth fz = ${fz.toFixed(4)} mm is unusually low`);
    }
  }

  // ---------------- facing ----------------
  function facing(o) {
    const P = Path(o); commonChecks(o, P);
    const R = o.D / 2, c = o.clear;
    const lv = levels(o.depth, o.ap), st = steps(o.W, Math.min(o.ae, o.D));
    const ov = o.overrun ?? (R + c); // tool centre beyond the part edge
    if (o.strategy === 'offset') return facingOffset(o, P, lv, ov);
    const xa = -ov, xb = o.L + ov;
    const ys = st.p.map(p => o.W + R - p);
    P.g0(xa, ys[0], o.zs);
    lv.z.forEach((z, li) => {
      if (li === 0) P.g0(xa, ys[0], c); else if (o.strategy === 'oneway') { P.g0(null, null, z + lv.ap + c); P.g0(xa, ys[0]); }
      else P.g1(null, ys[0], null, o.F, 'air');
      if (li === 0 || o.strategy === 'oneway') P.g1(xa, ys[0], z, o.Fp, 'air'); else P.g1(null, null, z, o.Fp, 'air');
      let dir = (o.strategy === 'zigzag' && P.x > o.L / 2) ? -1 : 1;
      ys.forEach((y, k) => {
        if (k > 0) {
          if (o.strategy === 'oneway') { P.g0(null, null, z + c); P.g0(xa, y); P.g1(null, null, z, o.Fp, 'air'); dir = 1; }
          else P.g1(null, y, z, o.F, 'air');
        }
        P.g1(dir > 0 ? xb : xa, y, z, o.F, 'rough');
        if (o.strategy === 'zigzag') dir = -dir;
      });
    });
    P.retract();
    return finish(P, o, {
      volume: o.L * o.W * o.depth, levels: lv.n, apEff: lv.ap, passes: st.n, aeEff: st.ae, aeLast: st.last, strategy: o.strategy === 'oneway' ? 'one-way' : 'zig-zag',
      bbox: [[xa - R, -R - c, -o.depth], [xb + R, o.W + R + c, 0]], peakQ: lv.ap * st.ae * o.F / 1000,
    });
  }
  // facing with contour-parallel loops, outside -> in, staying down between levels
  function facingOffset(o, P, lv, ov) {
    const R = o.D / 2, c = o.clear;
    const x0 = -ov, x1 = o.L + ov, y0 = -ov, y1 = o.W + ov;
    const hw = Math.min(x1 - x0, y1 - y0) / 2, longX = (x1 - x0) >= (y1 - y0);
    // the first loop engages (R - ov) of material; later loops step by ae
    const st = steps(hw, Math.min(o.ae, o.D)); const m = st.n;
    const xm = (x0 + x1) / 2;
    P.g0(xm, y0 - R - c, o.zs);
    lv.z.forEach((z, li) => {
      if (li === 0) { P.g0(null, null, c); P.g1(null, null, z, o.Fp, 'air'); }
      else { P.g1(xm, y0 - R - c, null, o.F, 'air'); P.g1(null, null, z, o.Fp, 'air'); }
      P.g1(xm, y0, z, o.F, 'air');
      for (let k = 0; k < m; k++) {
        const d = st.at(k), lx0 = x0 + d, lx1 = x1 - d, ly0 = y0 + d, ly1 = y1 - d;
        P.g1((lx0 + lx1) / 2, ly0, z, o.F, k === 0 ? 'air' : 'rough');
        rrLoop(P, lx0, ly0, lx1, ly1, 0, z, true, o.F, 'rough', true);
      }
      const e = hw; // centre element along the long axis
      if (longX) { P.g1(x0 + e, (y0 + y1) / 2, z, o.F, 'rough'); P.g1(x1 - e, (y0 + y1) / 2, z, o.F, 'rough'); }
      else { P.g1((x0 + x1) / 2, y0 + e, z, o.F, 'rough'); P.g1((x0 + x1) / 2, y1 - e, z, o.F, 'rough'); }
    });
    P.retract();
    return finish(P, o, { volume: o.L * o.W * o.depth, levels: lv.n, apEff: lv.ap, passes: m + 1, aeEff: st.ae, aeLast: st.last, strategy: 'offset (contour-parallel, inward)',
      bbox: [[x0 - R, y0 - R - c, -o.depth], [x1 + R, y1 + R, 0]], peakQ: lv.ap * st.ae * o.F / 1000 });
  }

  // ---------------- pockets (closed / open) ----------------
  // geometry in the local frame: pocket [0,L]x[0,W]; open: {xm,xp,ym,yp}
  function pocket(o) {
    const P = Path(o); commonChecks(o, P);
    const R = o.D / 2, a = o.wallAllow, c = o.clear;
    const open = o.open || {};
    const isOpen = open.xm || open.xp || open.ym || open.yp;
    if (isOpen && open.xm && open.xp && open.ym && open.yp) throw new Error('All four sides open: use Facing');
    const hardBottom = o.bottom === 'hard';
    const ab = hardBottom ? o.bottomAllow : 0;
    const off = R + a;
    const x0 = open.xm ? -R - c : off, x1 = open.xp ? o.L + R + c : o.L - off;
    const y0 = open.ym ? -R - c : off, y1 = open.yp ? o.W + R + c : o.W - off;
    if (x1 - x0 < -EPS || y1 - y0 < -EPS) throw new Error(`Tool Ø${o.D} with allowance ${a} mm does not fit the pocket`);
    const rc = isOpen ? 0 : Math.max(0, o.cornerR - off);
    if (!isOpen && o.cornerR < R - EPS) P.warn.push(`Corner radius ${o.cornerR} mm is smaller than the tool radius ${R} mm: material is left in the corners`);
    const roughDepth = o.depth - ab;
    const lv = levels(roughDepth, o.ap);
    const aemax = Math.min(o.ae, o.D);
    const wantOffset = !isOpen && o.strategy === 'offset';
    if (wantOffset && aemax > o.D / Math.SQRT2 + EPS && rc < EPS) P.warn.push('With ae > 0.71·D, offset passes leave material at sharp loop corners');
    const xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
    const longX = (x1 - x0) >= (y1 - y0);
    const info = { levels: lv.n, apEff: lv.ap, strategy: wantOffset ? 'offset (contour-parallel, outward)' : (o.strategy === 'oneway' ? 'one-way' : 'zig-zag') };

    // --- one clearing layer at z ---
    const clear = (z, f, cat, ztop, firstLayer) => {
      if (isOpen) return clearOpen(z, f, cat, ztop);
      // closed: entry at centre then pattern
      const room = { r: Math.max(0, Math.min(x1 - x0, y1 - y0) / 2 - 0.0), l: Math.max(0, Math.max(x1 - x0, y1 - y0) / 2 - Math.min(x1 - x0, y1 - y0) / 2) };
      if (P.z > ztop + EPS) { P.g0(xm, ym); P.g0(null, null, ztop); }
      else if (o.entry === 'plunge' || o.entry === 'predrilled') P.g1(xm, ym, ztop, o.F, 'air');
      const ent = { ...o };
      if (o.entry === 'ramp') {
        // ramp along the long axis through the centre
        if (longX) entry(P, ent, xm, ym, ztop, z, { l: (x1 - x0) / 2 });
        else { entryY(P, ent, xm, ym, ztop, z, (y1 - y0) / 2); }
      } else entry(P, ent, xm, ym, ztop, z, room);
      if (wantOffset) offsetLayer(z, f, cat); else zigzagLayer(z, f, cat, longX);
      void firstLayer;
    };
    function entryY(P, ent, cx, cy, ztop, z, hl) { // ramp along Y
      const aa = Math.max(0.5, ent.rampAngle) * Math.PI / 180;
      if (hl < 0.05) { P.g1(cx, cy, z, ent.Fp, 'entry'); return; }
      let zc = ztop, dir = 1, yc = cy - hl; P.g1(cx, yc, ztop, ent.Fp, 'air');
      while (zc - z > EPS) { const leg = Math.min(2 * hl, (zc - z) / Math.tan(aa)); const nz = zc - leg * Math.tan(aa); yc += dir * leg; P.g1(cx, yc, Math.max(nz, z), ent.Fp, 'entry'); zc = nz; dir = -dir; }
    }
    function offsetLayer(z, f, cat) {
      const hw = Math.min(x1 - x0, y1 - y0) / 2;
      const st = steps(hw, aemax); const m = hw < EPS ? 0 : st.n; const ae = hw < EPS ? 0 : st.ae;
      info.passes = m + 1; info.aeEff = ae; info.aeLast = st.last;
      // centre element (degenerate loop along the long axis)
      if (longX) { P.g1(x1 - hw, ym, z, f, 'air'); P.g1(x0 + hw, ym, z, f, cat); }
      else { P.g1(xm, y1 - hw, z, f, 'air'); P.g1(xm, y0 + hw, z, f, cat); }
      for (let k = m - 1; k >= 0; k--) {
        const d = st.at(k); const lx0 = x0 + d, lx1 = x1 - d, ly0 = y0 + d, ly1 = y1 - d; const r = Math.max(0, rc - d);
        P.g1(lx0 + Math.min(r, (lx1 - lx0) / 2, (ly1 - ly0) / 2), ly0, z, f, cat);
        rrLoop(P, lx0, ly0, lx1, ly1, r, z, true, f, cat);
      }
    }
    function zigzagLayer(z, f, cat, alongX) {
      // passes parallel to the long axis
      const A0 = alongX ? y0 : x0, A1 = alongX ? y1 : x1, B0 = alongX ? x0 : y0, B1 = alongX ? x1 : y1;
      const w = A1 - A0; const st = steps(w, aemax); const n = w < EPS ? 1 : st.n + 1; const ae = w < EPS ? 0 : st.ae;
      info.passes = n + (o.cleanup !== false && w > EPS ? 1 : 0); info.aeEff = ae; info.aeLast = st.last;
      let dir = 1;
      for (let k = 0; k < n; k++) {
        const s = A0 + (w < EPS ? 0 : st.at(k)); let dy = 0;
        if (rc > EPS) { const e = Math.min(s - A0, A1 - s); if (e < rc) { const q = rc - e; dy = rc - Math.sqrt(Math.max(0, rc * rc - q * q)); } }
        const b0 = B0 + dy, b1 = B1 - dy;
        const from = dir > 0 ? b0 : b1, to = dir > 0 ? b1 : b0;
        const lk = k === 0 ? 'air' : cat; // first move links the entry point to the first pass
        if (alongX) { P.g1(from, s, z, f, lk); P.g1(to, s, z, f, cat); } else { P.g1(s, from, z, f, lk); P.g1(s, to, z, f, cat); }
        if (o.strategy !== 'oneway') dir = -dir;
      }
      if (o.cleanup !== false && w > EPS) { // clean-up contour along the walls
        const r = Math.min(rc, (x1 - x0) / 2, (y1 - y0) / 2);
        P.g1(x0 + r, y0, z, f, 'air'); rrLoop(P, x0, y0, x1, y1, r, z, true, f, cat);
      }
    }
    function clearOpen(z, f, cat, ztop) {
      // passes along an axis that has an open end so every pass can start outside
      const alongX = (open.xm || open.xp) ? true : false;
      const A0 = alongX ? y0 : x0, A1 = alongX ? y1 : x1, B0 = alongX ? x0 : y0, B1 = alongX ? x1 : y1;
      const startLow = alongX ? !!open.xm : !!open.ym; // start at the open end
      const w = A1 - A0; const st = steps(w, aemax); const n = w < EPS ? 1 : st.n + 1; const ae = w < EPS ? 0 : st.ae;
      info.passes = n; info.aeEff = ae; info.aeLast = st.last;
      const pt = (s, b) => alongX ? [b, s] : [s, b];
      const sOrder = Array.from({ length: n }, (_, k) => A0 + (w < EPS ? 0 : st.at(k)));
      let dir = startLow ? 1 : -1;
      const bothOpen = alongX ? (open.xm && open.xp) : (open.ym && open.yp);
      sOrder.forEach((s, k) => {
        const from = dir > 0 ? B0 : B1, to = dir > 0 ? B1 : B0;
        const [fx, fy] = pt(s, from), [tx, ty] = pt(s, to);
        if (k === 0) { P.g0(fx, fy); P.g0(null, null, ztop); P.g1(null, null, z, o.Fp, 'air'); }
        else if (o.strategy === 'oneway' || (!bothOpen && dir !== (startLow ? 1 : -1) && false)) { P.g0(null, null, z + c); P.g0(fx, fy); P.g1(null, null, z, o.Fp, 'air'); }
        else P.g1(fx, fy, z, f, cat);
        P.g1(tx, ty, z, f, cat);
        if (o.strategy !== 'oneway') dir = -dir;
      });
      // wall clean-up along hard sides
      if (o.cleanup !== false) wallChains(z, f, cat, 0);
      P.g0(null, null, z + c);
    }
    // walk the hard walls (tool centre offset d inward of the clearing region) as chains
    function wallChains(z, f, cat, d) {
      const X0 = x0 + (open.xm ? 0 : -d), X1 = x1 - (open.xp ? 0 : -d), Y0 = y0 + (open.ym ? 0 : -d), Y1 = y1 - (open.yp ? 0 : -d);
      const C = [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]]; const hard = [!open.ym, !open.xp, !open.yp, !open.xm]; // edges b,r,t,l (CCW)
      let s = hard.findIndex((h, i) => h && !hard[(i + 3) % 4]); if (s < 0) s = 0;
      let first = true;
      for (let k = 0; k < 4; k++) {
        const e = (s + k) % 4; if (!hard[e]) { first = true; continue; }
        const [ax, ay] = C[e], [bx, by] = C[(e + 1) % 4];
        if (first) { P.g0(null, null, z + c); P.g0(ax, ay); P.g1(null, null, z, o.Fp, 'air'); first = false; }
        P.g1(bx, by, z, f, cat);
      }
    }

    // --- roughing levels ---
    let ztop = c;
    P.g0(isOpen ? null : xm, isOpen ? null : ym, o.zs);
    lv.z.forEach((z, k) => { clear(z, o.F, 'rough', ztop, k === 0); ztop = z + (isOpen ? c : 0); if (!isOpen) ztop = z; });
    // --- bottom finishing ---
    if (hardBottom && ab > EPS && o.finishBottom) {
      const z = -o.depth;
      if (isOpen) clearOpen(z, o.Ff, 'finish', z + ab + c);
      else { const sv = o.entry; o.entry = 'plunge'; clear(z, o.Ff, 'finish', -roughDepth); o.entry = sv; }
    }
    // --- wall finishing ---
    if (a > EPS && o.finishWalls) {
      const lf = levels(o.depth, o.apf || o.depth);
      info.finishLevels = lf.n;
      if (isOpen) lf.z.forEach(z => wallChains(z, o.Ff, 'finish', a));
      else {
        const X0 = x0 - a, X1 = x1 + a, Y0 = y0 - a, Y1 = y1 + a, r = isOpen ? 0 : Math.max(0, o.cornerR - R);
        const rr = Math.min(r, (X1 - X0) / 2, (Y1 - Y0) / 2);
        const lead = Math.max(0, Math.min(R, (Y1 - Y0) / 2));
        const sx = X0 + rr;
        lf.z.forEach((z, k) => {
          if (k === 0) { P.g1(null, null, P.z + 0, o.F, 'air'); P.g1(sx, Y0 + lead, null, o.F, 'air'); P.g1(null, null, z, o.Fp, 'air'); }
          else P.g1(sx, Y0 + lead, z, o.Fp, 'air');
          P.g1(sx, Y0, z, o.Ff, 'finish');
          rrLoop(P, X0, Y0, X1, Y1, rr, z, true, o.Ff, 'finish');
          P.g1(sx, Y0 + lead, z, o.Ff, 'air');
        });
      }
    }
    P.retract();
    const area = o.L * o.W - (isOpen ? 0 : (4 - Math.PI) * Math.min(o.cornerR, o.L / 2, o.W / 2) ** 2);
    return finish(P, o, { ...info, volume: area * o.depth, bbox: [[Math.min(x0, 0) - R, Math.min(y0, 0) - R, -o.depth], [Math.max(x1, o.L) + R, Math.max(y1, o.W) + R, 0]], peakQ: lv.ap * Math.max(info.aeEff || o.D, 0) * o.F / 1000, slot: info.aeEff === 0 });
  }

  // ---------------- profile contouring ----------------
  function profile(o) {
    const P = Path(o); commonChecks(o, P);
    const R = o.D / 2, a = o.wallAllow, c = o.clear;
    const outside = o.side !== 'inside';
    const lv = levels(o.depth, o.ap);
    const rs = Math.max(0, o.radialStock);
    const st = rs > EPS ? steps(rs, Math.min(o.ae, o.D)) : { n: 1, ae: 0 };
    const nR = rs > EPS ? st.n : 1;
    const dists = rs > EPS ? st.p.map(p => a + rs - p) : [a];
    const lead = o.lead ?? R;
    const info = { levels: lv.n, apEff: lv.ap, passes: nR, aeEff: st.ae };
    if (o.shape === 'free') return profileFree(o, P, info, dists, lv);
    // closed shape: rounded rectangle [0,L]x[0,W] corner rc, or circle diameter Dc centred at (Dc/2, Dc/2)
    const loopAt = (d, z, f, cat) => {
      const s = outside ? (R + d) : -(R + d);
      if (o.shape === 'circle') {
        const rr = o.Dc / 2 + s; if (rr <= EPS) throw new Error('Tool does not fit inside the circle');
        const cx = o.Dc / 2, cy = o.Dc / 2;
        const px = cx, py = cy - rr, qx = px, qy = py + (outside ? -lead : Math.min(lead, rr));
        return { P0: [px, py], Q: [qx, qy], run: () => P.arc(px, py, z, cx, cy, !outside, f, cat, true) };
      }
      const X0 = -s, Y0 = -s, X1 = o.L + s, Y1 = o.W + s, r = Math.max(0, o.cornerR + s);
      if (X1 - X0 < -EPS || Y1 - Y0 < -EPS) throw new Error('Tool does not fit inside the profile');
      const rr = Math.min(r, (X1 - X0) / 2, (Y1 - Y0) / 2);
      const px = (X0 + X1) / 2, py = Y0, qy = py + (outside ? -lead : Math.min(lead, (Y1 - Y0) / 2));
      return { P0: [px, py], Q: [px, qy], run: () => {
        rrLoop(P, X0, Y0, X1, Y1, rr, z, !outside, f, cat, true);
      } };
    };
    if (!outside && o.shape !== 'circle' && o.cornerR < R - EPS) P.warn.push(`Inner corner radius ${o.cornerR} mm is smaller than the tool radius: material is left in the corners`);
    // inner rounded-rect loop CCW starting mid-bottom
    const innerRun = (d, z, f, cat) => {
      const s = -(R + d), X0 = -s, Y0 = -s, X1 = o.L + s, Y1 = o.W + s, r = Math.max(0, o.cornerR + s);
      const rr = Math.min(r, (X1 - X0) / 2, (Y1 - Y0) / 2);
      rrLoop(P, X0, Y0, X1, Y1, rr, z, true, f, cat, true);
    };
    const doPass = (d, z, f, cat, firstOfLevel, firstOverall) => {
      const L = loopAt(d, z, f, cat);
      const [qx, qy] = L.Q, [px, py] = L.P0;
      if (firstOverall) { P.g0(qx, qy, o.zs); P.g0(null, null, c); P.g1(null, null, z, o.Fp, 'air'); }
      else if (firstOfLevel) { P.g1(qx, qy, null, o.F, 'air'); P.g1(null, null, z, o.Fp, 'air'); }
      else P.g1(qx, qy, z, o.F, 'air');
      P.g1(px, py, z, f, 'air');
      if (o.shape === 'circle' || outside) L.run(); else innerRun(d, z, f, cat);
      P.g1(qx, qy, z, f, 'air');
    };
    let firstOverall = true;
    lv.z.forEach(z => { dists.forEach((d, j) => { doPass(d, z, o.F, 'rough', j === 0, firstOverall); firstOverall = false; }); });
    if (a > EPS && o.finishWalls) {
      const lf = levels(o.depth, o.apf || o.depth); info.finishLevels = lf.n;
      lf.z.forEach((z, k) => doPass(0, z, o.Ff, 'finish', true, false));
    }
    P.retract();
    const per = o.shape === 'circle' ? Math.PI * o.Dc : 2 * (o.L + o.W) - (8 - 2 * Math.PI) * o.cornerR;
    const ext = o.shape === 'circle' ? [o.Dc, o.Dc] : [o.L, o.W], m = (outside ? R + a + rs + lead : 0);
    return finish(P, o, { ...info, volume: per * rs * o.depth, bbox: [[-m, -m, -o.depth], [ext[0] + m, ext[1] + m, 0]], peakQ: lv.ap * Math.max(st.ae, 0) * o.F / 1000 });
  }
  // free contour: perimeter only, convex closed or open; lengths only (no preview)
  function profileFree(o, P, info, dists, lv) {
    const R = o.D / 2, lead = o.lead ?? R, outside = o.side !== 'inside';
    const len = d => o.closed ? Math.max(0, o.perimeter + (outside ? 1 : -1) * 2 * Math.PI * (R + d)) : o.perimeter;
    const add = (L, f, cat) => P.moves.push({ g: 1, len: L, f, cat, abstract: true });
    let first = true;
    const pass = (d, f, cat, firstOfLevel) => {
      if (first) { add(o.zs - o.clear, 0, 'rapid'); add(o.clear + lv.ap, o.Fp, 'air'); first = false; }
      else if (firstOfLevel) add(lv.ap, o.Fp, 'air');
      add(2 * lead, f, 'air'); add(len(d), f, cat);
      if (!o.closed) { // return to the start for the next pass: lift, rapid back, lower
        add(2 * o.clear, 0, 'rapid'); add(o.perimeter, 0, 'rapid');
      }
    };
    lv.z.forEach(() => dists.forEach((d, j) => pass(d, o.F, 'rough', j === 0)));
    if (o.wallAllow > EPS && o.finishWalls) { const lf = levels(o.depth, o.apf || o.depth); info.finishLevels = lf.n; for (let k = 0; k < lf.n; k++) pass(0, o.Ff, 'finish', true); }
    add(o.zs + o.depth, 0, 'rapid');
    P.notes.push(o.closed ? 'Offset length estimated as perimeter ± 2π(R + offset): exact for convex contours without sharp inner corners.' : 'Open contour: each pass returns to the start at rapid.');
    return finish(P, o, { ...info, volume: o.perimeter * Math.max(0, o.radialStock) * o.depth, noPreview: true, peakQ: lv.ap * (info.aeEff || 0) * o.F / 1000 });
  }

  // ---------------- groove / slot ----------------
  function groove(o) {
    const ends = o.ends || 'closed';
    if (o.W < o.D - EPS) throw new Error(`Groove width ${o.W} mm is smaller than the tool diameter ${o.D} mm`);
    const q = { ...o, cornerR: o.W / 2, bottom: o.bottom || 'soft', open: ends === 'closed' ? {} : ends === 'one' ? { xm: true } : { xm: true, xp: true } };
    if (o.W - o.D < 2 * (o.wallAllow || 0) - EPS) { q.wallAllow = Math.max(0, (o.W - o.D) / 2); }
    const r = pocket(q);
    if (q.wallAllow !== o.wallAllow && o.wallAllow > 0) r.warnings.push(`Wall allowance limited to ${q.wallAllow.toFixed(2)} mm by the groove width`);
    r.info.fullSlot = o.W - o.D < 0.01;
    if (r.info.fullSlot) r.info.strategy = 'single centre pass (full-width slot)';
    return r;
  }

  // ---------------- circular pocket ----------------
  function circPocket(o) {
    const P = Path(o); commonChecks(o, P);
    const R = o.D / 2, a = o.wallAllow, c = o.clear;
    const cx = o.Dp / 2, cy = o.Dp / 2;
    const rp = o.Dp / 2 - R - a;
    if (rp < -EPS) throw new Error(`Tool Ø${o.D} does not fit the Ø${o.Dp} pocket`);
    const hardBottom = o.bottom === 'hard', ab = hardBottom ? o.bottomAllow : 0;
    const depth = o.depth - ab;
    const info = {};
    if (o.strategy === 'helical') {
      if (rp > R + EPS) P.warn.push(`Helical interpolation leaves a central core: path radius ${rp.toFixed(2)} mm > tool radius ${R} mm. Use concentric passes, or pre-drill.`);
      const pitch = Math.min(o.ap, o.depth);
      const turns = Math.ceil(depth / pitch - 1e-9), pz = depth / turns;
      info.levels = turns; info.apEff = pz; info.strategy = 'helical interpolation'; info.passes = 1; info.aeEff = Math.max(0, rp);
      P.g0(cx + rp, cy, o.zs); P.g0(null, null, c); P.g1(null, null, 0, o.Fp, 'air');
      for (let k = 1; k <= turns; k++) P.arc(cx + rp, cy, -k * pz, cx, cy, true, o.F, 'rough', true);
      P.arc(cx + rp, cy, -depth, cx, cy, true, o.F, 'rough', true); // flat bottom turn
    } else {
      const lv = levels(depth, o.ap); info.levels = lv.n; info.apEff = lv.ap; info.strategy = 'concentric circles, outward';
      const st = steps(Math.max(rp, 0), Math.min(o.ae, o.D)); info.passes = st.n; info.aeEff = st.ae;
      P.g0(cx, cy, o.zs); P.g0(null, null, c);
      let ztop = 0;
      lv.z.forEach(z => {
        entry(P, o, cx, cy, ztop, z, { r: Math.max(0, Math.min(o.helixR, rp)), l: rp });
        for (let k = 1; k <= st.n; k++) { const r = st.p[k - 1]; P.g1(cx + r, cy, z, o.F, 'rough'); P.arc(cx + r, cy, z, cx, cy, true, o.F, 'rough', true); }
        P.g1(cx, cy, z, o.F, 'air'); ztop = z;
      });
    }
    if (hardBottom && ab > EPS && o.finishBottom) {
      const st = steps(Math.max(rp, 0), Math.min(o.ae, o.D)); P.g1(cx, cy, null, o.F, 'air'); P.g1(null, null, -o.depth, o.Fp, 'entry');
      for (let k = 1; k <= st.n; k++) { const r = st.p[k - 1]; P.g1(cx + r, cy, -o.depth, o.Ff, 'finish'); P.arc(cx + r, cy, -o.depth, cx, cy, true, o.Ff, 'finish', true); }
    }
    if (a > EPS && o.finishWalls) {
      const lf = levels(o.depth, o.apf || o.depth); info.finishLevels = lf.n; const rf = o.Dp / 2 - R;
      P.g1(cx, cy, null, o.F, 'air');
      lf.z.forEach(z => { P.g1(cx, cy, z, o.Fp, 'air'); P.g1(cx + rf, cy, z, o.Ff, 'air'); P.arc(cx + rf, cy, z, cx, cy, true, o.Ff, 'finish', true); P.g1(cx, cy, z, o.Ff, 'air'); });
    }
    P.retract();
    return finish(P, o, { ...info, volume: Math.PI * o.Dp * o.Dp / 4 * o.depth, bbox: [[0, 0, -o.depth], [o.Dp, o.Dp, 0]], peakQ: (info.apEff || 0) * Math.min(o.D, info.aeEff || o.D) * o.F / 1000 });
  }

  // ---------------- drilling ----------------
  function drilling(o) {
    const P = Path(o);
    if (!(o.d > 0)) throw new Error('Hole diameter must be positive');
    const c = o.clear, tip = o.cycle === 'tap' || o.cycle === 'ream' || o.cycle === 'bore' ? 0 : (o.d / 2) / Math.tan((o.pointAngle || 118) * Math.PI / 360);
    const zEnd = -(o.depth + (o.toShoulder && tip ? tip : 0));
    const vf = o.cycle === 'tap' ? o.pitch * o.S : (o.feedMode === 'rev' ? o.fn * o.S : o.F);
    if (!(vf > 0)) throw new Error('Feed must be positive');
    const n = Math.max(1, Math.round(o.n)), cols = Math.max(1, Math.round(o.cols || n));
    const holes = Array.from({ length: n }, (_, k) => [(k % cols) * o.pitchX, Math.floor(k / cols) * (o.pitchY || o.pitchX)]);
    const q = o.peck > 0 ? o.peck : Infinity, back = o.backoff ?? 0.5;
    holes.forEach(([x, y], k) => {
      if (k === 0) { P.g0(x, y, o.zs); P.g0(null, null, c); }
      else { if (o.retract === 'safe') P.g0(null, null, o.zs); P.g0(x, y); P.g0(null, null, c); }
      if (o.cycle === 'peck' || o.cycle === 'chipbreak') {
        let zc = 0; let first = true;
        while (zc - zEnd > EPS) {
          const zn = Math.max(zEnd, zc - q);
          if (!first) { if (o.cycle === 'peck') P.g0(null, null, zc + back); }
          P.g1(null, null, zn, vf, 'rough'); first = false;
          zc = zn;
          if (zc - zEnd > EPS) { if (o.cycle === 'peck') P.g0(null, null, c); else P.g0(null, null, zc + back); }
        }
      } else P.g1(null, null, zEnd, vf, 'rough');
      if (o.dwell > 0) P.dwell(o.dwell);
      if (o.cycle === 'tap' || o.cycle === 'ream' || o.cycle === 'bore') P.g1(null, null, c, vf * (o.cycle === 'tap' ? (o.tapOut || 1) : 1), 'rough');
      else P.g0(null, null, c);
    });
    P.retract();
    if (o.cycle === 'tap') P.notes.push('Tapping: feed = pitch × S in and out; spindle reversal time is not included.');
    const xs = holes.map(h => h[0]), ys = holes.map(h => h[1]);
    return finish(P, { ...o, D: o.d, z: 0, F: vf }, { holes: n, tip, zEnd, vf, fn: vf / o.S, volume: n * Math.PI * o.d * o.d / 4 * o.depth, bbox: [[Math.min(...xs) - o.d, Math.min(...ys) - o.d, zEnd], [Math.max(...xs) + o.d, Math.max(...ys) + o.d, 0]] });
  }

  // ---------------- totals + G-code ----------------
  function finish(P, o, info) {
    const by = {}; Object.keys(CATS).forEach(k => by[k] = { len: 0, t: 0 });
    let T = 0;
    for (const m of P.moves) {
      const t = m.dwell ? m.dwell / 60 : (m.f > 0 ? m.len / m.f : m.len / P.rapid);
      m.t = t; by[m.cat].len += m.len; by[m.cat].t += t; T += t;
    }
    const toolChange = (o.toolChange || 0) / 60;
    if (toolChange) { by.rapid.t += toolChange; T += toolChange; }
    const cutT = by.rough.t + by.finish.t + by.entry.t;
    const vc = o.S > 0 ? Math.PI * o.D * o.S / 1000 : NaN, fz = o.S > 0 && o.z > 0 ? o.F / (o.S * o.z) : NaN;
    return { moves: P.moves, by, total: T, warnings: P.warn, notes: P.notes, info: { ...info, vc, fz, mrr: info.volume && cutT ? info.volume / 1000 / cutT : NaN, toolChange: o.toolChange || 0 } };
  }
  const f3 = v => { const s = (Math.round(v * 1000) / 1000).toFixed(3).replace(/\.?0+$/, ''); return s === '-0' ? '0' : s; };
  function gcode(res, o, opt = {}) {
    if (res.info.noPreview) return null;
    const dx = opt.dx || 0, dy = opt.dy || 0, T = opt.tool || 1;
    const out = [];
    if (!opt.noHeader) out.push('%', 'O0001', '(NC TOOLPATH STUDIO - FEATURE TIME ESTIMATE)', '(FOR TIME ESTIMATION AND VISUALISATION ONLY - NOT VERIFIED FOR MACHINING)', 'G21 G90 G17 G40 G49 G80');
    out.push(`(${opt.title || 'FEATURE'})`, `T${T} M6`, `(TOOL D=${f3(o.D || o.d)} Z=${o.z || '-'})`, `S${Math.round(o.S)} M3`);
    let lastF = null, lastG = null;
    for (const m of res.moves) {
      if (m.dwell) { out.push(`G4 X${f3(m.dwell)}`); continue; }
      let s = '';
      const g = m.g;
      if (g !== lastG) s += `G${g} `;
      s += `X${f3(m.x + dx)} Y${f3(m.y + dy)} Z${f3(m.z)}`;
      if (g >= 2) s += ` I${f3(m.i)} J${f3(m.j)}`;
      if (g > 0 && m.f !== lastF) { s += ` F${Math.round(m.f * 10) / 10}`; lastF = m.f; }
      lastG = g; out.push(s.trim());
    }
    if (!opt.noFooter) out.push('M5', 'M30', '%');
    return out.join('\n');
  }

  // ---------------- feature catalogue (for the UI) ----------------
  const KINDS = {
    facing: { name: 'Facing', fn: facing },
    pocket: { name: 'Closed pocket', fn: pocket },
    open: { name: 'Open pocket', fn: pocket },
    profile: { name: 'Profile contouring', fn: profile },
    groove: { name: 'Groove / slot', fn: groove },
    circ: { name: 'Circular pocket', fn: circPocket },
    drill: { name: 'Drilling', fn: drilling },
  };
  function run(kind, o) { AEMODE = o.aeMode === 'max' ? 'max' : 'equal'; return KINDS[kind].fn(o); }
  return { run, gcode, KINDS, CATS };
})();
if (typeof module !== 'undefined') module.exports = FEAT;
