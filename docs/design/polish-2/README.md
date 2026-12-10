# Polish 2 screenshots

The [before](before/) and [after](after/) folders show the alignment pass at 1440 and 1920 CSS px, DPR 2, in Chromium. Each width includes Login, Today, Customers, the booking form and detail, Manifest, Workload, and Admin with its editors expanded. Additional views show the filter menu, date dialog, package confirmation, turnaround checklist, load-state menu, tandem picker, end of the tray, demo snackbar, and weather banner. All data is fictional.

The before captures record the state after the first three functional commits. See the [alignment audit](../polish/audit.md) for findings and verification limits.

Recreate the after captures with the production assets built locally.

```bash
npm run build
POLISH_CAPTURE=after npx playwright test tests/e2e/polish-layout.spec.ts
```
