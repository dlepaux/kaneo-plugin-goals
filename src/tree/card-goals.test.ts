import { describe, expect, it } from "vitest";
import { chainsToEpics, sprintCardsOf } from "./card-goals.js";
import { buildGoalNode, type CardSummary, type GoalNode } from "./goal-tree.js";

function card(id: string, projectId = "hl", isCompleted = false): CardSummary {
  return { id, title: id, status: "to-do", isCompleted, number: 1, projectId, priority: null };
}

function tree(cards: CardSummary[], links: [string, string][], root: string): GoalNode {
  const childIds = new Map<string, string[]>();
  for (const [parent, child] of links) childIds.set(parent, [...(childIds.get(parent) ?? []), child]);
  const node = buildGoalNode(root, { cards: new Map(cards.map((c) => [c.id, c])), childIds, maxDepth: 3 });
  if (!node) throw new Error(`no node for ${root}`);
  return node;
}

// e1 → t1 → s1, e1 → t2 → s1 (s1 serves two tasks), e2 → s1 (and a second epic).
const e1 = tree(
  [card("e1"), card("t1"), card("t2"), card("s1", "mk")],
  [
    ["e1", "t1"],
    ["e1", "t2"],
    ["t1", "s1"],
    ["t2", "s1"],
  ],
  "e1",
);
const e2 = tree([card("e2", "mk"), card("s1", "mk")], [["e2", "s1"]], "e2");

const ids = (chains: CardSummary[][]) => chains.map((chain) => chain.map((c) => c.id));

describe("chainsToEpics", () => {
  // s1 under t1 and t2, both under e1; s1 also directly under e2; e1 under big.
  const parentsOf = new Map([
    ["s1", [card("t1"), card("t2"), card("e2")]],
    ["t1", [card("e1")]],
    ["t2", [card("e1")]],
    ["e1", [card("big")]],
  ]);
  const epics = new Set(["e1", "e2", "big"]);
  const isEpic = (id: string) => epics.has(id);

  it("gives every chain from an epic down to the card's parent, the epic first", () => {
    expect(ids(chainsToEpics("s1", parentsOf, isEpic))).toEqual([
      ["e1", "t1"],
      ["big", "e1", "t1"],
      ["e1", "t2"],
      ["big", "e1", "t2"],
      ["e2"],
    ]);
  });

  it("names the larger epic an epic serves", () => {
    expect(ids(chainsToEpics("e1", parentsOf, isEpic))).toEqual([["big"]]);
  });

  it("gives nothing for a card with no epic above it", () => {
    expect(chainsToEpics("big", parentsOf, isEpic)).toEqual([]);
    expect(chainsToEpics("t1", new Map([["t1", [card("x")]]]), isEpic)).toEqual([]);
  });

  it("stops a cycle at the card already on the chain", () => {
    const loop = new Map([
      ["a", [card("b")]],
      ["b", [card("a"), card("e1")]],
    ]);
    expect(ids(chainsToEpics("a", loop, isEpic))).toEqual([["e1", "b"]]);
  });
});

describe("sprintCardsOf", () => {
  const spr = (id: string) => card(id, "spr");

  it("gathers the sprint cards linked to the epic or any card below it, once each", () => {
    const linked = new Map([
      ["e1", [spr("w48")]],
      ["t1", [spr("w48")]],
      ["t2", [spr("w49")]],
      ["e2", [spr("w50")]],
    ]);
    expect(sprintCardsOf(e1, linked).map((c) => c.id)).toEqual(["w48", "w49"]);
  });

  it("is empty when nothing under the epic is in a sprint", () => {
    expect(sprintCardsOf(e2, new Map())).toEqual([]);
  });
});
