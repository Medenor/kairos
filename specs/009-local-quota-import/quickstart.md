# Validation Quickstart

Run these scenarios after implementation on the machine hosting the CLI. Use Node.js 26 and an isolated browser profile. The commands below use synthetic data and exercise interfaces planned for this feature.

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

Open the launch URL printed by the command. Use the same host and port on each launch. This dashboard has its own local catalogue. Create two providers with compatible percentage quotas and a currency quota for the mapping check.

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
