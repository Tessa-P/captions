/* The captions themselves, shared by every page that shows them. */
export function captions({ view, box, hint, jump, onnew }) {
let people = [];
/* How long words stay after someone finishes a line: longer lines stay a little longer. */
const STAY = { seconds: 5, perWord: 0.2, most: 12 };
const FADE = 600;
let lines = [], undo = null, pinned = true, started = false;
const GAP = 400;
let lastGone = 0;   /* when the line above the current top one left */
/* Lines always go from the top down: nothing leaves before the line above it,
   so when one stays longer, everything below it stays longer too. */
function schedule() {
  let above = lastGone;
  for (const l of lines) {
    const own = l.at + 1000 * Math.min(STAY.most, STAY.seconds + STAY.perWord * l.text.split(" ").length);
    above = l.end = Math.max(own, above + GAP);
  }
}
const hues = [320, 215, 150, 25, 265, 190, 95, 0], seen = [];
const colour = who => { let i = seen.indexOf(who); if (i < 0) i = seen.push(who) - 1; const h = hues[i % hues.length]; return `light-dark(hsl(${h} 75% 28%),hsl(${h} 85% 80%))`; };
function render() {
  box.replaceChildren();
  let prev = null, part = null;
  for (const l of lines) {
    const reply = l.who + "/" + l.turn;   /* a new person, or a new press of the talk button */
    if (reply !== prev) {
      part = document.createElement("section"); box.append(part); prev = reply;
      const h = document.createElement("h2"); h.textContent = l.who; h.style.color = colour(l.who); part.append(h);
    }
    const p = l.el = document.createElement("p"); p.textContent = l.text; part.append(p);
  }
  if (!started) box.append(hint);
  fade();
  if (pinned) view.scrollTop = view.scrollHeight;
  jump.hidden = pinned;
}
/* Old words fade away. This waits while someone has scrolled up to reread. */
function fade() {
  schedule();
  const now = Date.now();
  for (const l of lines) l.el.style.opacity = pinned ? Math.max(0, Math.min(1, (l.end - now) / FADE)) : 1;
}
setInterval(() => {
  if (!lines.length) return;
  schedule();
  const now = Date.now();
  if (pinned && lines[0].end <= now) { lastGone = lines.findLast(l => l.end <= now).end; lines = lines.filter(l => l.end > now); render(); }
  else fade();
}, 100);
function caption(m) {
  started = true;
  const text = m.text.charAt(0).toUpperCase() + m.text.slice(1), l = lines.find(l => l.id === m.id);
  if (l) { l.text = text; l.at = Date.now(); }
  else {
    undo = null; onnew?.();
    lines.push({ id: m.id, pid: m.pid, turn: m.turn || 0, who: m.who, text, at: Date.now() });
    if (lines.length > 300) lines.shift();
  }
  render();
}
view.addEventListener("scroll", () => { pinned = view.scrollHeight - view.scrollTop - view.clientHeight < 60; jump.hidden = pinned; });
jump.onclick = () => { pinned = true; const now = Date.now(); for (const l of lines.slice(-3)) l.at = now; render(); };
new ResizeObserver(() => { if (pinned) view.scrollTop = view.scrollHeight; }).observe(view);

function renamed(m) {
  const i = seen.indexOf(m.was), shared = people.some(p => p.id !== m.id && p.name === m.was);
  if (i >= 0 && !shared && !seen.includes(m.name)) seen[i] = m.name;   /* keep their colour */
  for (const l of lines) if (l.pid === m.id) l.who = m.name;
  render();
}
return {
  /* messages from the relay */
  take(m) {
    if (m.type === "caption") caption(m);
    if (m.type === "remove") { lines = lines.filter(l => l.id !== m.id); render(); }
    if (m.type === "speakers") people = m.people;
    if (m.type === "renamed") renamed(m);
  },
  size(v) { document.documentElement.style.setProperty("--size", v + "px"); if (pinned) view.scrollTop = view.scrollHeight; },
  /* clears, or brings back what was just cleared; says whether it can be undone */
  clear() {
    if (undo) { lines = undo; undo = null; for (const l of lines) l.at = Date.now(); } else if (lines.length) { undo = lines; lines = []; }
    pinned = true; render(); return !!undo;
  },
  reset() { lines = []; undo = null; started = false; pinned = true; render(); }
};
}
