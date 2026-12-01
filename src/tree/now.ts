// The Now dashboard's model: which goals are being worked, every card below
// each as a token in one of three columns, and the day's counts from the
// activity log. Pure functions over the tree and the log, so the page only
// draws what these return.

import type { ActivityEvent } from "../server/activity-log.js";
import { type CardState, type CardSummary, focusOn, type GoalNode, stateOf, type Tally, tallyOf } from "./goal-tree.js";
import { entersFlight } from "./in-flight.js";

export type Token = {
  card: CardSummary;
  state: CardState;
  // A subtask of a task, not linked to the goal itself.
  deep: boolean;
  // The task it was reached under, or null for a card linked to the goal.
  // The loader reads no closed card's subtasks, so they leave the
  // tree when their task closes: the page folds them into it.
  parentId: string | null;
};

export type NowGoal = {
  goal: GoalNode;
  tokens: Token[];
  tally: Tally;
  inSprint: boolean;
};

// Every card below the goal once, at the shallowest level it is linked from:
// a card serving the goal directly and through a task is a task.
export function tokensOf(goal: GoalNode): Token[] {
  const seen = new Map<string, Token>();
  type Step = { node: GoalNode; parentId: string | null };
  let level: Step[] = goal.children.map((node) => ({ node, parentId: null }));
  for (let depth = 1; level.length > 0 && depth <= 8; depth += 1) {
    const next: Step[] = [];
    for (const { node, parentId } of level) {
      if (!seen.has(node.card.id)) {
        seen.set(node.card.id, { card: node.card, state: stateOf(node.card), deep: depth > 1, parentId });
      }
      next.push(...node.children.map((child) => ({ node: child, parentId: node.card.id })));
    }
    level = next;
  }
  return [...seen.values()];
}

// When news can change the page. A change to a card it shows (a goal, a card
// under one, or a sprint card on a chip): at once. A new card can only join
// the tree through a link or an `epic` label, and Kaneo sends no event for
// either and writes them in a request of its own after the card is created:
// so one reread a little later, which an immediate one would race, even in a
// batch that also asks for one at once. A card outside the page moved or
// deleted cannot change it. Every needless reread costs a full tree read
// (a few hundred calls on a large workspace) per open tab.
export type Reread = { now: boolean; soon: boolean };

export function rereadFor(
  events: readonly ActivityEvent[],
  goals: readonly GoalNode[],
  sprintIds: Iterable<string> = [],
): Reread {
  const ids = new Set<string>(sprintIds);
  const visit = (node: GoalNode) => {
    ids.add(node.card.id);
    node.children.forEach(visit);
  };
  goals.forEach(visit);
  return {
    now: events.some((e) => ids.has(e.taskId)),
    soon: events.some((e) => e.kind === "created"),
  };
}

export type NowView = { now: NowGoal[]; next: NowGoal[] };

// Open goals only. A goal is Now while it is in an open sprint or anything
// below it is in progress; every other open goal waits under Up next. The
// order is by sprint, then board and number, and never by activity, so a
// track holds its place when its last card in progress finishes.
export function nowView(
  goals: readonly GoalNode[],
  sprintsOf: (goalId: string) => readonly CardSummary[],
  focus: string | null,
  slugOf: (projectId: string) => string,
): NowView {
  const open = focusOn(goals, focus).filter((goal) => !goal.card.isCompleted);
  const all = open.map((goal): NowGoal => {
    const tokens = tokensOf(goal);
    return { goal, tokens, tally: tallyOf(tokens.map((t) => t.card)), inSprint: sprintsOf(goal.card.id).length > 0 };
  });
  const byBoard = (a: NowGoal, b: NowGoal) =>
    slugOf(a.goal.card.projectId).localeCompare(slugOf(b.goal.card.projectId)) ||
    (a.goal.card.number ?? 0) - (b.goal.card.number ?? 0);
  const isNow = (g: NowGoal) => g.inSprint || g.goal.active;
  return {
    now: all.filter(isNow).sort((a, b) => Number(b.inSprint) - Number(a.inSprint) || byBoard(a, b)),
    next: all.filter((g) => !isNow(g)).sort(byBoard),
  };
}

// The column slugs that close a card, per board, learned from the closed cards
// the tree holds. A board with no closed card in the tree falls back on "done",
// the final column of every board in this workspace.
export function finalStatuses(goals: readonly GoalNode[]): Set<string> {
  const finals = new Set<string>();
  const visit = (node: GoalNode) => {
    if (node.card.isCompleted) finals.add(`${node.card.projectId}:${node.card.status}`);
    node.children.forEach(visit);
  };
  goals.forEach(visit);
  return finals;
}

export function closes(event: ActivityEvent, finals: ReadonlySet<string>): boolean {
  if (event.kind !== "status" || event.to === null) return false;
  return finals.has(`${event.projectId}:${event.to}`) || event.to === "done";
}

// A card starting: its status moving into flight from outside it.
export function starts(event: ActivityEvent): boolean {
  return event.kind === "status" && entersFlight(event.from, event.to);
}

export type Day = {
  // Cards that went into flight today, each once.
  started: Set<string>;
  // Cards that reached a final column today, each once.
  done: Set<string>;
  // When each card last went into flight, as an ISO time.
  since: Map<string, string>;
};

// `dayStart` is the reader's local midnight: "today" is the reader's day.
export function dayOf(events: readonly ActivityEvent[], finals: ReadonlySet<string>, dayStart: Date): Day {
  const day: Day = { started: new Set(), done: new Set(), since: new Map() };
  const from = dayStart.getTime();
  for (const event of events) {
    if (starts(event)) day.since.set(event.taskId, event.at);
    if (Date.parse(event.at) < from) continue;
    if (starts(event)) day.started.add(event.taskId);
    if (closes(event, finals)) day.done.add(event.taskId);
  }
  return day;
}

// The cards the view shows, by id, for the activity rail and the counts: a
// change to a card outside every shown goal is not this page's news.
export function cardsIn(goals: readonly NowGoal[]): Map<string, { card: CardSummary; goal: CardSummary }> {
  const cards = new Map<string, { card: CardSummary; goal: CardSummary }>();
  for (const g of goals) {
    for (const t of g.tokens) if (!cards.has(t.card.id)) cards.set(t.card.id, { card: t.card, goal: g.goal.card });
  }
  return cards;
}
