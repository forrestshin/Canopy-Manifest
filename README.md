# Canopy Manifest

A block-based manifest system for tandem-focused skydiving drop zones. The drop zone manager (DZM) builds loads by arranging blocks on a board: each instructor is a container block, and the tandem passenger snaps inside it, much like a Scratch program.

Canopy runs on a small computer at the drop zone and is used through a browser on the local network. It does not need internet access during daily operations.

> **Status:** Build 1 prototype with Revision 1. See [Status and limitations](#status-and-limitations).
>
> **Not a dispatch tool.** Capacity checks are scheduling aids. Canopy does not perform aircraft weight-and-balance, dispatch certification, or fuel planning, and it must not be used as a substitute for any of them.

## Build 1 product scope

- **Block-based manifest.** Loads appear as side-by-side columns. Instructors contain tandem passengers. Media flyers dock beneath tandem passengers with a flyer-including package. Fun jumpers and AFF jumpers have their own load slots.
- **Two ways to assign.** Drag and drop blocks, or click an empty slot and type to search with autofill.
- **Color-coded blocks.** Each block type has its own color family. A flagged block, such as a passenger over the weight limit, uses a darker shade of the same color, always with an icon and a text label.
- **Capacity limits.** Every person takes one seat. The seat limit is configurable per aircraft.
- **Ranked instructor suggestions.** Strict priority tiers, then total passenger weight, then jump count, then wait time. The DZM always makes the final choice.
- **Restriction flags.** Soft restrictions raise a flag that the DZM clears after speaking with the instructor.
- **Workload.** The Manifest has a compact instructor panel. The Workload destination has daily totals, charts, tables, and instructor cards from the same hub data.
- **Turnaround estimates.** Blockers for aircraft, fueling, and instructors, estimated from manual entries and the day's historical averages. Shows "unknown" when data is missing.
- **Manual weather hold.** Visible on every screen and blocks boarding and airborne transitions.
- **Admin panel.** Seat capacity, weight limits, prices, instructor priority tiers, and other fixed variables.
- **Live updates.** Every open browser session updates when something changes.

## Tech stack

- React, TypeScript, Vite, and Tailwind CSS (frontend)
- Node.js, TypeScript, and Fastify (API)
- SQLite with migrations and transactions
- Server-sent events for live updates
- Vitest and Playwright for tests

The frontend and API are served from the same origin. All assets and fonts are bundled locally, with no CDN requests at runtime.

## Set up a hub

Install Node.js 24 or newer, then run these commands from the repository root:

```bash
npm ci
npm run db:migrate
npm run db:setup
npm run build
npm start
```

The setup command prompts twice for a private DZM password with at least 14 characters. Sign in as `dzm` with that password. Then use **Admin** to add the roster and set actual package prices, seat capacity, and operating settings. The starter aircraft has 18 seats for scheduling and the three starter packages have zero prices. There are no fictional staff, customers, or loads in this setup.

Open [Canopy on the hub](http://localhost:3000), or use one of the **LAN** addresses printed at startup on another device. The hub defaults to `HOST=0.0.0.0` (all IPv4 interfaces), `PORT=3000`, and `CANOPY_DB_PATH=data/canopy.sqlite`. Set `HOST=127.0.0.1` for access from the hub only. If another app is using port 3000, set `PORT` to a free port and use the address printed at startup. The [hub setup guide](docs/setup-hub.md) covers firewall and address configuration.

`npm start` enforces the production password guard by default and when `NODE_ENV=production` is set. To reset the password, stop the hub and run `npm run user:set-password` in an interactive terminal. Restart the hub and sign in again on each device.

### Demonstration account

From a checkout with dependencies installed, stop any running demo hub and run:

```bash
npm run dev:fresh
```

This creates and marks `data/canopy-demo.sqlite` on first use. On subsequent runs it backs up the marked demo, resets it to a fresh day, and starts the development hub. Set `CANOPY_DB_PATH` to use another demo file. The launcher refuses production mode, unmarked files, and databases with pending SQLite changes.

If the default demo file already exists and the launcher reports that it is ineligible, choose a path that does not exist yet, such as `CANOPY_DB_PATH=data/canopy-new-demo.sqlite npm run dev:fresh`. Standalone `npm run demo:reset` uses the regular hub path, `data/canopy.sqlite`, when `CANOPY_DB_PATH` is unset.

To start with one automatic demo arrival every four minutes, run `CANOPY_DEMO_AUTO_ARRIVALS=4 npm run dev:fresh`. The same setting works with `npm run dev` on a marked demo. It accepts whole minutes from 2 through 10 and is ignored in production and on unmarked databases. Switch it off under **Admin → Demo tools**.

Sign in as `dzm` with `Canopy-Demo-18!` for fictional data only. The fresh demo starts with today’s Denver bookings, two empty untimed loads, and no jump or readiness history. Rerunning the seed preserves existing activity. With the hub stopped, run `npm run demo:reset` to back up a marked demo database and start a new day.

Use `npm run db:seed-demo -- --with-history` on a new demo database, or `npm run demo:reset -- --with-history` on a marked demo, for the history-rich sample used by the demo script. Private and older unmarked databases require a separate new demo file. [Demo scripts](docs/demo-script.md)

After switching branches or pulling hub changes, stop the previous process and restart on the same port with the same `CANOPY_DB_PATH`. For an existing demo, use `npm run dev` to preserve its data. For `npm start`, run `npm run build` before restarting. Reload the browser at the address the hub prints.

### Command reference

| Command | Purpose |
| --- | --- |
| `npm ci` | Install the lockfile dependencies |
| `npm run db:migrate` | Apply SQLite migrations with the hub stopped |
| `npm run db:setup` | Create the private DZM account and base records after migrating |
| `npm run db:seed-demo` | Seed a fresh fictional day. Pass `-- --with-history` for completed loads and readiness samples. `npm run db:seed` is an alias |
| `npm run demo:reset` | Back up and recreate the marked demo database while the hub is stopped. Accepts `-- --with-history` |
| `npm run user:set-password` | Reset the DZM password with a hidden prompt, with the hub stopped |
| `npm run dev:fresh` | Create or reset a separate marked demo, then start the dev hub |
| `npm run dev` | Start the development hub with Vite rebuilds. Refresh the browser after frontend edits and restart after server edits |
| `npm run design:tokens` | Regenerate the checked-in Material 3 palette, scales, and Tailwind mappings |
| `npm run build` | Verify generated tokens, type-check, and build the frontend and server |
| `npm start` | Start the built hub with the production password policy |
| `npm run backup` | Take a consistent online snapshot, by default into `data/backups` |
| `npm run restore -- <file>` | Restore a verified backup with the hub stopped |
| `npm test` | Run Vitest |
| `npx playwright install chromium` | Install the Playwright test browser |
| `npm run test:e2e` | Build the app and run the Chromium workflows |
| `npm run test:smoke` | Launch development and production hubs on disposable databases and exercise sign-in and main routes |
| `npm run test:verify` | Run Vitest, Chromium workflows, and both startup smoke checks |

### Try check-in

1. Open **Today** for expected arrivals, incomplete check-ins, and eligible customers waiting for a load.
2. Open **Customers** to search by name and combine the Date, Status, Jump type, Media package, and Paid menus. Use **Clear filters** to clear the menus while keeping the name search. Choose **New booking** and select **Phone reservation** or **Walk-in**. Walk-ins are marked arrived when created.
3. Open a booking, complete the check-in checklist, and save it. Once all four steps are complete, the customer's block appears in the unassigned tray in each open session.
4. Use **Edit booking** to update details or change the scheduled arrival time. Use **Cancel booking** to cancel it and review both events under **Booking history**.

### Open the demo from the Mac Dock

`scripts/macos/build-launcher.sh --install` builds **Canopy Manifest.app** in `~/Applications`. It needs the Xcode command line tools. Opening the app starts the development hub on the marked demo database (`data/canopy-demo.sqlite`, port 3000) unless a hub already answers there, then shows Canopy in its own WebKit window. Quitting the app stops only a hub it started. Add `--fresh` to reset the demo on every launch. While it is open, Control-click its Dock icon and choose **Options → Keep in Dock**. Hub output goes to `~/Library/Logs/Canopy Manifest/hub.log`. Rebuild the app after moving the project folder or changing Node.js installations.

### Try group booking and placement

Open **Customers → New booking**, turn on **Group booking**, and enter the caller and size. Use **Add details** to name each guest. Check members in individually. In the tray, choose **Place group** or drag the group header onto an open load. Review the pairings and seat count, then confirm. The snackbar offers **Undo** while the load version still matches. **Today** summarizes group readiness, and **Admin** sets the size limit. Both demo profiles include fictional groups. **Admin → Demo tools** can add another group.

### Try the manifest

1. Open **Manifest** and activate **New load** at the right end of the columns. Add a planned Denver time when you have one.
2. Drag an instructor from the tray into the load, then drag a tandem passenger into the instructor’s open slot. For keyboard use, activate **Pick** on a block and choose a destination slot. Open an empty tandem passenger slot for weight-fit recommendations. Search by name, use the arrow keys to review matches, and press Enter to assign.
3. Use **Edit time** to change a planned time. To reorder open loads, drag the header handle, or focus the handle and press Space or Enter, use Left and Right, then press Space or Enter to drop. The load’s state menu also offers **Move earlier** and **Move later**. Use that menu to advance the load, delay it with a reason, or correct its state. Reopening may ask what to do with following loads or completed jumps.
4. Use **Remove** or drag a block back to the tray while the load is editable. An instructor and their tandem passenger move or leave together.

### Try Revision 1 media and turnaround

- Edit a package in **Admin** using dollar prices and media checkboxes. Use **Media key** on Customers or Manifest to read the badge letters. Attach a flyer below an Ultimate tandem passenger. The missing-flyer warning is advisory.
- Change a tandem passenger’s package from **Customers**, the booking detail, or the passenger block. Compare the prices and choose **Paid** or **Owes** before confirming.
- Open **Turnaround** above the Manifest. Mark the shared items checked or not needed. The next landing resets the list in every open browser. Configure labels, order, and enabled items in **Admin**.

### Display preferences

Open the **DZM** menu and choose **System**, **Reduced**, or **Full**. The operating system’s reduced-motion setting takes priority in every mode. Fonts and symbols load locally.

In **Admin → Appearance**, choose one of eight presets or pick a custom color. The hex field is a keyboard alternative. Review the preview and contrast result, then select **Save theme**. The hub applies the change to every session. **Reset to default** restores Canopy green.

### Review Design V2

The Material 3 overhaul includes the palette, screen layouts, left navigation rail, and operational motion. Run the fictional demo to inspect the redesign. To open the component gallery, start the dev hub with the gallery flag and sign in, then open [the gallery](http://localhost:3000/#design-gallery).

```bash
VITE_CANOPY_DESIGN_GALLERY=1 npm run dev
```

Use the port printed by the hub if it differs from 3000. The normal production build excludes the gallery. The [comparison screenshots](docs/design/v2/README.md) cover all seven screens at both desktop widths.

### Try workload, flags, and Admin

1. On **Manifest**, open an **Instructor slot** to see the ranking and its inputs. Include opt-in instructors to see tier 3. Choose a tandem passenger to preview warnings and assign the pair together.
2. The right-hand workload panel updates across sessions. Focus or hover an instructor to see recent weights and restrictions or to change availability.
3. Open **Workload** for the daily summary and instructor cards. Switch **Share of the day** between jumps and passenger weight, and between completed and committed assignments. Tab to a slice or bar for its value, or choose **Show table** for the same data.
4. If a flag appears, speak with the instructor, open the flag, and confirm clearance. Every open flag must be cleared before boarding.
5. Use **Admin** to edit the roster, priority tiers, restrictions, package prices, aircraft capacity, and operating settings. The seed limits are fictional and configurable.

### Try readiness and weather hold

1. Open **Today** or **Manifest** and review **Next load**. The history-rich demo includes an estimate from recorded fueling samples and an aircraft blocker with missing inputs.
2. Expand **Aircraft and fueling records** to record the aircraft status or tap the fueling timestamps. Use **Mark ready** when an instructor is ready after landing. You can enter an estimated ready time while a resource is pending.
3. Select **Set weather hold** in the status bar and enter a reason. The banner stays visible while you navigate. Use **Lift weather hold** to re-enable the affected transitions.
4. In **Admin**, set the operating day start and the number of recorded samples required for turnaround estimates.

## Project structure

The workspace layout:

```text
canopy/
  README.md
  ARCHITECTURE.md
  DESIGN.md
  scripts/       Design token generation
  server/        Fastify API, domain logic, migrations, CLI tools, and demo seed
  web/           React frontend
  shared/        Types and rules shared by server and web
  tests/e2e/     Playwright workflows
  docs/          Demo script, backup and restore, roadmap
```

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): system design, data model, rules, and decisions.
- [Design language](DESIGN.md), [desktop screenshots](docs/design/v2/README.md), and [motion verification and videos](docs/design/pass-b.md).
- [Hub setup](docs/setup-hub.md) and [demo script](docs/demo-script.md).
- [Backup and restore](docs/backup-restore.md): how to back up and restore the hub database.
- [Rehearsal checklist](docs/rehearsal-checklist.md), [test results](docs/test-results.md), and [feedback log](docs/feedback-log.md).
- [Roadmap](docs/roadmap.md) for deferred work.

## Status and limitations

- Rankings are a prototype workload heuristic. Turnaround estimates are advisory.
- Plain HTTP exposes traffic to anyone who can intercept it. Use a trusted, isolated LAN and follow the rehearsal checklist before entering real customer data.
- Build 1 has a single role: the DZM. Other roles are modeled in the data but have no screens yet.
- Customer records include contact, scheduling, package, and check-in details. There are no payment records, waiver text, or signatures.
- If a browser cannot reach the hub, the app shows stale data with a clear banner and disables all edits.
- Playwright covers hub workflows with Chromium over loopback. Real tablet and drop zone network checks have yet to be performed.

## Not in Build 1

Earnings and payroll, expenses, media capture and delivery, payment processing, waiver text and signatures, screens for other roles, a customer kiosk, offline sync and installable app support, public booking, cloud replication, and automated weather alerts. See `docs/roadmap.md`.

## Data and privacy

- All seed data is fictional. Sample limits and prices are configurable examples and do not come from any real drop zone.
- Customer data is never exposed through unauthenticated endpoints and is kept out of logs.
- This project is not affiliated with or endorsed by any drop zone.

## License

To be decided.

### Demo arrivals

On a marked demo hub running in development, open **Admin → Demo tools** to add 1–20 unassigned fictional arrivals for the current Denver day. The optional automatic timer adds one arrival every 2–10 minutes while the hub runs. The timer starts off by default. Set `CANOPY_DEMO_AUTO_ARRIVALS` to start it on boot, or use the switch for the current process. Stop the hub before running `npm run demo:reset`. Reset backs up the generated arrivals, starts a new dataset, and the next hub process uses its startup configuration. Production and unmarked databases reject demo-tool requests. The hub audits batches and timer changes with a demo-tools marker and no customer details.
