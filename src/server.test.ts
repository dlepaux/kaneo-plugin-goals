// The server part against a stand-in host: a route served by Hono, storage
// and Kaneo's access answer under the test's control.
import type { PluginEnv, PluginStorage, ServerContext } from "@kaneo/plugin-sdk/server";
import { Hono, type MiddlewareHandler } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import server from "./server.js";
import type { ActivityLog, TaskEvent } from "./server/activity-log.js";

type Host = {
  routes: Hono<PluginEnv>;
  emit: (event: TaskEvent) => Promise<void>;
  stored: Map<string, unknown>;
  failGet: { on: boolean };
  failSet: { on: boolean };
  sets: { count: number };
};

const ACCESS: Record<string, unknown> = {
  owner: { userId: "owner", projectAccess: "all", projectIds: [] },
  guest: { userId: "guest", projectAccess: "selected", projectIds: ["open"] },
};

function host(): Host {
  const routes = new Hono<PluginEnv>();
  // Each handler takes its own event type; the map holds them by name.
  const handlers = new Map<string, (event: never) => void | Promise<void>>();
  const stored = new Map<string, unknown>();
  const failGet = { on: false };
  const failSet = { on: false };
  const sets = { count: 0 };
  // Membership is Kaneo's guard, tried on the live instance: this one only
  // names the caller.
  const member: MiddlewareHandler<PluginEnv> = async (c, next) => {
    const user = c.req.header("x-user");
    if (!user) return c.json({ message: "Unauthorized" }, 401);
    c.set("userId", user);
    await next();
  };
  const storage = (workspaceId: string): PluginStorage => ({
    get: async <T>(key: string) => {
      if (failGet.on) throw new Error("storage down");
      return stored.get(`${workspaceId}/${key}`) as T | undefined;
    },
    set: async (key, value) => {
      if (failSet.on) throw new Error("storage down");
      sets.count += 1;
      stored.set(`${workspaceId}/${key}`, value);
    },
    delete: async () => undefined,
    list: async () => [],
  });
  const kaneo: ServerContext<unknown, {}> = {
    plugin: { id: "goals", version: "test" },
    options: undefined,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    routes,
    webhooks: new Hono(),
    guard: { workspace: () => member, project: () => member, task: () => member },
    on: (name, handler) => {
      handlers.set(name, handler);
    },
    storage,
    settings: async () => ({}),
    enabledWorkspaces: async () => [],
    schedule: () => undefined,
  };
  void server.setup(kaneo);
  const emit = async (event: TaskEvent) => {
    // The handler registered under event.type takes exactly this event.
    await handlers.get(event.type)?.(event as never);
  };
  return { routes, emit, stored, failGet, failSet, sets };
}

const created = (projectId: string, title: string): TaskEvent => ({
  type: "task.created",
  workspaceId: "w",
  projectId,
  taskId: `${projectId}-card`,
  actorId: null,
  title,
  status: "backlog",
  priority: null,
  number: 1,
});

async function read(h: Host, user: string, after = 0) {
  const response = await h.routes.request(`/workspaces/w/activity?after=${after}`, { headers: { "x-user": user } });
  return {
    status: response.status,
    body: (await response.json()) as { seq: number; events: { title: string | null }[]; degraded: boolean },
  };
}

describe("the activity route", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const user = new Headers(init?.headers).get("cookie");
      const access = user ? ACCESS[user] : undefined;
      if (!String(url).endsWith("/workspace/w/project-access/me") || !access)
        return new Response("{}", { status: 404 });
      return new Response(JSON.stringify(access));
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const as = (user: string) => ({ "x-user": user, cookie: user });

  it("answers a member limited to some projects only their events", async () => {
    const h = host();
    await h.emit(created("open", "Shared plan"));
    await h.emit(created("private", "Salary review"));
    const guest = await h.routes.request("/workspaces/w/activity", { headers: as("guest") });
    const owner = await h.routes.request("/workspaces/w/activity", { headers: as("owner") });
    const titles = async (r: Response) =>
      ((await r.json()) as { events: { title: string }[] }).events.map((e) => e.title);
    expect(await titles(guest)).toEqual(["Shared plan"]);
    expect(await titles(owner)).toEqual(["Shared plan", "Salary review"]);
  });

  it("refuses rather than answer unfiltered when Kaneo does not say the caller's access", async () => {
    const h = host();
    await h.emit(created("private", "Salary review"));
    const response = await h.routes.request("/workspaces/w/activity", {
      headers: { "x-user": "nobody", cookie: "nobody" },
    });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("Salary");
  });

  it("refuses a caller the guard does not know", async () => {
    expect((await read(host(), "")).status).toBe(401);
  });
});

describe("the activity log", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(ACCESS.owner)));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("never writes over a stored log it could not read, and reads it again", async () => {
    const h = host();
    const earlier: ActivityLog = {
      seq: 5,
      events: [
        {
          seq: 5,
          at: new Date().toISOString(),
          kind: "created",
          taskId: "x",
          projectId: "open",
          from: null,
          to: "backlog",
          title: "Earlier",
        },
      ],
    };
    h.stored.set("w/activity", earlier);
    h.failGet.on = true;
    await h.emit(created("open", "Lost"));
    expect(h.sets.count).toBe(0);
    expect((await read(h, "owner")).status).toBe(503);

    h.failGet.on = false;
    await h.emit(created("open", "Kept"));
    const { body } = await read(h, "owner");
    expect(body.seq).toBe(6);
    expect(body.events.map((e) => e.title)).toEqual(["Earlier", "Kept"]);
    expect(body.degraded).toBe(false);
  });

  it("keeps the log through a failed write and says it is degraded until the next one lands", async () => {
    const h = host();
    await h.emit(created("open", "One"));
    h.failSet.on = true;
    await h.emit(created("open", "Two"));
    expect((await read(h, "owner")).body).toMatchObject({ seq: 1, degraded: true });

    h.failSet.on = false;
    await h.emit(created("open", "Three"));
    const { body } = await read(h, "owner");
    expect(body).toMatchObject({ seq: 2, degraded: false });
    expect(body.events.map((e) => e.title)).toEqual(["One", "Three"]);
  });

  it("lands two events sent in the same instant, in order", async () => {
    const h = host();
    await Promise.all([h.emit(created("open", "A")), h.emit(created("open", "B"))]);
    expect((await read(h, "owner")).body.events.map((e) => e.title)).toEqual(["A", "B"]);
  });
});
