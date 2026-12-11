# Build 1 verification

December 9, 2026 · America/Denver

macOS 27.0.1 on arm64, Node.js 26.12.0, package-lock dependencies, Playwright Chromium.

## Fresh clone and command rehearsal

Ran `git clone --no-local . <temporary-folder>` and used disposable production and demo databases. The default port was occupied by an existing service, so the rehearsal checked the startup error and continued with a separate available port as documented.

| Command | Result |
| --- | --- |
| `node --version` | Reported v26.12.0. |
| `npm ci` | Exit 0 in the clean clone. |
| `npm run db:migrate` | Exit 0 on separate empty private and demo databases. |
| `npm run db:setup` | Exit 0. Both password prompts were hidden. The transcript did not contain the password. Base prices, DZM roster, and an empty customer list were confirmed in the running hub. |
| `npm run build` | Exit 0 for server TypeScript, frontend type-check, and Vite. |
| `npm start` | Started with the private password. Verified wildcard listening with `lsof -nP -iTCP:<port> -sTCP:LISTEN`, and reached `/health` through loopback and the same Mac’s non-loopback IPv4 address. Also verified configurable host and port, graceful stop, and survival of a valid session across restart. |
| `npm start` with a port conflict | Exit 1 with guidance to set `PORT`. |
| `npm run user:set-password` | Exit 0 through the hidden prompts. The prior password and session were rejected on restart, and the new password worked. |
| `npm run db:seed-demo` | Exit 0 on a separate demo database. Exit 1 against the private database, with a clear refusal. |
| `NODE_ENV=production npm start` and `npm start` against demo data | Both exited 1 with private-password setup guidance. |
| `npm run dev` | Started the demo hub. Signed in with the documented fictional credentials. |
| `npm run backup` | Exit 0 while the demo hub was running. Wrote a complete timestamped SQLite snapshot to the configured folder. |
| `npm run restore -- <backup-file>` | Exit 1 with the hub running. After shutdown, exit 0 and reported the retained prior database. Restarted, signed in again, and verified restoration of the demo bookings and the saved hold state. |
| `npx playwright install chromium` | Exit 0 with the available browser cache. |
| `./node_modules/.bin/tsc -p tsconfig.json --noUnusedLocals --noUnusedParameters` | Exit 0. |

The smoke rehearsal used a Python PTY to check password input without putting passwords in shell arguments or printing them. HTTP requests verified responses on the local host and its network interface.

## Automated suites

- `npm test` — **149 passed in 8 files**. This includes log capture with personal-data and credential fixtures, sign-in rate limits, fixed session expiry and reset invalidation, contrast checks, and database recovery.
- `npm run test:e2e` — **20 passed** in Chromium. This includes a keyboard-only walk through sign-in, booking and check-in, placement and type-ahead, ranked override, flag clearance, readiness, a weather hold, completed workload, and Admin. Focus outlines were asserted on that walkthrough. The suite also exercised reduced motion, loading and retry states, and both Manifest widths.
- Backup integration coverage runs with `npm test`. The test takes a live demo snapshot, changes data, restores, compares customers, loads, assignments, completion/workload data, flags, readiness history, settings, weather hold, and account records, then signs in again. Separate assertions cover retained changed data, rejected invalid input, and preservation of an unreadable standalone original.
- Migration integration coverage runs with `npm test`. It upgrades an empty database and databases built from migration prefixes 001 through 005 with representative existing staff and settings rows. Historical production databases and operator-created datasets were unavailable for comparison.
- The browser network check blocked non-hub requests while exercising all primary routes and observed zero external requests. Two browser sessions retained the active hold and stale timestamp after the hub stopped. An interrupted edit showed an unconfirmed status, was absent from the database after restart, and the restored connection still enforced the hold.

## Not verified

- Real tablets, touchscreen dragging, sunlight or glare readability, and assistive technology beyond the automated keyboard and accessible-name checks.
- The drop zone’s actual hub, a connection from a second physical device, its LAN and firewall rules, and a real internet outage with the LAN still up.
- Linux or Windows hosts, unattended startup after reboot, scheduled backups, or copying backups to another device or USB drive.
- Node.js 24 and 25, browsers other than Chromium, and a clean browser-tool download without the available cache.
- A real operating day, actual turnaround durations, or feedback from the intended operator. Use the [rehearsal checklist](rehearsal-checklist.md) and [feedback log](feedback-log.md).

## Revision 1 Part A

- `npm test` passed **228 tests across 10 files**. Coverage includes migration from schema revisions 0 through 8, historical flyer preservation, optional times and overlap, the transition matrix, transactional corrections and workload counting, dollar parsing, checklist synchronization and version checks, and contrast.
- `npm run test:e2e` built the production bundle and passed **30 Chromium tests**. The keyboard-only walkthrough covered media badges and attachment, turnaround, the new load tile and time editor, state corrections, and Admin. Separate browser tests saved a planned time, verified both completion choices on the workload panel, exercised drag and keyboard placement, and verified checklist updates in two sessions.
- The **1440 px** and **1920 px** Manifest checks passed with at least three and four fully visible columns of at least 300 px, respectively. The existing browser text scaling and zoom checks also passed.
- The separate Part B workload screen and theme are pending. This run used fictional data on a local Chromium hub. It did not use a production database, physical drop-zone devices, or another browser.

## Revision 1 Part B

- `npm test` passed **242 tests across 11 files**. Contrast checks covered eight presets and 1,024 custom seeds, including fixed semantic colors, focus, state overlays, and chart boundaries. Coverage also included migration, permissions, auditing, workload totals and shares, and keep, void, and re-complete outcomes.
- `npm run test:e2e` built the production bundle and passed **35 Chromium tests**. The suite compared every instructor’s numbers in both views and verified workload corrections in two sessions across the cards, panel, donut, and bars. It also passed keyboard navigation, both reduced-motion settings, theme save and reset across sessions, pre-script theme rendering, and the external-request check.
- **Layout** passed at 1440 and 1920 px for both Workload and Manifest. Workload charts sat side by side and their tables fit at both widths. The existing Chromium text scaling and zoom checks passed.
- **Full-board drag** measured p95 frame intervals of 16.7 ms at normal speed (73 samples) and 16.8 ms at 4× CPU slowdown (68 samples).
- `npm run db:migrate` and two `npm run db:seed-demo` runs succeeded on a disposable database. The default appearance remained at version 1 after reseeding. The TypeScript unused symbol check also passed.
- Verification used local Chromium and fictional data. Other browsers, screen readers, and physical drop-zone hardware and networks were outside this run.

## Development login regression

The development TSX loader was compiling the server login template without the JSX settings in `tsconfig.json`. The updated config includes server TSX files. A copied database reproduced `GET /login` returning 500 before the fix and 200 after it.

- A disposable hub started with `npm run dev` returned 200 for the login form, 401 with the form for an invalid sign-in, 303 for a valid sign-in, and 200 for the authenticated app.
- `npm test` passed 243 tests across 11 files, including the new development loader regression.
- `npm run test:e2e` built the app and passed 35 Chromium tests.

## Polish 1 layout and load-state diagnosis

- The layout matrix covers eight screens at 1280, 1366, 1440, 1536, and 1920 CSS px, DPR 1 and 2, and 100% and 150% text. It checks page overflow, header and card spacing, aligned field boxes, above-control labels, and inline choices. The original 1440 and 1920 px geometry checks and the keyboard walkthrough also passed. [Screenshots](design/polish/README.md)
- Before the fix, Chromium showed all seven choices for each state in both a disposable copy of the development database and a fresh demo fixture. In the isolated matrix, none of the 12 earlier destinations was missing or disabled. Created had no earlier destination. Delayed and Canceled could return to Created. Current states and disallowed forward skips were disabled with reasons.
- On the copied operating data, the initial two completed loads had members already active on a later load. Their Created options were enabled, but applying either correction returned `PERSON_ALREADY_ASSIGNED`. Boarding-to-Created succeeded on the two later loads. The existing browser fixtures had no such conflict and the unit suite explicitly expected the rejection.
- After the fix, the four copied loads all moved to Created through the browser. The hub kept the later active assignments and closed the affected historical groups in the correction audit. The working database was opened read-only to make the disposable copy.

The following menu availability was observed in both baseline fixtures with the hub connected and no active hold. The current state was disabled with “Current state.” Every other disabled option listed here showed “Advance one state at a time.” Forward moves may also be disabled by a hold, boarding flags, or counted assignments on cancellation.

| Starting state | Earlier options enabled | Other options disabled |
| --- | --- | --- |
| Created | None | Airborne, Landed, Completed |
| Boarding | Created | Landed, Completed |
| Airborne | Created, Boarding | Completed, Delayed, Canceled |
| Landed | Created, Boarding, Airborne | Delayed, Canceled |
| Completed | Created, Boarding, Airborne, Landed | Delayed, Canceled |
| Delayed | Created | Airborne, Landed, Completed |
| Canceled | Created | Boarding, Airborne, Landed, Completed, Delayed |

## Polish 1 demo and startup

- The fresh seed populated 13 fictional bookings on the Denver business date, with two empty untimed loads. Chromium confirmed the empty workload chart, unknown estimates, and eligible customers in the tray.
- On a disposable database, the CLI repeated the fresh seed, reset to the history-rich profile, repeated that seed, rejected a production-mode reset, then reset to a fresh day. It retained two timestamped snapshots. Unit checks also refused private, previously unmarked, and converted demo databases and compared the file bytes after refusal.
- The first production smoke run found that the web build deleted part of the compiled login renderer. Browser assets now build under `dist/client`, separate from the compiled renderer. Both modes then passed actual startup, browser sign-in, seven screens, and 12 hub read routes.

The final `npm run test:verify` completed with **251 Vitest tests across 12 files**, **58 Playwright tests**, and **two passing startup smoke modes**. The keyboard walkthrough, 20 layout configurations, and both 12-edge load-state matrices passed. The existing 18-seat board check measured 16.7 ms p95 at normal speed and 16.7 ms at 4× CPU slowdown. Other browser engines, screen readers, physical displays and devices, and an operating drop-zone network were outside this run.

## Polish 2 customer workflows and desktop alignment

The final `npm run test:verify` passed **261 Vitest tests across 15 files**, **60 Chromium tests**, and both development and production startup smoke checks. The layout matrix covered 1280, 1366, 1440, 1536, and 1920 CSS px at DPR 1 and 2 with 100% and 150% text. The keyboard-only tests covered the filters, media confirmation, tandem picker, and Appearance radio tiles. The media test also confirmed that a second session received the updated flyer slot without a refresh.

Earlier runs exposed a focus race when entering a load-state menu. The positioned surface now honors focus already inside it. The keyboard operating-day walkthrough passed four consecutive isolated runs and passed again during full verification. The existing drag check measured p95 at **16.7 ms** normally and **16.8 ms** at 4× CPU slowdown in the final run.

The Chromium capture runs passed at 1440 and 1920 CSS px, DPR 2. The audit and screenshots are stored with the project. Safari, Firefox, screen readers, physical displays, and live drop-zone hardware were outside this run. [Alignment audit](design/polish/audit.md) · [Screenshots](design/polish-2/README.md)

## One-command fresh demo

The final `npm run test:verify` passed 265 Vitest tests across 15 files, all 60 Chromium tests, and the development, production, and fresh-demo startup smoke checks. The fresh-demo smoke check created a missing database, restarted with a backed-up reset, enabled the four-minute timer, and turned it off in Admin. Command tests confirmed that production and unmarked files were refused, with their bytes and directory entries intact. A simulated clock verified generation and stopping. The smoke check used a temporary database path.

Earlier browser runs hit a focus assertion in the keyboard walkthrough and an ambiguous selector during a tray refresh. The flyer test now targets the tray control explicitly. The final run passed both tests.

## Polish 3 media indicator

`npm run test:verify` passed 265 Vitest tests across 15 files, all 61 Chromium tests, and the development, production, and fresh-demo startup smoke checks. The browser tests covered mouse and keyboard menu operation, package confirmation and focus return, the N filter, the display-only draggable tray indicator, and live Manifest updates in a second session. The geometry matrix verified first-line centers within 2 CSS pixels, compact chips, and horizontal fit at five widths across DPR 1 and 2 and 100% and 150% text.

Both screenshot runs passed five captures at DPR 2. The captures use the fictional history-rich demo. Firefox, Safari, screen readers, and physical touch devices were outside this run. [Before and after](design/polish-3/README.md)

## Load column ordering

`npm run test:verify` passed 270 Vitest tests across 15 files, all 65 Chromium tests, and the development, production, and fresh-demo startup smoke checks. The reorder cases covered transactional swaps on an upgraded database, locked slots, unchanged assignments and planned times, flag continuity and Undo, keyboard and menu moves, live updates, conflict recovery, reduced motion, and horizontal edge auto-scroll. The mouse case swapped open Loads 3 and 4 because Loads 1 and 2 are locked in the history-rich fixture.

The keyboard-only operating-day walkthrough passed. A separate `npx playwright test tests/e2e/polish-layout.spec.ts` run passed all 20 configurations, including the strict 40 CSS px handle minimum and title alignment at 1440 and 1920 px. The existing five-column, 18-seat person-block drag check measured 16.8 ms p95 at normal speed (72 frames) and 16.8 ms p95 at 4× CPU slowdown (70 frames).

An earlier full run hit a flyer-drag test that captured coordinates while the prior rejected drag was settling. The test now waits for that animation to finish and targets the flyer slot through Playwright. Safari, Firefox, screen readers, and physical touch devices were outside this run.

### Load ordering and check-in follow-up

The running demo hub on port 3001 returned an authenticated 404 for the reorder route. After restarting against the same database, authenticated submission of the current order returned 200 with the same versions. This probe did not reorder live loads or change any booking.

`npm run test:verify` passed 270 Vitest tests across 15 files, 66 Chromium tests, and all three startup smoke checks. Chromium checked the restart message when a hub returns a missing-route response. Development and production smoke checks verified the reorder route and confirmed that saving Paid clears the check-in warning while the separate overweight notice stays visible.

## Group bookings and preference groups

`npm run test:verify` passed 284 Vitest tests across 16 files, all 73 Chromium tests, and the development, production, and fresh-demo startup smoke checks. The Vitest cases covered placeholder creation and inheritance, size limits, guest add, remove and naming, member overrides, preference split, rename, cross-booking add, merge and leave, color reservation, release and reuse past ten, reschedule, dissolve and cancel, the plan builder (reused ranking and fit, simulated committed workload, existing empty slots, flyer order, fun jumpers and AFF, seat and instructor limits, unready exclusions, warnings leaving proposals unchanged), atomic apply with rollback, version conflicts, the grouped audit, Undo, route permissions, and migration from revision 11. The palette test checks 3:1 contrast on tray and card surfaces and simulated separation under protan, deutan, and tritan vision.

Chromium covered booking a party of five, naming and checking in guests, cluster ready counts, splitting a preference group, adding a customer from another booking, dragging the cluster header, changing a suggestion, applying, live updates in a second session, a racing-instructor conflict rejecting the whole plan, Undo, keyboard-only placement, reduced motion, and group-tab and cluster geometry at 1280, 1366, 1440, 1536, and 1920 px. The full-board drag measured 16.8 ms p95 at normal speed (72 frames) and 16.8 ms p95 at 4× CPU slowdown (70 frames).

A separate manual keyboard-only walkthrough of the booking form and preference menus was not run. Safari, Firefox, screen readers, and physical touch devices were outside this run.

## Mac Dock launcher

`scripts/macos/build-launcher.sh --install` built and installed the launcher. With no hub on port 3000, opening it started the demo hub in 5 seconds and showed the sign-in page in its window. A copy pointed at port 3099 and a scratch database answered the health probe, and quitting it stopped its hub and released the database lock both times. The first launch of a newly built copy took 42 seconds while macOS checked it; later launches took about 1 second. Sign-in, drag and drop, and dialogs inside the launcher window were not exercised.
