// Which goals a card serves, for the card's own panel, and which sprint an
// epic is in, for its sprint chip.

import type { CardSummary, GoalNode } from "./goal-tree.js";

// Each chain from an epic down to the card's parent, the epic first, read
// upward through `parentsOf` (each card's parents by subtask link). A card
// under two parents, or two epics, gets one chain each: every one is a reason
// the card exists. An epic under a larger epic gives a chain to each.
export function chainsToEpics(
  cardId: string,
  parentsOf: ReadonlyMap<string, readonly CardSummary[]>,
  isEpic: (id: string) => boolean,
): CardSummary[][] {
  const chains: CardSummary[][] = [];
  const climb = (id: string, below: readonly CardSummary[], seen: ReadonlySet<string>) => {
    for (const parent of parentsOf.get(id) ?? []) {
      if (seen.has(parent.id)) continue;
      const chain = [parent, ...below];
      if (isEpic(parent.id)) chains.push(chain);
      climb(parent.id, chain, new Set(seen).add(parent.id));
    }
  };
  climb(cardId, [], new Set([cardId]));
  return chains;
}

// The open sprint cards linked to the epic or to any card below it, once
// each, in the order first met. `linked` holds, per card, the sprint cards
// its own relations name (load-goals.ts reads them).
export function sprintCardsOf(goal: GoalNode, linked: ReadonlyMap<string, readonly CardSummary[]>): CardSummary[] {
  const found = new Map<string, CardSummary>();
  const visit = (node: GoalNode) => {
    for (const sprint of linked.get(node.card.id) ?? []) {
      if (!found.has(sprint.id)) found.set(sprint.id, sprint);
    }
    node.children.forEach(visit);
  };
  visit(goal);
  return [...found.values()];
}
