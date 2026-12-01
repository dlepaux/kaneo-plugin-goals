import { describe, expect, it } from "vitest";
import {
  boardsTouched,
  buildGoalNode,
  type CardSummary,
  descendants,
  focusOn,
  type GoalNode,
  hideCompleted,
  stateOf,
  tallyOf,
  touchesProject,
} from "./goal-tree.js";

function card(id: string, projectId: string, status = "to-do", isCompleted = false): CardSummary {
  return { id, title: id, status, isCompleted, number: 1, projectId, priority: null };
}

function tree(cards: CardSummary[], links: [string, string][], root: string): GoalNode {
  const childIds = new Map<string, string[]>();
  for (const [parent, child] of links) childIds.set(parent, [...(childIds.get(parent) ?? []), child]);
  const node = buildGoalNode(root, {
    cards: new Map(cards.map((c) => [c.id, c])),
    childIds,
    maxDepth: 3,
  });
  if (!node) throw new Error(`no node for ${root}`);
  return node;
}

// HL epic with an MK card two levels down; an MK epic; a DOT epic alone.
const hlEpic = tree(
  [card("e1", "hl"), card("t1", "hl", "doing"), card("s1", "mk", "done", true), card("s2", "hl")],
  [
    ["e1", "t1"],
    ["t1", "s1"],
    ["t1", "s2"],
  ],
  "e1",
);
const mkEpic = tree([card("e2", "mk"), card("t2", "mk")], [["e2", "t2"]], "e2");
const dotEpic = tree([card("e3", "dot")], [], "e3");
const slugOf = (id: string) => id.toUpperCase();

describe("touchesProject", () => {
  it("holds for the epic's own board", () => {
    expect(touchesProject(mkEpic, "mk")).toBe(true);
  });

  it("holds for a board that only a card deep in the tree sits on", () => {
    expect(touchesProject(hlEpic, "mk")).toBe(true);
  });

  it("fails for a board nothing in the tree sits on", () => {
    expect(touchesProject(dotEpic, "mk")).toBe(false);
  });
});

describe("focusOn", () => {
  it("keeps every epic with no focus", () => {
    expect(focusOn([hlEpic, mkEpic, dotEpic], null)).toHaveLength(3);
  });

  it("keeps the epics a board's cards serve, from any board, in their order", () => {
    expect(focusOn([hlEpic, mkEpic, dotEpic], "mk").map((g) => g.card.id)).toEqual(["e1", "e2"]);
  });
});

describe("focusOn after hideCompleted", () => {
  it("drops an epic whose only cards on the board are done", () => {
    const pruned = [hlEpic, mkEpic].map(hideCompleted);
    expect(focusOn(pruned, "mk").map((g) => g.card.id)).toEqual(["e2"]);
  });
});

describe("boardsTouched", () => {
  it("counts each goal once per board it touches, ordered by slug", () => {
    expect(boardsTouched([hlEpic, mkEpic, dotEpic], slugOf)).toEqual([
      { projectId: "dot", goals: 1 },
      { projectId: "hl", goals: 1 },
      { projectId: "mk", goals: 2 },
    ]);
  });
});

describe("descendants and tallyOf", () => {
  it("lists every card below the epic at any depth, without the epic", () => {
    expect(descendants(hlEpic).map((c) => c.id)).toEqual(["t1", "s1", "s2"]);
  });

  it("lists a card reached through two parents once", () => {
    const shared = tree(
      [card("e", "hl"), card("a", "hl"), card("b", "hl"), card("x", "hl")],
      [
        ["e", "a"],
        ["e", "b"],
        ["a", "x"],
        ["b", "x"],
      ],
      "e",
    );
    expect(descendants(shared).map((c) => c.id)).toEqual(["a", "x", "b"]);
  });

  it("tallies done, in-progress and open cards", () => {
    expect(tallyOf(descendants(hlEpic))).toEqual({ done: 1, active: 1, open: 1 });
  });

  it("calls a card done before looking at its column", () => {
    expect(stateOf(card("z", "hl", "doing", true))).toBe("done");
  });
});
