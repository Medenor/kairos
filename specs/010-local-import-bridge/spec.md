# Feature Specification: Automatic Local Quota Sync to the Production Dashboard

**Feature Branch**: `010-local-import-bridge`

**Created**: 2026-12-23

**Status**: Draft

**Input**: User description: "I do not want to enter quota values by hand in my production dashboard, keep a separate dashboard, or copy anything manually. My production dashboard uses the shared backend and I open it on the same Mac that holds the Codex and Claude Code data. Readings must refresh by themselves, with no click and no review step, and I must be told when it breaks." Builds on [009 local quota import](../009-local-quota-import/spec.md). It reuses 009's readers, capture, freshness and conflict rules. The 009 dedicated dashboard stays as the manual, reviewed route for people without a shared backend, and its documentation MUST say so.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Quotas update by themselves (Priority: P1)

As someone who tracks Codex and Claude Code in my production dashboard, I want my 5-hour and weekly quotas to stay current without any action from me, so I stop typing percentages and resets.

**Why this priority**: This is the whole point of the feature. Manual entry in production is the problem to remove.

**Independent Test**: Run the one-time setup for a Codex source and a provider with two percentage quotas. Use Codex, wait one refresh interval, and open the production dashboard. Both quotas show the new percentages, with their reset times, without any click.

**Acceptance Scenarios**:

1. **Given** the sync is set up and a fresh Codex reading exists, **when** one refresh interval passes (plus the dashboard's 3-second pull), **then** the mapped quotas in the production dashboard show the new values, reset times and observation time, on every device that opens it.
2. **Given** the sync is running, **when** I use Claude Code and its status line reports new limits, **then** the mapped quotas update at the next refresh.
3. **Given** a provider card, **when** a quota was updated by the sync, **then** it shows where the value came from and how old it is (for example "from Codex, 4 min ago"), so I can tell it from a manual entry.
4. **Given** I enter a reading by hand that is newer than the last imported one, **when** the next refresh runs, **then** my manual reading is kept.
5. **Given** the Mac restarts, **when** I log in, **then** the sync resumes without my starting anything.

---

### User Story 2 - Know when the sync is broken (Priority: P1)

As the person who maintains this, I want a clear signal when a CLI changes its output or the sync stops, so I can fix it instead of trusting old numbers.

**Why this priority**: Without a review step, a silent failure would leave stale values that look current.

**Independent Test**: Simulate in turn a changed Codex output, a missing Claude capture, an unreachable backend, a stopped agent and a deleted mapped quota. Each produces a visible, specific message in the production dashboard or in the agent's status command, and no quota value is made wrong.

**Acceptance Scenarios**:

1. **Given** a CLI changes the format the reader recognizes, **when** the next refresh runs, **then** the production dashboard shows the source as "format not recognized" with the time it last worked, and the last good values stay but are marked old.
2. **Given** the agent stops or the Mac sleeps for long, **when** I open the dashboard, **then** it shows that the sync has not reported since a stated time.
3. **Given** the backend cannot be reached, **when** a refresh runs, **then** the agent retries later, keeps its state and reports the failure in its status.
4. **Given** a mapped provider or quota was deleted or its type changed, **when** a refresh runs, **then** nothing is written for it and the dashboard names the broken mapping.
5. **Given** a reading is stale or its window has reset, **when** a refresh runs, **then** it is not written as current.

---

### User Story 3 - One-time setup that maps sources to my providers (Priority: P2)

As a user, I want a short setup that connects each CLI source to the providers and percentage quotas already in my production dashboard, so I never have to maintain a second catalogue.

**Why this priority**: Setup is needed before anything works, but it happens once.

**Independent Test**: From a clean state, run the setup. It lists the production providers and percentage quotas, lets me pick the quota for each window, installs the background job and confirms with a first successful refresh.

**Acceptance Scenarios**:

1. **Given** the production dashboard has providers, **when** I run the setup, **then** I choose a source (Codex or Claude Code) and the quota for each window from the real providers and quotas, and the mapping is saved on this Mac.
2. **Given** a source already mapped, **when** I change or remove the mapping, **then** later refreshes use the new mapping and leave the old quotas as they are.
3. **Given** the setup finishes, **when** I run the status command, **then** it lists each source, its last successful refresh and its last problem.

---

### Edge Cases

- One window only (the other missing, stale or expired) is written. The other quota keeps its saved value and reset.
- Zero and fractional percentages are valid. Out-of-range values are invalid and not written.
- The same observation seen on a later refresh does not make the reading look newer.
- Two refreshes overlapping, or the agent started twice, must not produce duplicate or conflicting writes. A conflict with a newer value from another device is resolved in favor of the newer reading.
- A quota with the input mode "remaining" receives the converted value.
- A reading older than the last saved one for that quota is skipped.
- The reset time reported by a CLI does not change the provider's recurring schedule or history anchor, as in 009.
- Several providers on the same CLI source: each mapping is explicit, and an unmapped quota is never written.
- Sleep, clock changes and timezone changes do not produce future observation times or negative ages.
- The scan limits and bounded reads of 009 still apply, and a limited scan is flagged, not hidden.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Kairos MUST provide a background sync that runs on the machine holding the CLI data, starts at login and refreshes on a fixed interval with no user action. The default interval MUST be 5 minutes and configurable.
- **FR-002**: The sync MUST read Codex session readings and Claude Code status-line captures with the same selection, window identification, freshness and format-recognition rules as 009, and MUST read only the configured sources.
- **FR-003**: The sync MUST write each usable reading to the mapped quotas of the production dashboard through the shared-state service, as the user's own quota values with their observation time and reset instant, so every device sees them through ordinary sync.
- **FR-004**: The sync MUST NOT require a review step, a click, a browser tab or the dedicated local dashboard.
- **FR-005**: The sync MUST write only to quotas the user mapped during setup, only percentage quotas, and only these records: the quota's value, reading stamp and reset, one reading history row for each written reading (as a manual entry writes), and the per-source status. It MUST NOT change provider definitions, schedules, history anchors, ideas, policy or any other record.
- **FR-006**: Conflict rules MUST match 009 and manual entry: a reading MUST NOT overwrite a newer saved reading (manual or from another device), a duplicate observation MUST NOT refresh its age, stale, expired, invalid or unknown-reset windows MUST NOT be written as current, and saving one window MUST preserve the other.
- **FR-007**: The production dashboard MUST mark a quota value that came from the sync with its source and age, and MUST keep manual entry available and unchanged.
- **FR-008**: The sync MUST publish a status record per source: last successful refresh, last observation used, and the last problem with a stable reason (missing, unreadable, incompatible, no snapshot, scan limited, backend unreachable, mapping broken). The production dashboard MUST show a visible notice when a source has a problem or has not reported for longer than three heartbeat periods (default 15 minutes, so 45 minutes).
- **FR-009**: A change in a CLI's output format MUST be reported as incompatible, with the time of the last good refresh, and MUST NOT be reported as an empty or missing source.
- **FR-010**: When a source has a problem, previously written values MUST stay but MUST be marked as old in the dashboard once they pass the 009 freshness limits. The sync MUST NOT write guessed or carried-forward values.
- **FR-011**: A one-time setup MUST list the real providers and percentage quotas from the production dashboard, let the user map each source window to one, store the mapping on this machine, install the login job and confirm with a first refresh. A status command MUST show the state of every source and a stop and uninstall command MUST exist.
- **FR-012**: The sync MUST read only the user's configured paths, MUST open no credential store, MUST make no provider request and MUST send only quota percentages, observation times, reset instants and status to the user's own shared-state service. It MUST NOT send file paths, raw records, account or session identifiers.
- **FR-013**: The sync MUST open no listening port and accept no inbound connection. The 009 local reader and its capability link remain unchanged and are not used by the sync.
- **FR-014**: The sync MUST respect the shared-state service's access restriction, MUST handle version conflicts without overwriting newer data, and MUST be safe to run more than once at the same time.
- **FR-015**: The dashboard MUST keep working with no sync installed, in local-only and shared modes, with manual entry as today. No new runtime dependency may be added to the frontend or backend.
- **FR-016**: Documentation MUST cover setup, the Claude Code status-line wrapper, status and troubleshooting, the data that leaves the machine, and the security decision recorded in **Decision and Trade-offs**.
- **FR-017**: Verification MUST include synthetic fixtures for both CLIs, fakes for the shared-state service, and checks for each acceptance scenario above, including that no write happens to an unmapped quota, that conflicts keep newer data, that format drift reports incompatible, and that the payload sent contains only allowlisted fields.

### Key Entities *(include if feature involves data)*

- **Sync mapping**: A machine-local association between a CLI source window and a production provider and percentage quota.
- **Synced reading**: A quota value written by the sync, with its observation time, reset instant and the source that produced it.
- **Source status**: A per-source record of the last successful refresh, last observation and last problem, readable by the dashboard.

## Decision and Trade-offs *(mandatory)*

009 required review and confirmation of every imported reading and ruled out automatic publication to shared state. This feature intentionally relaxes both, because the goal is to remove manual work in production.

| Route | Decision | Reason |
| --- | --- | --- |
| Background sync on the Mac writing to the shared-state service | In scope | Works on every device, needs no open browser tab, adds no inbound port and follows the existing runner pattern. Risk: values arrive without review. Mitigated by writing only mapped percentage quotas, the 009 freshness and conflict rules, visible source and age, and a visible failure status. |
| Production page calls the local reader (cross-origin request with a capability token) | Out of scope | It makes a web origin able to reach a service that reads local CLI files, only works in the browser on that Mac, needs a token stored in the page, and cannot run when no tab is open. |
| Copy readings and paste into production | Out of scope | Manual, which the user rejected. |
| Browser extension | Out of scope | A permissioned component with broad page access and its own update burden, for no gain over the sync. |
| Reviewed draft before each write | Out of scope | The user chose no review step. Mitigations above replace it. |

Risks accepted: a faulty CLI reading is saved without a human check, and anything on the LAN allowed by the service's access restriction can write records, which is already true of the shared-state service. Mitigations: the service stays LAN-restricted, the sync writes only mapped percentage quotas, values never overwrite newer readings, and every synced value shows its source and age.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: After one-time setup, a new reading from Codex or Claude Code appears in the production dashboard within 6 minutes (one 5-minute refresh plus the dashboard's 3-second pull), with zero user actions and zero values typed.
- **SC-002**: For both sources, every valid fixture produces the expected percentage, observation time and reset for each mapped quota, visible on a second device, and survives a reload.
- **SC-003**: In every stale, expired, malformed, empty, newer-saved, duplicate, unreachable-backend and broken-mapping scenario, no quota receives a wrong or older value, and the user can see the specific problem within three heartbeat periods.
- **SC-004**: When a CLI output format changes, the source is reported as incompatible in the dashboard at the next refresh, with the time it last worked.
- **SC-005**: Inspection finds that the sync writes no record other than mapped quota values, their reading history rows and source status, sends no field outside the allowlist, opens no listening port and makes no provider request.
- **SC-006**: After a restart of the Mac, the sync resumes without user action.

## Assumptions

- The user opens the production dashboard in a browser, uses it in shared mode through the existing shared-state service, and that service is reachable from the Mac running the CLIs (same machine or same LAN).
- The CLIs run on that Mac, Node.js 26 or newer is available, and the user accepts a background job running under their login.
- The sync reports its status at a heartbeat period of 15 minutes by default, or the refresh interval if that is longer. The dashboard treats a source as not reporting after three heartbeat periods. "Refresh interval" means how often the sync reads sources, and "heartbeat period" how often it must report.
- Decided 2026-12-23: the default interval is 5 minutes, and the Claude Code status-line capture is the only Claude source.
- The Claude Code status-line capture from 009 is the source for Claude Code, since the CLI exposes the limits only through that hook. It updates when Claude Code responds.
- The mapping lives on the Mac, not in shared state, because it names local sources.
- The dashboard shows synced changes through its normal sync with the service. If that needs a reload today, that behavior is unchanged.
- The shared-state service keeps its current access model (LAN-restricted, no new accounts). Strengthening it is a separate decision.
- Routing, surplus and history rules are unchanged. Providers, quotas and schedules are still managed in the dashboard.
