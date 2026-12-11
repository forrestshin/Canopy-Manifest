# Canopy Manifest Design Language

Material 3 governs the interface within the Apple HIG guardrails below. SPEC.md and ARCHITECTURE.md govern server rules, data models, and workflows.

## 1. Goal

Make the manifest quick to scan and operate. Use clear type, quiet controls, solid surfaces, and brief feedback to show the result of an action.

## 2. Precedence and guardrails

**Material 3 leads.** Use Material 3 for the visual language: color roles, tonal surfaces, shape scale, elevation, type scale, components, state layers, and motion vocabulary (including Expressive springs).

**Apple's Human Interface Guidelines are the guardrails.** These rules are not negotiable, and they override any Material guidance that conflicts:

1. **Motion is purposeful.** Every animation must show where something came from, where it went, or what changed. No decorative motion for its own sake.
2. **Feedback motion is brief and precise.** Never make people wait for an animation to finish. Input is accepted immediately, and every animation is interruptible.
3. **Motion is optional.** Honor the system reduced-motion setting and the in-app setting. In reduced motion, remove depth simulation, parallax, animated blur, spinning, and multi-axis or multi-speed movement, and replace movement with a crossfade, highlight fade, or color shift (see section 8.4).
4. **Realistic motion.** Elements move in ways that follow the gesture and match expectation. Something that slides in from the top does not leave sideways.
5. **Comfortable hit regions.** Interactive elements have enough padding to be easy to hit, without hit regions so large that pulling the pointer away takes effort. Adjacent buttons in a group have contiguous hit regions.
6. **Content over chrome.** Keep decoration quiet. The manifest data is the hero.
7. **Respect text size.** Use relative units so browser text-size and zoom settings work (see section 6.4).
8. **Never rely on color alone.** Every status has an icon and a text label.

**Operational guardrails (project rules):**

- Light theme, readable in direct sunlight. No translucency or blur on any surface that carries text. A translucent scrim behind dialogs is allowed.
- Dense, scannable manifest rows. Do not inflate the board to look Material.
- No looping decorative animation. Looping is allowed only for indeterminate progress and skeleton placeholders.

## 3. Layout and spacing

### 3.1 Spacing system

- 4 px base unit, with 8 px as the primary rhythm. Spacing tokens: 4, 8, 12, 16, 24, 32, 48, 64.
- Use only tokens. No ad hoc pixel values.
- Gutters: 24 px page padding at desktop widths. Gaps between cards: 16 px. Gaps between sections: 32 px.

### 3.2 App scaffold

- **Top app bar (64 px).** The Canopy wordmark stays on the left. Connection, weather, and the user menu stay on the right. The bar gains tonal elevation when the page scrolls.
- **Page header.** Show the page title once, in the content header. Reserve space for its actions on the right, and wrap them below the title when needed. Keep booking actions in the header’s normal flow.
- **Navigation rail on the left (80 px).** Icon above label for Today, Customers, Manifest, Admin, and each later destination. The active destination uses a pill-shaped active indicator with a filled icon. This replaces the current top navigation links.
- **Content area.** A warm surface background. Content sits on cards and containers, never directly on dividers and borders.
- Keep the rail visible on every screen. Verify the Manifest board remains usable beside it (see acceptance checks).

### 3.3 Screen layouts

- **Login:** a centered card on a tonal background, with the wordmark, large title, outlined text fields, and a filled button. Entrance animation only on first load.
- **Today:** a responsive card grid. Cards: Arrivals, Missing check-in steps, Waiting for a load, Next load and blockers, Weather hold. Each card has a title row with an icon, a clear primary number or status, and a list.
- **Customers:** a search field and anchored filter menus (date, status, jump type, media package, paid) above a table or list. Row height 48 px (dense) with hover state layer. The narrow Media column puts the tandem media chip on the same center line as the name, arrival, and check-in status. Supporting text flows below. Booking details and tandem Manifest blocks use the same chip. The tray uses a display-only indicator. An extended FAB reads "New booking."
- **Booking form and customer detail:** group fields into titled section cards. Place the same label above each outlined input, select, and textarea. Align control boxes across a form row and put errors or supporting text below them. Keep a checkbox or switch inline before its label. Save and Cancel occupy their own action row.
- **Manifest:** keep the structure (tray under the top bar, load columns, workload panel on the right).
  - Tray: 96 px tall, horizontally scrolling, with a subtle container background and a label.
  - Load columns: 300 to 340 px wide, 16 px gaps. The column header is a high-container surface with the load number, a state chip, the planned time, a seat meter, and the readiness estimate.
  - Workload panel: 320 px wide, one card per instructor with clear grouping of completed and committed numbers.
- **Admin:** a sectioned settings layout. Each section is a card with a title, description, and controls. Use switches, steppers or numeric fields, and segmented buttons for tiers. Changes show a save bar and a confirmation snackbar.
- **Workload:** daily summary cards above two responsive chart cards and the instructor grid. Keep completed and committed data distinct with labels and a stripe pattern on committed bars. Each chart provides labeled values, keyboard focus, a short text summary, and a table alternative.

### 3.4 Hierarchy rules

- One primary (filled) action per region. Secondary actions use tonal or outlined buttons. Tertiary actions use text buttons.
- Align everything to the grid. Consistent left edges within a screen.
- Group related controls and separate groups with space, not lines.

## 4. Color, surfaces, and depth

### 4.1 Palette

- Generate default tokens from Canopy green at build time. Use the same `@material/material-color-utilities` generator at runtime for hub validation, before-paint rendering, and the browser preview.
- Derive neutrals and tertiary accents from the selected seed. The default keeps its warm neutral and amber tertiary accent.
- Keep status roles, the media badge, and all block colors fixed. Verify contrast with generated surfaces, state overlays, and chart fills before applying a palette.
- Roles to define: primary, on-primary, primary-container, on-primary-container, secondary, on-secondary, secondary-container, on-secondary-container, tertiary, on-tertiary, tertiary-container, on-tertiary-container, error, on-error, error-container, on-error-container, surface, surface-dim, surface-bright, surface-container-lowest, surface-container-low, surface-container, surface-container-high, surface-container-highest, on-surface, on-surface-variant, outline, outline-variant, inverse-surface, inverse-on-surface, inverse-primary, scrim, and shadow.
- Add semantic status roles (success, warning, info) generated the same way, each with a container and on-container pair.

### 4.2 Block families

Each block type (instructor, tandem passenger, media flyer, fun jumper, AFF) is its own generated tonal family with:

- A regular container color and its on-color.
- A darker flagged container color and its on-color.
- An icon and accent color.

Keep the five families clearly separable at a glance and for color-vision deficiency. Flags always show an icon and a text label.

### 4.3 Elevation and depth

- Use M3 tonal elevation (surface tint that rises with level) plus soft shadows. Define levels 0 to 5 as tokens. Approximate starting shadows (tune visually):
  - Level 1: `0 1px 2px rgb(0 0 0 / .30), 0 1px 3px 1px rgb(0 0 0 / .15)`
  - Level 2: `0 1px 2px rgb(0 0 0 / .30), 0 2px 6px 2px rgb(0 0 0 / .15)`
  - Level 3: `0 1px 3px rgb(0 0 0 / .30), 0 4px 8px 3px rgb(0 0 0 / .15)`
- Cards come in three kinds: filled (container color, no shadow), elevated (level 1), and outlined (1 px outline-variant).
- Keep a 1 px outline-variant border on blocks and cards where sunlight contrast needs it.
- Use scrims only behind modal dialogs and side sheets (about 32% opacity).

### 4.4 State layers

Use M3 state layers on every interactive element: hover 8%, focus 10%, pressed 10%, dragged 16%, in the role's on-color. Selected items use the secondary-container. Disabled elements use 38% opacity content and explain why in text when the reason matters.

### 4.5 Contrast

- WCAG AA: 4.5:1 for body text, 3:1 for large text, icons, and UI boundaries, on every token pair and every state.
- Extend the automated contrast test to cover all new roles, block families, and state layers.

## 5. Shape

Define these tokens and use them consistently:

- Extra small 4 px, small 8 px, medium 12 px, large 16 px, extra large 28 px, full (pill).
- Buttons: full. Chips: small. Cards: medium. Text fields: extra small on top corners with an outlined variant at 4 px all around. Dialogs: extra large. Menus: extra small to small. FAB: large.
- Manifest blocks keep their Scratch-style notches and C-shaped instructor container. Use a medium corner radius on the block body, and keep the parent-and-child distinction unmistakable.

## 6. Typography

### 6.1 Typeface

- One variable UI font, bundled locally as a Latin subset (woff2). Keep Manrope if it renders crisply and supports tabular figures. Otherwise switch to Inter or Roboto Flex. Record the choice and file sizes.
- No font CDN.

### 6.2 Type scale (M3)

Define tokens for size, line height, weight, and tracking:

- Display: large 57/64, medium 45/52, small 36/44.
- Headline: large 32/40, medium 28/36, small 24/32.
- Title: large 22/28, medium 16/24 (weight 500), small 14/20 (weight 500).
- Body: large 16/24, medium 14/20, small 12/16.
- Label: large 14/20 (weight 500), medium 12/16 (weight 500), small 11/16 (weight 500).

### 6.3 Usage

- Page titles: Headline small. Card titles: Title medium. Block names: Title small. Weights, times, and counts: Body medium with tabular figures.
- Build hierarchy with weight and tone as well as size.
- Nothing smaller than 12 px, and nothing smaller than 14 px for data staff must read quickly.

### 6.4 Text scaling

- Define sizes in rem. The layout must survive browser text size set to 150% and page zoom to 200% at a 1440 px viewport with no clipped text, overlapping controls, or unreachable buttons.

## 7. Icons and controls

### 7.1 Icons

- Material Symbols (Outlined), bundled locally and subset to used icons. Variable axes: weight 400, grade 0, optical size 24 (20 in dense rows).
- Use the fill axis to show selection (for example the active rail destination), and animate the fill change.
- Icons that carry status always appear with a text label.

### 7.2 Component inventory

Build each as an accessible reusable primitive with all states (default, hover, focus-visible, pressed, selected, disabled, error where relevant):

- Buttons: filled, tonal, outlined, text, icon button, FAB, extended FAB.
- Segmented buttons and chips (assist, filter, input, suggestion).
- Switch, checkbox, radio.
- Text fields (outlined, with floating label, supporting text, error state, leading and trailing icons).
- Menus, autofill list, select.
- Dialogs, side sheet, snackbar, tooltip.
- Tabs, navigation rail, top app bar.
- Cards (filled, elevated, outlined), list items, table rows.
- Badges, linear and circular progress, skeleton placeholders.

### 7.3 Sizing and hit regions

- Desktop controls: 40 px high for buttons and 56 px for text fields. Icon buttons are 40 px with a 48 px effective hit region.
- Keep a visible focus ring on keyboard focus (2 px, offset 2 px, 3:1 contrast). Mouse clicks do not show the ring.
- Contiguous hit regions for grouped controls.

## 8. Motion system

Strength: clearly noticeable but quick. Spatial changes (drag, snap, size, position) use springs. Color and opacity changes use duration and easing, with no overshoot.

### 8.1 Tokens

Define in one place and expose to CSS and the animation helper.

Durations (ms): short1 50, short2 100, short3 150, short4 200, medium1 250, medium2 300, medium3 350, medium4 400, long1 450, long2 500. Only manifest drag settles and large surface changes may exceed 300 ms. Never make an action wait on a longer animation.

Easing:

- standard `cubic-bezier(0.2, 0, 0, 1)`
- standard-decelerate `cubic-bezier(0, 0, 0, 1)` (entering)
- standard-accelerate `cubic-bezier(0.3, 0, 1, 1)` (exiting)
- emphasized-decelerate `cubic-bezier(0.05, 0.7, 0.1, 1)` (entering, expressive)
- emphasized-accelerate `cubic-bezier(0.3, 0, 0.8, 0.15)` (exiting, expressive)

Springs (mass 1; the damping value below is a damping ratio ζ, so convert to a damping coefficient with `c = 2 · ζ · √stiffness` when a library expects one):

| Token | Stiffness | Damping ratio | Use |
| --- | --- | --- | --- |
| Spatial fast | 800 | 0.6 | Small items: buttons, switches, chips, flags |
| Spatial default | 380 | 0.8 | Blocks, cards, sheets, reflow |
| Spatial slow | 200 | 0.8 | Large surfaces only |
| Effects fast | 3800 | 1.0 | Small color and opacity changes |
| Effects default | 1600 | 1.0 | Most color and opacity changes |
| Effects slow | 800 | 1.0 | Large surface color and opacity |

Spatial springs may overshoot. Effects springs never do. Overshoot is allowed only on drop-and-snap, the FAB, switches, chips, flags, and button shape changes. It is never used on numbers, banners, tables, or layout reflow of columns.

### 8.2 Implementation

- All animation goes through one motion helper module that reads these tokens. No one-off durations or curves in components.
- Prefer CSS transitions for simple state changes. Use the Web Animations API or the Motion library (`motion`, MIT, pinned version, bundled locally) for springs, layout reflow, and shared-element transitions. If Motion is used, record the version and bundle-size impact in ARCHITECTURE.md. Aim for no more than about 75 KB gzipped added across all new dependencies and report the actual figure.
- Animate transform and opacity wherever possible. Avoid animating layout properties directly.
- Every spring animation is retargetable and interruptible. New pointer input takes over immediately.

### 8.3 Animation catalog

**Global**

- **Press ripple and state layers** on all buttons, chips, list rows, and rail items. The ripple starts at the pointer position and fades over about 300 ms.
- **Button press shape change:** filled and tonal buttons ease their corner radius from pill to 12 px while pressed (spatial fast spring), and back on release.
- **Hover:** cards and rows lift one elevation level and show the hover state layer within 100 ms.

**Navigation and pages**

- **Rail active indicator:** the pill slides and resizes between destinations using the spatial default spring. The icon fill animates from 0 to 1.
- **Page transitions** between destinations use a fade-through: the outgoing page fades out over about 90 ms, then the incoming page fades in over about 210 ms while scaling from 92% to 100%. Total at most 300 ms.
- **Top app bar:** shifts to a higher tonal elevation as the page scrolls.

**Surfaces and feedback**

- **Dialogs:** scale from 90% and fade in with emphasized-decelerate (250 ms). Exit uses emphasized-accelerate (150 ms). Focus is trapped and returns to the trigger on close.
- **Menus and autofill lists:** expand from their anchor (scale Y from 80% with the origin at the anchor, plus fade) over 150 ms.
- **Snackbars:** slide up and fade in, then dismiss after about 5 seconds, with an optional action. They are announced politely to assistive tech.
- **Banners (connection lost, weather hold):** animate height and opacity open and closed. The weather hold chip pulses once when activated, not repeatedly.
- **Form fields:** labels stay above the control. Use the outlined focus state and fade in supporting text.
- **Switches, checkboxes, radios, segmented buttons, chips:** thumb and indicator movement use the spatial fast spring. The checkmark draws in over 150 ms.
- **Extended action:** keep the label visible inside the page header so the action retains its space when the page scrolls.
- **Progress:** linear indeterminate progress for page-level loading. A small circular indicator on a block while the hub has not acknowledged its change.
- **Skeletons:** shown only if loading takes longer than 150 ms, with a slow shimmer.
- **First-load entrance:** cards and list rows fade in and rise 8 px with a 30 ms stagger for at most 8 items (about 240 ms total). Plays once when a screen mounts, never on live data updates.
- **Appearance:** a brief crossfade between validated hub palettes, with immediate application in reduced motion.
- **Workload charts:** donut sweeps and bar growth use effects springs. The number readouts roll. Reduced motion updates chart geometry immediately and uses the existing number fade.

**Manifest board**

- **Pickup:** the dragged block scales to about 103%, rises to elevation level 4, and follows the pointer with no lag. A dashed ghost outline remains in its original slot, and neighbors reflow smoothly (spatial default spring) to show the gap.
- **Valid drop target:** the target highlights with a primary-container outline. An instructor C-block's mouth opens (height animates) when a compatible tandem passenger is over it. The gap between neighbors opens with the spring.
- **Invalid target:** a subtle error-container tint and a not-allowed cursor, with the reason shown in a tooltip. No shaking.
- **Drop and snap:** the block settles into place with the spatial fast spring, with slight overshoot. Neighbors reflow with the spatial default spring. A nested passenger eases into the instructor's mouth with a small settle.
- **Pending then confirmed:** the block shows the small circular indicator while pending. When the hub acknowledges, the indicator resolves into a brief check and a tertiary-container highlight that fades over about 400 ms. The UI never shows confirmation before the hub acknowledges.
- **Rejected drop:** the block springs back to its origin along its path (spatial default), and a snackbar explains the reason.
- **Tray:** new entries scale in from 90% and fade in. Leaving entries collapse their width. Remaining entries reflow with the spring.
- **Load columns:** reordering uses layout animation. The state chip cross-fades and shifts color over 200 ms. The seat count changes with a rolling digit animation (200 ms). The seat meter bar animates its width with an effects spring, and switches to the error role with an icon when full.
- **Live updates from other sessions:** the changed block gets a tertiary-container highlight that fades over about 600 ms, with a polite live-region announcement. Layout must not jump.
- **Flags:** a flag scales in with the spatial fast spring. Clearing it plays a check draw, then the flag collapses over 250 ms.
- **Workload panel:** changing numbers roll over 200 ms. The workload bar for each instructor animates its width. A new flag icon pulses once.
- **Readiness estimate:** changed times cross-fade. A blocker that clears plays a check draw. "Ready now" gets a single, quiet success flourish.
- **Load completion:** the state chip morphs into a completed check with a short tonal pulse. No confetti.
- **Weather hold:** the top bar chip shifts to the error-container role. A banner slides in above the board. Controls that are blocked by the hold show a tooltip explaining why.

### 8.4 Reduced motion

The DZM menu offers System, Reduced, and Full. The browser-wide preference applies immediately and persists on that device. The operating system’s reduced-motion setting takes priority in all three modes.

| Normal behavior | Reduced behavior |
| --- | --- |
| Spring settles and overshoot | Instant or a 100 ms fade |
| Ripple | State layer only |
| Drag lift scale | Elevation change only, no scale |
| Layout reflow of neighbors | Instant |
| Fade-through page transition | 100 ms crossfade |
| Rolling digits | 100 ms crossfade |
| Skeleton shimmer | Static placeholder |
| Pulses and flourishes | Color fade only |
| Dialog and menu scale | Fade only |

Information conveyed by motion (for example where a dragged block landed) must still be conveyed by a static cue such as a brief highlight or a message.

### 8.5 Performance

- Keep the 18-seat, five-column board at or near 60 fps. Re-measure p95 frame interval and report it.
- Test with 4x CPU throttling. Input must stay responsive and no interaction may be dropped.
- No layout shift from animation. Use fixed dimensions or reserved space for incoming elements.

## 9. Accessibility checklist

- Full keyboard operation of every component and animation-driven interaction. Focus is always visible and logical.
- Drag and drop keeps its keyboard and type-ahead alternatives. Animated feedback is mirrored in text and live regions.
- Labels, roles, and states on every control. Dialogs trap and restore focus.
- Contrast and hit-region checks are automated.
- No information conveyed only by color or only by motion.

## 10. Implementation approach

1. **Tokens:** a generation script writes the palette tokens. Color, type, shape, elevation, spacing, and motion tokens live in one place and map into the Tailwind theme. Support for a dark theme should not be blocked by the token structure, but a dark theme is not built now.
2. **Primitives:** build the component inventory in `web/src/ui/`. Screens use primitives only. No ad hoc styling.
3. **Design gallery:** add a development-only route that shows every primitive in every state, the type scale, the palette, the elevation levels, and each motion token. It is not shown in production navigation. Use it for review and tests.
4. **Screens:** migrate each screen onto the primitives and the new layout.
5. **Motion:** add the motion helper, then the catalog, in priority order: manifest drag, pending and confirmation, live-update highlight, navigation, dialogs and menus, the rest.
6. **No component library.** Use the locally bundled `@material/material-color-utilities` for build and runtime palettes. The Motion library remains optional if justified. Charts use inline SVG without a chart dependency.

## 11. Acceptance checks

- All existing Vitest and Playwright tests pass. Change selectors only where markup legitimately changed.
- Contrast tests cover every token pair and every state layer, plus block family distinguishability.
- A Playwright check asserts that primary interactive controls are at least 40 px tall on desktop.
- Keyboard-only walkthrough of the full demo path passes.
- Reduced-motion tests cover the system setting and the in-app setting, and assert that no spring or scale transform runs when reduced.
- Motion tests: drop-and-snap settles and can be interrupted mid-flight, a rejected drop returns the block to its origin, the live-update highlight appears in a second session, and the pending state never shows as confirmed before acknowledgment.
- At 1440 px, the Manifest shows at least three load columns of at least 300 px beside the rail and workload panel. At 1920 px, at least four.
- At 150% browser text size and 200% zoom, no clipped text or unreachable controls.
- Measure and report the p95 frame interval on the full board, normally and with 4x CPU throttling.
- No runtime requests to external hosts.
- Save before-and-after screenshots at 1440 and 1920 px for Login, Today, Customers, booking form, customer detail, Manifest, and Admin in `docs/design/`. Record short Playwright videos of drag and snap, a rejected drop, and a live update in a second session.
- State plainly what was not verified, such as sunlight readability, real touchscreens, and drop zone hardware.

## 12. Out of scope

- A dark theme (the tokens must not prevent adding one later).
- Phone and tablet layouts.
- New product features or behavior changes.
- Audio, haptics, and confetti.
- A final logo.

## 13. Implemented motion decisions

- The token generator supplies static CSS for the shared helper. CSS handles simple surface feedback. The Web Animations API plays sampled damped springs with interruptible channels. No runtime animation package is installed.
- Native drag keeps the source and target hit regions reserved. Neighbors respond with transforms, and the instructor mouth uses an opening accent inside its existing bounds. Committed changes move neighboring blocks through positional reflow. Stable hit regions take priority over animating their height.
- The initiating Manifest and tray retain their previous snapshot while waiting for the write response. Observers still receive committed records through SSE. Success cues appear after the originator receives acknowledgment.
- Feedback uses accessible labels and a polite update message. The meter and digits always expose current values. Number changes slide the incoming value into place. Reduced motion uses a short fade or immediate updates.
- Banners reveal within their committed layout bounds. Page fade-through uses browser snapshots, so the active controls stay full-size. The operating state changes immediately. Modal exits use a noninteractive, fading snapshot after focus returns. Flag and blocker removals use the same idea so the live control disappears as soon as its state changes.
- The sticky desktop toolbar keeps the FAB reachable when its label collapses. At narrow zoom layouts, the workload panel follows the board so essential controls remain reachable.
- The [Pass B verification](docs/design/pass-b.md) records performance, playback samples, and field checks still outstanding.

### Tandem passenger picker

The instructor slot opens a top-layer combobox beside its trigger. It keeps the C-block height and board position fixed. The visible search label and list remain available to keyboard and pointer users. Arrow keys move through results while the input retains focus. Enter selects, and Escape returns focus to the slot. The first recommended passenger has a text and icon marker, with pairing warnings on separate lines.

### Reordering load columns

Open load headers have a dedicated reorder handle. Locked headers show a lock and keep their numbered slots. A drag image lifts from the handle and leaves the original outline in place, while other open columns preview the destination using the spatial default spring. The board keeps its confirmed order until the hub responds. The moved column settles with the spatial fast spring and keeps a visible outline when reduced motion is active. The handle supports Space or Enter, Left and Right, and Escape. The state menu also offers Move earlier and Move later. The result snackbar offers Undo.

### Preference group markers

A fixed color dot and the group name identify a preference group. In the tray and on the board, a short label sits in a top-left tab on the card’s surface. It keeps its own row above the name, media, and state controls. Group membership leaves the block fill, notch, and flagged shade intact. Active groups on the same Denver date have distinct short labels, including when colors are reused.
