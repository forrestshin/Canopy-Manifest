# Canopy Manifest: Prototype Spec (Build 1)

Project description for Codex. Prepared December 5, 2026.

## 1. Objective

Build a working prototype of the Canopy manifest system for a tandem-focused skydiving drop zone. The primary user is the DZM (drop zone manager), who builds loads on a block-based manifest screen.

This is a class project. Success means a running, persistent, demonstrable application used by one real drop zone user. A user feedback log is part of the deliverable.

Do not stop at a plan, mockups, or buttons that simulate behavior. Data must persist, workflows must connect, and the rules below must be enforced on the server.

Inspect the existing repository and follow its instructions before changing anything. Make routine implementation decisions independently and document them. Ask only about missing information that blocks implementation.

## 2. Scope

### In scope

- DZM-first manifest screen with block-based loads.
- Thin customer and check-in layer feeding the manifest.
- Instructor workload panel and ranked assignment suggestions.
- Restriction flags that the DZM must clear.
- Turnaround and readiness estimates, plus a manual weather hold.
- Admin panel for fixed variables.
- Live updates across open browser sessions.
- Seed data, tests, backup and restore notes, and a demo script.

### Deferred (record in the roadmap, do not build)

- Earnings, expenses, payroll, and CSV export.
- Media capture, editing, and delivery.
- Payment processing of any kind, including simulated payments.
- Demonstration waiver text and signature capture.
- Front desk, instructor, pilot, and accountant screens, and the customer kiosk.
- PWA, service worker, IndexedDB drafts, outbox sync, and conflict-resolution UI.
- Public booking, cloud replication, and automated weather alerts.
- Aircraft weight-and-balance, dispatch, or fuel advice. Never imply the manifest is a certified dispatch tool.

## 3. Architecture

Use a local hub that is a plain web application. The drop zone has unreliable internet, so the manifest must work over the DZ wifi with no internet.

- One Node.js, TypeScript, and Fastify server with one SQLite database, running on a laptop or mini-PC on the DZ network. The same code may also run on a cheap cloud host for the class demo.
- React, TypeScript, Vite, and Tailwind CSS for the frontend, served from the same origin as the API. Bundle all assets and fonts locally. No runtime CDN requests and no cloud authentication.
- SQLite with migrations and transactions. The hub is the single authority for all records.
- Server-sent events push changes to every open session so a move on one screen appears on the others.
- Plain HTTP on the LAN is acceptable. No PWA, service worker, or trusted-HTTPS requirement.
- If the browser cannot reach the hub, show a prominent unreachable banner, display the last loaded data labeled as stale with the last-update time, and disable every edit. Never present a change as saved without hub acknowledgment. Test real reachability, not only navigator.onLine.
- Enforce permissions on the server. Seed and build only the DZM role now, but model roles (DZM, front desk, instructor, pilot) so later screens need no data-model rework.
- Vitest for domain logic and Playwright for the demo path. Commit the lockfile and use compatible stable dependencies.
- Do not expose customer or operational records through unauthenticated endpoints, and keep customer data out of logs.

## 4. Data model

Model these as related persistent entities with server-side validation and database constraints for critical invariants:

- **Staff:** name, roles, instructor priority tier, availability status (available, on break, unavailable), and operational restrictions.
- **Customer:** name, phone, jump type, measured weight in pounds with measurement time, arrival status, waiver-signed checkbox, and paid/owes flag.
- **Package or price list:** configurable item names and prices in integer cents. Prices are display data only. The booking carries just the paid/owes flag.
- **Aircraft:** name and seat capacity, kept separate from loads.
- **Load:** aircraft, sequence number, state, planned time, delay reason, and state timestamps.
- **Assignment (block):** load, person, block type, optional parent assignment (for tandem passengers under an instructor), and state.
- **Restriction flag:** assignment, restriction that triggered it, status (open or cleared), cleared by, and cleared at.
- **Readiness entry:** aircraft, fueling, and instructor items, each with status, optional manual estimated-ready time, and actual milestone timestamps.
- **Weather hold:** active flag, reason, who set it, and when.
- **Settings:** all admin-configured values.
- **Audit event:** actor, timestamp, action, and before/after summary for assignment changes, flag clearing, state transitions, delays, weather holds, and settings changes.

Use integer cents for money and integer pounds for weight. Store timestamps in UTC and render operational dates and times in America/Denver. Use pounds with explicit units in the interface. Each record carries a version number, and the server rejects writes against a stale version with a clear conflict response.

## 5. Manifest rules

### Block types

- **Instructor:** a container block. The tandem passenger is nested inside it.
- **Tandem passenger:** a child block. It must sit under exactly one instructor.
- **Media flyer, fun jumper, AFF jumper:** separate top-level blocks in a load. A media flyer is not a child of an instructor.
- One instructor takes at most one tandem passenger per jump.

### Capacity

Every person takes one seat. An instructor with a passenger and a media flyer uses three seats. The seat limit is configurable per aircraft in the admin panel. The first user's limit is 18. The server rejects an assignment that would exceed capacity and returns the reason. Label capacity as a scheduling aid.

### Load states

Created, boarding, airborne, landed, completed, delayed, and canceled. Enforce a valid transition graph on the server and record every transition with actor and time. A delay requires a reason.

### Integrity

- A person cannot be assigned to two active loads at once.
- An instructor cannot be assigned to overlapping loads.
- Assignment changes apply transactionally on the hub, and the UI shows them as confirmed only after hub acknowledgment.
- Two sessions competing for the same instructor or seat: the loser receives a clear conflict message and the screen refreshes.
- Completing a jump twice must not double-count workload.
- Moving or canceling an assignment updates committed workload immediately.
- A customer is eligible for assignment only when arrived, weighed, waiver signed, and not flagged as owing. Show missing prerequisites on the block and let the DZM see why.

## 6. Manifest screen and design language

### Layout (desktop first, mouse and keyboard)

- **Top status bar:** date, connection status, weather hold toggle and banner, and navigation to Today, Customers, Manifest, Workload, and Admin. A weather hold must be visible on every screen.
- **Unassigned tray:** a strip directly under the status bar holding every checked-in or available person who is not on a load, shown as blocks in their type color. It works like the Scratch block palette: drag from the tray into a load, and a removed or canceled assignment returns to the tray. The tray also acts as a to-do list.
- **Load columns:** loads side by side like a board, scrolling horizontally when needed. Each column header shows the load number, state, seats used out of capacity, and estimated readiness.
- **Workload panel:** on the right of the Manifest. It shows tier, status, completed jumps, total and average passenger weight, time since the last jump, and committed workload. Hovering or focusing an instructor shows recent weights and restrictions.

### Scratch-style blocks

- The instructor block is a C-shaped container with a header bar and an open mouth. The tandem passenger snaps into the mouth with visible indentation, so the parent-child relationship is unmistakable.
- Other blocks have notched tops and bottoms that stack in the load column.
- Drop targets highlight while dragging. Invalid drops snap back and show the reason (for example, capacity reached or customer not ready).
- Each block shows name, weight with unit, and readiness icons. Every status uses an icon and text label alongside color.

### Color system

High-contrast light theme, readable in sunlight, with a calm operations look and restrained greens. Define color tokens in one place.

- Each block type has its own color family. Tandem passenger uses green. Choose distinct families for instructor, media flyer, fun jumper, and AFF that remain clearly separate.
- Normal blocks use the regular shade of their family. A flagged block uses a darker shade of the same family, for example a tandem passenger over the weight limit.
- Flags always carry an icon and a text label, never color alone. Meet WCAG AA contrast for text on every shade.

### Assignment interactions

- Drag and drop between the tray, loads, and instructor containers.
- Or click an empty slot and start typing. An autofill list suggests matching people. For an instructor slot, the list is the ranked suggestion, with the inputs behind each rank shown inline.
- All controls must be keyboard-accessible, with large enough click targets.

## 7. Workload suggestions

Workload resets daily at the start of the operating day in America/Denver.

1. Exclude unavailable instructors and those who fail hard scheduling rules (overlapping loads).
2. Instructor priority uses **strict tiers**, set per instructor in the admin panel. Tier 1 (for example, full-time instructors who rely on steady tandem work) is suggested first. Tier 2 is secondary. Tier 3 is opt-in only: such instructors, for example an owner who prefers not to jump tandem, are never suggested unless the DZM chooses to include them.
3. Within a tier, rank by completed plus committed passenger weight, then completed plus committed jump count, then longest waiting since last completed jump, then a stable final tie-breaker (staff ID).
4. The result is a ranked recommendation. The DZM makes the final choice and may override with an optional reason. Never auto-assign.
5. Unavailable instructors, existing active assignments, overlaps, and excluded Tier 3 opt-ins are explained in the interface. Prospective restriction warnings are displayed separately from rank.
6. Show the inputs behind each suggestion. Describe this as a prototype workload heuristic, not a validated measure of fatigue.

### Workload page

The Workload route has its own screen. It uses the same live hub snapshot and instructor workload calculation as the Manifest panel.

- Show today’s completed jumps and total and average passenger weight, assigned and available instructors, and the top suggestion and rank inputs for the next editable load with a seat available. Include zero averages when there are no completed jumps.
- The share donut switches between jumps and weight and between completed and committed. The center shows the total. Each legend entry shows instructor, value, and percentage. Zero totals show an empty ring and an explanation.
- Group completed and committed passenger weight by instructor on a common bar scale. Label both rows and distinguish committed weights with a stripe pattern.
- Instructor cards show name, tier, status, current suggestion rank, restrictions and open flags, time since last jump, recent passenger weights, and separate completed and committed numbers.
- Each chart has a text summary and table alternative. Slices and bars are keyboard focusable with readable values. Use theme-derived categorical colors, surface gaps, and 3:1 or higher contrast at the visible boundaries. Animate value changes with the design tokens and provide static geometry in reduced motion.
- A kept completion contributes once to completed totals. A voided completion contributes neither to completed totals nor to committed workload while that same historical assignment remains on the board. A new assignment counts as a new commitment. Re-completing reuses the existing completion identity.

## 8. Restriction flags

Restrictions are soft preferences because the call belongs to the tandem instructor. Authorized staff enter operational restrictions, such as a maximum passenger weight or no back-to-back loads. Do not collect injury diagnoses or medical details.

When an assignment conflicts with a restriction, the assignment is still allowed and a flag appears on the instructor block. The DZM talks to the instructor, then clicks the flag and confirms with one button. The clear is recorded with actor and time. A load cannot move to boarding while it has open flags. Customer weight over the configured overweight limit also produces a flagged (darker) block and the same clearing flow.

## 9. Turnaround and readiness

- Track readiness blockers for the next load: aircraft, fueling, and instructor.
- Staff can enter an estimated ready time for each item and record actual milestone timestamps.
- The estimate combines manual entries with the day's historical averages, such as average landing-to-ready time. Require a minimum number of samples (configurable, default 3). Until then, show unknown and name the missing input. Do not invent precision.
- Show what is blocking the next load and the earliest estimated readiness time when enough information exists.
- Fueling is recorded manually only. Do not recommend shutdown thresholds, fuel quantities, reserves, or aircraft procedures.
- A manual weather hold prevents forward moves to boarding or airborne until it is lifted. It is visible on every screen with the reason and who set it. Automated weather alerts are deferred.

## 10. Admin panel

The DZM edits these fixed variables, each validated on the server and logged in the audit history:

- Aircraft seat capacity (the first user's value is 18).
- Overweight limit in pounds (default 220), and any related weight thresholds.
- Package and price list. Edit and display prices in USD and store them in integer cents.
- Instructor priority tier (1, 2, or 3) per instructor.
- Staff roster, availability, and operational restrictions.
- Turnaround minimum sample count.
- Operating day start time for the daily reset.

**Appearance** provides eight named presets including Canopy green, a custom picker and validated hex field, a live preview with a contrast result, and a reset to the default. The light palette derives its primary, secondary, tertiary, neutral, surface, and container roles from the seed at runtime. Block families, flagged shades, status colors, and media badge colors stay fixed. The hub rejects any generated palette that fails required WCAG AA checks. Appearance is DZM-only, versioned, audited, and synchronized through SSE. The hub supplies cached, validated tokens before first paint. Applied theme changes briefly crossfade in compatible browsers and appear immediately in reduced motion.

Sample limits in seed data are fictional and configurable. Never imply any limit came from a real drop zone.

## 11. Customers and check-in (thin layer)

- Create reservations by phone and walk-ins, each with name, phone, jump type, scheduled date and arrival time, and package.
- Check-in checklist: arrived, weight measured (pounds, with time), waiver signed (checkbox), and paid/owes. The checklist shows whether the customer is ready for assignment.
- The paid/owes value is a single flag on the booking. There are no payment records or balances in this build.
- Cancel or reschedule without deleting history.

## 12. Testing and verification

Use Vitest for domain behavior:

- Capacity, nesting, and eligibility rules.
- Ranking within and across tiers, including ties, zero-jump averages, and tier 3 exclusion.
- Committed workload after moving or canceling, with no double-counting on repeated completion.
- Flag creation, clearing, and the boarding block.
- Daily reset and turnaround estimates, including the unknown case.
- Workload totals and shares at zero, comparison of completed and committed numbers, and keep, void, and re-complete outcomes.
- Theme API permissions, versions, audit, and contrast for every preset, a large set of custom seeds, and the unchanged semantic roles.

Use Playwright for the demo path: check in a reservation and a walk-in, build a load, take a suggestion, clear a flag, progress states, apply a weather hold, and confirm two sessions cannot double-book the same instructor. Also verify that edits are disabled when the hub is unreachable and that the app keeps working with the internet off but the LAN up.

Compare each instructor across both workload views. Verify chart metric and table switching, correction outcomes and theme updates in two sessions, first-paint colors, keyboard access, reduced motion, and desktop layouts at 1440 and 1920 px.

Document a hub database backup and restore procedure and test it on the seed data. Report checks that could not be performed (for example, real tablet or LAN testing) as not performed. Do not claim unperformed checks passed.

## 13. Seed data

The default fictional seed creates about 12 unassigned bookings for the current Denver day. It includes reservations, walk-ins, varied check-in states, five media package options, a passenger over the weight threshold, fun jumpers, AFF, four instructors across tiers 1 to 3, two media flyers, and one 18-seat aircraft. Start with two empty, untimed loads in Created and no jump, readiness, or weather hold history. The history-rich option provides four varied loads, completed jumps, and readiness samples dated relative to today. Rerunning preserves existing work. Resetting requires a marked demo database, takes a timestamped backup, and replaces it with the selected seed.

## 14. Build sequence for Codex

Document the architecture and sequence first, then build in working increments. Design the record-version and live-update strategy at the start.

1. Hub foundation: repository, migrations, authentication, DZM seed account, app shell, status bar, and SSE plumbing.
2. Customers and check-in: bookings, walk-ins, checklist, and the tray feed.
3. Manifest core: loads, block nesting, capacity, drag and drop, type-ahead assignment, conflicts, and state transitions.
4. Workload and flags: workload panel, tiered ranking, restriction flags, and the admin panel.
5. Readiness and weather: blockers, turnaround estimates, and the weather hold.
6. Hardening: tests, hub-unreachable behavior, backup and restore, seed data, README, and demo script.

## 15. Deliverables

- A runnable application with migrations and seed data, plus README.md and ARCHITECTURE.md in the project root.
- Setup and startup instructions, and the demonstration account.
- Backup and restore instructions.
- A short demo script.
- Test results and honest limitations.
- A roadmap covering earnings and payroll, media, payments, other roles, PWA offline sync, and remote delivery.
- A user feedback log for the real drop zone user.

Do not add nonfunctional buttons or pretend unfinished features work. Identify deferred features explicitly.

## 16. Default decisions

These defaults apply where the requirements leave a choice open. Change any of them during review.

- The unassigned tray sits at the top, under the status bar.
- A load cannot move to boarding while it has open restriction flags.
- An active weather hold blocks boarding and airborne transitions.
- Fixed three-tier priority, with the tier count fixed in code.
- A minimum of three samples before showing a turnaround estimate.
- Instructors take at most one tandem passenger per load.


### Revision 1 scheduling

New loads may omit planned time and stay in sequence order. SQLite already allows NULL in `loads.planned_at` from migration 001, so existing databases need no scheduling schema change. When both times exist, the overlap window applies, including completed loads. When either time is absent, there is a scheduling conflict only if both loads are boarding or airborne. The unique active-person rule still applies in every load state. Back-to-back restrictions use aircraft and sequence within the operating day. Unscheduled loads use creation time to determine the operating day.

Package prices use formatted USD in the interface. Admin parses decimal strings exactly, with a $1,000,000.00 maximum. The hub accepts and stores integer cents.

Packages carry independent photos, video, and flyer flags, defaulting to false on existing rows. The demo preserves the original package IDs and adds Standard, Photos, Video, Photos and video, and Ultimate. Ultimate is the demo flyer package. Flyer inclusion requires video. Every tandem booking shows N for no media, P for photos, V for video, B for both, or U for Ultimate. A tandem booking with no package also shows N. The Customers Media column, booking detail, and Manifest use compact chips with a package menu where changes are permitted. Tray indicators are display-only. Fun jumper and AFF bookings have no media indicator. Customer details show the package name in words. Customers and Manifest both provide a Media key.

A flyer occupies one seat and follows the tandem passenger through group moves and removals. The additional media-parent foreign key and triggers preserve the original instructor nesting constraint and historical IDs. An editable legacy load releases its standalone flyers during migration. Completed records retain their previous shape. Staff scheduling checks both instructor and media flyer assignments. The missing flyer indicator is advisory.


### Revision 1 load corrections

Forward transitions retain their existing graph and guards. A DZM may rewind to any earlier progression state. A delayed or canceled load can return to Created. Canceled loads reopen empty because cancellation already returned their assignments to the tray. Only later progressed loads on the same aircraft are eligible for a reset. The client sends their versions, and the hub rejects a stale choice. Delay and cancellation on other loads are preserved.

The state menu lists every state and explains unavailable choices. Forward weather and flag guards do not apply to backward corrections. When later loads have progressed, one dialog offers Reset following loads, Keep as they are, or Cancel. If completed jumps are affected, that same dialog asks to keep them counted or remove them from workload until re-completion. Otherwise a backward correction with no decisions takes effect immediately. The audit records actor, time, and transition without requiring a reason field.

Keeping completions locks restored assignments and their containing groups until the DZM uses Void this jump. An entire historical group stays off the reopened load if one of its members already has an active assignment elsewhere. The existing active assignment remains in place. The hub preserves the original rows and applies the keep or void decision to their completions. Voiding records actor, time, and why, and preserves the completion identity. Corrections, following resets, released historical assignments, and void records share one transactional audit group. Milestones later than the target state are retained in the audit and cleared from the current load. Landing-derived estimates ignore superseded timestamps. The correction preserves capacity, eligibility, nesting, and the one-active-assignment rule.

The far-right New load tile posts an untimed load, selects the first configured aircraft in the same stable order as the form, and focuses the new column once the hub acknowledges it. The separate create form remains available.

The operation has one versioned turnaround checklist. Default items are Packers ready, Instructors ready, Media ready, Fuel ready, and Aircraft ready. The menu shows progress and nearby chips summarize checked items. A landing or manual reset clears it in a transaction. Checked, unchecked, and not-needed states are explicit, with not-needed items excluded from progress. The DZM configures order, labels, and visibility in Admin. Readiness values are supporting context and never change checklist marks. Corrections leave all readiness and turnaround entries intact.

### Instructor rank explanations

The picker, Workload cards, and Manifest workload panel show the reason for each result. The hub derives explanations from the existing ranked list and assignment context. It retains the established tier, total weight, jump count, wait, and staff ID ordering.

### Tandem passenger recommendations

For an instructor’s tandem slot, eligible unassigned passengers are ordered by distance from the complementary peer percentile of completed plus committed weight. Exclude unavailable and Tier 3 peers, with the slot instructor always included. Equal weights share their mean percentile. Break equal fit by earliest recorded arrival or check-in, then stable customer ID. Integer-scaled percentiles preserve exact ties. Warnings are evaluated after sorting and normal assignment checks still apply.

Use the shared English pluralization helper for count-dependent copy, including server readiness messages and browser labels.

### Demo arrivals

On a marked demo hub running in development, open **Admin → Demo tools** to add 1–20 unassigned fictional arrivals for the current Denver day. The optional automatic timer adds one arrival every 2–10 minutes while the hub runs. The timer starts off by default. A valid `CANOPY_DEMO_AUTO_ARRIVALS` interval starts it on marked demo hubs in development. Stop the hub before running `npm run demo:reset`. Reset backs up the generated arrivals, starts a new dataset, and the next hub process uses its startup configuration. Production and unmarked databases reject demo-tool requests. The hub audits batches and timer changes with a demo-tools marker and no customer details.

### Customer filters

The Customers list combines name search with Denver date, check-in status, jump type, media letter, and payment filters. The hub applies the intersection. Missing steps means an arrived customer with incomplete check-in. Ready means an eligible customer without an active assignment. An active assignment satisfies On a load. Relative dates resolve on the hub. The URL retains the filter selection and the list announces its result count.

### Changes to tandem media packages

The booking list, booking detail, and passenger block offer a package change menu. The confirmation shows the package names, dollar difference, and paid or owes choice. A price increase resets the suggested choice to Owes for a previously Paid booking. Package and payment update together with a version check and audit. An attached flyer, including a retained historical attachment, prevents replacing the flyer package with one that excludes flyers. Adding a flyer package requires a load that has yet to depart. Non-flyer add-ons are available after the jump when no flyer is attached. A pending payment affects eligibility for future assignment and leaves existing assignments in place.

### Load order

Load IDs are stable across reorders. Within one aircraft, Created, Delayed, and Boarding loads can exchange the sequence slots they already occupy. Airborne, Landed, Completed, and Canceled loads keep their numbers. Crews, assignments, planned times, milestones, and earlier audits stay with each load ID. The hub validates the entire editable order and all expected versions before applying it in one transaction. A current-version request for the existing order causes no write or broadcast.

The reorder audit records previous and current labels with their load IDs. The hub reconciles adjacency flags using the new sequence and refreshes the next-load readiness projection. An unchanged adjacency keeps its cleared flag and displays the current load numbers. Undo uses the same endpoint with the previous order and post-change versions. It can restore cleared adjacency flags retired by that reorder. Weather and boarding rules continue to apply to their respective transitions.

The Manifest supports dragging the load handle, keyboard pickup and drop, and Move earlier or Move later in the load menu. The carousel scrolls near its edges during a drag. A planned-time inversion marks both affected non-canceled headers without changing either planned time. Open flags on a load that is already boarding are visible advisories. Displayed numbers change after acknowledgment, and Undo submits the previous order with current versions.

### Group bookings and preference groups

A DZM can book at least two people using the caller’s details. Guests inherit the caller’s schedule, jump type, package and payment defaults, and keep independent check-in records. A placeholder remains ineligible until named. Adding a guest produces a new numbered placeholder. Removing a guest cancels the guest’s booking. Group rescheduling and cancellation preserve the existing active-assignment guards. Dissolving keeps all member bookings and their history.

Preference groups organize customers scheduled on the same Denver day. Each customer can join at most one preference group, independently of booking membership. Preferences never create a warning or prevent a customer from flying on a different load. A preference group needs at least two non-canceled members to display a group marker.

Ready group members appear together in the tray. Place group opens a review for an open load, with an equivalent drag from the cluster header. The plan uses existing ranking and passenger fit, includes independent sport slots, and shows reasons for excluded members. Suggestions remain editable until confirmation. Apply is atomic, publishes a live update, and offers versioned Undo.
