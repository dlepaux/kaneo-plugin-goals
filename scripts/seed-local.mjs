#!/usr/bin/env node
// Seeds a LOCAL Kaneo dev instance with a goal tree to look at: three boards,
// epics on each, one task that serves an epic from another board, a finished
// epic and one with nothing linked yet. Development only: it refuses any API
// that is not on localhost, and it is not part of the published package.
//
//   KANEO_DEV_EMAIL=... KANEO_DEV_PASSWORD=... node scripts/seed-local.mjs
//
// It signs up the user (or signs in when it exists), makes a "Lab" workspace,
// and writes the boards. Run it once on an empty database.

const API = process.env.KANEO_DEV_API ?? "http://localhost:1337/api";
const ORIGIN = process.env.KANEO_DEV_ORIGIN ?? "http://localhost:5173";
const EMAIL = process.env.KANEO_DEV_EMAIL;
const PASSWORD = process.env.KANEO_DEV_PASSWORD;

if (!EMAIL || !PASSWORD) throw new Error("set KANEO_DEV_EMAIL and KANEO_DEV_PASSWORD");
if (!["localhost", "127.0.0.1"].includes(new URL(API).hostname)) {
  throw new Error(`refusing to seed a non-local API: ${API}`);
}

let cookie = "";

async function call(method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { "content-type": "application/json", origin: ORIGIN, cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookies = response.headers.getSetCookie();
  if (setCookies.length > 0) {
    cookie = setCookies.map((c) => c.split(";")[0]).join("; ");
  }
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function signIn() {
  try {
    await call("POST", "/auth/sign-up/email", { email: EMAIL, password: PASSWORD, name: "Dev" });
  } catch (error) {
    if (!String(error.message).includes("→ 422")) throw error;
    await call("POST", "/auth/sign-in/email", { email: EMAIL, password: PASSWORD });
  }
}

async function workspace() {
  const existing = await call("GET", "/workspace");
  const list = Array.isArray(existing) ? existing : (existing?.data ?? []);
  const lab = list.find((w) => w.slug === "lab");
  if (lab) return lab.id;
  const created = await call("POST", "/auth/organization/create", { name: "Lab", slug: "lab" });
  return created.id;
}

// Each board: slug, name, then cards. A card is [key, title, status, epic?].
const boards = [
  {
    slug: "WEB",
    name: "Web",
    cards: [
      ["webEpicCheckout", "Checkout in one page, no account needed", "in-progress", true],
      ["webGuest", "Guest checkout", "in-progress"],
      ["webGuestForm", "Address form without sign-up", "done"],
      ["webGuestPay", "Card payment for guests", "in-progress"],
      ["webGuestMail", "Order confirmation by email", "to-do"],
      ["webOldFlow", "Retire the three-step checkout", "to-do"],
      ["webEpicA11y", "Every page passes an accessibility audit", "done", true],
      ["webContrast", "Contrast fixes on the product pages", "done"],
      ["webKeyboard", "Keyboard navigation in the menu", "done"],
      ["webEpicSearch", "Search that understands typos", "to-do", true],
    ],
  },
  {
    slug: "APP",
    name: "Mobile",
    cards: [
      ["appEpicOffline", "The app works offline", "in-review", true],
      ["appSync", "Sync queue for changes made offline", "in-progress"],
      ["appSyncStore", "Local store for pending changes", "done"],
      ["appSyncReplay", "Replay the queue on reconnect", "in-progress"],
      ["appSyncConflict", "Resolve conflicting edits", "to-do"],
      ["appBanner", "Offline banner", "to-do"],
      ["appPay", "Guest checkout in the app's web view", "done"],
    ],
  },
  {
    slug: "OPS",
    name: "Platform",
    cards: [
      ["opsEpicCost", "Halve the hosting bill", "to-do", true],
      ["opsUsage", "Cost report per service", "to-do"],
      ["opsScale", "Scale the workers down at night", "to-do"],
    ],
  },
];

// [parent, child]: Kaneo stores a subtask link with the parent as source.
const subtasks = [
  ["webEpicCheckout", "webGuest"],
  ["webGuest", "webGuestForm"],
  ["webGuest", "webGuestPay"],
  ["webGuest", "webGuestMail"],
  ["webEpicCheckout", "webOldFlow"],
  ["webEpicCheckout", "appPay"],
  ["webEpicA11y", "webContrast"],
  ["webEpicA11y", "webKeyboard"],
  ["appEpicOffline", "appSync"],
  ["appSync", "appSyncStore"],
  ["appSync", "appSyncReplay"],
  ["appSync", "appSyncConflict"],
  ["appEpicOffline", "appBanner"],
  ["opsEpicCost", "opsUsage"],
  ["opsEpicCost", "opsScale"],
];

async function main() {
  await signIn();
  const workspaceId = await workspace();
  const ids = new Map();
  const epics = [];
  for (const board of boards) {
    const project = await call("POST", "/project", {
      name: board.name,
      slug: board.slug,
      icon: "Layout",
      workspaceId,
    });
    for (const [key, title, status, epic] of board.cards) {
      const task = await call("POST", `/task/${project.id}`, {
        title,
        description: "",
        priority: "no-priority",
        status,
      });
      ids.set(key, task.id);
      if (epic) epics.push(task.id);
    }
  }
  for (const taskId of epics) {
    await call("POST", "/label", { name: "epic", color: "#7c3aed", workspaceId, taskId });
  }
  for (const [parent, child] of subtasks) {
    await call("POST", "/task-relation", {
      sourceTaskId: ids.get(parent),
      targetTaskId: ids.get(child),
      relationType: "subtask",
    });
  }
  console.log(`seeded workspace ${workspaceId}: ${ids.size} cards, ${epics.length} epics, ${subtasks.length} links`);
}

await main();
