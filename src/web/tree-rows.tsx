import { useOpenTask, useT } from "@kaneo/plugin-sdk/web";
import { type CardSummary, type GoalNode, ticketOf } from "../tree/goal-tree.js";
import { StatusMark } from "./marks.js";

type RowProps = {
  card: CardSummary;
  active: boolean;
  slugOf: (projectId: string) => string;
  count?: { done: number; total: number } | undefined;
};

// One card: its mark, ticket and title, which opens the card in Kaneo.
export function CardRow({ card, active, slugOf, count }: RowProps) {
  const t = useT();
  const openTask = useOpenTask();
  const ticket = ticketOf(card, slugOf);
  return (
    <div className="kpg-row" data-active={active || undefined} data-done={card.isCompleted || undefined}>
      <StatusMark card={card} active={active} />
      <span className="kpg-ticket">{ticket}</span>
      <button type="button" className="kpg-row-title" onClick={() => openTask(card.id)}>
        {card.title}
      </button>
      <span className="kpg-status">{card.status}</span>
      {count && <span className="kpg-count">{t("page.tasks", count)}</span>}
    </div>
  );
}

type Props = {
  nodes: GoalNode[];
  slugOf: (projectId: string) => string;
  depth: number;
};

// Tasks and their subtasks, always unfolded: the tree is shallow, and seeing
// it whole is the point of the page.
export function TreeRows({ nodes, slugOf, depth }: Props) {
  return (
    <ul className="kpg-tree" data-depth={depth}>
      {nodes.map((node) => (
        <li key={node.card.id} className="kpg-node">
          <CardRow
            card={node.card}
            active={node.active}
            slugOf={slugOf}
            count={node.children.length > 0 ? node.progress : undefined}
          />
          {node.children.length > 0 && <TreeRows nodes={node.children} slugOf={slugOf} depth={depth + 1} />}
        </li>
      ))}
    </ul>
  );
}
