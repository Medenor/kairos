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
