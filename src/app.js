"use strict";
/* BeatStep Synth: tablet app. Sound engine and visualizer are shared with
   BeatStep Bridge for Windows (synth-engine.js, visualizer.js). */

const VERSION = "0.2.0";
const L = window.SynthLib;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null) n.append(kid.nodeType ? kid : document.createTextNode(kid));
  return n;
};

const S = {
  state: null, map: null, ctx: null, engine: null, viz: null,
  knobs: {}, midi: null, inputs: [], learn: null, demo: null, wake: null,
  octave: 4, keyTarget: "melody", held: new Map(),
};

/* knob K1..K16 -> parameter, same layout as on Windows */
const HW = ["bass.tone", "bass.shape", "bass.character", "bass.space",
  "melody.tone", "melody.shape", "melody.character", "melody.space",
  "drums.tone", "drums.shape", "drums.character", "drums.space",
  "master.volume", "master.reverb", "master.delay", "master.drive"];
const LABELS = { tone: "Tone", shape: "Shape", character: "Character", space: "Space", volume: "Volume", reverb: "Reverb", delay: "Delay", drive: "Drive" };
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "Bb", "B"];
const noteName = n => NOTE_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
const cap = s => s[0].toUpperCase() + s.slice(1);

/* ============================================================ storage */
const KEY_STATE = "bsynth.state.v1", KEY_MAP = "bsynth.map.v1", KEY_PREFS = "bsynth.prefs.v1";
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or private */ } };

function mergeState(saved) {
  const d = L.defaultState();
  if (saved && typeof saved === "object") {
    for (const k of Object.keys(d)) {
      if (typeof d[k] === "object" && saved[k] && typeof saved[k] === "object") Object.assign(d[k], saved[k]);
      else if (saved[k] !== undefined && typeof d[k] !== "object") d[k] = saved[k];
    }
  }
  if (!L.BASS_PRESETS[d.bass.preset]) d.bass.preset = "growl";
  if (!L.MELODY_PRESETS[d.melody.preset]) d.melody.preset = "handpan";
  if (!L.DRUM_KITS[d.drums.kit]) d.drums.kit = "electronic";
  if (!L.SCALES[d.hand.scale]) d.hand.scale = "kurd";
  return L.ensureAdv(d);
}
let saveT = null;
const save = () => { clearTimeout(saveT); saveT = setTimeout(() => store(KEY_STATE, S.state), 400); };
const saveMap = () => store(KEY_MAP, S.map);

function apply(inst) {
  const fn = { bass: "applyBass", melody: "applyMelody", drums: "applyDrums", hand: "applyHand", master: "applyMaster" }[inst];
  if (S.engine && fn) S.engine[fn]();
}

/* ============================================================== audio */
async function startAudio() {
  if (!S.ctx) {
    S.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "interactive" });
    S.engine = new L.SynthEngine(S.ctx, S.state);
    S.engine.onNote = onEngineNote;
    S.engine.onNoteOff = (inst, info) => setTimeout(() => S.viz.noteOff(inst, info), Math.max(0, (info.t - S.ctx.currentTime) * 1000));
    S.viz.attach(S.ctx, S.engine.clipper);
  }
  if (S.ctx.state !== "running") { try { await S.ctx.resume(); } catch { /* needs a gesture */ } }
  $("#startOverlay").hidden = S.ctx.state === "running";
  showLatency();
  if (S.prefs.wake) requestWake();
}
function showLatency() {
  if (!S.ctx) return;
  const ms = Math.round(((S.ctx.baseLatency || 0) + (S.ctx.outputLatency || 0)) * 1000);
  $("#latency").textContent = ms ? `Output delay on this device: about ${ms} ms (under 30 ms feels instant).` : "Output delay not reported by this device.";
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && S.ctx && S.ctx.state !== "running") S.ctx.resume().catch(() => { $("#startOverlay").hidden = false; });
  if (!document.hidden && S.prefs.wake) requestWake();
});

async function requestWake() {
  try { if ("wakeLock" in navigator && !S.wake) { S.wake = await navigator.wakeLock.request("screen"); S.wake.addEventListener("release", () => { S.wake = null; }); } }
  catch { /* not allowed now */ }
}

function now() { return S.ctx ? S.ctx.currentTime : 0; }
function ready() { if (!S.engine) return false; if (S.ctx.state !== "running") S.ctx.resume(); return true; }

/* lights, timed to when the sound plays */
function onEngineNote(inst, info) {
  const delay = Math.max(0, (info.t - S.ctx.currentTime) * 1000);
  setTimeout(() => {
    S.viz.event(inst, info);
    flash($(`#card-${inst} .led`));
    if (inst === "drums") flash($(`#pads button[data-i="${info.index}"]`));
    if (inst === "hand") flash($(`#handpan button[data-i="${info.index}"]`), 160);
  }, delay);
}
function flash(n, ms = 110) {
  if (!n) return;
  n.classList.add("on");
  clearTimeout(n._t);
  n._t = setTimeout(() => n.classList.remove("on"), ms);
}

/* velocity from touch pressure when the device reports it */
function velocity(e, base = 100) {
  const p = e.pressure;
  if (e.pointerType === "touch" && p > 0 && p !== 0.5 && p !== 1) return Math.round(45 + Math.min(1, p * 1.6) * 82);
  return base;
}

/* =============================================================== play */
function buildHandpan() {
  const box = $("#handpan");
  box.replaceChildren();
  const steps = L.SCALES[S.state.hand.scale].steps;
  const order = [0, 1, 7, 2, 6, 3, 5, 4];
  steps.forEach((_, i) => {
    const note = L.handpanNote(i, S.state.hand.scale, S.state.hand.root);
    let x = 50, y = 50;
    if (i > 0) {
      const a = (order[(i - 1) % 8] / 8) * Math.PI * 2 + Math.PI / 2;
      x = 50 + Math.cos(a) * 34; y = 50 + Math.sin(a) * 34;
    }
    box.append(el("button", { type: "button", class: i === 0 ? "ding" : "", "data-i": i, style: `left:${x}%;top:${y}%`,
      "aria-label": `Handpan ${noteName(note)}` }, noteName(note)));
  });
  $("#panScaleLabel").textContent = `${noteName(S.state.hand.root)} ${L.SCALES[S.state.hand.scale].name}`;
}

/* one handler for a surface: each finger plays, sliding a finger plays what it crosses */
function playSurface(container, selector, onDown, onUp, glide) {
  const active = new Map();          // pointerId -> element
  const hitAt = (x, y) => { const t = document.elementFromPoint(x, y); return t && t.closest(selector); };
  container.addEventListener("pointerdown", e => {
    const t = e.target.closest(selector);
    if (!t) return;
    e.preventDefault();
    if (!S.engine) { startAudio(); }
    try { container.setPointerCapture(e.pointerId); } catch { /* ok */ }
    active.set(e.pointerId, t);
    onDown(t, e);
  });
  container.addEventListener("pointermove", e => {
    if (!glide || !active.has(e.pointerId)) return;
    const t = hitAt(e.clientX, e.clientY);
    const prev = active.get(e.pointerId);
    if (t && t !== prev) {
      if (onUp && prev) onUp(prev, e);
      active.set(e.pointerId, t);
      onDown(t, e, true);
    }
  });
  const end = e => {
    const prev = active.get(e.pointerId);
    active.delete(e.pointerId);
    if (prev && onUp) onUp(prev, e);
  };
  container.addEventListener("pointerup", end);
  container.addEventListener("pointercancel", end);
  container.addEventListener("contextmenu", e => e.preventDefault());
}

function buildPads() {
  const grid = $("#pads");
  grid.replaceChildren();
  L.DRUM_KITS[S.state.drums.kit].forEach((pad, i) => grid.append(el("button", { type: "button", "data-i": i, "aria-label": `Pad ${i + 1} ${pad.name}` }, pad.name)));
}

const KEY_COUNT = 24;
function buildKeys() {
  const box = $("#keys");
  box.replaceChildren();
  const base = (S.octave + 1) * 12;
  const whites = [];
  for (let i = 0; i < KEY_COUNT + 1; i++) if (![1, 3, 6, 8, 10].includes(i % 12)) whites.push(i);
  const wW = 100 / whites.length;
  whites.forEach(i => box.append(el("div", { class: "w", "data-n": base + i }, i % 12 === 0 ? el("span", { text: noteName(base + i) }) : null)));
  for (let i = 0; i < KEY_COUNT; i++) {
    if ([1, 3, 6, 8, 10].includes(i % 12)) {
      const leftWhite = whites.indexOf(i - 1);
      box.append(el("div", { class: "b", "data-n": base + i, style: `left:${(leftWhite + 1) * wW - wW * 0.32}%;width:${wW * 0.64}%` }));
    }
  }
  $("#octLabel").textContent = noteName(base);
}

function setupPlay() {
  buildHandpan(); buildPads(); buildKeys(); buildKitChips();
  playSurface($("#handpan"), "button", (b, e) => { if (!ready()) return; const v = velocity(e, 85 + Math.round(Math.random() * 20)); S.engine.handHit(+b.dataset.i, v, now()); Studio.input("hand", true, +b.dataset.i, v); }, null, true);
  playSurface($("#pads"), "button", (b, e) => { if (!ready()) return; const v = velocity(e, 110); S.engine.drumHit(+b.dataset.i, v, now()); Studio.input("drums", true, +b.dataset.i, v); }, null, false);
  playSurface($("#keys"), ".w, .b", (k, e) => {
    if (!ready()) return;
    const n = +k.dataset.n - (S.keyTarget === "bass" ? 24 : 0);
    k.classList.add("on");
    k._n = n; k._t = S.keyTarget;
    const v = velocity(e, 100);
    k._t === "bass" ? S.engine.bassOn(n, v, now()) : S.engine.melodyOn(n, v, now());
    Studio.input(k._t, true, n, v);
  }, k => {
    k.classList.remove("on");
    if (!S.engine || k._n === undefined) return;
    k._t === "bass" ? S.engine.bassOff(k._n, now()) : S.engine.melodyOff(k._n, now());
    Studio.input(k._t, false, k._n, 0);
  }, true);
  for (const b of $$(".seg button")) b.addEventListener("click", () => {
    S.keyTarget = b.dataset.target;
    $$(".seg button").forEach(x => x.setAttribute("aria-checked", String(x === b)));
  });
  $("#octDown").addEventListener("click", () => { S.octave = Math.max(1, S.octave - 1); buildKeys(); });
  $("#octUp").addEventListener("click", () => { S.octave = Math.min(6, S.octave + 1); buildKeys(); });
}

function buildKitChips() {
  const box = $("#kitChips");
  box.replaceChildren();
  for (const [k, name] of Object.entries(L.KIT_NAMES)) {
    box.append(el("button", { type: "button", role: "radio", "aria-checked": String(S.state.drums.kit === k), onclick: () => choosePreset("drums", "kit", k) }, name));
  }
}

/* ============================================================== knobs */
/* Generic dial: works in 0..1, the caller maps to real units.
   o = { label, aria, get01, set01, text, onReset, hw, small, isAuto } */
function knobWidget(o) {
  const R = 24, C = 32, START = 225, SWEEP = 270, NS = "http://www.w3.org/2000/svg";
  const polar = deg => { const r = (deg - 90) * Math.PI / 180; return [C + R * Math.cos(r), C + R * Math.sin(r)]; };
  const arcPath = (a0, a1) => { const [x0, y0] = polar(a0), [x1, y1] = polar(a1); return `M ${x0} ${y0} A ${R} ${R} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`; };
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 64 64");
  const mk = (tag, a) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) n.setAttribute(k, v); svg.append(n); return n; };
  mk("path", { class: "track", d: arcPath(START, START + SWEEP), fill: "none", "stroke-width": 5, "stroke-linecap": "round" });
  const arc = mk("path", { class: "arc", fill: "none", "stroke-width": 5, "stroke-linecap": "round" });
  mk("circle", { class: "cap-dial", cx: C, cy: C, r: 17, "stroke-width": 1 });
  const tick = mk("line", { class: "tick", "stroke-width": 3, "stroke-linecap": "round" });
  const dial = el("div", { class: "dialw", role: "slider", tabindex: "0", "aria-label": o.aria || o.label, "aria-valuemin": "0", "aria-valuemax": "100" });
  dial.append(svg);
  const val = el("span", { class: "val" });
  const hw = el("span", { class: "hw", text: o.hw || "" });
  hw.hidden = !o.hw;
  const root = el("div", { class: `kn${o.small ? " small" : ""}` }, dial, el("span", { class: "lbl", text: o.label }), val, hw);
  const render = () => {
    const v = Math.max(0, Math.min(1, o.get01())), a = START + SWEEP * v;
    if (o.bipolar) { const mid = START + SWEEP / 2; arc.setAttribute("d", Math.abs(a - mid) > 1 ? arcPath(Math.min(a, mid), Math.max(a, mid)) : ""); }
    else arc.setAttribute("d", v > 0.004 ? arcPath(START, a) : "");
    const r1 = (a - 90) * Math.PI / 180;
    tick.setAttribute("x1", C + 7 * Math.cos(r1)); tick.setAttribute("y1", C + 7 * Math.sin(r1));
    tick.setAttribute("x2", C + 15 * Math.cos(r1)); tick.setAttribute("y2", C + 15 * Math.sin(r1));
    const txt = o.text ? o.text() : String(Math.round(v * 100));
    val.textContent = txt;
    root.classList.toggle("auto", !!(o.isAuto && o.isAuto()));
    dial.setAttribute("aria-valuenow", String(Math.round(v * 100)));
    dial.setAttribute("aria-valuetext", txt);
  };
  const set = (v, fromHw) => {
    o.set01(Math.max(0, Math.min(1, v)));
    render();
    if (fromHw) { root.classList.add("moved"); clearTimeout(root._t); root._t = setTimeout(() => root.classList.remove("moved"), 300); }
  };
  let drag = null;
  dial.addEventListener("pointerdown", e => { e.preventDefault(); dial.setPointerCapture(e.pointerId); drag = { y: e.clientY, v: o.get01(), fine: e.shiftKey }; });
  dial.addEventListener("pointermove", e => { if (drag) set(drag.v + (drag.y - e.clientY) * (drag.fine ? 0.0015 : 0.006)); });
  dial.addEventListener("pointerup", () => { drag = null; });
  dial.addEventListener("pointercancel", () => { drag = null; });
  dial.addEventListener("wheel", e => { e.preventDefault(); set(o.get01() - Math.sign(e.deltaY) * 0.03); }, { passive: false });
  dial.addEventListener("dblclick", () => { if (o.onReset) { o.onReset(); render(); } });
  dial.addEventListener("keydown", e => {
    const step = { ArrowUp: 0.02, ArrowRight: 0.02, ArrowDown: -0.02, ArrowLeft: -0.02 }[e.key];
    if (step !== undefined) { e.preventDefault(); set(o.get01() + step); }
  });
  render();
  return { root, render, set, hw, get01: o.get01 };
}

function makeKnob(path, hwIndex) {
  const [inst, key] = path.split(".");
  const w = knobWidget({
    label: LABELS[key], aria: `${cap(inst)} ${LABELS[key]}`, hw: hwIndex >= 0 ? `K${hwIndex + 1}` : "",
    get01: () => S.state[inst][key],
    set01: v => { S.state[inst][key] = v; apply(inst); save(); if (inst === "master" || key === "space") refreshAdvanced(); },
    onReset: () => { S.state[inst][key] = presetDefault(inst, key); apply(inst); save(); },
  });
  S.knobs[path] = { ...w, inst, key };
  return w.root;
}
function presetDefault(inst, key) {
  if (inst === "bass") return L.BASS_PRESETS[S.state.bass.preset].macros[key];
  if (inst === "melody") return L.MELODY_PRESETS[S.state.melody.preset].macros[key];
  if (inst === "drums") return L.KIT_MACROS[S.state.drums.kit][key];
  return L.defaultState()[inst][key];
}

/* ============================================================== sound */
function setupSound() {
  for (const inst of ["bass", "melody", "drums", "master", "hand"]) {
    const keys = inst === "master" ? ["volume", "reverb", "delay", "drive"] : ["tone", "shape", "character", "space"];
    const box = $(`#card-${inst} .knobs4`);
    for (const k of keys) box.append(makeKnob(`${inst}.${k}`, HW.indexOf(`${inst}.${k}`)));
  }
  buildPresetChips();
  const scaleSel = $("#scaleSel");
  for (const [k, sc] of Object.entries(L.SCALES)) scaleSel.append(el("option", { value: k }, sc.name));
  scaleSel.value = S.state.hand.scale;
  scaleSel.addEventListener("change", () => { S.state.hand.scale = scaleSel.value; buildHandpan(); save(); });
  const rootSel = $("#rootSel");
  for (let n = 45; n <= 57; n++) rootSel.append(el("option", { value: String(n) }, noteName(n)));
  rootSel.value = String(S.state.hand.root);
  rootSel.addEventListener("change", () => { S.state.hand.root = +rootSel.value; buildHandpan(); save(); });
}

function buildPresetChips() {
  const sets = { bass: [L.BASS_PRESETS, "preset"], melody: [L.MELODY_PRESETS, "preset"],
    drums: [Object.fromEntries(Object.entries(L.KIT_NAMES).map(([k, n]) => [k, { name: n }])), "kit"] };
  for (const [inst, [presets, field]] of Object.entries(sets)) {
    const box = $(`#card-${inst} .presets`);
    box.replaceChildren();
    const custom = S.state[inst].voice && S.state[inst].voice.on;
    for (const [key, p] of Object.entries(presets)) {
      box.append(el("button", { type: "button", role: "radio", "aria-checked": String(!custom && S.state[inst][field] === key), onclick: () => choosePreset(inst, field, key) }, p.name));
    }
    if (S.state[inst].voice) {
      box.append(el("button", { type: "button", role: "radio", class: "custom", "aria-checked": String(!!custom), title: "Your own synth sound, edited in Advanced",
        onclick: () => { S.state[inst].voice.on = true; apply(inst); save(); buildPresetChips(); refreshAdvanced(); auditionInst(inst); } }, "Custom"));
    }
  }
}

function choosePreset(inst, field, key) {
  const macros = inst === "bass" ? L.BASS_PRESETS[key].macros : inst === "melody" ? L.MELODY_PRESETS[key].macros : L.KIT_MACROS[key];
  Object.assign(S.state[inst], { [field]: key, ...macros });
  if (S.state[inst].voice) S.state[inst].voice.on = false;
  apply(inst); save();
  buildPresetChips();
  if (inst === "drums") { buildPads(); buildKitChips(); }
  for (const w of Object.values(S.knobs)) if (w.inst === inst) w.render();
  if (S.prefs.soundMode === "advanced") renderAdvanced();
  auditionInst(inst);
}

function auditionInst(inst) {
  if (ready()) {
    const e = S.engine, t = now() + 0.01;
    if (inst === "bass") { e.bassOn(38, 110, t); e.bassOff(38, t + 0.35); }
    if (inst === "melody") { e.melodyOn(62, 100, t); e.melodyOff(62, t + 0.5); e.melodyOn(69, 90, t + 0.25); e.melodyOff(69, t + 0.75); }
    if (inst === "drums") { e.drumHit(0, 110, t); e.drumHit(3, 80, t + 0.16); e.drumHit(1, 110, t + 0.32); }
  }
}

/* ========================================================= visualizer */
function setupViz() {
  S.viz = new Visualizer($("#viz"));
  const box = $("#vizModes");
  for (const [k, label] of window.VIZ_MODES) box.append(el("button", { type: "button", role: "radio", "data-mode": k, "aria-checked": "false" }, label));
  const setMode = m => {
    S.viz.setMode(m); S.state.viz = S.viz.mode;
    $$("#vizModes button").forEach(b => b.setAttribute("aria-checked", String(b.dataset.mode === S.viz.mode)));
  };
  $$("#vizModes button").forEach(b => b.addEventListener("click", () => { setMode(b.dataset.mode); save(); }));
  const o = Object.assign({ theme: "ember", gain: 0, hud: true }, S.prefs.vizOpts || {});
  const setOpts = patch => {
    Object.assign(o, patch);
    S.viz.setOptions(o);
    S.prefs.vizOpts = o; store(KEY_PREFS, S.prefs);
    const T = window.VIZ_THEMES[o.theme];
    $("#vizLegend").replaceChildren(...[["bass", "Bass"], ["melody", "Melody"], ["hand", "Handpan"], ["drums", "Drums"]]
      .map(([k, n]) => el("span", { style: `--c:rgb(${T[k].join(",")})` }, n)));
    $("#vizHud").setAttribute("aria-pressed", String(!!o.hud));
  };
  $("#vizTheme").value = o.theme;
  $("#vizTheme").addEventListener("change", e => setOpts({ theme: e.target.value }));
  $("#vizGain").value = String(o.gain);
  $("#vizGain").addEventListener("input", e => setOpts({ gain: +e.target.value }));
  $("#vizHud").addEventListener("click", () => setOpts({ hud: !o.hud }));
  setOpts({});
  setMode(S.state.viz || "rings");
  const full = () => document.fullscreenElement ? document.exitFullscreen() : $("#view-viz").requestFullscreen?.().catch(() => {});
  $("#vizFull").addEventListener("click", full);
  $("#viz").addEventListener("dblclick", full);
  document.addEventListener("fullscreenchange", () => { $("#vizFull").textContent = document.fullscreenElement ? "Exit full screen" : "Full screen"; });
  setInterval(() => {
    const bpm = (window.Studio && Studio.playing()) ? Studio.song().bpm : clock.bpm || (window.Studio ? Studio.song().bpm : 0);
    S.viz.info = { bpm, pos: window.Studio && Studio.playing() ? Studio.posText() : "" };
  }, 200);
}

/* =============================================================== MIDI */
const clock = { ticks: [], bpm: 0, last: 0 };

function handleMidi(d) {
  if (!d || !d.length) return;
  const st = d[0];
  if (st === 0xF8) return onClock();
  if (st === 0xFA || st === 0xFB) { clock.ticks = []; Studio.external(st); return; }
  if (st === 0xFC) { if (Studio.playing() && Studio.song().followExt) Studio.external(st); else S.engine && S.engine.releaseAll(); return; }
  if (st >= 0xF0) return;
  const type = st & 0xF0, ch = (st & 0x0F) + 1;
  if (type === 0xB0) return onCC(ch, d[1], d[2]);
  if (type !== 0x90 && type !== 0x80) return;
  const note = d[1], vel = type === 0x90 ? d[2] : 0;
  if (S.learn) return learnInput(`note:${ch}:${note}`, vel, true);
  if (!S.engine) { if (vel) $("#startOverlay").hidden = false; return; }
  ready();
  const r = S.state.routing, t = now();
  if (ch === r.bass) { vel ? S.engine.bassOn(note, vel, t) : S.engine.bassOff(note, t); return Studio.input("bass", !!vel, note, vel); }
  if (ch === r.melody) { vel ? S.engine.melodyOn(note, vel, t) : S.engine.melodyOff(note, t); return Studio.input("melody", !!vel, note, vel); }
  if (ch === r.drums) { if (vel) { S.engine.drumHit(note - 36, vel, t); Studio.input("drums", true, (((note - 36) % 16) + 16) % 16, vel); } return; }
  if ((r.hand === 0 || ch === r.hand) && vel) {
    const id = `note:${ch}:${note}`;
    const idx = S.map.pads[id] ?? (((note - 36) % 16) + 16) % 16;
    S.engine.handHit(idx, vel, t);
    Studio.input("hand", true, idx, vel);
  }
}

function onCC(ch, num, val) {
  const id = `cc:${ch}:${num}`;
  if (S.learn) return learnInput(id, val, false);
  if (num === 123 || num === 120) { S.engine && S.engine.panic(); return; }
  const k = S.map.knobs.findIndex(m => m && m.midi === id);
  if (k < 0) return;
  const m = S.map.knobs[k];
  if (S.prefs.advHw && S.prefs.soundMode === "advanced" && S.prefs.view === "sound" && advKnobCC(k, m, val)) return;
  const w = S.knobs[HW[k]];
  if (!w) return;
  if (m.mode === "absolute") return w.set(val / 127, true);
  let delta = m.mode === "relative_64" ? val - 64 : m.mode === "relative_2c" ? (val < 64 ? val : val - 128) : ((val & 64) ? -(val & 63) : (val & 63));
  if (m.invert) delta = -delta;
  w.set(S.state[w.inst][w.key] + delta * 0.01, true);
}

function onClock() {
  const t = performance.now();
  if (t - clock.last > 1000) clock.ticks = [];
  clock.last = t;
  clock.ticks.push(t);
  if (clock.ticks.length > 49) clock.ticks.shift();
  if (clock.ticks.length >= 25) {
    const bpm = 60000 / ((clock.ticks[clock.ticks.length - 1] - clock.ticks[0]) / (clock.ticks.length - 1) * 24);
    if (Math.abs(bpm - clock.bpm) > 0.6) {
      clock.bpm = Math.round(bpm * 10) / 10;
      const chip = $("#tempoChip");
      chip.hidden = false;
      chip.textContent = `${Math.round(clock.bpm)} BPM`;
      S.engine && S.engine.setTempo(clock.bpm);
      Studio.externalTempo(clock.bpm);
    }
  }
}

async function connectMidi(interactive) {
  if (!navigator.requestMIDIAccess) {
    $("#midiDetail").textContent = "This browser has no MIDI support. Use Chrome.";
    return;
  }
  try {
    S.midi = await navigator.requestMIDIAccess({ sysex: false });
    S.midi.onstatechange = scanInputs;
    scanInputs();
    S.prefs.midi = true; store(KEY_PREFS, S.prefs);
  } catch (e) {
    $("#midiDetail").textContent = "MIDI permission was refused. Allow it in Chrome's site settings and tap Connect again.";
    if (interactive) toast("MIDI permission was refused.", "err");
  }
}

function scanInputs() {
  const list = $("#inputList");
  list.replaceChildren();
  let used = 0;
  const inputs = [...S.midi.inputs.values()];
  for (const input of inputs) {
    const isBeat = /beatstep/i.test(input.name || "");
    const use = isBeat || (S.prefs.inputs || []).includes(input.name);
    input.onmidimessage = use ? (e => handleMidi(e.data)) : null;
    if (use) used++;
    list.append(el("li", { class: use ? "used" : "" },
      el("label", { class: "check" }, el("input", { type: "checkbox", checked: use, disabled: isBeat,
        onchange: ev => {
          const set = new Set(S.prefs.inputs || []);
          ev.target.checked ? set.add(input.name) : set.delete(input.name);
          S.prefs.inputs = [...set]; store(KEY_PREFS, S.prefs); scanInputs();
        } }), input.name || "MIDI input")));
  }
  if (!inputs.length) list.append(el("li", { text: "No MIDI devices found. Plug the BeatStep in." }));
  const chip = $("#midiChip");
  chip.className = used ? "chip ok" : "chip";
  chip.textContent = used ? "BeatStep connected" : "No BeatStep";
  $("#midiDetail").textContent = used ? `${used} input${used > 1 ? "s" : ""} in use` : "";
  $("#connectBtn").textContent = S.midi ? "Rescan" : "Connect";
}

/* ======================================================= learn mode */
function startLearn(kind) {
  const total = 16;
  S.learn = { kind, i: 0, total, values: [], identity: null, timer: null };
  showLearnStep();
}
function showLearnStep() {
  const L_ = S.learn, banner = $("#learnBanner");
  if (!L_) { banner.hidden = true; return; }
  if (L_.i >= L_.total) { stopLearn(); toast(L_.kind === "knobs" ? "All knobs learned." : "All pads learned.", "ok"); return; }
  const what = L_.kind === "knobs" ? `Turn knob ${L_.i + 1}` : `Hit pad ${L_.i + 1}`;
  const target = L_.kind === "knobs" ? ` (${HW[L_.i].replace(".", " ")})` : "";
  banner.replaceChildren(el("span", { class: "grow" }, el("b", { text: what }), target, el("span", { class: "hint", text: `  ·  ${L_.i + 1} of ${L_.total}` })),
    el("button", { class: "btn small", type: "button", onclick: () => { L_.i++; resetLearnStep(); showLearnStep(); } }, "Skip"),
    el("button", { class: "btn small ghost", type: "button", onclick: stopLearn }, "Stop"));
  banner.hidden = false;
}
function resetLearnStep() { const L_ = S.learn; if (!L_) return; clearTimeout(L_.timer); L_.identity = null; L_.values = []; }
function stopLearn() { if (S.learn) clearTimeout(S.learn.timer); S.learn = null; $("#learnBanner").hidden = true; renderMap(); }

function learnInput(id, value, isNote) {
  const L_ = S.learn;
  if (L_.kind === "pads") {
    if (!isNote || !value) return;
    for (const k of Object.keys(S.map.pads)) if (S.map.pads[k] === L_.i) delete S.map.pads[k];
    S.map.pads[id] = L_.i;
    saveMap();
    L_.i++; showLearnStep(); renderMap();
    return;
  }
  if (isNote) return;
  if (L_.identity && L_.identity !== id) return;
  if (!L_.identity) {
    L_.identity = id;
    L_.timer = setTimeout(() => {
      const mode = guessMode(L_.values);
      S.map.knobs = S.map.knobs.map(m => (m && m.midi === id ? null : m));
      S.map.knobs[L_.i] = { midi: id, mode, invert: false };
      saveMap();
      L_.i++; resetLearnStep(); showLearnStep(); renderMap();
    }, 1200);
  }
  L_.values.push(value);
}

/* same rules as the Windows app (bridge/controls.py) */
function guessMode(vals) {
  if (vals.length < 2) return "absolute";
  const repeats = vals.slice(1).filter((v, i) => v === vals[i]).length;
  if (repeats === 0 && vals.length >= 4) return "absolute";
  if (vals.every(v => v >= 56 && v <= 72) && vals.some(v => v !== 64)) return "relative_64";
  if (vals.every(v => v <= 16 || v >= 112)) return "relative_2c";
  if (vals.every(v => v <= 16 || (v > 64 && v <= 80))) return "relative_sb";
  return "absolute";
}

function renderMap() {
  const t = $("#mapTable");
  t.replaceChildren();
  HW.forEach((p, i) => {
    const m = S.map.knobs[i];
    t.append(el("tr", {}, el("td", { text: `K${i + 1}` }), el("td", { text: `${cap(p.split(".")[0])} ${LABELS[p.split(".")[1]].toLowerCase()}` }),
      el("td", { text: m ? `${m.midi.replace("cc:", "CC ").replace(/:(\d+)$/, " · $1")}` : "–" })));
    const w = S.knobs[p];
    if (w && w.hw) w.hw.classList.toggle("unbound", !m);
  });
  const pads = Object.keys(S.map.pads).length;
  t.append(el("tr", {}, el("td", { text: "Pads" }), el("td", { text: "Handpan notes" }), el("td", { text: pads ? `${pads} of 16 learned` : "not learned" })));
}

/* ============================================================= routing */
function setupRouting() {
  const box = $("#routing");
  for (const [inst, label] of [["bass", "Bass (SEQ1)"], ["melody", "Melody (SEQ2)"], ["drums", "Drums (DRUM)"], ["hand", "Handpan (pads)"]]) {
    const sel = el("select", { "aria-label": `${label} channel` });
    if (inst === "hand") sel.append(el("option", { value: "0" }, "Any other channel"));
    for (let c = 1; c <= 16; c++) sel.append(el("option", { value: String(c) }, `Channel ${c}`));
    sel.value = String(S.state.routing[inst]);
    sel.addEventListener("change", () => { S.state.routing[inst] = +sel.value; save(); });
    box.append(el("span", { text: label }), sel);
  }
}

/* ================================================================ demo */
function toggleDemo() { S.demo ? stopDemo() : startDemo(); }
async function startDemo() {
  await startAudio();
  if (Studio.playing()) Studio.stop(true);
  if (!S.engine) return;
  const bpm = clock.bpm || L.DEMO.bpm, stepDur = 60 / bpm / 4;
  S.engine.setTempo(bpm);
  const d = { step: 0, next: now() + 0.08 };
  d.timer = setInterval(() => {
    while (d.next < now() + 0.15) {
      const i = d.step % L.DEMO.steps, t = d.next, e = S.engine;
      for (const pad of L.DEMO.drums[i] || []) e.drumHit(pad, pad === 3 ? (i % 4 === 0 ? 95 : 72) : 110, t);
      const bn = L.DEMO.bass[i]; if (bn !== undefined) { e.bassOn(bn, 105, t); e.bassOff(bn, t + stepDur * 1.6); }
      const mn = L.DEMO.melody[i]; if (mn !== undefined) { e.melodyOn(mn, 90, t); e.melodyOff(mn, t + stepDur * 1.8); }
      d.step++; d.next += stepDur;
    }
  }, 25);
  S.demo = d;
  $("#demoBtn").setAttribute("aria-pressed", "true");
  $("#demoBtn").textContent = "Stop demo";
}
function stopDemo() {
  if (!S.demo) return;
  clearInterval(S.demo.timer); S.demo = null;
  S.engine && S.engine.releaseAll();
  $("#demoBtn").setAttribute("aria-pressed", "false");
  $("#demoBtn").textContent = "Demo";
}

/* a whole new set of sounds (opening a project) */
function replaceSound(state) {
  S.state = mergeState(state);
  if (S.engine) { S.engine.state = S.state; S.engine.applyAll(); }
  buildPresetChips(); buildPads(); buildKitChips(); buildHandpan();
  for (const w of Object.values(S.knobs)) w.render();
  $("#scaleSel").value = S.state.hand.scale; $("#rootSel").value = String(S.state.hand.root);
  if (S.prefs.soundMode === "advanced") renderAdvanced();
  save();
}

/* ================================================================ misc */
function toast(msg, kind = "") {
  const t = el("div", { class: `toast ${kind}`, role: kind === "err" ? "alert" : "status", text: msg });
  $("#toasts").append(t);
  setTimeout(() => t.remove(), 4000);
}

function setupTabs() {
  const show = v => {
    $$(".tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.view === v)));
    $$(".view").forEach(s => { s.hidden = s.id !== `view-${v}`; });
    S.prefs.view = v; store(KEY_PREFS, S.prefs);
    if (v === "studio") Studio.shown();
  };
  $$(".tabs button").forEach(b => b.addEventListener("click", () => show(b.dataset.view)));
  show(S.prefs.view || "play");
}

let deferredInstall = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredInstall = e; $("#installBtn").hidden = false; });
window.addEventListener("appinstalled", () => { $("#installBtn").hidden = true; $("#installHint").textContent = "Installed. Open it from your home screen."; });

function init() {
  S.state = mergeState(load(KEY_STATE, null));
  S.map = load(KEY_MAP, null) || { knobs: new Array(16).fill(null), pads: {} };
  S.prefs = load(KEY_PREFS, {}) || {};
  $("#version").textContent = `Version ${VERSION}`;
  setupViz();
  Studio.setup();
  setupTabs();
  setupPlay();
  setupSound();
  setupAdvanced();
  setupRouting();
  renderMap();

  $("#startBtn").addEventListener("click", startAudio);
  $("#demoBtn").addEventListener("click", toggleDemo);
  $("#panicBtn").addEventListener("click", () => { stopDemo(); Studio.stop(true); S.engine && S.engine.panic(); });
  $("#connectBtn").addEventListener("click", () => connectMidi(true));
  $("#learnKnobs").addEventListener("click", () => { if (!S.midi) connectMidi(true); startLearn("knobs"); });
  $("#learnPads").addEventListener("click", () => { if (!S.midi) connectMidi(true); startLearn("pads"); });
  $("#clearMap").addEventListener("click", () => { S.map = { knobs: new Array(16).fill(null), pads: {} }; saveMap(); renderMap(); });
  const wl = $("#wakeLock");
  wl.checked = !!S.prefs.wake;
  wl.addEventListener("change", () => { S.prefs.wake = wl.checked; store(KEY_PREFS, S.prefs); if (wl.checked) requestWake(); else if (S.wake) S.wake.release(); });
  $("#installBtn").addEventListener("click", async () => { if (deferredInstall) { deferredInstall.prompt(); deferredInstall = null; $("#installBtn").hidden = true; } });

  if (S.prefs.midi) connectMidi(false);     // reconnect without asking again
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    // when a new version takes over, reload once so the new files are used right away
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || reloaded) return;
      if (window.Studio && Studio.playing()) return;      // don't cut a take; the next start picks it up
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(r => r.update()).catch(() => {});
  }
}

window.__app = S;
window.addEventListener("DOMContentLoaded", init);
