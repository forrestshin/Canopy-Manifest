# Canopy Manifest

A block-based manifest system for tandem-focused skydiving drop zones. The drop zone manager (DZM) builds loads by arranging blocks on a board: each instructor is a container block, and the tandem passenger snaps inside it, much like a Scratch program.

Canopy runs on a small computer at the drop zone and is used through a browser on the local network. It does not need internet access during daily operations.

> **Status:** Phase 5 readiness, turnaround, and weather hold. See [Status and limitations](#status-and-limitations).
>
> **Not a dispatch tool.** Capacity checks are scheduling aids. Canopy does not perform aircraft weight-and-balance, dispatch certification, or fuel planning, and it must not be used as a substitute for any of them.

## Build 1 product scope

- **Block-based manifest.** Loads appear as side-by-side columns. Instructors are container blocks with the tandem passenger nested inside. Media flyers, fun jumpers, and AFF jumpers are separate blocks on the load.
- **Two ways to assign.** Drag and drop blocks, or click an empty slot and type to search with autofill.
- **Color-coded blocks.** Each block type has its own color family. A flagged block, such as a passenger over the weight limit, uses a darker shade of the same color, always with an icon and a text label.
- **Capacity limits.** Every person takes one seat. The seat limit is configurable per aircraft.
- **Ranked instructor suggestions.** Strict priority tiers, then total passenger weight, then jump count, then wait time. The DZM always makes the final choice.
- **Restriction flags.** Soft restrictions raise a flag that the DZM clears after speaking with the instructor.
- **Workload panel.** Always visible on the right, with details on hover. Resets daily.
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

## Getting started

Use Node.js 24 or newer and npm. Run these commands from the repository root.

```bash
npm install            # install dependencies
npm run db:migrate     # create or update the SQLite database
npm run db:seed        # add the fictional account, staff, packages, bookings, loads, and readiness history
npm run dev            # start the app with rebuilds for development
npm run build          # production build
npm start              # run the built hub (API and frontend)
npm test               # unit and integration tests (Vitest)
npx playwright install chromium  # install the test browser once
npm run test:e2e       # browser workflows (Playwright)
```

For development, run `npm run dev`. Vite rebuilds the frontend as you edit it. Refresh the browser to load the new build and restart the hub after server changes. For a production run, use `npm run build` followed by `npm start`. Open `http://localhost:3000` on the hub, or use the LAN address printed on startup from another device on the same network. The default database is `data/canopy.sqlite`. Set `CANOPY_DB_PATH` to use another database, `PORT` to change the port, or `HOST=127.0.0.1` to listen only on the hub computer.

### Demonstration account

Sign in with username `dzm` and password `Canopy-Demo-18!`. Use this account with fictional demo data. The seed schedules its fictional demonstration bookings on the Denver date of their first insertion. Rerunning it preserves existing records and dates.

### Try check-in

1. Open **Today** for expected arrivals, incomplete check-ins, and eligible customers waiting for a load.
2. Open **Customers** to search by name or scheduled Denver date. Choose **New booking** and select **Phone reservation** or **Walk-in**. Walk-ins are marked arrived when created.
3. Open a booking, complete the check-in checklist, and save it. Once all four steps are complete, the customer's block appears in the unassigned tray in each open session.
4. Use **Edit booking** to update details or change the scheduled arrival time. Use **Cancel booking** to cancel it and review both events under **Booking history**.

### Try the manifest

1. Open **Manifest** and choose **Create load** after setting the planned Denver time.
2. Drag an instructor from the tray into the load, then drag a tandem passenger into the instructor’s open slot. For keyboard use, activate **Pick** on a block and choose a destination slot. You can also open an empty slot and search for a person by name.
3. Use **Edit time** or the order controls on an editable load. Use the next state selector to board the load, delay it with a reason, cancel it, or advance it through the normal progression.
4. Use **Remove** or drag a block back to the tray while the load is editable. An instructor and their tandem passenger move or leave together.

### Display preferences

Open **Display** in the status bar to reduce motion for this browser. Canopy also respects the operating system’s reduced-motion preference. Fonts and symbols load locally.

### Try workload, flags, and Admin

1. On **Manifest**, open an **Instructor slot** to see the ranking and its inputs. Include opt-in instructors to see tier 3. Choose a tandem passenger to preview warnings and assign the pair together.
2. The right-hand workload panel updates across sessions. Focus or hover an instructor to see recent weights and restrictions or to change availability.
3. If a flag appears, speak with the instructor, open the flag, and confirm clearance. Every open flag must be cleared before boarding.
4. Use **Admin** to edit the roster, priority tiers, restrictions, package prices, aircraft capacity, and operating settings. The seed limits are fictional and configurable.

### Try readiness and weather hold

1. Open **Today** or **Manifest** and review **Next load**. The demo includes an estimate from recorded fueling samples and an aircraft blocker with missing inputs.
2. Expand **Aircraft and fueling records** to record the aircraft status or tap the fueling timestamps. Use **Mark ready** when an instructor is ready after landing. You can enter an estimated ready time while a resource is pending.
3. Select **Set weather hold** in the status bar and enter a reason. The banner stays visible while you navigate. Use **Lift weather hold** to re-enable the affected transitions.
4. In **Admin**, set the operating day start and the number of recorded samples required for turnaround estimates.

## Project structure

The intended layout is below. Update it if the structure changes.

```text
canopy/
  README.md
  ARCHITECTURE.md
  DESIGN.md
  server/        Fastify API, domain logic, migrations, seed script
  web/           React frontend
  shared/        Types and rules shared by server and web
  tests/e2e/     Playwright workflows
  docs/          Demo script, backup and restore, roadmap
```

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): system design, data model, rules, and decisions.
- [Design language](DESIGN.md) and [before-and-after screenshots](docs/design/README.md).
- [Demo script](docs/demo-script.md): a walkthrough of the hub and check-in.
- [Backup and restore](docs/backup-restore.md): how to back up and restore the hub database.
- [Roadmap](docs/roadmap.md): the build sequence and deferred work.

## Status and limitations

- Phase 4 adds instructor workload, ranked suggestions, restriction flags, and Admin. Rankings are a prototype workload heuristic.
- Phase 5 adds advisory turnaround estimates, manual readiness records, and a manual weather hold that blocks boarding and airborne transitions.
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
