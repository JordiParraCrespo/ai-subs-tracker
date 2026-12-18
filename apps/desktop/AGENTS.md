# @flama/desktop — Agent Instructions

> Read the root [`AGENTS.md`](../../AGENTS.md) first, and this app's
> [`README.md`](./README.md) for the module map, the bridge and the commands.

## Shape

- Electron **main + preload only**. The screens are the web app's build; no
  React, no UI code here. A screen that needs something local asks for it
  through the bridge.
- The contract is `@flama/shared/desktop` (`DesktopBridge`,
  `DESKTOP_CHANNELS`). Changing it is a change to `packages/shared` and to the
  screens in the same diff; a new channel needs a handler in `ipc.ts`, a parser
  in `ipc-validation.ts`, the preload method, and a test.
- Bundled by `scripts/build.mjs` (esbuild, CJS, `electron` external, workspace
  packages from their `flama-source` export). Everything is a devDependency:
  the packaged app ships `dist/` and nothing from `node_modules`.
- One module per job in `src/main/`; anything with a side effect (fs, clock,
  fetch, spawn, timers, `safeStorage`) is injected or isolated so the rule is
  tested in `src/main/__tests__/*.spec.ts`. Only `index.ts`, `window.ts` and
  `tray.ts` import `electron` in main.

## Rules that are not negotiable

- **Never send a provider credential** anywhere but the provider that issued
  it, and never refresh one yourself. The sync carries identity, plan, windows
  and token counts. Renewal is the vendor's own CLI, never ResetOwl: for a
  Claude login read as `auth_stale` (lapsed but renewable), `renew-login.ts`
  runs `claude auth status` (stdin closed, timed out, one at a time per
  folder, backed off after a failure); Codex's usage is read through
  `codex app-server` (`packages/usage-providers/src/codex/app-server.ts`),
  which refreshes its own token to answer. Every CLI ResetOwl starts gets the
  login shell's PATH and an environment with the inherited login selectors,
  tokens and Claude session identity removed (`cleanCliEnv`). ResetOwl still
  never calls `oauth/token` or writes a credential file.
- **User agents.** ResetOwl's own calls (its API) send
  `resetowl-desktop/<version> (<platform>)`. Usage requests to the vendors go
  through Electron's `net.fetch` with the client headers Orca sends — the
  owner's decision, see the root `AGENTS.md`.
- **Never log the API token.** It lives in `token-store.ts`, encrypted with
  `safeStorage`, memory-only when that is unavailable.
- **A usage reader key** (`usage-readers.ts`) is kept only when `safeStorage`
  can encrypt it and only after one reading worked; it goes only to its
  vendor, never to the API, the screens or a log, and is deleted when the
  reader is turned off or the API says the account is gone. A CLI reader
  (Google AI through `agy usage --json`) keeps no key at all; `agy` holds one
  login per machine, so `connect` refuses a second account of that provider.
- **The default login's pointer is an empty file.** Writing `~/.claude` there
  would set `CLAUDE_CONFIG_DIR` and change the macOS Keychain item.
- **Opt-in and reversible**: the rc file is touched only by `shell.install()`
  and only between the markers; `settings.json` only when it has no
  `statusLine`, and the line is removed only when it is ours. Never replace
  someone else's configuration.
- **Social sign-in runs in the system browser**, never in the window (the
  provider refuses embedded browsers, and the window may not leave its
  origin). `browser-sign-in.ts` listens on `127.0.0.1` for one attempt, takes
  only the answer carrying its nonce, and hands the screens a single-use
  token; the session token never travels in a URL.
- The window: `contextIsolation`, `sandbox`, no `nodeIntegration`, no
  `window.open`, no navigation off the renderer origin (http(s) opens in the
  browser). IPC answers only the app's window on the renderer origin.
- Every IPC argument is parsed before use; a folder from the renderer must be
  one the collector found before anything is written into it.

## Before handing back

```bash
pnpm --filter @flama/desktop typecheck
pnpm --filter @flama/desktop test
pnpm --filter @flama/desktop build
pnpm exec biome check apps/desktop
# flama:begin web
pnpm --filter @flama/web build && xvfb-run -a pnpm --filter @flama/desktop exec electron . --no-sandbox --smoke
# flama:end web
```

Rules this app follows: [`provider-integrations.md`](../../.agents/rules/provider-integrations.md)
(an honest client name; credentials stay where they live) and
[`integrations.md`](../../.agents/rules/integrations.md) (back off when a
provider rate-limits). The screens it hosts follow
[`frontend-architecture.md`](../../.agents/rules/frontend-architecture.md).
