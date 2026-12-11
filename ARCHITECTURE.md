# Architecture

This document describes how Canopy Manifest is designed. Keep it current as decisions change. Where the code and this document disagree, fix whichever is wrong.

## 1. Goals and constraints

- The DZM can build and run a day of loads from one screen.
- Daily operations work on the drop zone network with no internet.
- One authoritative record of the manifest. Two writable copies are never allowed.
- Critical rules are enforced on the server, never only in the interface.
- The code stays simple. No microservices, no cloud infrastructure, and no speculative features.

## 2. System overview

```text
  DZM browser   Other browsers (later roles)
       \              /
        \  HTTP + SSE /          Local network (no internet needed)
         v            v
   +----------------------------------+
   |  Hub computer at the drop zone   |
   |                                  |
   |  Fastify server                  |
   |   - serves the React app         |
   |   - REST API (JSON)              |
   |   - SSE stream of changes        |
   |   - domain rules + permissions   |
   |            |                     |
   |         SQLite database          |
   +----------------------------------+
```

- The running hub uses one Node.js process and one SQLite database in WAL mode. It is the single source of truth.
- Browsers hold no authoritative data. They may keep the last loaded view in memory to show a stale-data state.
- The frontend and API share one origin. Assets and fonts are bundled, with no runtime CDN calls.
- Plain HTTP on the local network is acceptable for Build 1. A service worker and installable app are out of scope.
- The same code can run on a cloud host for demonstrations. Cloud hosting is not part of daily operation.

## 3. Components

### Server (`server/`)

- **API layer:** Fastify routes, request validation, authentication, and permission checks.
- **Domain layer:** manifest rules, capacity, eligibility, suggestion ranking, flag handling, workload, and turnaround estimates. Pure functions where possible, so Vitest can test them without a database.
- **Data layer:** SQLite access, migrations, and transactions.
- **Event stream:** after each committed change, publishes an event over SSE so open sessions refresh.
- **Audit log:** writes an audit event for every significant change in the same transaction as the change.

### Web (`web/`)

- **Manifest board:** load columns, block components, drag and drop, and type-ahead assignment.
- **Unassigned tray:** a strip under the status bar holding people not yet on a load.
- **Workload panel:** a fixed panel on the right listing instructors and their numbers.
- **Workload page:** a separate route with a daily summary, instructor cards, and chart and table views from the panel’s same workload feed.
- **Admin panel:** forms for fixed variables.
- **App scaffold:** the top app bar keeps the page title, date, hub connection, weather controls, and operator menu together. The left rail contains the existing route destinations.
- **Client state:** the server is the source of truth. The client refetches or patches from SSE events and never confirms a change before the hub acknowledges it.

### Shared (`shared/`)

Types, constants, and any rule that must give identical answers on both sides, such as block type definitions and validation schemas.

## 4. Data model

All records have an id, created and updated timestamps, and a version number. Money, if stored, is in integer cents. Weights are in integer pounds. Timestamps are stored in UTC and displayed in America/Denver.

| Entity | Purpose |
| --- | --- |
| Staff | Name, roles, instructor priority tier, availability status, media flyer qualification |
| Restriction | Operational restriction on an instructor, such as maximum passenger weight, no back-to-back loads, or a short operational note |
| Customer | Name, phone, jump type, reservation or walk-in, scheduled arrival, package, weight and measurement time, arrival status, waiver-signed checkbox, paid/owes flag |
| Package | Configurable item names and prices in cents |
| Aircraft | Name and seat capacity, separate from loads |
| Load | Aircraft, sequence, state, planned time, delay reason, state timestamps |
| Assignment | A block on a load: person, block type, optional parent assignment, state |
| Jump completion | One row per completed assignment, including block type, completion time, and measured passenger weight when applicable |
| Flag | Restriction or weight flag on an assignment, with a condition fingerprint, clearance actor and time, and retirement history |
| Readiness entry | Versioned aircraft, fueling, or instructor episode with status, estimate, recorded timestamps, and actor |
| Weather hold | Active state, reason, who set it, and when |
| Setting | Admin-configured values |
| Appearance setting | One hub-wide light theme seed, with an independent version and UTC timestamps |
| Demo dataset | A marker written with the seed in a dedicated demo database, including the seed profile |
| Audit event | Actor, time, action, and before/after summary, including booking schedule and status history |

### Block nesting

An assignment has an optional `parent_assignment_id`. A tandem passenger assignment must have an instructor assignment as its parent. Media flyers attach to a tandem passenger. Fun jumper and AFF assignments have no parent. Database constraints and server checks enforce both relationships.

## 5. Manifest rules

- **Capacity:** every assignment is one seat. The server rejects any change that makes a load exceed the aircraft's configured seat limit.
- **One active load per person:** a partial unique index prevents the same person from holding active assignments on two loads.
- **Instructor conflicts:** an instructor cannot hold overlapping loads. The check runs inside the assignment transaction.
- **One tandem passenger per instructor per load.**
- **Eligibility:** a customer must be arrived, weighed, waiver-signed, and not marked as owing before assignment.
- **Load states:** created, boarding, airborne, landed, completed, delayed, and canceled. The server enforces the forward graph and records every transition and correction. A delay requires a reason.
- **Boarding guard:** open flags block boarding.
- **Weather guard:** an active hold blocks forward moves to boarding and airborne. Landing, completion, and assignment edits remain available. Readiness estimates are advisory.

## 6. Concurrency and consistency

- Writes run in SQLite transactions. Use immediate write transactions for assignment changes so conflicting checks cannot interleave.
- Every mutable record carries a version. A client sends the version it last saw. If it is stale, the server returns a conflict response, and the client refreshes and shows a clear message. There is no silent last-write-wins.
- The UI marks a change as confirmed only after the server responds with success.
- Completing a jump is idempotent. Completions are unique by assignment and customer completions are unique by load and customer. A retry of a successful completion returns the recorded state.

## 7. Live updates

- The client opens one SSE connection to the hub.
- After each committed operational write, the server emits a topic without record details. Clients refetch the affected data. Hub reachability uses the public minimal health probe, the authenticated status request, and the SSE connection. Clients refresh on reconnect even if they missed events.
- If the connection drops, the client shows an unreachable banner, marks displayed data as stale with the last update time, and disables edits. It reconnects automatically and refetches. Reachability is tested with the hub itself, not with `navigator.onLine`.

## 8. Instructor suggestion algorithm

The suggestion is a ranked list for the DZM to choose from. It never assigns automatically.

1. Remove unavailable instructors and those with overlapping loads.
2. Group by priority tier. Tier 1 comes first, then tier 2. Tier 3 is opt-in and never suggested unless the DZM includes it.
3. Within a tier, sort by completed plus committed passenger weight, ascending.
4. Break ties by completed plus committed jump count, ascending.
5. Then by longest time since last completed jump.
6. Then by staff id, as a stable final tie-breaker.
7. Unavailable instructors, existing active assignments, overlaps, and excluded Tier 3 opt-ins are explained in the interface. Prospective restriction warnings are displayed separately from rank.

Definitions:

- **Completed:** jumps completed today. Counters reset at the configured operating day start in America/Denver.
- **Committed:** upcoming tandem passenger assignments without a completion record. Any assignment with a kept or voided completion stays out of committed totals. Moving a voided passenger to a new assignment creates a new commitment.
- **Average passenger weight:** total completed weight divided by completed jumps, defined as zero when there are none.

The workload unit is the tandem passenger completion record. The interface shows the inputs behind each rank. This is a prototype workload heuristic, not a validated measure of fatigue.

`GET /api/workload` returns the single snapshot consumed by both views. The hub computes the instructor totals once and reuses those results for ranking. The suggestion context is the earliest editable load by sequence with an open seat, using stable load IDs to break sequence ties. It uses the board’s default rank rules with tier 3 excluded and no passenger selected. The page derives summary totals, comparison data and shares directly from the snapshot. Both views refetch on SSE. The completed-load correction flow keeps or voids existing completion records transactionally, and the same feed drives every card, table, and chart.

## 9. Restriction flags

- Restrictions are soft preferences, because the call belongs to the instructor.
- When an assignment conflicts with a restriction, the assignment is allowed and a flag appears.
- The DZM clears a flag with one confirmation after speaking with the instructor. The clear is audited with actor and time.
- A customer weight above the configured overweight limit also raises a flag and shows the block in a darker shade.
- No injury diagnoses or medical details are stored.

## 10. Turnaround and readiness

- The next load is the earliest by sequence among created, delayed, and boarding loads. The board summarizes blockers for each load in that queue.
- Aircraft status and fueling timestamps are entered manually. After landing, the hub uses the actual load transition timestamp to start each assigned instructor’s next readiness episode.
- A manual estimate takes precedence. The hub uses today’s average only when the resource has the configured sample count and a recorded start milestone. It names missing inputs and preserves overdue estimates.
- Overall readiness is the latest blocker estimate, or unknown if any blocker lacks an estimate. With no blockers the hub shows **Ready now**.
- Fueling entries record timestamps only. The app supplies no quantities, thresholds, aircraft procedures, or operating advice.

## 11. Interface design language

[DESIGN.md](DESIGN.md) defines the visual language, motion catalog, and accessibility guardrails. The interface uses React primitives in `web/src/ui/` and CSS tokens mapped to Tailwind.

- Desktop first, with mouse and keyboard. High-contrast light theme that reads well in sunlight.
- Scratch-style blocks. The instructor is a C-shaped container with a header bar and an open mouth. The tandem passenger snaps into the mouth with visible indentation. Other blocks have notched tops and bottoms.
- Color tokens are defined in one place, with a color family per block type. A flagged block uses a darker shade of its family. Every flag also has an icon and a text label. Text on every shade meets WCAG AA contrast.
- Drop targets highlight during dragging. An invalid drop snaps back with the reason.
- Everything reachable by drag is also reachable by keyboard and by click-to-type assignment.

## 12. Security and permissions

- Authentication runs on the hub. There is no external identity provider.
- Roles are modeled now (DZM, front desk, instructor, pilot). Build 1 seeds and exposes only the DZM role.
- Every route other than login and `/health` requires an authenticated, authorized session, including built app assets. The hub serves the login form with inline local styles so it can load before authentication.
- `/health` supplies only `{"ok":true}` and is never cached. It exposes no customer or operational records.
- The DZM password is salted scrypt. Production start requires an enabled DZM and rejects the published demo password. The setup and reset CLIs accept passwords of at least 14 characters through hidden terminal input. Reset revokes all DZM sessions in the password write transaction.
- The login endpoint limits each direct client IP to 15 attempts per minute. The in-memory limit resets on process restart. Sessions have a fixed 12-hour lifetime and survive normal restart until expiry. Restore clears sessions.
- The host-only cookie uses HttpOnly, SameSite=Strict, and Secure when the connection is HTTPS. Same-origin checks protect browser writes, assets are same-origin, and CSP rejects remote resources and framing. The hub disables response caching, MIME sniffing, camera, microphone, and geolocation.
- Plain HTTP supplies no transport confidentiality or integrity. A device that can intercept or modify LAN traffic can read credentials, session tokens, or records. Use a restricted network and avoid public exposure. HTTPS with a server certificate trusted by the browser is future work.
- Logs exclude customer data and secrets.

## 13. Testing strategy

- **Vitest (domain and integration):** capacity, nesting, eligibility, ranking and ties, tier 3 exclusion, zero-jump averages, committed workload after moves and cancellations, flag lifecycle, daily reset, turnaround estimates, idempotent completion, version conflicts.
- **Playwright (workflows):** check in a reservation and a walk-in, build a load, take a suggestion, clear a flag, progress load states, apply a weather hold, two sessions competing for one instructor, hub-unreachable behavior, and operation with the internet disabled but the local network up.
- **Startup smoke:** launch the development watcher and compiled production process in sequence against temporary databases. Sign in through Chromium and request the protected app routes and data. Fail on a 5xx, uncaught browser error, or server error log.
- **Not automated:** testing on real tablets and the drop zone network. Record these as not performed unless someone does them.

## 14. Backup and restore

The hub uses SQLite in WAL mode. The backup command uses SQLite's online snapshot API, verifies the result, and publishes a standalone timestamped file. Restore holds an exclusive database-directory lock, verifies and migrates a working copy, discards its sessions, retains the previous database, and replaces the target file on the same filesystem. The hub and offline maintenance commands share the lock. Backup uses a separate lock so the hub can continue writing while restore and backup cannot overlap. See [backup and restore](docs/backup-restore.md).

Demo reset requires the marker introduced in migration 011 and a verified demo account. It checks these read-only while holding the database lock, saves a verified snapshot, and builds the replacement beside the target. It settles SQLite sidecars before the atomic rename. A legacy or private database remains ineligible even if it has previously contained demonstration data.

## 15. Repository layout

```text
server/src/api/        routes, validation, auth
server/src/domain/     manifest rules, suggestions, flags, readiness
server/src/db/         connection, migrations, queries
server/src/seed/       repeatable fictional seed data
web/src/               React app, UI primitives, state
scripts/               static design-token generation
shared/src/            shared types and schemas
tests/e2e/             Playwright specs
docs/                  demo script, backup and restore, roadmap
```

## 16. Decision log

| Decision | Reason |
| --- | --- |
| Local hub with one SQLite database | Unreliable internet at the drop zone, and one authoritative record |
| SSE instead of WebSockets | One-way updates are enough, and SSE is simpler |
| Strict priority tiers for suggestions | Full-time instructors rely on steady tandem work, and opt-in instructors must not be suggested by default |
| Soft restriction flags | The final call belongs to the instructor, but the DZM must acknowledge the issue |
| Single paid/owes flag | Keeps check-in thin without building payments |
| Unassigned tray at the top | Keeps the palette near the status bar and the load columns |
| Open flags block boarding | Makes clearing a flag a required step, not an optional one |
| Weather hold blocks boarding and airborne | A visible hold has to have an operational effect |
| Built-in Node SQLite driver on Node.js 24+ | Keeps the hub free of a separate SQLite driver or database service |
| Versioned accounts and 12-hour server-side sessions | Use salted scrypt password hashes and store only digests of opaque cookie tokens. The hub checks the current account on protected requests and revokes sessions on sign-out |
| Assignment identity uses a canonical person ID | Staff and customer references share an ID namespace. If a person has both records, they use the same ID. The active-assignment index covers both reference types |
| Composite foreign key for tandem nesting | The parent must be an instructor on the same load. Deferring the constraint lets future code move both blocks in one transaction |
| Terminal loads require closed assignments | Future state workflows must complete or cancel their active assignments in the same transaction before closing the load |
| Version checks, audit, and SSE at the write boundary | Change handlers read and check the version in the immediate transaction, include a safe audit summary, and emit the topic only after commit |
| Built assets served by Fastify in development and production | Vite rebuilds assets in development and every browser request uses the same origin and authentication rules |
| Separate client assets from compiled hub modules | Vite empties `dist/client` when building or watching. Compiled server and server-rendered UI modules stay in their own output trees so that clearing browser assets cannot invalidate `npm start`. |
| Midnight Denver default for the operating day | Gives the future daily reset a configurable baseline |
| Locally bundled Manrope and Material Symbols | The variable UI font and the icon subset total about 28.6 kB. The sign-in page embeds both fonts in its inline, CSP-hashed stylesheet. Authenticated screens use Vite assets |
| Accept measured weights from 40 to 500 lb inclusive | Rejects common entry errors while keeping the settings-based overweight indicator independent of eligibility. These bounds are input validation for the prototype |
| Timestamp the first recorded or changed weight on the hub | Preserves the measurement time on unrelated checklist edits. Clearing weight also clears its timestamp |
| Interpret booking times and date filters in Denver | Store UTC instants, reject times skipped by daylight saving, and use the earlier occurrence of a newly selected repeated local time. Date filters use Denver midnight through the next Denver midnight |
| Booking edits and check-in share one version | A canceled booking stays searchable with its history. Rescheduling preserves the checklist. Active assignments prevent canceling or invalidating a booking until the assignment is removed |
| Audit booking state and schedule without customer identity details | Summaries include the scheduled time, arrival status, measurement presence, waiver checkbox, and paid status. History uses the booking ID to fetch these events |
| Keep media flyer qualification on staff | Tray classification is independent of login roles. Dual-qualified staff appear once as an instructor. An eligible customer with the same canonical person ID takes precedence |
| Scope Today to its Denver calendar date and tray to all eligible unassigned customers | Search and Today use the scheduled date. The tray follows check-in and assignment state, including people who are already on site outside their scheduled date |
| Set the fictional booking date on first seed | Today is populated for a fresh demo. Rerunning seed keeps all existing bookings and their original schedules |

| Phase 3 load graph | Created → boarding, delayed, or canceled. Boarding → airborne, delayed, or canceled. Delayed → created, boarding, or canceled. Airborne → landed. Landed → completed. Completed and canceled are terminal. Delay requires a reason. Transition guards run in the same write transaction |
| Fictional 30-minute instructor overlap window | The configurable interval starts at each planned time. Adjacent intervals can touch. Completed loads retain their planned instructor windows and canceled loads release theirs |
| Assignment edits lock at airborne | Created, delayed, and boarding loads allow assignment and time edits. An assignment write checks the expected load version. Moves also check the source load and assignment versions |
| Move an instructor and their passenger as a group | Close the original assignment records and add replacement records in one transaction. Keeping the old records preserves historical nesting. Removing an instructor or canceling a load closes the affected records, so otherwise eligible people return to the tray |
| Complete every active assignment in one transaction | Snapshot the measured customer weight where available. Instructor records also carry their tandem passenger’s weight when paired. Future tandem workload aggregation should use tandem passenger records to count each jump once |
| Native drag and drop with keyboard placement | A keyboard user can use Pick and activate a destination slot or return a picked assignment to the tray. A searchable list of ordinary buttons also supports assignment without dragging |
| Reorder editable loads on the same aircraft | Permute the occupied open slots with version checks for the aircraft’s full open order. Planned times stay with their load IDs |
| CSS and Web Animations API for motion | Native drag follows the pointer. CSS handles snap, settle, and status fades. The Web Animations API returns rejected blocks and animates tray collapse. No motion dependency. Compared with Phase 3, the complete design pass added about 2.9 kB gzipped JavaScript and 2.9 kB gzipped CSS, plus the local fonts |
| Combine browser motion preference with the operating system | The browser-local System, Reduced, and Full modes are applied immediately. The OS reduced-motion setting takes priority. The helper cancels in-flight effects on reduction |
| Count tandem passenger completion records for workload | The linked instructor record is a companion. The passenger record supplies the snapshot weight and one completed jump |
| Start zero-jump wait at the Denver operating-day boundary | For a skipped DST time use the first valid minute. For a repeated time use its first occurrence. Recent weights are for the operating day. Time since last jump uses the latest record across days |
| Define back-to-back by adjacent noncanceled loads | Compare sequence order for one aircraft and Denver operating day, including completed loads with an instructor assignment |
| Operational notes prompt instructor confirmation | An active note raises a flag on every assignment for that instructor. The form excludes medical and customer details and the hub rejects recognizable sensitive patterns |
| Reconcile flags with each relevant write | An unchanged condition keeps its clearance. A changed or removed condition retires its previous flag, and a still-triggered new condition opens a new flag. Solo customer overweight flags appear on the customer block |
| Optional passenger context on ranked placement | The DZM can preview soft warnings and assign the pair in one transaction. The hub re-ranks to record an override, and still enforces hard assignment checks |
| Reserve 320 px for the Manifest workload pane | Keep the pane sticky beneath the tray and scroll columns horizontally. A focused or hovered instructor reveals recent weights, restrictions, and availability |
| Edit packages and staff in place | Keep references for existing bookings and assignments. Use availability or deactivate restrictions for records that no longer apply |
| Use a new versioned readiness episode after landing or a new fueling cycle | Preserve actual timestamps for historical samples. Landing starts instructor readiness without a second manual entry. Aircraft status stays manual |
| Count complete nonnegative samples with both timestamps in the Denver operating day | Group aircraft and fueling samples by aircraft and repack samples by instructor. Apply the average to that resource’s recorded starting milestone |
| Preserve an outstanding manual or historical estimate when overdue | Keep its time visible until readiness is recorded or the estimate is edited. Display estimate times at minute precision and list unknown inputs inline |
| Treat aircraft status and fueling timestamps as independent manual records | Starting and finishing a fuel record do not change aircraft status. A finished cycle clears the fueling blocker when it belongs to the current fueling status |
| Apply the single weather hold to boarding and airborne only | The existing guard checks it in the transition transaction. Landing, completion, and assignment edits remain available during an active hold |

| Default the built entry point to production | Stop startup when the DZM account is absent or still accepts the demo password. Demonstration and private setup paths are separate |
| Fixed 12-hour sessions and 15 sign-in attempts per client IP each minute | Persist session digests across normal restart. Password resets and restores require a new sign-in. A public health probe returns no operational data |
| Coordinate using local directory locks | Refuse restore and offline changes when the hub owns the database. A stale lock after a crash requires the operator to verify the process has stopped |
| Publish timestamped online backups and staged restores | Preserve the live database during validation and retain the previous file before replacement |

| Generate the default Material 3 roles at build time | Use the Canopy seed `#316347`, warm neutral and amber tertiary tones, fixed status roles, and separate block tones. Pin Material Color Utilities to 0.3.0. The normal build checks the committed CSS. Revision 1 adds runtime generation from the same source. |
| Retain Manrope and bundle variable Material Symbols | Chromium rendered the ten Manrope digits with equal widths at 32 px and weight 500 with tabular figures enabled. Manrope is 24,436 bytes. The local 27-icon subset adds variable fill and optical sizing and is 9,168 bytes. |
| Reserve 80 px for the navigation rail beside the desktop Manifest | Keep the workload panel at 320 px. The board uses 300 px columns at 1440 px and 320 px columns at 1920 px. When magnified to a narrow viewport the workload panel follows the board and each column stays horizontally reachable. |
| Gate the gallery at build time | `VITE_CANOPY_DESIGN_GALLERY=1` enables `/#design-gallery` on a signed-in development hub. The default build drops the gallery module and stylesheet. |
| Use stable hit regions during spatial feedback | Reserve the drag origin and the tandem target while showing the opening cue and moving neighbors with transforms. Apply actual layout changes when the manifest changes. Pass A’s normal production assets grew by 1.70 kB gzipped JavaScript and 3.98 kB gzipped CSS from the prototype tag. |

| Centralize motion in CSS and the Web Animations API | The helper reads the design tokens, samples damped springs into compositor easing curves, and replaces in-flight effects by channel. No runtime package. The helper-only wiring added 0.10 kB gzipped JavaScript with CSS unchanged. |
| Keep the local board preview pending until its receipt | SSE can arrive before the initiating HTTP response. Keep that tab’s Manifest, tray, and workload reads on the prior view while pending. Other sessions still refetch at commit. |
| Verify the full-board drag before expanding the catalog | At normal speed and at 4× Chromium CPU slowdown, the benchmark moves an assignment from a full load on a five-column board and verifies the new assignment. [Pass B measurements](docs/design/pass-b.md) |
| Separate group bookings from preference groups | A group booking holds the party’s contact, payment defaults, and whole-party reschedule or cancel. A preference group records who wants to fly together and drives color, tray clustering, and the placement plan. A booking starts with one preference group; the DZM can split, merge, rename, or add same-day customers from other bookings. Each customer belongs to at most one preference group. Grouping is visual only and never warns, flags, or blocks when members fly on different loads |

## 17. Deferred work

Earnings and payroll, expenses, media workflow, payment processing, waiver text and signatures, other role screens, customer kiosk, installable app with offline sync, public booking, cloud replication, and automated weather alerts. These are tracked in `docs/roadmap.md`.


### Revision 1 decision record

New loads may omit planned time and stay in sequence order. SQLite already allows NULL in `loads.planned_at` from migration 001, so existing databases need no scheduling schema change. When both times exist, the overlap window applies, including completed loads. When either time is absent, there is a scheduling conflict only if both loads are boarding or airborne. The unique active-person rule still applies in every load state. Back-to-back restrictions use aircraft and sequence within the operating day. Unscheduled loads use creation time to determine the operating day.

Package prices use formatted USD in the interface. Admin parses decimal strings exactly, with a $1,000,000.00 maximum. The hub accepts and stores integer cents.

Packages carry independent photos, video, and flyer flags, defaulting to false on existing rows. The demo preserves the original package IDs and adds five fictional media tiers. Flyer inclusion requires video. The tandem media indicator derives N, P, V, B, or U from the package attributes. The Customers filter accepts N and retains the older `none` query as an alias. Non-tandem bookings have no media indicator. The Customers, booking detail, and Manifest chips use the same anchored menu as load states. Assignment and package-change guards stay in the existing hub workflow.

A flyer occupies one seat and follows the tandem passenger through group moves and removals. The additional media-parent foreign key and triggers preserve the original instructor nesting constraint and historical IDs. An editable legacy load releases its standalone flyers during migration. Completed records retain their previous shape. Staff scheduling checks both instructor and media flyer assignments. The missing flyer indicator is advisory.


### Revision 1 load corrections

Forward transitions retain their existing graph and guards. A DZM may rewind to any earlier progression state. A delayed or canceled load can return to Created. Canceled loads reopen empty because cancellation already returned their assignments to the tray. Only later progressed loads on the same aircraft are eligible for a reset. The client sends their versions, and the hub rejects a stale choice. Delay and cancellation on other loads are preserved.

Reopening a completed load with recorded jumps requires a choice. Keeping its completions locks the restored assignments and their containing group until the counted jumps are voided. If anyone in a historical group is active elsewhere, close that group’s historical assignments and retain the existing active assignment. Keeping or voiding completion records applies independently of crew restoration. The workload excludes voided records and avoids counting retained jumps as committed. A later completion reuses the unique historical record. Corrections, following resets, historical releases, and void records share one transactional audit group. Milestones later than the target state are retained in the audit and cleared from the current load. Landing-derived estimates ignore superseded timestamps. The correction preserves capacity, eligibility, nesting, and the one-active-assignment rule.

The far-right New load tile posts an untimed load, selects the first configured aircraft in the same stable order as the form, and focuses the new column once the hub acknowledges it. The separate create form remains available.

The operation has one versioned turnaround checklist. A landing or manual reset clears it in a transaction. Checked, unchecked, and not-needed states are explicit, with not-needed items excluded from progress. The DZM configures order, labels, and visibility in Admin. Readiness values are supporting context and never change checklist marks.

### Revision 1 workload and appearance decisions

- **Inline SVG charts.** The share donut uses eight theme-derived hues in alternating dark and light tones. Thin surface gaps separate all slices, including the seam when an odd number of slices uses the same tone on either side. Validation checks contrast against the gap and chart surface, as well as dark-to-light boundaries. Comparison bars use labels and a stripe pattern for committed weight. Each chart has focusable values and a table alternative. SVG geometry uses the existing effects spring helper and updates immediately under reduced motion. No chart dependency is bundled.
- **Production bundle size.** Vite reported 12.08 kB gzipped for the dedicated Material Color Utilities 0.3.0 chunk. Total gzipped JavaScript rose from 97.12 to 115.24 kB, including the palette runtime and all Part B application code. Gzipped CSS rose from 14.02 to 14.93 kB.
- **Shared theme source.** `shared/src/theme-palette.ts` supplies the build, hub, browser preview, and chart categories. The seed selects hues and chroma, with contrast-safe light and dark tones. The checks reject a palette that fails required text, state-overlay, focus, semantic, block, or chart pairs. Fixed semantic colors remain identical across seeds. Low-contrast seed colors such as white are mapped to safe tones before validation.
- **Versioned appearance setting.** Migration 010 adds a singleton seed with version and timestamps. Only the DZM can save it. The hub checks version and writes the setting and audit together, then announces the change on the settings topic. Authenticated status reads carry the current seed and version.
- **Palette before paint.** The hub caches validated CSS in memory by seed and includes it in the document head for each load. The style is covered by a CSP hash. An arriving tab starts with the current hub palette, including when the application script has yet to load. Open tabs apply the next validated palette through the motion helper, with immediate updates when reduced motion is active or view transitions are unavailable.

### Instructor rank explanations

The picker, Workload cards, and Manifest workload panel show the reason for each result. The hub derives explanations from the existing ranked list and assignment context. It retains the established tier, total weight, jump count, wait, and staff ID ordering.

### Tandem passenger recommendations

For an instructor’s tandem slot, eligible unassigned passengers are ordered by distance from the complementary peer percentile of completed plus committed weight. Exclude unavailable and Tier 3 peers, with the slot instructor always included. Equal weights share their mean percentile. Break equal fit by earliest recorded arrival or check-in, then stable customer ID. Integer-scaled percentiles preserve exact ties. Warnings are evaluated after sorting and normal assignment checks still apply.

Use the shared English pluralization helper for count-dependent copy, including server readiness messages and browser labels.

### Demo arrivals

On a marked demo hub running in development, open **Admin → Demo tools** to add 1–20 unassigned fictional arrivals for the current Denver day. The optional automatic timer adds one arrival every 2–10 minutes while the hub runs. The timer starts off by default. A valid `CANOPY_DEMO_AUTO_ARRIVALS` interval starts it on marked demo hubs in development. Stop the hub before running `npm run demo:reset`. Reset backs up the generated arrivals, starts a new dataset, and the next hub process uses its startup configuration. Production and unmarked databases reject demo-tool requests. The hub audits batches and timer changes with a demo-tools marker and no customer details.

### Customer filter menus

Customer filters use hash-route query parameters and validated hub queries. The browser back and forward controls restore the prior selections. Load states and filters share the top-layer anchored menu surface, including its keyboard handling and reduced-motion entrance.

### Media changes after booking

The hub shares package restriction text and predicates with the browser and enforces them again inside the versioned booking transaction. A dedicated package update may mark an assigned customer Owes to record the add-on charge while preserving the existing assignment. The current check-in rules still govern new assignments and crew restoration. Historical flyer attachments keep their package requirement so correcting a completed load cannot recreate an invalid group. Package audit summaries store package IDs and paid status alongside the existing checklist summary. The Customers change topic refreshes the Manifest and open booking views.

### Desktop alignment

Form outlines, icon labels, and radio swatches share geometry in the UI primitives. Workload profiles use CSS subgrid for corresponding sections and charts keep their existing SVG and table implementations. The anchored surface repositions when its contents change, including when the hub returns picker results. The [desktop audit](docs/design/polish/audit.md) records the before and after review.

`npm run dev:fresh` shares the demo reset implementation and defaults to a separate demo file. It checks the marker and original demo account without creating WAL sidecars, then repeats validation under the hub lock before opening the writable connection. Missing files are seeded and installed without overwriting a file that appears during setup. The startup timer uses the same audited configuration path as the Admin switch.

### Transactional load ordering

The ordered open-load IDs and their versions form one reorder request per aircraft. Under the immediate transaction, the hub checks the full open set, stages only moving rows in unused positive sequence slots, and then writes their final numbers and versions. This avoids transient collisions even on databases enforcing a unique aircraft and sequence index. Readiness is derived from the same transaction snapshot. SSE publishes the committed load topic and any related flag changes. The one reorder audit group contains both ID and label snapshots and the flag reconciliation entries. An exact Undo identifies that group and checks the resulting versions before restoring a previously cleared condition.

The client previews motion on the existing column elements and retains the committed board snapshot until acknowledgment. Pointer drops, keyboard drops, menu moves, and Undo all use the same versioned endpoint. The drag payload is distinct from a person block. Planned-time notices compare the displayed order among non-canceled loads on the same aircraft. The client uses shared motion tokens and a static outline under reduced motion.

### Booking groups and flight preferences

A `group_bookings` row identifies the caller’s party, supports booking-wide changes, and retains a monotonic guest number. A separate `preference_groups` row owns the Denver day, display name, color slot, and short label. Its color slot is released when no active members remain or every remaining member has a counted completion and no active assignment. A correction can reactivate the group and allocate a color from the day’s current pool. Each customer can reference one of each. Moving or merging preferences does not change their booking. A group booking starts with one preference group, and a preference group can span bookings on the same Denver day.

Group records have versions and UTC timestamps. A guest placeholder keeps a distinct customer ID and checklist. Until naming, it uses the caller’s current contact and adds Guest name to the eligibility prerequisites. Guest numbering stays unique after cancellations. Named guests can keep the caller’s contact or supply their own. Dissolving preserves booking links for history and copies the current contact into the member’s record. When a whole-booking reschedule crosses days, intact preference groups move with it. For a mixed preference group, only the rescheduled members leave it. Single booking edits detach the member’s preference when the Denver day changes.

Group writes validate record versions in the change transaction and record only IDs, counts, and approved customer summaries. Package compatibility uses catalog jump type where defined and always limits media packages to tandem. Existing untyped packages remain general purpose. The configurable size limit defaults to 20 and accepts 2 through 100.

The group placement preview is a pure domain calculation over an operational snapshot. It calls the existing instructor ranker and passenger-fit functions and enters each proposed pair into the next iteration’s committed workload. Existing instructor assignments with an empty slot come into the same rank calculation. The hub picks flyers by assigned count in the current operating day and then name. Apply rechecks versions and uses the board’s existing person, nesting, capacity, and overlap checks inside one transaction. Placement and its flag changes share an audit group. Undo validates the original audit receipt and removes only the assignments created by that placement.
