// The token layer of one goal's track: every card below the goal as a dot, or
// as a labelled card while in progress, laid out in three columns.
//
// This is imperative DOM, not React, on purpose: a token changing column is a
// sequence (lift, arc across, open into a card or land), and the tokens beside
// it close the gap while it flies. React would re-render the token in its new
// place; the Web Animations API plays the path between. The layer element
// belongs to this module alone, and React renders everything around it.

import type { CardState } from "../../tree/goal-tree.js";

export type StageToken = {
  id: string;
  state: CardState;
  color: string;
  ticket: string;
  title: string;
  // A subtask of a task, drawn with a ↳.
  deep: boolean;
  // "since 09:40", or null when the start is older than the activity log.
  since: string | null;
  // Outside the board the page is focused on: drawn faint.
  dim: boolean;
  // The task this subtask sits under (now.ts tokensOf), or null.
  parentId: string | null;
  // The agents holding the card (crew.ts), as their two-letter marks: always
  // empty without the Agents plugin.
  agents: readonly { mark: string; state: string }[];
  // "Held by …" for the card's name and tooltip, or null.
  heldBy: string | null;
};

export type StageHandlers = {
  onOpen: (id: string) => void;
  onHover: (token: StageToken | null, rect: DOMRect | null) => void;
  // A card landed in Done: the track pulses its ring.
  onLanded: () => void;
};

export type Stage = {
  update: (tokens: readonly StageToken[], animate: boolean) => void;
  destroy: () => void;
};

type Box = { x: number; y: number; w: number; h: number };

type Rec = {
  el: HTMLDivElement;
  label: HTMLSpanElement;
  box: Box;
  state: CardState;
  target: { box: Box; state: CardState };
  token: StageToken;
  labelKey: string;
  busy: boolean;
  // Arrival order within a column: a token that moves in goes last.
  order: number;
};

const STATES: readonly CardState[] = ["open", "active", "done"];
// Each column's share of the width; the page's column backgrounds use the same.
export const COLUMNS: Record<CardState, readonly [number, number]> = {
  open: [0, 0.27],
  active: [0.29, 0.71],
  done: [0.73, 1],
};
const DOT = 8;
const STEP = 12;
const TOP = 22;
const PILL_H = 32;
const PILL_GAP = 6;
const MIN_HEIGHT = 56;

const EASE = "cubic-bezier(.2,.8,.2,1)";
const EASE_IO = "cubic-bezier(.65,0,.35,1)";
const AMBER = "245,158,11";
const GREEN = "34,197,94";
const BLUE = "59,130,246";

const at = (x: number, y: number, s = 1) => `translate(${x}px, ${y}px) scale(${s})`;

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Plays a keyframe animation and keeps its end state as inline style.
async function play(el: HTMLElement, frames: Keyframe[], duration: number, easing = EASE): Promise<void> {
  const animation = el.animate(frames, { duration, easing, fill: "forwards" });
  try {
    await animation.finished;
  } catch {
    return; // cancelled: the element left the page
  }
  if (el.isConnected) animation.commitStyles();
  animation.cancel();
}

function glow(el: HTMLElement, rgb: string, spread: number): void {
  el.animate([{ boxShadow: `0 0 0 0 rgba(${rgb},.85)` }, { boxShadow: `0 0 0 ${spread}px rgba(${rgb},0)` }], {
    duration: 900,
    easing: "ease-out",
  });
}

function layout(
  width: number,
  recs: readonly Rec[],
): { boxes: Map<string, Box>; ranks: Map<string, number>; height: number } {
  const boxes = new Map<string, Box>();
  const ranks = new Map<string, number>();
  let bottom = MIN_HEIGHT - 12;
  for (const state of STATES) {
    const [from, to] = COLUMNS[state];
    const x0 = from * width;
    const x1 = to * width;
    const perRow = Math.max(1, Math.floor((x1 - x0 - 20) / STEP));
    const list = recs.filter((r) => r.token.state === state).sort((a, b) => a.order - b.order);
    list.forEach((rec, i) => {
      const box =
        state === "active"
          ? { x: x0 + 8, y: TOP + 8 + i * (PILL_H + PILL_GAP), w: Math.max(DOT, x1 - x0 - 16), h: PILL_H }
          : { x: x0 + 10 + (i % perRow) * STEP, y: TOP + 10 + Math.floor(i / perRow) * STEP, w: DOT, h: DOT };
      boxes.set(rec.token.id, box);
      ranks.set(rec.token.id, i);
      bottom = Math.max(bottom, box.y + box.h);
    });
  }
  return { boxes, ranks, height: bottom + 12 };
}

function fillLabel(rec: Rec): void {
  const t = rec.token;
  const key = `${t.ticket}|${t.title}|${t.since}|${t.deep}|${t.color}|${t.heldBy}|${JSON.stringify(t.agents)}`;
  if (rec.labelKey === key) return;
  rec.labelKey = key;
  // A dot an agent holds wears a ring; a card shows the agents' marks.
  rec.el.toggleAttribute("data-held", t.agents.length > 0);
  if (rec.state === "active") rec.el.setAttribute("aria-label", nameOf(t));
  rec.el.style.setProperty("--kpg-board", t.color);
  const pulse = document.createElement("span");
  pulse.className = "kpg-tok-pulse";
  const ticket = document.createElement("span");
  ticket.className = "kpg-tok-ticket";
  ticket.textContent = t.ticket;
  const title = document.createElement("span");
  title.className = "kpg-tok-title";
  title.textContent = t.deep ? `↳ ${t.title}` : t.title;
  const parts: HTMLElement[] = [pulse, ticket, title];
  if (t.since) {
    const since = document.createElement("span");
    since.className = "kpg-tok-since";
    since.textContent = t.since;
    parts.push(since);
  }
  if (t.agents.length > 0) {
    const marks = document.createElement("span");
    marks.className = "kpg-held";
    for (const agent of t.agents) {
      const mark = document.createElement("span");
      mark.className = "kpg-agent-mark";
      mark.dataset.state = agent.state;
      mark.textContent = agent.mark;
      marks.appendChild(mark);
    }
    parts.push(marks);
  }
  rec.label.replaceChildren(...parts);
}

function nameOf(t: StageToken): string {
  const name = `${t.ticket} ${t.title}`;
  return t.heldBy ? `${name}, ${t.heldBy}` : name;
}

function setBox(rec: Rec, box: Box, state: CardState): void {
  const { el } = rec;
  el.className = `kpg-tok ${state === "active" ? "kpg-tok-pill" : "kpg-tok-dot"} kpg-s-${state}`;
  el.toggleAttribute("data-dim", rec.token.dim);
  el.style.transform = at(box.x, box.y);
  el.style.width = `${box.w}px`;
  el.style.height = `${box.h}px`;
  // Only a card in progress is reachable by keyboard: the dots are a picture
  // of the goal, and the All goals view lists every card as text.
  el.tabIndex = state === "active" ? 0 : -1;
  el.setAttribute("role", state === "active" ? "button" : "presentation");
  el.setAttribute("aria-label", state === "active" ? nameOf(rec.token) : "");
  rec.box = box;
  rec.state = state;
}

function settle(rec: Rec): void {
  rec.busy = false;
  rec.el.classList.remove("kpg-tok-moving");
  rec.el.style.transitionDelay = "0ms";
  setBox(rec, rec.target.box, rec.target.state);
}

function floatTag(layer: HTMLElement, box: Box, text: string, kind: "new" | "gone"): void {
  const tag = document.createElement("span");
  tag.className = `kpg-tok-tag kpg-tok-tag-${kind}`;
  tag.textContent = text;
  tag.style.left = `${box.x - 6}px`;
  tag.style.top = `${box.y - 20}px`;
  layer.appendChild(tag);
  void play(
    tag,
    [
      { opacity: 0, transform: "translateY(6px)" },
      { opacity: 1, transform: "translateY(0)", offset: 0.2 },
      { opacity: 1, transform: "translateY(-2px)", offset: 0.75 },
      { opacity: 0, transform: "translateY(-10px)" },
    ],
    1800,
    "ease-out",
  ).then(() => tag.remove());
}

// A token changing column: shrink to a dot if it was a card, arc across, then
// open into a card (In progress) or land with a pulse (Done).
async function travel(rec: Rec, handlers: StageHandlers): Promise<void> {
  rec.busy = true;
  const { el } = rec;
  el.classList.add("kpg-tok-moving");
  el.style.transitionDelay = "0ms";
  const from = rec.box;
  let start = { x: from.x, y: from.y };
  if (rec.state === "active") {
    el.classList.replace("kpg-tok-pill", "kpg-tok-dot");
    start = { x: from.x + 12, y: from.y + (from.h - DOT) / 2 };
    await play(
      el,
      [
        { width: `${from.w}px`, height: `${from.h}px`, transform: at(from.x, from.y) },
        { width: `${DOT}px`, height: `${DOT}px`, transform: at(start.x, start.y) },
      ],
      420,
      EASE_IO,
    );
  }
  const to = rec.target.box;
  const toState = rec.target.state;
  const land = toState === "active" ? { x: to.x + 12, y: to.y + (to.h - DOT) / 2 } : { x: to.x, y: to.y };
  const peak = Math.min(start.y, land.y) - 26;
  await play(
    el,
    [
      { transform: at(start.x, start.y), offset: 0 },
      { transform: at(start.x, start.y - 3, 1.7), offset: 0.12 },
      { transform: at((start.x + land.x) / 2, peak, 1.7), offset: 0.55 },
      { transform: at(land.x, land.y), offset: 1 },
    ],
    1050,
    "cubic-bezier(.45,.05,.25,1)",
  );
  el.classList.remove("kpg-s-open", "kpg-s-active", "kpg-s-done");
  el.classList.add(`kpg-s-${toState}`);
  // The target may have moved while the token flew: open into where it is now.
  const end = rec.target.box;
  if (toState === "active") {
    el.classList.replace("kpg-tok-dot", "kpg-tok-pill");
    await play(
      el,
      [
        { width: `${DOT}px`, height: `${DOT}px`, transform: at(land.x, land.y) },
        { width: `${end.w}px`, height: `${end.h}px`, transform: at(end.x, end.y) },
      ],
      460,
    );
    glow(el, AMBER, 10);
  } else if (toState === "done") {
    glow(el, GREEN, 14);
    handlers.onLanded();
  }
  settle(rec);
}

function enter(rec: Rec, layer: HTMLElement): void {
  rec.busy = true;
  rec.el.classList.add("kpg-tok-moving");
  const { x, y } = rec.box;
  floatTag(layer, rec.box, "new", "new");
  void play(
    rec.el,
    [
      { opacity: 0, transform: at(x, y, 0.2) },
      { opacity: 1, transform: at(x, y, 1.8), offset: 0.55 },
      { opacity: 1, transform: at(x, y, 1) },
    ],
    750,
  ).then(() => {
    glow(rec.el, BLUE, 12);
    settle(rec);
  });
}

function leave(rec: Rec, layer: HTMLElement): void {
  rec.busy = true;
  rec.el.classList.add("kpg-tok-moving");
  rec.el.tabIndex = -1;
  const { x, y } = rec.box;
  floatTag(layer, rec.box, "left", "gone");
  void play(
    rec.el,
    [
      { opacity: 1, transform: at(x, y, 1) },
      { opacity: 1, transform: at(x, y, 1.8), offset: 0.3 },
      { opacity: 0, transform: at(x, y, 0) },
    ],
    650,
    EASE_IO,
  ).then(() => rec.el.remove());
}

// A subtask whose task closed: the loader stops reading below a closed card,
// so it leaves the goal. It flies into its task as the task lands in Done,
// rather than leaving with a tag as if it had been removed.
function fold(rec: Rec, into: Box): void {
  rec.busy = true;
  rec.el.classList.add("kpg-tok-moving");
  rec.el.tabIndex = -1;
  const { x, y } = rec.box;
  const land = { x: into.x + (into.w - DOT) / 2, y: into.y + (into.h - DOT) / 2 };
  void play(
    rec.el,
    [
      { opacity: 1, transform: at(x, y, 1), offset: 0 },
      { opacity: 1, transform: at(x, y, 1), offset: 0.25 },
      { opacity: 0.9, transform: at(land.x, land.y, 0.9), offset: 0.85 },
      { opacity: 0, transform: at(land.x, land.y, 0.3), offset: 1 },
    ],
    1300,
    EASE_IO,
  ).then(() => rec.el.remove());
}

export function createStage(layer: HTMLElement, handlers: StageHandlers): Stage {
  const recs = new Map<string, Rec>();
  let counter = 0;
  let last: readonly StageToken[] = [];

  const tokenOf = (target: EventTarget | null): Rec | undefined => {
    const el = target instanceof Element ? target.closest<HTMLElement>(".kpg-tok") : null;
    const id = el?.dataset.id;
    return id === undefined ? undefined : recs.get(id);
  };
  const onClick = (event: MouseEvent) => {
    const rec = tokenOf(event.target);
    if (rec) handlers.onOpen(rec.token.id);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const rec = tokenOf(event.target);
    if (!rec) return;
    event.preventDefault();
    handlers.onOpen(rec.token.id);
  };
  const onOver = (event: MouseEvent) => {
    const rec = tokenOf(event.target);
    handlers.onHover(rec?.token ?? null, rec ? rec.el.getBoundingClientRect() : null);
  };
  const onOut = () => handlers.onHover(null, null);
  layer.addEventListener("click", onClick);
  layer.addEventListener("keydown", onKey);
  layer.addEventListener("mouseover", onOver);
  layer.addEventListener("mouseleave", onOut);

  // The layer's width, as the observer last reported it: reading clientWidth
  // after the new tokens are appended would force a layout on every update.
  let width = layer.clientWidth;

  const update = (tokens: readonly StageToken[], wantAnimate: boolean) => {
    last = tokens;
    const animate = wantAnimate && !reducedMotion();
    const live = new Set(tokens.map((t) => t.id));
    const gone: Rec[] = [];
    for (const [id, rec] of recs) {
      if (live.has(id)) continue;
      recs.delete(id);
      gone.push(rec);
    }
    const fresh = new Set<Rec>();
    for (const token of tokens) {
      const rec = recs.get(token.id);
      if (rec) {
        if (rec.token.state !== token.state) rec.order = ++counter;
        rec.token = token;
        continue;
      }
      const el = document.createElement("div");
      el.dataset.id = token.id;
      const label = document.createElement("span");
      label.className = "kpg-tok-label";
      el.appendChild(label);
      layer.appendChild(el);
      const box = { x: 0, y: 0, w: DOT, h: DOT };
      const created: Rec = {
        el,
        label,
        box,
        state: token.state,
        target: { box, state: token.state },
        token,
        labelKey: "",
        busy: false,
        order: ++counter,
      };
      recs.set(token.id, created);
      fresh.add(created);
    }
    const all = [...recs.values()];
    const { boxes, ranks, height } = layout(width, all);
    const stage = layer.parentElement;
    if (stage) stage.style.height = `${height}px`;
    for (const rec of gone) {
      const parent = rec.token.parentId === null ? undefined : recs.get(rec.token.parentId);
      const into = parent?.token.state === "done" ? boxes.get(parent.token.id) : undefined;
      if (!animate) rec.el.remove();
      else if (into) fold(rec, into);
      else leave(rec, layer);
    }
    if (!animate) layer.classList.add("kpg-still");
    for (const rec of all) {
      const box = boxes.get(rec.token.id);
      if (!box) continue;
      fillLabel(rec);
      rec.target = { box, state: rec.token.state };
      if (fresh.has(rec)) {
        setBox(rec, box, rec.token.state);
        if (animate) enter(rec, layer);
        continue;
      }
      if (rec.busy) continue;
      if (animate && rec.state !== rec.token.state) {
        void travel(rec, handlers);
        continue;
      }
      const moved = rec.box.x !== box.x || rec.box.y !== box.y || rec.box.w !== box.w || rec.state !== rec.token.state;
      if (moved || rec.el.hasAttribute("data-dim") !== rec.token.dim) {
        // The others close the gap a beat after the mover lifts, in a short wave.
        rec.el.style.transitionDelay = animate ? `${140 + Math.min((ranks.get(rec.token.id) ?? 0) * 3, 320)}ms` : "0ms";
        setBox(rec, box, rec.token.state);
      }
    }
    if (!animate) {
      // The one forced layout left: the still styles must apply before the
      // transitions come back, or the tokens would glide to their new places.
      void layer.offsetWidth;
      layer.classList.remove("kpg-still");
    }
  };

  // A width change re-lays the tokens out without motion.
  const observer = new ResizeObserver((entries) => {
    const seen = entries.at(-1);
    if (!seen) return;
    const next = Math.round(seen.contentRect.width);
    if (next === width) return;
    width = next;
    update(last, false);
  });
  observer.observe(layer);

  return {
    update,
    destroy: () => {
      observer.disconnect();
      layer.removeEventListener("click", onClick);
      layer.removeEventListener("keydown", onKey);
      layer.removeEventListener("mouseover", onOver);
      layer.removeEventListener("mouseleave", onOut);
      for (const rec of recs.values()) rec.el.getAnimations().forEach((a) => a.cancel());
      layer.replaceChildren();
      recs.clear();
    },
  };
}
