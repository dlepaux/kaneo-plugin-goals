// @vitest-environment happy-dom
// The page as a reader meets it: what it says, where focus goes, what a
// screen reader is told.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CardSummary, GoalNode } from "../tree/goal-tree.js";
import type { GoalsData } from "../tree/load-goals.js";
import { GoalsBoard } from "./goals-board.js";
import { apiOf, installHost, withQueries } from "./test-host.js";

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
  // Kaneo's API: only the Agents plugin's presence route is read once the tree is in.
  kaneo?: (path: string) => Promise<unknown>;
  projectId?: string;
};

// Renders the workspace page over a tree already read, so no walk runs.
async function page(tree: GoalsData, { activity = async () => quiet, kaneo, projectId }: PageOptions = {}) {
  installHost({ plugin: apiOf(activity), kaneo: kaneo ? apiOf(kaneo) : undefined });
  const wrapper = withQueries((client) => client.setQueryData(["kaneo-plugin-goals", "tree", "w"], tree));
  render(createElement(GoalsBoard, { workspaceId: "w", projectId }), { wrapper });
  // Lets the first activity read land.
  await act(async () => undefined);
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

  afterEach(() => vi.useRealTimers());

  // What the page draws, without what only the strip adds.
  const nowView = () => document.querySelector(".kpg-now")?.outerHTML;

  it("stays hidden without the Agents plugin, the page as it is without it, and asks once a minute", async () => {
    vi.useFakeTimers();
    const asked: string[] = [];
    await page(data([shipping]), {
      kaneo: async (path) => {
        asked.push(path);
        throw notFound;
      },
    });
    const without = nowView();
    expect(screen.queryByRole("region", { name: "Agents" })).toBeNull();
    expect(document.querySelector(".kpg-held, [data-held]")).toBeNull();
    expect(screen.getByRole("complementary", { name: "Activity" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Live");

    // Activity keeps its pace; the missing route is not asked again for a minute.
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(asked).toEqual([presence]);
    await act(async () => vi.advanceTimersByTimeAsync(45_000));
    expect(asked).toEqual([presence, presence]);
    expect(nowView()).toBe(without);
  });

  it("draws the same page when the route answers nothing a reader can use", async () => {
    await page(data([shipping]), { kaneo: async () => "<!doctype html>" });
    expect(screen.queryByRole("region", { name: "Agents" })).toBeNull();
    expect(document.querySelector(".kpg-held, [data-held]")).toBeNull();
  });

  it("lists the live agents by goal and marks the card each holds", async () => {
    await page(data([shipping]), {
      kaneo: async (path) => {
        if (path !== presence) throw notFound;
        return { agents: [onTracks, { ...onTracks, agent: "idle-one", card: null, parent: null }], timeoutMs: 180000 };
      },
    });
    const strip = screen.getByRole("region", { name: "Agents" });
    expect(strip.textContent).toContain("2 live");
    const group = screen.getByRole("group", { name: "HL-1 Ship the Now view" });
    expect(group.textContent).toContain("build-bot");
    expect(screen.getByRole("group", { name: "Holding no card" }).textContent).toContain("idle-one");
    // The agent's row opens its card, by keyboard too.
    expect(screen.getByRole("button", { name: /build-bot.*HL-2 Draw the tracks/ })).toBeTruthy();
    expect(screen.getByRole("img", { name: "In progress" })).toBeTruthy();

    const token = document.querySelector('.kpg-tok[data-id="c2"]');
    expect(token?.hasAttribute("data-held")).toBe(true);
    expect(token?.getAttribute("aria-label")).toBe("HL-2 Draw the tracks, held by build-bot");
  });
});
