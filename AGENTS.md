# Canopy Manifest

Read README.md, ARCHITECTURE.md, SPEC.md, and DESIGN.md in that order. DESIGN.md governs visual styling and motion. SPEC.md and ARCHITECTURE.md govern behavior. Stop and ask if ARCHITECTURE.md and SPEC.md conflict. Record material implementation decisions in the architecture decision log. Build 1 is feature-complete. Keep future work scoped to the user’s request and record operational verification in docs/test-results.md.

## Working rules

- Use React, TypeScript, Vite, and Tailwind CSS in the browser and Node.js, TypeScript, Fastify, and SQLite on the hub. Keep the frontend and API on one origin and bundle all assets locally.
- Require hub authentication and server-side permissions for every route other than login and the minimal public health probe. Only expose DZM access in Build 1. Keep customer data and secrets out of logs.
- Enforce invariants in SQLite and in server workflows. Use an immediate write transaction for assignment changes. Check the client version in the write transaction, increment it on successful changes, and return a conflict on stale writes.
- Move or remove tandem groups transactionally, including an attached media flyer. Check load and assignment versions. Apply the timed scheduling window when both loads have times and the simultaneous boarding or airborne rule otherwise.
- Write the audit event in the same transaction as the operational change. Include only approved audit summary fields. Broadcast a topic over SSE after commit.
- Store money in integer cents, weight in integer pounds, and times in UTC. Display operational time in America/Denver.
- Probe the hub directly. Keep the last snapshot labeled stale during an outage and disable edits. Only confirm changes after the hub acknowledges them.
- Count tandem passenger completion records only for instructor workload. Reconcile flags in the same transaction as the assignment or setting that changes them.
- Keep the Workload page and Manifest panel on the same hub snapshot. Keep voided completions out of both counts until re-completion and test both views together.
- Keep readiness estimates advisory. Use recorded milestones, name missing inputs, and retain overdue estimates. Fueling entries are manual records. Enforce the weather hold through the transition guard.
- Keep booking audits to operational changes and checklist booleans. Exclude customer names, phone numbers, and measured weights.
- Use the primitives in `web/src/ui/` and generate CSS and Tailwind tokens with `npm run design:tokens`. Keep the gallery behind `VITE_CANOPY_DESIGN_GALLERY=1`. Bundle fonts and symbols locally. Use the token-driven motion helper. Respect the operating system’s reduced-motion preference in every mode. Verify token and block contrast when changing colors.
- Use the shared palette generator and contrast checks for hub theme writes, browser previews, and the default tokens. Keep the block families, semantic statuses, and media badge colors fixed. Keep charts labeled, keyboard accessible, and available as tables.
- Keep private setup separate from fictional demo records. Do not log passwords or raw session tokens. Keep unfinished navigation clearly labeled and omit nonfunctional controls. Leave deferred features on the roadmap.
- Verify the commands and report only the checks actually run. Never treat seat capacity as aircraft dispatch guidance.

## Commands

Use Node.js 24 or newer and run commands from the repository root.

```bash
npm ci
npm run db:migrate
npm run db:setup           # production data
npm run db:seed-demo       # separate demo database
npm run demo:reset         # stop the marked demo hub first
npm run user:set-password  # stop the hub first
npm run backup
npm run restore -- <file>  # stop the hub first
npm run dev
npm run dev:fresh          # create or reset a separate marked demo before starting
npm run design:tokens
npm run build
npm start
npm test
npx playwright install chromium
npm run test:e2e
npm run test:smoke        # start both real hub entry points and check sign-in and routes
npm run test:verify       # Vitest, Chromium workflows, and both startup modes
```
