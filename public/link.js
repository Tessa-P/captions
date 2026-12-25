/* Shared by the phone page and the laptop screen. */
export const WHY = {
  code: "That family code isn't right.",
  setup: "Setup isn't finished: a key or family code is missing. Run setup.bat again.",
  full: "Too many people are connected already.",
  quiet: "Stopped after 10 quiet minutes. Start again when you're ready.",
  key: "The speech service refused the key. Run setup.bat again and paste the Deepgram key.",
  credit: "The speech service has run out of credit.",
  speech: "Can't reach the speech service. Trying again…"
};
export const load = k => { try { return localStorage.getItem("captions-" + k); } catch { return null; } };
export const save = (k, v) => { try { localStorage.setItem("captions-" + k, v); } catch {} };

/* A connection that says hello, stays alive and reconnects by itself. */
export class Link {
  constructor(hello, on) { this.hello = hello; this.on = on; this.tries = 0; this.live = false; this.open(); }
  open() {
    const ws = this.ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
    ws.onopen = () => { ws.send(JSON.stringify({ type: "hello", ...this.hello() })); this.seen = Date.now(); };
    ws.onmessage = e => {
      this.seen = Date.now();
      const m = JSON.parse(e.data);
      if (m.type === "welcome") { this.live = true; this.tries = 0; }
      if (m.type === "refused") this.close();
      if (m.type !== "pong") this.on(m);
    };
    ws.onclose = () => {
      this.live = false; clearInterval(this.beat);
      if (this.over) return;
      this.on({ type: "offline" });
      this.timer = setTimeout(() => this.open(), Math.min(8000, 500 * 2 ** this.tries++));
    };
    clearInterval(this.beat);
    this.beat = setInterval(() => {
      if (Date.now() - this.seen > 25000) return ws.close();
      if (this.live) this.send({ type: "ping" });
    }, 8000);
  }
  send(m) { if (this.live && this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  audio(buf) { if (this.live && this.ws.readyState === 1 && this.ws.bufferedAmount < 100000) this.ws.send(buf); }
  close() { this.over = true; this.live = false; clearTimeout(this.timer); clearInterval(this.beat); this.ws.close(); }
}

const raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
const room = () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, ...raw } });

/* The laptop's own sound, for a video call. Browsers only offer this as part of screen sharing;
   the picture is never looked at or sent. */
export async function laptopSound() {
  const s = await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: "monitor", frameRate: 1 }, audio: { ...raw, suppressLocalAudioPlayback: false },
    systemAudio: "include", windowAudio: "system", selfBrowserSurface: "exclude", surfaceSwitching: "exclude" });
  if (!s.getAudioTracks().length) { s.getTracks().forEach(t => t.stop()); throw Object.assign(new Error("no sound"), { name: "NoSound" }); }
  return s;
}

/* Microphone. Loudness processing is off so phones can be compared fairly. */
export class Mic {
  constructor(link, source = room) { this.link = link; this.source = source; this.seq = 0; this.muted = false; }
  async start() {
    /* made before anything is awaited: iPhones need this to happen inside the tap */
    this.ctx = new (window.AudioContext || window.webkitAudioContext)(); this.ctx.resume();
    try {
      this.stream = await this.source();
      await this.ctx.audioWorklet.addModule("/worklet.js");
    } catch (e) { this.stop(); throw e; }
    if (this.dead) { this.stop(); return; }
    this.node = new AudioWorkletNode(this.ctx, "mic", { numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
    this.node.port.onmessage = ({ data }) => {
      const pcm = new Int16Array(data);
      if (this.muted) pcm.fill(0);
      let s = 0; for (const v of pcm) s += v * v;
      this.onlevel?.(Math.min(1, Math.sqrt(s / pcm.length) / 4000));
      const f = new Uint8Array(4 + data.byteLength);
      new DataView(f.buffer).setUint32(0, this.seq++, true); f.set(new Uint8Array(data), 4);
      this.link?.audio(f.buffer);
    };
    this.ctx.createMediaStreamSource(this.stream).connect(this.node);
    this.node.connect(this.ctx.destination);   /* silent; keeps Safari running it */
    this.stream.getAudioTracks()[0].onended = () => this.onended?.();
    this.ctx.onstatechange = () => { if (!this.dead && this.ctx.state !== "running") this.ctx.resume().catch(() => {}); };
  }
  stop() { this.dead = true; this.stream?.getTracks().forEach(t => { t.onended = null; t.stop(); }); if (this.ctx?.state !== "closed") this.ctx?.close(); }
}
export const micProblem = e => e.name === "NotAllowedError" ? "The microphone is blocked. Allow it for this page in your browser's settings, then try again."
  : e.name === "NotFoundError" ? "No microphone was found." : "The microphone couldn't start. Close other apps that use it, then try again.";

export class Awake {
  on() { this.want = true; this.get(); } off() { this.want = false; this.lock?.release().catch(() => {}); this.lock = null; }
  get() { if (this.want && !document.hidden) navigator.wakeLock?.request("screen").then(l => this.want ? this.lock = l : l.release()).catch(() => {}); }
  constructor() { document.addEventListener("visibilitychange", () => this.get()); }
}
