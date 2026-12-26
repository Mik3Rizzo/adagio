// The splash of a first visit, over the demo while it loads, and the tour, which follows
// it by itself: seven stops on the demo, what each is about left bright, a small card beside
// it. Each stop asks for its most common action on the real controls, shows the way with a
// halo on the one to press or a line along the drag, and says so once it is done. The
// card tells another way, and does it for who asks.
// The page (app.js) sets the song for every stop (`scene`), so nothing has to be done to go on.
const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const shown = (selector) => [...document.querySelectorAll(selector)].find((el) => el.getClientRects().length);
const MARGIN = 8; // between the card and the window's edges
const SPLASH = 1200; // ms the splash stays at least, not to flash by
const GAP = 12; // between the card and what it is about
const PRESS = 1300; // ms the halo shows a control before it is pressed
const DOCK = ".dock .panel, #play, .seg.sheet .body, .player.sheet .pside.end"; // the dock, and what opens above it
const touch = matchMedia("(hover:none)");

// `lit`: what is left bright, the rest fades: the control used and what it changes. `at`:
// what the card goes beside, the first of these shown. What the user is shown to do:
// `press` these in turn, or `drag` along the waveform; `done`: whether they have.
// `say`: a few words, the highlights tell the rest. `or`: one other way, a shortcut as {its id}.
const STOPS = [
  {
    at: ["#roll"],
    lit: "#roll, #play",
    scene: { panel: "roll", still: true },
    press: ["#play"],
    done: ({ playing }) => playing,
    say: ({ did, finding }) => (!did ? "Press Play to hear the song" : finding ? "The notes fill in as they are found" : "The notes light up as they play"),
    or: ({ did }) => (did ? "{play} pauses and plays" : "or press {play}"),
  },
  {
    at: ["#speedSeg.sheet .body", "#speedSeg .panel"],
    lit: "#roll, #speedSeg .panel, #speedSeg.sheet .body",
    scene: { panel: "roll" },
    press: ["#speedChip", "#presets [data-rate='0.5']"],
    done: ({ rate }) => rate < 1,
    say: ({ did }) => (did ? "Slower, at the same pitch" : "Press 50 for half the speed"),
    or: ({ did }) => (did ? "" : "or use plus and minus"),
  },
  {
    at: ["#wave"],
    lit: "#wave, #setA, #setB, #loopOn, #loopChip",
    scene: { panel: "wave", rate: 0.5, near: true, start: true },
    drag: true,
    done: ({ looping }) => looping,
    say: ({ did }) => (did ? "It repeats until you know it" : "Drag to loop the hard part"),
    or: ({ did }) => (did ? "" : "or use the A and B buttons"),
  },
  {
    at: ["#pop", "#wave"],
    lit: "#wave",
    scene: { panel: "wave", rate: 0.5, near: true, start: true },
    press: ["#marks", "#pop [data-add=section]"],
    done: ({ marked }) => marked,
    say: ({ did }) => (did ? "Marked: name it or loop it" : "Press the flag to mark a section"),
    or: ({ did }) => (did ? "The flag adds notes and chords too" : "or press {section}"),
  },
  {
    at: ["#sheet"],
    lit: "#sheet, #part",
    scene: { panel: "sheet", rate: 0.5, loop: true },
    press: ["#part", "#pop [data-part=tab]"],
    done: ({ part }) => part === "tab",
    say: ({ did }) => (did ? "The same song, as tablature" : "Choose Guitar to read tablature"),
  },
  {
    at: ["#roll"],
    lit: "#roll",
    scene: { panel: "roll", rate: 0.5, loop: true },
    // Few have a keyboard at hand: a demo one can be attached, which plays by itself.
    press: ["#tour [data-act=demo]"],
    done: ({ demo, keyboard, keyed }) => demo || (keyboard && keyed),
    say: ({ did, keyboard }) => (did ? "The right keys glow" : keyboard ? "Play the lit keys" : "Play along on a MIDI keyboard"),
    or: ({ did, midi, keyboard, asked }) =>
      keyboard
        ? `${keyboard} is connected`
        : asked === "refused"
          ? "The browser refused it: allow MIDI in the site's settings"
          : asked
            ? "None found yet: plug one in"
            : did
              ? "The demo keyboard plays the right hand"
              : midi
                ? ""
                : "This browser can't connect one: try Chrome or Edge on a computer",
    connect: true,
  },
  {
    at: [".songbox"],
    lit: ".songbox",
    scene: { rest: true },
    press: ["#open"],
    say: () => "Now open your own song",
    or: () => "or drop a file here",
  },
];

// `app`: what the tour asks of the page (see app.js).
export function makeTour(app) {
  const splash = $("splash");
  const card = $("tour");
  const halo = $("halo");
  const trail = $("trail");
  const veil = $("veil");
  let stops = []; // the stops of this tour: a hidden panel's are left out
  let now = -1; // the stop shown, -1 when there is no tour
  let turn = 0; // counts the tours begun and left, so a late one doesn't start
  let gesture = 0; // counts the gestures begun and ended, so an ended one goes no further
  let aimed = ""; // the control the halo is on
  let guiding = false; // the way is shown, for the user to do it
  let held = false; // a drag is going on, the user's or the tour's: it isn't done yet
  let did = false; // the stop's action is done
  let asked = ""; // whether a keyboard was asked for: "", "yes" or "refused"

  const target = (stop) => stop.at.map(shown).find(Boolean);
  const watch = new ResizeObserver(() => place());

  // The card goes under what the stop is about, else above or beside it: over the views only, never
  // over the header, the dock or a panel open from it.
  function place() {
    if (now < 0) return;
    const el = target(stops[now]);
    const d = lit().map(shape).join("");
    veil.querySelector("path").setAttribute("d", d);
    const r = el?.getBoundingClientRect() ?? new DOMRect(innerWidth / 2, 0);
    const { offsetWidth: w, offsetHeight: h } = card;
    const dock = [...document.querySelectorAll(DOCK)].filter((part) => part.getClientRects().length).map((part) => part.getBoundingClientRect().top);
    const first = document.querySelector("header").getBoundingClientRect().bottom + GAP;
    const last = Math.min(...dock) - GAP - h;
    const below = Math.max(first, r.bottom + GAP);
    const top = below <= last ? below : Math.min(last, r.top - GAP - h);
    card.style.top = `${Math.max(MARGIN, top >= first ? top : last)}px`;
    const side = r.left - GAP - w;
    card.style.left = `${top < first && side >= MARGIN ? side : clamp(r.left + r.width / 2 - w / 2, MARGIN, innerWidth - w - MARGIN)}px`;
    if (guiding && stops[now].press) guide(); // what it opens is open, or closed again
    else if (aimed) aim(aimed);
  }

  const lit = () => [...document.querySelectorAll(stops[now].lit)].filter((el) => el.getClientRects().length);
  // An element's box and corners, without its border: Play's is the page's colour.
  function box(el) {
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const border = parseFloat(style.borderTopWidth);
    const corners = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map((corner) => {
      const radius = style[`border${corner}Radius`];
      return Math.max(0, Math.min(parseFloat(radius) * (radius.includes("%") ? r.width / 100 : 1), r.width / 2, r.height / 2) - border);
    });
    return { left: r.left + border, top: r.top + border, width: r.width - 2 * border, height: r.height - 2 * border, corners };
  }
  // An element's own shape, as a path.
  function shape(el) {
    const { left: x, top: y, width, height, corners } = box(el);
    const [a, b, c, d] = corners;
    const [X, Y] = [x + width, y + height];
    return `M${x + a} ${y}H${X - b}A${b} ${b} 0 0 1 ${X} ${y + b}V${Y - c}A${c} ${c} 0 0 1 ${X - c} ${Y}H${x + d}A${d} ${d} 0 0 1 ${x} ${Y - d}V${y + a}A${a} ${a} 0 0 1 ${x + a} ${y}Z`;
  }

  /* The gestures */

  function aim(selector) {
    const el = shown(selector);
    if (!el) return;
    const { corners, ...place } = box(el);
    for (const side in place) halo.style[side] = `${place[side]}px`;
    halo.style.borderRadius = corners.map((r) => `${r}px`).join(" ");
  }
  // The halo breathes slowly, and doesn't move: for who asks for less motion too.
  function pulse(selector, once) {
    aimed = selector;
    aim(selector);
    seen(shown(selector));
    halo.className = "";
    for (const old of halo.getAnimations()) old.cancel();
    halo.animate({ opacity: [0.35, 1, 0.35] }, { duration: once ? PRESS : 2400, iterations: once ? 1 : Infinity, easing: "ease-in-out" });
  }
  // Controls there only under the mouse are seen while the halo is on one (`.aimed`).
  function seen(el) {
    document.querySelector(".aimed")?.classList.remove("aimed");
    el?.classList.add("aimed");
  }
  function endGesture() {
    gesture++;
    seen();
    guiding = held = false;
    aimed = "";
    halo.className = trail.className = "hidden";
  }
  // True when the gesture is still wanted after a wait.
  const after = (ms, mine) => new Promise((done) => setTimeout(() => done(mine === gesture), ms));
  // Draws the line of a drag; `each` is told how far it is.
  async function line({ a, b, at }, mine, each) {
    const [x, y] = at(a);
    Object.assign(trail.style, { left: `${x}px`, top: `${y}px`, width: 0 });
    trail.className = "";
    if (!(await after(700, mine))) return;
    const began = performance.now();
    for (let p = 0; p < 1; ) {
      await new Promise(requestAnimationFrame);
      if (mine !== gesture) return;
      p = Math.min(1, (performance.now() - began) / 1800);
      const t = a + (b - a) * p * p * (3 - 2 * p);
      trail.style.width = `${at(t)[0] - x}px`;
      each?.(t);
    }
    return after(700, mine);
  }
  // The way, over and over until the user has done it.
  async function guide() {
    const { press, drag } = stops[now];
    if (press) {
      const next = press.findLast(shown);
      if (guiding && next === aimed) return aim(next);
      guiding = true;
      return next && pulse(next);
    }
    if (!drag || guiding) return;
    guiding = true;
    const mine = gesture;
    while (await line(app.dragging(), mine)) {
      trail.className = "hidden";
      if (!(await after(700, mine))) return;
    }
  }
  // Does it, for who would rather see it done.
  async function show() {
    endGesture();
    const { press = [], drag } = stops[now];
    const mine = gesture;
    for (const [i, selector] of press.entries()) {
      // Not there on this window, or its work is done already: what it opens is open.
      if (!shown(selector) || press.slice(i + 1).some(shown)) continue;
      pulse(selector, true);
      if (!(await after(PRESS, mine))) return;
      shown(selector)?.click();
      if (!(await after(400, mine))) return;
    }
    if (drag) {
      const way = app.dragging();
      held = true;
      await line(way, mine, way.mark);
      way.done();
      if (mine !== gesture) return;
      endGesture();
      write();
    }
  }
  // The user takes over, with a drag or while it is done for them: the way is shown again
  // if it came to nothing.
  addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isTrusted || now < 0 || did || !(stops[now].drag || (aimed && !guiding)) || card.contains(e.target)) return;
      endGesture();
      held = true;
    },
    true,
  );
  for (const end of ["pointerup", "pointercancel"])
    addEventListener(end, (e) => {
      if (!e.isTrusted || now < 0 || !held) return;
      held = false;
      setTimeout(() => now >= 0 && (write(), did || guide()));
    });

  /* The card */

  // Another way to do it, its shortcut drawn as a key; nothing when it is of no use here.
  function other(words) {
    const [before, id, after = ""] = words.split(/\{(\w+)\}/);
    const key = id && app.key(id);
    if ((id && !key) || (touch.matches && /\{|drop a/.test(words))) return [];
    if (!id) return [before];
    const kbd = document.createElement("kbd");
    kbd.textContent = key;
    return [before, kbd, after];
  }

  // The words and buttons of the stop shown, as things are now.
  function write(news) {
    const stop = stops[now];
    const last = now === stops.length - 1;
    const state = { ...app.state(), asked, ...news };
    if (!did && !held && stop.done?.(state)) {
      did = true;
      endGesture();
    }
    state.did = did;
    card.querySelector("small").textContent = `${now + 1} of ${stops.length}`;
    card.classList.toggle("did", did);
    card.querySelector("h2 span").textContent = stop.say(state);
    card.querySelector("p").replaceChildren(...other(stop.or?.(state) ?? ""));
    const button = (act, on) => card.querySelector(`[data-act=${act}]`).classList.toggle("hidden", !on);
    button("show", !did && !last && !stop.connect);
    button("demo", stop.connect && !did && !state.keyboard);
    button("connect", stop.connect && state.midi && !state.keyboard && !asked);
    card.querySelector("[data-act=skip]").textContent = last ? "Done" : "Skip tour";
    button("back", now > 0);
    button("next", !last);
    button("open", last);
    place();
  }

  function go(to) {
    endGesture();
    did = false;
    now = -1; // what the scene changes isn't the user's doing
    app.scene(stops[to].scene);
    now = to;
    watch.disconnect();
    watch.observe(document.documentElement);
    for (const el of lit()) watch.observe(el);
    card.classList.remove("hidden");
    veil.classList.remove("hidden");
    write();
    card.querySelector(now === stops.length - 1 ? "[data-act=open]" : "[data-act=next]").focus({ preventScroll: true });
    guide();
  }

  function lift() {
    if (splash.open) splash.close();
    document.documentElement.classList.remove("first");
  }

  function leave() {
    turn++;
    if (splash.open) lift();
    if (now < 0) return;
    now = -1;
    watch.disconnect();
    veil.classList.add("hidden");
    endGesture();
    card.classList.add("hidden");
    app.leave();
  }

  // `demo`: the demo being opened: the tour starts once it is there. `first`: a first
  // visit, with the splash meanwhile.
  async function begin(demo, first = false) {
    leave();
    if (first) splash.showModal();
    const mine = turn;
    const [there] = await Promise.all([demo, first && new Promise((done) => setTimeout(done, SPLASH))]);
    if (mine !== turn) return;
    lift();
    if (!there) return;
    app.welcomed();
    app.enter();
    asked = "";
    stops = STOPS.filter((stop) => target(stop) || app.reach(stop.scene?.panel));
    go(0);
  }

  async function connect() {
    asked = "yes";
    if (!(await app.connect())) asked = "refused";
    if (now >= 0) write();
  }

  const acts = {
    skip: leave,
    show,
    back: () => go(now - 1),
    next: () => go(now + 1),
    demo: () => ((asked = ""), app.demo(), write()),
    connect,
    open: () => (leave(), app.pick()),
  };
  card.addEventListener("click", (e) => acts[e.target.closest("[data-act]")?.dataset.act]?.());
  splash.addEventListener("cancel", () => (leave(), app.welcomed())); // Escape: no tour
  // Under the splash the player's shortcuts wait; in the tour they work, and Escape ends it.
  addEventListener("click", place); // a panel of the dock may have opened
  addEventListener("keydown", (e) => splash.open && e.stopPropagation(), true);
  addEventListener("keydown", (e) => e.key === "Escape" && now >= 0 && !e.target.closest(".typing") && leave());

  return {
    begin,
    leave,
    // Something the stop shown tells of has changed: the song plays, its notes are found,
    // a keyboard was plugged in; `news`: what only happens for a moment (`keyed`, a key played).
    refresh: (news) => now >= 0 && write(news),
  };
}
