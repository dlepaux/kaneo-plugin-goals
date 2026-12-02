import { describe, expect, it } from "vitest";
import {
  type Agent,
  ageOf,
  changes,
  type Crew,
  groupCrew,
  holders,
  markOf,
  nextCrew,
  NO_CREW,
  parsePresence,
  presencePath,
  readFailure,
  shortAge,
  TICKER_SIZE,
  type Where,
} from "./crew.js";

const held = (ticket: string, taskId = ticket.toLowerCase()) => ({ ticket, taskId, projectId: "p", title: ticket });

function agent(name: string, over: Partial<Agent> = {}): Agent {
  const session = over.session ?? null;
  return {
    id: session === null ? name : `${name}:${session}`,
    name,
    session,
    state: "working",
    card: held("A-1"),
    parent: null,
    spawnedBy: null,
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

// The route's answer for one agent, as the Agents plugin sends it.
const wire = (name: string, over: Record<string, unknown> = {}) => ({
  agent: name,
  state: "working",
  heartbeatAt: "2026-12-01T10:00:00Z",
  card: held("A-1"),
  parent: held("A-0"),
  spawnedBy: null,
  updatedAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

describe("presencePath", () => {
  it("reads the Agents plugin's route under Kaneo's API", () => {
    expect(presencePath("w/1")).toBe("/plugins/agents/workspaces/w%2F1/presence");
  });
});

describe("parsePresence", () => {
  it("reads the route's answer, by name", () => {
    const agents = parsePresence({ agents: [wire("zeta"), wire("alpha", { spawnedBy: "zeta" })], timeoutMs: 180000 });
    expect(agents?.map((a) => [a.name, a.spawnedBy, a.parent?.ticket])).toEqual([
      ["alpha", "zeta", "A-0"],
      ["zeta", null, "A-0"],
    ]);
  });

  it("takes an answer without the optional fields", () => {
    const { parent: _p, spawnedBy: _s, ...bare } = wire("alpha", { card: null });
    expect(parsePresence({ agents: [bare] })).toEqual([
      {
        id: "alpha",
        name: "alpha",
        session: null,
        state: "working",
        card: null,
        parent: null,
        spawnedBy: null,
        updatedAt: bare.updatedAt,
      },
    ]);
  });

  // Sessions that name no role report their workspace's name, so several
  // share it: the session tells them apart, as the Agents plugin does.
  it("keeps the sessions of one name apart, each with its own id", () => {
    const agents = parsePresence({
      agents: [wire("claude-homelab", { session: "s2" }), wire("claude-homelab", { session: "s1" }), wire("solo")],
    });
    expect(agents?.map((a) => [a.id, a.name, a.session])).toEqual([
      ["claude-homelab:s1", "claude-homelab", "s1"],
      ["claude-homelab:s2", "claude-homelab", "s2"],
      ["solo", "solo", null],
    ]);
  });

  it("leaves out an agent in a state it does not know", () => {
    expect(parsePresence({ agents: [wire("alpha", { state: "left" }), wire("beta", { state: "dreaming" })] })).toEqual(
      [],
    );
  });

  it("leaves out an agent whose report it cannot read, keeping the others", () => {
    const unread = [
      { agent: "alpha" },
      wire("beta", { updatedAt: "yesterday" }),
      wire("gamma", { updatedAt: "2026-12-01 10:00" }),
      wire("delta"),
    ];
    expect(parsePresence({ agents: unread })?.map((a) => a.name)).toEqual(["delta"]);
  });

  it("dates a report stamped with an offset", () => {
    expect(parsePresence({ agents: [wire("alpha", { updatedAt: "2026-12-01T11:00:00+01:00" })] })).toHaveLength(1);
  });

  it("is null for anything not shaped as the route's answer", () => {
    expect(parsePresence("<!doctype html>")).toBeNull();
    expect(parsePresence({ message: "Not found" })).toBeNull();
    expect(parsePresence({ agents: "alpha" })).toBeNull();
  });
});

describe("readFailure", () => {
  it("takes a refusal or a missing route as no Agents plugin", () => {
    for (const status of [401, 403, 404, 405])
      expect(readFailure(httpError(status))).toEqual({ ok: false, absent: true });
  });

  it("takes an outage, a rate limit or a network failure as passing", () => {
    for (const error of [httpError(503), httpError(429), httpError(408), new Error("offline"), "?"]) {
      expect(readFailure(error)).toEqual({ ok: false, absent: false });
    }
  });
});

describe("nextCrew", () => {
  const at = Date.parse("2026-12-01T10:00:30.000Z");
  const live: Crew = { status: "live", agents: [agent("alpha")], ticker: [] };

  it("shows the first answer with an empty ticker: it is where the ticker starts", () => {
    expect(nextCrew(NO_CREW, { ok: true, agents: [agent("alpha")] }, at)).toEqual(live);
  });

  it("keeps the same value when nothing changed", () => {
    expect(nextCrew(live, { ok: true, agents: [agent("alpha")] }, at)).toBe(live);
  });

  it("puts each change on the ticker, newest first, and bounds it", () => {
    let crew = live;
    for (let i = 0; i < TICKER_SIZE + 2; i += 1) {
      crew = nextCrew(crew, { ok: true, agents: [agent("alpha", { card: held(`A-${i + 2}`) })] }, at + i);
    }
    expect(crew.ticker).toHaveLength(TICKER_SIZE);
    expect(crew.ticker[0]).toMatchObject({ kind: "took", agent: "alpha", ticket: `A-${TICKER_SIZE + 3}` });
  });

  it("keeps the last list, marked off, when a read fails in passing", () => {
    const off = nextCrew(live, { ok: false, absent: false }, at);
    expect(off).toEqual({ ...live, status: "off" });
    expect(nextCrew(off, { ok: false, absent: false }, at)).toBe(off);
    expect(nextCrew(off, { ok: true, agents: [agent("alpha")] }, at).status).toBe("live");
  });

  it("hides everything once the plugin is gone, and stays hidden while it is", () => {
    expect(nextCrew(live, { ok: false, absent: true }, at)).toBe(NO_CREW);
    expect(nextCrew(NO_CREW, { ok: false, absent: true }, at)).toBe(NO_CREW);
    expect(nextCrew(NO_CREW, { ok: false, absent: false }, at)).toBe(NO_CREW);
  });
});

describe("changes", () => {
  it("says who arrived, left, took or let go of a card, or changed state, not who only beat", () => {
    const before = [agent("stay"), agent("go"), agent("move"), agent("drop"), agent("wait")];
    const after = [
      agent("stay", { updatedAt: "2026-12-01T10:01:00.000Z" }),
      agent("move", { card: held("B-2") }),
      agent("drop", { card: null }),
      agent("wait", { state: "waiting" }),
      agent("new", { card: null }),
    ];
    expect(changes(before, after, 5).map((b) => [b.kind, b.agent, b.ticket])).toEqual([
      ["took", "move", "B-2"],
      ["dropped", "drop", null],
      ["state", "wait", "A-1"],
      ["joined", "new", null],
      ["left", "go", "A-1"],
    ]);
  });
});

describe("sessions that share a name", () => {
  const at = Date.parse("2026-12-01T10:00:30.000Z");
  const one = (state: Agent["state"], beat = "10:00:00") =>
    agent("claude-homelab", { session: "s1", state, card: null, updatedAt: `2026-12-01T${beat}.000Z` });
  const two = (state: Agent["state"], beat = "10:00:00") =>
    agent("claude-homelab", { session: "s2", state, card: null, updatedAt: `2026-12-01T${beat}.000Z` });

  it("are no news when only their beats change", () => {
    expect(
      changes([one("working"), two("waiting")], [one("working", "10:01:00"), two("waiting", "10:01:00")], 5),
    ).toEqual([]);
  });

  it("put only the session that changed on the ticker", () => {
    const blips = changes([one("working"), two("waiting")], [one("working"), two("working")], 5);
    expect(blips.map((b) => [b.kind, b.agent, b.state])).toEqual([["state", "claude-homelab", "working"]]);
  });

  it("give each line of the ticker its own key, newest first, within its size", () => {
    let crew = nextCrew(NO_CREW, { ok: true, agents: [one("working"), two("waiting")] }, at);
    for (let i = 1; i <= TICKER_SIZE + 3; i += 1) {
      const flip = i % 2 === 0;
      const agents = [one(flip ? "working" : "waiting"), two(flip ? "waiting" : "working")];
      crew = nextCrew(crew, { ok: true, agents }, at + i * 4_000);
    }
    const keys = crew.ticker.map((b) => b.key);
    expect(crew.ticker).toHaveLength(TICKER_SIZE);
    expect(new Set(keys).size).toBe(keys.length);
    const times = crew.ticker.map((b) => b.at);
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });
});

describe("markOf", () => {
  it("takes the first letters of the first two words", () => {
    expect(markOf("build-bot-2")).toBe("BB");
    expect(markOf("scout")).toBe("SC");
    expect(markOf("a")).toBe("A");
  });
});

describe("ageOf and shortAge", () => {
  it("ages a report on the reader's clock, never below zero", () => {
    const a = agent("alpha");
    expect(ageOf(a, Date.parse(a.updatedAt) + 75_000)).toBe(75_000);
    expect(ageOf(a, Date.parse(a.updatedAt) - 5_000)).toBe(0);
    expect([shortAge(9_400), shortAge(75_000), shortAge(2 * 3_600_000)]).toEqual(["9s", "1m", "2h"]);
  });
});

describe("groupCrew", () => {
  const goals = [
    { id: "g1", ticket: "A-10", title: "First goal" },
    { id: "g2", ticket: "A-20", title: "Second goal" },
  ];
  const where = new Map<string, Where>([
    ["t1", { goalId: "g1", state: "active" }],
    ["t2", { goalId: "g2", state: "open" }],
    ["g2", { goalId: "g2", state: "open" }],
  ]);

  it("groups by the goal the page shows, then the reported parent, then loose cards, then no card", () => {
    const groups = groupCrew(
      [
        agent("on-parent", { card: held("C-1"), parent: held("C-0") }),
        agent("idle", { card: null }),
        agent("on-goal-two", { card: held("A-20", "g2") }),
        agent("loose", { card: held("D-1"), parent: null }),
        agent("on-goal-one", { card: held("A-11", "t1"), parent: held("Z-9") }),
        agent("also-two", { card: held("A-21", "t2") }),
      ],
      goals,
      (id) => where.get(id),
    );
    expect(groups.map((g) => [g.kind, g.ticket, g.agents.map((a) => a.name)])).toEqual([
      ["goal", "A-10", ["on-goal-one"]],
      ["goal", "A-20", ["on-goal-two", "also-two"]],
      ["parent", "C-0", ["on-parent"]],
      ["loose", null, ["loose"]],
      ["none", null, ["idle"]],
    ]);
  });
});

describe("holders", () => {
  it("lists the agents on each card, and none for a cardless agent", () => {
    const map = holders([
      agent("a", { card: held("X-1") }),
      agent("b", { card: held("X-1") }),
      agent("c", { card: null }),
    ]);
    expect([...map.entries()].map(([id, list]) => [id, list.map((a) => a.name)])).toEqual([["x-1", ["a", "b"]]]);
  });
});
