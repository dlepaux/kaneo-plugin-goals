import { Skeleton } from "@kaneo/plugin-sdk/ui";
import { type TaskPanelProps, useKaneoApi, useOpenTask, useT } from "@kaneo/plugin-sdk/web";
import { useQuery } from "@tanstack/react-query";
import { type CardSummary, ticketOf } from "../tree/goal-tree.js";
import { loadCardGoals } from "../tree/load-goals.js";
import { ProgressBar, StatusMark } from "./marks.js";

// On a card's own page: the goal it serves, through which cards. Kaneo has no
// slot on the board's cards themselves, so this is where a card names its goal.
// It reads upward from the card in a few calls, so it reloads each time the
// card opens or the window regains focus, rather than holding a cached tree.
export function GoalPanel({ workspaceId, taskId }: TaskPanelProps) {
  const t = useT();
  const api = useKaneoApi();
  const query = useQuery({
    queryKey: ["kaneo-plugin-goals", "card", workspaceId, taskId],
    queryFn: () => loadCardGoals(api, workspaceId, taskId),
    // Kaneo's own client turns both off by default: said here, or the panel
    // keeps what it read the first time the card was opened.
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  if (query.isLoading) return <Skeleton className="kpg-panel-skeleton" />;
  if (query.error || !query.data) return <p className="kpg-error">{t("panel.loadError")}</p>;

  const { goal, chains, projects, cutOff } = query.data;
  const slugOf = (projectId: string) => projects.get(projectId)?.slug ?? "?";
  return (
    <div className="kpg-panel">
      {goal && (
        <>
          <p className="kpg-note">{goal.total > 0 ? t("panel.isGoal", goal) : t("panel.isGoalAlone")}</p>
          {/* With no task yet there is nothing to measure: the line says so. */}
          {goal.total > 0 && <ProgressBar done={goal.done} total={goal.total} />}
        </>
      )}
      {chains.length > 0 && (
        <ul className="kpg-chains">
          {chains.map((chain) => (
            <li key={chain.map((c) => c.id).join("/")} className="kpg-path">
              {chain.map((card, index) => (
                <PathStep key={card.id} card={card} first={index === 0} slugOf={slugOf} />
              ))}
            </li>
          ))}
        </ul>
      )}
      {chains.length === 0 && !goal && (
        <>
          <p className="kpg-note">{t(cutOff ? "panel.noneNear" : "panel.none")}</p>
          {!cutOff && <p className="kpg-note">{t("panel.noneHint")}</p>}
        </>
      )}
    </div>
  );
}

type StepProps = { card: CardSummary; first: boolean; slugOf: (projectId: string) => string };

// The epic reads whole; the cards between it and this one read as their
// ticket, with the title on hover. Each name is the text shown, so a voice
// command naming what is on screen finds the button.
function PathStep({ card, first, slugOf }: StepProps) {
  const openTask = useOpenTask();
  const ticket = ticketOf(card, slugOf);
  return (
    <>
      {!first && (
        <span className="kpg-path-sep" aria-hidden="true">
          ›
        </span>
      )}
      <StatusMark card={card} active={false} />
      <button
        type="button"
        className={first ? "kpg-path-goal" : "kpg-path-step"}
        title={card.title}
        onClick={() => openTask(card.id)}
      >
        {first ? `${ticket} ${card.title}` : ticket}
      </button>
    </>
  );
}
