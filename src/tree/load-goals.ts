// Loads the goal tree through Kaneo's own API, as the signed-in reader.
//
// Epics are the cards carrying the `epic` label: one call lists every label
// attachment of the workspace. The tree is then walked card by card through
// GET /task-relation/:id, which returns each link with both cards and crosses
// boards. The project-wide relation endpoint would be one call per board, but
// it drops every link that leaves the board, and epics span boards.
//
// Cost: one call per epic and one per open task. A closed card's own subtasks
// are never read: it counts as done whole, and the page hides closed work by
// default. Subtasks, the last level, are never asked for their own links.
// `maxReads` is checked before each level, so a cut drops a whole level, never
// an arbitrary part of one. Most of a workspace's links lead to closed cards:
// counting every card met, as this walk did once, cut a large workspace off
// after the first level.
//
// An epic is in a sprint when a card under it is: a card pulled into a sprint
// is linked `related` to the sprint card on the sprint board. Those
// links are read from the open sprint cards, a handful, rather than from every
// card in the tree, so a closed task or a subtask pulled alone counts too. The
// sprint card names its epics in its goals' text and never links them.

import { z } from "zod/mini";
import { chainsToEpics, sprintCardsOf } from "./card-goals.js";
import {
  buildGoalNode,
  type CardSummary,
  type GoalNode,
  type Progress,
  sortGoals,
  subtaskChildIds,
  subtaskParentIds,
} from "./goal-tree.js";

// The SDK's client returns whatever JSON came back. Each answer is parsed
// here, once, so a change in Kaneo's API shows as a load error naming the
// field instead of a tree drawn from undefined.
export type Api = { get(path: string): Promise<unknown> };

// The SDK's client takes no abort signal. A load the page has abandoned (a
// newer one replaced it) stops at its next read instead of walking on: only
// the reads already sent finish.
export function abortable(api: Api, signal: AbortSignal): Api {
  return {
    async get(path) {
      signal.throwIfAborted();
      return api.get(path);
    },
  };
}

const cardSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  isCompleted: z.boolean(),
  number: z.nullable(z.number()),
  projectId: z.string(),
  priority: z.nullable(z.string()),
});
// A label Kaneo has started deleting still comes back, with deletionStartedAt set.
const labelSchema = z.object({
  name: z.string(),
  taskId: z.nullable(z.string()),
  deletionStartedAt: z.optional(z.nullable(z.string())),
});
const projectSchema = z.object({ id: z.string(), name: z.string(), slug: z.string() });
const relationSchema = z.object({
  sourceTaskId: z.string(),
  targetTaskId: z.string(),
  relationType: z.string(),
  sourceTask: z.nullable(cardSchema),
  targetTask: z.nullable(cardSchema),
});
const taskSchema = z.omit(cardSchema, { isCompleted: true });
const columnSchema = z.object({ slug: z.string(), isFinal: z.boolean() });
const boardSchema = z.object({
  data: z.object({ columns: z.array(z.object({ isFinal: z.boolean(), tasks: z.array(taskSchema) })) }),
});

export type ProjectRow = z.infer<typeof projectSchema>;
type LabelRow = z.infer<typeof labelSchema>;
type RelationRow = z.infer<typeof relationSchema>;

// A walk is a few hundred reads, and one failure throws all of it away: a read
// that failed in passing (the network, a 5xx, a 429) is tried once more before
// it does. A refusal or a missing card would answer the same again.
const RETRY_DELAY_MS = 400;

export function worthRetrying(error: unknown): boolean {
  if (error instanceof Error && error.name === "AbortError") return false;
  const status = error instanceof Error && "status" in error ? error.status : undefined;
  return typeof status !== "number" || status >= 500 || status === 429;
}

async function getOnceMore(api: Api, path: string): Promise<unknown> {
  try {
    return await api.get(path);
  } catch (error: unknown) {
    if (!worthRetrying(error)) throw error;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    return api.get(path);
  }
}

async function read<T>(api: Api, path: string, schema: z.ZodMiniType<T>): Promise<T> {
  const parsed = schema.safeParse(await getOnceMore(api, path));
  if (!parsed.success) {
    throw new Error(`Kaneo answered ${path.split("?")[0]} in an unexpected shape: ${parsed.error.message}`);
  }
  return parsed.data;
}

export type Limits = {
  // Levels below an epic: 2 is epic → task → subtask.
  maxDepth: number;
  // Relation reads the walk may make, epics included.
  maxReads: number;
  concurrency: number;
};

export const DEFAULT_LIMITS: Limits = { maxDepth: 2, maxReads: 600, concurrency: 6 };

export const EPIC_LABEL = "epic";

// The board holding one card per sprint, by slug. A workspace without one
// shows no sprints.
export const SPRINT_BOARD_SLUG = "SPR";

export type GoalsData = {
  goals: GoalNode[];
  projects: ReadonlyMap<string, ProjectRow>;
  // The open sprint cards each epic is in, by epic id; absent when none.
  sprints: ReadonlyMap<string, CardSummary[]>;
  // The walk stopped at maxReads: some branches are missing.
  truncated: boolean;
  // When the walk started (ms, this browser's clock): a change after it may
  // or may not be in the tree, so it counts as news.
  readAt: number;
};

export function epicIdsOf(labels: readonly LabelRow[]): string[] {
  const ids = labels.flatMap((label) =>
    label.taskId && !label.deletionStartedAt && label.name.trim().toLowerCase() === EPIC_LABEL ? [label.taskId] : [],
  );
  return [...new Set(ids)];
}

// The cards each open sprint card is linked to as related, in either
// direction: Kaneo keeps one row per link, whichever end made it. A link
// between two sprint cards names no work.
export function sprintMembersOf(
  sprints: readonly { sprint: CardSummary; relations: readonly RelationRow[] }[],
  sprintProjectId: string,
): Map<string, CardSummary[]> {
  const members = new Map<string, CardSummary[]>();
  for (const { sprint, relations } of sprints) {
    for (const rel of relations) {
      if (rel.relationType !== "related") continue;
      const other = rel.sourceTaskId === sprint.id ? rel.targetTask : rel.sourceTask;
      if (!other || other.projectId === sprintProjectId) continue;
      const found = members.get(other.id) ?? [];
      if (!found.some((s) => s.id === sprint.id)) members.set(other.id, [...found, sprint]);
    }
  }
  return members;
}

// One sprint card per week, newest first: the newest hundred hold every open
// one for years, and a sprint left open that long is its own problem.
async function loadSprintMembers(
  api: Api,
  sprintProjectId: string,
  concurrency: number,
): Promise<Map<string, CardSummary[]>> {
  const board = await read(
    api,
    `/task/tasks/${encodeURIComponent(sprintProjectId)}?limit=100&sortBy=createdAt&sortOrder=desc`,
    boardSchema,
  );
  const open = board.data.columns
    .filter((column) => !column.isFinal)
    .flatMap((column) => column.tasks.map((task) => ({ ...task, isCompleted: false })));
  const rows = await mapBounded(open, concurrency, (sprint) =>
    read(api, `/task-relation/${encodeURIComponent(sprint.id)}`, z.array(relationSchema)),
  );
  return sprintMembersOf(
    open.map((sprint, index) => ({ sprint, relations: rows[index] ?? [] })),
    sprintProjectId,
  );
}

export async function loadGoals(api: Api, workspaceId: string, limits: Limits = DEFAULT_LIMITS): Promise<GoalsData> {
  const readAt = Date.now();
  const ws = encodeURIComponent(workspaceId);
  const [labels, projectRows] = await Promise.all([
    read(api, `/label/workspace/${ws}`, z.array(labelSchema)),
    read(api, `/project?workspaceId=${ws}`, z.array(projectSchema)),
  ]);
  const projects = new Map(projectRows.map((p) => [p.id, p]));
  const epicIds = epicIdsOf(labels);
  const sprintBoard = projectRows.find((p) => p.slug.toUpperCase() === SPRINT_BOARD_SLUG);

  const state: WalkState = { cards: new Map(), childIds: new Map() };
  const [truncated, sprintMembers] = await Promise.all([
    walk(api, epicIds, state, limits),
    sprintBoard ? loadSprintMembers(api, sprintBoard.id, limits.concurrency) : new Map<string, CardSummary[]>(),
  ]);
  await fillChildlessEpics(api, epicIds, state);

  const slugOf = (projectId: string) => projects.get(projectId)?.slug ?? "?";
  const { cards, childIds } = state;
  const goals = epicIds
    .map((id) => buildGoalNode(id, { cards, childIds, maxDepth: limits.maxDepth }))
    .filter((node): node is GoalNode => node !== null);
  const sprints = new Map(
    goals.flatMap((goal) => {
      const found = sprintCardsOf(goal, sprintMembers);
      return found.length > 0 ? [[goal.card.id, found] as const] : [];
    }),
  );
  return { goals: sortGoals(goals, slugOf), projects, sprints, truncated, readAt };
}

type WalkState = {
  cards: Map<string, CardSummary>;
  childIds: Map<string, string[]>;
};

export type CardGoals = {
  // The card's own progress when it is an epic, over the tasks linked below it.
  goal: Progress | null;
  // Each chain from an epic down to the card's parent (card-goals.ts).
  chains: CardSummary[][];
  projects: ReadonlyMap<string, ProjectRow>;
  // The climb stopped at maxUp with parents left unread: a goal may sit above.
  cutOff: boolean;
};

// The goals one card serves, read upward from the card: its relations, then
// its parents', one level per round. A card page pays a few calls, not the
// whole tree the Goals page walks, so the panel can reload on every visit.
export async function loadCardGoals(api: Api, workspaceId: string, taskId: string, maxUp = 4): Promise<CardGoals> {
  const ws = encodeURIComponent(workspaceId);
  const [labels, projectRows] = await Promise.all([
    read(api, `/label/workspace/${ws}`, z.array(labelSchema)),
    read(api, `/project?workspaceId=${ws}`, z.array(projectSchema)),
  ]);
  const epicIds = new Set(epicIdsOf(labels));
  const parentsOf = new Map<string, CardSummary[]>();
  let own: RelationRow[] = [];
  let frontier = [taskId];
  for (let level = 0; level < maxUp && frontier.length > 0; level += 1) {
    const rows = await mapBounded(frontier, DEFAULT_LIMITS.concurrency, (id) =>
      read(api, `/task-relation/${encodeURIComponent(id)}`, z.array(relationSchema)),
    );
    const next: string[] = [];
    frontier.forEach((id, index) => {
      const relations = rows[index] ?? [];
      if (id === taskId) own = relations;
      const parents = cardsOf(subtaskParentIds(id, relations), relations);
      parentsOf.set(id, parents);
      next.push(...parents.map((p) => p.id));
    });
    // Filtered once the round is in: a parent met twice in one round, by a
    // card and by its own parent, is read once and leaves no false cut.
    frontier = [...new Set(next)].filter((id) => !parentsOf.has(id));
  }
  const children = cardsOf(subtaskChildIds(taskId, own), own);
  return {
    goal: epicIds.has(taskId) ? { done: children.filter((c) => c.isCompleted).length, total: children.length } : null,
    chains: chainsToEpics(taskId, parentsOf, (id) => epicIds.has(id)),
    projects: new Map(projectRows.map((row) => [row.id, row])),
    cutOff: frontier.length > 0,
  };
}

// The cards these ids name, from the relation rows that carry them.
function cardsOf(ids: readonly string[], relations: readonly RelationRow[]): CardSummary[] {
  const byId = new Map<string, CardSummary>();
  for (const rel of relations) {
    if (rel.sourceTask) byId.set(rel.sourceTask.id, rel.sourceTask);
    if (rel.targetTask) byId.set(rel.targetTask.id, rel.targetTask);
  }
  return ids.flatMap((id) => {
    const card = byId.get(id);
    return card ? [card] : [];
  });
}

// Breadth first, one level per round, so maxReads cuts the deepest level first.
async function walk(api: Api, roots: readonly string[], state: WalkState, limits: Limits): Promise<boolean> {
  const { cards, childIds } = state;
  let frontier = [...roots];
  let reads = 0;
  for (let depth = 0; depth < limits.maxDepth && frontier.length > 0; depth += 1) {
    if (reads + frontier.length > limits.maxReads) return true;
    reads += frontier.length;
    const rows = await mapBounded(frontier, limits.concurrency, (id) =>
      read(api, `/task-relation/${encodeURIComponent(id)}`, z.array(relationSchema)),
    );
    const next: string[] = [];
    frontier.forEach((id, index) => {
      const relations = rows[index] ?? [];
      for (const rel of relations) {
        if (rel.sourceTask) cards.set(rel.sourceTask.id, rel.sourceTask);
        if (rel.targetTask) cards.set(rel.targetTask.id, rel.targetTask);
      }
      const children = subtaskChildIds(id, relations);
      childIds.set(id, children);
      next.push(...children);
    });
    // Filtered once the round is in, as loadCardGoals does: a card met twice
    // is read once, and a closed one not at all.
    frontier = [...new Set(next)].filter((id) => !childIds.has(id) && cards.get(id)?.isCompleted === false);
  }
  return false;
}

// An epic with no link yet comes back from no relation call: read it alone,
// and its board's columns to know whether it is done. An epic the walk never
// reached, cut at maxReads, stays out rather than cost a read of its own.
async function fillChildlessEpics(api: Api, epicIds: readonly string[], state: WalkState): Promise<void> {
  const { cards } = state;
  const missing = epicIds.filter((id) => state.childIds.has(id) && !cards.has(id));
  const columnsByProject = new Map<string, Promise<z.infer<typeof columnSchema>[]>>();
  const columnsOf = (projectId: string) => {
    const cached = columnsByProject.get(projectId);
    if (cached) return cached;
    const pending = read(api, `/column/${encodeURIComponent(projectId)}`, z.array(columnSchema));
    columnsByProject.set(projectId, pending);
    return pending;
  };
  await mapBounded(missing, DEFAULT_LIMITS.concurrency, async (id) => {
    const task = await read(api, `/task/${encodeURIComponent(id)}`, taskSchema);
    const columns = await columnsOf(task.projectId);
    const isCompleted = columns.some((c) => c.isFinal && c.slug === task.status);
    cards.set(id, {
      id: task.id,
      title: task.title,
      status: task.status,
      number: task.number,
      projectId: task.projectId,
      priority: task.priority,
      isCompleted,
    });
  });
}

export async function mapBounded<T, R>(
  items: readonly T[],
  concurrency: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  if (concurrency < 1) throw new Error("concurrency must be at least 1");
  // Filled by index; every index is written before the workers settle.
  const results: R[] = [];
  // One iterator shared by every worker: each takes the next item when free.
  const queue = items.entries();
  const worker = async () => {
    for (const [index, item] of queue) results[index] = await run(item);
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}
