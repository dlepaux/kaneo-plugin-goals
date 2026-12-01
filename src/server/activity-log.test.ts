import { describe, expect, it } from "vitest";
import {
  type ActivityEvent,
  type ActivityLog,
  activityOf,
  appendEvent,
  asLog,
  EMPTY_LOG,
  eventsAfter,
  KEEP_MS,
  MAX_EVENTS,
  mergeAnswer,
  parseAfter,
} from "./activity-log.js";

const base = { workspaceId: "w", projectId: "p", taskId: "t", actorId: null };
const now = new Date("2026-12-01T12:00:00.000Z");

function entry(at: string, taskId = "t"): Omit<ActivityEvent, "seq"> {
  return { at, kind: "status", taskId, projectId: "p", from: "backlog", to: "doing", title: null };
}

describe("activityOf", () => {
  it("keeps what each kind of change needs", () => {
    expect(activityOf({ ...base, type: "task.status_changed", from: "backlog", to: "doing" }, now)).toEqual({
      at: now.toISOString(),
      kind: "status",
      taskId: "t",
      projectId: "p",
      from: "backlog",
      to: "doing",
      title: null,
    });
    expect(
      activityOf({ ...base, type: "task.created", title: "New", status: "backlog", priority: null, number: 4 }, now),
    ).toMatchObject({ kind: "created", to: "backlog", title: "New" });
    expect(activityOf({ ...base, type: "task.moved", fromProjectId: "p", toProjectId: "q" }, now)).toMatchObject({
      kind: "moved",
      from: "p",
      to: "q",
    });
    expect(activityOf({ ...base, type: "task.deleted", title: "Gone" }, now)).toMatchObject({
      kind: "deleted",
      title: "Gone",
    });
    expect(activityOf({ ...base, type: "task.title_changed", from: "A", to: "B" }, now)).toMatchObject({
      kind: "title",
      title: "B",
    });
  });
});

describe("appendEvent", () => {
  it("numbers events in order", () => {
    const one = appendEvent(EMPTY_LOG, entry(now.toISOString()), now);
    const two = appendEvent(one, entry(now.toISOString()), now);
    expect(two.seq).toBe(2);
    expect(two.events.map((e) => e.seq)).toEqual([1, 2]);
  });

  it("drops events older than two days", () => {
    const old = new Date(now.getTime() - KEEP_MS - 1).toISOString();
    const log: ActivityLog = { seq: 5, events: [{ ...entry(old), seq: 5 }] };
    expect(appendEvent(log, entry(now.toISOString()), now).events.map((e) => e.seq)).toEqual([6]);
  });

  it("keeps at most MAX_EVENTS, the newest", () => {
    let log = EMPTY_LOG;
    for (let i = 0; i < MAX_EVENTS + 5; i += 1) log = appendEvent(log, entry(now.toISOString()), now);
    expect(log.events).toHaveLength(MAX_EVENTS);
    expect(log.events[0]?.seq).toBe(6);
    expect(log.seq).toBe(MAX_EVENTS + 5);
  });
});

describe("eventsAfter", () => {
  const log = [1, 2, 3].reduce((l) => appendEvent(l, entry(now.toISOString()), now), EMPTY_LOG);

  it("returns what the reader has not seen", () => {
    expect(eventsAfter(log, 1)).toMatchObject({ seq: 3, reset: false });
    expect(eventsAfter(log, 1).events.map((e) => e.seq)).toEqual([2, 3]);
    expect(eventsAfter(log, 3).events).toEqual([]);
  });

  it("sends the whole log back to a reader ahead of it", () => {
    const answer = eventsAfter(log, 40);
    expect(answer.reset).toBe(true);
    expect(answer.events.map((e) => e.seq)).toEqual([1, 2, 3]);
  });
});

describe("asLog", () => {
  it("reads back what appendEvent stored", () => {
    const log = appendEvent(EMPTY_LOG, entry(now.toISOString()), now);
    expect(asLog(JSON.parse(JSON.stringify(log)))).toEqual(log);
  });

  it("starts over on anything else", () => {
    expect(asLog(undefined)).toBe(EMPTY_LOG);
    expect(asLog({ seq: -1, events: [] })).toBe(EMPTY_LOG);
    expect(asLog({ seq: 1, events: [{ seq: 1 }] })).toBe(EMPTY_LOG);
  });
});

describe("parseAfter", () => {
  it("takes a non-negative integer and nothing else", () => {
    expect(parseAfter("42")).toBe(42);
    expect(parseAfter(undefined)).toBe(0);
    expect(parseAfter("-1")).toBe(0);
    expect(parseAfter("1e3")).toBe(0);
    expect(parseAfter("9".repeat(20))).toBe(0);
  });
});

describe("mergeAnswer", () => {
  const ev = (seq: number): ActivityEvent => ({ ...entry(now.toISOString()), seq });

  it("extends the page's copy, each event once", () => {
    const held = [ev(1), ev(2)];
    expect(
      mergeAnswer(held, { seq: 3, reset: false, events: [ev(2), ev(3)], degraded: false }).map((e) => e.seq),
    ).toEqual([1, 2, 3]);
  });

  it("replaces the copy on a reset", () => {
    expect(
      mergeAnswer([ev(7), ev(8)], { seq: 2, reset: true, events: [ev(1), ev(2)], degraded: false }).map((e) => e.seq),
    ).toEqual([1, 2]);
  });
});
