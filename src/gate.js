/* Decides which phone each moment of speech belongs to.
   Every phone in the room hears every voice, but the speaker's own phone hears it loudest.
   Each phone's loudness is measured above its own background noise, so a sensitive
   phone doesn't win just for being sensitive. */
export const FRAME_MS = 100;
export const TUNE = {
  marginDb: 5,     // another phone must be this much louder before this one is muted. Lower = stricter.
  speechDb: 9,     // how far above background noise counts as speech
  windowMs: 200,   // loudness is averaged over this much either side
  callDb: 26,      // a video call counts as at most this loud, so people near a phone can talk over it
  delayFrames: 3   // wait this many frames, so slower phones can be compared too
};

export function loudness(pcm) {
  let sum = 0;
  for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
  return Math.max(-75, 10 * Math.log10(sum / Math.max(1, pcm.length) / 1073741824 + 1e-9));
}

export class Track {
  constructor() { this.base = Infinity; this.floor = null; this.levels = []; this.queue = []; }
  /* seq counts 100 ms frames on the phone, so network hiccups don't shift the timing. */
  push(seq, pcm, now) {
    this.base = Math.min(this.base + 0.02, now - seq * FRAME_MS);
    const t = this.base + seq * FRAME_MS, db = loudness(pcm);
    const muted = !pcm.some(x => x);   // button not held: not a real background level
    if (!muted) {
      this.floor = this.floor === null ? Math.min(-50, db) : Math.min(this.floor + 0.05, db);
      this.floor = Math.max(-70, Math.min(-35, this.floor));
    }
    this.levels.push({ t, v: muted ? 0 : db - this.floor });
    while (this.levels.length > 40) this.levels.shift();
    this.queue.push({ t, pcm, held: this.held });
  }
  /* The button was let go: whatever comes after this point is a new reply. */
  cut() { if (this.queue.length) this.queue.at(-1).cut = true; else this.queue.push({ t: 0, pcm: new Int16Array(0), cut: true }); }
  at(t) {
    let s = 0, n = 0;
    for (const l of this.levels) if (Math.abs(l.t - t) <= TUNE.windowMs) { s += l.v; n++; }
    const v = n ? s / n : 0;
    return this.call ? Math.min(v, TUNE.callDb) : v;
  }
}

/* Frames that are ready to transcribe, blanked where another phone clearly owned the moment. */
export function release(track, others) {
  const out = [];
  while (track.queue.length > TUNE.delayFrames) {
    const f = track.queue.shift(), mine = track.at(f.t);
    let loudest = 0;
    for (const o of others) loudest = Math.max(loudest, o.at(f.t));
    /* holding the button means "I'm the one talking", so that sound is never blanked */
    const theirs = !f.held && loudest > TUNE.speechDb && loudest - mine > TUNE.marginDb;
    out.push({ pcm: theirs ? new Int16Array(f.pcm.length) : f.pcm, level: theirs ? 0 : mine, cut: f.cut });
  }
  return out;
}

/* Second safety net: two phones equally close to one speaker give near-identical text. */
const words = s => s.toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, " ").split(/\s+/).filter(Boolean);
export function sameSpeech(a, b) {
  const x = words(a), y = words(b), small = x.length < y.length ? x : y, big = new Set(small === x ? y : x);
  if (!small.length) return false;
  if (small.length < 3) return x.join(" ") === y.join(" ");
  return small.filter(w => big.has(w)).length / small.length >= 0.7;
}
