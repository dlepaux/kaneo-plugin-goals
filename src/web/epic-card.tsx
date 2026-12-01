import { useT } from "@kaneo/plugin-sdk/web";
import { useState } from "react";
import { type CardSummary, type GoalNode, stateOf, ticketOf } from "../tree/goal-tree.js";
import { ProgressBar, SprintChips, StatusMark } from "./marks.js";
import type { Lookup } from "./goals-board.js";
import { TreeRows } from "./tree-rows.js";

type Props = {
  node: GoalNode;
  // The open sprint cards the goal is in.
  sprints: readonly CardSummary[];
  lookup: Lookup;
  // Opens the goal's detail; the detail holds the button that opens the card.
  onSelect: (id: string) => void;
};

export function EpicCard({ node, sprints, lookup, onSelect }: Props) {
  const t = useT();
  const { slugOf } = lookup;
  // An epic in motion opens unfolded: it is the one being worked.
  const [expanded, setExpanded] = useState(node.active);
  const ticket = ticketOf(node.card, slugOf);
  const { done, total } = node.progress;
  const hasTasks = node.children.length > 0;

  return (
    <section className="kpg-epic" data-active={node.active || undefined} data-done={node.card.isCompleted || undefined}>
      <div className="kpg-epic-head">
        <button
          type="button"
          className="kpg-expander"
          aria-expanded={expanded}
          aria-label={t(expanded ? "page.collapse" : "page.expand", { ticket })}
          onClick={() => setExpanded(!expanded)}
        >
          <span className="kpg-chevron" data-open={expanded || undefined} aria-hidden="true">
            ›
          </span>
        </button>
        <StatusMark card={node.card} active={node.active} />
        <span className="kpg-ticket">{ticket}</span>
        <button
          type="button"
          className="kpg-epic-title"
          data-goal={node.card.id}
          onClick={() => onSelect(node.card.id)}
        >
          {node.card.title}
        </button>
        <span className="kpg-project">{lookup.nameOf(node.card.projectId)}</span>
        <SprintChips sprints={sprints} slugOf={slugOf} />
        <span className="kpg-count">
          {node.childCount > 0
            ? t("page.tasks", { done, total })
            : t("page.ownCard", { state: t(`status.${stateOf(node.card)}`) })}
        </span>
      </div>
      {/* A goal with no task yet counts itself: its bar is full once it is done. */}
      <ProgressBar done={done} total={total} />
      {expanded && (
        <div className="kpg-epic-body">
          {hasTasks ? (
            <TreeRows nodes={node.children} slugOf={slugOf} depth={1} />
          ) : (
            <p className="kpg-note">{node.childCount > 0 ? t("page.allDone") : t("page.noTasks")}</p>
          )}
        </div>
      )}
    </section>
  );
}
