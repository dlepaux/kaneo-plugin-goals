import { describe, expect, it, vi } from "vitest";
import type { ActivityEvent } from "./activity-log.js";
import { ACCESS_TTL_MS, accessOf, createAccessReader, KANEO_API, visibleTo } from "./project-access.js";

const event = (over: Partial<ActivityEvent>): ActivityEvent => ({
  seq: 1,
  at: "2026-12-01T00:00:00.000Z",
  kind: "status",
  taskId: "t",
  projectId: "p",
  from: "a",
  to: "b",
  title: null,
  ...over,
});

describe("accessOf", () => {
  it("reads every project or the selected ones", () => {
    expect(accessOf({ userId: "u", projectAccess: "all", projectIds: [] }, "u")).toEqual({ all: true });
    const limited = accessOf({ userId: "u", projectAccess: "selected", projectIds: ["p"] }, "u");
    expect(limited.all).toBe(false);
  });

  it("limits a caller on a mode it does not know", () => {
    expect(accessOf({ userId: "u", projectAccess: "some-future-mode", projectIds: ["p"] }, "u").all).toBe(false);
  });

  it("refuses an answer in another shape", () => {
    expect(() => accessOf({ userId: "u", projectAccess: "all" }, "u")).toThrow(/projectIds/);
  });

  it("refuses an answer about someone other than the caller", () => {
    expect(() => accessOf({ userId: "admin", projectAccess: "all", projectIds: [] }, "guest")).toThrow(/another user/);
  });
});

describe("visibleTo", () => {
  const limited = accessOf({ userId: "u", projectAccess: "selected", projectIds: ["p", "q"] }, "u");

  it("shows everything to a caller with every project", () => {
    expect(visibleTo({ all: true }, event({ projectId: "hidden" }))).toBe(true);
  });

  it("shows a limited caller only their projects' events", () => {
    expect(visibleTo(limited, event({ projectId: "p" }))).toBe(true);
    expect(visibleTo(limited, event({ projectId: "hidden", kind: "created", title: "secret" }))).toBe(false);
  });

  it("hides a move that touches a hidden project, either way", () => {
    expect(visibleTo(limited, event({ kind: "moved", projectId: "p", from: "p", to: "q" }))).toBe(true);
    expect(visibleTo(limited, event({ kind: "moved", projectId: "p", from: "p", to: "hidden" }))).toBe(false);
    expect(visibleTo(limited, event({ kind: "moved", projectId: "q", from: "hidden", to: "q" }))).toBe(false);
  });

  it("reads a status event's from and to as columns, not projects", () => {
    expect(visibleTo(limited, event({ projectId: "p", from: "hidden", to: "hidden" }))).toBe(true);
  });
});

describe("createAccessReader", () => {
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const all = { userId: "u", projectAccess: "all", projectIds: [] };

  it("asks Kaneo with the caller's own credentials and nothing else", async () => {
    const fetcher = vi.fn(async (..._: Parameters<typeof fetch>) => answer(all));
    const read = createAccessReader(fetcher);
    const headers = new Headers({
      cookie: "s=1",
      authorization: "Bearer k",
      "x-api-key": "k2",
      host: "evil",
      "x-forwarded-for": "1.2.3.4",
    });
    await read("w/1", "u", headers);
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe(`${KANEO_API}/workspace/w%2F1/project-access/me`);
    const sent = new Headers(init?.headers);
    expect([...sent.keys()].sort()).toEqual(["authorization", "cookie", "x-api-key"]);
    expect(sent.get("cookie")).toBe("s=1");
  });

  it("holds an answer per caller and workspace for the TTL", async () => {
    let clock = 0;
    // Kaneo answers about whoever the cookie names.
    const fetcher = vi.fn(async (_: unknown, init?: RequestInit) =>
      answer({ ...all, userId: new Headers(init?.headers).get("cookie") }),
    );
    const read = createAccessReader(fetcher, () => clock);
    const as = (user: string) => new Headers({ cookie: user });
    await read("w", "u", as("u"));
    await read("w", "u", as("u"));
    await read("w", "other", as("other"));
    expect(fetcher).toHaveBeenCalledTimes(2);
    clock = ACCESS_TTL_MS;
    await read("w", "u", as("u"));
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("fails on a refusal and does not hold it", async () => {
    const fetcher = vi.fn(async () => answer({ message: "no" }, 404));
    const read = createAccessReader(fetcher);
    await expect(read("w", "u", new Headers())).rejects.toThrow(/404/);
    await expect(read("w", "u", new Headers())).rejects.toThrow(/404/);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
