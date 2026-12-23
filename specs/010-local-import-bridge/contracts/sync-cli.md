# Contract: `quota-sync` Command

Entry: `npm run quota-sync -- <command> [options]` (`node local-import/sync/cli.js`). Node.js 26 or newer. Built-ins only.

## Files

| File | Purpose |
| --- | --- |
| 009 presets file (`--config`) | Sources, unchanged format. |
| `sync.json` beside it | Mapping and API base, see [data-model.md](../data-model.md#sync-configuration-syncjson-machine-local-mode-0600). Mode 0600 in a 0700 directory. |
| Login job | macOS LaunchAgent `local.kairos.quota-sync` in the user's agents folder, runs `run` every `intervalSeconds` (default 300) and at load. |
| Lock | Advisory lock file in the presets directory so two runs never overlap. |

All commands take `--config <presets.json>` (absolute path).

## Commands

### `setup`

1. Loads the presets file and lists its sources.
2. Asks for the shared-state API base and checks `GET /health`. Accepts `--interval <seconds>` (default 300, range 60 to 3600), stored as `intervalSeconds` in `sync.json` and used for the login job and the heartbeat.
3. Lists active providers and percentage quotas from the workspace. For each source, asks for a provider and a quota for each window (or skip).
4. Prints the disclosure: *"Kairos will send quota percentages, observation and reset times and sync status from this machine to `<apiBase>` every 5 minutes. It will not send file paths, source names or session data."* Requires `y` to continue.
5. Writes `sync.json`, installs and loads the login job, runs one refresh and prints the result per source.

Exit 0 on success, 1 on any failure with a specific message. Re-running `setup` edits the mapping and keeps the job, and retires the status of a kind that is no longer mapped. A login job that cannot be installed exits 1 with `job_failed`.

### `run`

One refresh and exit. For each mapped source: read, decide, write, publish status. Prints one line per source (`ok`, `skipped:<reason>` or `problem:<reason>`). Exit 0 unless the configuration is invalid (exit 1). A source problem is not a failure of the command. Options: `--dry-run` (decide and print, write nothing).

### `status`

Prints per source: kind, mapped provider and quotas, last success, last observation, current problem, and whether the login job is loaded. Reads the published status record and the local copy and uses whichever reported last. A status older than three heartbeats is shown as `not reporting since`, and a mapped source missing from the presets file is a problem. Exit 0, or 2 when any source has a problem.

### `stop`

Unloads the login job without deleting configuration or records. Exit 1 with `job_failed` when the job cannot be disabled or stays loaded.

### `uninstall`

Unloads and removes the job, then retires the published status records (needs `--config`; without it the dashboard keeps reporting the sync). Keeps `sync.json` and readings (a flag `--purge-config` removes `sync.json`). Exit 1 with `job_failed` when the job stays loaded, or `unreachable` when the status cannot be retired; `sync.json` is then kept so the command can be run again.

## Output rules

No command prints file paths of CLI data, tokens or raw records. Errors name the cause (`unreachable`, `unknown_provider`, `quota_not_percentage`, `config_invalid`, `source_not_configured`).

## Claude Code

Unchanged from 009: the status-line wrapper runs `capture-claude.js`. The sync reads the capture file.
