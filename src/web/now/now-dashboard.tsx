import { useOpenTask, useT, useToast } from "@kaneo/plugin-sdk/web";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ActivityEvent } from "../../server/activity-log.js";
import { type CardSummary, type GoalNode, stateOf, ticketOf } from "../../tree/goal-tree.js";
import { cardsIn, type Day, dayOf, finalStatuses, type NowGoal, nowView, starts } from "../../tree/now.js";
import type { Lookup } from "../goals-board.js";
import { SprintChips } from "../marks.js";
import { boardColor, boardVar } from "../board-color.js";
import { AgentsStrip, HeldMarks, holdersNamed } from "./agents-strip.js";
import { Count, Presence } from "./animated.js";
import { type Agent, groupCrew, holders, markOf, type Where } from "./crew.js";
import { usePresence } from "./presence.js";
import { COLUMNS, createStage, type Stage, type StageToken } from "./stage.js";
import type { Activity } from "./use-activity.js";

type Props = {
  goals: readonly GoalNode[];
  sprintsOf: (goalId: string) => readonly CardSummary[];
  focus: string | null;
  lookup: Lookup;
  activity: Activity;
  onSelect: (goalId: string) => void;
};

type Hover = { token: StageToken; rect: DOMRect } | null;

const FEED_SIZE = 12;
function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

// The start of today, moving on at midnight: a page left open overnight starts
// the new day's counts without waiting for a change to re-render it.
function useToday(): Date {
  const [today, setToday] = useState(startOfToday);
  useEffect(() => {
    const next = new Date(today);
    next.setDate(next.getDate() + 1);
    const timer = setTimeout(() => setToday(startOfToday()), next.getTime() - Date.now() + 1_000);
    return () => clearTimeout(timer);
  }, [today]);
  return today;
}

// The token under the pointer, held outside React's tree: hovering redraws the
// tooltip alone, not every track.
type HoverStore = { get: () => Hover; set: (hover: Hover) => void; subscribe: (listener: () => void) => () => void };

function createHoverStore(): HoverStore {
  let current: Hover = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (hover) => {
      current = hover;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function NowDashboard({ goals, sprintsOf, focus, lookup, activity, onSelect }: Props) {
  const t = useT();
  const toast = useToast();
  const view = nowView(goals, sprintsOf, focus, lookup.slugOf);
  const day = dayOf(activity.events, finalStatuses(goals), useToday());
  const shown = cardsIn([...view.now, ...view.next]);
  const [hover] = useState(createHoverStore);
  const listed = [...view.now, ...view.next];
  // With the setting off, or no plugin reporting agents, the crew is absent:
  // no strip, no marker.
  const crew = activity.crew.status === "absent" ? null : activity.crew;
  const held = holders(crew?.agents ?? []);
  const where = whereIn(listed);
  // The agent whose row the reader points at, by name: its goal is outlined
  // among the tracks for as long as the agent is listed and holds a card
  // under it, so an agent leaving takes the outline with it.
  const [pointed, setPointed] = useState<string | null>(null);
  const unpoint = useCallback((agent: string) => setPointed((p) => (p === agent ? null : p)), []);
  const pointedAt = pointed === null ? undefined : crew?.agents.find((a) => a.name === pointed);
  const lit = pointedAt?.card ? (where.get(pointedAt.card.taskId)?.goalId ?? null) : null;

  // What the page showed first stays still; what arrives after it animates.
  const ready = useRef(false);
  useEffect(() => {
    ready.current = true;
  }, []);

  // A goal joining or leaving Now says so, unless the reader changed the focus.
  const nowIds = view.now.map((g) => g.goal.card.id).join(",");
  const previous = useRef({ ids: nowIds, focus });
  useEffect(() => {
    const before = previous.current;
    previous.current = { ids: nowIds, focus };
    if (before.focus !== focus || before.ids === nowIds) return;
    const was = new Set(before.ids.split(","));
    const is = new Set(nowIds.split(","));
    const goalOf = (id: string) => goals.find((g) => g.card.id === id);
    const named = (id: string) => {
      const goal = goalOf(id);
      return goal ? ticketOf(goal.card, lookup.slugOf) : "";
    };
    for (const id of is) if (id && !was.has(id)) toast.info(t("now.joins", { ticket: named(id) }));
    for (const id of was) {
      if (!id || is.has(id)) continue;
      // A goal leaves Now done, or back to waiting: the toast says which.
      const done = goalOf(id)?.card.isCompleted === true;
      toast.info(t(done ? "now.completes" : "now.leaves", { ticket: named(id) }));
    }
  }, [nowIds, focus, goals, lookup, t, toast]);

  const [tracks, dropTrack] = usePresence(view.now, (g) => g.goal.card.id);
  const [rows, dropRow] = usePresence(view.next, (g) => g.goal.card.id);
  const inProgress = view.now.reduce((n, g) => n + g.tally.active, 0);
  const count = (ids: ReadonlySet<string>) => [...ids].filter((id) => shown.has(id)).length;
  // A first-paint flag read during render on purpose: as state it would cost
  // a second render of the whole dashboard just to say "mounted".
  const appear = ready.current;

  return (
    <div className="kpg-now">
      <div className="kpg-now-main">
        <div className="kpg-kpis">
          <Kpi value={inProgress} label={t("now.kpiActive")} />
          <Kpi value={count(day.started)} label={t("now.kpiStarted")} />
          <Kpi value={count(day.done)} label={t("now.kpiDone")} />
          <Kpi value={view.now.length} label={t("now.kpiGoals")} />
        </div>

        <h2 className="kpg-now-section">
          {t("now.now")} <small>{t("now.nowHint")}</small>
        </h2>
        {view.now.length === 0 && <p className="kpg-note">{t("now.nothingNow")}</p>}
        {tracks.map((entry) => (
          <Presence
            key={entry.key}
            leaving={entry.leaving}
            appear={appear}
            onExited={() => dropTrack(entry.key)}
            className="kpg-track-wrap"
          >
            <Track
              now={entry.item}
              held={held}
              lit={lit === entry.key}
              day={day}
              focus={focus}
              lookup={lookup}
              sprints={sprintsOf(entry.key)}
              onSelect={onSelect}
              onHover={hover.set}
            />
          </Presence>
        ))}

        <h2 className="kpg-now-section">
          {t("now.next")} <small>{t("now.nextHint")}</small>
        </h2>
        {view.next.length === 0 && rows.length === 0 && <p className="kpg-note">{t("now.nothingNext")}</p>}
        {rows.length > 0 && (
          <div className="kpg-queue">
            {rows.map((entry) => (
              <Presence key={entry.key} leaving={entry.leaving} appear={appear} onExited={() => dropRow(entry.key)}>
                <QueueRow
                  next={entry.item}
                  held={held.get(entry.key)}
                  lit={lit === entry.key}
                  lookup={lookup}
                  onSelect={onSelect}
                />
              </Presence>
            ))}
          </div>
        )}
      </div>
      <div className="kpg-now-side">
        {crew && (
          <AgentsStrip
            crew={crew}
            groups={groupCrew(
              crew.agents,
              listed.map((g) => ({
                id: g.goal.card.id,
                ticket: ticketOf(g.goal.card, lookup.slugOf),
                title: g.goal.card.title,
              })),
              (id) => where.get(id),
            )}
            whereOf={(id) => where.get(id)}
            onPoint={setPointed}
            onUnpoint={unpoint}
          />
        )}
        <Feed events={activity.events} shown={shown} lookup={lookup} ready={appear} />
      </div>
      <Tooltip store={hover} />
    </div>
  );
}

function Kpi({ value, label }: { value: number; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef(value);
  useEffect(() => {
    if (last.current !== value && ref.current) {
      ref.current.animate([{ borderColor: "var(--ring)" }, { borderColor: "var(--border)" }], {
        duration: 1000,
        easing: "ease-out",
      });
    }
    last.current = value;
  }, [value]);
  return (
    <div className="kpg-kpi" ref={ref}>
      <Count value={value} className="kpg-kpi-value" />
      <span className="kpg-kpi-label">{label}</span>
    </div>
  );
}

// Where each listed card stands, by task id: the goal it is under (a goal is
// under itself) and its column, for the strip's groups and pips.
function whereIn(goals: readonly NowGoal[]): Map<string, Where> {
  const where = new Map<string, Where>();
  for (const g of goals) {
    const goalId = g.goal.card.id;
    if (!where.has(goalId)) where.set(goalId, { goalId, state: stateOf(g.goal.card) });
    for (const tok of g.tokens) if (!where.has(tok.card.id)) where.set(tok.card.id, { goalId, state: tok.state });
  }
  return where;
}

const RADIUS = 18;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

type TrackProps = {
  now: NowGoal;
  held: ReadonlyMap<string, readonly Agent[]>;
  lit: boolean;
  day: Day;
  focus: string | null;
  lookup: Lookup;
  sprints: readonly CardSummary[];
  onSelect: (goalId: string) => void;
  onHover: (hover: Hover) => void;
};

function Track({ now, held, lit, day, focus, lookup, sprints, onSelect, onHover }: TrackProps) {
  const t = useT();
  const openTask = useOpenTask();
  const layer = useRef<HTMLDivElement>(null);
  const ring = useRef<SVGSVGElement>(null);
  const stage = useRef<Stage | null>(null);
  const drawn = useRef<string | null>(null);
  // The stage outlives renders: these reach the latest callbacks from it.
  const open = useEffectEvent((id: string) => openTask(id));
  const hovered = useEffectEvent((hover: Hover) => onHover(hover));

  const { goal, tally } = now;
  const total = tally.done + tally.active + tally.open;
  const ratio = total === 0 ? 0 : tally.done / total;
  const doneToday = now.tokens.filter((tok) => day.done.has(tok.card.id)).length;
  const tokens: StageToken[] = now.tokens.map((tok) => {
    const since = day.since.get(tok.card.id);
    const agents = held.get(tok.card.id) ?? [];
    return {
      id: tok.card.id,
      state: tok.state,
      color: boardColor(lookup.slugOf(tok.card.projectId)),
      ticket: ticketOf(tok.card, lookup.slugOf),
      title: tok.card.title,
      deep: tok.deep,
      parentId: tok.parentId,
      since: tok.state === "active" && since ? t("now.since", { time: clock(since) }) : null,
      dim: focus !== null && tok.card.projectId !== focus,
      agents: agents.map((a) => ({ mark: markOf(a.name), state: a.state })),
      heldBy: agents.length === 0 ? null : t("agents.heldBy", { agents: holdersNamed(agents, t) }),
    };
  });
  const signature = JSON.stringify(tokens);

  useLayoutEffect(() => {
    if (!layer.current) return;
    const created = createStage(layer.current, {
      onOpen: (id) => open(id),
      onHover: (token, rect) => hovered(token && rect ? { token, rect } : null),
      onLanded: () =>
        ring.current?.animate([{ transform: "scale(1)" }, { transform: "scale(1.14)" }, { transform: "scale(1)" }], {
          duration: 650,
          easing: "cubic-bezier(.2,.8,.2,1)",
        }),
    });
    stage.current = created;
    return () => {
      created.destroy();
      stage.current = null;
      drawn.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (!stage.current || drawn.current === signature) return;
    stage.current.update(tokens, drawn.current !== null);
    drawn.current = signature;
  });

  const ticket = ticketOf(goal.card, lookup.slugOf);
  return (
    <section className="kpg-track" data-lit={lit || undefined}>
      <header className="kpg-track-head">
        <svg ref={ring} className="kpg-ring" width="46" height="46" viewBox="0 0 46 46" aria-hidden="true">
          <circle cx="23" cy="23" r={RADIUS} className="kpg-ring-bg" />
          <circle
            cx="23"
            cy="23"
            r={RADIUS}
            className="kpg-ring-fg"
            strokeDasharray={CIRCUMFERENCE.toFixed(2)}
            strokeDashoffset={(CIRCUMFERENCE * (1 - ratio)).toFixed(2)}
            transform="rotate(-90 23 23)"
          />
        </svg>
        <div className="kpg-track-text">
          <div className="kpg-track-title">
            <span
              className="kpg-ticket kpg-ticket-board"
              style={boardVar(boardColor(lookup.slugOf(goal.card.projectId)))}
            >
              {ticket}
            </span>
            <button
              type="button"
              className="kpg-epic-title"
              data-goal={goal.card.id}
              onClick={() => onSelect(goal.card.id)}
            >
              {goal.card.title}
            </button>
            <HeldMarks agents={held.get(goal.card.id)} />
            <SprintChips sprints={sprints} slugOf={lookup.slugOf} />
          </div>
          <p className="kpg-track-meta">
            <Count value={Math.round(ratio * 100)} suffix="%" /> · <Count value={tally.done} /> {t("now.of")}{" "}
            <Count value={total} /> {t("now.cardsDone")} · <Count value={tally.active} /> {t("now.inProgress")}
            {doneToday > 0 && (
              <span className="kpg-today">
                {" · +"}
                <Count value={doneToday} /> {t("now.doneToday")}
              </span>
            )}
          </p>
        </div>
      </header>
      <div className="kpg-stage">
        {(["open", "active", "done"] as const).map((state) => {
          const [from, to] = COLUMNS[state];
          return (
            <div
              key={state}
              className="kpg-col"
              data-state={state}
              style={{ left: `${from * 100}%`, width: `${(to - from) * 100}%` }}
            >
              <span className="kpg-col-label">
                {t(`now.col.${state}`)} <Count value={tally[state]} />
              </span>
            </div>
          );
        })}
        <div ref={layer} className="kpg-layer" />
      </div>
    </section>
  );
}

type QueueRowProps = {
  next: NowGoal;
  held: readonly Agent[] | undefined;
  lit: boolean;
  lookup: Lookup;
  onSelect: (goalId: string) => void;
};

function QueueRow({ next, held, lit, lookup, onSelect }: QueueRowProps) {
  const { goal, tally } = next;
  const total = tally.done + tally.active + tally.open;
  const ticket = ticketOf(goal.card, lookup.slugOf);
  return (
    <div className="kpg-queue-row" data-lit={lit || undefined}>
      <span className="kpg-ticket kpg-ticket-board" style={boardVar(boardColor(lookup.slugOf(goal.card.projectId)))}>
        {ticket}
      </span>
      <span className="kpg-queue-name">
        <button
          type="button"
          className="kpg-epic-title"
          data-goal={goal.card.id}
          onClick={() => onSelect(goal.card.id)}
        >
          {goal.card.title}
        </button>
        <HeldMarks agents={held} />
      </span>
      <span className="kpg-bar" aria-hidden="true">
        <span
          className="kpg-bar-fill kpg-bar-done"
          style={{ width: `${total === 0 ? 0 : (tally.done / total) * 100}%` }}
        />
      </span>
      <span className="kpg-count">
        <Count value={tally.done} />/<Count value={total} />
      </span>
    </div>
  );
}

type Shown = ReturnType<typeof cardsIn>;

function Feed({
  events,
  shown,
  lookup,
  ready,
}: {
  events: readonly ActivityEvent[];
  shown: Shown;
  lookup: Lookup;
  ready: boolean;
}) {
  const t = useT();
  // The feed follows the focus: a change to a shown card. Cards seen under a
  // goal stay known only so that a deleted one still has a name.
  // A render-time cache, on purpose: it only ever grows, so reading it during
  // render cannot show anything a later render would contradict.
  const known = useRef<Shown>(new Map());
  for (const [id, entry] of shown) known.current.set(id, entry);
  const relevant = events
    .filter((e) => shown.has(e.taskId) || (e.kind === "deleted" && known.current.has(e.taskId)))
    .slice(-FEED_SIZE)
    .reverse();
  const [items, drop] = usePresence(relevant, (e) => String(e.seq));

  return (
    <aside className="kpg-feed" aria-label={t("now.activity")}>
      <h2 className="kpg-feed-title">{t("now.activity")}</h2>
      <p className="kpg-note">{t("now.activityHint")}</p>
      {relevant.length === 0 && items.length === 0 && <p className="kpg-note">{t("now.nothingYet")}</p>}
      {items.map((entry) => {
        const e = entry.item;
        const found = known.current.get(e.taskId);
        if (!found) return null;
        return (
          <Presence
            key={entry.key}
            leaving={entry.leaving}
            appear={ready}
            onExited={() => drop(entry.key)}
            className="kpg-feed-wrap"
          >
            <div className="kpg-feed-item" data-kind={feedKind(e)}>
              <div className="kpg-feed-top">
                <span>{clock(e.at)}</span>
                <span>
                  {lookup.nameOf(e.projectId)} · {ticketOf(found.goal, lookup.slugOf)}
                </span>
              </div>
              <div>
                <span
                  className="kpg-ticket kpg-ticket-board"
                  style={boardVar(boardColor(lookup.slugOf(found.card.projectId)))}
                >
                  {ticketOf(found.card, lookup.slugOf)}
                </span>{" "}
                {describe(e, t, lookup)}
              </div>
              <div className="kpg-feed-card">{e.title ?? found.card.title}</div>
            </div>
          </Presence>
        );
      })}
    </aside>
  );
}

function feedKind(e: ActivityEvent): string {
  if (e.kind !== "status") return e.kind;
  if (e.to === "done") return "done";
  return starts(e) ? "started" : "status";
}

// "in-progress" → "In progress": the column slug as the board names it.
const columnName = (slug: string | null) => {
  const words = (slug ?? "").replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function describe(
  e: ActivityEvent,
  t: (key: string, options?: Record<string, unknown>) => string,
  lookup: Lookup,
): string {
  switch (e.kind) {
    case "status":
      return `${columnName(e.from)} → ${columnName(e.to)}`;
    case "created":
      return t("now.created");
    case "title":
      return t("now.renamed");
    case "moved":
      return t("now.moved", { board: lookup.nameOf(e.to ?? "") });
    case "deleted":
      return t("now.deleted");
  }
}

function Tooltip({ store }: { store: HoverStore }) {
  const t = useT();
  const hover = useSyncExternalStore(store.subscribe, store.get);
  if (!hover) return null;
  const { token, rect } = hover;
  const left = Math.min(rect.left, window.innerWidth - 340);
  return (
    <div className="kpg-tip" style={{ left: Math.max(8, left), top: rect.bottom + 8 }} role="tooltip">
      <span className="kpg-ticket kpg-ticket-board" style={boardVar(token.color)}>
        {token.ticket}
      </span>{" "}
      {token.title}
      <div className="kpg-tip-meta">
        {t(`now.col.${token.state}`)}
        {token.since ? ` · ${token.since}` : ""}
        {token.heldBy ? ` · ${token.heldBy}` : ""}
      </div>
    </div>
  );
}
