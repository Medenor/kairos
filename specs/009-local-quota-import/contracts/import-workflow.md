# Contract: Import Review and Confirmation

| User action or state | Expected behavior |
| --- | --- |
| Open quotas in a static, shared or offline-shared deployment | Explain where local import is available. Preserve existing manual entry and perform no source discovery. |
| Choose a source in the dedicated local dashboard | Show configured source labels and 5-hour and 7-day mapping controls for percentage quotas. Persist explicit mappings locally. |
| Select **Import quotas** | Request one snapshot for the linked source. Show each usable value, any known observation age and reset, and all eligibility or scan-limit messages. Show diagnostic statuses even when no field can prefill. A partial Codex result leaves the other quota’s saved value and reset unchanged. A response for a previous mapping or dismissed draft cannot replace the current draft. |
| Review or edit | Show percentage in the target quota's input mode. Only eligible, linked windows prefill fields. Manual quota entry remains separate and available for every other window. |
| Select **Cancel** | Dismiss the draft. No quota, reset or reading-history write. |
| Select **Save** | Run the checks below against current durable local state. Report the accepted and skipped fields. Surface persistence errors and retain the draft for retry. |

## Save checks

1. Recheck the dedicated runtime, binding, provider, quota and previewed input type inside the local transaction. Use one injected confirmation time.
2. Recheck each field's baseline against the effective live/history reading. Preserve a newer or otherwise concurrently changed reading and report the conflict. Recheck the unedited observation's freshness and reset at confirmation.
3. For an untouched field, require a strictly newer observation than the current saved stamp if one exists. A same-time replay or conflict writes nothing. A newer timestamp with the same percentage updates the stamp as a new observation. For a manually changed field, validate through ordinary quota rules, stamp at confirmation and clear the imported reset for that field.
4. Atomically write the accepted subset. Publish state and success after transaction completion. A failed transaction leaves old readings intact. Refresh other tabs from durable state after a commit and revalidate all stale drafts at their next save.
5. Export, shared synchronization, migration and server adoption cannot access the dedicated workspace. An exact imported reset is displayed as a property of the current quota reading. Provider-level routing and history boundaries use their existing recurrence and anchor.
