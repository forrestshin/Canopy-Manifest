# Customers media column

The before and after captures use the fictional demo in Chromium at 1280, 1366, 1440, 1536, and 1920 CSS pixels, DPR 2, and 100% text.

| CSS width | Before | After |
| --- | --- | --- |
| 1280 | [Before](before/1280-customers.jpg) | [After](after/1280-customers.jpg) |
| 1366 | [Before](before/1366-customers.jpg) | [After](after/1366-customers.jpg) |
| 1440 | [Before](before/1440-customers.jpg) | [After](after/1440-customers.jpg) |
| 1536 | [Before](before/1536-customers.jpg) | [After](after/1536-customers.jpg) |
| 1920 | [Before](before/1920-customers.jpg) | [After](after/1920-customers.jpg) |

The Media column keeps the compact tandem chips beside the first line of the name, arrival, and check-in cells. Booking type and missing steps stay on the lines below. Fun jumper and AFF rows leave the Media cell empty.

To recapture the current list after a build, run:

```bash
POLISH_MEDIA_CAPTURE=after npx playwright test tests/e2e/polish-layout.spec.ts
```
