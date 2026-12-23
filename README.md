# Kairos - Know which AI to use right now

<h1 align="center"><img src="public/logo.webp" width="250" alt="Kairos Logo"></h1>

<p align="center">
  <a href="https://github.com/Medenor/kairos/actions/workflows/ci.yml"><img src="https://github.com/Medenor/kairos/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/Medenor/kairos/actions/workflows/security-audit.yml"><img src="https://github.com/Medenor/kairos/actions/workflows/security-audit.yml/badge.svg" alt="Security Audit"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL%20v3-blue.svg" alt="License: AGPL v3"></a>
  <img src="https://img.shields.io/badge/Node.js-26+-339933?logo=nodedotjs&logoColor=white" alt="Node.js 26+">
  <img src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black" alt="React 18">
  <img src="https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white" alt="Vite 8">
  <img src="https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white" alt="Docker">
</p>

Quota-aware routing across the AI providers you declare: subscriptions with percentage quotas and pay-as-you-go balances. A lightweight dashboard to track your quotas and get instant routing recommendations based on what you're about to do.

Latest stable release is [v0.2.0][release]. See the [changelog](CHANGELOG.md) for release history.

## Why

Managing AI subscriptions means juggling different quota types — weekly resets, 5h slots, monthly request caps, and pay-as-you-go balances across several providers. Without visibility, you default to your best tool for everything and hit limits at the wrong moment.

This tool tracks your quotas in one place and tells you which provider to use right now.

## Features

- Your own providers: no list is shipped, you declare each one (name, quotas, reset schedule, cost, fit per task) and can edit, duplicate, reorder or delete it
- Per-quota tracking with three explicit input modes, chosen per quota:
  - `consumed_pct` — how much you've used
  - `remaining_pct` — how much is left, matching a native UI that shows it that way
  - `currency` — numeric balance in $ or € with a low-balance level
- Task-based routing: select what you're doing, get a recommendation with its reasoning
- Per-provider reset schedule (weekly, monthly, custom days or none) and reset date tracking with automatic `days until reset` / `overdue` status, used by the recommendations
- Quota history shows the highest observed usage and its timestamp per reset cycle, or per Monday-start calendar week for providers without a schedule. Missing readings show as **No data** and a recorded zero shows as **0% used**. Existing weekly snapshots remain available, including those for removed providers.
- Works fully offline with state persisted in the browser
- On-demand quota import from local Codex sessions and Claude Code status-line captures in the [dedicated local dashboard](#optional-local-cli-quota-import)
- Optional shared backend for LAN-wide consistency across devices, one-click localStorage migration, backup and restore
- "Clear readings" to forget all quota values (your providers are kept)
- Dark mode support
- Idea queue: capture ideas with optional context and working folder, prioritise and archive them
- Surplus suggestions: flags a provider whose quota will expire unused at its reset, with the rules that led to the suggestion
- Reading age: a quota reading older than 12 h makes its provider ineligible for surplus until you update it or confirm it is still current
- Reset-cycle history: quota left at each reset and the part consumed by runs
- Weekly pace, opt-in per percentage quota on a provider that resets weekly: compares the latest reading with your usual usage at the same point in past weeks. It has no effect on recommendations or surplus suggestions
- Optional surplus runner (local CLI, shared mode only), see [Optional: surplus runner](#optional-surplus-runner)

## Providers

Kairos does not know any provider in advance. On a clean profile the dashboard is empty and invites you to add your first one. Typical examples: a weekly subscription with a weekly quota and a 5-hour slot, a monthly request cap, or a pay-as-you-go credit balance. See [Declaring your providers](#declaring-your-providers).

## Getting started

Requires Node.js 26 or newer.

```bash
git clone --branch v0.2.0 https://github.com/Medenor/kairos.git
cd kairos
npm ci
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). That's all you need: the shared backend is optional.

### Upgrading from the fixed-provider version

Open **Quotas** and select **Add provider** to declare your subscriptions and balances. Existing weekly snapshots, runs, and cycles remain available under their former provider names. If you use the surplus runner, run `npm run runner -- allow` on each runner device to authorize the providers you want to use.

### Optional local CLI quota import

On the machine running the CLI, create a JSON file that opts in each source path. Build Kairos and start the dedicated dashboard with that file.

```bash
npm run build
npm run quota-import:local -- --config ./quota-sources.json
```

Open the launch URL printed in your terminal. Keep using the same port, `4891` by default, to return to the same browser workspace. In **Quotas**, add a provider and use **Quota import settings** to link a source preset and map one or both windows to percentage quotas. Choose **Import quotas**, review the values and reset times, then save the readings you want to keep. Manual entry remains available on the dedicated, static and shared dashboards. [Source configuration and Claude Code setup](docs/DEPLOYMENT.md#local-cli-quota-import-optional)

### Optional: shared backend (LAN)

```bash
npm run backend:migrate
npm run backend:start      # http://localhost:8080  (needs the sqlite3 CLI)
# in another terminal
npm run dev
```

Or run the whole stack with Docker: `scripts/docker/run-shared.sh` (frontend `http://localhost:5273`, backend health `http://localhost:8888/health`).

If the shared backend becomes unreachable, **Settings** shows an offline status and explains that readings are saved in the browser.

> The shared backend is built for a trusted home network. Read [docs/SECURITY.md](docs/SECURITY.md) before exposing it.

### Optional: surplus runner

The dashboard works without the runner. Without it, surplus is suggestion-only: Kairos shows which provider has quota expiring at its reset and which waiting idea fits, and you launch the idea yourself.

The runner is an optional local CLI (`runner/`, Node built-ins only) that can start approved ideas with your subscription-signed-in `claude` or `codex` CLI when surplus conditions hold. It needs:

- Node.js 26 or newer
- Shared mode with a workspace (see the shared backend above). Automatic runs are unavailable in local-only mode
- `claude` and/or `codex` on `PATH`, signed in with your subscription. Preflight fails if `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `CODEX_API_KEY` is set, so runs cannot bill the API

The command surface is specified in [`specs/006-surplus-runner/contracts/runner-cli.md`](specs/006-surplus-runner/contracts/runner-cli.md). Setup and operation are described in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#surplus-runner-optional).

```bash
npm run runner -- config     # device id and name, API base, workspace, projects base folder
npm run runner -- allow      # allow a provider to run on this device (pinned to its tool)
npm run runner -- disallow   # remove a provider from this device's allowed list
npm run runner -- approve    # approve ideas on this device (required before any run)
npm run runner -- approvals  # list and revoke local approvals
npm run runner -- status     # lease state, allowed providers, last evaluation, active run
npm run runner -- start      # begin the lease and evaluation loop
npm run runner -- stop       # create the STOP file and disable automatic runs
npm run runner -- clean      # remove disposable copies and local outputs
```

Runs are off by default for each provider. You enable them per provider in the dashboard, after acknowledging the disclosures, and allow the provider on the runner device with `allow`. Provider rules on automated usage of subscriptions can change; you can switch any provider back to suggestion-only at any time.

### Commands

```bash
npm run lint       # ESLint
npm test           # frontend, backend, runner and local import tests
npm run build      # production bundle in dist/
```

## Documentation

| Document | What's inside |
|---|---|
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Setup, commands, quality gates |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Static build, container, shared stack, rollback |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model, backend limits, reporting |
| [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) | How to propose a change |
| [docs/agents/](docs/agents/) | Architecture, frontend, backend, testing, git workflow |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |
| [specs/](specs/) | Feature specifications (spec-driven development) |

## Declaring your providers

**Quotas** is the opening view. Choose **Update readings** on a provider to enter new values, or select a task in the routing panel for a recommendation. Use **History** for earlier readings, **Surplus** for the idea queue and run results, and **Settings** for sync, clearing readings, and automation.

Kairos ships no predefined provider: on first start the dashboard is empty. Use **Add provider** to declare each AI subscription or pay-as-you-go balance you use: a name, one to eight quotas (consumed %, remaining % or a currency balance), a reset schedule (weekly, monthly, a custom number of days, or none), an optional cost, colour, flags and note, and how well it fits each of the five task types. Everything can be edited, duplicated, reordered or deleted later; deleting keeps the weekly history, marked as removed.

For reset-cycle history, set **Last reset** (date and hour) on the provider card, in the provider's reset time zone when it has one (for example, `Europe/Brussels`), otherwise in this device's. A date saved without an hour uses the provider's optional reset time, then local midnight. History advances from the schedule even when Kairos is closed. Changing the reset date or schedule recalculates all cycles from the retained readings. Use **Older** and **Newer** to browse the available periods, then expand a cycle’s readings and choose **Correct** to change a historical value or observation time. If a restore removes the reading you were correcting, history shows that the correction was not saved and continues syncing new readings. The provider card uses the same timed schedule as history. Routing and surplus still use date-based signals. Balance quotas show the lowest observed balance in each currency.

To follow weekly pace, use **Edit** on a provider that resets weekly, tick **Show weekly trend** on a percentage quota (off by default) and set **Last reset** on the card. The card compares the latest reading of the current cycle with the usual usage at the time it was taken and shows the reading’s age. A difference within 10 percentage points in either direction shows **Usual pace**; a larger one shows how many points **above usual** or **below usual** the reading is.

Usual usage is the median of up to eight recent usable weeks at the same point in the cycle. A past week is usable at a given point if it has at least one reading and that point is no later than 48 hours after its last one. Its usage is interpolated between readings, starting from 0% at reset, and held after the last reading. There is no verdict when the current cycle has no reading or fewer than three past weeks are usable at the latest one; the open card says which. If the card value differs from the latest recorded reading, for instance after a history correction, the line names the usage it compared. Open the card to see the readings, the solid usual line where history supports it, and the dotted even-pace line from 0% to 100% used. Open **Chart data** to compare each reading with its usual and even-pace values in the same row.

Peaks are based on timestamped readings saved after this feature was introduced. Earlier data remains available under **Weekly snapshots**.

The recommendation is computed only from what you declared (fit, quota pressure, reset timing) by the generic rules in `src/routing/`; there is nothing to edit in code to add a provider. Live readings from the fixed-provider version stay in storage. The new provider cards start with empty readings.

## Stack

- Frontend: React 18 + Vite 8, CSS Modules. Only `react` and `react-dom` at runtime
- Backend (optional): Node.js `http` server, SQLite via the `sqlite3` CLI, no npm dependencies
- Tests: built-in `node:test`. Lint: ESLint
- Delivery: static build or Nginx container

## Contributing

Issues and PRs welcome — see [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md). Keep it dependency-free as much as possible.

## Development Constitution

This repository is governed by the project constitution at
`.specify/memory/constitution.md`.

When proposing changes, include:
- user-value impact on routing or quota visibility
- deterministic/traceable rule behavior
- regression verification evidence for behavior changes
- recommendation explainability updates where applicable

## Roadmap

### Core functionality

1. ✅ **Reset date tracking** — enter the last reset date per provider, display days remaining until the next reset (`specs/003-reset-date-tracking`)
2. ✅ **Weekly history** — a quota snapshot per week to identify consumption patterns (`specs/005-weekly-history`)
3. **Provider toggle** — enable/disable a provider without deleting it (useful when suspending a subscription)

### Routing intelligence

4. ✅ **Reset-aware recommendations** — recommendations account for upcoming and overdue resets (`specs/004-reset-aware-recommendations`)
5. **Configurable thresholds** — make routing thresholds (50%, 75%, 95%) editable in a settings panel rather than constants in `src/routing/constants.js`
6. **Custom task types** — add your own task types with associated routing rules, without touching the code

### UX

7. **Quick-update shortcuts** — +10% / -10% buttons on each gauge for fast updates without typing a new value
8. **Recommendation history** — log of the last 10 recommendations with timestamps, to review decision patterns over time

### Portability

9. **Export / import JSON** — save and restore a full configuration (providers, thresholds, history) — useful when switching machines or sharing a setup

### Extensibility

10. ✅ **Generic provider schema** — add any provider via UI (name, cost, quota type, currency, reset window) without touching the code (`specs/007-dynamic-providers`)

### Hardening

11. **Shared backend security** — enforce authentication on data routes, remove the default account, restrict CORS, use prepared statements (see [docs/SECURITY.md](docs/SECURITY.md#known-follow-ups))

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE) for details.

## Disclaimer – Spec Driven Development & AI collaboration

The first iteration was prototyped through an iterative dialogue with Claude (Anthropic), using the Artifacts feature.

For the future, this repository will be developed using a *Spec Driven Development* approach, with extensive AI collaboration throughout the process. AI is used to build and brainstorm detailed specifications before delegating coding tasks. The development follows a collaborative process where AI handles implementation, while human oversight ensures quality through review, testing, and debugging.

Transparency matters: this project reflects a comprehensive human–AI collaborative workflow from specification to deployment.

[release]: https://github.com/Medenor/kairos/releases/tag/v0.2.0
