# Quickstart: Validate Automatic Quota Sync

Prerequisites: Node.js 26, the 009 presets file with `my-codex` and `my-claude`, the Claude Code status-line wrapper from 009, and a shared-state service with at least one provider that has two percentage quotas.

## 1. Synthetic validation (no real data)

```bash
npm run lint && npm test && npm run build
node --test local-import/sync/ src/localImport/syncRules.test.js
```

Expected: all tests pass, including the cases listed below.

| Case | Check |
| --- | --- |
| Codex and Claude fixtures with two windows | Both quotas written, visible through a second client of the fake service |
| Window stale, expired, invalid or unknown reset | Nothing written for it, other window written |
| Manual reading newer than the observation | Kept, skip reason `newer_saved` |
| Same observation twice | No second reading row, age unchanged |
| Two runs at once | One set of records, no conflict left over |
| Version conflict from another device | Newer value kept |
| Codex records of an unknown shape | Status `incompatible`, last good values untouched |
| Backend down | Status written locally, `backend_unreachable` reported, retried next run |
| Mapped quota deleted or retyped | Nothing written, `mapping_broken` |
| Payload inspection | Only allowlisted fields |

## 2. Live validation

```bash
npm run quota-sync -- setup --config ~/kairos-presets/presets.json
npm run quota-sync -- status --config ~/kairos-presets/presets.json
```

1. Run `setup`, choose providers and quotas, confirm the disclosure. Expect a first refresh and the login job loaded.
2. Open the production dashboard. The mapped quotas show values with a "from Codex, N min ago" badge. A second device shows the same.
3. Use Codex, wait five minutes, reload. The percentage moves.
4. Enter a manual reading. After the next refresh it is still there.
5. Break the source (rename a Codex field in a copy of the data, or stop the Claude wrapper). Within 45 minutes the dashboard shows a notice naming the problem and the last time it worked.
6. `stop`, then confirm no new readings arrive. `uninstall` removes the job.

## 3. Boundaries

- No listening port: `lsof -iTCP -sTCP:LISTEN` shows nothing for the agent.
- No provider requests and no credential reads (covered by the tests that inject `fetch` and the file opener).

## Validation evidence (2026-12-23)

**Fixtures.** `npm run lint && npm test && npm run build` and `npm run lint:paths` pass. The suites cover each case of the table in section 1.

**Scratch live run.** A separate backend instance (own port, temporary database, never the `kairos-shared-api` data), two providers with two percentage quotas each, the real Codex data on this machine and a Claude capture produced by the real `capture-claude.js` from synthetic status-line input (no real Claude Code capture existed yet on this machine). The login job was not installed and the production dashboard was not touched.

| Step | Result |
| --- | --- |
| `run --dry-run` | `my-codex: ok (5h skipped:expired, 7d would_write)`, `my-claude: ok (5h would_write, 7d would_write)`, nothing written |
| `run` | Codex 7d written (the real 5h window had passed its reset: skipped, not guessed). Claude 5h and 7d written. Records created: three `quota_state` per written quota, one reading row each, one status per kind, and nothing else |
| `run` again | `skipped:duplicate` for every window, no new record, age unchanged |
| `status` | Per source: mapped provider and quotas, last success, last observation, `problem: none` |
| Break the Claude source (status-line input with an unknown shape) | `my-claude: problem:incompatible`. The status record was updated at once with `problem: { reason: incompatible, since }` and the last good time. The previously written Claude values stayed |

**Dashboard, in a browser.** The same scratch backend served a dev build of the dashboard. After the run the Codex 7d quota showed "From Codex · updated 1 h ago" and the Claude quotas showed "From Claude Code · updated just now". After the Claude source was broken and `run` executed again, the Quotas page showed the notice "Automatic quota sync needs attention: Claude Code sync has a problem: the source format is not recognized. The CLI may have changed its output: update Kairos or report the issue. Manual entry still works. It last worked 23/12/2026 15:00." within one 3-second pull, with no reload. The scratch backend and dev server were stopped afterwards.

**Not done here.** The real LaunchAgent was never loaded (the tests inject `launchctl`), and `setup` was not run against the production backend. Run `npm run quota-sync -- setup` to do both.
