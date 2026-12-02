// The agents at work, as an Agents plugin reports them:
// an optional companion. Coding agents report their presence to that plugin,
// and its route lists the live ones with the card each holds. Only when the
// workspace turns on "Show agents at work" (settings.ts) and the route is
// there does Now show them beside the goals and mark the cards they hold.
// Otherwise (the setting off, the plugin not installed, or not enabled in
// this workspace) nothing here shows and the page is what it is without.
//
// Pure functions over plain data: the polling lives in use-activity.ts.

import { isPluginApiError } from "@kaneo/plugin-sdk/web";
import { z } from "zod/mini";
import type { CardState } from "../../tree/goal-tree.js";

// Read through Kaneo's API client, whose paths start below /api.
export function presencePath(workspaceId: string): string {
  return `/plugins/agents/workspaces/${encodeURIComponent(workspaceId)}/presence`;
}

const heldSchema = z.object({
  ticket: z.string(),
  taskId: z.string(),
  projectId: z.string(),
  title: z.string(),
});
export type HeldCard = z.infer<typeof heldSchema>;

export const AGENT_STATES = ["working", "reviewing", "waiting"] as const;
export type AgentState = (typeof AGENT_STATES)[number];

const agentSchema = z.object({
  agent: z.string(),
  state: z.string(),
  card: z.nullable(heldSchema),
  parent: z.optional(z.nullable(heldSchema)),
  spawnedBy: z.optional(z.nullable(z.string())),
  // The reporting session: several sessions can report under one name.
  session: z.optional(z.nullable(z.string())),
  // Kaneo's clock at the agent's last report.
  updatedAt: z.iso.datetime({ offset: true }),
});
const answerSchema = z.object({ agents: z.array(z.unknown()) });

export type Agent = {
  // Who the agent is: its name, or its name and session when it reports one,
  // as the Agents plugin tells them apart. A name alone is not enough:
  // sessions that name no role all report their workspace's name, and a role
  // name is reused by each session that takes it. Anything that tells one
  // agent from another (a React key, the ticker's diff) goes by this.
  id: string;
  name: string;
  session: string | null;
  state: AgentState;
  card: HeldCard | null;
  parent: HeldCard | null;
  spawnedBy: string | null;
  updatedAt: string;
};

// An answer not shaped as the route's is not the Agents plugin: null. An agent
// this page cannot draw (a state it does not know, from a later version, or a
// report it cannot read, such as a time it cannot date) is left out rather
// than drawn wrong.
export function parsePresence(raw: unknown): Agent[] | null {
  const parsed = answerSchema.safeParse(raw);
  if (!parsed.success) return null;
  const known = new Set<string>(AGENT_STATES);
  return parsed.data.agents
    .flatMap((raw) => {
      const agent = agentSchema.safeParse(raw);
      return agent.success && known.has(agent.data.state) ? [agent.data] : [];
    })
    .map((a) => {
      const session = a.session ?? null;
      return {
        id: session === null ? a.agent : `${a.agent}:${session}`,
        name: a.agent,
        session,
        state: a.state as AgentState,
        card: a.card,
        parent: a.parent ?? null,
        spawnedBy: a.spawnedBy ?? null,
        updatedAt: a.updatedAt,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || (a.session ?? "").localeCompare(b.session ?? ""));
}

// absent: no Agents plugin answered, so nothing shows. live: the last read
// answered. off: a read failed after one had answered: the last list stays,
// marked as no longer followed.
export type CrewStatus = "absent" | "live" | "off";

export type BlipKind = "joined" | "took" | "dropped" | "state" | "left";

// One line of the ticker: a change seen between two reads, while the page is
// open. The route keeps no history, so the ticker starts empty.
export type Blip = { key: string; at: number; kind: BlipKind; agent: string; ticket: string | null; state: AgentState };

export type Crew = { status: CrewStatus; agents: readonly Agent[]; ticker: readonly Blip[] };

export const NO_CREW: Crew = { status: "absent", agents: [], ticker: [] };

export const TICKER_SIZE = 6;

export type PresenceRead = { ok: true; agents: Agent[] } | { ok: false; absent: boolean };

// A refusal or a missing route says the plugin is not there for this reader;
// a 5xx, a timeout, a rate limit or a network failure says nothing about it.
export function readFailure(error: unknown): PresenceRead {
  if (!isPluginApiError(error)) return { ok: false, absent: false };
  const { status } = error;
  return { ok: false, absent: status >= 400 && status < 500 && status !== 408 && status !== 429 };
}

// The crew after a read. An answer that changes nothing keeps the same value,
// so a quiet poll does not redraw the page.
export function nextCrew(prior: Crew, read: PresenceRead, at: number): Crew {
  if (!read.ok) {
    if (read.absent || prior.status === "absent") return prior.status === "absent" ? prior : NO_CREW;
    return prior.status === "off" ? prior : { ...prior, status: "off" };
  }
  if (prior.status === "live" && sameAgents(prior.agents, read.agents)) return prior;
  // The first answer is where the ticker starts, not news.
  const blips = prior.status === "absent" ? [] : changes(prior.agents, read.agents, at);
  return { status: "live", agents: read.agents, ticker: [...blips, ...prior.ticker].slice(0, TICKER_SIZE) };
}

function sameAgents(a: readonly Agent[], b: readonly Agent[]): boolean {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
}

// One blip per agent that changed, newest first: arrived, left, took or let go
// of a card, or changed state. A beat alone is no news.
export function changes(before: readonly Agent[], after: readonly Agent[], at: number): Blip[] {
  const was = new Map(before.map((a) => [a.id, a]));
  const is = new Set(after.map((a) => a.id));
  const blip = (kind: BlipKind, a: Agent): Blip => ({
    key: `${at}:${a.id}`,
    at,
    kind,
    agent: a.name,
    ticket: a.card?.ticket ?? null,
    state: a.state,
  });
  const out: Blip[] = [];
  for (const a of after) {
    const old = was.get(a.id);
    if (!old) out.push(blip("joined", a));
    else if (old.card?.taskId !== a.card?.taskId) out.push(blip(a.card ? "took" : "dropped", a));
    else if (old.state !== a.state) out.push(blip("state", a));
  }
  for (const a of before) if (!is.has(a.id)) out.push(blip("left", a));
  return out;
}

// Two letters for an agent: the first of its first two words, so
// "build-bot-2" is "BB" and "scout" is "SC".
export function markOf(name: string): string {
  const words = name.split(/[-_.\s]+/).filter((w) => w.length > 0);
  const first = words[0] ?? "?";
  const second = words[1]?.[0] ?? first[1] ?? "";
  return (first[0] + second).toUpperCase();
}

// A missed beat or more: agents report every minute, and the route drops one
// after three minutes of silence.
export const SILENT_MS = 90_000;

// The age of the agent's last report on the reader's clock. Kaneo's clock
// stamps it: a reader whose clock runs behind sees 0, never a negative age.
export function ageOf(agent: Agent, now: number): number {
  return Math.max(0, now - Date.parse(agent.updatedAt));
}

export function shortAge(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h`;
}

export type Where = { goalId: string; state: CardState };

// A group of the strip: a goal the page shows, else the parent the agent
// reported, else its card alone, else no card.
export type Group = {
  key: string;
  kind: "goal" | "parent" | "loose" | "none";
  ticket: string | null;
  title: string | null;
  goalId: string | null;
  agents: Agent[];
};

// The agents by goal, in the order the page lists its goals, then by the
// parent they reported, then loose cards, then those holding no card.
// `whereOf` finds a card (a goal or a card under one) among the shown goals.
export function groupCrew(
  agents: readonly Agent[],
  goalOrder: readonly { id: string; ticket: string; title: string }[],
  whereOf: (taskId: string) => Where | undefined,
): Group[] {
  const goals = new Map<string, Group>();
  const parents = new Map<string, Group>();
  const loose: Group = { key: "~loose", kind: "loose", ticket: null, title: null, goalId: null, agents: [] };
  const none: Group = { key: "~none", kind: "none", ticket: null, title: null, goalId: null, agents: [] };
  const rank = new Map(goalOrder.map((g, i) => [g.id, i]));
  for (const agent of agents) {
    const where = agent.card ? whereOf(agent.card.taskId) : undefined;
    if (where && rank.has(where.goalId)) {
      const goal = goalOrder[rank.get(where.goalId) ?? 0];
      const group = goals.get(where.goalId) ?? {
        key: `goal:${where.goalId}`,
        kind: "goal" as const,
        ticket: goal?.ticket ?? null,
        title: goal?.title ?? null,
        goalId: where.goalId,
        agents: [],
      };
      group.agents.push(agent);
      goals.set(where.goalId, group);
    } else if (agent.parent) {
      const p = agent.parent;
      const group = parents.get(p.taskId) ?? {
        key: `parent:${p.taskId}`,
        kind: "parent" as const,
        ticket: p.ticket,
        title: p.title,
        goalId: null,
        agents: [],
      };
      group.agents.push(agent);
      parents.set(p.taskId, group);
    } else if (agent.card) loose.agents.push(agent);
    else none.agents.push(agent);
  }
  const byGoal = [...goals.values()].sort((a, b) => (rank.get(a.goalId ?? "") ?? 0) - (rank.get(b.goalId ?? "") ?? 0));
  const byParent = [...parents.values()].sort((a, b) => (a.ticket ?? "").localeCompare(b.ticket ?? ""));
  return [...byGoal, ...byParent, loose, none].filter((g) => g.agents.length > 0);
}

// The agents holding each card, by task id, for the markers on the goals.
export function holders(agents: readonly Agent[]): Map<string, Agent[]> {
  const held = new Map<string, Agent[]>();
  for (const agent of agents) {
    if (!agent.card) continue;
    held.set(agent.card.taskId, [...(held.get(agent.card.taskId) ?? []), agent]);
  }
  return held;
}
