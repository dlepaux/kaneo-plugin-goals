import type { WorkspacePageProps } from "@kaneo/plugin-sdk/web";
import { GoalsBoard } from "./goals-board.js";

// Keyed by workspace: another workspace's page starts fresh, with its own
// stored choices and nothing held from the one before.
export function GoalsPage({ workspaceId }: WorkspacePageProps) {
  return <GoalsBoard key={workspaceId} workspaceId={workspaceId} />;
}
