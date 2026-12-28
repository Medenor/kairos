# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [UNRELEASED]

### Added

- Automatic quota sync can read 5-hour and 7-day observations for a selected Claude or Codex account from Orca. It picks the newest eligible reading when terminal and Orca sources share a quota. The dashboard shows “From Orca” with the stored reading age and reports source problems separately for Orca Claude and Orca Codex.

- The dedicated local dashboard can import 5-hour and 7-day quota readings from configured Codex sessions and Claude Code status-line captures. Review and edit readings before saving them with their observation times and exact resets. If a CLI changes its output format, the preview reports the source as not recognized instead of empty.
- The new `quota-sync` agent keeps your quotas current by itself: a login job reads Codex and Claude Code on the machine that has them and writes the readings to the shared service, so the production dashboard shows them without typing. Quotas it updates show "From Codex" or "From Claude Code" next to their age (and "Old reading" once past their freshness limit), a newer reading you enter by hand is never overwritten, and a notice on the Quotas page names the source and the cause when a source breaks, a CLI changes its output, or the sync stops reporting. Set it up with `npm run quota-sync -- setup`. It relaxes the local import's review step by choice: see [SECURITY.md](docs/SECURITY.md#automatic-local-quota-sync).

### Changed

- The last reset is now a date and an hour on the provider card. A reading entered on reset day before the reset stays in the closing cycle, so weekly pace and history no longer treat it as the start of the next one. A date saved earlier keeps working: it uses the provider's reset time, or local midnight when none is set.

### Fixed

- Weekly pace chart: an idle Claude Code session repeats the limits of its last response, and each repeat was saved as a new, lower reading (for example 40%, then 16%). The capture and the quota sync now refuse a Claude Code reading that is lower than the saved one for the same reset (`lower_than_saved`). The chart ignores such readings already saved, so its false "Usage fell" notice disappears.

## [0.2.0] - 2026-12-16

### Upgrade notes

- Declare your providers in **Quotas** after upgrading from the fixed-provider version. Existing weekly snapshots, runs, and cycles remain available and identify their former providers.
- On each runner device, use `npm run runner -- allow` to reauthorize providers you want to run. The runner now pins permissions to a provider ID and tool.

### Changed

- Enter quota values directly. Each completed edit records one reading, with validation for percentages and balances.

- The Quotas workspace opens on provider readings, with Add provider at the top and routing alongside. History, Surplus and Settings have dedicated navigation.

- Weekly pace chart: the latest reading is a filled dot with a ring and its value, instead of a hollow dot that read as uncertain. Small text across the dashboard is at least 12px.
- Weekly pace chart: the x axis shows the days of the cycle (1 to 7) and names its reset dates, and the latest reading states its day ("day 4 of 7"). Every date the dashboard prints now uses the numeric format of the date input, including "Next reset", the pace table and the reset history.
- Weekly pace: when usage falls by 20 points or more inside the current cycle, the chart says so, since a reading is wrong or the quota reset later than recorded. It links to the last reset date and to the provider's reset time.

- Dashboard hierarchy: the task picker and the recommendation come first, then the providers. A provider is a collapsible card: collapsed it is a glance (status and one read-only line per quota), opened it holds the quota inputs, "Still current", reset tracking and actions. A card with an unread quota starts opened.
- Readings state their direction ("62% used", "18% left") and gauges always draw the share used. A currency balance is shown as an amount and a state, with no invented percentage; the recommendation reason says "Credit above its low-balance level" instead of "20% consumed".
- Surplus settings, migration and backups sit in one closed "Automation and data" disclosure. Run results appear only once a run or cycle exists, migration and backups only with a shared workspace, and "Stop all automatic runs" only when a run is possible.
- Status badges, the selected task tile and primary actions use colour tokens with dark-mode values: the selected tile and badges are readable in dark mode, and the green action button reaches 5.3:1 (it was 3.4:1). Text is at least 12px, native controls follow the colour scheme, and focus is one visible 2px ring.
- When the recommended provider is not the best declared fit, the reason names the better-fitting providers it passed over because they are more loaded.
- "Clear readings" asks for confirmation, Esc closes the delete dialog (focus starts on Cancel), and a failed provider form moves focus to the first invalid field.
- The repository moved from Codeberg to GitHub (`https://github.com/Medenor/kairos`). CI workflows, issue and pull request templates and `CODEOWNERS` moved from `.forgejo/` to `.github/`; docs, `package.json` and the Docker image labels point to the new URL.
- **Breaking:** providers are no longer a fixed list (`specs/007-dynamic-providers`). Kairos starts empty and you declare your own providers; the five former services (Claude, ChatGPT, Copilot, OpenRouter, Kilocode) and their live readings are no longer shown. Data from the previous version is not modified: weekly history, run and cycle records still open, labelled as providers of the previous version.
- Recommendations come from generic, deterministic rules in `src/routing/` instead of five hand-written ones: score = declared fit minus a pressure-band penalty, then pressure bucket, sooner reset, pressure, fit and name, independent of creation or display order. Intended differences from the former rules (pressure buckets of 15 points replace the pairwise 15-point band; the `daily_chat` redirect and the one-dollar cut-off are gone; free-text advice is replaced by the declared fit) are listed in `src/routing/routing.reference.test.js`.
- Runner: `config.json` is version 2. `allowServices` is replaced by `allowProviders`, written by the new `allow` command and pinned to the provider id and its tool; the old list is kept as `legacyAllowServices` and ignored, so nothing is allowed until you run `allow` again.
- Surplus: the rule-set version is 2 (ties between providers with the same days to reset are broken by name, not display order); the surplus policy is version 2, keyed by provider id (the former per-service settings are kept inert).
- Constitution 1.1.0: the product scope is the providers the user declares; no fixed provider list.

### Added

- Weekly percentage quotas can opt in to a pace verdict with reading age and an expanded chart comparing recorded usage, usual usage and even pace. The details compare the latest reading and usual usage in percent used, explain where the usual line ends, and guide users to set a missing reset date. Interpolated differences of exactly 10 points show usual pace, and the chart describes the even-pace endpoints even when there are no readings. The verdict names the reading’s usage when it differs from the card value, chart times use the provider’s reset time zone, and shared-mode conflicts mark the quotas with a weekly trend.

- Quota history retains individual timestamped readings and shows the peak per automatic reset cycle or calendar week. Optional reset time and time zone, reading corrections, and reset-date corrections recalculate peaks from the retained history. Use the history pages to review and correct older readings.

- Provider management: add (name, cost, colour, flags, note, reset schedule, quotas with their own type, fit per task, optional surplus profile), edit, duplicate, reorder and delete with a confirmation that says what is removed and kept. Invalid input is refused next to the field and nothing is half-created.
- Providers sync in shared mode as `provider:{id}` records (a tombstone on deletion) plus `catalogue-order`, with conflict handling (keep theirs or reapply mine), backup and restore, and the local export; no backend change.
- Weekly history by provider identity (schema v2): a rename continues one series, a removed provider keeps its entries marked removed, a provider created later shows "no history recorded" for earlier weeks, and snapshots of the same week merge across devices instead of replacing each other.
- Currency quotas have a per-quota low-balance level (default 5, which reproduces the former bands).
- Runner: `allow` and `disallow` commands, `status` listing allowed providers with `ok`, `tool changed`, `removed` or `not eligible`, and a stop watcher that also stops a run when its provider is removed, switched off or re-tooled. Run and cycle records keep the provider name as captured.
- Shared record-sync core (`src/sync/recordSync.js`), extracted from the surplus engine without a behaviour change.

- Idea queue (`specs/006-surplus-runner`): capture ideas with text, optional context, working folder, priority, size and archive/delete. Ideas sync in shared mode.
- Expiring-surplus suggestions: for a service enabled for surplus use, shows the quota expected to expire at reset, the best-fitting waiting idea, a copyable instruction and the rule outcomes behind it. Services with stale data, unknown reset dates or no waiting idea are reported with the reason.
- Quota reading age and "still current" confirmation: a reading older than 12 h makes its service ineligible until the user updates or confirms it.
- Reset-cycle history: per reset cycle, the quota left at reset and the part consumed by runs. Cycles whose last reading was old at reset are marked approximate.
- Standing notice that provider rules on automated usage of subscriptions can change; automatic runs stay off by default and can be switched back to suggestion-only at any time.
- Optional local runner CLI (`runner/`, `npm run runner`, Node built-ins only), for shared mode only. Runs are off by default per service, require approval on the runner device, and can be stopped globally. Claude runs are scoped to a disposable copy of the working folder; Codex writes are confined to the copy but its reads are not, so Codex ideas are skipped in the automatic loop unless `allowCodexAuto` is set (see `docs/SECURITY.md`).
- Runner: an idea without a working folder can now be approved and run, limited to drafts that need no project files. It runs in an empty scratch directory (nothing copied from the user's disk), is approved with `resolvedFolder` null in the approval hash, and its created files appear as added files in the proposal.
- Run review: each run record shows the idea, service, times, status, output as a draft, decision inputs and failure reason, with accept, discard and re-queue actions.
- Weekly history (`specs/005-weekly-history`): one quota snapshot per workspace and local calendar week, recorded locally on load and on every change (works offline), updated in place within the week, 52 completed weeks retained.
- Weekly history panel with per-service week-by-week comparison, explicit `Missing week` / `Missing service` gaps, short-history messaging, and archived-service support.
- Weekly snapshots sync through existing shared `snapshot` records (`weekly-history:{weekKey}`), are included in localStorage migration (re-scoped to the target workspace), and never alter live quota values. Only the current week is pushed to the server.
- `npm run test:frontend`; `npm test` now runs frontend and backend suites.
- Shared-state backend (`backend/`) with LAN-restricted API (`/api/v1`) and SQLite persistence. Login endpoints exist but data routes do not enforce authentication yet (see `docs/SECURITY.md`).
- Optimistic-concurrency shared record sync endpoints plus conflict (`409`) responses.
- LocalStorage migration API with idempotency-key support and migration job status tracking.
- Backup create/list/restore API and frontend operator panel for recovery drills.
- Frontend shared-state integration (`useSharedQuotaState`) with sync status/conflict UI.
- Backend contract and integration tests for US1/US2/US3 plus quickstart e2e regression test.
- Shared stack runtime wiring: `docker/docker-compose.shared.yml` and `scripts/docker/run-shared.sh`.
- Dockerized delivery with multi-stage `Dockerfile` (Node build stage + Nginx runtime stage).
- Nginx runtime config with SPA routing and readiness endpoint at `/healthz`.
- OCI image labels and immutable-tag build script (`scripts/docker/build-image.sh`).
- Local deployment, self-hosted deployment, and verification scripts under `scripts/docker/`.
- Integration verification scripts for US1/US2/US3 under `tests/integration/docker/`.
- Environment profile samples for `dev`, `staging`, and `prod` in `docker/env/`.
- Container runtime contract schema, quickstart deployment matrix, and verification evidence artifacts.

- Developer documentation: `docs/DEVELOPMENT.md`, `docs/DEPLOYMENT.md`, `docs/SECURITY.md`, `docs/CONTRIBUTING.md` and per-topic agent guides in `docs/agents/`.
- ESLint (flat config) for frontend and backend; `npm run lint` and `npm run lint:fix` now run real checks.
- `.editorconfig`, `.nvmrc` (Node 20) and `engines` constraint.

### Changed

- Node baseline raised from 20 (end of life) to 26 LTS: `.nvmrc`, `engines`, the `Dockerfile` and `docker/docker-compose.shared.yml` images (`node:26-alpine`). Node 22 and later also run the backend test glob that Node 20 could not.
- Forgejo CI and issue/PR templates moved from `.specify/.forgejo/` to `.forgejo/` so Codeberg picks them up; CI now runs `npm ci`, lint, test and build on the Node version in `.nvmrc`; the weekly security audit now runs `npm audit` on runtime dependencies. Removed the unused docs-portal workflow.
- `README.md` slimmed down: container deployment moved to `docs/DEPLOYMENT.md`, shared-stack ports corrected (frontend `5273`, backend `8888`), roadmap statuses refreshed.
- `AGENTS.md` now carries commands, workflow and a reference table to `docs/agents/`.
- Dev dependencies refreshed with `npm audit fix` (no runtime dependency changes).

### Removed

- Dead code flagged by lint: unused `svc` prop and `displayLabel` in `ServiceCard`, unused `rs` parameter in the `oneshot` rule.

### Fixed

- Quota fields and weekly pace charts use the latest reading when live values and history sync at different times.
- Settings shows when the shared backend is unreachable and explains that readings are saved in the browser.
- Backend startup and migration now find `backend/.env` and the default `backend/data/kairos.db` independently of the launch directory, preventing root npm scripts from creating a second database under `backend/backend/data/`.
- Enabling automatic runs for a service no longer switches the global switch back on after "Stop all automatic runs". Only a switch that was never set is turned on automatically; after a stop, use "Switch back on".
- Shared-state bootstrap no longer throws "Assignment to constant variable" when the server returns quota records.
- Weekly history view no longer lags one render behind the stored history.
- `getResetInfo` counts days on the user's local calendar day instead of UTC. For users far from UTC, "Resets in Nd" can change by one day near midnight; the day count shown and the one used by surplus rules now agree.

## [0.0.1] - 2026-04-13

### Added

- Initial project structure with Vite and React 18.
- Quota tracking system for multiple AI services (Claude, ChatGPT, Copilot, OpenRouter, Kilocode).
- Service-specific quota types: `consumed_pct`, `remaining_pct`, and `currency`.
- Task-based routing engine providing recommendations based on task type and current quotas.
- `localStorage` persistence for quota states.
- Clean, responsive UI with dark mode support.
- Summary bar showing monthly costs and services under pressure.
- `App.module.css` and component-scoped CSS modules for styling.
- Comprehensive `README.md` with project vision and roadmap.
- Initial set of routing rules (replaced by the generic rules in `src/routing/` in feature 007).

[UNRELEASED]: https://github.com/Medenor/kairos/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/Medenor/kairos/releases/tag/v0.2.0
