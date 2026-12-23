# Validation Quickstart

Run these scenarios after implementation on the machine hosting the CLI. Use Node.js 26 and an isolated browser profile. The commands below use synthetic data and exercise interfaces planned for this feature.

## Baseline

Node 26.8.1 and the SQLite CLI ran the existing suites before implementation. All 724 frontend, 32 backend and 380 runner tests passed.

## Workspace isolation and recovery

1. Open the dedicated launcher in two tabs on the same origin. Add a provider in one tab and confirm it appears in the second. Open an import preview in the first, then save a manual reading in the second. Confirm the preview and verify that the manual reading survives.
2. Abort the next workspace write through browser developer tooling while confirming a valid preview. Verify the preview stays open with a retry message and the saved value, reset and history remain intact in the second tab. Retry once, then reload both tabs and verify that the same accepted readings are present.
3. Start with a shared backend available. Open the dedicated dashboard, then add a provider, save a manual reading, import, correct history and open Settings. Inspect the network log for shared API calls and confirm the workspace has no migration or export controls. Reload without the launch fragment and verify manual entry still works and import prompts you to reopen the launcher URL.
4. Open a normal dashboard with its configured shared backend offline. Check that the local-import explanation appears and a manual reading still saves. Restore connectivity and confirm no dedicated workspace data appears there.

## Synthetic source setup

From the repository root, create a disposable preset file and a current Codex rollout.

```bash
fixture_dir=$(mktemp -d)
mkdir -m 700 "$fixture_dir/claude"
cat > "$fixture_dir/quota-sources.json" <<'JSON'
{
  "schemaVersion": 1,
  "sources": [
    {"id": "test-codex", "label": "Synthetic Codex", "kind": "codex", "codexHome": "codex"},
    {"id": "test-claude", "label": "Synthetic Claude", "kind": "claude", "capturePath": "claude/quota.json"}
  ]
}
JSON
node --input-type=module - "$fixture_dir" <<'JS'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const now = new Date()
const reset = Math.floor(now.getTime() / 1000)
const datePath = now.toISOString().slice(0, 10).replaceAll('-', '/')
const directory = join(process.argv[2], 'codex', 'sessions', datePath)
mkdirSync(directory, { recursive: true })
const record = {
  timestamp: now.toISOString(),
  type: 'event_msg',
  payload: {
    type: 'token_count',
    rate_limits: {
      limit_id: 'codex',
      primary: { window_minutes: 300, used_percent: 25, resets_at: reset + 3600 },
      secondary: { window_minutes: 10080, used_percent: 55, resets_at: reset + 86400 },
    },
  },
}
writeFileSync(join(directory, 'rollout-fixture.jsonl'), JSON.stringify(record) + '\n')
JS
now_seconds=$(date +%s)
printf '{"rate_limits":{"five_hour":{"used_percentage":20,"resets_at":%s},"seven_day":{"used_percentage":45,"resets_at":%s}}}\n' \
  "$((now_seconds + 3600))" "$((now_seconds + 86400))" |
  node local-import/capture-claude.js --config "$fixture_dir/quota-sources.json" --source test-claude
npm run build
npm run quota-import:local -- --config "$fixture_dir/quota-sources.json"
```

Open the launch URL printed by the command. Use the same host and port on each launch. This dashboard has its own local catalogue. Create two providers with compatible percentage quotas and a currency quota for the mapping check. Leave the two mapped quota values empty, or generate a new fixture observation after entering manual readings so the import is the newer reading.

| Scenario | Procedure and expected outcome |
| --- | --- |
| Codex import | Provide a recent eligible event in an older session directory and an older event in a newer directory. Bind the 5-hour and 7-day windows, import and confirm. Check the newest eligible event, conversions, both exact resets and reload persistence. Confirm the currency field and the other provider are unchanged. |
| Codex partial selection | Place a newer eligible 5-hour-only event after an older two-window event. Confirm that only the 5-hour value and reset update. |
| Codex diagnostics | Test an all-stale event, an all-expired event and a mixed usable/expired event. Check reported age and reset where known, no prefill for ineligible windows and unchanged saved values for those windows. |
| Codex oversized record | Place a line over 256 KiB before a valid record inside the scan budget. Verify the valid result is offered and its scope is marked incomplete. |
| Claude Code import | Generate a capture through the documented status-line command with synthetic stdin. Verify the existing status display can still run, then import. Repeat with empty input and a partial or expired capture. Check unavailable status and preservation of the untouched quota. |
| Draft and conflicts | Open a draft and cancel. Reopen, update the same quota in another tab, then save the original draft and verify the newer reading survives. Exercise type changes, expired-at-save, duplicate import, equal percentage with a newer observation and a manually edited value. |
| Broken or absent sources | Run with missing, malformed, empty and unreadable files, and with a scan limited by its bounds. Check actionable status, intact saved state and a successful manual entry. |
| Storage failure | Force a workspace write failure during save. Check the old value, stamp, reset and history after reload, and confirm the draft reports a retryable error. |
| Privacy and deployment | Verify rejection before a source open for disallowed host/origin/method, missing capability, path injection and symlinks. Observe requests during startup, mapping, read and save with a shared backend available. Only the dedicated loopback host may receive requests. Open regular static and offline-shared dashboards and confirm manual entry still works there. |

Run the repository checks with `sqlite3` on PATH for backend tests.

```bash
npm run lint
npm test
npm run build
```


## Verification results

- A disposable Chromium profile exercised both real adapters with synthetic fixtures. Codex selected the newest eligible event across session directories, continued after an oversized record and reported stale and expired windows. The Claude Code capture command preserved an existing status-line display and handled full, partial and gateway-only callbacks.
- The browser checks covered both percentage input modes, cancel, exact resets after reload, untouched currency and unrelated providers, a competing manual edit in a second tab, forced IndexedDB rollback and retry, and a historical correction that cleared its imported reset. Reload retained the workspace while requiring a fresh launch link for another read.
- Static and offline-shared dashboards accepted manual readings and sent zero local reader requests. The dedicated dashboard sent zero provider requests, zero shared API requests and zero off-device transfers during the browser runs, including with a healthy shared backend available on loopback.
- Host contract tests verified that rejected requests never reached source dispatch. Both adapters read synthetic fixtures with Node filesystem access limited to source code and those fixtures, and with network and child processes disabled. The fixture runs used zero credential-store reads.
- A headless Chrome run with a temporary profile and a synthetic Codex rollout confirmed that the save result names both saved windows, and that importing the same observation again reports no readings saved and names both skipped windows.
