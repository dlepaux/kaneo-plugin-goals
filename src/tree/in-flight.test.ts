import { describe, expect, it } from "vitest";
import { buildGoalNode, type CardSummary, stateOf, tallyOf } from "./goal-tree.js";
import { entersFlight, isInFlight } from "./in-flight.js";
import { nowView } from "./now.js";

function card(id: string, status: string, isCompleted = false): CardSummary {
  return { id, title: id, status, isCompleted, number: 1, projectId: "p", priority: null };
}

describe("isInFlight", () => {
  it("knows every in-flight column name, whatever its case or padding", () => {
    for (const status of ["doing", "in-progress", "review", " Doing ", "REVIEW"]) {
      expect(isInFlight(status)).toBe(true);
    }
  });

  it("leaves every other column out", () => {
    for (const status of ["backlog", "to-do", "sprint", "done", "reviewed", ""]) {
      expect(isInFlight(status)).toBe(false);
    }
    expect(isInFlight(null)).toBe(false);
  });
});

describe("entersFlight", () => {
  it("is a move into flight from outside it", () => {
    expect(entersFlight("backlog", "review")).toBe(true);
    expect(entersFlight(null, "doing")).toBe(true);
    expect(entersFlight("doing", "review")).toBe(false);
    expect(entersFlight("review", "done")).toBe(false);
  });
});

describe("a card in review", () => {
  const epic = card("e", "backlog");
  const inReview = card("r", "review");
  const waiting = card("w", "to-do");
  const node = buildGoalNode("e", {
    cards: new Map([epic, inReview, waiting].map((c) => [c.id, c])),
    childIds: new Map([["e", ["r", "w"]]]),
    maxDepth: 2,
  });
  if (!node) throw new Error("no node");

  it("counts as in progress, and makes its goal active", () => {
    expect(stateOf(inReview)).toBe("active");
    expect(stateOf(waiting)).toBe("open");
    expect(tallyOf([inReview, waiting])).toEqual({ done: 0, active: 1, open: 1 });
    expect(node.active).toBe(true);
  });

  it("puts its goal under Now", () => {
    const view = nowView(
      [node],
      () => [],
      null,
      (id) => id,
    );
    expect(view.now.map((g) => g.goal.card.id)).toEqual(["e"]);
    expect(view.now[0]?.tokens.find((t) => t.card.id === "r")?.state).toBe("active");
  });
});
