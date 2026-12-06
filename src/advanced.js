"use strict";
/* Advanced sound page: every parameter of the channel strips, the custom
   synth voices, the drum pads and the master bus. Built from SynthLib.ADV_SPEC,
   kept separate from the basic four-knob cards. */

const ADV_INSTS = [["bass", "Bass"], ["melody", "Melody"], ["drums", "Drums"], ["hand", "Handpan"], ["master", "Master"]];
const KEY_PATCHES = "bsynth.patches.v1";

/* ------------------------------------------------------ value mapping */
function to01(spec, v) {
  if (spec.curve === "log") return Math.log(v / spec.min) / Math.log(spec.max / spec.min);
  return (v - spec.min) / (spec.max - spec.min);
}
function from01(spec, x) {
  let v = spec.curve === "log" ? spec.min * Math.pow(spec.max / spec.min, x) : spec.min + x * (spec.max - spec.min);
  if (spec.step) v = Math.round(v / spec.step) * spec.step;
  return Math.max(spec.min, Math.min(spec.max, v));
}
function fmtValue(spec, v) {
  const sign = x => (x > 0 ? "+" : x < 0 ? "−" : "");
  switch (spec.unit) {
    case "Hz": return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`;
    case "s": return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
    case "ms": return v < 0.01 ? `${(v * 1000).toFixed(1)} ms` : `${Math.round(v * 1000)} ms`;
    case "dB": return spec.key === "vol" && v <= -39.5 ? "Off" : `${sign(v)}${Math.abs(v).toFixed(1)} dB`;
    case "st": return `${sign(v)}${Math.abs(Math.round(v))} st`;
    case "oct": return `${sign(v)}${Math.abs(Math.round(v))} oct`;
    case "ct": return `${Math.round(v)} ct`;
    case "pan": return Math.abs(v) < 0.02 ? "C" : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`;
    case "×": return `${v.toFixed(2)}×`;
    case ":1": return `${v.toFixed(1)}:1`;
    case "bit": return v >= 15.5 ? "Off" : `${Math.round(v)} bit`;
    case "%": return spec.min < 0 ? `${sign(v)}${Math.abs(Math.round(v * 100))}%` : `${Math.round(v * 100)}%`;
    default: return String(Math.round(v * 100) / 100);
  }
}

/* where each panel's values live, and how to push them to the engine */
function advTarget(inst, area) {
  const st = S.state[inst];
  if (area === "voice") return { obj: st.voice, defs: L.voiceDefaults(inst), apply: () => apply(inst) };
  if (area === "master") return { obj: st.adv, defs: L.masterAdvDefaults(), apply: () => apply("master") };
  if (area === "pad") return { obj: st.pads[S.advPad || 0], defs: L.padDefaults(), apply: () => apply("drums") };
  return { obj: st.adv, defs: L.stripDefaults(), apply: () => apply(inst) };
}

/* what an "Auto" knob currently follows */
function autoValue(inst, key) {
  if (key === "rev") return S.state[inst].space * (inst === "drums" ? 0.8 : 1);
  if (key === "del") { const s = S.state[inst].space * (inst === "drums" ? 0.8 : 1); return s * s; }
  if (key === "delFb") return 0.25 + S.state.master.delay * 0.4;
  return 0;
}

/* ----------------------------------------------------------- controls */
function advControl(inst, area, spec) {
  const tgt = () => advTarget(inst, area);
  const commit = () => { tgt().apply(); save(); };
  if (spec.kind === "select") {
    const sel = el("select", { "aria-label": spec.label });
    for (const [v, label] of spec.options) sel.append(el("option", { value: v }, label));
    sel.value = tgt().obj[spec.key];
    sel.addEventListener("change", () => { tgt().obj[spec.key] = sel.value; commit(); });
    S.advWidgets.push({ render: () => { sel.value = tgt().obj[spec.key]; } });
    return el("label", { class: "field adv-sel" }, spec.label, sel);
  }
  if (spec.kind === "toggle") {
    const b = el("button", { type: "button", class: "toggle", "aria-pressed": String(!!tgt().obj[spec.key]) }, spec.label);
    const render = () => b.setAttribute("aria-pressed", String(!!tgt().obj[spec.key]));
    b.addEventListener("click", () => { tgt().obj[spec.key] = !tgt().obj[spec.key]; render(); commit(); });
    S.advWidgets.push({ render });
    return b;
  }
  if (spec.kind === "steps") {
    const box = el("div", { class: "steps", role: "group", "aria-label": spec.label });
    const cells = [];
    for (let i = 0; i < 16; i++) {
      const c = el("button", { type: "button", class: i % 4 === 0 ? "beat" : "", "aria-label": `Step ${i + 1}` });
      c.addEventListener("click", () => { const arr = tgt().obj[spec.key]; arr[i] = arr[i] ? 0 : 1; render(); commit(); });
      cells.push(c); box.append(c);
    }
    const render = () => { const arr = tgt().obj[spec.key]; cells.forEach((c, i) => c.setAttribute("aria-pressed", String(!!arr[i]))); };
    render();
    S.advWidgets.push({ render });
    return box;
  }
  // knob
  const isAuto = () => spec.auto && tgt().obj[spec.key] == null;
  const value = () => (isAuto() ? autoValue(inst, spec.key) : tgt().obj[spec.key]);
  const w = knobWidget({
    label: spec.label, aria: `${inst} ${spec.label}`, small: true, bipolar: spec.min < 0 && spec.max > 0,
    get01: () => to01(spec, value()),
    set01: x => { tgt().obj[spec.key] = from01(spec, x); commit(); },
    text: () => (isAuto() ? `Auto` : fmtValue(spec, value())),
    isAuto,
    onReset: () => { const d = tgt().defs[spec.key]; tgt().obj[spec.key] = d === undefined ? null : d; commit(); },
  });
  w.spec = spec;
  if (spec.auto) w.root.title = `Auto follows ${spec.auto}. Double-tap to go back to Auto.`;
  S.advWidgets.push(w);
  S.advKnobList.push(w);
  return w.root;
}

function advSection(inst, area, sec, extraHead) {
  const knobs = el("div", { class: "adv-knobs" });
  const top = el("div", { class: "adv-top" });
  for (const spec of sec.items) {
    const ctl = advControl(inst, area, spec);
    (spec.kind === "knob" ? knobs : top).append(ctl);
  }
  const reset = el("button", { type: "button", class: "btn small ghost", title: "Reset this section" }, "Reset");
  reset.addEventListener("click", () => {
    const t = advTarget(inst, area);
    for (const spec of sec.items) t.obj[spec.key] = JSON.parse(JSON.stringify(t.defs[spec.key] === undefined ? null : t.defs[spec.key]));
    t.apply(); save(); refreshAdvanced();
  });
  return el("article", { class: `card adv-sec sec-${sec.id}` },
    el("header", { class: "card-head" }, el("h2", { text: sec.title }), extraHead || null, reset),
    top.childNodes.length ? top : null, knobs);
}

/* --------------------------------------------------------------- page */
function renderAdvanced() {
  const box = $("#advPanel");
  const inst = S.prefs.advInst || "bass";
  S.advWidgets = [];
  S.advKnobList = [];
  box.replaceChildren();
  $$("#advInst button").forEach(b => b.setAttribute("aria-checked", String(b.dataset.inst === inst)));
  const grid = el("div", { class: "adv-grid" });

  if (inst === "master") {
    for (const sec of L.ADV_SPEC.master) grid.append(advSection("master", "master", sec));
    box.append(patchBar("master"), grid);
    finishAdvanced();
    return;
  }

  if (inst === "bass" || inst === "melody") {
    const v = S.state[inst].voice;
    const seg = el("div", { class: "seg", role: "radiogroup", "aria-label": "Sound engine" });
    for (const [on, label] of [[false, "Preset sound"], [true, "Custom synth"]]) {
      seg.append(el("button", { type: "button", role: "radio", "aria-checked": String(v.on === on),
        onclick: () => { v.on = on; apply(inst); save(); buildPresetChips(); renderAdvanced(); } }, label));
    }
    const note = v.on ? "Two oscillators, sub and noise into a filter with its own envelopes. The basic Space knob still sets reverb and delay."
      : `Playing the "${(inst === "bass" ? L.BASS_PRESETS[S.state.bass.preset] : L.MELODY_PRESETS[S.state.melody.preset]).name}" preset. Switch to Custom synth to build the sound from oscillators. Everything below works with both.`;
    box.append(el("div", { class: "adv-engine" }, el("b", { text: "Engine" }), seg, el("span", { class: "hint", text: note })));
    if (v.on) {
      const vg = el("div", { class: "adv-grid" });
      for (const sec of L.ADV_SPEC.voice) {
        if (sec.id === "glide" && inst === "melody") continue;
        vg.append(advSection(inst, "voice", sec));
      }
      box.append(el("h3", { text: "Voice" }), vg);
    }
  }

  if (inst === "drums") box.append(el("h3", { text: "Pads" }), padEditor());
  for (const sec of L.ADV_SPEC.strip) grid.append(advSection(inst, "strip", sec));
  box.prepend(patchBar(inst));
  box.append(el("h3", { text: "Channel: filter, modulation and effects" }), grid);
  finishAdvanced();
}

function finishAdvanced() {
  // the BeatStep's 16 knobs can drive the first 16 knobs on this page
  const on = !!S.prefs.advHw && S.prefs.soundMode === "advanced";
  S.advKnobList.forEach((w, i) => { w.hw.hidden = !(on && i < 16); w.hw.textContent = `K${i + 1}`; });
}

function refreshAdvanced() {
  if (!S.advWidgets) return;
  for (const w of S.advWidgets) w.render();
}

function padEditor() {
  const names = L.DRUM_KITS[S.state.drums.kit];
  const sel = S.advPad || 0;
  const pads = el("div", { class: "pad-pick" });
  names.forEach((p, i) => {
    const pp = S.state.drums.pads[i];
    const changed = pp.tune || pp.decay !== 1 || pp.level !== 1 || pp.pan || pp.mute;
    pads.append(el("button", { type: "button", class: `${i === sel ? "sel" : ""}${pp.mute ? " muted" : ""}${changed ? " changed" : ""}`, "data-i": i,
      onclick: () => { S.advPad = i; renderAdvanced(); if (ready()) S.engine.drumHit(i, 105, now()); } }, `${i + 1} · ${p.name}`));
  });
  const knobs = el("div", { class: "adv-knobs" }), top = el("div", { class: "adv-top" });
  for (const spec of L.ADV_SPEC.pad) (spec.kind === "knob" ? knobs : top).append(advControl("drums", "pad", spec));
  const resetAll = el("button", { type: "button", class: "btn small ghost" }, "Reset all pads");
  resetAll.addEventListener("click", () => { S.state.drums.pads = S.state.drums.pads.map(() => L.padDefaults()); apply("drums"); save(); renderAdvanced(); });
  const audition = el("button", { type: "button", class: "btn small" }, "▶ Hear it");
  audition.addEventListener("click", () => { if (ready()) S.engine.drumHit(sel, 110, now()); });
  return el("div", { class: "card pad-ed" }, pads,
    el("div", { class: "pad-ctl" }, el("div", { class: "card-head" }, el("h2", { text: `Pad ${sel + 1}: ${names[sel].name}` }), audition, resetAll), top, knobs));
}

/* ------------------------------------------------------------ patches */
function loadPatches() { return load(KEY_PATCHES, {}) || {}; }
function patchOf(inst) {
  const s = JSON.parse(JSON.stringify(S.state[inst]));
  return s;
}
function patchBar(inst) {
  const all = loadPatches(), list = all[inst] || [];
  const chips = el("div", { class: "chips patches" });
  list.forEach((p, i) => {
    chips.append(el("span", { class: "patch" },
      el("button", { type: "button", onclick: () => {
        const keep = inst === "master" ? {} : {};
        S.state[inst] = Object.assign(L.defaultState()[inst], JSON.parse(JSON.stringify(p.data)), keep);
        L.ensureAdv(S.state);
        if (S.engine) S.engine.state = S.state;
        apply(inst); save(); buildPresetChips();
        if (inst === "drums") { buildPads(); buildKitChips(); }
        for (const w of Object.values(S.knobs)) w.render();
        renderAdvanced(); toast(`Loaded "${p.name}"`, "ok");
      } }, p.name),
      el("button", { type: "button", class: "x", "aria-label": `Delete ${p.name}`, onclick: () => {
        if (!confirmTap(`del-${inst}-${i}`)) return toast(`Tap ✕ again to delete "${p.name}"`);
        all[inst].splice(i, 1); store(KEY_PATCHES, all); renderAdvanced();
      } }, "✕")));
  });
  const saveBtn = el("button", { type: "button", class: "btn small" }, "Save sound…");
  saveBtn.addEventListener("click", () => {
    const name = (prompt("Name for this sound", `My ${inst} ${list.length + 1}`) || "").trim();
    if (!name) return;
    all[inst] = [...list.filter(p => p.name !== name), { name, data: patchOf(inst) }];
    store(KEY_PATCHES, all); renderAdvanced(); toast(`Saved "${name}"`, "ok");
  });
  const resetBtn = el("button", { type: "button", class: "btn small ghost" }, "Reset advanced");
  resetBtn.addEventListener("click", () => {
    if (!confirmTap(`reset-${inst}`)) return toast("Tap again to reset every advanced setting here");
    const st = S.state[inst];
    if (inst === "master") st.adv = L.masterAdvDefaults();
    else {
      st.adv = L.stripDefaults();
      if (st.voice) st.voice = L.voiceDefaults(inst);
      if (inst === "drums") st.pads = st.pads.map(() => L.padDefaults());
    }
    apply(inst); save(); buildPresetChips(); renderAdvanced();
  });
  return el("div", { class: "patch-bar" }, el("span", { class: "hint", text: "My sounds" }), chips, saveBtn, resetBtn);
}

/* two taps within 3 s confirm a destructive action (no blocking dialogs) */
function confirmTap(id) {
  const t = performance.now();
  if (S._confirm && S._confirm.id === id && t - S._confirm.t < 3000) { S._confirm = null; return true; }
  S._confirm = { id, t };
  return false;
}

/* hardware knob k (0..15) while the advanced page is showing */
function advKnobCC(k, m, val) {
  const w = S.advKnobList && S.advKnobList[k];
  if (!w) return false;
  if (m.mode === "absolute") { w.set(val / 127, true); return true; }
  let delta = m.mode === "relative_64" ? val - 64 : m.mode === "relative_2c" ? (val < 64 ? val : val - 128) : ((val & 64) ? -(val & 63) : (val & 63));
  if (m.invert) delta = -delta;
  w.set(w.get01() + delta * 0.008, true);
  return true;
}

function setupAdvanced() {
  const seg = $("#soundMode");
  const show = mode => {
    S.prefs.soundMode = mode; store(KEY_PREFS, S.prefs);
    seg.querySelectorAll("button").forEach(b => b.setAttribute("aria-checked", String(b.dataset.mode === mode)));
    $("#basicCards").hidden = mode !== "basic";
    $("#advPanel").hidden = mode !== "advanced";
    $("#advInst").hidden = mode !== "advanced";
    $("#advHwWrap").hidden = mode !== "advanced";
    if (mode === "advanced") renderAdvanced();
  };
  seg.querySelectorAll("button").forEach(b => b.addEventListener("click", () => show(b.dataset.mode)));
  const chips = $("#advInst");
  for (const [k, label] of ADV_INSTS) {
    chips.append(el("button", { type: "button", role: "radio", "data-inst": k, "aria-checked": "false",
      onclick: () => { S.prefs.advInst = k; store(KEY_PREFS, S.prefs); renderAdvanced(); } }, label));
  }
  const hw = $("#advHw");
  hw.checked = !!S.prefs.advHw;
  hw.addEventListener("change", () => { S.prefs.advHw = hw.checked; store(KEY_PREFS, S.prefs); finishAdvanced(); });
  show(S.prefs.soundMode || "basic");
}
