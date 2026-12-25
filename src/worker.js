import { DurableObject } from "cloudflare:workers";
import { Track, release, sameSpeech, TUNE } from "./gate.js";

const MAX_SPEAKERS = 8, QUIET_STOP_MS = 10 * 60 * 1000;

export default {
  async fetch(req, env) {
    if (new URL(req.url).pathname === "/ws") {
      if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
      return env.ROOM.get(env.ROOM.idFromName("family")).fetch(req);
    }
    return env.ASSETS.fetch(req);
  }
};

const send = (ws, m) => { try { ws.send(JSON.stringify(m)); } catch {} };

/* One room. Phones send sound in; only screens get captions out. Nothing is stored. */
export class Room extends DurableObject {
  screens = new Set(); speakers = new Map(); nextId = 1; recent = [];

  async fetch() {
    const [client, ws] = Object.values(new WebSocketPair());
    ws.accept({ allowHalfOpen: false }); ws.binaryType = "arraybuffer";
    let me = null, joining = false;
    const late = setTimeout(() => ws.close(4000, "No hello"), 10000);
    ws.addEventListener("message", async e => {
      if (typeof e.data !== "string") { if (me?.role === "speaker") this.audio(me, e.data); return; }
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (!me) {
        if (joining || m.type !== "hello") return;
        joining = true; clearTimeout(late);
        if (!this.env.FAMILY_CODE || !this.env.DEEPGRAM_API_KEY) return this.refuse(ws, "setup");
        if (!await sameCode(m.code, this.env.FAMILY_CODE)) {
          await new Promise(r => setTimeout(r, 1000));
          return this.refuse(ws, "code");
        }
        me = m.role === "screen" ? this.addScreen(ws) : this.addSpeaker(ws, m.name, m.source === "call");
      } else if (m.type === "ping") send(ws, { type: "pong" });
      else if (m.type === "name" && me.role === "speaker") this.rename(me, m.name);
      else if (m.type === "press" && me.role === "speaker") me.track.held = true;
      else if (m.type === "release" && me.role === "speaker") { me.track.held = false; me.track.cut(); }
      else if (m.type === "rename" && me.role === "screen") {
        const p = this.speakers.get(m.id);
        if (p && String(m.name || "").trim()) { this.rename(p, m.name); send(p.ws, { type: "name", name: p.name }); }
      }
    });
    const gone = () => { clearTimeout(late); if (me) this.leave(me); me = null; };
    ws.addEventListener("close", gone); ws.addEventListener("error", gone);
    return new Response(null, { status: 101, webSocket: client });
  }

  refuse(ws, reason) { send(ws, { type: "refused", reason }); ws.close(4001, reason); return null; }
  toScreens(m) { for (const s of this.screens) send(s.ws, m); }

  addScreen(ws) {
    const s = { role: "screen", ws };
    this.screens.add(s); send(ws, { type: "welcome" }); this.roster();
    return s;
  }
  addSpeaker(ws, name, call) {
    if (this.speakers.size >= MAX_SPEAKERS) return this.refuse(ws, "full");
    const p = { role: "speaker", id: this.nextId++, ws, name: cleanName(name), track: new Track(),
      dg: null, opening: false, backlog: [], fails: 0, retryAt: 0, heard: Date.now(), utt: null,
      turn: 0, sent: 0, cuts: [] };
    /* A video call comes straight from the laptop, so it never contains anyone in the room. */
    if (call) p.call = p.track.call = p.track.held = true;
    this.speakers.set(p.id, p);
    send(ws, { type: "welcome" }); this.roster();
    return p;
  }
  leave(m) {
    if (m.role === "screen") this.screens.delete(m);
    else {
      this.speakers.delete(m.id);
      this.settle(m);
      if (m.dg) { try { m.dg.send('{"type":"CloseStream"}'); m.dg.close(); } catch {} m.dg = null; }
    }
    this.roster();
  }
  rename(p, name) {
    const was = p.name; p.name = cleanName(name);
    if (p.name === was) return;
    this.toScreens({ type: "renamed", id: p.id, was, name: p.name }); this.roster();
  }
  roster() {
    this.toScreens({ type: "speakers", people: [...this.speakers.values()].map(p => ({ id: p.id, name: p.name })) });
    for (const p of this.speakers.values()) send(p.ws, { type: "screen", open: this.screens.size > 0 });
  }

  audio(p, buf) {
    if (buf.byteLength < 6 || buf.byteLength > 20000 || buf.byteLength % 2) return;
    const now = Date.now(), seq = new DataView(buf).getUint32(0, true);
    p.track.push(seq, new Int16Array(buf, 4), now);
    const others = [...this.speakers.values()].filter(o => o !== p).map(o => o.track);
    for (const f of release(p.track, others)) {
      if (f.level > TUNE.speechDb) p.heard = now;
      if (p.utt && f.level > TUNE.speechDb) { p.utt.sum += f.level; p.utt.n++; }
      if (!this.screens.size) { p.backlog = []; if (p.dg) this.hangUp(p); continue; }  // no screen: don't spend credit
      if (p.dg) this.feed(p, f);
      else { p.backlog.push(f); if (p.backlog.length > 50) p.backlog.shift(); this.dial(p); }
    }
    if (now - p.heard > QUIET_STOP_MS) { send(p.ws, { type: "refused", reason: "quiet" }); p.ws.close(4002, "quiet"); this.leave(p); }
  }

  /* Sends sound on, and marks where each button press ended so its words can be kept together. */
  feed(p, f) {
    if (f.pcm.length) { p.dg.send(f.pcm.slice().buffer); p.sent += f.pcm.length / 16000; }
    if (f.cut) { p.cuts.push(p.sent); p.dg.send('{"type":"Finalize"}'); }
  }
  newTurn(p) { this.settle(p); p.turn = this.nextId++; }
  endLine(p) { if (p.cuts.length) this.newTurn(p); else this.settle(p); p.cuts = []; p.sent = 0; }

  hangUp(p) { const d = p.dg; p.dg = null; this.endLine(p); try { d.send('{"type":"CloseStream"}'); d.close(); } catch {} }

  /* Each speaker gets their own line to the speech service. The key never leaves this server. */
  async dial(p) {
    if (p.opening || Date.now() < p.retryAt) return;
    p.opening = true;
    const q = new URLSearchParams({ model: "nova-3", language: "en", encoding: "linear16", sample_rate: "16000", channels: "1",
      interim_results: "true", smart_format: "true", endpointing: "400", mip_opt_out: "true" });
    for (const o of this.speakers.values()) if (o.name !== "Guest" && !o.call) q.append("keyterm", o.name);
    let dg = null, status = 0;
    try {
      const r = await fetch((this.env.DEEPGRAM_URL || "https://api.deepgram.com") + "/v1/listen?" + q,
        { headers: { Upgrade: "websocket", Authorization: "Token " + this.env.DEEPGRAM_API_KEY } });
      status = r.status; dg = r.webSocket;
    } catch {}
    p.opening = false;
    if (!dg) {
      p.fails++; p.retryAt = Date.now() + Math.min(15000, 1000 * 2 ** p.fails);
      const reason = status === 401 || status === 403 ? "key" : status === 402 ? "credit" : "speech";
      this.toScreens({ type: "problem", reason }); send(p.ws, { type: "problem", reason });
      return;
    }
    dg.accept();
    if (!this.speakers.has(p.id) || !this.screens.size) { try { dg.close(); } catch {} return; }
    p.dg = dg; p.cuts = []; p.sent = 0;
    if (p.fails) { this.toScreens({ type: "ok" }); send(p.ws, { type: "ok" }); }
    dg.addEventListener("message", e => {
      if (p.dg !== dg || typeof e.data !== "string") return;
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === "Results") { p.fails = 0; this.words(p, m); }
    });
    const lost = () => { if (p.dg !== dg) return; p.dg = null; p.fails++; p.retryAt = Date.now() + 500 * p.fails; this.endLine(p); };
    dg.addEventListener("close", lost); dg.addEventListener("error", lost);
    for (const f of p.backlog) this.feed(p, f);
    p.backlog = [];
  }

  words(p, m) {
    const text = (m.channel?.alternatives?.[0]?.transcript || "").trim(), now = Date.now();
    while (p.cuts.length && m.start >= p.cuts[0] - 0.05) { p.cuts.shift(); this.newTurn(p); }   // words from the next press
    if (text) {
      p.utt ||= { id: this.nextId++, pid: p.id, call: p.call, turn: p.turn, done: "", t0: now, sum: p.track.levels.at(-1)?.v || 0, n: 1, shown: false };
      p.utt.t1 = now;
      p.utt.text = (p.utt.done + " " + text).trim();
      if (m.is_final) p.utt.done = p.utt.text;
      this.show(p, false);
    }
    if (p.utt && (m.speech_final || (m.is_final && p.utt.done.length > 180 && /[.?!]$/.test(p.utt.done)))) this.settle(p);
    if (m.from_finalize && p.cuts.length) { p.cuts.shift(); this.newTurn(p); }
  }
  settle(p) { if (p.utt) { this.show(p, true); p.utt = null; } }

  show(p, final) {
    const u = p.utt, now = Date.now(), level = x => x.sum / x.n;
    this.recent = this.recent.filter(r => now - r.t1 < 6000 || r === u);
    if (!this.recent.includes(u)) this.recent.push(u);
    u.hidden = false;
    for (const r of this.recent) {
      if (r === u || r.pid === u.pid || r.hidden || r.t1 < u.t0 - 400 || u.t1 < r.t0 - 400 || !sameSpeech(r.text, u.text)) continue;
      /* a phone that overheard the call loses to the call itself */
      const loser = r.call ? u : u.call ? r : level(r) >= level(u) ? u : r;
      loser.hidden = true;
      if (loser.shown) { this.toScreens({ type: "remove", id: loser.id }); loser.shown = false; }
      if (loser === u) return;
    }
    u.shown = true;
    this.toScreens({ type: "caption", id: u.id, pid: p.id, turn: u.turn, who: p.name, text: u.text, final });
  }
}

const cleanName = n => String(n || "").replace(/\s+/g, " ").trim().slice(0, 30) || "Guest";
async function sameCode(a, b) {
  const h = async s => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(s || "").trim().toLowerCase())));
  const [x, y] = await Promise.all([h(a), h(b)]);
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}
