# Design V2 Pass A screenshots

[Pass B motion verification and videos](../pass-b.md).

Full-page captures with a 1080 px viewport height at both widths. The images use the fictional demo in Chromium on loopback, with reduced motion enabled. The baseline is `v0.1.0-prototype`.

| Screen | Before at 1440 px | After at 1440 px | Before at 1920 px | After at 1920 px |
| --- | --- | --- | --- | --- |
| Login | [Before](before-login-1440.png) | [After](after-login-1440.png) | [Before](before-login-1920.png) | [After](after-login-1920.png) |
| Today | [Before](before-today-1440.png) | [After](after-today-1440.png) | [Before](before-today-1920.png) | [After](after-today-1920.png) |
| Customers | [Before](before-customers-1440.png) | [After](after-customers-1440.png) | [Before](before-customers-1920.png) | [After](after-customers-1920.png) |
| Booking form | [Before](before-booking-1440.png) | [After](after-booking-1440.png) | [Before](before-booking-1920.png) | [After](after-booking-1920.png) |
| Customer detail | [Before](before-detail-1440.png) | [After](after-detail-1440.png) | [Before](before-detail-1920.png) | [After](after-detail-1920.png) |
| Manifest | [Before](before-manifest-1440.png) | [After](after-manifest-1440.png) | [Before](before-manifest-1920.png) | [After](after-manifest-1920.png) |
| Admin | [Before](before-admin-1440.png) | [After](after-admin-1440.png) | [Before](before-admin-1920.png) | [After](after-admin-1920.png) |

## Verification on December 9, 2026

| Check | Result |
| --- | --- |
| `npm test` | 212 tests passed across 8 files, including 135 contrast and block-family checks. |
| `npm run test:e2e -- --grep-invert 'capture design screens'` | 22 tests passed in Chromium. The filter excluded the temporary screenshot script. |
| `npm run build` | Production TypeScript and Vite build passed. No gallery chunk was produced. |
| `VITE_CANOPY_DESIGN_GALLERY=1 npm run build` and a targeted Chromium smoke test | Gallery rendered, dialog focus returned on Escape, and the side sheet dismissed by keyboard. Zero external requests were observed. |
| Capture at 1440 and 1920 px | 28 files across seven screens and two versions. Manrope remained tabular with both builds. |

The Chromium extension test verified a 24 px default font at a 1440 px viewport and genuine 200% tab zoom yielding a 720 px layout viewport. The test visits Login, Today, Manifest, Customers, the booking form, detail, and Admin, and checks page width and representative actions. The unzoomed Manifest test checks at least three complete 300 px columns at 1440 px and at least four complete 320 px columns at 1920 px, beside the rail and workload panel.

The normal build grew from 88.75 to 90.45 kB gzipped JavaScript and from 8.47 to 12.45 kB gzipped CSS. Manrope stayed at 24,436 bytes. The variable icon font grew from 4,128 to 9,168 bytes. The color utility runs only in the generation script.

Pass A uses static pointer-position press feedback and simple CSS transitions. Pass B owns the new spring and ripple choreography, explicit motion modes, motion videos, and 4× CPU profiling. Existing drag rejection, live updates, and reduced motion behavior still pass. Chromium was the only browser tested. Sunlight, physical touchscreens, screen reader behavior, and drop zone hardware remain unverified.
