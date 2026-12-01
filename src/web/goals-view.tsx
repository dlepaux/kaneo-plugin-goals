import type { ProjectViewProps } from "@kaneo/plugin-sdk/web";
import { GoalsBoard } from "./goals-board.js";

// A board's own Goals tab: the epics its cards serve, from any board. Keyed
// like the workspace page, and by board so an open goal detail closes with it.
export function GoalsView({ workspaceId, projectId }: ProjectViewProps) {
  return <GoalsBoard key={`${workspaceId}:${projectId}`} workspaceId={workspaceId} projectId={projectId} />;
}
