// Which of a workspace's projects the caller may see.
//
// Kaneo lets an owner limit a member to selected projects, and its own routes
// refuse the others. The plugin's guard checks workspace membership only, and
// the SDK has no way to ask about projects, so the activity route reads the
// caller's access from Kaneo's API, with the caller's own credentials, and
// answers only the events of projects that access covers.

import { z } from "zod/mini";
import type { ActivityEvent } from "./activity-log.js";

export type Access = { all: true } | { all: false; projectIds: ReadonlySet<string> };

// Kaneo's GET /workspace/:id/project-access/me. Any mode but "all" limits the
// caller to the listed projects, so a mode Kaneo adds later fails closed.
const accessSchema = z.object({ userId: z.string(), projectAccess: z.string(), projectIds: z.array(z.string()) });

// The answer must be about the caller the guard named: a request carrying a
// cookie for one user and an API key for another must not get the wider
// access of the two.
export function accessOf(raw: unknown, userId: string): Access {
  const parsed = accessSchema.parse(raw);
  if (parsed.userId !== userId) throw new Error("project access answered for another user");
  return parsed.projectAccess === "all" ? { all: true } : { all: false, projectIds: new Set(parsed.projectIds) };
}

// Every project an event names must be visible: a card moved between a
// visible board and a hidden one would otherwise reveal the hidden board.
export function visibleTo(access: Access, event: ActivityEvent): boolean {
  if (access.all) return true;
  const named = event.kind === "moved" ? [event.projectId, event.from, event.to] : [event.projectId];
  return named.every((id) => id !== null && access.projectIds.has(id));
}

// The plugin runs inside Kaneo's API process, which always listens on 1337
// (Kaneo's startServer takes no port setting): the call never leaves the box.
export const KANEO_API = "http://127.0.0.1:1337/api";

// What identifies the caller to Kaneo: a session cookie, or an API key.
const AUTH_HEADERS = ["cookie", "authorization", "x-api-key"] as const;

// A grant or a revocation reaches the feed within this time.
export const ACCESS_TTL_MS = 30_000;
const MAX_CACHED = 1000;
const TIMEOUT_MS = 5_000;

type Cached = { at: number; access: Access };

export type AccessReader = (workspaceId: string, userId: string, headers: Headers) => Promise<Access>;

// Reads the caller's access once per ACCESS_TTL_MS. A failed read throws and
// is not cached: the route then refuses, never answers unfiltered.
export function createAccessReader(fetcher: typeof fetch, now: () => number = Date.now): AccessReader {
  const cache = new Map<string, Cached>();
  return async (workspaceId, userId, headers) => {
    const key = `${userId}\n${workspaceId}`;
    const held = cache.get(key);
    if (held && now() - held.at < ACCESS_TTL_MS) return held.access;

    const forwarded = new Headers();
    for (const name of AUTH_HEADERS) {
      const value = headers.get(name);
      if (value !== null) forwarded.set(name, value);
    }
    const url = `${KANEO_API}/workspace/${encodeURIComponent(workspaceId)}/project-access/me`;
    const response = await fetcher(url, { headers: forwarded, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`project access answered ${response.status}`);
    const access = accessOf(await response.json(), userId);

    if (cache.size >= MAX_CACHED) cache.clear();
    cache.set(key, { at: now(), access });
    return access;
  };
}
