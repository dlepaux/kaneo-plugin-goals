import { Button, Label, Switch } from "@kaneo/plugin-sdk/ui";
import { useT } from "@kaneo/plugin-sdk/web";
import { boardsTouched, type GoalNode } from "../tree/goal-tree.js";
import { boardColor } from "./board-color.js";
import type { Lookup } from "./goals-board.js";
import type { Liveness } from "./now/use-activity.js";

export type View = "now" | "all";

type Props = {
  goals: readonly GoalNode[];
  focused: readonly GoalNode[];
  lookup: Lookup;
  focus: string | null;
  // Absent inside a board's tab, where the focus is fixed.
  onFocus: ((projectId: string | null) => void) | undefined;
  view: View;
  onView: (view: View) => void;
  liveness: Liveness;
  hideDone: boolean;
  onHideDone: (hide: boolean) => void;
  refreshing: boolean;
  onRefresh: () => void;
  loaded: boolean;
};

export function BoardHeader(props: Props) {
  const t = useT();
  const { focused, lookup, focus } = props;
  const counts = {
    open: focused.filter((g) => !g.card.isCompleted).length,
    active: focused.filter((g) => g.active && !g.card.isCompleted).length,
    done: focused.filter((g) => g.card.isCompleted).length,
  };
  const title = focus && !props.onFocus ? t("page.titleFor", { board: lookup.nameOf(focus) }) : t("page.title");
  return (
    <header className="kpg-header-block">
      <div className="kpg-header">
        <div>
          <h1 className="kpg-title">{title}</h1>
          {props.loaded && <p className="kpg-summary">{t("page.summary", counts)}</p>}
        </div>
        <div className="kpg-controls">
          <LiveBadge liveness={props.liveness} />
          <div className="kpg-views" role="group" aria-label={t("page.view")}>
            {(["now", "all"] as const).map((v) => (
              <Button
                key={v}
                variant={props.view === v ? "secondary" : "ghost"}
                size="sm"
                aria-pressed={props.view === v}
                onClick={() => props.onView(v)}
              >
                {t(`page.views.${v}`)}
              </Button>
            ))}
          </div>
          {props.view === "all" && (
            <div className="kpg-toggle">
              <Switch id="kpg-hide-done" checked={props.hideDone} onCheckedChange={props.onHideDone} />
              <Label htmlFor="kpg-hide-done">{t("page.hideDone")}</Label>
            </div>
          )}
          <Button variant="outline" size="sm" disabled={props.refreshing} onClick={props.onRefresh}>
            {t("page.refresh")}
          </Button>
        </div>
      </div>
      {props.onFocus && props.loaded && (
        <FocusBar goals={props.goals} lookup={lookup} focus={focus} onFocus={props.onFocus} />
      )}
    </header>
  );
}

// Whether the page follows changes as they happen (use-activity.ts). The
// status region stays mounted, so a screen reader announces each change. When
// the page is not fully live, the reason is written out, not left to a hover.
function LiveBadge({ liveness }: { liveness: Liveness }) {
  const t = useT();
  // Trouble shows its hint as text; a tooltip repeating it would make a
  // screen reader say it twice.
  const trouble = liveness === "degraded" || liveness === "off";
  return (
    <span className="kpg-live-status" role="status">
      {liveness !== "connecting" && (
        <span className="kpg-live" data-liveness={liveness} title={trouble ? undefined : t(`live.${liveness}Hint`)}>
          <span className="kpg-live-dot" aria-hidden="true" />
          {t(`live.${liveness}`)}
        </span>
      )}
      {trouble && <span className="kpg-live-hint">{t(`live.${liveness}Hint`)}</span>}
    </span>
  );
}

type FocusBarProps = {
  goals: readonly GoalNode[];
  lookup: Lookup;
  focus: string | null;
  onFocus: (projectId: string | null) => void;
};

function FocusBar({ goals, lookup, focus, onFocus }: FocusBarProps) {
  const t = useT();
  const boards = boardsTouched(goals, lookup.slugOf);
  const chip = (projectId: string | null, label: string, count: number) => (
    <Button
      key={projectId ?? "all"}
      variant={focus === projectId ? "secondary" : "ghost"}
      size="sm"
      aria-pressed={focus === projectId}
      onClick={() => onFocus(projectId)}
    >
      {projectId && (
        <span
          className="kpg-chip-dot"
          style={{ background: boardColor(lookup.slugOf(projectId)) }}
          aria-hidden="true"
        />
      )}
      {label} <span className="kpg-chip-count">{count}</span>
    </Button>
  );
  return (
    <div className="kpg-focus" role="group" aria-label={t("page.focus")}>
      {chip(null, t("page.allBoards"), goals.length)}
      {boards.map((b) => chip(b.projectId, lookup.nameOf(b.projectId), b.goals))}
    </div>
  );
}
