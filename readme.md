# kaneo-plugin-goals

[![CI](https://github.com/dlepaux/kaneo-plugin-goals/actions/workflows/ci.yml/badge.svg)](https://github.com/dlepaux/kaneo-plugin-goals/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/dlepaux/kaneo-plugin-goals)](https://github.com/dlepaux/kaneo-plugin-goals/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](license.md)

A Goals page for [Kaneo](https://github.com/usekaneo/kaneo): your epics, the cards that serve them and their subtasks, across every board of a workspace, in one place.

- **Now** shows what is moving: the goals in a sprint or with a card in progress, each with its cards Not started, In progress and Done, then every other open goal under Up next. Cards move as they change.
- **All** shows every goal as a tree, with its progress.
- Focus on one board to see the goals it serves, including epics on other boards that one of its cards works toward. Each board also gets a Goals tab, already focused on it.
- Done work can be hidden. The page remembers your view, focus and filter per workspace.

## How it reads your boards

- An **epic** is any card with the label `epic`.
- A card **serves** an epic when it is linked to it as a subtask (the epic is the parent). Subtasks of those cards show one level further down.
- A card is **in progress** when its column's slug is `doing`, `in-progress` or `review`.
- **Sprints** are optional. If the workspace has a board with the slug `SPR`, holding one card per sprint, a card linked `related` to an open sprint card puts its epic in that sprint, and the epic shows the sprint as a chip.

## Live updates

The plugin's server part records the card changes Kaneo reports (created, status, title, moved, deleted) in a short activity log per workspace, kept in Kaneo's plugin storage. The page reads that log and rereads the goal tree when a card it shows changes. Kaneo does not report links or labels yet, so a newly linked card or a new epic shows at the next reread, every two minutes, or when the tab regains focus.

## Agents at work (optional)

Goals can show live agents if a compatible presence plugin is installed and the setting is on. A workspace admin turns on **Show agents at work** in the plugin's settings (**Settings → Workspace → Plugins**). It is off by default, and while it is off Goals reads nothing for it and the page is unchanged.

When it is on, Now shows a strip beside the goals: each agent under the goal it works on, with its last heartbeat and where its card stands, a short ticker of what changed while the page is open, and a marker on each card an agent holds. The page reads the agents from `GET /api/plugins/agents/workspaces/<workspaceId>/presence`, which answers `{ "agents": [...] }`, each with `agent`, `state` (`working`, `reviewing` or `waiting`), `card` and `updatedAt`. If no plugin answers that route, nothing shows, and the page asks again once a minute.

## Requirements

Kaneo with its plugin system. No release includes it yet (v2.50.0 does not), so you need a nightly image from the end of November 2026 or later. This plugin is built and tested against `ghcr.io/usekaneo/kaneo:nightly-f739802`.

## Install

The plugin is on npm as [`kaneo-plugin-goals`](https://www.npmjs.com/package/kaneo-plugin-goals), and each [release](https://github.com/dlepaux/kaneo-plugin-goals/releases) also ships a Kaneo image with it inside.

### Into your Kaneo folder

In the folder Kaneo reads at `/kaneo` (see Kaneo's [plugin guide](https://kaneo.app/docs/core/plugins)), let Kaneo's CLI add it, with the image tag you deploy:

```sh
docker run --rm -it -v "$PWD:/kaneo" --user "$(id -u):$(id -g)" \
  ghcr.io/usekaneo/kaneo:<version> kaneo plugin add kaneo-plugin-goals
```

It picks the newest release that supports your Kaneo and adds it to your config. The plugin is not in Kaneo's plugin catalog yet, so the command asks before installing it.

Or by hand:

```sh
npm install --save-exact --ignore-scripts kaneo-plugin-goals
```

```js
// kaneo.config.mjs. A plain object: `defineConfig` from @kaneo/config only returns its argument.
import goals from "kaneo-plugin-goals";

export default {
  plugins: [goals()],
};
```

### As a ready-made Kaneo image

`ghcr.io/dlepaux/kaneo-plugin-goals:X.Y.Z` is Kaneo's own image with the plugin installed: use it in place of `ghcr.io/usekaneo/kaneo`. The image's description names the Kaneo it is built on, and [`Dockerfile`](Dockerfile) pins it. Pin the image by digest: Kaneo's database migrations cannot be rolled back, so a new plugin release can also mean a newer Kaneo.

Either way, restart Kaneo, then a workspace admin enables Goals in **Settings → Workspace → Plugins**.

## Releases

Versions follow [semantic versioning](https://semver.org) and are cut automatically from [Conventional Commits](https://www.conventionalcommits.org) on `main`. What changed is in [changelog.md](changelog.md) and on each release. Each release reaches npm with [provenance](https://docs.npmjs.com/generating-provenance-statements), which ties the package to the commit and the CI run that built it.

## Development

```sh
npm ci
npm test               # Vitest
npm run typecheck
npm run lint           # oxlint
npm run format:check   # Prettier
```

[contributing.md](contributing.md) has the rest. `scripts/seed-local.mjs` fills a local Kaneo dev instance with three boards and a few goals to look at. It refuses any API that is not on localhost.

`@kaneo/plugin-sdk` is not on npm yet either: `vendor/` holds a build of it from Kaneo's repository (MIT).

## License

[MIT](license.md)
