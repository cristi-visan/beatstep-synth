"use strict";
/* Standard MIDI File (type 1) writer and reader (type 0 and 1). Times are in beats (quarter notes). */
const MidiFile = (() => {
  const PPQ = 480;

  function varLen(n) {
    const out = [n & 0x7f];
    while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
    return out;
  }
  const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const u16 = n => [(n >>> 8) & 255, n & 255];
  const text = s => [...new TextEncoder().encode(s)];

  function chunk(type, data) { return [...text(type), ...u32(data.length), ...data]; }

  /* events: [{tick, data:[...bytes]}] -> track chunk bytes */
  function trackChunk(events) {
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    const out = [];
    let last = 0;
    for (const e of events) { out.push(...varLen(Math.max(0, e.tick - last)), ...e.data); last = e.tick; }
    out.push(0, 0xff, 0x2f, 0);
    return chunk("MTrk", out);
  }

  /* song: { name, bpm, tracks: [{ name, channel (1..16), notes: [{n, s, l, v}] }] } -> Uint8Array */
  function write(song) {
    const tempo = Math.round(60000000 / song.bpm);
    const meta = [
      { tick: 0, order: 0, data: [0xff, 0x03, ...varLen(text(song.name || "BeatStep Synth").length), ...text(song.name || "BeatStep Synth")] },
      { tick: 0, order: 1, data: [0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255] },
      { tick: 0, order: 2, data: [0xff, 0x58, 4, 4, 2, 24, 8] },
    ];
    const chunks = [trackChunk(meta)];
    for (const tr of song.tracks) {
      const ch = Math.max(0, Math.min(15, (tr.channel || 1) - 1));
      const ev = [{ tick: 0, order: 0, data: [0xff, 0x03, ...varLen(text(tr.name).length), ...text(tr.name)] }];
      for (const n of tr.notes) {
        const on = Math.round(n.s * PPQ), off = Math.max(on + 1, Math.round((n.s + n.l) * PPQ));
        const key = Math.max(0, Math.min(127, Math.round(n.n))), vel = Math.max(1, Math.min(127, Math.round(n.v)));
        ev.push({ tick: on, order: 2, data: [0x90 | ch, key, vel] });
        ev.push({ tick: off, order: 1, data: [0x80 | ch, key, 0] });       // offs before ons on the same tick
      }
      chunks.push(trackChunk(ev));
    }
    const head = chunk("MThd", [...u16(1), ...u16(chunks.length), ...u16(PPQ)]);
    return new Uint8Array([...head, ...chunks.flat()]);
  }

  /* bytes -> { bpm, tracks: [{ name, channel, notes }] } ; a type-0 file is split by channel */
  function read(buf) {
    const d = new DataView(buf instanceof ArrayBuffer ? buf : buf.buffer);
    let p = 0;
    const str = n => { let s = ""; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(p + i)); p += n; return s; };
    const vl = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
    if (str(4) !== "MThd") throw new Error("Not a MIDI file");
    const hlen = d.getUint32(p); p += 4;
    const format = d.getUint16(p), ntr = d.getUint16(p + 2), div = d.getUint16(p + 4);
    p += hlen;
    if (div & 0x8000) throw new Error("SMPTE timing isn't supported");
    let bpm = 0;
    const groups = new Map();                        // key -> {name, channel, notes}
    for (let ti = 0; ti < ntr && p < d.byteLength; ti++) {
      if (str(4) !== "MTrk") throw new Error("Broken MIDI file");
      const len = d.getUint32(p); p += 4;
      const end = p + len;
      let tick = 0, status = 0, name = "";
      const open = new Map();
      const keyFor = ch => (format === 0 ? `c${ch}` : `t${ti}c${ch}`);
      const group = ch => {
        const k = keyFor(ch);
        if (!groups.has(k)) groups.set(k, { name: "", channel: ch + 1, notes: [], track: ti });
        return groups.get(k);
      };
      while (p < end) {
        tick += vl();
        let b = d.getUint8(p);
        if (b & 0x80) { status = b; p++; } else if (!status) throw new Error("Broken MIDI file");
        if (status === 0xff) {
          const type = d.getUint8(p++), l = vl();
          if (type === 0x03) name = str(l);
          else { if (type === 0x51 && !bpm) bpm = 60000000 / ((d.getUint8(p) << 16) | (d.getUint8(p + 1) << 8) | d.getUint8(p + 2)); p += l; }
          if (type === 0x2f) break;
          status = 0;
          continue;
        }
        if (status === 0xf0 || status === 0xf7) { p += vl(); status = 0; continue; }
        const type = status & 0xf0, ch = status & 0x0f;
        const a = d.getUint8(p++), bb = type === 0xc0 || type === 0xd0 ? 0 : d.getUint8(p++);
        if (type === 0x90 && bb > 0) {
          const k = `${ch}:${a}`;
          if (open.has(k)) { const o = open.get(k); o.note.l = Math.max(1 / 64, (tick - o.tick) / div); }
          const note = { n: a, s: tick / div, l: 0.25, v: bb };
          group(ch).notes.push(note);
          open.set(k, { note, tick });
        } else if (type === 0x80 || (type === 0x90 && bb === 0)) {
          const k = `${ch}:${a}`, o = open.get(k);
          if (o) { o.note.l = Math.max(1 / 64, (tick - o.tick) / div); open.delete(k); }
        }
      }
      p = end;
      for (const g of groups.values()) if (g.track === ti && !g.name) g.name = name;
    }
    return { bpm: bpm || 120, tracks: [...groups.values()].filter(g => g.notes.length) };
  }

  return { write, read, PPQ };
})();
window.MidiFile = MidiFile;
