# Design Language

This document defines how Canopy Manifest looks and moves. It supersedes the visual details in SPEC.md section 6 (color, shape, motion). All behavior rules in SPEC.md and ARCHITECTURE.md still apply. Where this document and a rule about safety, clarity, or accessibility conflict, clarity wins.

## 1. Intent

Canopy should feel crafted and alive, not like a generic admin tool. It should also stay calm and fast for a DZM running loads under pressure.

The direction combines:

- **Material Design 3 structure:** tonal color roles, state layers, a shape scale, elevation, and a motion system. We adopt the principles and build them ourselves with Tailwind and CSS variables. We do not install a Material component library.
- **Warmth and personality** from two reference sites (see section 2): a paper-like warm neutral, a confident two-color feel, playful microcopy, and moments of delight.
- **Operational clarity first.** The manifest is a working tool. Personality shows up in small places and never slows down or obscures an action.

## 2. References

These were reviewed from page text and metadata only. Visual details such as layout, spacing, and animation were not observed, so treat them as inspiration and not as a specification.

- **The Art Center (theartcenter.nyc):** a friendly, creative, approachable organization. It uses Material-style icons, an animated logo, and a playful, human tone. Take: character, approachability, and lively details.
- **Seeing Double (seeingdouble.beer):** a single-page interactive illustration with a warm cream theme color (#efe4cd), a two-ink black and amber concept, conversational copy, and a scroll-driven interaction. Take: the warm paper background, a limited, deliberate palette, delightful microcopy, and a sense that interactions have a physical feel.

Do not copy any site's layout, artwork, text, or branding.

## 3. Principles

1. **Clarity before delight.** Every animation or flourish must either explain a change or add personality without cost.
2. **Motion with a purpose.** Animation shows where something came from, where it went, and what just changed.
3. **Density where it matters.** Manifest rows and workload data stay compact and readable. Do not inflate them to look Material.
4. **Sunlight-readable.** Strong contrast, no pale-on-pale text, and visible state in glare.
5. **Never color alone.** Every status keeps an icon and a text label.
6. **Character in the margins.** Empty states, confirmations, and login can be playful. Warnings, conflicts, and errors are plain and direct.

## 4. Color

Keep the light, high-contrast theme. Define everything as CSS variables in one tokens file and map them into the Tailwind theme.

### Foundation

- **Seed color:** Canopy green. Derive a tonal scale (roughly 10 to 99) and the Material-style roles below.
- **Warm paper neutral:** use a warm off-white surface (a cream close to the reference, lightened as needed) instead of cold gray. Verify contrast before settling on it.
- **Roles:** primary, on-primary, primary-container, on-primary-container, secondary, tertiary, surface, surface-container (low, default, high), on-surface, on-surface-variant, outline, outline-variant, error, on-error, error-container.
- **Accent:** one warm accent (amber is a natural fit) for highlights, selection, and "just changed" moments. Use it sparingly.

### Block families (unchanged in meaning)

Each block type keeps its own color family, with a regular shade and a darker flagged shade:

- Instructor, tandem passenger (green), media flyer, fun jumper, AFF jumper.
- Keep every pair clearly separable when seen at a glance and by someone with color-vision deficiency.
- A flagged block uses the darker shade, with an icon and a text label.

### Rules

- Text on every surface and shade meets WCAG AA (4.5:1 body text, 3:1 large text and UI boundaries).
- Focus rings are at least 3:1 against adjacent colors and clearly visible.
- Verify contrast with an automated check in the test suite, not by eye.

## 5. Typography

- Bundle fonts locally. No font CDN.
- Choose one friendly, highly legible sans-serif for the UI, and optionally one display face for large headings only. Keep the number of font files small.
- Use a Material-style type scale: display, headline, title, body, and label, with defined sizes, weights, and line heights as tokens.
- Use tabular numerals for weights, times, seat counts, and any column of numbers.
- Minimum body size is 14 px on desktop. Manifest block text must read comfortably at arm's length on a laptop.

## 6. Shape and elevation

- Define a radius scale (extra small to extra large, plus full) as tokens.
- Cards, panels, dialogs, buttons, inputs, chips, and the tray use the radius scale.
- **Manifest blocks are the exception.** They keep the Scratch-style notches and the C-shaped instructor container. Soften corners slightly for polish, but never lose the clear parent-and-child distinction.
- Define elevation levels (flat, raised, floating, dragging) using shadow plus a surface tint. Use outlines in addition to shadow so edges stay visible in sunlight.
- A dragged block lifts to the highest level with a subtle scale change.

## 7. Density and layout

- Desktop first, mouse and keyboard. Keep compact manifest rows. Primary actions remain large enough to hit easily (at least 40 px tall on desktop).
- Use an 8 px spacing grid.
- Keep the layout from SPEC.md: top status bar, tray under it, load columns, and the workload panel on the right once it exists.
- Add visual hierarchy: clear section headers, grouped controls, and generous but not wasteful spacing around the board.

## 8. State layers and focus

Every interactive element has distinct, consistent states:

- Hover, focus-visible, pressed, selected, disabled, dragging, and drop-target.
- Use a state layer (a translucent overlay in the role color) for hover and pressed.
- Focus-visible uses a clear ring and never relies on color alone.
- Disabled elements explain why in text when the reason matters.

## 9. Motion

### Tokens

Define motion tokens in one place:

- Durations: short (about 100 to 150 ms), medium (about 200 to 250 ms), long (about 300 ms maximum for anything on an action path).
- Easings: standard, emphasized-decelerate (entering), emphasized-accelerate (leaving).
- A spring configuration for drag settle and snap.

### What animates

- **Drag:** lift on pickup, follow the pointer, and a spring settle on drop.
- **Snap into an instructor container:** the mouth visibly accepts the passenger. The nested block eases into place.
- **Invalid drop:** the block returns to its origin with a short, calm motion and shows the reason. No shaking.
- **Tray:** entries fade and slide in, and leaving entries collapse smoothly.
- **Load columns:** state changes transition the header and badge. The seat counter eases to its new value.
- **Live updates from other sessions:** a brief accent highlight on the changed block, then it fades. Layout must not jump.
- **Banners and toasts:** slide and fade in and out (connection lost, conflicts, confirmations).
- **Pending state:** a subtle in-progress indicator on a block while the hub has not yet acknowledged a change.
- **Route and panel changes:** short fades only.

### Rules

- Animate only transform and opacity where possible. Avoid layout thrash.
- No decorative looping animation, parallax, or scroll hijacking inside the working screens.
- Nothing animates in a way that delays or blocks an action. Input is accepted immediately.
- Respect the operating system's reduced-motion setting. When it is on, replace movement with instant changes or simple fades. Also provide an in-app setting for reduced motion.
- Animations must stay smooth with a full 18-seat load and several columns. Test this.
- A small motion library may be used if it earns its weight. Pin the version, bundle it locally, and record the decision and bundle-size impact in ARCHITECTURE.md. Plain CSS and the Web Animations API are acceptable alternatives.

## 10. Iconography

- Use Material Symbols, bundled locally and subset to the icons actually used.
- Keep one style (weight, fill, and optical size) across the app.
- Icons that carry status always appear with a text label.

## 11. Microcopy and personality

- Friendly, short, and human. Use plain words and active voice.
- Empty states may be lightly playful, for example when no one is waiting in the tray. Keep it short and never at the user's expense.
- Warnings, conflicts, flags, and errors are direct and specific, with no jokes. Say what happened and what to do.
- A short confirmation or small moment of delight on completing a load is welcome. Keep it brief and never block the next action.
- Keep the tone appropriate for a skydiving workplace without making light of risk.

## 12. Screens and components to restyle

- Login.
- Status bar and navigation, including connection status and the weather hold indicator.
- Tray.
- Manifest board, load columns, load headers, and every block type.
- Customers list, booking form, customer detail, and check-in checklist.
- Today screen.
- Buttons, inputs, selects, checkboxes, dialogs, menus, autofill lists, tabs, tables, badges, banners, and toasts.
- Empty, loading, and error states.

Later features (workload panel, flags, readiness, admin panel) are built in this language from the start.

## 13. Implementation approach

- Tokens first: color, type, shape, elevation, spacing, and motion as CSS variables mapped into Tailwind.
- Build a small set of reusable, accessible primitives rather than styling each screen ad hoc.
- No external component library. Do not add a CDN.
- Keep behavior untouched. This is a visual and interaction pass. Existing server rules, tests, and workflows must keep working.

## 14. Acceptance checks

- All existing Vitest and Playwright tests pass. Update selectors only where the markup legitimately changed.
- Automated contrast checks cover every token pair that carries text, and block color pairs remain distinguishable.
- Everything works by keyboard. Focus is always visible.
- Reduced motion is honored, both from the operating system and from the in-app setting.
- No network requests to external hosts at runtime.
- Add Playwright tests for: reduced-motion behavior, invalid-drop recovery with the new motion, and the live-update highlight in a second session.
- Capture before-and-after screenshots at 1440 and 1920 pixel widths for the login, Today, Customers, and Manifest screens, and save them in `docs/design/`.
- State plainly what was not verified, such as performance on real hardware or touchscreen dragging.

## 15. Out of scope

- A dark theme.
- Phone and tablet layouts.
- New features or behavior changes.
- Branding assets such as a final logo.
