# Contributing

Thanks for helping with kaneo-plugin-goals.

## Getting started

```bash
git clone https://github.com/YOUR_USERNAME/kaneo-plugin-goals.git
cd kaneo-plugin-goals
npm ci
npm test
```

You need Node.js 24. The tests run Kaneo as a fake host, so you need no Kaneo instance to run them.
`@kaneo/plugin-sdk` is not on npm yet: `vendor/` holds a build of it from Kaneo's repository.

To see the page in a real Kaneo, run a local Kaneo with the plugin installed (see the readme) and fill
it with `scripts/seed-local.mjs`.

Before opening a pull request, run what CI runs:

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
```

CI also builds the Kaneo image with the plugin inside and runs Kaneo's `kaneo plugin check` against
it.

## Reporting issues

Search the [existing issues](https://github.com/dlepaux/kaneo-plugin-goals/issues) first. One bug per
issue, with what you did, what you expected, what happened, and your plugin and Kaneo versions.

**A security problem is not an issue:** report it privately, as [security.md](security.md) explains.

## Pull requests

- Target `main`, one change per pull request.
- Add a test for a new feature or a bug fix. No test may reach a real Kaneo.
- Every sentence the page shows comes from `src/web/translations.ts`.
- Commit messages and pull request titles follow
  [Conventional Commits](https://www.conventionalcommits.org) (`feat:`, `fix:`, `docs:`…): releases
  and the changelog are generated from them.

## Releasing

Merging to `main` is the release: CI cuts the version from the commit messages, tags it, publishes the
GitHub release, the image and the npm package. npm takes CI's OIDC token through
[trusted publishing](https://docs.npmjs.com/trusted-publishers), with the publisher set to this
repository, the workflow `ci.yml` and the environment `npm`. No npm token is stored anywhere.

npm can set up trusted publishing only on a package that already exists, and a new setup lapses
unless a publish goes through it within 2 days. So the package's first version on npm was a throwaway
`0.0.0`, published and deprecated by hand. Then "Run workflow" on `main` published the latest
release, as it does for any release npm missed.

## Code of conduct

This project follows the [code of conduct](code-of-conduct.md).
