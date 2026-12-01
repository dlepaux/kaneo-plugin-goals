import { describe, expect, it } from "vitest";
import type { ActivityEvent } from "../server/activity-log.js";
import { buildGoalNode, type CardSummary, type GoalNode } from "./goal-tree.js";
import { cardsIn, closes, dayOf, finalStatuses, nowView, starts, rereadFor, tokensOf } from "./now.js";

function card(id: string, projectId: string, status = "backlog", isCompleted = false, number = 1): CardSummary {
  return { id, title: id, status, isCompleted, number, projectId, priority: null };
}

function tree(cards: CardSummary[], links: [string, string][], root: string): GoalNode {
  const childIds = new Map<string, string[]>();
  for (const [parent, child] of links) childIds.set(parent, [...(childIds.get(parent) ?? []), child]);
  const node = buildGoalNode(root, { cards: new Map(cards.map((c) => [c.id, c])), childIds, maxDepth: 2 });
  if (!node) throw new Error(`no node for ${root}`);
  return node;
}

function event(over: Partial<ActivityEvent>): ActivityEvent {
  return {
    seq: 1,
    at: "2026-12-01T10:00:00.000Z",
    kind: "status",
    taskId: "t",
    projectId: "hl",
    from: "backlog",
    to: "doing",
    title: null,
    ...over,
  };
}

const slugOf = (id: string) => id.toUpperCase();

// HL epic: a task in progress with a done and an open subtask; s1 is linked
// both under t1 and straight to the epic.
const hlEpic = tree(
  [
    card("e1", "hl", "backlog", false, 705),
    card("t1", "hl", "doing"),
    card("s1", "mk", "done", true),
    card("s2", "hl"),
    card("t2", "hl"),
  ],
  [
    ["e1", "t1"],
    ["e1", "s1"],
    ["e1", "t2"],
    ["t1", "s1"],
    ["t1", "s2"],
  ],
  "e1",
);
// Quiet MK epic, in a sprint; quiet DOT epic, not in one; a closed epic.
const mkEpic = tree([card("e2", "mk", "backlog", false, 9), card("t3", "mk")], [["e2", "t3"]], "e2");
const dotEpic = tree([card("e3", "dot", "backlog", false, 3), card("t4", "dot")], [["e3", "t4"]], "e3");
const closedEpic = tree([card("e4", "hl", "done", true, 1)], [], "e4");
const goals = [dotEpic, closedEpic, mkEpic, hlEpic];
const sprints = (id: string) => (id === "e2" ? [card("spr", "spr")] : []);

describe("tokensOf", () => {
  it("lists every card below the goal once, at its shallowest link", () => {
    const tokens = tokensOf(hlEpic);
    expect(tokens.map((t) => [t.card.id, t.state, t.deep, t.parentId])).toEqual([
      ["t1", "active", false, null],
      ["s1", "done", false, null],
      ["t2", "open", false, null],
      ["s2", "open", true, "t1"],
    ]);
  });

  it("gives a goal with nothing linked no token", () => {
    expect(tokensOf(closedEpic)).toEqual([]);
  });
});

describe("rereadFor", () => {
  const at = (now: boolean, soon: boolean) => ({ now, soon });

  it("rereads at once for any change to a card on the page", () => {
    expect(rereadFor([event({ taskId: "s2" })], goals)).toEqual(at(true, false));
    expect(rereadFor([event({ taskId: "e4", kind: "title" })], goals)).toEqual(at(true, false));
    expect(rereadFor([event({ taskId: "s2", kind: "moved" })], goals)).toEqual(at(true, false));
  });

  it("rereads a little later for a new card, which a link or a label may add", () => {
    expect(rereadFor([event({ taskId: "new", kind: "created" })], goals)).toEqual(at(false, true));
  });

  it("still rereads later for a new card that came with a change on the page", () => {
    const batch = [event({ taskId: "s2", kind: "deleted" }), event({ taskId: "new", kind: "created" })];
    expect(rereadFor(batch, goals)).toEqual(at(true, true));
  });

  it("rereads for a sprint card, which shows as a chip", () => {
    const sprintCardGone = [event({ taskId: "w48", kind: "deleted" })];
    expect(rereadFor(sprintCardGone, goals)).toEqual(at(false, false));
    expect(rereadFor(sprintCardGone, goals, ["w48"])).toEqual(at(true, false));
  });

  it("skips every other change to a card the page does not show", () => {
    const elsewhere = (["status", "title", "moved", "deleted"] as const).map((kind) =>
      event({ taskId: "elsewhere", kind }),
    );
    expect(rereadFor(elsewhere, goals)).toEqual(at(false, false));
  });
});

describe("nowView", () => {
  it("puts goals in a sprint or in progress under Now, sprint first, and the other open goals under Up next", () => {
    const view = nowView(goals, sprints, null, slugOf);
    expect(view.now.map((g) => g.goal.card.id)).toEqual(["e2", "e1"]);
    expect(view.next.map((g) => g.goal.card.id)).toEqual(["e3"]);
    expect(view.now[1]?.tally).toEqual({ done: 1, active: 1, open: 2 });
    expect(view.now[0]?.inSprint).toBe(true);
  });

  it("keeps a goal's place when its last card in progress finishes", () => {
    const quiet = tree([card("e1", "hl", "backlog", false, 705), card("t1", "hl", "done", true)], [["e1", "t1"]], "e1");
    const withSprint = (id: string) => (id === "e1" || id === "e2" ? [card("spr", "spr")] : []);
    expect(nowView([mkEpic, hlEpic], withSprint, null, slugOf).now.map((g) => g.goal.card.id)).toEqual(["e1", "e2"]);
    expect(nowView([mkEpic, quiet], withSprint, null, slugOf).now.map((g) => g.goal.card.id)).toEqual(["e1", "e2"]);
  });

  it("applies the board filter to both lists", () => {
    const view = nowView(goals, sprints, "mk", slugOf);
    // e1 serves MK through its subtask s1.
    expect(view.now.map((g) => g.goal.card.id)).toEqual(["e2", "e1"]);
    expect(view.next).toEqual([]);
    expect(nowView(goals, sprints, "dot", slugOf).now).toEqual([]);
  });
});

describe("closes and starts", () => {
  const finals = finalStatuses(goals);

  it("learns each board's final column from its closed cards", () => {
    expect(finals).toEqual(new Set(["mk:done", "hl:done"]));
    expect(closes(event({ projectId: "mk", to: "done" }), finals)).toBe(true);
    expect(closes(event({ projectId: "mk", to: "doing" }), finals)).toBe(false);
  });

  it("falls back on done for a board with no closed card in the tree", () => {
    expect(closes(event({ projectId: "dnl", to: "done" }), finals)).toBe(true);
    expect(closes(event({ projectId: "dnl", to: "shipped" }), finals)).toBe(false);
  });

  it("closes on a final column that is not called done", () => {
    const shipped = tree([card("e9", "dnl"), card("t9", "dnl", "shipped", true)], [["e9", "t9"]], "e9");
    expect(closes(event({ projectId: "dnl", to: "shipped" }), finalStatuses([shipped]))).toBe(true);
  });

  it("counts only status changes", () => {
    expect(closes(event({ kind: "title", to: "done" }), finals)).toBe(false);
    expect(starts(event({ kind: "created", to: "doing" }))).toBe(false);
    expect(starts(event({ to: "in-progress" }))).toBe(true);
  });

  it("starts a card once, when it goes into flight, not as it moves on to review", () => {
    expect(starts(event({ from: "to-do", to: "review" }))).toBe(true);
    expect(starts(event({ from: "doing", to: "review" }))).toBe(false);
  });
});

describe("dayOf", () => {
  const finals = new Set(["hl:done"]);
  const midnight = new Date("2026-12-01T00:00:00.000Z");

  it("counts today's starts and closes once per card, and dates each start", () => {
    const day = dayOf(
      [
        event({ taskId: "a", at: "2026-11-30T22:00:00.000Z" }),
        event({ taskId: "b", at: "2026-12-01T09:00:00.000Z" }),
        event({ taskId: "b", at: "2026-12-01T09:30:00.000Z", from: "doing", to: "backlog" }),
        event({ taskId: "b", at: "2026-12-01T10:00:00.000Z" }),
        event({ taskId: "b", at: "2026-12-01T11:00:00.000Z", from: "doing", to: "done" }),
      ],
      finals,
      midnight,
    );
    expect([...day.started]).toEqual(["b"]);
    expect([...day.done]).toEqual(["b"]);
    expect(day.since.get("a")).toBe("2026-11-30T22:00:00.000Z");
    expect(day.since.get("b")).toBe("2026-12-01T10:00:00.000Z");
  });

  it("keeps a card's start, and yesterday's start out of today, as it moves on to review", () => {
    const day = dayOf(
      [
        event({ taskId: "a", at: "2026-11-30T22:00:00.000Z" }),
        event({ taskId: "a", at: "2026-12-01T09:00:00.000Z", from: "doing", to: "review" }),
      ],
      finals,
      midnight,
    );
    expect([...day.started]).toEqual([]);
    expect(day.since.get("a")).toBe("2026-11-30T22:00:00.000Z");
  });
});

describe("cardsIn", () => {
  it("names each shown card's goal, the first goal that holds it", () => {
    const view = nowView(goals, sprints, null, slugOf);
    const cards = cardsIn([...view.now, ...view.next]);
    expect(cards.get("s2")?.goal.id).toBe("e1");
    expect(cards.get("t4")?.goal.id).toBe("e3");
    expect(cards.has("e1")).toBe(false);
  });

  it("keeps the first goal for a card that serves two", () => {
    const first = tree([card("g1", "hl"), card("x", "hl")], [["g1", "x"]], "g1");
    const second = tree([card("g2", "mk"), card("x", "hl")], [["g2", "x"]], "g2");
    const view = nowView([first, second], () => [], null, slugOf);
    expect(cardsIn([...view.now, ...view.next]).get("x")?.goal.id).toBe("g1");
  });
});
