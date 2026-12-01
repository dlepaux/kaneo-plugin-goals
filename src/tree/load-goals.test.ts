import { describe, expect, it } from "vitest";
import type { CardSummary } from "./goal-tree.js";
import {
  abortable,
  type Api,
  epicIdsOf,
  worthRetrying,
  loadCardGoals,
  loadGoals,
  mapBounded,
  sprintMembersOf,
} from "./load-goals.js";

function card(id: string, projectId: string, over: Partial<CardSummary> = {}): CardSummary {
  return {
    id,
    title: `title ${id}`,
    status: "backlog",
    isCompleted: false,
    number: Number(id.replace(/\D/g, "")) || null,
    projectId,
    priority: null,
    ...over,
  };
}

function link(source: CardSummary, target: CardSummary, relationType = "subtask") {
  return {
    sourceTaskId: source.id,
    targetTaskId: target.id,
    relationType,
    sourceTask: source,
    targetTask: target,
  };
}

// A fake Kaneo API answering from a route table, recording every path asked.
function fakeApi(routes: Record<string, unknown>): Api & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    get: async (path: string) => {
      calls.push(path);
      if (!(path in routes)) throw new Error(`unexpected call ${path}`);
      return routes[path];
    },
  };
}

const e1 = card("e1", "hl");
const t1 = card("t1", "hl", { status: "doing" });
const t2 = card("t2", "mk", { isCompleted: true });
const s1 = card("s1", "hl");
const w48 = card("w48", "spr");
const w47 = card("w47", "spr", { isCompleted: true });

// A row of the board list: Kaneo's task rows carry no isCompleted, the column says it.
function row({ isCompleted: _, ...rest }: CardSummary) {
  return { ...rest, labels: [], description: null };
}

const routes = {
  "/label/workspace/ws": [
    { name: "Epic", taskId: "e1" },
    { name: "epic", taskId: "e2" },
    { name: "epic", taskId: null },
    { name: "security", taskId: "t1" },
  ],
  "/project?workspaceId=ws": [
    { id: "hl", name: "Homelab", slug: "HL" },
    { id: "mk", name: "Mako", slug: "MK" },
    { id: "spr", name: "Sprints", slug: "SPR" },
  ],
  "/task-relation/e1": [link(e1, t1), link(e1, t2), link(e1, s1, "related"), link(w47, e1, "related")],
  "/task-relation/e2": [],
  "/task-relation/t1": [link(e1, t1), link(t1, s1), link(w48, t1, "related")],
  "/task/tasks/spr?limit=100&sortBy=createdAt&sortOrder=desc": {
    data: {
      columns: [
        { slug: "to-do", isFinal: false, tasks: [row(w48)] },
        { slug: "done", isFinal: true, tasks: [row(w47)] },
      ],
    },
  },
  "/task-relation/w48": [link(w48, t1, "related"), link(w48, w47, "related")],
  "/task/e2": { id: "e2", title: "title e2", status: "done", number: 2, projectId: "mk", priority: null },
  "/column/mk": [
    { slug: "backlog", isFinal: false },
    { slug: "done", isFinal: true },
  ],
};

describe("epicIdsOf", () => {
  it("keeps attached epic labels, any case, once each", () => {
    expect(
      epicIdsOf([
        { name: "epic", taskId: "a" },
        { name: " EPIC ", taskId: "a" },
        { name: "epic", taskId: null },
        { name: "epics", taskId: "b" },
      ]),
    ).toEqual(["a"]);
  });

  it("skips a label Kaneo has started deleting", () => {
    expect(
      epicIdsOf([
        { name: "epic", taskId: "a", deletionStartedAt: "2026-11-30T10:00:00Z" },
        { name: "epic", taskId: "b", deletionStartedAt: null },
      ]),
    ).toEqual(["b"]);
  });
});

describe("sprintMembersOf", () => {
  it("names each card an open sprint card is related to, either way round", () => {
    const members = sprintMembersOf(
      [{ sprint: w48, relations: [link(w48, t1, "related"), link(s1, w48, "related")] }],
      "spr",
    );
    expect([...members.keys()]).toEqual(["t1", "s1"]);
    expect(members.get("t1")?.map((c) => c.id)).toEqual(["w48"]);
  });

  it("never counts a subtask link, a link to another sprint card, or one met twice", () => {
    const members = sprintMembersOf(
      [
        {
          sprint: w48,
          relations: [link(w48, t1), link(w48, w47, "related"), link(w48, s1, "related"), link(s1, w48, "related")],
        },
      ],
      "spr",
    );
    expect([...members.keys()]).toEqual(["s1"]);
    expect(members.get("s1")).toHaveLength(1);
  });
});

describe("loadGoals", () => {
  it("walks epics across boards down to subtasks", async () => {
    const api = fakeApi(routes);
    const data = await loadGoals(api, "ws");
    expect(data.truncated).toBe(false);
    expect(data.goals.map((g) => g.card.id)).toEqual(["e1", "e2"]);
    const [first, second] = data.goals;
    expect(first?.children.map((c) => c.card.id)).toEqual(["t1", "t2"]);
    expect(first?.children[0]?.children.map((c) => c.card.id)).toEqual(["s1"]);
    expect(first?.active).toBe(true);
    expect(second?.card.isCompleted).toBe(true);
    expect(data.projects.get("mk")?.slug).toBe("MK");
  });

  it("names the open sprint each epic is in, through the epic or a card below it", async () => {
    const data = await loadGoals(fakeApi(routes), "ws");
    expect(data.sprints.get("e1")?.map((c) => c.id)).toEqual(["w48"]);
    expect(data.sprints.get("e2") ?? []).toEqual([]);
  });

  it("reads no sprint on a workspace without a Sprints board", async () => {
    const projects = routes["/project?workspaceId=ws"].filter((p) => p.slug !== "SPR");
    const data = await loadGoals(fakeApi({ ...routes, "/project?workspaceId=ws": projects }), "ws");
    expect(data.sprints.get("e1") ?? []).toEqual([]);
  });

  it("never asks a subtask for its own links", async () => {
    const api = fakeApi(routes);
    await loadGoals(api, "ws");
    expect(api.calls).not.toContain("/task-relation/s1");
  });

  it("refuses an answer in an unexpected shape, naming the route", async () => {
    const api = fakeApi({ ...routes, "/task-relation/e1": [{ sourceTaskId: "e1" }] });
    await expect(loadGoals(api, "ws")).rejects.toThrow(/\/task-relation\/e1/);
  });

  it("never reads below a closed card", async () => {
    const api = fakeApi(routes);
    const data = await loadGoals(api, "ws");
    expect(api.calls).not.toContain("/task-relation/t2");
    expect(data.goals[0]?.children[1]?.progress).toEqual({ done: 1, total: 1 });
  });

  it("marks an epic whose closed task or subtask sits in the open sprint", async () => {
    const api = fakeApi({ ...routes, "/task-relation/w48": [link(t2, w48, "related"), link(w48, s1, "related")] });
    const data = await loadGoals(api, "ws");
    expect(data.sprints.get("e1")?.map((c) => c.id)).toEqual(["w48"]);
  });

  it("asks the sprint board for its open cards only, never a closed one's links", async () => {
    const api = fakeApi(routes);
    await loadGoals(api, "ws");
    expect(api.calls).not.toContain("/task-relation/w47");
  });

  it("stops before a round that would pass maxReads, and says so", async () => {
    const api = fakeApi(routes);
    const data = await loadGoals(api, "ws", { maxDepth: 2, maxReads: 2, concurrency: 2 });
    expect(data.truncated).toBe(true);
    expect(api.calls).not.toContain("/task-relation/t1");
    expect(data.goals[0]?.children.map((c) => c.card.id)).toEqual(["t1", "t2"]);
  });

  it("reads every round that fits maxReads exactly, with no false cut", async () => {
    const data = await loadGoals(fakeApi(routes), "ws", { maxDepth: 2, maxReads: 3, concurrency: 2 });
    expect(data.truncated).toBe(false);
  });

  it("draws no goal when the epics alone pass maxReads, rather than read them one by one", async () => {
    const api = fakeApi(routes);
    const data = await loadGoals(api, "ws", { maxDepth: 2, maxReads: 1, concurrency: 2 });
    expect(data.truncated).toBe(true);
    expect(data.goals).toEqual([]);
    expect(api.calls.filter((c) => c.startsWith("/task/e"))).toEqual([]);
  });
});

describe("loadCardGoals", () => {
  const chainIds = (chains: CardSummary[][]) => chains.map((chain) => chain.map((c) => c.id));

  it("reads upward from a subtask to its epic, in three calls past the lists", async () => {
    const api = fakeApi({ ...routes, "/task-relation/s1": [link(t1, s1), link(e1, s1, "related")] });
    const found = await loadCardGoals(api, "ws", "s1");
    expect(chainIds(found.chains)).toEqual([["e1", "t1"]]);
    expect(found.goal).toBeNull();
    expect(found.cutOff).toBe(false);
    expect(found.projects.get("hl")?.slug).toBe("HL");
    expect(api.calls.filter((c) => c.startsWith("/task-relation/"))).toEqual([
      "/task-relation/s1",
      "/task-relation/t1",
      "/task-relation/e1",
    ]);
  });

  it("gives an epic its own progress over the tasks linked below it", async () => {
    const found = await loadCardGoals(fakeApi(routes), "ws", "e1");
    expect(found.goal).toEqual({ done: 1, total: 2 });
    expect(found.chains).toEqual([]);
  });

  it("gives an epic with no task linked an empty progress", async () => {
    const found = await loadCardGoals(fakeApi(routes), "ws", "e2");
    expect(found.goal).toEqual({ done: 0, total: 0 });
  });

  it("draws a chain once and counts a child once when Kaneo repeats a link", async () => {
    const api = fakeApi({
      ...routes,
      "/task-relation/s1": [link(t1, s1), link(t1, s1), link(s1, s1)],
      "/task-relation/e1": [link(e1, t1), link(e1, t1), link(e1, t2), link(e1, e1)],
    });
    expect(chainIds((await loadCardGoals(api, "ws", "s1")).chains)).toEqual([["e1", "t1"]]);
    expect((await loadCardGoals(api, "ws", "e1")).goal).toEqual({ done: 1, total: 2 });
  });

  it("reads a parent met twice in one round once, and finishes without a cut", async () => {
    const api = fakeApi({ ...routes, "/task-relation/s1": [link(t1, s1), link(e1, s1)] });
    const found = await loadCardGoals(api, "ws", "s1", 2);
    expect(found.cutOff).toBe(false);
    expect(api.calls.filter((c) => c === "/task-relation/e1")).toHaveLength(1);
    expect(chainIds(found.chains)).toEqual([["e1", "t1"], ["e1"]]);
  });

  it("says when the climb stopped with parents left unread", async () => {
    const api = fakeApi({ ...routes, "/task-relation/s1": [link(t1, s1)] });
    const found = await loadCardGoals(api, "ws", "s1", 2);
    expect(found.cutOff).toBe(true);
    expect(chainIds(found.chains)).toEqual([["e1", "t1"]]);
    expect(api.calls).not.toContain("/task-relation/e1");
  });
});

describe("mapBounded", () => {
  it("keeps order and never runs more than the bound at once", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapBounded([1, 2, 3, 4, 5], 2, async (n) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5 * (6 - n)));
      running -= 1;
      return n * 10;
    });
    expect(out).toEqual([10, 20, 30, 40, 50]);
    expect(peak).toBe(2);
  });

  it("refuses a zero bound", async () => {
    await expect(mapBounded([1], 0, async (n) => n)).rejects.toThrow(/at least 1/);
  });
});

describe("abortable", () => {
  it("stops a load at its next read once the page abandons it", async () => {
    const api = fakeApi(routes);
    const controller = new AbortController();
    const guarded = abortable(api, controller.signal);
    await guarded.get("/project?workspaceId=ws");
    controller.abort();
    await expect(guarded.get("/label/workspace/ws")).rejects.toMatchObject({ name: "AbortError" });
    expect(api.calls).toEqual(["/project?workspaceId=ws"]);
  });
});

describe("read retries", () => {
  const failing = (status?: number) => Object.assign(new Error("failed"), status === undefined ? {} : { status });

  it("tries a read again after a passing failure, once", async () => {
    const api = fakeApi(routes);
    let failures = 1;
    const flaky: Api = {
      get: async (path) => {
        if (path === "/task-relation/e1" && failures > 0) {
          failures -= 1;
          throw failing(503);
        }
        return api.get(path);
      },
    };
    const data = await loadGoals(flaky, "ws");
    expect(data.goals.map((g) => g.card.id)).toEqual(["e1", "e2"]);
  });

  it("retries the network, a 5xx and a 429, never a refusal or an abort", () => {
    expect(worthRetrying(new TypeError("Failed to fetch"))).toBe(true);
    expect(worthRetrying(failing(502))).toBe(true);
    expect(worthRetrying(failing(429))).toBe(true);
    expect(worthRetrying(failing(403))).toBe(false);
    expect(worthRetrying(failing(404))).toBe(false);
    expect(worthRetrying(new DOMException("gone", "AbortError"))).toBe(false);
  });
});
