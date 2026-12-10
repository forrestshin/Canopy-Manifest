# Pass B motion verification

## Drag and snap gate

`npm run test:e2e -- --grep 'responsive during drag|drags an instructor'` passed all three Chromium tests. The benchmark samples requestAnimationFrame intervals for 1.2 seconds while moving a block from a full 18-seat load across the five-column, 2240 × 1200 board. It asserts the move commits at both speeds.

| CPU slowdown | p95 frame interval | Frames |
| --- | --- | --- |
| 1× | 16.8 ms | 73 |
| 4× | 16.8 ms | 69 |

The instructor mouth uses a spring-driven opening indicator inside a fixed drop region. The source footprint stays reserved during pickup so controls and drop targets stay where the operator expects. The board applies positional reflow when the server commits a changed arrangement.
