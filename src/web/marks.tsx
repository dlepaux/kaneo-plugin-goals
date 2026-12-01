import { useOpenTask, useT } from "@kaneo/plugin-sdk/web";
import { type CardState, type CardSummary, stateOf, ticketOf } from "../tree/goal-tree.js";

// A parent counts as in motion when a descendant is, even from Sprint.
function markState(card: CardSummary, active: boolean): CardState {
  return !card.isCompleted && active ? "active" : stateOf(card);
}

export function StatusMark({ card, active }: { card: CardSummary; active: boolean }) {
  const t = useT();
  const state = markState(card, active);
  return (
    <span
      className="kpg-mark"
      data-state={state}
      role="img"
      aria-label={t(`status.${state}`)}
      title={t(`status.${state}`)}
    />
  );
}

// The open sprint cards a goal is in; each opens its sprint card. The name is
// the text shown, the sprint's title is on hover.
export function SprintChips({
  sprints,
  slugOf,
}: {
  sprints: readonly CardSummary[];
  slugOf: (projectId: string) => string;
}) {
  const t = useT();
  const openTask = useOpenTask();
  return sprints.map((sprint) => {
    const ticket = ticketOf(sprint, slugOf);
    return (
      <button
        key={sprint.id}
        type="button"
        className="kpg-sprint"
        title={sprint.title}
        onClick={() => openTask(sprint.id)}
      >
        {t("page.inSprint", { ticket })}
      </button>
    );
  });
}

export function ProgressBar({ done, total }: { done: number; total: number }) {
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <span className="kpg-bar" aria-hidden="true">
      <span className="kpg-bar-fill" style={{ width: `${percent}%` }} />
    </span>
  );
}
