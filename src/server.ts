// The server part: it records the card changes Kaneo reports into each
// workspace's activity log, and serves that log to the workspace's members, so
// the Goals page follows changes as they happen (activity-log.ts).
import { defineServer } from "@kaneo/plugin-sdk/server";
import plugin from "./index.js";
import { settings } from "./settings.js";
import {
  type ActivityLog,
  activityOf,
  appendEvent,
  asLog,
  eventsAfter,
  parseAfter,
  type TaskEvent,
} from "./server/activity-log.js";
import { createAccessReader, visibleTo } from "./server/project-access.js";

const LOG_KEY = "activity";

export default defineServer(plugin, {
  settings,
  setup(kaneo) {
    // Kaneo runs one API process, so each log is read from storage once and
    // then held here; every write chains on the one before it, so two events
    // in the same instant both land.
    const logs = new Map<string, Promise<ActivityLog>>();
    // Kaneo has no metrics surface for a plugin, so a failed read or write is
    // logged and shown on the page as "live updates degraded" instead of a
    // counter.
    const degraded = new Set<string>();
    const accessFor = createAccessReader(fetch);

    // A failed read is forgotten, so the next call reads again: holding it
    // would let the next write replace a stored log nobody read.
    const hold = (workspaceId: string, log: Promise<ActivityLog>) => {
      logs.set(workspaceId, log);
      log.catch(() => {
        if (logs.get(workspaceId) === log) logs.delete(workspaceId);
      });
    };

    const logOf = (workspaceId: string): Promise<ActivityLog> => {
      const held = logs.get(workspaceId);
      if (held) return held;
      const loaded = kaneo
        .storage(workspaceId)
        .get(LOG_KEY)
        .then(asLog, (error: unknown) => {
          kaneo.log.error("goals: could not read the activity log", workspaceId, error);
          degraded.add(workspaceId);
          throw error;
        });
      hold(workspaceId, loaded);
      return loaded;
    };

    const record = async (event: TaskEvent): Promise<void> => {
      const { workspaceId } = event;
      // An unread log takes no event: the event is lost, and the page says so.
      const after = logOf(workspaceId).then(async (log) => {
        const next = appendEvent(log, activityOf(event, new Date()), new Date());
        try {
          await kaneo.storage(workspaceId).set(LOG_KEY, next);
        } catch (error: unknown) {
          // The log stays as it was, and the next event tries again.
          kaneo.log.error("goals: could not write the activity log", workspaceId, error);
          degraded.add(workspaceId);
          return log;
        }
        degraded.delete(workspaceId);
        return next;
      });
      hold(workspaceId, after);
      await after.catch(() => undefined);
    };

    kaneo.on("task.created", record);
    kaneo.on("task.status_changed", record);
    kaneo.on("task.title_changed", record);
    kaneo.on("task.moved", record);
    kaneo.on("task.deleted", record);

    // Members of the workspace only: the guard refuses anyone else before the
    // log is touched, so a guessed id reads nothing. A member limited to some
    // projects gets only theirs (project-access.ts); `seq` still counts every
    // event, which tells them how busy the workspace is, never what changed.
    kaneo.routes.get("/workspaces/:workspaceId/activity", kaneo.guard.workspace("workspaceId"), async (c) => {
      const workspaceId = c.req.param("workspaceId");
      try {
        const [access, log] = await Promise.all([
          accessFor(workspaceId, c.get("userId"), c.req.raw.headers),
          logOf(workspaceId),
        ]);
        const answer = eventsAfter(log, parseAfter(c.req.query("after")));
        return c.json({
          ...answer,
          events: answer.events.filter((event) => visibleTo(access, event)),
          degraded: degraded.has(workspaceId),
        });
      } catch (error: unknown) {
        kaneo.log.error("goals: could not answer the activity log", workspaceId, error);
        return c.json({ message: "Activity unavailable" }, 503);
      }
    });
  },
});
