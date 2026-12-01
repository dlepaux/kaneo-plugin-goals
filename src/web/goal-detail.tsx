import { Button } from "@kaneo/plugin-sdk/ui";
import { useOpenTask, useT } from "@kaneo/plugin-sdk/web";
import { useEffect, useRef } from "react";
import { type CardSummary, descendants, type GoalNode, stateOf, tallyOf, ticketOf } from "../tree/goal-tree.js";
import type { Lookup } from "./goals-board.js";
import { ProgressBar, SprintChips, StatusMark } from "./marks.js";
import { CardRow, TreeRows } from "./tree-rows.js";

type Props = { node: GoalNode; sprints: readonly CardSummary[]; lookup: Lookup; onBack: () => void };

// One epic, whole: every card below it at every level, done ones included,
// what is being worked on now, and which boards carry the work.
export function GoalDetail({ node, sprints, lookup, onBack }: Props) {
  const t = useT();
  const openTask = useOpenTask();
  const cards = descendants(node);
  const tally = tallyOf(cards);
  const inMotion = cards.filter((c) => stateOf(c) === "active");
  const perBoard = new Map<string, number>();
  for (const c of cards) perBoard.set(c.projectId, (perBoard.get(c.projectId) ?? 0) + 1);
  const ticket = ticketOf(node.card, lookup.slugOf);
  // The view replaces the list: focus starts on what it shows, not on the body.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  return (
    <div className="kpg-page">
      <div>
        <Button variant="ghost" size="sm" onClick={onBack}>
          ‹ {t("detail.back")}
        </Button>
      </div>
      <header className="kpg-detail-head">
        <div className="kpg-epic-head">
          <StatusMark card={node.card} active={node.active} />
          <span className="kpg-ticket">{ticket}</span>
          <span className="kpg-project">{lookup.nameOf(node.card.projectId)}</span>
          <span className="kpg-status">{node.card.status}</span>
          <SprintChips sprints={sprints} slugOf={lookup.slugOf} />
        </div>
        <h1 className="kpg-title" ref={heading} tabIndex={-1}>
          {node.card.title}
        </h1>
        <div className="kpg-detail-actions">
          <Button variant="outline" size="sm" onClick={() => openTask(node.card.id)}>
            {t("detail.openCard", { ticket })}
          </Button>
        </div>
      </header>

      {cards.length === 0 ? (
        <section className="kpg-stats" aria-label={t("detail.progress")}>
          <p className="kpg-stats-line">{t("detail.ownCard", { state: t(`status.${stateOf(node.card)}`) })}</p>
          <ProgressBar done={node.progress.done} total={node.progress.total} />
          <p className="kpg-note">{t("page.noTasks")}</p>
        </section>
      ) : (
        <>
          <section className="kpg-stats" aria-label={t("detail.progress")}>
            <p className="kpg-stats-line">{t("detail.cardsDone", { done: tally.done, total: cards.length })}</p>
            <ProgressBar done={tally.done} total={cards.length} />
            <p className="kpg-summary">
              {t("detail.tally", tally)}
              {" · "}
              {[...perBoard.entries()].map(([projectId, count]) => `${lookup.nameOf(projectId)} ${count}`).join(" · ")}
            </p>
          </section>

          <section className="kpg-section">
            <h2 className="kpg-section-title">{t("detail.now")}</h2>
            {inMotion.length === 0 ? (
              <p className="kpg-note">{t("detail.nothingNow")}</p>
            ) : (
              <ul className="kpg-tree">
                {inMotion.map((c) => (
                  <li key={c.id} className="kpg-node">
                    <CardRow card={c} active slugOf={lookup.slugOf} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="kpg-section">
            <h2 className="kpg-section-title">{t("detail.tree")}</h2>
            <TreeRows nodes={node.children} slugOf={lookup.slugOf} depth={1} />
          </section>
        </>
      )}
    </div>
  );
}
