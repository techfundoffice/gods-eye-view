/**
 * Free browser talking heads for #1 Live.
 * Uses speechSynthesis so no paid API is required.
 */
const LINES = {
  beatthis: [
    "This is the hottest live right now.",
    "We are only using a short clip.",
    "Switching soon so we do not sit on one stream.",
    "Commentary is the point, not the original.",
    "Source is small and muted on purpose."
  ],
  bonehead: [
    "Yeah, keep it short.",
    "Talking over it is the whole idea.",
    "If they said reuse is ok we put it first.",
    "Otherwise we cut every few seconds.",
    "Not a rebroadcast. Just a look."
  ]
};

function speak(text) {
  if (!globalThis.speechSynthesis) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.05;
    u.pitch = 1;
    globalThis.speechSynthesis.cancel();
    globalThis.speechSynthesis.speak(u);
  } catch {}
}

export function initTalkHeads({ document: doc = globalThis.document } = {}) {
  const root = doc.getElementById("top-live-player");
  if (!root) return null;
  const heads = [...root.querySelectorAll(".talk-head")];
  if (!heads.length) return null;
  let i = 0;
  let timer = 0;

  function tick() {
    const title = root.querySelector("[data-top-live-title]")?.textContent || "this stream";
    const head = heads[i % heads.length];
    const host = head.dataset.host || "beatthis";
    const bank = LINES[host] || LINES.beatthis;
    const line = bank[Math.floor(Math.random() * bank.length)].replace("this stream", title);
    const p = head.querySelector("[data-line]");
    if (p) p.textContent = line;
    speak(`${host === "bonehead" ? "Bonehead" : "Beatthis"} says: ${line}`);
    i += 1;
  }

  function start() {
    if (timer) return;
    tick();
    timer = setInterval(tick, 8000);
  }
  function stop() {
    if (timer) { clearInterval(timer); timer = 0; }
  }

  const obs = new MutationObserver(() => {
    const on = !root.hidden && !root.classList.contains("is-off");
    on ? start() : stop();
  });
  obs.observe(root, { attributes: true, attributeFilter: ["hidden", "class"] });
  if (!root.hidden) start();
  return { start, stop, tick };
}
