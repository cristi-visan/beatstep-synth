"use strict";
/* Studio: a song made of tracks, each playing one of the instruments.
   Transport with loop, metronome and count-in; recording from the BeatStep
   (or the screen) into armed tracks; an arrangement overview and a piano roll
   to edit every note; undo; MIDI and WAV export; project files. */

const Studio = (() => {
  const KEY_SONG = "bsynth.song.v1";
  const INST = {
    drums: { name: "Drums", color: "#7fd6ff", pads: true },
    bass: { name: "Bass", color: "#ff5c3c" },
    melody: { name: "Melody", color: "#ffb347" },
    hand: { name: "Handpan", color: "#ffd678", pads: true },
  };
  const GRIDS = { "1/4": 1, "1/8": 0.5, "1/16": 0.25, "1/32": 0.125, "1/8t": 1 / 3, "1/16t": 1 / 6 };
  const NN = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "Bb", "B"];
  const ICON = {
    play: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z" fill="currentColor"/></svg>',
  };
  const nName = n => NN[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v));

  let song = null, selTrack = null, nextId = 1;
  const sel = new Set();                 // selected note ids in the selected track
  let clipboard = [];
  const hist = { undo: [], redo: [], last: "" };

  /* ============================================================ model */
  function newTrack(inst, name) {
    return { id: `t${nextId++}`, name: name || INST[inst].name, inst, mute: false, solo: false, arm: false, transpose: 0, gate: 1, notes: [] };
  }
  function note(n, s, l, v) { return { id: nextId++, n, s, l, v }; }

  function demoSong() {
    const D = L.DEMO, sixteenth = 0.25;
    const s = { v: 1, name: "Dark groove", bpm: D.bpm, bars: 8, swing: 0, grid: "1/16", loop: { on: true, start: 0, end: 4 },
      metro: false, countIn: true, recMode: "overdub", recQ: "off", recAll: true, followExt: true, latComp: true, follow: true, tracks: [] };
    const dr = newTrack("drums"), bs = newTrack("bass"), md = newTrack("melody"), hp = newTrack("hand");
    for (const rep of [0, 8]) {                 // the 2-bar demo, twice
      for (let i = 0; i < D.steps; i++) {
        const b = rep + i * sixteenth;
        for (const pad of D.drums[i] || []) dr.notes.push(note(pad, b, sixteenth, pad === 3 ? (i % 4 === 0 ? 95 : 72) : 110));
        if (D.bass[i] !== undefined) bs.notes.push(note(D.bass[i], b, sixteenth * 1.6, 105));
        if (D.melody[i] !== undefined) md.notes.push(note(D.melody[i], b, sixteenth * 1.8, 90));
      }
    }
    hp.notes.push(note(0, 0, 1, 100), note(4, 6, 1, 90), note(2, 8, 1, 100), note(6, 12, 1, 85), note(5, 14.5, 1, 80));
    s.tracks = [dr, bs, md, hp];
    return s;
  }

  function emptySong() {
    const s = demoSong();
    Object.assign(s, { name: "New song", bpm: 110, bars: 8, loop: { on: true, start: 0, end: 4 } });
    for (const t of s.tracks) t.notes = [];
    return s;
  }

  function normalize(s) {
    const d = emptySong();
    s = Object.assign(d, s || {});
    s.loop = Object.assign({ on: true, start: 0, end: 4 }, s.loop || {});
    if (!GRIDS[s.grid]) s.grid = "1/16";
    s.tracks = (s.tracks || []).filter(t => INST[t.inst]).map(t => {
      const tr = Object.assign(newTrack(t.inst), t, { id: `t${nextId++}` });
      tr.notes = (t.notes || []).filter(n => isFinite(n.s) && isFinite(n.n)).map(n => note(n.n, Math.max(0, n.s), Math.max(1 / 64, n.l || 0.25), clampN(n.v || 100, 1, 127)));
      return tr;
    });
    if (!s.tracks.length) s.tracks.push(newTrack("melody"));
    s.bars = clampN(Math.round(s.bars) || 8, 1, 256);
    return s;
  }

  const plain = () => JSON.stringify(song, (k, v) => (k === "id" || k === "_pass" || k === "_lap" ? undefined : v));
  let saveT = null;
  function saveSong() { clearTimeout(saveT); saveT = setTimeout(() => store(KEY_SONG, JSON.parse(plain())), 300); }

  /* every finished edit: one undo step */
  function commit() {
    const now = plain();
    if (now === hist.last) return;
    hist.undo.push(hist.last);
    if (hist.undo.length > 100) hist.undo.shift();
    hist.redo = [];
    hist.last = now;
    saveSong();
    updateButtons();
  }
  function restore(json) {
    const keepSel = song && song.tracks.indexOf(track());
    song = normalize(JSON.parse(json));
    hist.last = plain();
    selTrack = (song.tracks[keepSel] || song.tracks[0]).id;
    sel.clear();
    saveSong(); renderAll();
  }
  function undo() { if (!hist.undo.length) return; hist.redo.push(hist.last); restore(hist.undo.pop()); }
  function redo() { if (!hist.redo.length) return; hist.undo.push(hist.last); restore(hist.redo.pop()); }

  const track = () => song.tracks.find(t => t.id === selTrack) || song.tracks[0];
  const grid = () => GRIDS[song.grid] || 0.25;
  const endBeat = () => song.bars * 4;

  /* ======================================================== transport */
  const T = { playing: false, rec: false, cursor: 0, cursorTime: 0, anchors: [], offs: [], timer: null, held: new Map(),
    pass: 0, recFrom: 0, lastClear: 0, pos: 0, stepPos: 0, stepT: 0 };

  function audible(tr) {
    const solo = song.tracks.some(t => t.solo);
    return solo ? tr.solo : !tr.mute;
  }
  function swung(s) {
    const x = s * 4, odd = Math.abs(x - Math.round(x)) < 0.02 && Math.round(x) % 2 === 1;
    return odd ? s + song.swing / 12 : s;
  }

  /* all note events in [b0, b1) as audio times */
  function collect(b0, b1, t0, bps, out) {
    for (const tr of song.tracks) {
      if (!audible(tr)) continue;
      for (const n of tr.notes) {
        if (n.s < b0 || n.s >= b1 || (T.rec && n._pass === T.pass && n._lap === T.lap)) continue;   // don't double what's being played in right now
        const t = t0 + (swung(n.s) - b0) / bps;
        out.push({ t, on: true, tr, n });
        if (tr.inst === "bass" || tr.inst === "melody") T.offs.push({ t: t + Math.max(0.02, (n.l * tr.gate) / bps - 0.004), on: false, tr, n });
      }
    }
  }

  function fire(e) {
    const E = S.engine, tr = e.tr, n = e.n;
    if (tr.inst === "drums") return E.drumHit(clampN(Math.round(n.n), 0, 15), n.v, e.t);
    if (tr.inst === "hand") return E.handHit(clampN(Math.round(n.n), 0, 15), n.v, e.t);
    const key = clampN(n.n + tr.transpose, 0, 127);
    if (tr.inst === "bass") return e.on ? E.bassOn(key, n.v, e.t) : E.bassOff(key, e.t);
    return e.on ? E.melodyOn(key, n.v, e.t) : E.melodyOff(key, e.t);
  }

  function tick() {
    if (!T.playing || !S.engine) return;
    const bps = song.bpm / 60, horizon = now() + 0.12, events = [];
    let guard = 0;
    while (T.cursorTime < horizon && guard++ < 64) {
      const loopOn = song.loop.on && song.loop.end > song.loop.start;
      const end = loopOn && T.cursor < song.loop.end * 4 + 1e-9 ? song.loop.end * 4 : endBeat();
      let segEnd = T.cursor + (horizon - T.cursorTime) * bps, wrap = false;
      if (segEnd >= end) { segEnd = Math.max(T.cursor, end); wrap = true; }
      if (T.cursor >= 0 || segEnd > 0) collect(Math.max(0, T.cursor), segEnd, T.cursorTime + Math.max(0, -T.cursor) / bps, bps, events);
      // metronome and count-in
      for (let k = Math.ceil(T.cursor - 1e-9); k < segEnd; k++) {
        if (song.metro || (T.rec && !T.wrapped && k < T.recFrom)) S.engine.click(T.cursorTime + (k - T.cursor) / bps, ((k % 4) + 4) % 4 === 0);
      }
      T.anchors.push({ t: T.cursorTime, beat: T.cursor });
      T.cursorTime += (segEnd - T.cursor) / bps;
      T.cursor = segEnd;
      if (wrap) {
        if (loopOn && end === song.loop.end * 4) { closeHeld(end); T.cursor = song.loop.start * 4; T.wrapped = true; T.lap++; T.anchors.push({ t: T.cursorTime, beat: T.cursor }); }
        else { stopAt(T.cursorTime); break; }
      }
    }
    // note-offs that are now inside the window, in time order with the note-ons
    const due = T.offs.filter(o => o.t < horizon);
    T.offs = T.offs.filter(o => o.t >= horizon);
    events.push(...due);
    events.sort((a, b) => a.t - b.t || (a.on === b.on ? 0 : a.on ? 1 : -1));
    for (const e of events) fire(e);
    // keep anchors short
    const old = now() - 3;
    while (T.anchors.length > 2 && T.anchors[1].t < old) T.anchors.shift();
    if (T.rec && song.recMode === "replace") replaceSweep();
  }

  /* the beat that was playing at audio time t */
  function beatAt(t) {
    let a = T.anchors[0];
    for (const x of T.anchors) { if (x.t <= t + 1e-6) a = x; else break; }
    if (!a) return T.cursor;
    return a.beat + (t - a.t) * song.bpm / 60;
  }
  const heard = () => now() - (song.latComp && S.ctx ? (S.ctx.baseLatency || 0) + (S.ctx.outputLatency || 0) : 0);

  async function play(from) {
    if (!S.engine) await startAudio();
    if (!S.engine) return;
    if (S.demo) stopDemo();
    if (T.playing) stop(true);
    const bps = song.bpm / 60;
    let start = from !== undefined ? from : T.pos;
    if (start >= endBeat()) start = 0;
    if (T.rec) {
      T.recFrom = start;
      T.pass++;
      T.lastClear = start;
      if (song.countIn) start -= 4;
    }
    S.engine.setTempo(song.bpm);
    T.playing = true;
    T.wrapped = false;
    T.lap = 0;
    T.cursor = start;
    T.cursorTime = now() + 0.06;
    T.anchors = [{ t: T.cursorTime, beat: start }];
    T.offs = [];
    S.engine.setGrid(T.cursorTime - start / bps);
    T.timer = setInterval(tick, 25);
    tick();
    updateButtons();
    loop();
  }

  function stop(keepPos) {
    if (!T.playing) { if (!keepPos) { T.pos = song.loop.on ? song.loop.start * 4 : 0; drawAll(); } return; }
    const posNow = Math.max(0, beatAt(heard()));
    clearInterval(T.timer); T.timer = null;
    T.playing = false;
    const t = now();
    for (const o of T.offs) if (!o.on) fire({ ...o, t });
    T.offs = [];
    if (S.engine) S.engine.releaseAll();
    if (T.rec) finishRecording(posNow);
    T.pos = keepPos ? posNow : T.pos;
    updateButtons(); drawAll();
  }
  function stopAt(t) { setTimeout(() => stop(false), Math.max(0, (t - now()) * 1000)); }
  function seek(beat) {
    T.pos = clampN(beat, 0, endBeat());
    if (T.playing) play(T.pos); else drawAll();
  }

  /* ======================================================== recording */
  function recTargets(inst) {
    let ts = song.tracks.filter(t => t.arm && t.inst === inst);
    if (!ts.length && song.recAll) {
      let t = song.tracks.find(x => x.inst === inst);
      if (!t) { t = newTrack(inst); song.tracks.push(t); renderTracks(); }
      ts = [t];
    }
    return ts;
  }

  function wrapBeat(b) {
    if (song.loop.on && song.loop.end > song.loop.start && b >= song.loop.end * 4) {
      const L0 = song.loop.start * 4, len = (song.loop.end - song.loop.start) * 4;
      return L0 + ((b - L0) % len);
    }
    return b;
  }

  /* a note from the BeatStep or the screen; n = MIDI note (bass, melody) or pad index (drums, hand) */
  function input(inst, on, n, vel) {
    if (!song) return;
    if (!T.playing && T.step && on) return stepInput(inst, n, vel);
    if (!T.playing || !T.rec) return;
    let b = wrapBeat(beatAt(heard()));
    if (!T.wrapped && b < T.recFrom - 0.05) return;   // still counting in
    b = Math.max(0, b);
    const q = GRIDS[song.recQ];
    const key = `${inst}:${n}`;
    if (on) {
      const s = q ? Math.round(b / q) * q : b;
      const sustained = inst === "bass" || inst === "melody";
      const made = recTargets(inst).map(tr => {
        const nn = note(sustained ? n - tr.transpose : n, wrapBeat(s), sustained ? 0.125 : grid(), vel);
        nn._pass = T.pass; nn._lap = T.lap;
        tr.notes.push(nn);
        return nn;
      });
      if (sustained && made.length) T.held.set(key, { notes: made, start: b });
    } else if (T.held.has(key)) {
      const h = T.held.get(key);
      T.held.delete(key);
      let len = b - h.start;
      if (len <= 0) len = (song.loop.end * 4) - h.start;
      for (const nn of h.notes) nn.l = Math.max(1 / 32, q ? Math.max(q, Math.round(len / q) * q) : len);
    }
    drawAll();
  }

  function closeHeld(atBeat) {
    for (const h of T.held.values()) for (const nn of h.notes) nn.l = Math.max(1 / 32, atBeat - h.start);
    T.held.clear();
  }

  function replaceSweep() {
    const b = wrapBeat(beatAt(heard()));
    const sweep = (a, z) => {
      for (const tr of song.tracks) {
        if (!(tr.arm || (song.recAll && !song.tracks.some(t => t.arm)))) continue;
        tr.notes = tr.notes.filter(n => n._pass === T.pass || n.s < a || n.s >= z);
      }
    };
    if (!T.wrapped && b < T.recFrom) return;
    if (b >= T.lastClear) sweep(T.lastClear, b);
    else { sweep(T.lastClear, song.loop.end * 4); sweep(song.loop.start * 4, b); }
    T.lastClear = b;
  }

  function finishRecording(at) {
    closeHeld(at);
    for (const tr of song.tracks) for (const n of tr.notes) { delete n._pass; delete n._lap; }
    T.rec = false;
    commit();
    renderTracks();
  }

  function toggleRec() {
    if (T.playing && !T.rec) { T.rec = true; T.wrapped = false; T.recFrom = wrapBeat(beatAt(heard())); T.pass++; T.lastClear = T.recFrom; updateButtons(); return; }
    if (T.rec) { if (T.playing) { finishRecording(beatAt(heard())); } else T.rec = false; updateButtons(); return; }
    T.rec = true;
    play();
  }

  /* step input: with Step on and the transport stopped, each note lands on the cursor and the cursor moves on */
  function stepInput(inst, n, vel) {
    const tr = track();
    if (tr.inst !== inst) { toast(`Step input writes to the selected track (${tr.name}). Select a ${INST[inst].name} track.`); return; }
    const t = performance.now();
    const at = t - T.stepT < 80 ? T.stepAt : Math.min(T.pos, endBeat() - grid());     // notes close together make a chord
    T.stepAt = at; T.stepT = t;
    tr.notes.push(note(INST[inst].pads ? n : n - tr.transpose, at, grid(), vel));
    clearTimeout(T.stepTimer);
    T.stepTimer = setTimeout(() => { T.pos = Math.min(endBeat() - grid(), T.stepAt + grid()); commit(); drawAll(); }, 90);
    drawAll();
  }

  /* MIDI transport from the BeatStep: 0xFA start, 0xFB continue, 0xFC stop */
  function external(status) {
    if (!song || !song.followExt) return;
    if (status === 0xFA) play(song.loop.on ? song.loop.start * 4 : 0);
    else if (status === 0xFB) play();
    else if (status === 0xFC) stop(true);
  }
  function externalTempo(bpm) {
    if (!song || !song.followExt || !bpm) return;
    if (Math.abs(song.bpm - bpm) >= 0.5) { song.bpm = Math.round(bpm * 10) / 10; if (S.engine) S.engine.setTempo(song.bpm); updateBpm(); saveSong(); }
  }

  /* ============================================================= UI */
  const view = { x0: 0, ppb: 60, y: 0, rowH: 18 };
  let roll, rg, arr, ag, dpr = 1;

  function renderAll() { renderTracks(); updateBpm(); updateButtons(); syncOptions(); fitView(true); drawAll(); }

  function updateBpm() { const i = $("#stBpm"); if (i && document.activeElement !== i) i.value = String(Math.round(song.bpm * 10) / 10); }

  function updateButtons() {
    const set = (id, on) => { const b = $(id); if (b) b.setAttribute("aria-pressed", String(!!on)); };
    set("#stPlay", T.playing); set("#stRec", T.rec); set("#stLoop", song.loop.on); set("#stMetro", song.metro);
    set("#stStep", T.step); set("#stFollow", song.follow); set("#stSnap", song.snap !== false);
    $("#stPlay").innerHTML = T.playing ? ICON.pause : ICON.play;
    $("#stPlay").setAttribute("aria-label", T.playing ? "Pause" : "Play");
    $("#stUndo").disabled = !hist.undo.length;
    $("#stRedo").disabled = !hist.redo.length;
    $("#stGrid").value = song.grid;
    $$("#stTool button").forEach(b => b.setAttribute("aria-checked", String(b.dataset.tool === (S.prefs.tool || "draw"))));
    $("#view-studio").classList.toggle("recording", T.rec);
  }

  function renderTracks() {
    const box = $("#stTracks");
    box.replaceChildren();
    song.tracks.forEach((tr, i) => {
      const isSel = tr.id === selTrack;
      const instSel = el("select", { "aria-label": `${tr.name} instrument` });
      for (const [k, v] of Object.entries(INST)) instSel.append(el("option", { value: k }, v.name));
      instSel.value = tr.inst;
      instSel.addEventListener("change", () => { convertTrack(tr, instSel.value); commit(); renderAll(); });
      const btn = (label, key, title, cls = "") => el("button", { type: "button", class: `tb ${cls}`, title, "aria-label": `${title} ${tr.name}`, "aria-pressed": String(!!tr[key]),
        onclick: ev => { ev.stopPropagation(); tr[key] = !tr[key]; if (key !== "arm") commit(); else saveSong(); renderTracks(); drawAll(); } }, label);
      const row = el("div", { class: `trow${isSel ? " sel" : ""}`, style: `--c:${INST[tr.inst].color}`, "data-i": i,
        onclick: () => { if (selTrack !== tr.id) { selTrack = tr.id; sel.clear(); renderTracks(); fitView(true); drawAll(); } } },
        el("span", { class: "tstripe" }),
        el("button", { type: "button", class: "tname", title: "Rename", onclick: ev => { ev.stopPropagation(); renameTrack(tr); } }, tr.name),
        instSel,
        el("div", { class: "tbtns" }, btn("M", "mute", "Mute"), btn("S", "solo", "Solo"), btn("●", "arm", "Record into", "arm")),
        el("button", { type: "button", class: "tb more", "aria-label": `More for ${tr.name}`, onclick: ev => { ev.stopPropagation(); trackMenu(tr, ev.currentTarget); } }, "⋯"));
      box.append(row);
    });
    if (song.tracks.length < 16) {
      const add = el("select", { class: "add-track", "aria-label": "Add a track" }, el("option", { value: "" }, "+ Add track"));
      for (const [k, v] of Object.entries(INST)) add.append(el("option", { value: k }, v.name));
      add.addEventListener("change", () => {
        if (!add.value) return;
        const t = newTrack(add.value, `${INST[add.value].name} ${song.tracks.filter(x => x.inst === add.value).length + 1}`);
        song.tracks.push(t); selTrack = t.id; sel.clear(); commit(); renderAll();
      });
      box.append(el("div", { class: "trow add" }, add));
    }
    sizeArr(); drawArr();
  }

  function renameTrack(tr) {
    const name = (prompt("Track name", tr.name) || "").trim();
    if (name) { tr.name = name.slice(0, 32); commit(); renderTracks(); }
  }

  function trackMenu(tr, anchor) {
    const m = $("#stMenuPop");
    const i = song.tracks.indexOf(tr);
    const act = (label, fn) => el("button", { type: "button", onclick: () => { m.hidden = true; fn(); } }, label);
    m.replaceChildren(
      el("div", { class: "pop-title", text: tr.name }),
      el("label", { class: "field inline" }, "Transpose ", (() => {
        const s = el("select");
        for (let k = -24; k <= 24; k++) s.append(el("option", { value: String(k) }, k > 0 ? `+${k}` : String(k)));
        s.value = String(tr.transpose); s.disabled = !!INST[tr.inst].pads;
        s.addEventListener("change", () => { tr.transpose = +s.value; commit(); });
        return s;
      })()),
      el("label", { class: "field inline" }, "Note length ", (() => {
        const s = el("select");
        for (const g of [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]) s.append(el("option", { value: String(g) }, `${Math.round(g * 100)}%`));
        s.value = String(tr.gate); s.disabled = !!INST[tr.inst].pads;
        s.addEventListener("change", () => { tr.gate = +s.value; commit(); });
        return s;
      })()),
      act("Rename", () => renameTrack(tr)),
      act("Duplicate", () => {
        const c = JSON.parse(JSON.stringify(tr)); c.id = `t${nextId++}`; c.name = `${tr.name} copy`; c.notes = c.notes.map(n => note(n.n, n.s, n.l, n.v));
        song.tracks.splice(i + 1, 0, c); commit(); renderAll();
      }),
      act("Move up", () => { if (i > 0) { song.tracks.splice(i - 1, 0, song.tracks.splice(i, 1)[0]); commit(); renderAll(); } }),
      act("Move down", () => { if (i < song.tracks.length - 1) { song.tracks.splice(i + 1, 0, song.tracks.splice(i, 1)[0]); commit(); renderAll(); } }),
      act("Clear notes", () => { tr.notes = []; sel.clear(); commit(); drawAll(); }),
      act("Delete track", () => {
        if (song.tracks.length < 2) return toast("A song needs at least one track.");
        song.tracks.splice(i, 1); if (selTrack === tr.id) selTrack = song.tracks[Math.max(0, i - 1)].id; sel.clear(); commit(); renderAll();
      }));
    const r = anchor.getBoundingClientRect(), host = $("#view-studio").getBoundingClientRect();
    m.style.left = `${Math.max(8, Math.min(r.left - host.left, host.width - 230))}px`;
    m.style.top = `${r.bottom - host.top + 4}px`;
    m.hidden = false;
  }

  /* changing what a track plays keeps its rhythm: pads <-> pitches */
  function convertTrack(tr, inst) {
    const from = !!INST[tr.inst].pads, to = !!INST[inst].pads, defaultName = tr.name === INST[tr.inst].name;
    if (from && !to) tr.notes.forEach(n => { n.n = tr.inst === "hand" ? L.handpanNote(n.n, S.state.hand.scale, S.state.hand.root) : 36 + n.n; });
    if (!from && to) tr.notes.forEach(n => { n.n = ((Math.round(n.n) - 36) % 16 + 16) % 16; });
    tr.inst = inst;
    if (defaultName) tr.name = INST[inst].name;
  }

  /* ------------------------------------------------------------ rows */
  function rows(tr) {
    if (tr.inst === "drums") return L.DRUM_KITS[S.state.drums.kit].map((p, i) => ({ v: i, label: `${i + 1} ${p.name}` }));
    if (tr.inst === "hand") return Array.from({ length: 16 }, (_, i) => ({ v: i, label: `${i + 1} ${nName(L.handpanNote(i, S.state.hand.scale, S.state.hand.root))}` }));
    return null;
  }
  const KEYS_W = () => (track().inst === "drums" ? 104 : 64) * dpr;
  const RULER = () => 22 * dpr;
  const VELH = () => (roll && roll.clientHeight > 330 ? 60 : 40) * dpr;
  function rowCount(tr) { return INST[tr.inst].pads ? 16 : 128; }
  function rowOf(tr, n) { return INST[tr.inst].pads ? clampN(Math.round(n), 0, 15) : 127 - clampN(Math.round(n), 0, 127); }
  function valOfRow(tr, r) { return INST[tr.inst].pads ? clampN(r, 0, 15) : 127 - clampN(r, 0, 127); }

  function sizeCanvas(cv) {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(cv.clientWidth * dpr)), h = Math.max(1, Math.round(cv.clientHeight * dpr));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; return true; }
    return false;
  }

  function gridGeom() {
    const W = roll.width, H = roll.height, kw = KEYS_W(), top = RULER(), vh = VELH();
    return { W, H, kw, top, vh, gh: H - top - vh };
  }

  function fitView(resetY) {
    if (!roll || !roll.clientWidth) return;
    sizeCanvas(roll);
    const tr = track(), g = gridGeom();
    view.rowH = INST[tr.inst].pads ? Math.max(16 * dpr, Math.floor(g.gh / 16)) : Math.max(13 * dpr, Math.min(22 * dpr, Math.floor(g.gh / 24)));
    if (resetY) {
      if (INST[tr.inst].pads) view.y = 0;
      else {
        const ns = tr.notes.map(n => n.n);
        const mid = ns.length ? (Math.max(...ns) + Math.min(...ns)) / 2 : (tr.inst === "bass" ? 40 : 64);
        view.y = (127 - mid) * view.rowH - g.gh / 2;
      }
      if (!view.fitted) { view.ppb = Math.max(12 * dpr, (g.W - g.kw) / Math.min(endBeat(), 16)); view.x0 = 0; view.fitted = true; }
    }
    clampView();
  }
  function clampView() {
    const g = gridGeom(), tr = track();
    view.ppb = clampN(view.ppb, ((g.W - g.kw) / Math.max(4, endBeat() + 4)), 480 * dpr);
    view.x0 = clampN(view.x0, 0, Math.max(0, endBeat() - (g.W - g.kw) / view.ppb + 1));
    view.y = clampN(view.y, 0, Math.max(0, rowCount(tr) * view.rowH - g.gh));
  }

  const bx = b => KEYS_W() + (b - view.x0) * view.ppb;
  const xb = x => view.x0 + (x - KEYS_W()) / view.ppb;
  const ry = r => RULER() + r * view.rowH - view.y;
  const yr = y => Math.floor((y - RULER() + view.y) / view.rowH);

  /* ---------------------------------------------------------- drawing */
  let drawQueued = false;
  function drawAll() { if (drawQueued) return; drawQueued = true; requestAnimationFrame(() => { drawQueued = false; drawRoll(); drawArr(); drawPos(); }); }

  function playBeat() { return T.playing ? Math.max(0, wrapBeat(beatAt(heard()))) : T.pos; }

  function posText(b = playBeat()) {
    if (b < 0) return `Count-in ${Math.ceil(-b)}`;
    return `${Math.floor(b / 4) + 1}.${Math.floor(b % 4) + 1}.${Math.floor((b % 1) * 4) + 1}`;
  }
  function drawPos() { const p = $("#stPos"); if (p) p.textContent = T.playing && T.cursor < T.recFrom && T.rec ? `Count-in` : posText(); }

  function drawRoll() {
    if (!roll || !roll.clientWidth) return;
    sizeCanvas(roll);
    const g = rg, G = gridGeom(), tr = track(), color = INST[tr.inst].color, d = dpr;
    const { W, H, kw, top, vh, gh } = G;
    g.fillStyle = "#121318"; g.fillRect(0, 0, W, H);
    const nrows = rowCount(tr), labels = rows(tr);
    const r0 = Math.max(0, Math.floor(view.y / view.rowH)), r1 = Math.min(nrows, Math.ceil((view.y + gh) / view.rowH));
    // row backgrounds
    for (let r = r0; r < r1; r++) {
      const y = ry(r), v = valOfRow(tr, r), black = !labels && [1, 3, 6, 8, 10].includes(v % 12);
      g.fillStyle = black ? "#16171c" : (labels && r % 4 === 0 ? "#1b1c22" : "#1a1b21");
      g.fillRect(kw, y, W - kw, view.rowH);
      g.fillStyle = "#24262d"; g.fillRect(kw, y + view.rowH - 1, W - kw, 1);
    }
    // loop region and song end
    const ls = bx(song.loop.start * 4), le = bx(song.loop.end * 4);
    if (song.loop.on) { g.fillStyle = "rgba(255,138,61,0.05)"; g.fillRect(Math.max(kw, ls), top, Math.max(0, le - Math.max(kw, ls)), gh); }
    const se = bx(endBeat());
    if (se < W) { g.fillStyle = "rgba(0,0,0,0.45)"; g.fillRect(Math.max(kw, se), top, W - Math.max(kw, se), gh + vh); }
    // grid lines
    const q = grid(), b0 = Math.max(0, Math.floor(view.x0)), b1 = view.x0 + (W - kw) / view.ppb;
    const showQ = q * view.ppb >= 6 * d;
    for (let b = Math.floor(view.x0 / q) * q; b < b1; b += q) {
      if (b < 0) continue;
      const x = Math.round(bx(b)), isBar = Math.abs(b / 4 - Math.round(b / 4)) < 1e-6, isBeat = Math.abs(b - Math.round(b)) < 1e-6;
      if (!isBeat && !showQ) continue;
      g.fillStyle = isBar ? "#3a3d48" : isBeat ? "#2b2d35" : "#202228";
      g.fillRect(x, top, isBar ? 2 * d : 1 * d, gh);
    }
    // notes
    g.save(); g.beginPath(); g.rect(kw, top, W - kw, gh); g.clip();
    for (const n of tr.notes) {
      const r = rowOf(tr, n.n);
      if (r < r0 - 1 || r > r1) continue;
      const x = bx(n.s), w = Math.max(3 * d, (INST[tr.inst].pads ? Math.min(n.l, q) : n.l) * view.ppb), y = ry(r);
      if (x > W || x + w < kw) continue;
      const on = sel.has(n.id);
      g.globalAlpha = 0.45 + 0.55 * (n.v / 127);
      g.fillStyle = on ? "#ffffff" : color;
      g.fillRect(x + 1, y + 1, w - 2, view.rowH - 2);
      g.globalAlpha = 1;
      g.strokeStyle = on ? color : "rgba(0,0,0,0.5)"; g.lineWidth = on ? 2 * d : 1;
      g.strokeRect(x + 1, y + 1, w - 2, view.rowH - 2);
      if (!INST[tr.inst].pads && w > 30 * d && view.rowH > 12 * d) {
        g.fillStyle = "rgba(10,10,14,0.85)"; g.font = `${10 * d}px ui-monospace, "Roboto Mono", monospace`;
        g.fillText(nName(n.n + tr.transpose), x + 4 * d, y + view.rowH - 4 * d);
      }
    }
    g.restore();
    // rubber band
    if (drag && drag.kind === "band") {
      g.fillStyle = "rgba(255,138,61,0.12)"; g.strokeStyle = "rgba(255,138,61,0.8)"; g.lineWidth = 1 * d;
      const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1), w = Math.abs(drag.x1 - drag.x0), h = Math.abs(drag.y1 - drag.y0);
      g.fillRect(x, y, w, h); g.strokeRect(x, y, w, h);
    }
    // keys / pad names
    g.fillStyle = "#17181d"; g.fillRect(0, top, kw, gh);
    g.font = `${11 * d}px system-ui, sans-serif`;
    for (let r = r0; r < r1; r++) {
      const y = ry(r), v = valOfRow(tr, r);
      if (labels) {
        g.fillStyle = r % 2 ? "#1d1f25" : "#202229"; g.fillRect(0, y, kw - 1, view.rowH - 1);
        g.fillStyle = "#b9bcc6"; g.fillText(labels[r].label.slice(0, 15), 6 * d, y + view.rowH / 2 + 4 * d);
      } else {
        const black = [1, 3, 6, 8, 10].includes(v % 12);
        g.fillStyle = black ? "#2a2c33" : "#d8dae0"; g.fillRect(0, y, black ? kw * 0.62 : kw - 1, view.rowH - 1);
        if (v % 12 === 0) { g.fillStyle = "#4a4d57"; g.fillText(nName(v), kw * 0.5, y + view.rowH - 4 * d); }
      }
    }
    // ruler
    g.fillStyle = "#1b1c22"; g.fillRect(0, 0, W, top);
    if (song.loop.on) { g.fillStyle = "rgba(255,138,61,0.35)"; g.fillRect(Math.max(kw, ls), 0, Math.max(0, le - Math.max(kw, ls)), top); }
    g.fillStyle = "#8e92a0"; g.font = `${11 * d}px system-ui, sans-serif`;
    const barPx = 4 * view.ppb, every = barPx > 40 * d ? 1 : barPx > 14 * d ? 4 : 8;
    for (let bar = Math.floor(view.x0 / 4); bar * 4 < b1; bar++) {
      if (bar < 0 || bar % every) continue;
      const x = bx(bar * 4);
      g.fillRect(x, top - 8 * d, 1 * d, 8 * d);
      g.fillText(String(bar + 1), x + 4 * d, top - 7 * d);
    }
    g.fillStyle = "#17181d"; g.fillRect(0, 0, kw, top);
    g.fillStyle = "#8e92a0"; g.fillText(tr.name.slice(0, 12), 6 * d, top - 7 * d);
    // velocity lane
    const vy = top + gh;
    g.fillStyle = "#16171c"; g.fillRect(0, vy, W, vh);
    g.fillStyle = "#2a2d36"; g.fillRect(0, vy, W, 1 * d);
    g.fillStyle = "#8e92a0"; g.font = `${10 * d}px system-ui, sans-serif`; g.fillText("Velocity", 6 * d, vy + 14 * d);
    g.save(); g.beginPath(); g.rect(kw, vy, W - kw, vh); g.clip();
    for (const n of tr.notes) {
      const x = bx(n.s);
      if (x < kw - 4 || x > W) continue;
      const h = (n.v / 127) * (vh - 8 * d);
      g.fillStyle = sel.has(n.id) ? "#ffffff" : color;
      g.fillRect(x, vy + vh - h - 2 * d, 3 * d, h);
      g.fillRect(x - 2 * d, vy + vh - h - 2 * d, 7 * d, 2 * d);
    }
    g.restore();
    // playhead
    const pb = playBeat(), px = bx(pb);
    if (px >= kw && px <= W && pb >= 0) { g.fillStyle = T.rec ? "#ff5d5d" : "#ffffff"; g.fillRect(px, 0, 2 * d, H); }
  }

  /* ------------------------------------------------------ arrangement */
  const AR = { ruler: 26, row: 46 };
  function sizeArr() {
    if (!arr) return;
    arr.style.height = `${AR.ruler + song.tracks.length * AR.row + (song.tracks.length < 16 ? AR.row : 0)}px`;
  }
  function drawArr() {
    if (!arr || !arr.clientWidth) return;
    sizeCanvas(arr);
    const g = ag, W = arr.width, H = arr.height, d = dpr, ruler = AR.ruler * d, rowH = AR.row * d;
    const ppb = W / endBeat(), X = b => b * ppb;
    g.fillStyle = "#121318"; g.fillRect(0, 0, W, H);
    // ruler with loop
    g.fillStyle = "#1b1c22"; g.fillRect(0, 0, W, ruler);
    if (song.loop.on) { g.fillStyle = "rgba(255,138,61,0.4)"; g.fillRect(X(song.loop.start * 4), 0, X((song.loop.end - song.loop.start) * 4), ruler); }
    else { g.strokeStyle = "rgba(255,138,61,0.5)"; g.lineWidth = 1 * d; g.strokeRect(X(song.loop.start * 4) + 0.5, 0.5, X((song.loop.end - song.loop.start) * 4) - 1, ruler - 1); }
    g.font = `${11 * d}px system-ui, sans-serif`;
    const every = 4 * ppb > 28 * d ? 1 : 4 * ppb > 10 * d ? 4 : 8;
    for (let bar = 0; bar < song.bars; bar++) {
      const x = X(bar * 4);
      g.fillStyle = "#3a3d48"; g.fillRect(x, ruler, 1 * d, H - ruler);
      if (bar % every === 0) { g.fillStyle = "#b9bcc6"; g.fillText(String(bar + 1), x + 4 * d, ruler - 9 * d); }
    }
    // lanes
    song.tracks.forEach((tr, i) => {
      const y = ruler + i * rowH, c = INST[tr.inst].color, isSel = tr.id === selTrack;
      g.fillStyle = isSel ? "#1f2027" : "#17181d"; g.fillRect(0, y, W, rowH - 1 * d);
      g.fillStyle = "#24262d"; g.fillRect(0, y + rowH - 1 * d, W, 1 * d);
      const dim = !audible(tr);
      g.globalAlpha = dim ? 0.3 : 1;
      if (tr.notes.length) {
        const ns = tr.notes.map(n => n.n), lo = Math.min(...ns), hi = Math.max(...ns), span = Math.max(1, hi - lo);
        g.fillStyle = c;
        for (const n of tr.notes) {
          const yy = y + 6 * d + (1 - (n.n - lo) / span) * (rowH - 14 * d);
          g.fillRect(X(n.s), yy, Math.max(2 * d, X(INST[tr.inst].pads ? 0.18 : n.l)), 2.5 * d);
        }
      }
      g.globalAlpha = 1;
      if (isSel && roll) {          // what the piano roll is showing
        const G = gridGeom(), vb0 = view.x0, vb1 = view.x0 + (G.W - G.kw) / view.ppb;
        g.strokeStyle = "rgba(255,255,255,0.55)"; g.lineWidth = 1.5 * d;
        g.strokeRect(X(vb0) + 1, y + 1, Math.max(4, X(vb1 - vb0)) - 2, rowH - 3 * d);
      }
      if (tr.arm) { g.fillStyle = "#ff5d5d"; g.beginPath(); g.arc(W - 10 * d, y + 10 * d, 4 * d, 0, Math.PI * 2); g.fill(); }
    });
    const pb = playBeat();
    if (pb >= 0) { g.fillStyle = T.rec ? "#ff5d5d" : "#ffffff"; g.fillRect(X(pb), 0, 2 * d, H); }
  }

  /* -------------------------------------------------- roll interaction */
  let drag = null;
  const pointers = new Map();

  function hitNote(x, y) {
    const tr = track(), b = xb(x), r = yr(y), q = grid();
    let best = null;
    for (const n of tr.notes) {
      if (rowOf(tr, n.n) !== r) continue;
      const len = INST[tr.inst].pads ? Math.min(n.l, q) : n.l, w = Math.max(len, 6 * dpr / view.ppb);
      if (b >= n.s && b < n.s + w) {
        const edge = !INST[tr.inst].pads && (n.s + w - b) * view.ppb < Math.min(12 * dpr, w * view.ppb / 3);
        best = { n, edge };
      }
    }
    return best;
  }
  const snap = b => (song.snap === false ? b : Math.round(b / grid()) * grid());
  const snapFloor = b => (song.snap === false ? b : Math.floor(b / grid() + 1e-6) * grid());

  function preview(tr, n, vel = 100) {
    if (!ready()) return;
    const E = S.engine, t = now();
    if (tr.inst === "drums") E.drumHit(clampN(n, 0, 15), vel, t);
    else if (tr.inst === "hand") E.handHit(clampN(n, 0, 15), vel, t);
    else if (tr.inst === "bass") { E.bassOn(n + tr.transpose, vel, t); E.bassOff(n + tr.transpose, t + 0.25); }
    else { E.melodyOn(n + tr.transpose, vel, t); E.melodyOff(n + tr.transpose, t + 0.3); }
  }

  function local(e) { const r = roll.getBoundingClientRect(); return [(e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr]; }

  function onDown(e) {
    e.preventDefault();
    roll.setPointerCapture(e.pointerId);
    const [x, y] = local(e);
    pointers.set(e.pointerId, { x, y });
    if (pointers.size === 2) {                       // second finger: pan and zoom instead
      if (drag && drag.undo) { restoreDrag(); }
      const [a, b] = [...pointers.values()];
      drag = { kind: "pinch", cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, dist: Math.abs(a.x - b.x) + 1, x0: view.x0, y: view.y, ppb: view.ppb, anchor: xb((a.x + b.x) / 2) };
      return;
    }
    if (pointers.size > 2) return;
    const G = gridGeom(), tr = track(), tool = S.prefs.tool || "draw";
    if (y < G.top) { drag = { kind: "ruler" }; seek(Math.max(0, snapFloor(xb(x)))); return; }
    if (x < G.kw && y < G.top + G.gh) {
      const r = yr(y);
      if (r >= 0 && r < rowCount(tr)) preview(tr, valOfRow(tr, r));
      drag = { kind: "scrollY", y0: y, vy: view.y, moved: false };
      return;
    }
    if (y >= G.top + G.gh) { drag = { kind: "vel", snapshot: true }; velAt(x, y); return; }
    const hit = hitNote(x, y);
    const b = xb(x), r = yr(y);
    if (hit) {
      const n = hit.n;
      if (tool === "select" && !sel.has(n.id) && !e.shiftKey) { sel.clear(); }
      if (tool === "select" && e.shiftKey && sel.has(n.id)) { sel.delete(n.id); drawAll(); drag = null; return; }
      const group = sel.has(n.id) || tool === "select" ? (sel.add(n.id), tr.notes.filter(m => sel.has(m.id))) : [n];
      drag = { kind: hit.edge ? "resize" : "move", n, group, orig: group.map(m => ({ m, s: m.s, l: m.l, n: m.n })), b0: b, r0: r, moved: false, x0: x, y0: y, tool, undo: true };
      if (!hit.edge) preview(tr, n.n, n.v);
    } else if (r >= 0 && r < rowCount(tr)) {
      if (tool === "draw") {
        const s = Math.max(0, snapFloor(b)), len = S.prefs.lastLen && !INST[tr.inst].pads ? S.prefs.lastLen : grid();
        if (s >= endBeat()) return;
        const nn = note(valOfRow(tr, r), s, len, S.prefs.lastVel || 100);
        tr.notes.push(nn);
        sel.clear();
        preview(tr, nn.n, nn.v);
        drag = { kind: "create", n: nn, s, x0: x, undo: true };
      } else {
        if (!e.shiftKey) sel.clear();
        drag = { kind: "band", x0: x, y0: y, x1: x, y1: y };
      }
    }
    drawAll();
  }

  function restoreDrag() {
    if (!drag) return;
    if (drag.orig) for (const o of drag.orig) Object.assign(o.m, { s: o.s, l: o.l, n: o.n });
    if (drag.kind === "create") { const tr = track(); tr.notes = tr.notes.filter(m => m !== drag.n); }
    drag = null;
  }

  function velAt(x, y) {
    const G = gridGeom(), tr = track();
    const v = clampN(Math.round((1 - (y - G.top - G.gh - 4 * dpr) / (G.vh - 10 * dpr)) * 127), 1, 127);
    const near = tr.notes.filter(n => Math.abs(bx(n.s) - x) < 8 * dpr);
    const targets = near.some(n => sel.has(n.id)) ? tr.notes.filter(n => sel.has(n.id)) : near;
    for (const n of targets) n.v = v;
    if (targets.length) S.prefs.lastVel = v;
    drawAll();
  }

  function onMove(e) {
    if (!pointers.has(e.pointerId)) return;
    const [x, y] = local(e);
    pointers.set(e.pointerId, { x, y });
    if (!drag) return;
    const tr = track();
    if (drag.kind === "pinch") {
      if (pointers.size < 2) return;
      const [a, b] = [...pointers.values()];
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, dist = Math.abs(a.x - b.x) + 1;
      view.ppb = drag.ppb * Math.pow(dist / drag.dist, 0.9);
      clampView();
      view.x0 = drag.anchor - (cx - KEYS_W()) / view.ppb;
      view.y = drag.y - (cy - drag.cy);
      clampView(); drawAll();
      return;
    }
    if (drag.kind === "ruler") { seek(Math.max(0, snapFloor(xb(x)))); return; }
    if (drag.kind === "scrollY") { view.y = drag.vy - (y - drag.y0); clampView(); drawAll(); return; }
    if (drag.kind === "vel") { velAt(x, y); return; }
    if (drag.kind === "band") {
      drag.x1 = x; drag.y1 = y;
      const ba = xb(Math.min(drag.x0, x)), bb = xb(Math.max(drag.x0, x)), ra = yr(Math.min(drag.y0, y)), rb = yr(Math.max(drag.y0, y));
      if (!e.shiftKey) sel.clear();
      for (const n of tr.notes) { const r = rowOf(tr, n.n); if (r >= ra && r <= rb && n.s + Math.min(n.l, 0.25) > ba && n.s < bb) sel.add(n.id); }
      drawAll();
      return;
    }
    if (drag.kind === "create") {
      if (INST[tr.inst].pads) return;
      const end = Math.max(drag.s + grid(), snap(xb(x)));
      drag.n.l = Math.min(end, endBeat()) - drag.s;
      drawAll();
      return;
    }
    if (Math.abs(x - drag.x0) + Math.abs(y - drag.y0) > 6 * dpr) drag.moved = true;
    if (!drag.moved) return;
    const db = xb(x) - drag.b0, dr = yr(y) - drag.r0;
    if (drag.kind === "move") {
      const anchor = drag.orig.find(o => o.m === drag.n);
      let shift = snap(anchor.s + db) - anchor.s;
      const minS = Math.min(...drag.orig.map(o => o.s));
      shift = Math.max(shift, -minS);
      const maxEnd = Math.max(...drag.orig.map(o => o.s));
      shift = Math.min(shift, endBeat() - grid() - maxEnd);
      const oldRow = rowOf(tr, drag.n.n);
      for (const o of drag.orig) {
        o.m.s = Math.max(0, o.s + shift);
        o.m.n = valOfRow(tr, clampN(rowOf(tr, o.n) + dr, 0, rowCount(tr) - 1));
      }
      if (rowOf(tr, drag.n.n) !== oldRow) preview(tr, drag.n.n, drag.n.v);
    } else if (drag.kind === "resize") {
      const anchor = drag.orig.find(o => o.m === drag.n);
      const newEnd = Math.max(anchor.s + grid() / 2, snap(anchor.s + anchor.l + db));
      const dl = newEnd - (anchor.s + anchor.l);
      for (const o of drag.orig) o.m.l = Math.max(1 / 32, Math.min(o.l + dl, endBeat() - o.m.s));
    }
    drawAll();
  }

  function onUp(e) {
    pointers.delete(e.pointerId);
    if (!drag) return;
    if (drag.kind === "pinch") { if (pointers.size === 0) drag = null; return; }
    const tr = track();
    if (drag.kind === "create") { S.prefs.lastLen = drag.n.l; store(KEY_PREFS, S.prefs); commit(); }
    else if ((drag.kind === "move" || drag.kind === "resize") && !drag.moved) {
      if (drag.tool === "draw" && drag.kind === "move") { tr.notes = tr.notes.filter(n => n !== drag.n); sel.delete(drag.n.id); commit(); }
      else if (drag.tool === "select") { sel.clear(); sel.add(drag.n.id); }
    } else if (drag.kind === "move" || drag.kind === "resize" || drag.kind === "vel") {
      if (drag.kind === "resize") { S.prefs.lastLen = drag.n.l; store(KEY_PREFS, S.prefs); }
      commit();
    }
    drag = null;
    drawAll();
  }

  function onWheel(e) {
    e.preventDefault();
    const [x] = local(e);
    if (e.ctrlKey || e.metaKey) {
      const anchor = xb(x);
      view.ppb *= Math.pow(1.0018, -e.deltaY);
      clampView();
      view.x0 = anchor - (x - KEYS_W()) / view.ppb;
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) view.x0 += (e.deltaX || e.deltaY) / view.ppb;
    else view.y += e.deltaY;
    clampView(); drawAll();
  }

  /* arrangement: ruler sets the position or (dragged) the loop, lanes pick the track */
  function setupArr() {
    let a = null;
    const pos = e => { const r = arr.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * endBeat(), e.clientY - r.top]; };
    arr.addEventListener("pointerdown", e => {
      e.preventDefault();
      arr.setPointerCapture(e.pointerId);
      const [b, y] = pos(e);
      if (y < AR.ruler) { a = { kind: "loop", bar0: Math.floor(b / 4), moved: false }; return; }
      const i = Math.floor((y - AR.ruler) / AR.row), tr = song.tracks[i];
      if (!tr) return;
      if (selTrack !== tr.id) { selTrack = tr.id; sel.clear(); renderTracks(); fitView(true); }
      const G = gridGeom(), span = (G.W - G.kw) / view.ppb;
      view.x0 = b - span / 2; clampView();
      a = { kind: "lane" };
      drawAll();
    });
    arr.addEventListener("pointermove", e => {
      if (!a) return;
      const [b] = pos(e);
      if (a.kind === "loop") {
        const bar = clampN(Math.floor(b / 4), 0, song.bars - 1);
        if (bar !== a.bar0) a.moved = true;
        if (a.moved) { song.loop = { on: true, start: Math.min(a.bar0, bar), end: Math.max(a.bar0, bar) + 1 }; updateButtons(); drawAll(); }
      } else if (a.kind === "lane") {
        const G = gridGeom(), span = (G.W - G.kw) / view.ppb;
        view.x0 = b - span / 2; clampView(); drawAll();
      }
    });
    const up = e => {
      if (a && a.kind === "loop") { if (!a.moved) seek(clampN(pos(e)[0], 0, endBeat())); else commit(); }
      a = null;
    };
    arr.addEventListener("pointerup", up);
    arr.addEventListener("pointercancel", () => { a = null; });
  }

  /* ---------------------------------------------------------- editing */
  function selected() { const tr = track(); return tr.notes.filter(n => sel.has(n.id)); }
  function act(fn) { fn(); commit(); drawAll(); }
  const ops = {
    selectAll: () => { track().notes.forEach(n => sel.add(n.id)); drawAll(); },
    del: () => act(() => { const tr = track(); tr.notes = tr.notes.filter(n => !sel.has(n.id)); sel.clear(); }),
    copy: () => { const ns = selected(); if (!ns.length) return toast("Select notes first."); const m = Math.min(...ns.map(n => n.s)); clipboard = ns.map(n => ({ n: n.n, s: n.s - m, l: n.l, v: n.v, inst: track().inst })); toast(`${ns.length} note${ns.length > 1 ? "s" : ""} copied`); },
    paste: () => {
      if (!clipboard.length) return toast("Nothing copied yet.");
      act(() => {
        const tr = track(), at = snapFloor(T.pos);
        sel.clear();
        for (const c of clipboard) { if (at + c.s >= endBeat()) continue; const nn = note(c.n, at + c.s, c.l, c.v); tr.notes.push(nn); sel.add(nn.id); }
        const span = Math.max(...clipboard.map(c => c.s + c.l));
        T.pos = Math.min(endBeat(), at + Math.ceil(span / 4) * 4);
      });
    },
    duplicate: () => {
      const ns = selected();
      if (!ns.length) return toast("Select notes first.");
      act(() => {
        const a = Math.min(...ns.map(n => n.s)), z = Math.max(...ns.map(n => n.s + n.l));
        const len = Math.max(4, Math.ceil((z - a) / 4 - 1e-6) * 4);
        sel.clear();
        for (const n of ns) { if (n.s + len >= endBeat()) continue; const nn = note(n.n, n.s + len, n.l, n.v); track().notes.push(nn); sel.add(nn.id); }
      });
    },
    quantize: () => act(() => { const q = grid(); for (const n of (sel.size ? selected() : track().notes)) { n.s = Math.max(0, Math.round(n.s / q) * q); if (!INST[track().inst].pads) n.l = Math.max(q, Math.round(n.l / q) * q); } }),
    transpose: k => act(() => {
      const tr = track(), ns = sel.size ? selected() : tr.notes;
      if (INST[tr.inst].pads) { for (const n of ns) n.n = clampN(n.n + Math.sign(k), 0, 15); }
      else for (const n of ns) n.n = clampN(n.n + k, 0, 127);
    }),
    nudge: k => act(() => { for (const n of (sel.size ? selected() : track().notes)) n.s = clampN(n.s + k * grid(), 0, endBeat() - grid()); }),
    legato: () => act(() => {
      const tr = track(), ns = (sel.size ? selected() : tr.notes).slice().sort((a, b) => a.s - b.s);
      ns.forEach((n, i) => { const next = ns.find(m => m.s > n.s + 1e-6); if (next) n.l = next.s - n.s; });
    }),
    humanize: () => act(() => { for (const n of (sel.size ? selected() : track().notes)) { n.v = clampN(Math.round(n.v + (Math.random() - 0.5) * 24), 20, 127); } }),
  };

  /* ------------------------------------------------------- song sheet */
  function syncOptions() {
    const v = (id, val) => { const n = $(id); if (!n) return; if (n.type === "checkbox") n.checked = !!val; else n.value = String(val); };
    v("#soName", song.name); v("#soBars", song.bars); v("#soSwing", Math.round(song.swing * 100)); v("#soCount", song.countIn);
    v("#soRecMode", song.recMode); v("#soRecQ", song.recQ); v("#soRecAll", song.recAll); v("#soFollowExt", song.followExt); v("#soLat", song.latComp);
    $("#soSwingVal").textContent = `${Math.round(song.swing * 100)}%`;
  }

  function setupSheet() {
    const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
    on("#soName", "change", e => { song.name = e.target.value.trim() || "Untitled"; commit(); });
    on("#soBars", "change", e => {
      song.bars = clampN(Math.round(+e.target.value) || 8, 1, 256);
      song.loop.end = Math.min(song.loop.end, song.bars); song.loop.start = Math.min(song.loop.start, song.loop.end - 1);
      commit(); fitView(false); drawAll(); syncOptions();
    });
    on("#soSwing", "input", e => { song.swing = +e.target.value / 100; $("#soSwingVal").textContent = `${e.target.value}%`; saveSong(); });
    on("#soSwing", "change", () => commit());
    on("#soCount", "change", e => { song.countIn = e.target.checked; saveSong(); });
    on("#soRecMode", "change", e => { song.recMode = e.target.value; saveSong(); });
    on("#soRecQ", "change", e => { song.recQ = e.target.value; saveSong(); });
    on("#soRecAll", "change", e => { song.recAll = e.target.checked; saveSong(); });
    on("#soFollowExt", "change", e => { song.followExt = e.target.checked; saveSong(); });
    on("#soLat", "change", e => { song.latComp = e.target.checked; saveSong(); });
    on("#soNew", "click", () => { if (!confirmTap("new-song")) return toast("Tap New song again to start empty. (Undo brings it back.)"); stop(); song = emptySong(); selTrack = song.tracks[0].id; view.fitted = false; commit(); renderAll(); closeSheet(); });
    on("#soDemo", "click", () => { stop(); song = demoSong(); selTrack = song.tracks[0].id; view.fitted = false; commit(); renderAll(); closeSheet(); });
    on("#soExportMidi", "click", exportMidi);
    on("#soImportMidi", "click", () => pickFile(".mid,.midi,audio/midi", importMidi));
    on("#soSave", "click", saveProject);
    on("#soOpen", "click", () => pickFile(".json,application/json", openProject));
    on("#soWav", "click", exportWav);
    on("#stSongBtn", "click", () => { const s = $("#stSheet"); s.hidden = !s.hidden; syncOptions(); });
    on("#soClose", "click", closeSheet);
  }
  function closeSheet() { $("#stSheet").hidden = true; }

  /* ----------------------------------------------------------- files */
  function download(name, data, type) {
    const blob = data instanceof Blob ? data : new Blob([data], { type });
    const a = el("a", { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const fileName = ext => `${(song.name || "song").replace(/[^\p{L}\p{N} _.-]+/gu, "").trim() || "song"}.${ext}`;
  function pickFile(accept, fn) {
    const i = el("input", { type: "file", accept });
    i.addEventListener("change", async () => { const f = i.files[0]; if (f) { try { await fn(f); } catch (err) { toast(`Couldn't open that file: ${err.message}`, "err"); } } });
    i.click();
  }

  function channelFor(inst) {
    const r = S.state.routing;
    return inst === "drums" ? r.drums : inst === "bass" ? r.bass : inst === "melody" ? r.melody : (r.hand || 3);
  }
  function exportMidi() {
    const tracks = song.tracks.map(tr => ({
      name: tr.name, channel: channelFor(tr.inst),
      notes: tr.notes.map(n => ({ n: tr.inst === "drums" ? 36 + n.n : tr.inst === "hand" ? L.handpanNote(n.n, S.state.hand.scale, S.state.hand.root) : n.n + tr.transpose,
        s: n.s, l: INST[tr.inst].pads ? Math.min(n.l, 0.25) : n.l * tr.gate, v: n.v })),
    }));
    download(fileName("mid"), MidiFile.write({ name: song.name, bpm: song.bpm, tracks }), "audio/midi");
    toast("MIDI file saved to Downloads", "ok");
  }

  async function importMidi(file) {
    const m = MidiFile.read(await file.arrayBuffer());
    if (!m.tracks.length) throw new Error("no notes in it");
    stop();
    const r = S.state.routing, s = emptySong();
    s.name = file.name.replace(/\.midi?$/i, ""); s.bpm = Math.round(m.bpm * 10) / 10; s.tracks = [];
    let maxEnd = 4;
    m.tracks.slice(0, 16).forEach((t, i) => {
      const nm = (t.name || "").toLowerCase();
      let inst = t.channel === 10 || t.channel === r.drums || /drum|perc|kit/.test(nm) ? "drums"
        : /hand|pan|hang/.test(nm) ? "hand" : /bass/.test(nm) || t.channel === r.bass ? "bass" : "melody";
      const tr = newTrack(inst, t.name || `${INST[inst].name} ${i + 1}`);
      for (const n of t.notes) {
        let v = n.n;
        if (inst === "drums") v = ((n.n - 36) % 16 + 16) % 16;
        if (inst === "hand") {
          let best = 0, bd = 1e9;
          for (let k = 0; k < 16; k++) { const dd = Math.abs(L.handpanNote(k, S.state.hand.scale, S.state.hand.root) - n.n); if (dd < bd) { bd = dd; best = k; } }
          v = best;
        }
        tr.notes.push(note(v, n.s, n.l, n.v));
        maxEnd = Math.max(maxEnd, n.s + n.l);
      }
      s.tracks.push(tr);
    });
    s.bars = clampN(Math.ceil(maxEnd / 4), 1, 256);
    s.loop = { on: false, start: 0, end: Math.min(4, s.bars) };
    song = normalize(JSON.parse(JSON.stringify(s, (k, v) => (k === "id" ? undefined : v))));
    selTrack = song.tracks[0].id; view.fitted = false;
    commit(); renderAll(); closeSheet();
    toast(`Imported ${song.tracks.length} track${song.tracks.length > 1 ? "s" : ""}`, "ok");
  }

  function saveProject() {
    const data = { app: "beatstep-synth", v: 1, song: JSON.parse(plain()), sound: S.state };
    download(fileName("bsynth.json"), JSON.stringify(data, null, 1), "application/json");
    toast("Project saved to Downloads", "ok");
  }
  async function openProject(file) {
    const data = JSON.parse(await file.text());
    if (!data || data.app !== "beatstep-synth" || !data.song) throw new Error("not a BeatStep Synth project");
    stop();
    if (data.sound) replaceSound(data.sound);
    song = normalize(data.song);
    selTrack = song.tracks[0].id; view.fitted = false;
    commit(); renderAll(); closeSheet();
    toast(`Opened "${song.name}"`, "ok");
  }

  /* render the whole song offline to a WAV file */
  async function exportWav() {
    const btn = $("#soWav");
    btn.disabled = true; btn.textContent = "Rendering…";
    try {
      const bps = song.bpm / 60, len = endBeat() / bps, sr = 44100, tail = 4;
      const ctx = new OfflineAudioContext(2, Math.ceil((len + tail) * sr), sr);
      const E = new L.SynthEngine(ctx, JSON.parse(JSON.stringify(S.state)));
      E.setTempo(song.bpm); E.setGrid(0.05);
      const evs = [];
      for (const tr of song.tracks) {
        if (!audible(tr)) continue;
        for (const n of tr.notes) {
          if (n.s >= endBeat()) continue;
          const t = 0.05 + swung(n.s) / bps;
          evs.push({ t, on: true, tr, n });
          if (tr.inst === "bass" || tr.inst === "melody") evs.push({ t: t + Math.max(0.02, (n.l * tr.gate) / bps - 0.004), on: false, tr, n });
        }
      }
      evs.sort((a, b) => a.t - b.t || (a.on === b.on ? 0 : a.on ? 1 : -1));
      const save = S.engine;
      S.engine = E;
      try { for (const e of evs) fire(e); } finally { S.engine = save; }
      const buf = await ctx.startRendering();
      download(fileName("wav"), wavBlob(buf), "audio/wav");
      toast("WAV saved to Downloads", "ok");
    } catch (err) {
      toast(`Couldn't render: ${err.message}`, "err");
    } finally { btn.disabled = false; btn.textContent = "Export WAV"; }
  }

  function wavBlob(buf) {
    const ch = 2, n = buf.length, L_ = buf.getChannelData(0), R_ = buf.getChannelData(1);
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L_[i]), Math.abs(R_[i]));
    const norm = peak > 0.98 ? 0.98 / peak : 1;
    const dv = new DataView(new ArrayBuffer(44 + n * ch * 2));
    const w = (o, s) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
    w(0, "RIFF"); dv.setUint32(4, 36 + n * ch * 2, true); w(8, "WAVE"); w(12, "fmt ");
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, ch, true); dv.setUint32(24, buf.sampleRate, true);
    dv.setUint32(28, buf.sampleRate * ch * 2, true); dv.setUint16(32, ch * 2, true); dv.setUint16(34, 16, true);
    w(36, "data"); dv.setUint32(40, n * ch * 2, true);
    let o = 44;
    for (let i = 0; i < n; i++) for (const d of [L_, R_]) { dv.setInt16(o, Math.max(-1, Math.min(1, d[i] * norm)) * 32767, true); o += 2; }
    return new Blob([dv.buffer], { type: "audio/wav" });
  }

  /* -------------------------------------------------------- animation */
  let animating = false;
  function loop() {
    if (animating) return;
    animating = true;
    const frame = () => {
      if (!T.playing) { animating = false; drawAll(); return; }
      if (S.prefs.view === "studio") {
        if (song.follow && roll) {
          const G = gridGeom(), span = (G.W - G.kw) / view.ppb, b = playBeat();
          if (b >= 0 && (b > view.x0 + span * 0.92 || b < view.x0)) { view.x0 = b - span * 0.05; clampView(); }
        }
        drawRoll(); drawArr(); drawPos();
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /* -------------------------------------------------------------- setup */
  function setup() {
    song = normalize(load(KEY_SONG, null) || JSON.parse(JSON.stringify(demoSong())));
    selTrack = song.tracks[0].id;
    hist.last = plain();
    roll = $("#stRoll"); rg = roll.getContext("2d");
    arr = $("#stArr"); ag = arr.getContext("2d");
    roll.addEventListener("pointerdown", onDown);
    roll.addEventListener("pointermove", onMove);
    roll.addEventListener("pointerup", onUp);
    roll.addEventListener("pointercancel", e => { pointers.delete(e.pointerId); restoreDrag(); drawAll(); });
    roll.addEventListener("wheel", onWheel, { passive: false });
    roll.addEventListener("contextmenu", e => e.preventDefault());
    setupArr();
    new ResizeObserver(() => { fitView(false); drawAll(); }).observe(roll);
    new ResizeObserver(() => drawAll()).observe(arr);

    const on = (id, fn) => $(id).addEventListener("click", fn);
    on("#stPlay", () => (T.playing ? stop(true) : play()));
    on("#stStop", () => stop(false));
    on("#stToStart", () => seek(song.loop.on ? song.loop.start * 4 : 0));
    on("#stRec", toggleRec);
    on("#stLoop", () => { song.loop.on = !song.loop.on; commit(); updateButtons(); drawAll(); });
    on("#stMetro", () => { song.metro = !song.metro; saveSong(); updateButtons(); });
    on("#stStep", () => { T.step = !T.step; T.stepT = 0; updateButtons(); toast(T.step ? "Step input on: with the transport stopped, every note you play is written at the cursor." : "Step input off"); });
    on("#stFollow", () => { song.follow = !song.follow; saveSong(); updateButtons(); });
    on("#stSnap", () => { song.snap = song.snap === false; saveSong(); updateButtons(); });
    on("#stUndo", undo);
    on("#stRedo", redo);
    on("#stBpmDown", () => setBpm(song.bpm - 1));
    on("#stBpmUp", () => setBpm(song.bpm + 1));
    $("#stBpm").addEventListener("change", e => setBpm(+e.target.value));
    $("#stGrid").addEventListener("change", e => { song.grid = e.target.value; saveSong(); drawAll(); });
    $$("#stTool button").forEach(b => b.addEventListener("click", () => { S.prefs.tool = b.dataset.tool; store(KEY_PREFS, S.prefs); updateButtons(); }));
    on("#stZoomIn", () => zoom(1.4));
    on("#stZoomOut", () => zoom(1 / 1.4));
    on("#stFit", () => { const G = gridGeom(); view.ppb = (G.W - G.kw) / endBeat(); view.x0 = 0; clampView(); drawAll(); });
    on("#stSelAll", ops.selectAll);
    on("#stDel", ops.del);
    on("#stCopy", ops.copy);
    on("#stPaste", ops.paste);
    on("#stDup", ops.duplicate);
    on("#stQuant", ops.quantize);
    on("#stUp", () => ops.transpose(1));
    on("#stDown", () => ops.transpose(-1));
    on("#stOctUp", () => ops.transpose(12));
    on("#stOctDown", () => ops.transpose(-12));
    on("#stLeft", () => ops.nudge(-1));
    on("#stRight", () => ops.nudge(1));
    on("#stLegato", ops.legato);
    on("#stHuman", ops.humanize);
    document.addEventListener("pointerdown", e => { const m = $("#stMenuPop"); if (!m.hidden && !m.contains(e.target) && !e.target.closest(".more")) m.hidden = true; });
    document.addEventListener("keydown", onKey);
    setupSheet();
    renderAll();
  }

  function zoom(f) { const G = gridGeom(), mid = view.x0 + (G.W - G.kw) / view.ppb / 2; view.ppb *= f; clampView(); view.x0 = mid - (G.W - G.kw) / view.ppb / 2; clampView(); drawAll(); }
  function setBpm(b) { song.bpm = clampN(Math.round((+b || 120) * 10) / 10, 40, 240); if (S.engine) S.engine.setTempo(song.bpm); updateBpm(); saveSong(); if (T.playing) { T.anchors.push({ t: now(), beat: beatAt(now()) }); } }

  function onKey(e) {
    if (S.prefs.view !== "studio" || e.target.closest("input, select, textarea")) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (k === " ") { e.preventDefault(); T.playing ? stop(true) : play(); }
    else if (k === "delete" || k === "backspace") { e.preventDefault(); ops.del(); }
    else if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && k === "y") { e.preventDefault(); redo(); }
    else if (mod && k === "a") { e.preventDefault(); ops.selectAll(); }
    else if (mod && k === "c") { e.preventDefault(); ops.copy(); }
    else if (mod && k === "v") { e.preventDefault(); ops.paste(); }
    else if (mod && k === "d") { e.preventDefault(); ops.duplicate(); }
    else if (k === "r" && !mod) toggleRec();
    else if (k === "q" && !mod) ops.quantize();
    else if (k === "arrowup" && sel.size) { e.preventDefault(); ops.transpose(e.shiftKey ? 12 : 1); }
    else if (k === "arrowdown" && sel.size) { e.preventDefault(); ops.transpose(e.shiftKey ? -12 : -1); }
    else if (k === "arrowleft" && sel.size) { e.preventDefault(); ops.nudge(-1); }
    else if (k === "arrowright" && sel.size) { e.preventDefault(); ops.nudge(1); }
  }

  function shown() { fitView(!view.fitted); drawAll(); }

  return {
    setup, shown, input, external, externalTempo, play, stop, toggleRec,
    playing: () => T.playing, recording: () => T.rec, song: () => song, posText: () => posText(), refresh: () => { renderTracks(); drawAll(); },
    _T: T, _ops: ops, _view: view,
  };
})();
window.Studio = Studio;
