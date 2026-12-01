// The goal tree: epics, the tasks that serve them, and those tasks' subtasks.
//
// Pure functions over plain data, so the shape of the tree is tested without
// Kaneo. The page loads cards and relations (load-goals.ts) and hands them here.

export type CardSummary = {
  id: string;
  title: string;
  status: string;
  isCompleted: boolean;
  number: number | null;
  projectId: string;
  priority: string | null;
};

export type Relation = {
  sourceTaskId: string;
  targetTaskId: string;
  relationType: string;
};

export type Progress = { done: number; total: number };

export type GoalNode = {
  card: CardSummary;
  children: GoalNode[];
  // Over the direct children ("3 of 5 tasks done"): it reads the way the
  // board is worked. A node without children counts itself.
  progress: Progress;
  // Children before any filtering, so a view that hides the done ones can
  // still tell "all done" from "nothing linked yet".
  childCount: number;
  // The card or one of its descendants sits in a work-in-progress column.
  active: boolean;
};

// Kaneo has no notion of a work-in-progress column: a board names its own
// "doing", or keeps Kaneo's default "in-progress".
const ACTIVE_STATUSES = new Set(["doing", "in-progress"]);

export function isActiveStatus(status: string): boolean {
  return ACTIVE_STATUSES.has(status.trim().toLowerCase());
}

// Kaneo stores a subtask link with the parent as its source.
export function subtaskChildIds(parentId: string, relations: Relation[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const rel of relations) {
    if (rel.relationType !== "subtask" || rel.sourceTaskId !== parentId) continue;
    if (rel.targetTaskId === parentId || seen.has(rel.targetTaskId)) continue;
    seen.add(rel.targetTaskId);
    ids.push(rel.targetTaskId);
  }
  return ids;
}

// The other way up: the cards a card is a subtask of, by the same rules.
export function subtaskParentIds(childId: string, relations: Relation[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const rel of relations) {
    if (rel.relationType !== "subtask" || rel.targetTaskId !== childId) continue;
    if (rel.sourceTaskId === childId || seen.has(rel.sourceTaskId)) continue;
    seen.add(rel.sourceTaskId);
    ids.push(rel.sourceTaskId);
  }
  return ids;
}

export function progressOf(card: CardSummary, children: GoalNode[]): Progress {
  if (children.length === 0) return { done: card.isCompleted ? 1 : 0, total: 1 };
  const done = children.filter((child) => child.card.isCompleted).length;
  return { done, total: children.length };
}

export type TreeInput = {
  cards: ReadonlyMap<string, CardSummary>;
  childIds: ReadonlyMap<string, readonly string[]>;
  // Levels below the root: 2 gives epic → task → subtask.
  maxDepth: number;
};

// A card missing from `cards` (on a board the reader cannot open) is left out.
// A cycle (A is a subtask of B, B of A) stops at the card already on the path.
export function buildGoalNode(rootId: string, input: TreeInput): GoalNode | null {
  if (input.maxDepth < 0) throw new Error("maxDepth must be at least 0");
  return buildNode(rootId, input, 0, new Set());
}

function buildNode(id: string, input: TreeInput, depth: number, path: ReadonlySet<string>): GoalNode | null {
  const card = input.cards.get(id);
  if (!card || path.has(id)) return null;
  const nextPath = new Set(path).add(id);
  const children =
    depth >= input.maxDepth
      ? []
      : (input.childIds.get(id) ?? [])
          .map((childId) => buildNode(childId, input, depth + 1, nextPath))
          .filter((node): node is GoalNode => node !== null);
  const active = isActiveStatus(card.status) || children.some((child) => child.active);
  return { card, children, progress: progressOf(card, children), childCount: children.length, active };
}

// Open epics first, those in motion at the top, then by board and number, so
// the order holds still between reloads.
export function sortGoals(nodes: readonly GoalNode[], slugOf: (projectId: string) => string): GoalNode[] {
  return [...nodes].sort(
    (a, b) =>
      Number(a.card.isCompleted) - Number(b.card.isCompleted) ||
      Number(b.active) - Number(a.active) ||
      slugOf(a.card.projectId).localeCompare(slugOf(b.card.projectId)) ||
      (a.card.number ?? 0) - (b.card.number ?? 0),
  );
}

export function ticketOf(card: CardSummary, slugOf: (projectId: string) => string): string {
  const slug = slugOf(card.projectId);
  return card.number === null ? slug : `${slug}-${card.number}`;
}

export function hideCompleted(node: GoalNode): GoalNode {
  const children = node.children.filter((child) => !child.card.isCompleted).map(hideCompleted);
  return { ...node, children };
}

// An epic serves a board when it sits on that board or any card below it
// does: a card on board B working toward an epic on board A puts that epic
// in B's focus, because that is the objective B's card serves.
export function touchesProject(node: GoalNode, projectId: string): boolean {
  return node.card.projectId === projectId || node.children.some((child) => touchesProject(child, projectId));
}

export function focusOn(goals: readonly GoalNode[], projectId: string | null): GoalNode[] {
  return projectId === null ? [...goals] : goals.filter((goal) => touchesProject(goal, projectId));
}

// The boards the goals touch, with how many goals touch each, for the focus
// switcher. Ordered by slug so the switcher holds still between reloads.
export function boardsTouched(
  goals: readonly GoalNode[],
  slugOf: (projectId: string) => string,
): { projectId: string; goals: number }[] {
  const counts = new Map<string, number>();
  for (const goal of goals) {
    for (const projectId of projectsIn(goal)) counts.set(projectId, (counts.get(projectId) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([projectId, count]) => ({ projectId, goals: count }))
    .sort((a, b) => slugOf(a.projectId).localeCompare(slugOf(b.projectId)));
}

function projectsIn(node: GoalNode): Set<string> {
  const ids = new Set([node.card.projectId]);
  for (const child of node.children) for (const id of projectsIn(child)) ids.add(id);
  return ids;
}

export type CardState = "done" | "active" | "open";

export function stateOf(card: CardSummary): CardState {
  if (card.isCompleted) return "done";
  return isActiveStatus(card.status) ? "active" : "open";
}

// Every card below the epic, at any depth, each once (a card serving two
// tasks of the same epic is still one card of work).
export function descendants(node: GoalNode): CardSummary[] {
  const seen = new Map<string, CardSummary>();
  const visit = (current: GoalNode) => {
    for (const child of current.children) {
      if (!seen.has(child.card.id)) seen.set(child.card.id, child.card);
      visit(child);
    }
  };
  visit(node);
  return [...seen.values()];
}

export type Tally = Record<CardState, number>;

export function tallyOf(cards: readonly CardSummary[]): Tally {
  const tally: Tally = { done: 0, active: 0, open: 0 };
  for (const card of cards) tally[stateOf(card)] += 1;
  return tally;
}
