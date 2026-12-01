import { Skeleton } from "@kaneo/plugin-sdk/ui";
import { useKaneoApi, usePlugin, useT } from "@kaneo/plugin-sdk/web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { type ActivityEvent, MAX_EVENTS } from "../server/activity-log.js";
import { focusOn, type GoalNode, hideCompleted } from "../tree/goal-tree.js";
import { abortable, type GoalsData, loadGoals } from "../tree/load-goals.js";
import { BoardHeader, type View } from "./board-header.js";
import { readChoices, writeChoices } from "./choices.js";
import { EpicCard } from "./epic-card.js";
import { GoalDetail } from "./goal-detail.js";
import { rereadFor } from "../tree/now.js";
import { NowDashboard } from "./now/now-dashboard.js";
import { useActivity } from "./now/use-activity.js";
import { showsAgents } from "../settings.js";

type Props = {
  workspaceId: string;
  // Set inside a board's own Goals tab: the focus is that board, fixed.
  projectId?: string;
};

export type Lookup = {
  slugOf: (projectId: string) => string;
  nameOf: (projectId: string) => string;
};

function lookupOf(data: GoalsData | undefined): Lookup {
  return {
    slugOf: (projectId) => data?.projects.get(projectId)?.slug ?? "?",
    nameOf: (projectId) => data?.projects.get(projectId)?.name ?? "",
  };
}

// Kaneo reports no event for a link or a label yet: a card linked under
// an epic, or a new epic, shows at the next of these rereads, or when the tab
// comes back into focus.
const TREE_REREAD_MS = 120_000;

// Events carry the server's clock and the tree the browser's: a backlog event
// this close to the tree's read counts as newer. A reread too many is cheap,
// one too few waits for TREE_REREAD_MS.
const CLOCK_SLACK_MS = 10_000;

// A new card gets its link or its epic label in a request after its creation:
// the reread waits this long for them, and several new cards share one.
const NEW_CARD_REREAD_MS = 15_000;

// The activity log keeps no more than this, so a longer hold would only repeat
// what the backlog already said.
const MAX_HELD = MAX_EVENTS;

// The workspace page and every board's Goals tab share this, and the query
// key: switching between them reads the tree once.
export function GoalsBoard({ workspaceId, projectId }: Props) {
  const api = useKaneoApi();
  const t = useT();
  // Off unless the workspace turns it on (settings.ts).
  const followAgents = showsAgents(usePlugin().settings);
  const queryClient = useQueryClient();
  const [choices, setChoices] = useState(() => readChoices(workspaceId));
  useEffect(() => writeChoices(workspaceId, choices), [workspaceId, choices]);
  const { view, hideDone, focus: chosenFocus } = choices;
  const setView = (next: View) => setChoices((c) => ({ ...c, view: next }));
  const setHideDone = (next: boolean) => setChoices((c) => ({ ...c, hideDone: next }));
  const setFocus = (next: string | null) => setChoices((c) => ({ ...c, focus: next }));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // The goal whose detail was just left: its button takes the focus back, which
  // also scrolls the list to where the reader was.
  const returnTo = useRef<string | null>(null);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = returnTo.current;
    if (selectedId !== null || id === null) return;
    returnTo.current = null;
    page.current?.querySelector<HTMLElement>(`[data-goal="${CSS.escape(id)}"]`)?.focus();
  }, [selectedId]);
  const treeKey = ["kaneo-plugin-goals", "tree", workspaceId];
  const query = useQuery({
    queryKey: treeKey,
    queryFn: ({ signal }) => loadGoals(abortable(api, signal), workspaceId),
    staleTime: 30_000,
    refetchInterval: TREE_REREAD_MS,
    // Kaneo's own client turns these off by default.
    refetchOnMount: true,
    refetchOnWindowFocus: true,
    // Each read inside the walk already tries once more (load-goals.ts); a
    // second whole walk would only double the load of an outage.
    retry: false,
  });
  const laterReread = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(laterReread.current), []);
  // A card the page shows changed, or the tree's shape may have: reread it.
  // A reread already running started before this news, so it is cancelled and
  // started again; abortable() stops the cancelled one at its next read.
  // A change to a shown card and a new card can come in one batch: the first
  // rereads now, and the second still waits for the new card's link.
  const weigh = (tree: GoalsData, events: readonly ActivityEvent[]) => {
    const sprintIds = [...tree.sprints.values()].flat().map((sprint) => sprint.id);
    const reread = rereadFor(events, tree.goals, sprintIds);
    if (reread.now) void queryClient.invalidateQueries({ queryKey: treeKey });
    if (reread.soon && laterReread.current === undefined) {
      laterReread.current = setTimeout(() => {
        laterReread.current = undefined;
        void queryClient.invalidateQueries({ queryKey: treeKey });
      }, NEW_CARD_REREAD_MS);
    }
  };
  // What came before a tree's walk started is in it already.
  const since = (tree: GoalsData, events: readonly ActivityEvent[]) =>
    events.filter((e) => Date.parse(e.at) > tree.readAt - CLOCK_SLACK_MS);
  // News that lands while the first walk runs may have missed it: held until
  // the tree lands, then weighed against when that walk started.
  const held = useRef<ActivityEvent[]>([]);
  const activity = useActivity(
    workspaceId,
    (events, backlog) => {
      const tree = query.data;
      if (!tree) {
        held.current = [...held.current, ...events].slice(-MAX_HELD);
        return;
      }
      // Back on the page with a tree from the cache: what changed since it was read.
      weigh(tree, backlog ? since(tree, events) : events);
    },
    followAgents,
  );
  const weighHeld = useEffectEvent((tree: GoalsData) => {
    const events = held.current;
    held.current = [];
    if (events.length > 0) weigh(tree, since(tree, events));
  });
  useEffect(() => {
    if (query.data) weighHeld(query.data);
  }, [query.data]);

  const data = query.data;
  const lookup = lookupOf(data);
  const focus = projectId ?? chosenFocus;
  const goals = data?.goals ?? [];
  const sprintsOf = (goalId: string) => data?.sprints.get(goalId) ?? [];
  const selected = goals.find((goal) => goal.card.id === selectedId);
  if (selected) {
    return (
      <GoalDetail
        node={selected}
        sprints={sprintsOf(selected.card.id)}
        lookup={lookup}
        onBack={() => {
          returnTo.current = selected.card.id;
          setSelectedId(null);
        }}
      />
    );
  }

  // Done cards go before the focus applies: a board whose cards serving an
  // epic are all done no longer counts that epic among the goals it serves.
  // Now shows done cards in its Done column, so it filters by goal only.
  const pruned =
    view === "now" ? goals.filter((goal) => !goal.card.isCompleted) : hideDone ? goals.map(hideCompleted) : goals;
  const focused = focusOn(pruned, focus);
  const shown: GoalNode[] = hideDone ? focused.filter((goal) => !goal.card.isCompleted) : focused;
  // What the view draws: an empty one says why, never a blank page.
  const listed = view === "now" ? focused : shown;
  return (
    <div className="kpg-page" data-view={view} ref={page}>
      <BoardHeader
        goals={pruned}
        focused={focused}
        lookup={lookup}
        focus={focus}
        onFocus={projectId === undefined ? setFocus : undefined}
        view={view}
        onView={setView}
        liveness={activity.liveness}
        hideDone={hideDone}
        onHideDone={setHideDone}
        refreshing={query.isFetching}
        onRefresh={() => void query.refetch()}
        loaded={data !== undefined}
      />
      {query.isLoading && (
        <div className="kpg-list">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="kpg-skeleton" />
          ))}
        </div>
      )}
      {query.error && (
        <div className="kpg-error" role="alert">
          <p>{t("page.loadError")}</p>
          <details className="kpg-error-detail">
            <summary>{t("page.errorDetail")}</summary>
            {query.error.message}
          </details>
        </div>
      )}
      {data?.truncated && <p className="kpg-warning">{t("page.truncated")}</p>}
      {data && listed.length === 0 && <EmptyState goals={goals} view={view} focus={focus} />}
      {data && view === "now" && listed.length > 0 && (
        <NowDashboard
          goals={goals}
          sprintsOf={sprintsOf}
          focus={focus}
          lookup={lookup}
          activity={activity}
          onSelect={setSelectedId}
        />
      )}
      {view === "all" && (
        <div className="kpg-list">
          {shown.map((goal) => (
            <EpicCard
              key={goal.card.id}
              node={goal}
              sprints={sprintsOf(goal.card.id)}
              lookup={lookup}
              onSelect={setSelectedId}
            />
          ))}
        </div>
      )}
    </div>
  );
}

type EmptyProps = { goals: readonly GoalNode[]; view: View; focus: string | null };

// Why the view is empty: no epic at all, none on the focused board, or what is
// there is done. Done is hidden only by the Now view and by Hide done, so the
// last case can name the way to it.
function EmptyState({ goals, view, focus }: EmptyProps) {
  const t = useT();
  const [title, hint] =
    goals.length === 0
      ? (["page.empty", "page.emptyHint"] as const)
      : focusOn(goals, focus).length === 0
        ? (["page.emptyFocus", "page.emptyHint"] as const)
        : ([
            focus === null ? "page.everyGoalDone" : "page.focusDone",
            view === "now" ? "page.everyGoalDoneNow" : "page.everyGoalDoneAll",
          ] as const);
  return (
    <div className="kpg-empty">
      <p className="kpg-empty-title">{t(title)}</p>
      <p>{t(hint)}</p>
    </div>
  );
}
