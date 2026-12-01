import { describe, expect, it } from "vitest";
import {
  buildGoalNode,
  type CardSummary,
  hideCompleted,
  isActiveStatus,
  sortGoals,
  subtaskChildIds,
  ticketOf,
} from "./goal-tree.js";

function card(id: string, over: Partial<CardSummary> = {}): CardSummary {
  return {
    id,
    title: id,
    status: "backlog",
    isCompleted: false,
    number: Number(id.replace(/\D/g, "")) || null,
    projectId: "hl",
    priority: null,
    ...over,
  };
}

function cardsOf(...cards: CardSummary[]): Map<string, CardSummary> {
  return new Map(cards.map((c) => [c.id, c]));
}

const slugOf = (projectId: string) => projectId.toUpperCase();

describe("subtaskChildIds", () => {
  it("keeps subtask links whose source is the parent, in order, once each", () => {
    const relations = [
      { sourceTaskId: "e1", targetTaskId: "t2", relationType: "subtask" },
      { sourceTaskId: "e1", targetTaskId: "t1", relationType: "subtask" },
      { sourceTaskId: "e1", targetTaskId: "t2", relationType: "subtask" },
      { sourceTaskId: "x9", targetTaskId: "e1", relationType: "subtask" },
      { sourceTaskId: "e1", targetTaskId: "t3", relationType: "related" },
      { sourceTaskId: "e1", targetTaskId: "t4", relationType: "blocks" },
      { sourceTaskId: "e1", targetTaskId: "e1", relationType: "subtask" },
    ];
    expect(subtaskChildIds("e1", relations)).toEqual(["t2", "t1"]);
  });
});

describe("isActiveStatus", () => {
  it("knows both work-in-progress column names", () => {
    expect(isActiveStatus("doing")).toBe(true);
    expect(isActiveStatus("in-progress")).toBe(true);
    expect(isActiveStatus(" Doing ")).toBe(true);
    expect(isActiveStatus("sprint")).toBe(false);
    expect(isActiveStatus("done")).toBe(false);
  });
});

describe("buildGoalNode", () => {
  const cards = cardsOf(
    card("e1"),
    card("t1", { isCompleted: true, status: "done" }),
    card("t2"),
    card("s1", { status: "doing" }),
    card("s2", { isCompleted: true }),
  );
  const childIds = new Map([
    ["e1", ["t1", "t2"]],
    ["t2", ["s1", "s2"]],
  ]);

  it("builds epic → task → subtask with progress over direct children", () => {
    const node = buildGoalNode("e1", { cards, childIds, maxDepth: 2 });
    expect(node?.progress).toEqual({ done: 1, total: 2 });
    expect(node?.children.map((c) => c.card.id)).toEqual(["t1", "t2"]);
    const t2 = node?.children[1];
    expect(t2?.progress).toEqual({ done: 1, total: 2 });
    expect(t2?.children.map((c) => c.card.id)).toEqual(["s1", "s2"]);
  });

  it("counts a childless card as itself", () => {
    expect(buildGoalNode("t1", { cards, childIds, maxDepth: 2 })?.progress).toEqual({
      done: 1,
      total: 1,
    });
    expect(buildGoalNode("s1", { cards, childIds, maxDepth: 2 })?.progress).toEqual({
      done: 0,
      total: 1,
    });
  });

  it("marks a node active when it or a descendant is in progress", () => {
    const node = buildGoalNode("e1", { cards, childIds, maxDepth: 2 });
    expect(node?.active).toBe(true);
    expect(node?.children[0]?.active).toBe(false);
    expect(node?.children[1]?.active).toBe(true);
  });

  it("stops at maxDepth", () => {
    const node = buildGoalNode("e1", { cards, childIds, maxDepth: 1 });
    expect(node?.children[1]?.children).toEqual([]);
    expect(node?.active).toBe(false);
  });

  it("leaves out cards it cannot see and returns null for an unseen root", () => {
    const node = buildGoalNode("e1", {
      cards,
      childIds: new Map([["e1", ["t1", "ghost"]]]),
      maxDepth: 2,
    });
    expect(node?.children.map((c) => c.card.id)).toEqual(["t1"]);
    expect(buildGoalNode("ghost", { cards, childIds, maxDepth: 2 })).toBeNull();
  });

  it("stops a cycle at the card already on the path", () => {
    const loop = new Map([
      ["e1", ["t2"]],
      ["t2", ["e1", "s1"]],
    ]);
    const node = buildGoalNode("e1", { cards, childIds: loop, maxDepth: 5 });
    expect(node?.children[0]?.children.map((c) => c.card.id)).toEqual(["s1"]);
  });

  it("refuses a negative depth", () => {
    expect(() => buildGoalNode("e1", { cards, childIds, maxDepth: -1 })).toThrow(/at least 0/);
  });
});

describe("sortGoals", () => {
  it("puts open before done, active first, then board and number", () => {
    const mk = (c: CardSummary, active = false) => ({
      card: c,
      children: [],
      progress: { done: 0, total: 1 },
      childCount: 0,
      active,
    });
    const sorted = sortGoals(
      [
        mk(card("d1", { isCompleted: true })),
        mk(card("e9", { projectId: "mk" })),
        mk(card("e5")),
        mk(card("e7", { projectId: "mk" }), true),
        mk(card("e3")),
      ],
      slugOf,
    );
    expect(sorted.map((n) => n.card.id)).toEqual(["e7", "e3", "e5", "e9", "d1"]);
  });
});

describe("ticketOf", () => {
  it("joins the board slug and number", () => {
    expect(ticketOf(card("t12"), slugOf)).toBe("HL-12");
    expect(ticketOf(card("x", { number: null }), slugOf)).toBe("HL");
  });
});

describe("hideCompleted", () => {
  it("drops done children at every level and keeps the real progress", () => {
    const cards = cardsOf(
      card("e1"),
      card("t1", { isCompleted: true }),
      card("t2"),
      card("s1", { isCompleted: true }),
      card("s2"),
    );
    const childIds = new Map([
      ["e1", ["t1", "t2"]],
      ["t2", ["s1", "s2"]],
    ]);
    const node = buildGoalNode("e1", { cards, childIds, maxDepth: 2 });
    if (!node) throw new Error("expected a node");
    const open = hideCompleted(node);
    expect(open.children.map((c) => c.card.id)).toEqual(["t2"]);
    expect(open.children[0]?.children.map((c) => c.card.id)).toEqual(["s2"]);
    expect(open.progress).toEqual({ done: 1, total: 2 });
    expect(open.childCount).toBe(2);
  });
});
