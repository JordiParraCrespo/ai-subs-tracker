# ResetOwl

Use up the AI coding plans you pay for.

ResetOwl is a desktop app for people who run several personal **Claude Code**,
**Codex** and **Grok Build** subscriptions, and can track a **GLM Coding Plan** (Z.AI or BigModel) and a **Google AI** plan
(Plus, Pro, Ultra) beside them. It finds the logins on your computer, shows how
much of each plan's 5-hour and weekly allowance is left, and tells you which
account to use next so nothing you paid for expires unused ("tokenmaxxing").
It also prices your usage at API rates, so you can see what each plan is worth.

The screens follow the designs in [`designs/`](designs/).

| Screen | What it answers |
| --- | --- |
| **Overview** | What the plans cost a month, their value at API prices, how much allowance expired unused in the last month, what needs attention and which weeks reset next |
| **Subscriptions** | Every login with its session and weekly usage, plan and price, and which one your terminals use |
| **People** | The identities (emails) holding the plans, which plans sat idle this week, and what each costs |
| **Tokenmaxx** | The account to use next (the most headroom per hour before its reset), and the queue against an even pace through the week |
| **Usage & tokens** | Tokens by day, account and model, and what the same usage would cost on the API |
| **Renewals** | A month calendar of when each plan bills, and the next 30 days (Codex logins report their billing day; for the rest it is yours to set, and yours always wins) |
| **Settings** | The terminal integration and the opt-in live feed from Claude Code |

## How it works

```
 your computer                                          ResetOwl API
┌───────────────────────────────────────────────┐     ┌──────────────────┐
│ apps/desktop (Electron)                       │     │ apps/api         │
│  main: collector ── @flama/usage-providers ───┼──┐  │ /v1/accounts/*   │
│        reads ~/.claude*, ~/.codex, Keychain   │  │  │ provider_account │
│        tray: "use next"                       │  └─▶│ usage_snapshot   │
│  renderer: apps/web build on app://resetowl   │────▶│ token_usage_daily│
└───────────────────────────────────────────────┘     └──────────────────┘
```

- **Plans and limits.** For each login the collector reads the plan and asks
  the provider for its limit windows, the way the open-source Orca app does:
  Claude Code's OAuth usage endpoint; Codex's own CLI (`codex app-server`,
  which renews the login as it answers), falling back to its ChatGPT usage
  endpoint and then to the rate limits Codex writes in its session logs; and
  the usage pool from Grok Build's billing view (`~/.grok/auth.json`,
  `cli-chat-proxy.grok.com`). The requests carry the client headers Orca
  sends. Every 10 minutes, with back-off, and a 15-minute pause after a 429.
- **Tokens.** Counted from the CLIs' own transcripts (`~/.claude/projects`,
  `~/.codex/sessions`), per model and day (Grok Build's session logs carry no
  token counts, so its logins report limits only), and priced with
  `packages/shared/src/subscriptions/model-prices.ts`.
- **Plans** are data in `packages/shared/src/subscriptions/plans.ts`, with the
  names providers used before (Max 20x is now **Ultra**). You can override an
  account's plan and price in the app.
- **Switching is a toggle.** Marking an account "in use" writes
  `~/.resetowl/active/<provider>`. The opt-in shell snippet makes `claude`,
  `codex` and `grok` in your terminal follow it. **Add subscription** signs a new login into its
  own folder with the provider's CLI (`claude auth login`, `codex login --device-auth`, `grok login --device-auth`).

- **GLM Coding Plans (Z.AI, and BigModel in mainland China) are tracked by
  hand.** Neither vendor documents a usage API (Z.AI's usage page is
  z.ai/manage-apikey/coding-plan/personal/usage) and the plan is an API key used inside other
  tools, so there is no login for the collector to find. **Add subscription →
  Z.AI / BigModel** records the plan (Lite, Pro, Max), what you pay and the
  billing day, in the desktop app or a browser. **Record** stores the 5-hour
  and weekly percentages you copy from the vendor's page, which the screens
  and Tokenmaxx read like any other reading. Only Z.AI Lite's price is
  published (docs.z.ai/devpack/overview), so the other tiers carry the price
  you enter, in US dollars. A GLM plan is never switched to from a terminal.
- **Reading GLM usage automatically is opt-in, and unofficial.** In the
  desktop app, **Automatic reading → Turn on** takes your Coding Plan key and
  reads the plan's 5-hour, weekly and monthly MCP limits, with their real
  reset times, from `/api/monitor/usage/quota/limit` on `api.z.ai` or
  `open.bigmodel.cn`: the endpoint the vendor's own usage plugin calls, which
  is not in its documentation and may change. The key is encrypted with your
  OS keystore, sent only to that vendor, and deleted when you turn the reader
  off or remove the subscription. Readings say they came from an unofficial
  endpoint and lapse like hand-typed ones when they stop arriving; recording
  by hand stays the fallback.
- **Google AI plans (Plus, Pro, Ultra 5x, Ultra 20x) are tracked by hand.**
  Their coding agent is Antigravity CLI (`agy`), which replaced Gemini CLI
  for these plans on 2026-06-18. It keeps its login in the OS keyring, and
  Google documents no usage API, so **Add subscription → Google AI** records
  the plan at its list price (gemini.google/subscriptions) and **Record**
  stores the 5-hour and weekly percentages, as for a GLM plan. Plus has only
  a weekly limit. In the desktop app, **Automatic reading → Turn on** reads
  them instead from `agy usage --json` (Antigravity CLI 1.5.22 or later,
  signed in on that computer): no key, the login stays Antigravity's, and the
  Gemini models' pool drives the ranking (the Claude and GPT pool is kept
  beside it). `agy` holds one login per computer, so one Google AI
  subscription per computer reads from it.

**What it never does:** refresh a provider's token itself, send a provider
credential (or a GLM key you paste) anywhere but that provider, or replace a
status line you already have. When a Claude login's short-lived access token
has lapsed but can still be renewed, ResetOwl lets Claude Code's own CLI renew
it (so an account nobody runs Claude in no longer stalls at "sign in again"),
and keeps showing the last reading meanwhile — the token is refreshed by the
vendor's CLI, never by ResetOwl. Only identity, limit percentages, reset times
and token counts reach the API.

## Repository

Built on the [Flama](https://github.com/JordiParraCrespo/flama-ai) boilerplate
(Turborepo + pnpm). The conventions are in [`AGENTS.md`](AGENTS.md).

| Path | What it is |
| --- | --- |
| `apps/desktop` | Electron shell: hosts the web build, collector, tray, token store, shell integration, live feed |
| `apps/web` | The screens (Vite + TanStack Router). One build serves the desktop app and, later, the web |
| `apps/site` | The website (Astro): the home page and SEO guides on Claude Code and Codex plans, limits and prices, in English and Spanish |
| `apps/api` | NestJS API (Domain-Driven Hexagon): auth, and the `accounts` module |
| `packages/usage-providers` | One `CodingAgentProvider` interface; Claude Code, Codex and Grok Build readers; the opt-in Z.AI / BigModel quota reader |
| `packages/shared` | Wire contracts (`schemas/accounts`), plan catalog, model prices, Tokenmaxx ranking, desktop bridge types |
| `packages/frontend/*` | Kernel, the consumer product package (accounts, profile), web kit, design system |
| `packages/backend/*` | The API's toolkit |
| `e2e` | Playwright suites for the API and the screens |
| `designs` | The Claude Design export the screens are built from |

Adding a provider (Grok and others) means a folder in
`packages/usage-providers`, its id in `LOCAL_PROVIDER_IDS`, and its plans in
`plans.ts`. A provider with no login on the machine and no documented usage
API (Z.AI, BigModel, Google AI) goes in `MANUAL_PROVIDER_IDS` instead, with no folder:
it is added in the app and its usage recorded by hand, or read by an opt-in
unofficial reader where `UNOFFICIAL_USAGE_READERS` lists one, or through the
vendor's CLI where `CLI_USAGE_READERS` does.

## Quick start

```bash
pnpm install
cp .env.example .env            # one .env at the repo root
pnpm docker:dev                 # Postgres + Redis
pnpm --filter @flama/api migration:run
pnpm exec turbo run dev --filter=@flama/api --filter=@flama/web
pnpm desktop:dev                # Electron over the web dev server
```

To run the desktop app on the bundled screens, or to package it:

```bash
pnpm --filter @flama/web build
pnpm --filter @flama/desktop build
pnpm --filter @flama/desktop start      # app://resetowl over the built screens
pnpm --filter @flama/desktop package    # dmg/zip, nsis, AppImage in apps/desktop/release
```

| Service | URL |
| --- | --- |
| Web | http://localhost:3000 |
| API | http://localhost:3001 |
| Landing page | http://localhost:3002 (`pnpm --filter @flama/site dev`) |
| API docs (Swagger) | http://localhost:3001/api/docs |

## Scripts

```bash
pnpm build                # Build everything
pnpm test                 # Unit tests
pnpm test:e2e             # Playwright suites (API and web running)
pnpm arch                 # Architecture boundaries
pnpm check:structure      # Frontend layout contract
pnpm ci:local             # Pull request CI's checks over what this branch changes
pnpm generate:api-client  # Regenerate the typed client after an API change
pnpm starter:check        # Feature markers (the Flama starter's pruning stays available)
```

## License

MIT
