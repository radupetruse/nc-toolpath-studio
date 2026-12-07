{
'use strict';
const $ = id => document.getElementById(id);
const LH = 20;
const ta = $('code'), hlEl = $('hl'), gutIn = $('gutIn'), bandsEl = $('bands');
const vp = $('vp'), cvU = $('under'), cvG = $('gl'), cvO = $('over');
const ctxU = cvU.getContext('2d'), ctxO = cvO.getContext('2d');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------- state ----------------
let R = null, fileName = 'PLATE_FANUC.nc', dialectPick = 'auto', arcPick = 'auto', mode = 'feed';
let showRapids = true, showGrid = true, showStock = true;
let selLine = -1, selA = -1, selB = -1, hoverSeg = -1, isoKey = null;
let rapidRate = 10000, stockTop = 0;
let segTime = new Float32Array(0), cum = new Float64Array(1), total = 0;
let segKey = [], groups = [], keyColor = new Map();
let undoStack = [], textDirty = false, parseTimer = 0;
let linesCache = null, startsCache = null;
let play = { on: false, t: 0, full: true, speed: 50, last: 0 };
const toolOverride = new Map(); // label -> {dia, flutes}

function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); }
const fmtT = min => { if (!isFinite(min)) return '–'; const s = Math.round(min * 60); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`; };
const fmtN = (v, d = 1) => !isFinite(v) ? '–' : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : (+v.toFixed(d)).toString();
const U = () => (R && R.units === 'in') ? 'in' : 'mm';

// ---------------- editor ----------------
function lines() { if (!linesCache) linesCache = ta.value.split('\n'); return linesCache; }
function starts() {
  if (!startsCache) { const v = ta.value, a = [0]; for (let i = 0; i < v.length; i++) if (v.charCodeAt(i) === 10) a.push(i + 1); startsCache = a; }
  return startsCache;
}
function lineOf(off) { const a = starts(); let lo = 0, hi = a.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m] <= off) lo = m; else hi = m - 1; } return lo; }
const TOK = /("[^"]*")|\b(TOOL CALL|TOOL DEF|CYCL DEF|CYCL CALL|BLK FORM|BEGIN PGM|END PGM|CALL LBL|LBL|FMAX|FAUTO|MCALL|CYCLE\d+|WORKPIECE|SUPA|SOFT)\b|(?<![A-Z_])(Q\d+|CR|[A-Z])(\s*=?\s*(?:(?:AC|IC)\s*\(\s*)?[-+]?(?:\d+\.?\d*|\.\d+)\)?)/gi;
const CLS = { G: 'g', M: 'm', F: 'f', S: 's', T: 't', N: 'n', X: 'a', Y: 'a', Z: 'a', A: 'a', B: 'a', C: 'a', U: 'a', V: 'a', W: 'a', I: 'r', J: 'r', K: 'r', R: 'r', CR: 'r' };
function hlCode(code) {
  let out = '', last = 0, m; TOK.lastIndex = 0;
  while ((m = TOK.exec(code))) {
    out += esc(code.slice(last, m.index));
    if (m[1]) out += `<span class="t-str">${esc(m[1])}</span>`;
    else if (m[2]) out += `<span class="t-g">${esc(m[2])}</span>`;
    else { const L = m[3].toUpperCase(); const c = L[0] === 'Q' && L.length > 1 ? 'q' : (CLS[L] || 'o'); out += `<span class="t-${c}">${esc(m[3] + m[4])}</span>`; }
    last = TOK.lastIndex;
  }
  return out + esc(code.slice(last));
}
function hl(line) {
  const d = R ? R.dialect : 'iso';
  let pre = '', code = line, com = '';
  if (d === 'heidenhain') {
    const m = code.match(/^(\s*\d+\s+)?(\*.*)$/); if (m) return (m[1] ? `<span class="t-n">${esc(m[1])}</span>` : '') + `<span class="t-c">${esc(m[2])}</span>`;
    const k = code.indexOf(';'); if (k >= 0) { com = code.slice(k); code = code.slice(0, k); }
    const b = code.match(/^(\s*\d+\s+)(L|C|CC|CR|CT)(?=\s|$)/);
    if (b) { pre = `<span class="t-n">${esc(b[1])}</span><span class="t-g">${b[2]}</span>`; code = code.slice(b[0].length); }
    else { const n = code.match(/^\s*\d+\s+/); if (n) { pre = `<span class="t-n">${esc(n[0])}</span>`; code = code.slice(n[0].length); } }
  } else if (d === 'siemens') {
    let inS = false; for (let k = 0; k < code.length; k++) { if (code[k] === '"') inS = !inS; else if (code[k] === ';' && !inS) { com = code.slice(k); code = code.slice(0, k); break; } }
  } else {
    const k = code.search(/[(;]/); if (k >= 0) { com = code.slice(k); code = code.slice(0, k); }
  }
  return pre + hlCode(code) + (com ? `<span class="t-c">${esc(com)}</span>` : '');
}
function renderEditor() {
  const L = lines(), st = ta.scrollTop, sl = ta.scrollLeft, h = ta.clientHeight || 400;
  const first = Math.max(0, Math.floor(st / LH) - 1), last = Math.min(L.length - 1, Math.ceil((st + h) / LH) + 1);
  let a = '', g = '';
  for (let i = first; i <= last; i++) { a += '<div>' + (hl(L[i]) || ' ') + '</div>'; g += `<div${i === selLine ? ' class="cur"' : ''}>${i + 1}</div>`; }
  hlEl.innerHTML = a; hlEl.style.transform = `translate(${-sl}px,${first * LH - st}px)`;
  gutIn.innerHTML = g; gutIn.style.transform = `translateY(${first * LH - st}px)`;
  gutIn.style.minWidth = (String(L.length).length * 8 + 22) + 'px';
  let b = '';
  const pl = playLine();
  if (selA >= 0 && selB > selA) { const a0 = Math.max(selA, first), b0 = Math.min(selB, last); for (let i = a0; i <= b0; i++) b += `<div class="sel" style="top:${i * LH - st}px"></div>`; }
  if (selLine >= first && selLine <= last) b += `<div class="cur" style="top:${selLine * LH - st}px"></div>`;
  if (pl >= first && pl <= last && pl !== selLine) b += `<div class="play" style="top:${pl * LH - st}px"></div>`;
  bandsEl.innerHTML = b;
}
function scrollToLine(i, center) {
  const h = ta.clientHeight, y = i * LH;
  if (center || y < ta.scrollTop || y + LH > ta.scrollTop + h) ta.scrollTop = Math.max(0, y - h * 0.4);
}
function selectLine(i, scroll) {
  if (i < 0) return;
  selLine = i; selA = selB = i;
  const a = starts(); const s = a[i] ?? 0, e = (a[i + 1] ?? ta.value.length + 1) - 1;
  try { ta.setSelectionRange(s, Math.max(s, e)); } catch (e2) { }
  if (scroll) scrollToLine(i, false);
  $('edPos').textContent = `Ln ${i + 1}`;
  renderEditor(); updateStatus(); requestDraw();
}
function onCaret() {
  const s = ta.selectionStart, e = ta.selectionEnd;
  const a = lineOf(s); let b = lineOf(Math.max(s, e - (e > s && ta.value[e - 1] === '\n' ? 1 : 0)));
  const line = ta.selectionDirection === 'backward' ? a : lineOf(e);
  if (line === selLine && a === selA && b === selB) return;
  selLine = Math.min(line, b); selA = a; selB = b;
  const col = s - starts()[a] + 1;
  $('edPos').textContent = `Ln ${a + 1}, Col ${col}` + (b > a ? ` · ${b - a + 1} lines selected` : '');
  renderEditor(); updateStatus(); requestDraw();
}
ta.addEventListener('scroll', renderEditor);
['keyup', 'mouseup', 'focus', 'select'].forEach(ev => ta.addEventListener(ev, onCaret));
document.addEventListener('selectionchange', () => { if (document.activeElement === ta) onCaret(); });
ta.addEventListener('input', () => {
  linesCache = startsCache = null; textDirty = true; renderEditor();
  clearTimeout(parseTimer); parseTimer = setTimeout(() => rebuild(false), Math.min(1500, 250 + ta.value.length / 4000));
});
ta.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
  if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); }
});
$('gut').addEventListener('click', e => {
  const r = $('gut').getBoundingClientRect(); const i = Math.floor((e.clientY - r.top - 6 + ta.scrollTop) / LH);
  if (i >= 0 && i < lines().length) selectLine(i, false);
});
$('gut').addEventListener('wheel', e => { ta.scrollTop += e.deltaY; e.preventDefault(); }, { passive: false });

// ---------------- WebGL ----------------
const gl = cvG.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
let prog, bufPos, bufCol, bufMeta, nVerts = 0, center = [0, 0, 0], diag = 100;
function initGL() {
  if (!gl) { toast('WebGL is not available in this browser'); return; }
  const vs = `attribute vec3 aPos;attribute vec4 aCol;attribute vec3 aMeta;uniform mat4 uM;uniform float uProg;uniform float uDim;
  varying vec4 vCol;varying float vD;varying float vR;
  void main(){gl_Position=uM*vec4(aPos,1.0);vCol=aCol;if(aMeta.x>uProg){vCol=vec4(vec3(0.55),aCol.a*uDim);}vD=aMeta.y;vR=aMeta.z;}`;
  const fs = `#ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
  #else
  precision mediump float;
  #endif
  uniform float uDash;varying vec4 vCol;varying float vD;varying float vR;
  void main(){if(vR>0.5&&mod(vD,uDash*2.0)>uDash)discard;if(vCol.a<0.01)discard;gl_FragColor=vCol;}`;
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(prog);
  bufPos = gl.createBuffer(); bufCol = gl.createBuffer(); bufMeta = gl.createBuffer();
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
}
function uploadGeometry() {
  if (!gl) return;
  const n = R.n, b = R.bbox;
  center = [0, 1, 2].map(j => (b.min[j] + b.max[j]) / 2);
  diag = Math.max(1, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]));
  const pos = new Float32Array(n * 6), meta = new Float32Array(n * 6);
  for (let k = 0; k < n; k++) {
    for (let j = 0; j < 6; j++) pos[k * 6 + j] = R.pos[k * 6 + j] - center[j % 3];
    const rap = R.type[k] === 0 ? 1 : 0;
    meta[k * 6] = k; meta[k * 6 + 1] = 0; meta[k * 6 + 2] = rap;
    meta[k * 6 + 3] = k; meta[k * 6 + 4] = R.len[k]; meta[k * 6 + 5] = rap;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, bufPos); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, bufMeta); gl.bufferData(gl.ARRAY_BUFFER, meta, gl.STATIC_DRAW);
  nVerts = n * 2;
}

// ---------------- camera ----------------
const cam = { yaw: -Math.PI / 4, pitch: -0.9553, t: [0, 0, 0], scale: 2 };
let camVer = 0, W = 1, H = 1, DPR = 1;
function rotM() {
  const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  return [cy, -sy, 0, cp * sy, cp * cy, -sp, sp * sy, sp * cy, cp];
}
function project(x, y, z, M) {
  M = M || rotM(); const dx = x - cam.t[0], dy = y - cam.t[1], dz = z - cam.t[2];
  return [W / 2 + (M[0] * dx + M[1] * dy + M[2] * dz) * cam.scale, H / 2 - (M[3] * dx + M[4] * dy + M[5] * dz) * cam.scale];
}
function setView(v) {
  const V = { iso: [-Math.PI / 4, -0.9553], top: [0, 0], front: [0, -Math.PI / 2], right: [-Math.PI / 2, -Math.PI / 2] }[v];
  if (V) { cam.yaw = V[0]; cam.pitch = V[1]; }
  document.querySelectorAll('#views button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v === 'sel') return;
  fit();
}
function fit(range) {
  if (!R) return;
  const M = rotM(), b = R.bbox, P = R.pos;
  let a0 = 0, a1 = R.n;
  if (range) { a0 = range[0]; a1 = range[1]; }
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, cx = 0, cy = 0, cz = 0, cn = 0;
  const stp = Math.max(1, Math.floor((a1 - a0) * 2 / 300000));
  for (let k = a0 * 2; k < a1 * 2; k += stp) { cx += P[k * 3]; cy += P[k * 3 + 1]; cz += P[k * 3 + 2]; cn++; }
  const c = range && cn ? [cx / cn, cy / cn, cz / cn] : [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  const add = (x, y, z) => { x -= c[0]; y -= c[1]; z -= c[2]; const sx = M[0] * x + M[1] * y + M[2] * z, sy = M[3] * x + M[4] * y + M[5] * z; if (sx < x0) x0 = sx; if (sx > x1) x1 = sx; if (sy < y0) y0 = sy; if (sy > y1) y1 = sy; };
  for (let k = a0 * 2; k < a1 * 2; k += stp) add(P[k * 3], P[k * 3 + 1], P[k * 3 + 2]);
  if (!range && R.stock && showStock) for (let k = 0; k < 8; k++) add(k & 1 ? R.stock.max[0] : R.stock.min[0], k & 2 ? R.stock.max[1] : R.stock.min[1], k & 4 ? R.stock.max[2] : R.stock.min[2]);
  if (!isFinite(x0)) { x0 = y0 = -50; x1 = y1 = 50; }
  const padB = 64, padT = 56, fill = range ? 0.6 : 0.94;
  cam.scale = Math.min((W - 40) / Math.max(1e-3, x1 - x0), (H - padB - padT) / Math.max(1e-3, y1 - y0)) * fill;
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2 - (padB - padT) / 2 / cam.scale;
  cam.t = [c[0] + M[0] * mx + M[3] * my, c[1] + M[1] * mx + M[4] * my, c[2] + M[2] * mx + M[5] * my];
  camVer++; requestDraw();
}
function fitSelection() {
  if (!R || selA < 0) { toast('Select lines in the listing or click a move first'); return; }
  let a = -1, b = -1;
  for (let i = selA; i <= Math.max(selA, selB) && i < R.nLines; i++) if (R.lineCount[i]) { if (a < 0) a = R.lineFirst[i]; b = R.lineFirst[i] + R.lineCount[i]; }
  if (a < 0) { toast('The selected lines contain no motion'); return; }
  fit([a, b]);
}
function resize() {
  const r = vp.getBoundingClientRect(); W = Math.max(1, r.width); H = Math.max(1, r.height);
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  for (const c of [cvU, cvO]) { c.width = W * DPR; c.height = H * DPR; }
  const g = Math.min(DPR, 1.5); cvG.width = W * g; cvG.height = H * g;
  camVer++; requestDraw();
}
const roVp = new ResizeObserver(() => { const had = W > 2; resize(); if (!had) fit(); });
roVp.observe(vp);
const roEd = new ResizeObserver(() => renderEditor());
roEd.observe($('codeBox'));

// ---------------- colours ----------------
function turbo(t) {
  t = Math.min(1, Math.max(0, t));
  const r = 0.13572138 + t * (4.61539260 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943))));
  const g = 0.09140261 + t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604))));
  const b = 0.10667330 + t * (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973))));
  return [r, g, b].map(v => Math.round(Math.min(1, Math.max(0, v)) * 255));
}
const ramp = t => turbo(0.1 + 0.85 * t);
const hex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
const CAT_MOTION = { 1: [63, 182, 255], 2: [255, 95, 162], 3: [255, 210, 63] };
const CAT_TOOL = ['#4e9bff', '#ff6b6b', '#ffd23f', '#5fd38d', '#c77dff', '#ff9f43', '#2ee6d6', '#f06ec4', '#a3e635', '#f8fafc', '#94a3b8', '#fb7185'].map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)));
const NA = [92, 100, 112];
function toolInfo(idx) {
  const t = R.tools[idx] || {}; const o = toolOverride.get(t.label) || {};
  return { dia: o.dia ?? t.dia, flutes: o.flutes ?? t.flutes };
}
const MODES = {
  feed: { title: 'Feed rate', unit: () => U() + '/min', val: k => R.feed[k], round: v => Math.round(v * 1000) / 1000, edit: 'F' },
  spindle: { title: 'Spindle speed', unit: () => 'rpm', val: k => R.spindle[k] > 0 ? R.spindle[k] : NaN, round: v => Math.round(v), edit: 'S' },
  fz: { title: 'Feed per tooth', unit: () => U() + '/tooth', val: k => { const s = R.spindle[k], z = toolInfo(R.tool[k]).flutes; return s > 0 && z > 0 ? R.feed[k] / (s * z) : NaN; }, round: v => +v.toPrecision(3) },
  vc: { title: 'Cutting speed', unit: () => U() === 'in' ? 'sfm' : 'm/min', val: k => { const s = R.spindle[k], d = toolInfo(R.tool[k]).dia; return s > 0 && d > 0 ? Math.PI * d * s / (U() === 'in' ? 12 : 1000) : NaN; }, round: v => +v.toPrecision(3) },
  motion: { title: 'Motion type', unit: () => '', val: k => R.type[k], round: v => v, cat: true },
  tool: { title: 'Tool', unit: () => '', val: k => R.tool[k], round: v => v, cat: true }
};
function computeTimes() {
  const n = R.n; segTime = new Float32Array(n); cum = new Float64Array(n + 1);
  for (let k = 0; k < n; k++) {
    const L = R.len[k];
    segTime[k] = (R.type[k] === 0 ? L / rapidRate : (R.feed[k] > 0 ? L / R.feed[k] : 0)) + R.dwell[k] / 60;
    cum[k + 1] = cum[k] + segTime[k];
  }
  total = cum[n];
}
function colorize() {
  if (!R) return;
  const M = MODES[mode], n = R.n;
  segKey = new Array(n);
  const map = new Map();
  for (let k = 0; k < n; k++) {
    if (R.type[k] === 0) { segKey[k] = 'R'; continue; }
    const v = M.val(k); const key = isFinite(v) ? M.round(v) : 'na';
    segKey[k] = key;
    let g = map.get(key); if (!g) { g = { key, len: 0, time: 0, n: 0, lines: 0 }; map.set(key, g); }
    g.len += R.len[k]; g.time += segTime[k]; g.n++;
  }
  groups = [...map.values()].sort((a, b) => a.key === 'na' ? 1 : b.key === 'na' ? -1 : a.key - b.key);
  keyColor = new Map();
  const vals = groups.filter(g => g.key !== 'na');
  const cont = !M.cat && vals.length > 40;
  const lo = vals.length ? vals[0].key : 0, hi = vals.length ? vals[vals.length - 1].key : 1;
  vals.forEach((g, i) => {
    let c;
    if (mode === 'motion') c = CAT_MOTION[g.key] || NA;
    else if (mode === 'tool') c = CAT_TOOL[(g.key - 1 + CAT_TOOL.length) % CAT_TOOL.length];
    else if (cont) c = ramp(lo > 0 ? Math.log(g.key / lo) / Math.log(hi / lo || 2) : (g.key - lo) / (hi - lo || 1));
    else c = ramp(vals.length > 1 ? i / (vals.length - 1) : 0.75);
    keyColor.set(g.key, c);
  });
  keyColor.set('na', NA);
  groups.cont = cont; groups.lo = lo; groups.hi = hi;
  if (isoKey !== null && !map.has(isoKey)) isoKey = null;
  if (!gl) return;
  const col = new Uint8Array(n * 8);
  for (let k = 0; k < n; k++) {
    let c, a;
    if (segKey[k] === 'R') { c = [150, 160, 176]; a = showRapids ? (isoKey === null ? 170 : 40) : 0; }
    else { c = keyColor.get(segKey[k]) || NA; a = isoKey === null || segKey[k] === isoKey ? 255 : 26; }
    col.set([c[0], c[1], c[2], a, c[0], c[1], c[2], a], k * 8);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, bufCol); gl.bufferData(gl.ARRAY_BUFFER, col, gl.STATIC_DRAW);
}

// ---------------- drawing ----------------
let drawReq = false;
function requestDraw() { if (!drawReq) { drawReq = true; requestAnimationFrame(frame); } }
function frame(ts) {
  drawReq = false;
  if (play.on) {
    const dt = play.last ? Math.min(0.1, (ts - play.last) / 1000) : 0; play.last = ts;
    play.t += dt / 60 * play.speed;
    if (play.t >= total) { play.t = total; play.on = false; play.full = true; $('pPlay').textContent = '▶'; }
    followPlay();
    requestDraw();
  }
  draw();
}
function playIdx() {
  let lo = 0, hi = R.n; const t = play.t;
  while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m + 1] < t) lo = m + 1; else hi = m; }
  return Math.min(lo, R.n - 1);
}
function playLine() { return (!R || !R.n || play.full) ? -1 : R.line[playIdx()]; }
let lastPlayLine = -1;
function followPlay() {
  const pl = playLine();
  if (pl !== lastPlayLine) { lastPlayLine = pl; if (pl >= 0) scrollToLine(pl, false); renderEditor(); updateStatus(pl); }
  $('pSlide').value = total ? Math.round(play.t / total * 1000) : 1000;
  $('pTime').textContent = fmtT(play.t) + ' / ' + fmtT(total);
}
function draw() {
  if (!R) return;
  const M = rotM();
  // under: grid, stock, axes
  ctxU.setTransform(DPR, 0, 0, DPR, 0, 0); ctxU.clearRect(0, 0, W, H);
  if (showGrid) drawGrid(M);
  if (showStock && R.stock) drawBox(R.stock, M);
  drawOrigin(M);
  // gl
  if (gl && prog) {
    gl.viewport(0, 0, cvG.width, cvG.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (nVerts) {
      gl.useProgram(prog);
      const kx = 2 * cam.scale / W, ky = 2 * cam.scale / H, kz = 1 / (diag * 4);
      const o = [center[0] - cam.t[0], center[1] - cam.t[1], center[2] - cam.t[2]];
      const r0 = [M[0], M[1], M[2]], r1 = [M[3], M[4], M[5]], r2 = [M[6], M[7], M[8]];
      const d = (r, v) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2];
      const m = new Float32Array([kx * r0[0], ky * r1[0], -kz * r2[0], 0, kx * r0[1], ky * r1[1], -kz * r2[1], 0, kx * r0[2], ky * r1[2], -kz * r2[2], 0, kx * d(r0, o), ky * d(r1, o), -kz * d(r2, o), 1]);
      gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'uM'), false, m);
      gl.uniform1f(gl.getUniformLocation(prog, 'uProg'), play.full ? 1e9 : playIdx() - 0.5);
      gl.uniform1f(gl.getUniformLocation(prog, 'uDim'), 0.3);
      gl.uniform1f(gl.getUniformLocation(prog, 'uDash'), 5 / cam.scale);
      const bind = (buf, name, size, type, norm) => { const l = gl.getAttribLocation(prog, name); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, type, norm, 0, 0); };
      bind(bufPos, 'aPos', 3, gl.FLOAT, false); bind(bufCol, 'aCol', 4, gl.UNSIGNED_BYTE, true); bind(bufMeta, 'aMeta', 3, gl.FLOAT, false);
      gl.drawArrays(gl.LINES, 0, nVerts);
    }
  }
  // over: highlights, tool, triad
  ctxO.setTransform(DPR, 0, 0, DPR, 0, 0); ctxO.clearRect(0, 0, W, H);
  const P = R.pos;
  const strokeSegs = (a, b, color, w, cap) => {
    ctxO.beginPath(); let cnt = 0;
    for (let k = a; k < b && cnt < 40000; k++, cnt++) {
      const o = k * 6, p = project(P[o], P[o + 1], P[o + 2], M), q = project(P[o + 3], P[o + 4], P[o + 5], M);
      ctxO.moveTo(p[0], p[1]); ctxO.lineTo(q[0], q[1]);
    }
    ctxO.strokeStyle = color; ctxO.lineWidth = w; ctxO.lineCap = 'round'; ctxO.stroke();
  };
  if (selA >= 0 && selB > selA) {
    let a = -1, b = -1;
    for (let i = selA; i <= selB && i < R.nLines; i++) if (R.lineCount[i]) { if (a < 0) a = R.lineFirst[i]; b = R.lineFirst[i] + R.lineCount[i]; }
    if (a >= 0) { strokeSegs(a, b, 'rgba(77,124,255,.55)', 4); strokeSegs(a, b, 'rgba(255,255,255,.9)', 1.2); }
  }
  if (hoverSeg >= 0 && hoverSeg < R.n) { const l = R.line[hoverSeg]; strokeSegs(R.lineFirst[l], R.lineFirst[l] + R.lineCount[l], 'rgba(255,255,255,.55)', 3); }
  if (selLine >= 0 && selLine < R.nLines) {
    if (R.lineCount[selLine]) {
      const a = R.lineFirst[selLine], b = a + R.lineCount[selLine];
      strokeSegs(a, b, 'rgba(77,124,255,.9)', 6); strokeSegs(a, b, '#ffffff', 2);
      const o = (b - 1) * 6, q = project(P[o + 3], P[o + 4], P[o + 5], M);
      ctxO.beginPath(); ctxO.arc(q[0], q[1], 4, 0, 7); ctxO.fillStyle = '#fff'; ctxO.fill();
    } else if (isFinite(R.ln.z[selLine])) {
      const q = project(R.ln.x[selLine], R.ln.y[selLine], R.ln.z[selLine], M);
      ctxO.strokeStyle = '#fff'; ctxO.lineWidth = 1.5; ctxO.beginPath(); ctxO.arc(q[0], q[1], 6, 0, 7); ctxO.moveTo(q[0] - 11, q[1]); ctxO.lineTo(q[0] + 11, q[1]); ctxO.moveTo(q[0], q[1] - 11); ctxO.lineTo(q[0], q[1] + 11); ctxO.stroke();
    }
  }
  if (!play.full && R.n) drawTool(M);
  drawTriad(M);
}
function niceStep(x) { const p = Math.pow(10, Math.floor(Math.log10(x))); const f = x / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p; }
function drawGrid(M) {
  const b = R.bbox, ext = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], 1);
  const st = niceStep(ext / 10);
  const x0 = Math.floor(b.min[0] / st - 1) * st, x1 = Math.ceil(b.max[0] / st + 1) * st;
  const y0 = Math.floor(b.min[1] / st - 1) * st, y1 = Math.ceil(b.max[1] / st + 1) * st;
  const z = R.stock ? R.stock.min[2] : Math.min(0, b.min[2]);
  ctxU.lineWidth = 1;
  for (let pass = 0; pass < 2; pass++) {
    ctxU.beginPath();
    for (let x = x0; x <= x1 + 1e-9; x += st) { const maj = Math.abs(Math.round(x / st) % 5) === 0; if (maj !== !!pass) continue; const p = project(x, y0, z, M), q = project(x, y1, z, M); ctxU.moveTo(p[0], p[1]); ctxU.lineTo(q[0], q[1]); }
    for (let y = y0; y <= y1 + 1e-9; y += st) { const maj = Math.abs(Math.round(y / st) % 5) === 0; if (maj !== !!pass) continue; const p = project(x0, y, z, M), q = project(x1, y, z, M); ctxU.moveTo(p[0], p[1]); ctxU.lineTo(q[0], q[1]); }
    ctxU.strokeStyle = pass ? 'rgba(160,180,210,.13)' : 'rgba(160,180,210,.06)'; ctxU.stroke();
  }
  const lab = project(x1, y0, z, M);
  ctxU.fillStyle = '#5f6b7b'; ctxU.font = '12px Inter,sans-serif'; ctxU.fillText(`grid ${fmtN(st, 3)} ${U()}`, Math.min(W - 70, lab[0] + 6), Math.min(H - 110, lab[1] + 14));
}
function drawBox(s, M) {
  const c = [];
  for (let k = 0; k < 8; k++) c.push(project(k & 1 ? s.max[0] : s.min[0], k & 2 ? s.max[1] : s.min[1], k & 4 ? s.max[2] : s.min[2], M));
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  ctxU.beginPath(); for (const [a, b] of E) { ctxU.moveTo(c[a][0], c[a][1]); ctxU.lineTo(c[b][0], c[b][1]); }
  ctxU.setLineDash([6, 5]); ctxU.strokeStyle = 'rgba(200,215,235,.35)'; ctxU.lineWidth = 1; ctxU.stroke(); ctxU.setLineDash([]);
  ctxU.beginPath(); ctxU.moveTo(c[4][0], c[4][1]); ctxU.lineTo(c[5][0], c[5][1]); ctxU.lineTo(c[7][0], c[7][1]); ctxU.lineTo(c[6][0], c[6][1]); ctxU.closePath();
  ctxU.fillStyle = 'rgba(120,140,170,.06)'; ctxU.fill();
}
function drawOrigin(M) {
  const L = 22 / cam.scale, o = project(0, 0, 0, M);
  const ax = [[L, 0, 0, '#ff6b6b', 'X'], [0, L, 0, '#5fd38d', 'Y'], [0, 0, L, '#6ea8ff', 'Z']];
  ctxU.lineWidth = 2; ctxU.font = '600 12px Inter,sans-serif';
  for (const [x, y, z, c, t] of ax) { const p = project(x, y, z, M); ctxU.strokeStyle = c; ctxU.beginPath(); ctxU.moveTo(o[0], o[1]); ctxU.lineTo(p[0], p[1]); ctxU.stroke(); ctxU.fillStyle = c; ctxU.fillText(t, p[0] + 3, p[1] - 3); }
}
function drawTriad(M) {
  const ox = 46, oy = H - 96, L = 26;
  const ax = [[1, 0, 0, '#ff6b6b', 'X'], [0, 1, 0, '#5fd38d', 'Y'], [0, 0, 1, '#6ea8ff', 'Z']];
  ctxO.lineWidth = 2; ctxO.font = '600 12px Inter,sans-serif';
  for (const [x, y, z, c, t] of ax) {
    const sx = (M[0] * x + M[1] * y + M[2] * z) * L, sy = -(M[3] * x + M[4] * y + M[5] * z) * L;
    ctxO.strokeStyle = c; ctxO.beginPath(); ctxO.moveTo(ox, oy); ctxO.lineTo(ox + sx, oy + sy); ctxO.stroke();
    ctxO.fillStyle = c; ctxO.fillText(t, ox + sx * 1.25 - 4, oy + sy * 1.25 + 4);
  }
}
function drawTool(M) {
  const k = playIdx(), o = k * 6, P = R.pos;
  const f = segTime[k] > 0 ? Math.min(1, Math.max(0, (play.t - cum[k]) / segTime[k])) : 1;
  const x = P[o] + (P[o + 3] - P[o]) * f, y = P[o + 1] + (P[o + 4] - P[o + 1]) * f, z = P[o + 2] + (P[o + 5] - P[o + 2]) * f;
  const p0 = project(P[o], P[o + 1], P[o + 2], M), tip = project(x, y, z, M);
  ctxO.beginPath(); ctxO.moveTo(p0[0], p0[1]); ctxO.lineTo(tip[0], tip[1]); ctxO.strokeStyle = '#fff'; ctxO.lineWidth = 2; ctxO.stroke();
  const d = toolInfo(R.tool[k]).dia || diag / 40, top = project(x, y, z + Math.max(d * 3, diag / 12), M);
  ctxO.lineCap = 'butt';
  ctxO.beginPath(); ctxO.moveTo(tip[0], tip[1]); ctxO.lineTo(top[0], top[1]);
  ctxO.strokeStyle = 'rgba(205,215,230,.45)'; ctxO.lineWidth = Math.max(4, d * cam.scale); ctxO.stroke();
  ctxO.beginPath(); ctxO.arc(tip[0], tip[1], 4, 0, 7); ctxO.fillStyle = '#fff'; ctxO.fill();
}

// ---------------- picking & interaction ----------------
let proj = null, projVer = -1;
function ensureProj() {
  if (projVer === camVer && proj && proj.length === R.n * 4) return;
  const M = rotM(), P = R.pos, n = R.n; proj = new Float32Array(n * 4);
  const s = cam.scale, t = cam.t;
  for (let k = 0; k < n * 2; k++) {
    const dx = P[k * 3] - t[0], dy = P[k * 3 + 1] - t[1], dz = P[k * 3 + 2] - t[2];
    proj[k * 2] = W / 2 + (M[0] * dx + M[1] * dy + M[2] * dz) * s; proj[k * 2 + 1] = H / 2 - (M[3] * dx + M[4] * dy + M[5] * dz) * s;
  }
  projVer = camVer;
}
function pick(mx, my) {
  if (!R || !R.n) return -1;
  ensureProj();
  let best = -1, bd = 64;
  for (let k = 0; k < R.n; k++) {
    if (segKey[k] === 'R' && !showRapids) continue;
    if (isoKey !== null && segKey[k] !== isoKey) continue;
    const ax = proj[k * 4], ay = proj[k * 4 + 1], bx = proj[k * 4 + 2], by = proj[k * 4 + 3];
    const vx = bx - ax, vy = by - ay, l2 = vx * vx + vy * vy;
    let t = l2 ? ((mx - ax) * vx + (my - ay) * vy) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = ax + vx * t - mx, dy = ay + vy * t - my, d = dx * dx + dy * dy;
    if (d < bd || (d === bd && segKey[k] !== 'R')) { bd = d; best = k; }
  }
  return best;
}
const ptrs = new Map(); let dragMode = null, moved = 0, pinch0 = 0;
cvO.style.pointerEvents = 'none';
cvG.addEventListener('contextmenu', e => e.preventDefault());
cvG.addEventListener('pointerdown', e => {
  cvG.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  moved = 0; dragMode = (e.button === 2 || e.button === 1 || e.shiftKey) ? 'pan' : 'rot';
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); dragMode = 'pinch'; }
  cvG.classList.add('drag'); $('tip').style.display = 'none';
});
cvG.addEventListener('pointermove', e => {
  const prev = ptrs.get(e.pointerId);
  if (!prev) { hoverAt(e); return; }
  const dx = e.clientX - prev[0], dy = e.clientY - prev[1]; ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  moved += Math.abs(dx) + Math.abs(dy);
  if (dragMode === 'pinch' && ptrs.size === 2) {
    const [a, b] = [...ptrs.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch0) { const r = vp.getBoundingClientRect(); zoomAt((a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top, d / pinch0); }
    pinch0 = d; panBy(dx / 2, dy / 2);
  } else if (dragMode === 'pan') panBy(dx, dy);
  else if (dragMode === 'rot') { cam.yaw += dx * 0.008; cam.pitch = Math.max(-Math.PI, Math.min(0.0, cam.pitch + dy * 0.008)); document.querySelectorAll('#views button').forEach(b => b.classList.remove('on')); }
  camVer++; requestDraw();
});
const endPtr = e => {
  const was = ptrs.has(e.pointerId); ptrs.delete(e.pointerId);
  if (!ptrs.size) cvG.classList.remove('drag');
  if (was && moved < 5 && e.type === 'pointerup' && dragMode !== 'pinch') {
    const r = vp.getBoundingClientRect(); const k = pick(e.clientX - r.left, e.clientY - r.top);
    if (k >= 0) selectLine(R.line[k], true);
  }
  if (ptrs.size < 2 && dragMode === 'pinch') dragMode = ptrs.size ? 'rot' : null;
};
cvG.addEventListener('pointerup', endPtr); cvG.addEventListener('pointercancel', endPtr);
cvG.addEventListener('pointerleave', () => { if (hoverSeg >= 0) { hoverSeg = -1; requestDraw(); } $('tip').style.display = 'none'; });
function panBy(dx, dy) {
  const M = rotM(), s = cam.scale;
  for (let j = 0; j < 3; j++) cam.t[j] -= (M[j] * dx - M[3 + j] * dy) / s;
}
function zoomAt(mx, my, f) {
  const M = rotM(), s0 = cam.scale, s1 = Math.max(1e-4, Math.min(1e5, s0 * f));
  const ux = (mx - W / 2) * (1 / s0 - 1 / s1), uy = -(my - H / 2) * (1 / s0 - 1 / s1);
  for (let j = 0; j < 3; j++) cam.t[j] += M[j] * ux + M[3 + j] * uy;
  cam.scale = s1; camVer++; requestDraw();
}
cvG.addEventListener('wheel', e => { e.preventDefault(); const r = vp.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015))); }, { passive: false });
let hoverPending = null;
function hoverAt(e) {
  hoverPending = e;
  if (hoverAt.busy) return; hoverAt.busy = true;
  requestAnimationFrame(() => {
    hoverAt.busy = false; const ev = hoverPending; if (!ev || !R) return;
    const r = vp.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top;
    const k = pick(mx, my), tip = $('tip');
    if (k !== hoverSeg) { hoverSeg = k; requestDraw(); }
    if (k < 0) { tip.style.display = 'none'; return; }
    const l = R.line[k], t = R.tools[R.tool[k]], info = toolInfo(R.tool[k]);
    const v = MODES[mode].val(k);
    const extra = (mode === 'fz' || mode === 'vc') && isFinite(v) ? ` · ${MODES[mode].title} ${fmtN(v, mode === 'fz' ? 4 : 1)} ${MODES[mode].unit()}` : '';
    tip.innerHTML = `<b>${esc((l + 1) + '  ' + (lines()[l] || '').trim().slice(0, 56))}</b><span>${R.type[k] === 0 ? 'Rapid' : 'F ' + esc(fmtN(R.feed[k])) + ' ' + U() + '/min'} · S ${esc(fmtN(R.spindle[k], 0))} · ${esc(t ? t.label : '')}${info.dia > 0 ? ' Ø' + esc(info.dia) : ''}${esc(extra)}</span>`;
    tip.style.display = 'block';
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.min(W - tw - 8, mx + 14) + 'px'; tip.style.top = Math.max(8, Math.min(H - th - 70, my + 14)) + 'px';
  });
}
document.querySelectorAll('#views button').forEach(b => b.addEventListener('click', () => b.dataset.v === 'fit' ? fit() : b.dataset.v === 'sel' ? fitSelection() : setView(b.dataset.v)));
const toggle = (id, fn) => $(id).addEventListener('click', () => { const on = !$(id).classList.contains('on'); $(id).classList.toggle('on', on); fn(on); });
toggle('tRapid', on => { showRapids = on; colorize(); requestDraw(); });
toggle('tGrid', on => { showGrid = on; requestDraw(); });
toggle('tStock', on => { showStock = on; requestDraw(); });

// ---------------- playback ----------------
$('pPlay').addEventListener('click', () => {
  if (!R || !R.n) return;
  if (play.on) { play.on = false; $('pPlay').textContent = '▶'; requestDraw(); return; }
  if (play.full || play.t >= total) play.t = 0;
  play.full = false; play.on = true; play.last = 0; $('pPlay').textContent = '❚❚'; requestDraw();
});
$('pRew').addEventListener('click', () => { if (!R) return; play.on = false; play.full = false; play.t = 0; $('pPlay').textContent = '▶'; followPlay(); requestDraw(); });
$('pSlide').addEventListener('input', e => {
  if (!R) return; play.on = false; $('pPlay').textContent = '▶';
  const v = +e.target.value; play.full = v >= 1000; play.t = total * v / 1000; followPlay(); requestDraw();
});
$('pSpeed').addEventListener('change', e => { play.speed = +e.target.value; });

// ---------------- panels ----------------
function renderLegend() {
  const M = MODES[mode], u = M.unit();
  $('lgTitle').textContent = M.title;
  $('lgUnit').textContent = (u ? u + ' · ' : '') + 'share of cutting time';
  const vals = groups.filter(g => g.key !== 'na');
  const cutT = groups.reduce((s, g) => s + g.time, 0) || 1;
  const showBar = !M.cat && vals.length > 1;
  $('cbarBox').style.display = showBar ? '' : 'none';
  if (showBar) {
    $('cbar').style.background = `linear-gradient(90deg,${[0, .25, .5, .75, 1].map(t => hex(ramp(t))).join(',')})`;
    const d = mode === 'fz' ? 4 : 1;
    $('cbMin').textContent = fmtN(groups.lo, d) + ' ' + u + (groups.cont ? ' (log scale)' : ''); $('cbMax').textContent = fmtN(groups.hi, d) + ' ' + u;
  }
  let rap = 0, rapT = 0; for (let k = 0; k < R.n; k++) if (R.type[k] === 0) { rap += R.len[k]; rapT += segTime[k]; }
  const label = g => {
    if (g.key === 'na') return mode === 'vc' ? 'Ø or S missing' : mode === 'fz' ? 'S or z missing' : 'none';
    if (mode === 'motion') return { 1: 'Linear G1', 2: 'Arc G2/G3', 3: 'Drill cycle' }[g.key] || g.key;
    if (mode === 'tool') { const t = R.tools[g.key]; const i = toolInfo(g.key); return (t ? t.label : '?') + (i.dia > 0 ? ' · Ø' + i.dia : ''); }
    return fmtN(g.key, mode === 'fz' ? 4 : mode === 'vc' ? 1 : 3);
  };
  const shown = vals.length > 60 ? [...groups].sort((a, b) => b.time - a.time).slice(0, 60).sort((a, b) => a.key === 'na' ? 1 : b.key === 'na' ? -1 : a.key - b.key) : groups;
  let h = `<tr class="${isoKey !== null ? 'dim' : ''}" data-k="R"><td><span class="sw dash"></span></td><td>Rapid</td><td class="sh tt">${fmtN(rap, 0)} ${U()}</td><td class="tt">${fmtT(rapT)}</td><td></td></tr>`;
  for (const g of shown) {
    const c = keyColor.get(g.key) || NA, sel = isoKey === g.key, dim = isoKey !== null && !sel;
    h += `<tr class="${sel ? 'iso' : dim ? 'dim' : ''}" data-k="${esc(g.key)}"><td><span class="sw" style="background:${hex(c)}"></span></td><td class="v">${esc(label(g))}</td><td class="sh" title="${(g.time / cutT * 100).toFixed(1)}% of cutting time"><i style="width:${Math.max(2, g.time / cutT * 100).toFixed(1)}%;background:${hex(c)}"></i></td><td class="tt">${fmtT(g.time)}</td><td class="ed">${M.edit && g.key !== 'na' ? `<button data-e="${esc(g.key)}" title="Change this value in the program" aria-label="Change value">✎</button>` : ''}</td></tr>`;
  }
  $('lgBody').innerHTML = h;
  $('lgMsg').textContent = vals.length > 60 ? `${vals.length} distinct values; the 60 with most cutting time are listed.` : M.edit ? 'Click a value to isolate it; ✎ to change it in the program.' : (mode === 'fz' || mode === 'vc') ? 'Derived from F, S and the tool table below. Click a value to isolate it.' : 'Click a row to isolate it.';
}
$('lgBody').addEventListener('click', e => {
  const eb = e.target.closest('button[data-e]');
  if (eb) { prepEdit(MODES[mode].edit, parseFloat(eb.dataset.e)); return; }
  const tr = e.target.closest('tr'); if (!tr) return;
  const k = tr.dataset.k; if (k === 'R') { isoKey = null; }
  else { const key = k === 'na' ? 'na' : parseFloat(k); isoKey = isoKey === key ? null : key; }
  colorize(); renderLegend(); requestDraw();
});
function renderStats() {
  const u = U();
  let cut = 0, rap = 0, feedT = 0, rapT = 0, air = 0, airT = 0, noF = 0, dw = 0;
  for (let k = 0; k < R.n; k++) dw += R.dwell[k];
  const ext = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let k = 0; k < R.n; k++) {
    const L = R.len[k], o = k * 6;
    if (R.type[k] === 0) { rap += L; rapT += segTime[k]; continue; }
    cut += L; feedT += segTime[k]; if (!(R.feed[k] > 0)) noF += L;
    if (Math.min(R.pos[o + 2], R.pos[o + 5]) > stockTop + 1e-6) { air += L; airT += segTime[k]; }
    for (let j = 0; j < 3; j++) { const a = Math.min(R.pos[o + j], R.pos[o + 3 + j]), b = Math.max(R.pos[o + j], R.pos[o + 3 + j]); if (a < ext.min[j]) ext.min[j] = a; if (b > ext.max[j]) ext.max[j] = b; }
  }
  $('sTime').textContent = fmtT(feedT + rapT);
  const row = (k, v, w) => `<dt>${k}</dt><dd${w ? ' class="w"' : ''}>${v}</dd>`;
  let h = row('Feed time', fmtT(feedT)) + row('Rapid time', fmtT(rapT)) + row('Cutting path', fmtN(cut, 1) + ' ' + u) + row('Rapid path', fmtN(rap, 1) + ' ' + u);
  h += row('Air cutting above Z ' + fmtN(stockTop, 3), `${fmtN(air, 1)} ${u} · ${fmtT(airT)} · ${feedT ? (airT / feedT * 100).toFixed(1) : 0}%`, airT > 0.02 * feedT);
  if (dw > 0) h += row('Programmed dwell (included)', fmtT(dw / 60));
  if (noF) h += row('Feed moves without F', fmtN(noF, 1) + ' ' + u, true);
  if (isFinite(ext.min[0])) h += row('X range (feed)', `${fmtN(ext.min[0], 3)} … ${fmtN(ext.max[0], 3)}`) + row('Y range (feed)', `${fmtN(ext.min[1], 3)} … ${fmtN(ext.max[1], 3)}`) + row('Z range (feed)', `${fmtN(ext.min[2], 3)} … ${fmtN(ext.max[2], 3)}`);
  $('sKv').innerHTML = h;
  document.querySelectorAll('.uu').forEach(e => e.textContent = u);
}
function renderTools() {
  const agg = R.tools.map(() => ({ t: 0, fmin: Infinity, fmax: -Infinity, smin: Infinity, smax: -Infinity, used: false }));
  for (let k = 0; k < R.n; k++) {
    const a = agg[R.tool[k]]; a.used = true;
    if (R.type[k] === 0) continue;
    a.t += segTime[k]; const f = R.feed[k], s = R.spindle[k];
    if (f > 0) { a.fmin = Math.min(a.fmin, f); a.fmax = Math.max(a.fmax, f); }
    if (s > 0) { a.smin = Math.min(a.smin, s); a.smax = Math.max(a.smax, s); }
  }
  const rng = (a, b) => !isFinite(a) ? '–' : a === b ? fmtN(a, 1) : fmtN(a, 1) + '–' + fmtN(b, 1);
  let h = '';
  R.tools.forEach((t, i) => {
    if (i === 0 && !agg[0].used) return;
    if (i > 0 && !agg[i].used && t.firstLine < 0) return;
    const inf = toolInfo(i), a = agg[i];
    h += `<tr><td><b>${esc(t.label)}</b><span class="nm" title="${esc(t.comment)}">${esc(t.comment || (i ? '' : 'before first tool'))}</span></td>
      <td>${i ? `<input type="number" step="any" min="0" data-ti="${i}" data-f="dia" value="${inf.dia > 0 ? inf.dia : ''}" placeholder="?" aria-label="Diameter ${esc(t.label)}">` : ''}</td>
      <td>${i ? `<input type="number" step="1" min="1" data-ti="${i}" data-f="flutes" value="${inf.flutes > 0 ? inf.flutes : ''}" placeholder="?" aria-label="Flutes ${esc(t.label)}">` : ''}</td>
      <td class="num">${fmtT(a.t)}</td><td class="num">${rng(a.fmin, a.fmax)}</td><td class="num">${rng(a.smin, a.smax)}</td></tr>`;
  });
  $('tBody').innerHTML = h;
}
$('tBody').addEventListener('change', e => {
  const inp = e.target.closest('input[data-ti]'); if (!inp) return;
  const t = R.tools[+inp.dataset.ti]; const o = toolOverride.get(t.label) || {};
  const v = parseFloat(inp.value); o[inp.dataset.f] = v > 0 ? v : NaN; toolOverride.set(t.label, o);
  colorize(); renderLegend(); requestDraw(); updateStatus();
});
function renderWarnings() {
  const w = R.warnings;
  $('wCount').textContent = w.length ? w.reduce((s, x) => s + x.count, 0) + ' notes' : '';
  $('wList').innerHTML = w.length ? w.map((x, i) => `<li data-w="${i}"><span>${esc(x.msg)}</span><b>${x.count > 1 ? '×' + x.count + ' · ' : ''}L${x.lines[0] + 1}</b></li>`).join('')
    : '<li class="ok">No problems found by the parser.</li>';
}
$('wList').addEventListener('click', e => {
  const li = e.target.closest('li[data-w]'); if (!li) return;
  const w = R.warnings[+li.dataset.w]; w.cur = ((w.cur ?? -1) + 1) % w.lines.length;
  selectLine(w.lines[w.cur], true);
});
function updateStatus(lineOverride) {
  const i = lineOverride >= 0 ? lineOverride : selLine;
  const s = $('status');
  if (!R) { s.textContent = ''; return; }
  const dn = { iso: 'ISO / Fanuc', siemens: 'Sinumerik', heidenhain: 'Heidenhain', maho: 'MAHO 432', heidiso: 'Heidenhain ISO' }[R.dialect];
  let h = `<span>Control <b>${dn}${dialectPick === 'auto' ? ' (auto)' : ''}</b></span><span>Units <b>${R.units}</b></span>`;
  if (R.arcMode && R.ijkCount) h += `<span>IJK <b>${R.arcMode === 'abs' ? 'absolute' : 'incremental'}${R.arcAuto ? ' (auto)' : ''}</b></span>`;
  if (i >= 0 && i < R.nLines) {
    const L = R.ln, t = R.tools[L.t[i]] || {}, inf = toolInfo(L.t[i]);
    const mn = { 0: 'G0', 1: 'G1', 2: 'G2', 3: 'G3', 9: 'cycle' }[L.m[i]] || '';
    const c = v => isFinite(v) ? v.toFixed(3) : '—';
    h += `<span>Line <b>${i + 1}</b></span><span><b>${mn}</b></span><span>X <b>${c(L.x[i])}</b> Y <b>${c(L.y[i])}</b> Z <b>${c(L.z[i])}</b></span><span>F <b>${fmtN(L.f[i])}</b></span><span>S <b>${fmtN(L.s[i], 0)}</b></span><span>Tool <b>${esc(t.label || '—')}${inf.dia > 0 ? ' Ø' + esc(inf.dia) : ''}${inf.flutes > 0 ? ' z' + esc(inf.flutes) : ''}</b></span>`;
  }
  h += `<span>${R.n.toLocaleString('en-US')} segments · ${R.nLines.toLocaleString('en-US')} lines</span>`;
  s.innerHTML = h;
}

// ---------------- editing F / S ----------------
let eTarget = 'F';
function setTarget(t) { eTarget = t; document.querySelectorAll('#eTarget button').forEach(b => b.classList.toggle('on', b.dataset.t === t)); }
document.querySelectorAll('#eTarget button').forEach(b => b.addEventListener('click', () => setTarget(b.dataset.t)));
function syncOp() {
  const op = $('eOp').value;
  const L = { scale: ['Percent', null], replace: ['Current value', 'New value'], cap: ['Maximum', null], floor: ['Minimum', null] }[op];
  $('eL1').textContent = L[0]; $('eB').style.display = L[1] ? '' : 'none'; if (L[1]) $('eL2').textContent = L[1];
  if (op === 'scale' && !$('eV1').value) $('eV1').value = 110;
}
$('eOp').addEventListener('change', syncOp);
function prepEdit(letter, value) {
  setTarget(letter); $('eOp').value = 'replace'; syncOp();
  $('eV1').value = value; $('eV2').value = ''; $('eV2').focus();
  $('eMsg').textContent = `Type the new ${letter === 'F' ? 'feed' : 'spindle speed'} for every ${letter}${fmtN(value, 3)} and press Apply.`;
  $('eV2').scrollIntoView({ block: 'nearest' });
}
function pushUndo(label) { undoStack.push({ text: ta.value, label, name: fileName }); if (undoStack.length > 40) undoStack.shift(); $('eUndo').disabled = false; }
function setText(t, keepView) {
  const st = ta.scrollTop; ta.value = t; linesCache = startsCache = null;
  if (keepView) ta.scrollTop = st;
  rebuild(false);
}
$('eApply').addEventListener('click', () => {
  if (textDirty) rebuild(false);
  const op = $('eOp').value, v1 = parseFloat($('eV1').value), v2 = parseFloat($('eV2').value);
  if (!isFinite(v1) || (op === 'replace' && !isFinite(v2))) { $('eMsg').textContent = 'Enter a number first.'; return; }
  if (op === 'scale' && Math.abs(v1 - 100) < 1e-9) { $('eMsg').textContent = 'Scaling by 100 % leaves every value unchanged. Enter another percentage.'; return; }
  if ((op === 'scale' && v1 <= 0) || (op === 'replace' && v2 <= 0)) { $('eMsg').textContent = 'Values must be positive.'; return; }
  const scope = document.querySelector('input[name=scope]:checked').value;
  let pred = () => true, scopeTxt = 'whole program';
  if (scope === 'sel') { if (selA < 0) { $('eMsg').textContent = 'Select lines in the listing first.'; return; } const a = selA, b = selB; pred = i => i >= a && i <= b; scopeTxt = `lines ${a + 1}–${b + 1}`; }
  if (scope === 'tool') { const ti = R.ln.t[Math.max(0, selLine)]; pred = i => R.ln.t[i] === ti; scopeTxt = 'tool ' + (R.tools[ti] ? R.tools[ti].label : '—'); }
  const fn = { scale: v => v * v1 / 100, replace: v => Math.abs(v - v1) < 1e-6 ? v2 : null, cap: v => v > v1 ? v1 : null, floor: v => v < v1 ? v1 : null }[op];
  const res = NC.editWords(ta.value, R.dialect, eTarget, fn, pred);
  if (!res.changed) { $('eMsg').textContent = `No ${eTarget} words matched in ${scopeTxt}.`; return; }
  pushUndo(`${eTarget} ${op}`);
  setText(res.text, true);
  const note = scope === 'sel' && eTarget === 'F' ? ' Lines without their own F keep the modal value from earlier.' : '';
  $('eMsg').textContent = `Changed ${res.changed} ${eTarget} word${res.changed > 1 ? 's' : ''} on ${res.linesChanged} line${res.linesChanged > 1 ? 's' : ''} (${scopeTxt}).${note}`;
  toast(`Changed ${res.changed} ${eTarget} words · cycle time now ${fmtT(total)}`);
});
$('eUndo').addEventListener('click', () => {
  const u = undoStack.pop(); if (!u) return;
  if (u.name && u.name !== fileName) { fileName = u.name; $('fname').textContent = fileName; }
  setText(u.text, true); $('eUndo').disabled = !undoStack.length;
  $('eMsg').textContent = 'Undone: ' + u.label + '.';
});

// ---------------- rebuild ----------------
function rebuild(fitView) {
  clearTimeout(parseTimer); textDirty = false;
  const t0 = performance.now();
  R = NC.parse(ta.value, { dialect: dialectPick, arcCenter: arcPick });
  linesCache = startsCache = null;
  if (fitView) { stockTop = R.stock ? R.stock.max[2] : 0; $('iTop').value = stockTop; }
  $('tStock').disabled = !R.stock; $('tStock').title = R.stock ? 'Stock from BLK FORM / WORKPIECE' : 'No stock definition (BLK FORM / WORKPIECE) in this program';
  computeTimes(); uploadGeometry(); colorize();
  if (play.t > total) play.t = total;
  if (selLine >= R.nLines) selLine = R.nLines - 1;
  renderLegend(); renderStats(); renderTools(); renderWarnings(); renderEditor(); updateStatus();
  $('edInfo').textContent = `parsed in ${Math.round(performance.now() - t0)} ms`;
  $('pTime').textContent = fmtT(play.full ? total : play.t) + ' / ' + fmtT(total);
  camVer++;
  if (fitView) fit(); else requestDraw();
}
function load(text, name, dialect) {
  if (R) pushUndo('open ' + fileName);
  fileName = name; $('fname').textContent = name;
  ta.value = text; ta.scrollTop = 0; ta.scrollLeft = 0;
  linesCache = startsCache = null; selLine = selA = selB = -1; isoKey = null; toolOverride.clear();
  play.on = false; play.full = true; $('pPlay').textContent = '▶'; $('pSlide').value = 1000;
  if (dialect) { dialectPick = dialect; $('selDialect').value = dialect; }
  rebuild(true);
}
$('selDialect').addEventListener('change', e => { dialectPick = e.target.value; rebuild(false); });
$('selArc').addEventListener('change', e => { arcPick = e.target.value; rebuild(false); toast('Arc centres: ' + e.target.selectedOptions[0].text); });
$('selMode').addEventListener('change', e => { mode = e.target.value; isoKey = null; colorize(); renderLegend(); requestDraw(); });
$('iRapid').addEventListener('change', e => { const v = parseFloat(e.target.value); if (v > 0) { rapidRate = v; computeTimes(); colorize(); renderLegend(); renderStats(); renderTools(); followPlay(); } });
$('iTop').addEventListener('change', e => { const v = parseFloat(e.target.value); if (isFinite(v)) { stockTop = v; renderStats(); } });
const SAMPLE_NAMES = { iso: 'PLATE_FANUC.nc', siemens: 'PLATE_840D.mpf', heidenhain: 'PLATE_TNC.h', maho: 'PLATE_MAHO.pm' };
$('selSample').addEventListener('change', e => { const d = e.target.value; load(SAMPLES[d](), SAMPLE_NAMES[d], 'auto'); toast('Loaded sample: same part, ' + e.target.selectedOptions[0].text); });

// ---------------- files ----------------
$('bOpen').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', e => { const f = e.target.files[0]; if (f) openFile(f); e.target.value = ''; });
async function openFile(f) {
  if (f.size > 60e6) { toast('File is larger than 60 MB'); return; }
  let t = await f.text();
  if (t.includes('\uFFFD')) { try { t = new TextDecoder('windows-1252').decode(await f.arrayBuffer()); } catch (e) { } }
  load(t.replace(/\r\n?/g, '\n'), f.name, 'auto');
  toast(`Opened ${f.name}: ${R.n.toLocaleString('en-US')} segments, ${{ iso: 'ISO/Fanuc', siemens: 'Sinumerik', heidenhain: 'Heidenhain', maho: 'MAHO 432', heidiso: 'Heidenhain ISO' }[R.dialect]} detected`);
}
let dragDepth = 0;
window.addEventListener('dragenter', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { dragDepth++; $('drop').classList.add('show'); e.preventDefault(); } });
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('drop').classList.remove('show'); });
window.addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; $('drop').classList.remove('show'); const f = e.dataTransfer?.files?.[0]; if (f) openFile(f); });
let downloads = null;
try { if (window.claude && window.claude.use) window.claude.use('downloads').then(d => { downloads = d; }).catch(() => { }); } catch (e) { }
async function save() {
  const data = ta.value;
  if (downloads) {
    const name = /\.txt$/i.test(fileName) ? fileName : fileName + '.txt';
    try { await downloads.save({ filename: name, data }); toast(`Saved ${name} — remove ".txt" to get the original extension`); }
    catch (err) { toast(err && err.code === 'declined' ? 'Save cancelled' : 'Saving is not available here; use Copy'); }
    return;
  }
  try {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'text/plain' })); a.download = fileName;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('Saved ' + fileName);
  } catch (e) { toast('Saving is blocked here; use Copy'); }
}
$('bSave').addEventListener('click', save);
$('bCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(ta.value); toast('Program copied to the clipboard'); }
  catch (e) { ta.focus(); ta.select(); toast('Press Ctrl+C to copy the selected program'); }
});

// ---------------- start ----------------
initGL();
resize();
load(SAMPLES.iso(), SAMPLE_NAMES.iso, 'auto');
undoStack = []; $('eUndo').disabled = true;
{ const k = lines().findIndex(l => /X-10\. Y-3\./.test(l)); if (k >= 0) { selectLine(k, false); scrollToLine(k, true); renderEditor(); } }
syncOp();
window.APPX = { load, toast, fmtT, fmtN, esc, rapid: () => rapidRate };
}
