// The workspace's recent card changes, as Kaneo's task events reported them.
//
// The Goals page cannot see a card move between two reads of its tree: the
// tree has no history. The server part records each change here, and the page
// reads what came after the last sequence number it saw. A change makes the
// page reread the tree, and the log itself gives the times ("since 09:40",
// "done today") and the activity rail.
//
// Pure functions over plain data; the server keeps one log per workspace in
// plugin storage (server.ts).

import type { PluginEvent } from "@kaneo/plugin-sdk/server";
import { z } from "zod/mini";

export type ActivityKind = "created" | "status" | "title" | "moved" | "deleted";

export type ActivityEvent = {
  seq: number;
  // ISO time the server received the event.
  at: string;
  kind: ActivityKind;
  taskId: string;
  projectId: string;
  // status: the column slugs; title: the titles; moved: the project ids.
  from: string | null;
  to: string | null;
  // created and deleted: the card's title, the one Kaneo sent with the event.
  title: string | null;
};

export type ActivityLog = { seq: number; events: ActivityEvent[] };

export const EMPTY_LOG: ActivityLog = { seq: 0, events: [] };

// Two days covers "today" in any timezone and a page left open overnight; the
// count cap bounds the stored value whatever the day's volume.
export const KEEP_MS = 48 * 60 * 60 * 1000;
export const MAX_EVENTS = 1000;

// One read answers at most this many events: the first read of a page asks for
// everything since 0.
export const MAX_READ = 1000;

export function appendEvent(log: ActivityLog, event: Omit<ActivityEvent, "seq">, now: Date): ActivityLog {
  const seq = log.seq + 1;
  const cutoff = now.getTime() - KEEP_MS;
  const kept = log.events.filter((e) => Date.parse(e.at) >= cutoff);
  const events = [...kept, { ...event, seq }].slice(-MAX_EVENTS);
  return { seq, events };
}

// What a reader that saw up to `after` has not seen. A reader ahead of the log
// (it read before the server lost or reset its log) gets the whole log back
// with `reset`, so it drops what it holds instead of waiting for a sequence
// number the log will take hours to reach.
export function eventsAfter(log: ActivityLog, after: number): { seq: number; reset: boolean; events: ActivityEvent[] } {
  const reset = after > log.seq;
  const from = reset ? 0 : after;
  return { seq: log.seq, reset, events: log.events.filter((e) => e.seq > from).slice(-MAX_READ) };
}

export const eventSchema = z.object({
  seq: z.int(),
  at: z.string(),
  kind: z.enum(["created", "status", "title", "moved", "deleted"]),
  taskId: z.string(),
  projectId: z.string(),
  from: z.nullable(z.string()),
  to: z.nullable(z.string()),
  title: z.nullable(z.string()),
});
const logSchema = z.object({ seq: z.int().check(z.nonnegative()), events: z.array(eventSchema) });

// A stored value is whatever an earlier version of the plugin wrote: anything
// not shaped as a log starts the log over rather than failing every event.
export function asLog(value: unknown): ActivityLog {
  const parsed = logSchema.safeParse(value);
  return parsed.success ? parsed.data : EMPTY_LOG;
}

// The route's answer, as the page reads it.
export const answerSchema = z.object({
  seq: z.int().check(z.nonnegative()),
  reset: z.boolean(),
  events: z.array(eventSchema),
  degraded: z.boolean(),
});
export type Answer = z.infer<typeof answerSchema>;

// The page's copy of the log after an answer: replaced on a reset, else
// extended, and bounded like the server's.
export function mergeAnswer(held: readonly ActivityEvent[], answer: Answer): ActivityEvent[] {
  const base = answer.reset ? [] : held;
  const known = new Set(base.map((e) => e.seq));
  return [...base, ...answer.events.filter((e) => !known.has(e.seq))].slice(-MAX_EVENTS);
}

// The events that change what the Goals page shows. Priority, dates, assignee,
// description and comments change nothing on it, so they are not recorded.
export type TaskEvent =
  | PluginEvent<"task.created">
  | PluginEvent<"task.status_changed">
  | PluginEvent<"task.title_changed">
  | PluginEvent<"task.moved">
  | PluginEvent<"task.deleted">;

export function activityOf(event: TaskEvent, at: Date): Omit<ActivityEvent, "seq"> {
  const base = { at: at.toISOString(), taskId: event.taskId, projectId: event.projectId };
  switch (event.type) {
    case "task.created":
      return { ...base, kind: "created", from: null, to: event.status, title: event.title };
    case "task.status_changed":
      return { ...base, kind: "status", from: event.from, to: event.to, title: null };
    case "task.title_changed":
      return { ...base, kind: "title", from: event.from, to: event.to, title: event.to };
    case "task.moved":
      return { ...base, kind: "moved", from: event.fromProjectId, to: event.toProjectId, title: null };
    case "task.deleted":
      return { ...base, kind: "deleted", from: null, to: null, title: event.title };
  }
}

// The reader's `after` query parameter: a non-negative integer, else 0.
export function parseAfter(raw: string | undefined): number {
  if (raw === undefined || !/^\d{1,15}$/.test(raw)) return 0;
  return Number(raw);
}
