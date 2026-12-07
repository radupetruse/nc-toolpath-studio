// ===== FEATURE TIME panel (UI for FEAT) =====
(() => {
  const { load, toast, fmtT, fmtN, esc } = window.APPX;
  const N = (k, label, unit, def, opt = {}) => ({ k, label, unit, def, t: 'num', ...opt });
  const SEL = (k, label, opts, def, opt = {}) => ({ k, label, opts, def, t: 'sel', ...opt });
  const CHK = (k, label, def, opt = {}) => ({ k, label, def, t: 'chk', ...opt });
  const isHelix = o => o.entry === 'helix', isRampish = o => o.entry === 'helix' || o.entry === 'ramp';
  const ENTRY = SEL('entry', 'Entry', [['helix', 'Helix'], ['ramp', 'Zig-zag ramp'], ['plunge', 'Plunge'], ['predrilled', 'Pre-drilled hole']], 'helix');
  const ENTRY_G = SEL('entry', 'Entry', [['ramp', 'Zig-zag ramp'], ['helix', 'Helix'], ['plunge', 'Plunge'], ['predrilled', 'Pre-drilled hole']], 'ramp', { show: o => o.ends === 'closed' });
  const HELIX = N('helixR', 'Helix radius (tool centre)', 'mm', 3, { show: isHelix, step: 0.5 });
  const RAMP = N('rampAngle', 'Ramp / helix angle', '°', 3, { show: isRampish, step: 0.5 });
  const AEMODE = SEL('aeMode', 'Stepover distribution', [['equal', 'Equal steps'], ['max', 'Max ae, remainder last']], 'equal');
  const FINW = [N('wallAllow', 'Wall finishing allowance', 'mm', 0, { step: 0.1 }), CHK('finishWalls', 'Finish walls', true, { show: o => o.wallAllow > 0 }), N('apf', 'Finishing ap max', 'mm', 20, { show: o => o.wallAllow > 0 && o.finishWalls })];
  const BOTTOM = [SEL('bottom', 'Bottom', [['soft', 'Soft: machined to depth'], ['hard', 'Hard: allowance + finishing']], 'soft'), N('bottomAllow', 'Bottom allowance', 'mm', 0.2, { show: o => o.bottom === 'hard', step: 0.1 }), CHK('finishBottom', 'Finish bottom', true, { show: o => o.bottom === 'hard' })];
  const MILL_CUT = [N('S', 'Spindle speed S', 'rpm', 6000, { link: 1 }), N('vc', 'Cutting speed vc', 'm/min', 0, { link: 1, step: 1 }), N('F', 'Feed F', 'mm/min', 1000, { link: 1 }), N('fz', 'Feed per tooth fz', 'mm', 0, { link: 1, step: 0.005 }), N('Fp', 'Entry / plunge feed', 'mm/min', 400), N('Ff', 'Finishing feed', 'mm/min', 800)];
  const TOOL = [N('D', 'Tool diameter D', 'mm', 10, { link: 1, step: 0.5 }), N('z', 'Teeth z', '', 3, { link: 1, step: 1 })];
  const MACHINE = [N('rapid', 'Rapid rate', 'mm/min', 10000), N('zs', 'Safety plane Z', 'mm', 20), N('clear', 'Approach clearance', 'mm', 2, { step: 0.5 }), N('toolChange', 'Tool change time', 's', 0, { step: 1 })];

  const SPEC = {
    facing: { g: [N('L', 'Length (X)', 'mm', 150), N('W', 'Width (Y)', 'mm', 100), N('depth', 'Depth to remove', 'mm', 2, { step: 0.1 })],
      tool: TOOL, toolDef: { D: 50, z: 5, S: 1600, F: 1200, ap: 2, ae: 35 },
      s: [SEL('strategy', 'Strategy', [['zigzag', 'Zig-zag'], ['oneway', 'One-way'], ['offset', 'Contour-parallel (inward)']], 'zigzag'), N('ap', 'Depth of cut ap max', 'mm', 2, { step: 0.1 }), N('ae', 'Stepover ae max', 'mm', 35), AEMODE, N('overrun', 'Tool centre beyond edge', 'mm', NaN, { ph: 'auto: D/2 + clearance', step: 1 })] },
    pocket: { g: [N('L', 'Length (X)', 'mm', 80), N('W', 'Width (Y)', 'mm', 50), N('depth', 'Depth', 'mm', 10, { step: 0.5 }), N('cornerR', 'Corner radius', 'mm', 6, { step: 0.5 }), ...BOTTOM],
      tool: TOOL, toolDef: { D: 10, z: 3, S: 8000, F: 1500, ap: 5, ae: 5 },
      s: [SEL('strategy', 'Strategy', [['offset', 'Contour-parallel (outward)'], ['zigzag', 'Zig-zag + contour']], 'offset'), N('ap', 'Depth of cut ap max', 'mm', 5, { step: 0.5 }), N('ae', 'Stepover ae max', 'mm', 5, { step: 0.5 }), AEMODE, ENTRY, HELIX, RAMP, CHK('cleanup', 'Contour pass after zig-zag', true, { show: o => o.strategy !== 'offset' }), ...FINW] },
    open: { g: [N('L', 'Length (X)', 'mm', 80), N('W', 'Width (Y)', 'mm', 50), N('depth', 'Depth', 'mm', 10, { step: 0.5 }), { k: 'open', t: 'sides', label: 'Open sides', def: { xm: true } }, ...BOTTOM],
      tool: TOOL, toolDef: { D: 10, z: 3, S: 8000, F: 1500, ap: 5, ae: 5 },
      s: [SEL('strategy', 'Strategy', [['zigzag', 'Zig-zag from the open side'], ['oneway', 'One-way from the open side']], 'zigzag'), N('ap', 'Depth of cut ap max', 'mm', 5, { step: 0.5 }), N('ae', 'Stepover ae max', 'mm', 5, { step: 0.5 }), AEMODE, CHK('cleanup', 'Contour pass along the walls', true), ...FINW] },
    profile: { g: [SEL('shape', 'Profile', [['rect', 'Rectangle'], ['circle', 'Circle'], ['free', 'Any contour (perimeter only)']], 'rect'), SEL('side', 'Machined side', [['outside', 'Outside (boss)'], ['inside', 'Inside (wall of an opening)']], 'outside'),
      N('L', 'Length (X)', 'mm', 80, { show: o => o.shape === 'rect' }), N('W', 'Width (Y)', 'mm', 50, { show: o => o.shape === 'rect' }), N('cornerR', 'Corner radius', 'mm', 5, { show: o => o.shape === 'rect', step: 0.5 }),
      N('Dc', 'Diameter', 'mm', 60, { show: o => o.shape === 'circle' }), N('perimeter', 'Contour length', 'mm', 300, { show: o => o.shape === 'free' }), CHK('closed', 'Closed contour', true, { show: o => o.shape === 'free' }),
      N('depth', 'Depth', 'mm', 10, { step: 0.5 }), N('radialStock', 'Radial stock to remove', 'mm', 3, { step: 0.5 })],
      tool: TOOL, toolDef: { D: 10, z: 3, S: 8000, F: 1500, ap: 10, ae: 3 },
      s: [N('ap', 'Depth of cut ap max', 'mm', 10, { step: 0.5 }), N('ae', 'Radial step ae max', 'mm', 3, { step: 0.5 }), AEMODE, N('lead', 'Lead-in / lead-out length', 'mm', 5, { step: 0.5 }), ...FINW] },
    groove: { g: [N('L', 'Length (X), overall', 'mm', 60), N('W', 'Width', 'mm', 10, { step: 0.5 }), N('depth', 'Depth', 'mm', 6, { step: 0.5 }), SEL('ends', 'Ends', [['closed', 'Closed (both ends)'], ['one', 'Open at one end'], ['both', 'Open at both ends (through)']], 'closed'), ...BOTTOM],
      tool: TOOL, toolDef: { D: 10, z: 3, S: 8000, F: 1000, ap: 2, ae: 5 },
      s: [SEL('strategy', 'Strategy (wider than tool)', [['offset', 'Contour-parallel'], ['zigzag', 'Zig-zag + contour']], 'offset', { show: o => o.ends === 'closed' }), N('ap', 'Depth of cut ap max', 'mm', 2, { step: 0.5 }), N('ae', 'Stepover ae max', 'mm', 5, { step: 0.5 }), AEMODE, ENTRY_G, { ...HELIX, show: o => o.ends === 'closed' && isHelix(o) }, { ...RAMP, show: o => o.ends === 'closed' && isRampish(o) }, ...FINW] },
    circ: { g: [N('Dp', 'Pocket diameter', 'mm', 40), N('depth', 'Depth', 'mm', 10, { step: 0.5 }), ...BOTTOM],
      tool: TOOL, toolDef: { D: 16, z: 3, S: 5000, F: 1200, ap: 2, ae: 8 },
      s: [SEL('strategy', 'Strategy', [['helical', 'Helical interpolation'], ['concentric', 'Concentric circles']], 'concentric'), N('ap', 'Depth of cut / helix pitch', 'mm', 2, { step: 0.5 }), N('ae', 'Stepover ae max', 'mm', 8, { step: 0.5, show: o => o.strategy === 'concentric' }), { ...AEMODE, show: o => o.strategy === 'concentric' },
        { ...ENTRY, show: o => o.strategy === 'concentric' }, { ...HELIX, show: o => o.strategy === 'concentric' && isHelix(o) }, { ...RAMP, show: o => o.strategy === 'concentric' && isRampish(o) }, ...FINW] },
    drill: { g: [N('d', 'Hole diameter', 'mm', 8.5, { link: 1, step: 0.1 }), N('depth', 'Hole depth', 'mm', 20, { step: 0.5 }), CHK('toShoulder', 'Depth is to the full diameter (add drill tip)', true, { show: o => !['tap', 'ream', 'bore'].includes(o.cycle) }), N('pointAngle', 'Drill point angle', '°', 140, { show: o => !['tap', 'ream', 'bore'].includes(o.cycle) }),
      N('n', 'Number of holes', '', 4, { step: 1 }), N('cols', 'Holes per row', '', 4, { step: 1 }), N('pitchX', 'Pitch X', 'mm', 30), N('pitchY', 'Pitch Y', 'mm', 30, { show: o => o.n > o.cols })],
      tool: [], toolDef: {},
      cut: [SEL('cycle', 'Cycle', [['drill', 'Drilling (G81)'], ['peck', 'Peck drilling, full retract (G83)'], ['chipbreak', 'Chip breaking (G73)'], ['tap', 'Tapping (G84)'], ['ream', 'Reaming / boring, feed out (G85)']], 'drill'),
        N('S', 'Spindle speed S', 'rpm', 3000, { link: 1 }), N('vc', 'Cutting speed vc', 'm/min', 0, { link: 1, step: 1 }),
        N('fn', 'Feed per revolution f', 'mm/rev', 0.15, { step: 0.01, show: o => o.cycle !== 'tap' }), N('pitch', 'Thread pitch', 'mm', 1.25, { step: 0.05, show: o => o.cycle === 'tap' }),
        N('peck', 'Peck depth q', 'mm', 5, { step: 0.5, show: o => o.cycle === 'peck' || o.cycle === 'chipbreak' }), N('backoff', 'Peck clearance / chip-break retract', 'mm', 0.5, { step: 0.1, show: o => o.cycle === 'peck' || o.cycle === 'chipbreak' }),
        N('dwell', 'Dwell at bottom', 's', 0, { step: 0.1 }), SEL('retract', 'Between holes', [['r', 'Stay at the R plane'], ['safe', 'Retract to the safety plane']], 'r')],
      s: [] },
  };
  const KIND_ORDER = ['facing', 'pocket', 'open', 'profile', 'groove', 'circ', 'drill'];
  const HELP = {
    facing: 'Face milling of a rectangular area. The tool runs past the part edges.',
    pocket: 'Rectangular pocket closed on all sides, entered by helix, ramp or plunge.',
    open: 'Rectangular pocket with one or more open (soft) sides: the tool enters from outside at depth.',
    profile: 'Contouring an outer (boss) or inner wall in one or more radial passes.',
    groove: 'Straight slot or groove. A slot as wide as the tool is cut in one centre pass per level.',
    circ: 'Round pocket by helical interpolation or concentric circles.',
    drill: 'Hole pattern with drilling, peck, tapping or reaming cycles.',
  };

  // ---------- state ----------
  const store = { get(k, d) { try { const v = localStorage.getItem('ncts.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem('ncts.' + k, JSON.stringify(v)); } catch (e) { } } };
  let kind = store.get('fxKind', 'pocket');
  const vals = store.get('fxVals', {});
  let job = store.get('fxJob', []);
  let last = null;
  const fieldsOf = kd => { const s = SPEC[kd]; return [...s.g, ...(kd === 'drill' ? [] : s.tool), ...(kd === 'drill' ? s.cut : MILL_CUT), ...s.s, ...MACHINE]; };
  function defaults(kd) {
    const o = {}; fieldsOf(kd).forEach(f => { o[f.k] = typeof f.def === 'object' && f.def ? { ...f.def } : f.def; });
    Object.assign(o, SPEC[kd].toolDef || {});
    if (kd !== 'drill') { o.Fp = Math.round(o.F * 0.4); o.Ff = Math.round(o.F * 0.8); }
    o.rapid = window.APPX.rapid() || 10000;
    linkCut(o, kd, 'S');
    return o;
  }
  const cur = () => (vals[kind] = vals[kind] || defaults(kind));

  // keep S / vc and F / fz consistent
  function linkCut(o, kd, key) {
    const D = kd === 'drill' ? o.d : o.D;
    if (key === 'vc') o.S = Math.round(o.vc * 1000 / (Math.PI * D));
    else o.vc = +(Math.PI * D * o.S / 1000).toFixed(1);
    if (kd === 'drill') return;
    if (key === 'fz' || key === 'vc') o.F = Math.round(o.fz * o.z * o.S);
    else o.fz = +(o.F / (o.S * o.z)).toFixed(4);
    if (key === 'vc') o.fz = +(o.F / (o.S * o.z)).toFixed(4);
  }

  // ---------- DOM ----------
  const root = document.createElement('div'); root.className = 'fx'; root.id = 'fx'; root.hidden = true;
  root.innerHTML = `<div class="fxwin" role="dialog" aria-label="Add milling job">
    <div class="fxhead"><b>Add milling job</b><span class="fxsub">machining time from feature geometry, tool and cutting data</span><div class="grow"></div><button id="fxClose" title="Close (Esc)">Close</button></div>
    <div class="fxbody">
      <nav class="fxkinds" id="fxKinds"></nav>
      <div class="fxform" id="fxForm"></div>
      <div class="fxres"><div id="fxOut"></div>
        <div class="acts"><button class="pri" id="fxShow">Show toolpath</button><button id="fxAdd">Add to job</button></div>
        <div class="fxjob"><h3>Job <small id="fxJobT"></small></h3><table class="tt2"><tbody id="fxJob"></tbody></table>
        <div class="acts"><button id="fxJobShow">Show job</button><button id="fxJobCopy">Copy table</button><button id="fxJobClear">Clear</button></div></div>
      </div>
    </div></div>`;
  document.body.appendChild(root);
  const q = id => document.getElementById(id);
  const fmtS = min => { if (!isFinite(min)) return '–'; const s = min * 60; return s < 60 ? s.toFixed(1) + ' s' : fmtT(min); };

  function renderKinds() {
    q('fxKinds').innerHTML = KIND_ORDER.map(k => `<button data-k="${k}" class="${k === kind ? 'on' : ''}">${FEAT.KINDS[k].name}</button>`).join('');
  }
  function fieldHTML(f, o) {
    const id = 'fx_' + f.k;
    if (f.t === 'sel') return `<div><label for="${id}">${f.label}</label><select id="${id}" data-k="${f.k}">${f.opts.map(([v, t]) => `<option value="${v}" ${o[f.k] === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>`;
    if (f.t === 'chk') return `<div class="full chk"><label><input type="checkbox" id="${id}" data-k="${f.k}" ${o[f.k] ? 'checked' : ''}> ${f.label}</label></div>`;
    if (f.t === 'sides') { const s = o.open || {}; return `<div class="full"><label>${f.label}</label><div class="sides">${[['xm', 'X−'], ['xp', 'X+'], ['ym', 'Y−'], ['yp', 'Y+']].map(([k, t]) => `<label><input type="checkbox" data-side="${k}" ${s[k] ? 'checked' : ''}> ${t}</label>`).join('')}</div></div>`; }
    const v = o[f.k]; return `<div><label for="${id}">${f.label}${f.unit ? ` <span class="u">${f.unit}</span>` : ''}</label><input type="number" id="${id}" data-k="${f.k}" step="${f.step || 'any'}" value="${isFinite(v) ? v : ''}" ${f.ph ? `placeholder="${f.ph}"` : ''}></div>`;
  }
  function renderForm() {
    const o = cur(), S = SPEC[kind];
    const sec = (title, list) => { const vis = list.filter(f => !f.show || f.show(o)); return vis.length ? `<h3>${title}</h3><div class="form">${vis.map(f => fieldHTML(f, o)).join('')}</div>` : ''; };
    q('fxForm').innerHTML = `<p class="fxhelp">${HELP[kind]}</p>` + sec('Geometry', S.g) + (kind === 'drill' ? sec('Cycle and cutting data', S.cut) : sec('Tool', S.tool) + sec('Cutting data', MILL_CUT)) + sec('Strategy', S.s) + `<details><summary>Machine and clearances</summary><div class="form">${MACHINE.map(f => fieldHTML(f, o)).join('')}</div></details>`;
  }
  function params() {
    const o = { ...cur() };
    if (!isFinite(o.overrun)) delete o.overrun;
    if (kind === 'drill') { o.feedMode = 'rev'; o.D = o.d; }
    if (kind === 'pocket') o.open = {};
    return o;
  }
  function compute() {
    const o = params();
    try { last = { o, r: FEAT.run(kind, o) }; }
    catch (e) { last = null; q('fxOut').innerHTML = `<div class="fxerr">${esc(e.message)}</div>`; q('fxShow').disabled = q('fxAdd').disabled = true; return; }
    const { r } = last, I = r.info;
    q('fxShow').disabled = !!I.noPreview; q('fxAdd').disabled = false;
    const cats = Object.entries(r.by).filter(([, v]) => v.t > 0);
    const cutLen = r.by.rough.len + r.by.finish.len + r.by.entry.len;
    const row = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`;
    const kv = [];
    if (kind === 'drill') {
      kv.push(row('Holes', I.holes), row('Feed vf', fmtN(I.vf, 0) + ' mm/min'), row('Feed per rev f', fmtN(I.fn, 3) + ' mm'), row('Cutting speed vc', fmtN(I.vc, 1) + ' m/min'), row('Drill tip length', fmtN(I.tip, 2) + ' mm'), row('Bottom Z', fmtN(I.zEnd, 3) + ' mm'));
    } else {
      kv.push(row('Strategy', I.strategy || (kind === 'profile' ? 'radial passes' : '–')));
      kv.push(row('Axial levels × ap', `${I.levels} × ${fmtN(I.apEff, 2)} mm`));
      if (I.passes) kv.push(row(kind === 'profile' ? 'Radial passes × ae' : 'Passes per level × ae', `${I.passes} × ${fmtN(I.aeEff, 2)} mm` + (I.aeLast && Math.abs(I.aeLast - I.aeEff) > 0.01 ? ` (last ${fmtN(I.aeLast, 2)})` : '')));
      if (I.finishLevels) kv.push(row('Finishing levels', I.finishLevels));
      kv.push(row('Cutting speed vc', fmtN(I.vc, 0) + ' m/min'), row('Feed per tooth fz', fmtN(I.fz, 3) + ' mm'));
      if (I.peakQ > 0) kv.push(row('Peak removal rate Q', fmtN(I.peakQ, 1) + ' cm³/min'));
    }
    kv.push(row('Cutting path', fmtN(cutLen, 1) + ' mm'));
    if (I.volume > 0) kv.push(row('Material removed', fmtN(I.volume / 1000, 1) + ' cm³'), row('Average removal rate', fmtN(I.mrr, 1) + ' cm³/min'));
    if (I.toolChange) kv.push(row('Tool change (included)', I.toolChange + ' s'));
    const mx = Math.max(...cats.map(([, v]) => v.t));
    q('fxOut').innerHTML = `<div class="big">${fmtT(r.total)}</div><div class="fxsub2">${fmtN(r.total * 60, 1)} s nominal · ${FEAT.KINDS[kind].name}</div>
      <table class="fxcat">${cats.map(([k, v]) => `<tr><td>${FEAT.CATS[k]}</td><td class="bar"><i class="c-${k}" style="width:${(100 * v.t / mx).toFixed(1)}%"></i></td><td class="num">${fmtS(v.t)}</td><td class="num mut">${fmtN(v.len, 0)} mm</td></tr>`).join('')}</table>
      <dl class="kv">${kv.join('')}</dl>
      ${r.warnings.length ? `<ul class="fxw">${r.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
      <p class="msg">${r.notes.map(esc).join(' ')} Nominal time: path length ÷ programmed feed, rapids at the rapid rate; acceleration, look-ahead and spindle ramps are not included.</p>`;
  }
  let tmr = 0;
  const later = () => { clearTimeout(tmr); tmr = setTimeout(() => { store.set('fxVals', vals); compute(); }, 120); };

  // ---------- events ----------
  q('fxKinds').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; kind = b.dataset.k; store.set('fxKind', kind); renderKinds(); renderForm(); compute(); });
  q('fxForm').addEventListener('input', e => {
    const el = e.target, o = cur();
    if (el.dataset.side) { o.open = o.open || {}; o.open[el.dataset.side] = el.checked; later(); return; }
    const k = el.dataset.k; if (!k) return;
    const f = fieldsOf(kind).find(x => x.k === k);
    if (f.t === 'chk') o[k] = el.checked; else if (f.t === 'sel') o[k] = el.value; else o[k] = el.value === '' ? NaN : parseFloat(el.value);
    if (f.link && isFinite(o[k])) {
      linkCut(o, kind, k);
      ['S', 'vc', 'F', 'fz'].forEach(x => { const inp = q('fx_' + x); if (inp && x !== k) inp.value = o[x]; });
    }
    if (f.t === 'sel' || f.t === 'chk' || k === 'wallAllow' || k === 'n' || k === 'cols') { const ae = document.activeElement && document.activeElement.id; renderForm(); const a = ae && q(ae); if (a) { a.focus(); } }
    later();
  });
  q('fxClose').addEventListener('click', close);
  root.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  function open() { root.hidden = false; renderKinds(); renderForm(); compute(); renderJob(); q('fxClose').focus(); }
  function close() { root.hidden = true; }

  function toolNo(o, list) { const key = (o.D || o.d) + '/' + (o.z || 0); const keys = [...new Set(list.map(j => (j.o.D || j.o.d) + '/' + (j.o.z || 0)))]; return keys.indexOf(key) + 1 || 1; }
  q('fxShow').addEventListener('click', () => {
    if (!last) return;
    const name = FEAT.KINDS[kind].name;
    const g = FEAT.gcode(last.r, last.o, { title: name.toUpperCase(), tool: 1 });
    close(); load(g, name.replace(/\W+/g, '_') + '_feature.nc', 'iso');
    toast(`${name}: ${fmtT(last.r.total)} nominal. The program is generated for visualisation only.`);
  });
  q('fxAdd').addEventListener('click', () => {
    if (!last) return;
    const o = last.o, d = describe(kind, o);
    job.push({ kind, o, t: last.r.total, name: FEAT.KINDS[kind].name, d });
    store.set('fxJob', job); renderJob(); toast('Added to job');
  });
  function describe(kd, o) {
    const n = v => fmtN(v, 2);
    switch (kd) {
      case 'facing': return `${n(o.L)}×${n(o.W)}, ${n(o.depth)} deep`;
      case 'pocket': case 'open': return `${n(o.L)}×${n(o.W)}×${n(o.depth)}` + (kd === 'open' ? ` open ${Object.keys(o.open || {}).filter(k => o.open[k]).map(k => ({ xm: 'X−', xp: 'X+', ym: 'Y−', yp: 'Y+' })[k]).join(' ')}` : '');
      case 'profile': return (o.shape === 'circle' ? `Ø${n(o.Dc)}` : o.shape === 'free' ? `L=${n(o.perimeter)}` : `${n(o.L)}×${n(o.W)}`) + ` ${o.side}, ${n(o.depth)} deep`;
      case 'groove': return `${n(o.L)}×${n(o.W)}×${n(o.depth)}, ${o.ends === 'closed' ? 'closed' : 'open'}`;
      case 'circ': return `Ø${n(o.Dp)}×${n(o.depth)}`;
      case 'drill': return `${o.n}× Ø${n(o.d)}×${n(o.depth)} ${o.cycle}`;
    }
    return '';
  }
  function renderJob() {
    const tot = job.reduce((s, j) => s + j.t, 0);
    q('fxJobT').textContent = job.length ? `${job.length} feature${job.length > 1 ? 's' : ''} · ${fmtT(tot)}` : 'empty';
    q('fxJob').innerHTML = job.map((j, i) => `<tr><td>${esc(j.name)}<span class="nm">${esc(j.d)} · Ø${fmtN(j.o.D || j.o.d, 2)}</span></td><td class="num">${fmtS(j.t)}</td><td class="num"><button data-del="${i}" title="Remove">✕</button></td></tr>`).join('') + (job.length ? `<tr class="tot"><td>Total</td><td class="num">${fmtT(tot)}</td><td></td></tr>` : '');
    ['fxJobShow', 'fxJobCopy', 'fxJobClear'].forEach(id => q(id).disabled = !job.length);
  }
  q('fxJob').addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (!b) return; job.splice(+b.dataset.del, 1); store.set('fxJob', job); renderJob(); });
  q('fxJobClear').addEventListener('click', () => { job = []; store.set('fxJob', job); renderJob(); });
  q('fxJobCopy').addEventListener('click', async () => {
    const lines = ['Feature\tDescription\tTool D (mm)\tTime (s)', ...job.map(j => `${j.name}\t${j.d}\t${j.o.D || j.o.d}\t${(j.t * 60).toFixed(1)}`), `Total\t\t\t${(job.reduce((s, j) => s + j.t, 0) * 60).toFixed(1)}`];
    try { await navigator.clipboard.writeText(lines.join('\n')); toast('Job table copied (paste into Excel)'); } catch (e) { toast('Copy is not available here'); }
  });
  q('fxJobShow').addEventListener('click', () => {
    const parts = []; let dx = 0, skipped = 0;
    job.forEach((j, i) => {
      const r = FEAT.run(j.kind, j.o); if (r.info.noPreview) { skipped++; return; }
      const b = r.info.bbox || [[0, 0, 0], [0, 0, 0]];
      const g = FEAT.gcode(r, j.o, { title: `${i + 1} ${j.name.toUpperCase()}`, tool: toolNo(j.o, job), dx: dx - b[0][0], noHeader: parts.length > 0, noFooter: true });
      parts.push(g); dx += (b[1][0] - b[0][0]) + 20;
    });
    if (!parts.length) { toast('No feature in the job has a toolpath preview'); return; }
    parts.push('M5', 'M30', '%');
    close(); load(parts.join('\n'), 'Feature_job.nc', 'iso');
    toast(`Job: ${fmtT(job.reduce((s, j) => s + j.t, 0))} nominal` + (skipped ? ` (${skipped} feature without preview not shown)` : '') + '. Features are placed side by side along X.');
  });
  const btn = document.createElement('button'); btn.id = 'bFeat'; btn.textContent = 'Add milling job'; btn.title = 'Machining time for a pocket, face, profile, groove or hole pattern';
  document.getElementById('bCopy').after(btn); btn.addEventListener('click', open);
  window.FEATUI = { open, compute: () => last };
})();
