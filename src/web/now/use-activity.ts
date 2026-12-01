// Follows the workspace's activity log on the plugin's own route (server.ts):
// one small read every few seconds while the page is visible, carrying only
// what came after the last event seen. New events call onNews, which rereads
// the goal tree; the tree itself is never polled at this pace. The first read
// hands over the whole backlog, flagged, for the page to keep what its tree
// has not seen.
//
// When the workspace turns on its "Show agents at work" setting, the same
// timer also follows the agents at work (crew.ts), on their own read that the
// activity log never waits for. While that route does not answer, it is asked
// once a minute, and the page shows nothing of it. With the setting off, the
// route is never asked.

import { useKaneoApi, usePluginApi } from "@kaneo/plugin-sdk/web";
import { useEffect, useEffectEvent, useState } from "react";
import { type ActivityEvent, answerSchema, mergeAnswer } from "../../server/activity-log.js";
import { type Crew, nextCrew, NO_CREW, parsePresence, type PresenceRead, presencePath, readFailure } from "./crew.js";

const POLL_MS = 4_000;
// The route missing (an image without the server part) or failing: back off.
const RETRY_MS = 60_000;
// Kaneo's API client cannot cancel a read: one that hangs past this counts as
// failed, so the strip says it stopped following instead of going quiet.
export const PRESENCE_TIMEOUT_MS = 10_000;

class PresenceTimeout extends Error {}

function within<T>(read: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PresenceTimeout(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

export type Liveness = "connecting" | "live" | "degraded" | "off";

export type Activity = { events: ActivityEvent[]; liveness: Liveness; crew: Crew };

export type OnNews = (events: readonly ActivityEvent[], backlog: boolean) => void;

const INITIAL: Activity = { events: [], liveness: "connecting", crew: NO_CREW };

// The state names its workspace: a page switched to another workspace starts
// from nothing, at once, rather than showing the old one's feed for a render.
type Held = Activity & { workspaceId: string };

// followAgents: the workspace's "Show agents at work" setting.
export function useActivity(workspaceId: string, onNews: OnNews, followAgents: boolean): Activity {
  const api = usePluginApi();
  const kaneo = useKaneoApi();
  const [state, setState] = useState<Held>({ ...INITIAL, workspaceId });
  // The loop below lives as long as the workspace: these read the latest
  // callback and client without restarting it (and losing its place).
  const tell = useEffectEvent(onNews);
  const read = useEffectEvent((path: string) => api.get(path));
  const readKaneo = useEffectEvent((path: string) => kaneo.get(path));
  // Read on each tick, so turning the setting on or off does not restart the
  // loop (and lose the activity log's place).
  const agentsWanted = useEffectEvent(() => followAgents);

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
    // When the presence route is next asked: every read while it answers.
    let crewDue = 0;
    // The presence read has its own flag: a slow one skips the agents' turns
    // until it settles, and never holds up the activity log.
    let crewInFlight = false;

    // Answers the delay until the next read.
    async function followActivity(): Promise<number> {
      try {
        const raw = await read(`/workspaces/${encodeURIComponent(workspaceId)}/activity?after=${seq}`);
        if (stopped) return POLL_MS;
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
            : { ...held, events: mergeAnswer(held.events, answer), liveness };
        });
        if (fresh.length > 0) tell(fresh, first);
        first = false;
        return POLL_MS;
      } catch {
        if (!stopped) setState((prior) => ({ ...own(prior), liveness: "off" }));
        return RETRY_MS;
      }
    }

    // Never throws: the agents are an extra, and their route failing or
    // hanging must not take the activity log down with it.
    async function followCrew(): Promise<void> {
      const at = Date.now();
      if (crewInFlight || at < crewDue) return;
      crewInFlight = true;
      let answer: PresenceRead;
      try {
        const agents = parsePresence(await within(readKaneo(presencePath(workspaceId)), PRESENCE_TIMEOUT_MS));
        answer = agents === null ? { ok: false, absent: true } : { ok: true, agents };
      } catch (error: unknown) {
        answer = readFailure(error);
      } finally {
        crewInFlight = false;
      }
      // Turned off while the read was out: its answer is not shown.
      if (stopped || !agentsWanted()) return;
      crewDue = answer.ok ? 0 : at + RETRY_MS;
      setState((prior) => {
        const held = own(prior);
        const crew = nextCrew(held.crew, answer, at);
        return crew === held.crew ? held : { ...held, crew };
      });
    }

    // Turned off: forget the agents, so turning it on again starts afresh.
    function dropCrew(): void {
      crewDue = 0;
      setState((prior) => {
        const held = own(prior);
        return held.crew === NO_CREW ? held : { ...held, crew: NO_CREW };
      });
    }

    async function poll(): Promise<void> {
      if (document.hidden || inFlight) return; // resumed by visibilitychange
      inFlight = true;
      try {
        if (agentsWanted()) void followCrew();
        else dropCrew();
        schedule(await followActivity());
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

  const shown = state.workspaceId === workspaceId ? state : INITIAL;
  // Hidden at once when turned off, not at the next tick.
  return followAgents || shown.crew === NO_CREW ? shown : { ...shown, crew: NO_CREW };
}
