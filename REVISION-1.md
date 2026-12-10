# Revision 1: Manifest Rules, Workload Page, and Theming

This document changes parts of SPEC.md, ARCHITECTURE.md, and the Phase 3 to 5 behavior. Where it conflicts with those documents, this document wins. At the end of the work, fold the changes into SPEC.md and ARCHITECTURE.md and delete this file.

All visual and interaction work must follow DESIGN.md (including the Design v2 revision if DESIGN-V2.md is still present). Material 3 leads. Apple's accessibility and restraint rules are guardrails: motion is purposeful, brief, and interruptible; reduced motion is honored; hit regions are comfortable; contrast is at least WCAG AA; nothing relies on color alone; everything works by keyboard.

No change in this revision may weaken a rule enforced on the server. Hidden controls are not enforcement.

## Part A: Manifest rules and controls

### A1. Optional planned time

- A load no longer needs a planned time. Creating a load takes no required input. Make `planned_time` nullable with a migration.
- The load header shows "No time set" with a text button to add one. Anything that sorts by time uses the load's sequence number when the time is missing.
- Today, readiness, and estimates must handle a missing time without errors or invented values.
- Instructor overlap rule: when both loads have planned times, keep the time-window check. When either load has no planned time, skip the window check and instead reject assigning the same instructor to two loads that are in boarding or airborne at the same time. Record the exact rule in the decision log.
- "No back-to-back loads" restrictions continue to use load sequence order.

### A2. Load state menu and reopening

- The state chip at the top right of each load column header becomes a dropdown menu button. Opening it lists every state, marks the current one, and shows why any unavailable state is disabled, in text.
- **Forward moves** follow the normal sequence (created, boarding, airborne, landed, completed), plus delayed (with a required reason) and canceled where currently allowed. No skipping forward.
- **Backward moves** may go to any earlier state, including from completed and canceled (reopening). The load goes straight to the chosen state with no confirmation step and no reason field. Only the DZM may do this. Every backward move is still audited automatically with actor, time, and from/to state.
- **Following loads.** When a load moves backward and any later load (higher sequence number) has progressed beyond created (boarding, airborne, landed, or completed), show one prompt with two choices: **Reset following loads** or **Keep as they are**. Resetting sets each of those later loads back to created, which makes their assignments editable again. Delayed and canceled later loads are left unchanged. The prompt also has a Cancel action that leaves everything unchanged.
- **One prompt, only when needed.** If nothing needs a decision (no later load has progressed and no completed jumps are affected), the move happens immediately with no prompt. If both the following-loads choice and the completed-jumps choice below apply, ask both in the same dialog. The completed-jumps choice applies to every affected completed load.
- **One transaction.** The load move, any resets of following loads, and any voiding of completion records succeed or fail together, and are audited as one grouped action.
- **Guards** (weather hold blocks boarding and airborne, open flags block boarding) apply to forward moves only. Backward corrections are never blocked by them.
- Assignments are editable only while a load is created, delayed, or boarding, as before. Moving a load back to boarding or earlier unlocks them.
- **Reopening a completed load asks each time** what to do with its completed jumps:
  - **Remove from workload until completed again.** The completion records become voided, not deleted. They record who voided them, when, and why. Workload no longer counts them.
  - **Keep counted.** The records stay active. Assignments that still have an active completion record cannot be moved or removed until the record is voided, and the interface offers a clear "Void this jump" action.
  - Completing the load again never double-counts. A voided record is reactivated or replaced without creating a duplicate. The existing uniqueness constraint must still hold.
- When a load moves backward from landed or completed, the later state's timestamps are marked superseded. Historical averages and turnaround estimates must ignore superseded timestamps. The audit history keeps them.
- Reopening does not rewrite readiness or checklist data. The DZM can edit those by hand.
- Put the full transition and reopen rules in the decision log, and update SPEC.md.

### A3. New load at the end of the columns

- A "New load" tile sits at the far right of the load columns, as a dashed, labeled tile with an icon.
- Activating it (click, Enter, or Space) creates the next load immediately with no dialog, scrolls it into view, and moves focus to it. It animates in and respects reduced motion.
- Keep the existing create control as a secondary entry point.

### A4. Turnaround checklist at the top of the Manifest

- A button at the top of the Manifest, labeled with progress (for example "Turnaround 2 of 4"), opens a menu of checkable items. Default items: Packers ready, Instructors ready, Media ready, Fuel ready, and Aircraft ready. Each item can be Unchecked, Checked, or Not needed (for example when fuel isn't needed).
- Beside the button, show compact chips for items already checked, so progress is visible without opening the menu.
- **One shared list for the whole operation.** It resets to all unchecked automatically after each landing (when a load enters landed), starting a new turnaround cycle. A "Reset" action is also available. Reopening a load does not restore a previous cycle.
- Items are configurable in the Admin panel: add, rename, reorder, and disable. Seed the defaults.
- Every change is audited with actor and time, uses version checks, and updates other sessions live.
- The checklist is independent of today's blockers and estimates, which stay as they are. Where existing data helps, show it as read-only supporting text on the item (for example "3 of 4 instructors ready" under Instructors ready, or the aircraft status under Aircraft ready). Do not auto-check anything.
- It must be fully operable by keyboard, with checkboxes that have labels and clear states.

### A5. Media packages and customer badges

- Packages gain media attributes: photos (yes or no), video (yes or no), and media flyer included (yes or no). The Admin package form edits these.
- Seed these fictional packages: Standard (no media), Photos, Video, Photos and video, and Ultimate (photos, video, and a media flyer). Ultimate is the only package that includes a flyer.
- Every customer card shows a small media badge containing a single letter: **P** for photos, **V** for video, **B** for photos and video, and **U** for Ultimate. Customers with no media show no badge.
- The letter is derived from the package flags: a package that includes a media flyer is U, otherwise photos and video is B, photos only is P, and video only is V. Admin validation: a package that includes a media flyer must also include video.
- A bare letter is not self-explanatory, so each badge has an accessible name (for example "Photos and video package") and a tooltip on hover and keyboard focus. The customer detail view always states the package name in words. Add a small "Media key" info button on the Manifest and the Customers screen that opens a menu explaining P, V, B, and U.
- The badge appears on manifest customer blocks, tray cards, the Customers list, and the customer detail view. Use a fixed accent style that is distinct from the block families, a rounded shape, and a letter with AA contrast. The letter, not color, identifies the package.

### A6. Media flyer attached to the tandem pair

- A media flyer is only for filming a tandem jumper. It must always be attached to a tandem passenger's assignment, never floating alone on a load.
- Data and rules (enforce on the server with a constraint plus a transaction check):
  - A media flyer assignment must have a parent that is a tandem passenger assignment.
  - Only a passenger whose package includes a media flyer may have one. At most one flyer per passenger.
  - A flyer takes one seat and counts toward capacity.
  - Fun jumpers and AFF jumpers cannot have a flyer.
  - A flyer follows its passenger: moving the instructor or the passenger moves the flyer. Removing the passenger or the instructor returns the flyer to the tray. Canceling a load returns everyone, including flyers.
  - Changing a customer's package to one without a flyer is rejected with a clear message while a flyer is attached.
  - The existing rules for double-booking a person and instructor overlap apply to flyers as staff.
- Interface:
  - An Ultimate passenger block shows a labeled, dashed "Media flyer" slot docked inside the tandem group, under the passenger. The slot is the only valid drop target for a flyer, whether by drag, keyboard, or click-to-type.
  - Available media flyers remain in the tray as staff cards. They can only be dropped into a flyer slot.
  - When an Ultimate passenger has no flyer, show a "Media flyer needed" indicator on the passenger block, with an icon and text, and a count on the load header. This is a warning only and does not block boarding.
  - The parent-child distinction stays unmistakable, with the flyer visibly part of the group.
- Migration: preserve historical completed records. Convert any existing standalone flyer assignments on editable loads by returning them to the tray, and keep legacy records on completed loads readable. Update the seed so it follows the new model, with at least one Ultimate pair with a flyer and one Ultimate passenger still needing one.

### A7. Prices in dollars in the Admin panel

- Prices are entered and shown in dollars (for example $249.00) anywhere in the interface. Storage and the API stay in integer cents.
- Parse input with string handling, not floating-point math. Accept "249", "249.5", "249.50", and "$249.00". Reject negatives, more than two decimal places, and values over a sensible maximum, with a clear message.
- Format prices consistently with a currency formatter everywhere they appear.

## Part B: Workload page and theming

### B1. Separate Workload page

The Workload destination becomes its own screen with its own route. It must no longer show the manifest board. The compact workload panel stays on the Manifest.

Contents, built in the Design language and updating live over SSE:

- **Summary cards:** completed jumps today, total passenger weight, average passenger weight per jump (zero when there are no jumps), instructors working or available, and the current top suggestion with the inputs behind it.
- **Share of the day (pie or donut chart):** each instructor's share of completed jumps. A segmented control switches the metric between jumps and passenger weight, and another switches between Completed and Committed. The center shows the total. Slices are separated by thin surface-colored gaps. Every slice has a direct label or a legend entry with the value and percentage.
- **Comparison bars:** grouped horizontal bars of completed and committed passenger weight per instructor, with the two kept visually distinct and labeled.
- **Instructor cards:** one per instructor with name, tier, status, restrictions and open flags as chips, completed jumps, cumulative weight, average weight, time since last jump, and committed workload shown separately. Include a small bar chart of recent passenger weights per jump, and the instructor's current suggestion rank.
- **Data table view:** a toggle on each chart shows the same data as an accessible table.
- Empty state: with no jumps, the pie shows an empty ring and a short explanatory message. No division by zero.
- Use the same workload calculation as the rest of the app. The tandem passenger completion record is the unit, and voided records are excluded.

Chart requirements:

- Build the charts as inline SVG or with a small locally bundled library. No CDN. Record the choice and bundle impact. Avoid heavy charting libraries.
- Color is never the only encoding. Provide direct labels or legends with values, and give each chart a text summary through `role="img"` and an accessible name or description.
- Per-instructor chart colors come from a categorical set generated from the theme, with at least 3:1 contrast against adjacent surfaces and slices.
- Slices and bars are keyboard focusable and show their values in a tooltip or description on focus.
- Chart changes animate with the motion tokens (slice sweep and bar growth with effects springs, numbers rolling), and fall back to instant or fade under reduced motion.

### B2. Theme color in Settings

- Add an Appearance section to the Admin or Settings panel. Keep the current Canopy green as the default and add a "Reset to default" action.
- **Presets:** a set of about eight swatches, including the default.
- **Custom color:** a color picker with a hex field and validation.
- Whichever seed color is chosen, generate the full palette from it at runtime using `@material/material-color-utilities` (now bundled for the browser, so record its bundle impact). Secondary, tertiary, neutral, surface, and container roles all derive from the seed so the palette stays coherent.
- **Accessibility is automatic and enforced:**
  - After generating a palette, verify every required text and UI pair meets WCAG AA. If a custom color would produce a pair that fails, adjust tones so it passes, or reject the color with a clear message and keep the previous theme. Never apply a failing palette.
  - Show a live preview and the contrast result before the DZM saves.
- **Fixed semantic colors:** the five block families, the flagged shades, the status roles, and the media badge colors do not change with the theme, so staff can always recognize block types and warnings. Verify they remain legible on every generated surface.
- **Scope:** the theme is a hub-wide setting. It is DZM-only, validated on the server, versioned, audited, and pushed live to every open session.
- Avoid a flash of the wrong theme on load by caching the last applied theme tokens in a non-sensitive way before first paint.
- Theme changes crossfade over a short duration, and apply instantly under reduced motion.
- Light theme only. Do not build a dark theme.

## Tests and acceptance

Vitest:

- Optional planned time: load creation without a time, sorting by sequence, the overlap rule with and without times.
- State menu: every forward and backward transition, disabled states with reasons, guards applying to forward moves only, DZM-only backward moves, automatic audit with no reason required, no prompt when nothing needs a decision, the following-loads prompt (Reset following loads, Keep as they are, Cancel), only loads beyond created reset to created while delayed and canceled loads are untouched, the combined prompt when completed jumps are also affected, one transaction for the whole action, and superseded timestamps ignored by averages and estimates.
- Reopen choices: voiding records removes workload, keeping records leaves it counted, locked assignments until a record is voided, re-completion never double-counts, uniqueness still holds.
- Media: package flags, flyer must have a tandem passenger parent, only for flyer-including packages, one flyer per passenger, one seat each, capacity including flyers, flyer moves and returns with its passenger, package change rejected while a flyer is attached, double-booking and overlap for flyers.
- Badge letters: P, V, B, and U derived from package flags, no badge for no media, and the admin validation that a flyer package includes video.
- Checklist: three item states, reset on landing, manual reset, one shared list, admin configuration, audit, version conflicts.
- Dollars: parsing and formatting edge cases, no floating-point errors, rejection of invalid input, conversion to cents.
- Workload page data: totals, shares, zero-jump handling, completed versus committed, voided exclusion.
- Theme: palette generation and AA verification across all presets and a large sample of custom colors, rejection or adjustment of failing seeds, fixed semantic colors unchanged, hub-wide setting permissions and audit.
- Permissions on every new route, and existing tests stay green.

Playwright:

- Create a load with no time, then add a time later.
- Change a load's state from the menu, and move a load backward with no prompt when nothing needs a decision. Move a load back when later loads have progressed and exercise Reset following loads, Keep as they are, and Cancel. Reopen a completed load and exercise both completed-jump choices, and confirm workload on the Manifest panel and the Workload page.
- Check the media badge letters, their tooltips on hover and keyboard focus, and the Media key.
- Create a load from the far-right tile by mouse and by keyboard.
- Use the turnaround checklist, see a second session update, and see it reset after a landing.
- Attach a media flyer to an Ultimate pair by drag, by keyboard, and by click-to-type, see the "needed" indicator, and try an invalid drop.
- Edit prices in dollars in Admin.
- Open the Workload page, switch metrics, switch to the table view, and see live updates from a second session.
- Change the theme with a preset and a custom color in one session and see another session update, then reset.
- Reduced motion for the new animations, keyboard-only coverage, and a 1440 and 1920 px layout check.
- Contrast tests extended to cover the new components and charts.

Also run a keyboard-only walkthrough of every new feature, and record anything you could not verify.

## Out of scope

- A dark theme.
- Wallpaper image color extraction.
- Making the media flyer warning a hard boarding block (a possible later change).
- Linking the turnaround checklist to the readiness blockers and estimates (a possible later unification).
- New roles or screens for roles other than the DZM.
