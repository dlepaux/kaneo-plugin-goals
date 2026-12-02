// @vitest-environment happy-dom
// The page as a reader meets it: what it says, where focus goes, what a
// screen reader is told.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CardSummary, GoalNode } from "../tree/goal-tree.js";
import type { GoalsData } from "../tree/load-goals.js";
import { GoalsBoard } from "./goals-board.js";
import { TICKER_SIZE } from "./now/crew.js";
import { apiOf, type HostSettings, installHost, withQueries } from "./test-host.js";

const card = (id: string, title: string, status: string, isCompleted = false, projectId = "p"): CardSummary => ({
  id,
  title,
  status,
  isCompleted,
  number: Number(id.replace(/\D/g, "")) || 1,
  projectId,
  priority: null,
});

const goal = (epic: CardSummary, children: CardSummary[]): GoalNode => ({
  card: epic,
  children: children.map((c) => ({
    card: c,
    children: [],
    progress: { done: c.isCompleted ? 1 : 0, total: 1 },
    childCount: 0,
    active: c.status === "doing",
  })),
  progress: { done: children.filter((c) => c.isCompleted).length, total: children.length },
  childCount: children.length,
  active: children.some((c) => c.status === "doing"),
});

const data = (goals: GoalNode[]): GoalsData => ({
  goals,
  projects: new Map([
    ["p", { id: "p", name: "Homelab", slug: "HL" }],
    ["q", { id: "q", name: "Mako", slug: "MK" }],
  ]),
  sprints: new Map(),
  truncated: false,
  readAt: 0,
});

const quiet = { seq: 0, reset: true, events: [], degraded: false };

type PageOptions = {
  activity?: () => Promise<unknown>;
  // Kaneo's API: only the presence route is read once the tree is in.
  kaneo?: (path: string) => Promise<unknown>;
  projectId?: string;
  // The workspace's plugin settings; the test may change them, then rerender.
  settings?: HostSettings;
};

// Renders the workspace page over a tree already read, so no walk runs.
async function page(tree: GoalsData, { activity = async () => quiet, kaneo, projectId, settings }: PageOptions = {}) {
  installHost({ plugin: apiOf(activity), kaneo: kaneo ? apiOf(kaneo) : undefined, settings });
  const wrapper = withQueries((client) => client.setQueryData(["kaneo-plugin-goals", "tree", "w"], tree));
  const view = render(createElement(GoalsBoard, { workspaceId: "w", projectId }), { wrapper });
  // Lets the first activity read land.
  await act(async () => undefined);
  // Kaneo re-renders the page with the settings an admin saved.
  return { rerender: () => view.rerender(createElement(GoalsBoard, { workspaceId: "w", projectId })) };
}

const showAll = (hideDone: boolean, focus: string | null = null) =>
  localStorage.setItem("kaneo-plugin-goals:choices:w", JSON.stringify({ view: "all", hideDone, focus }));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("the goals page", () => {
  const shipping = goal(card("e1", "Ship the Now view", "doing"), [card("c2", "Draw the tracks", "doing")]);

  it("names each goal's button by the title it shows", async () => {
    await page(data([shipping]));
    expect(screen.getByRole("button", { name: "Ship the Now view" })).toBeTruthy();
  });

  it("puts focus on a goal's heading, and back on its button on the way out", async () => {
    await page(data([shipping]));
    fireEvent.click(screen.getByRole("button", { name: "Ship the Now view" }));
    expect(document.activeElement?.textContent).toBe("Ship the Now view");
    expect(document.activeElement?.tagName).toBe("H1");

    fireEvent.click(screen.getByRole("button", { name: /All goals/ }));
    const back = document.activeElement;
    expect(back?.tagName).toBe("BUTTON");
    expect(back?.textContent).toBe("Ship the Now view");
  });

  it("says when every goal is done, rather than showing nothing", async () => {
    await page(data([goal(card("e1", "Old goal", "done", true), [card("c2", "Old card", "done", true)])]));
    expect(screen.getByText("Every goal is done.", { exact: false })).toBeTruthy();
  });

  it("tells a screen reader the page is degraded, and why, in words", async () => {
    await page(data([shipping]), { activity: async () => ({ ...quiet, degraded: true }) });
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Live, degraded");
    expect(status.textContent).toContain("could not save its activity log");
  });

  it("tells a screen reader when live updates are off, once", async () => {
    await page(data([shipping]), {
      activity: async () => {
        throw new Error("down");
      },
    });
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Not live");
    expect(status.textContent).toContain("Live updates are unavailable right now.");
    // The hint is shown as text: a tooltip would say it a second time.
    expect(status.querySelector("[title]")).toBeNull();
  });

  it("says the goals could not load, with the reason folded away", async () => {
    const refused = Object.assign(new Error("Kaneo said 403"), { status: 403 });
    installHost({
      kaneo: apiOf(async () => {
        throw refused;
      }),
      plugin: apiOf(async () => quiet),
    });
    render(createElement(GoalsBoard, { workspaceId: "w" }), { wrapper: withQueries(() => undefined) });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not load the goals.");
    const fold = alert.querySelector("details");
    expect(fold?.querySelector("summary")?.textContent).toBe("Details");
    expect(fold?.textContent).toContain("Kaneo said 403");
  });

  it("says how to start when there is no epic yet", async () => {
    await page(data([]));
    expect(screen.getByText("No epics yet.")).toBeTruthy();
    expect(screen.getByText("Label a card “epic”", { exact: false })).toBeTruthy();
  });

  it("says the focused board serves no goal, not that goals are hidden", async () => {
    // Every goal done, and Hide done off: only the focus explains the empty page.
    showAll(false);
    await page(data([goal(card("e1", "Old goal", "done", true), [card("c2", "Old card", "done", true)])]), {
      projectId: "q",
    });
    expect(screen.getByText("No epic on this board, and no card here serves one.")).toBeTruthy();
    expect(screen.queryByText("Turn off “Hide done”", { exact: false })).toBeNull();
  });

  it("says what the focused board serves is done, and how to see it", async () => {
    showAll(true);
    const elsewhere = goal(card("e3", "Mako goal", "doing", false, "q"), [
      card("c4", "Mako card", "doing", false, "q"),
    ]);
    const doneHere = goal(card("e5", "Old goal", "done", true), [card("c6", "Old card", "done", true)]);
    await page(data([elsewhere, doneHere]), { projectId: "p" });
    expect(screen.getByText("Everything this board serves is done.")).toBeTruthy();
    expect(screen.getByText("Turn off “Hide done”", { exact: false })).toBeTruthy();
  });
});

describe("news while the first walk runs", () => {
  // One epic with no link: the walk reads its labels, boards, relations, the
  // card and its board's columns.
  const answers: Record<string, unknown> = {
    "/label/workspace/w": [{ name: "epic", taskId: "e1" }],
    "/project?workspaceId=w": [{ id: "p", name: "Homelab", slug: "HL" }],
    "/task-relation/e1": [],
    "/task/e1": { id: "e1", title: "Ship the Now view", status: "doing", number: 1, projectId: "p", priority: null },
    "/column/p": [{ slug: "done", isFinal: true }],
  };

  // Holds the first walk at its first read until released, and counts walks.
  function slowKaneo() {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let walks = 0;
    const kaneo = apiOf(async (path) => {
      if (path.startsWith("/label/")) {
        walks += 1;
        if (walks === 1) await gate;
      }
      return answers[path];
    });
    return { kaneo, release, walks: () => walks };
  }

  async function newsDuringFirstWalk(at: Date) {
    const slow = slowKaneo();
    const event = {
      seq: 1,
      at: at.toISOString(),
      kind: "status",
      taskId: "e1",
      projectId: "p",
      from: "todo",
      to: "doing",
      title: null,
    };
    installHost({
      kaneo: slow.kaneo,
      plugin: apiOf(async () => ({ seq: 1, reset: true, events: [event], degraded: false })),
    });
    render(createElement(GoalsBoard, { workspaceId: "w" }), { wrapper: withQueries(() => undefined) });
    // The activity answers while the walk waits on its first read.
    await act(async () => undefined);
    await act(async () => slow.release());
    await screen.findByRole("button", { name: "Ship the Now view" });
    return slow;
  }

  it("rereads once the tree lands when the news came after the walk started", async () => {
    const slow = await newsDuringFirstWalk(new Date(Date.now() + 1000));
    await waitFor(() => expect(slow.walks()).toBe(2));
  });

  it("leaves the tree alone when the news is older than the walk", async () => {
    const slow = await newsDuringFirstWalk(new Date(Date.now() - 60_000));
    await act(async () => undefined);
    expect(slow.walks()).toBe(1);
  });
});

describe("the agents strip", () => {
  const shipping = goal(card("e1", "Ship the Now view", "doing"), [card("c2", "Draw the tracks", "doing")]);
  const notFound = Object.assign(new Error("Not found"), { status: 404 });
  const outage = Object.assign(new Error("Bad gateway"), { status: 502 });
  const presence = "/plugins/agents/workspaces/w/presence";
  const onTracks = {
    agent: "build-bot",
    state: "working",
    heartbeatAt: new Date().toISOString(),
    card: { ticket: "HL-2", taskId: "c2", projectId: "p", title: "Draw the tracks" },
    parent: { ticket: "HL-1", taskId: "e1", projectId: "p", title: "Ship the Now view" },
    spawnedBy: null,
    updatedAt: new Date().toISOString(),
  };
  const answering =
    (...agents: object[]) =>
    async (path: string) => {
      if (path !== presence) throw notFound;
      return { agents, timeoutMs: 180000 };
    };
  const on = () => ({ showAgents: true });

  afterEach(() => vi.useRealTimers());

  const strip = () => screen.queryByRole("region", { name: "Agents" });
  // The whole Now view, strip and markers included.
  const nowView = () => document.querySelector(".kpg-now")?.outerHTML;
  // A page that never asks for agents, to compare against.
  async function withoutAgents(): Promise<string | undefined> {
    vi.useFakeTimers();
    await page(data([shipping]));
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    const html = nowView();
    expect(html).toContain("Draw the tracks");
    cleanup();
    vi.useRealTimers();
    return html;
  }

  it("is off by default: the presence route is never asked, and nothing shows", async () => {
    vi.useFakeTimers();
    const asked: string[] = [];
    await page(data([shipping]), {
      kaneo: async (path) => {
        asked.push(path);
        return answering(onTracks)(path);
      },
    });
    await act(async () => vi.advanceTimersByTimeAsync(70_000));
    expect(asked).toEqual([]);
    expect(strip()).toBeNull();
    expect(document.querySelector(".kpg-held, [data-held]")).toBeNull();
  });

  it("turned on without a plugin answering, draws the page as when off, and asks once a minute", async () => {
    const off = await withoutAgents();
    vi.useFakeTimers();
    const asked: string[] = [];
    await page(data([shipping]), {
      settings: on(),
      kaneo: async (path) => {
        asked.push(path);
        throw notFound;
      },
    });
    expect(strip()).toBeNull();
    expect(screen.getByRole("complementary", { name: "Activity" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Live");

    // Activity keeps its pace; the missing route is not asked again for a minute.
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(asked).toEqual([presence]);
    await act(async () => vi.advanceTimersByTimeAsync(45_000));
    expect(asked).toEqual([presence, presence]);
    expect(nowView()).toBe(off);
  });

  it("draws the page as when off when the route answers nothing a reader can use", async () => {
    const off = await withoutAgents();
    vi.useFakeTimers();
    await page(data([shipping]), { settings: on(), kaneo: async () => "<!doctype html>" });
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(strip()).toBeNull();
    expect(nowView()).toBe(off);
  });

  it("lists the live agents by goal and marks the card each holds, its state in words", async () => {
    await page(data([shipping]), {
      settings: on(),
      kaneo: answering(onTracks, { ...onTracks, agent: "idle-one", card: null, parent: null }),
    });
    expect(strip()?.textContent).toContain("2 live");
    const group = screen.getByRole("group", { name: "HL-1 Ship the Now view" });
    expect(group.textContent).toContain("build-bot");
    expect(screen.getByRole("group", { name: "Holding no card" }).textContent).toContain("idle-one");
    // The agent's row opens its card, by keyboard too.
    expect(screen.getByRole("button", { name: /build-bot.*HL-2 Draw the tracks/ })).toBeTruthy();
    expect(screen.getByRole("img", { name: "In progress" })).toBeTruthy();

    const token = document.querySelector('.kpg-tok[data-id="c2"]');
    expect(token?.hasAttribute("data-held")).toBe(true);
    expect(token?.getAttribute("aria-label")).toBe("HL-2 Draw the tracks, held by build-bot (working)");
  });

  it("shows the strip once turned on, and hides it, and stops asking, once turned off", async () => {
    vi.useFakeTimers();
    const settings: HostSettings = {};
    const asked: string[] = [];
    const { rerender } = await page(data([shipping]), {
      settings,
      kaneo: async (path) => {
        asked.push(path);
        return answering(onTracks)(path);
      },
    });
    expect(strip()).toBeNull();

    settings.showAgents = true;
    rerender();
    await act(async () => vi.advanceTimersByTimeAsync(4_000));
    expect(strip()?.textContent).toContain("1 live");
    expect(document.querySelector('.kpg-tok[data-id="c2"]')?.hasAttribute("data-held")).toBe(true);

    settings.showAgents = false;
    rerender();
    expect(strip()).toBeNull();
    const before = asked.length;
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(asked.length).toBe(before);
    expect(strip()).toBeNull();
    expect(document.querySelector(".kpg-held, [data-held]")).toBeNull();
  });

  it("keeps the last list, marked as not followed, when the route fails after answering", async () => {
    vi.useFakeTimers();
    let up = true;
    await page(data([shipping]), {
      settings: on(),
      kaneo: async (path) => {
        if (!up) throw outage;
        return answering(onTracks)(path);
      },
    });
    expect(strip()?.textContent).toContain("1 live");
    up = false;
    await act(async () => vi.advanceTimersByTimeAsync(4_000));
    expect(strip()?.textContent).toContain("Not followed right now");
    expect(strip()?.textContent).toContain("build-bot");
  });

  it.each([
    ["hangs", () => new Promise<never>(() => undefined)],
    ["fails", async () => Promise.reject(outage)],
  ])("keeps the activity log at its pace while the presence read %s", async (_, presenceRead) => {
    vi.useFakeTimers();
    let activityReads = 0;
    await page(data([shipping]), {
      settings: on(),
      activity: async () => {
        activityReads += 1;
        return quiet;
      },
      kaneo: presenceRead,
    });
    const first = activityReads;
    await act(async () => vi.advanceTimersByTimeAsync(16_000));
    expect(activityReads - first).toBe(4);
    expect(screen.getByRole("status").textContent).toContain("Live");
  });

  it("stops asking a read that never answers after a while, and says so", async () => {
    vi.useFakeTimers();
    let hang = false;
    await page(data([shipping]), {
      settings: on(),
      kaneo: async (path) => (hang ? new Promise<never>(() => undefined) : answering(onTracks)(path)),
    });
    hang = true;
    await act(async () => vi.advanceTimersByTimeAsync(4_000));
    expect(strip()?.textContent).not.toContain("Not followed right now");
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(strip()?.textContent).toContain("Not followed right now");
  });

  // Sessions that name no role all report their workspace's name.
  it("keeps sessions that share a name apart, and the ticker to its size, newest first", async () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, "error");
    let reads = 0;
    const session = (id: string, state: string) => ({
      ...onTracks,
      agent: "claude-homelab",
      session: id,
      state,
      card: null,
      parent: null,
      updatedAt: new Date().toISOString(),
    });
    await page(data([shipping]), {
      settings: on(),
      kaneo: async (path) => {
        reads += 1;
        const flip = reads % 2 === 0;
        return answering(
          session("s1", flip ? "working" : "waiting"),
          session("s2", flip ? "waiting" : "working"),
        )(path);
      },
    });
    for (let i = 0; i < 2 * TICKER_SIZE; i += 1) await act(async () => vi.advanceTimersByTimeAsync(4_000));

    expect(document.querySelectorAll(".kpg-crew-row")).toHaveLength(2);
    const log = screen.getByRole("log", { name: "Agent events" });
    const times = [...log.querySelectorAll("time")].map((t) => t.getAttribute("dateTime") ?? "");
    expect(times).toHaveLength(TICKER_SIZE);
    expect(times).toEqual([...times].sort().reverse());
    // React's own word for what drew the live ticker out of order.
    expect(errors.mock.calls.filter(([message]) => String(message).includes("same key"))).toEqual([]);
    errors.mockRestore();
  });

  // A screen-reader-only text is taken out of the flow at the end of a line
  // that may run far past its box: anchored anywhere above that box, it
  // widens the page, which then scrolls sideways.
  it("keeps the words only a screen reader hears inside the line they end", async () => {
    const style = document.createElement("style");
    style.textContent = readFileSync(fileURLToPath(import.meta.resolve("../web.css")), "utf8");
    document.head.appendChild(style);
    try {
      await page(data([shipping]), { settings: on(), kaneo: answering(onTracks) });
      const hidden = [...document.querySelectorAll<HTMLElement>(".kpg-sr")];
      expect(hidden.length).toBeGreaterThan(0);
      for (const el of hidden) {
        expect(getComputedStyle(el).position).toBe("absolute");
        // happy-dom answers "" for a position no rule sets: static.
        const placed = (box: HTMLElement) => !["", "static"].includes(getComputedStyle(box).position);
        let anchor = el.parentElement;
        while (anchor && !placed(anchor)) anchor = anchor.parentElement;
        // Its containing block clips it, and is the line itself.
        expect(anchor).toBe(el.parentElement);
        expect(getComputedStyle(anchor as HTMLElement).overflow).toBe("hidden");
      }
    } finally {
      style.remove();
    }
  });

  it("drops the outline on a goal when the agent pointed at leaves", async () => {
    vi.useFakeTimers();
    let agents: object[] = [onTracks];
    await page(data([shipping]), {
      settings: on(),
      kaneo: async (path) => answering(...agents)(path),
    });
    const row = () => screen.getByRole("button", { name: /^build-bot/ });
    fireEvent.mouseEnter(row());
    const track = () => document.querySelector(".kpg-track");
    expect(track()?.hasAttribute("data-lit")).toBe(true);

    agents = [];
    await act(async () => vi.advanceTimersByTimeAsync(4_000));
    expect(track()?.hasAttribute("data-lit")).toBe(false);
    // Back again, nobody pointing at it: no outline.
    agents = [onTracks];
    await act(async () => vi.advanceTimersByTimeAsync(4_000));
    expect(row()).toBeTruthy();
    expect(track()?.hasAttribute("data-lit")).toBe(false);
  });
});
