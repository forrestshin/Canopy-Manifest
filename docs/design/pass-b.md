# Pass B motion verification

## Drag and snap gate

`npm run test:e2e -- --grep 'responsive during drag|drags an instructor'` passed all three Chromium tests. The benchmark samples requestAnimationFrame intervals for 1.2 seconds while moving a block from a full 18-seat load across the five-column, 2240 × 1200 board. It asserts the move commits at both speeds.

| CPU slowdown | p95 frame interval | Frames |
| --- | --- | --- |
| 1× | 16.8 ms | 73 |
| 4× | 16.8 ms | 69 |

The instructor mouth uses a spring-driven opening indicator inside a fixed drop region. The source footprint stays reserved during pickup so controls and drop targets stay where the operator expects. The board applies positional reflow when the server commits a changed arrangement.

## Final verification

December 9, 2026 · Chromium on macOS.

| Command | Result |
| --- | --- |
| `npm test` | 212 tests passed in 8 files. |
| `npm run test:e2e` | 23 tests passed. The generated tokens, TypeScript checks, and production build also passed. |
| `CANOPY_RECORD_MOTION=1 ./node_modules/.bin/playwright test --grep 'records motion review clips'` | 1 recording test passed and produced 3 WebM clips. |

The final run measured p95 at **16.8 ms across 72 frames at 1×** and **16.8 ms across 69 frames at 4×**. Both moves committed. Browser checks covered interruption during a snap, the rejected return, acknowledgment gating after a hub commit, observer highlights, keyboard and type-ahead placement, System and in-app reduced motion, stable drag footprints and desktop hit regions, and zero external requests in the offline workflow test.

The signed-in navigation fade-through uses browser-rendered view snapshots where supported. The live control geometry stays at full size. Browsers without that API switch views immediately. Reduced motion skips the spatial effects, including in-flight springs, and preserves text and status cues.

Production Vite assets compared with the accepted Pass A build grew from 90.45 to 94.16 kB gzipped JavaScript (**+3.71 kB**) and 12.45 to 13.71 kB gzipped CSS (**+1.26 kB**). Fonts and runtime dependencies stayed the same.

## Clips

- [Drag and snap](motion/drag-and-snap.webm)
- [Rejected drop](motion/rejected-drop.webm)
- [Live update in an observing session](motion/live-update-observer.webm)

The clips use fictional records on the local Playwright hub. Physical touchscreens, drop zone hardware, sunlight, assistive technology beyond the covered keyboard and live-region assertions, and browsers other than Chromium remain unverified.
