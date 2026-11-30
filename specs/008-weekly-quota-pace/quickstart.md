# Quickstart — Validate Weekly Quota Pace

Use Node.js 26, installed npm dependencies, and the sqlite3 CLI for shared-mode tests. Run `npm run lint`, `npm test` and `npm run build`. Start the app with `npm run dev` and use a disposable browser profile or test workspace.

1. Create a weekly provider with two percentage quotas, a balance and a reset date. Confirm that the checkbox defaults off and appears only for the percentage quotas. Enable one and reload. Confirm only that quota has pace details and both retain their normal values and peak history.
2. Use dated fixtures from `src/history/pace.test.js` in the seeded provider UI test or an isolated shared workspace. With three usable weeks and a latest reading of 47% used against 30% usual, expect “17 pts above usual” and an age. Advance the clock without crossing reset and confirm that only age changes.
3. Use a fixture where two weeks qualify at the latest reading and three qualify earlier. Confirm the earlier usual segment, the dotted even-pace line, the count of two at the reading and the absence of a verdict. Check an empty current cycle as well.
4. Correct a timestamped reading through quota history and edit the reset date through the provider card. Reopen the card and confirm that affected points and comparisons are recalculated. Use a base containing PR #14 for the manual-input flow. Timestamped fixtures can validate the pace logic independently.
5. Follow the existing shared sync, export and backup/restore workflows in a test workspace. Confirm the selected preference round-trips in each workflow and that omitted settings default off.
6. With the local app loaded, disconnect the network. Expand the card in both themes at a 320 CSS-pixel viewport and use the text or table equivalent. Confirm that the series are distinguishable by points and line style and each value is readable.
