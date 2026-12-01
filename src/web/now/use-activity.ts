// Follows the workspace's activity log on the plugin's own route (server.ts):
// one small read every few seconds while the page is visible, carrying only
// what came after the last event seen. New events call onNews, which rereads
// the goal tree; the tree itself is never polled at this pace. The first read
// hands over the whole backlog, flagged, for the page to keep what its tree
// has not seen.

import { usePluginApi } from "@kaneo/plugin-sdk/web";
import { useEffect, useEffectEvent, useState } from "react";
import { type ActivityEvent, answerSchema, mergeAnswer } from "../../server/activity-log.js";

const POLL_MS = 4_000;
// The route missing (an image without the server part) or failing: back off.
const RETRY_MS = 60_000;

export type Liveness = "connecting" | "live" | "degraded" | "off";

export type Activity = { events: ActivityEvent[]; liveness: Liveness };

export type OnNews = (events: readonly ActivityEvent[], backlog: boolean) => void;

const INITIAL: Activity = { events: [], liveness: "connecting" };

// The state names its workspace: a page switched to another workspace starts
// from nothing, at once, rather than showing the old one's feed for a render.
type Held = Activity & { workspaceId: string };

export function useActivity(workspaceId: string, onNews: OnNews): Activity {
  const api = usePluginApi();
  const [state, setState] = useState<Held>({ ...INITIAL, workspaceId });
  // The loop below lives as long as the workspace: these read the latest
  // callback and client without restarting it (and losing its place).
  const tell = useEffectEvent(onNews);
  const read = useEffectEvent((path: string) => api.get(path));

  useEffect(() => {
    let seq = 0;
    let first = true;
    let stopped = false;
    // The timer and the page coming back into view can both start a read: one
    // runs at a time, so a late answer never takes the cursor backwards.
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const own = (held: Held): Held => (held.workspaceId === workspaceId ? held : { ...INITIAL, workspaceId });

    const schedule = (ms: number) => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(poll, ms);
    };
    async function poll(): Promise<void> {
      if (document.hidden || inFlight) return; // resumed by visibilitychange
      inFlight = true;
      try {
        const raw = await read(`/workspaces/${encodeURIComponent(workspaceId)}/activity?after=${seq}`);
        if (stopped) return;
        const answer = answerSchema.parse(raw);
        const fresh = answer.reset ? answer.events : answer.events.filter((e) => e.seq > seq);
        seq = answer.reset ? answer.seq : Math.max(seq, answer.seq);
        const liveness: Liveness = answer.degraded ? "degraded" : "live";
        // A quiet poll keeps the same state, so the page does not redraw
        // every few seconds for nothing.
        setState((prior) => {
          const held = own(prior);
          return fresh.length === 0 && !answer.reset && held.liveness === liveness && held === prior
            ? held
            : { workspaceId, events: mergeAnswer(held.events, answer), liveness };
        });
        if (fresh.length > 0) tell(fresh, first);
        first = false;
        schedule(POLL_MS);
      } catch {
        if (stopped) return;
        setState((prior) => ({ ...own(prior), liveness: "off" }));
        schedule(RETRY_MS);
      } finally {
        inFlight = false;
      }
    }
    const onVisible = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [workspaceId]);

  return state.workspaceId === workspaceId ? state : INITIAL;
}
