# Feature Specification: Local CLI Quota Import

**Feature Branch**: `009-local-quota-import`

**Created**: 2026-12-23

**Status**: Draft

**Superseded in part by**: [010 automatic local quota sync](../010-local-import-bridge/spec.md), the automatic route that publishes to shared state without a review step. This feature remains the manual, reviewed route.

**Input**: [Kairos issue #5](https://github.com/Medenor/kairos/issues/5) and [local CLI quota research](../../docs/research/issue-5-local-quota-import.md)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Import Codex quotas (Priority: P1)

As someone who tracks Codex usage in Kairos, I want one action to prefill the 5-hour and weekly quota fields from the readings already on my machine, so I can review and save them without transcription.

**Why this priority**: Repeated manual updates are the main friction in daily quota tracking.

**Independent Test**: Link a Codex source to an existing provider with two percentage quotas. Provide usable local readings for both windows, select **Import quotas**, and confirm the draft.

**Acceptance Scenarios**:

1. **Given** the newest usable Codex observation contains both windows, **when** I select **Import quotas**, **then** the draft shows both values, their age and reset times, even if the observation is in an older session file.
2. **Given** a draft with both windows, **when** I save it unchanged, **then** both readings and their exact reset instants are saved for the mapped quotas. Reloading retains them.
3. **Given** an import draft, **when** I cancel, **then** my saved readings and reset information match their state before the import.
4. **Given** two providers using the same CLI and a currency quota on one provider, **when** I import into the linked provider, **then** only its mapped percentage quotas can change.
5. **Given** a newer usable observation that contains only the 5-hour window and an older one that contains both windows, **when** I import and confirm, **then** the 5-hour reading is saved and the weekly value and reset remain as previously saved.

### User Story 2 - Import Claude Code quotas (Priority: P1)

As someone who tracks Claude Code usage, I want documented setup and the same import flow so I can update quotas from the latest local status-line reading.

**Why this priority**: The issue requires both CLI sources and Claude Code needs one-time setup.

**Independent Test**: Follow the setup with a Claude Code status-line capture containing both windows. Open Kairos on the same machine and import into a linked provider.

**Acceptance Scenarios**:

1. **Given** a compatible capture with two usable windows, **when** I select **Import quotas**, **then** Kairos shows both readings, their capture age and their reset times in an editable draft.
2. **Given** only one usable window, **when** I import and confirm, **then** Kairos identifies the unavailable window and preserves its saved value and reset time.
3. **Given** I already have a custom Claude Code status line, **when** I follow the setup instructions, **then** I have a documented way to capture the quota fields while keeping my existing display.

### User Story 3 - Recover from unavailable or old data (Priority: P1)

As a Kairos user, I want to know when a reading cannot safely prefill my quotas, so I can refresh the source or enter a reading myself.

**Why this priority**: An expired or incorrectly dated reading can mislead routing and surplus decisions.

**Independent Test**: Provide missing, malformed, expired and stale source data in turn. Check the message, then enter and save a manual reading.

**Acceptance Scenarios**:

1. **Given** an unreadable or incompatible source, **when** I select **Import quotas**, **then** Kairos explains the issue and offers manual entry without modifying saved data.
2. **Given** a stale reading or a window whose reset has passed, **when** I import, **then** Kairos flags the affected window and does not prefill it. This also applies when every available window is stale or expired.
3. **Given** a newer reading is saved while a draft is open, **when** I confirm the older import, **then** Kairos preserves the newer reading and identifies the skipped field.
4. **Given** Kairos is using shared state or cannot access a source on the same machine, **when** I open quota entry, **then** Kairos explains import availability and manual entry remains usable.

### Edge Cases

- A source with no usable windows, an empty file, a partially written record, an unknown format, and a permission error must each leave saved data intact. A damaged record elsewhere in the source must not prevent use of a valid reading.
- Zero and fractional percentages are valid. An out-of-range value is reported and leaves the field available for manual entry.
- An absent or invalid reset time is shown as unknown and the window stays available for manual entry. An observation in the future cannot prefill a quota.
- A newly captured reading can advance a quota's age even when its percentage equals the saved value. Re-importing the same observation must not make it appear fresher.
- If the mapped provider or quota was deleted or its input type changed after preview, the affected draft cannot be saved until the mapping is valid again.
- If a read stops at a scan limit or skips an oversized record, indicate that results may be incomplete. An oversized record must not prevent use of later readable records within the scan budget.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Kairos MUST offer an **Import quotas** action for each eligible provider once a source has been linked. Kairos MUST read the selected source only on user request and MUST NOT poll it.
- **FR-002**: Kairos MUST support local Codex session readings and use the newest observation with at least one usable window from the default Codex quota bucket in the supported source history. Kairos MUST identify the 5-hour and 7-day windows by duration and MUST NOT fill a missing or ineligible window from an older observation. If no observation has a usable window, Kairos MUST show the latest matching observation’s window statuses and any known age and reset times without prefilling values.
- **FR-003**: Kairos MUST support local captures of the Claude Code status-line quota fields. Setup instructions MUST cover initial capture, working with an existing status line and why either subscription window can be missing.
- **FR-004**: A user MUST be able to link a device-local source to an existing provider ID and link each source window to an existing percentage quota ID for that provider. Renaming a provider or quota MUST preserve the link. Ambiguous, deleted or incompatible mappings MUST require user correction.
- **FR-005**: An import MUST prefill an editable draft only. It MUST show the age of the source observation and each available window's exact reset time. Kairos MUST require explicit confirmation before saving. Cancel MUST discard the draft.
- **FR-006**: The draft MUST express consumption or remaining allowance according to each mapped quota's input mode. Unmapped and currency quotas MUST remain untouched. Import MUST preserve zero values and fractional precision within the supported percentage range.
- **FR-007**: Kairos MUST identify missing, unreadable, incompatible, invalid, stale and expired readings with actionable messages. A change in a CLI's output format MUST be reported as incompatible, not as an empty or missing source, so the user can tell the import needs updating. A reading is stale when its age exceeds 5 hours for the 5-hour window or 12 hours for the 7-day window. An expired window, invalid observation time or unknown reset is ineligible for prefilling. A usable window MUST remain eligible when the other is unavailable.
- **FR-008**: Confirming an unedited import MUST preserve the source observation time. An imported reading MUST NOT overwrite a newer saved reading, and a duplicate observation MUST NOT refresh its age. A value the user edits before saving MUST use ordinary manual-entry timestamp behavior.
- **FR-009**: Kairos MUST retain each accepted reset instant with the associated quota reading. Saving one window MUST preserve the other window's reset time. Imported reset times MUST NOT change the provider's recurring reset schedule or history anchor.
- **FR-010**: Manual quota entry MUST remain available regardless of source setup, import outcome or deployment mode.
- **FR-011**: Source access MUST be explicitly enabled by the user and restricted to the machine hosting the CLI. A request from another device or an unapproved application MUST be unable to trigger or retrieve an import. Import and confirmation MUST stay on-device and be available only in local-only mode. The import workflow MUST make zero provider requests, read zero credential stores and transfer zero source or quota data off-device.
- **FR-012**: Kairos MUST expose only the quota windows and the metadata needed to review them in the draft and diagnostics. Raw session content, credentials and account identifiers MUST stay out of import output and logs.
- **FR-013**: Verification MUST include synthetic source fixtures for both CLIs, including valid, partial, malformed and empty input, plus end-to-end checks for review, cancel, confirmation, manual recovery and the local-only boundary.

### Key Entities *(include if feature involves data)*

- **Source binding**: A device-local association between a configured CLI source, an existing provider ID and the quota IDs for the selected windows.
- **Quota observation**: A source-observed usage percentage with its window, observation time and known or unknown reset instant.
- **Import draft**: The observations proposed for the mapped quota fields, with per-window availability, age and any user edits before confirmation.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: After one-time setup, a user with two eligible windows can fill both quota fields and save them in two actions, Import and Save, with zero quota values or reset times typed.
- **SC-002**: For both sources, every valid two-window verification fixture produces the expected percentage, age and reset for each mapped quota. Confirmed values and reset times survive reload.
- **SC-003**: In all cancel, stale, expired, malformed and empty-input scenarios, affected saved readings remain intact. Manual entry remains available in each scenario.
- **SC-004**: Import verification records zero provider requests, zero credential-store reads and zero off-device transfers. Requests from another machine or an unapproved application cannot trigger or retrieve imports.

## Assumptions

- The CLI and Kairos local-mode import integration run on the same machine with permission to access the configured source. The user chooses which login or profile each source represents.
- The initial Codex source scope is active, uncompressed session history. Compressed or archived rollouts may require manual entry.
- The initial freshness limits match Kairos's existing default session and weekly freshness thresholds. The import uses local observation age because the CLIs may repeat a previously reported value.
- Provider endpoints, automatic polling, pay-as-you-go usage and publishing imported values to shared state are outside this feature.
- The feature supports the Kairos constitution by reducing quota-update effort, keeping selection deterministic and explainable, and preserving on-device defaults and independent verification. Routing rules retain their existing behavior.
