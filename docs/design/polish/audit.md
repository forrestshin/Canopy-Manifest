# Polish 2 alignment audit

Baseline recorded after the filter, media package, and tandem picker commits and before shared layout changes. Chromium used the fictional history-rich demo at 1440 and 1920 CSS px, with a 1080 CSS px viewport height, DPR 2, and 100% text size. The large Admin and Workload views use full-page captures. [Before captures](../polish-2/before/)

| Surface | Findings |
| --- | --- |
| Login | The card, title, and leading field edges aligned at both widths. The sign-in icon and label used the button’s flex alignment. |
| Today | Expected arrivals, missing steps, and waiting cards shared an outer grid. Names, media letters, and times used independent row flow, so the letter could sit away from the name and time alignment varied with the contents. |
| Customers and filters | The filter trigger row stayed below the name search. The result count abutted the table and started farther right than its first column. Media controls needed breathing room below the customer type. |
| New booking and detail | Fields shared an outline shape and label position. Native date and time text needed the same internal alignment as text fields and selects. The shorter booking group stretched its implicit rows and drifted away from the other group. Booking details and history shared a top edge. |
| Manifest controls and columns | The Aircraft select, planned time, and create action lined up externally. Browser-owned date and time segments could sit above the optical center of the outlined field. The two setup cards stretched to the tallest wrapped form. Columns intentionally scroll within the board and the tray scrolls independently. At 1440, their edges reveal the next item. |
| Manifest blocks and slots | The instructor, tandem, and flyer groups retained clear nesting. Sport and AFF have separate type treatments in the tray. The passenger picker no longer expands its parent. The mouth cutout and slot boundaries remain inside each block. |
| Workload | Four summary cards stretched to match the multiline Top suggestion card. The heading was focused with browser-controlled scroll, which could tuck it behind the sticky bar after navigation. The donut was horizontally centered in the default capture, while the full-width legend separated names from their values by much of the card width. Rank copy, restrictions, and missing recent data shifted the sections and table controls between instructor cards. |
| Admin | The roster, packages, turnaround, aircraft seating, operating settings, Appearance, and Demo tools were reviewed with their editors visible. The Appearance radio dot, swatch, and label used separate positioning and the wrapped items started at arbitrary columns. Numeric and time fields inherited inconsistent browser text metrics. The Demo buttons and switch used the form action column. |
| Menus, dialogs, banners, snackbar | Filter and state menus opened inside the viewport and the date dialog was centered. Icon and label alignment was implemented separately across banners, actions, and other content. The snackbar and hold banner were recorded in context. |

## Alignment changes

- The field primitive now shares a fixed control height, symmetric vertical padding, line height, and tabular figures for date, time and number text. Chromium date segments use the same line box. Booking field groups start at the top and keep uniform spacing even when one group has fewer fields.
- Icon and label pairs share a centered layout. Today groups names and package letters together, with a separate right-aligned time column. Customer result counts align to the table inset.
- Appearance uses equal-width radio tiles and puts the check on the swatch. The radio remains the keyboard control.
- Instructor cards share six grid rows for identity, tier, rank, statistics, restrictions and recent weights. Empty cards retain those rows and omit unavailable table actions. The four numeric summary cards have their own row.
- The Workload chart and compact legend are centered together. Values are aligned and use tabular figures. Page navigation resets the scroll position before the focused Workload heading can move behind the app bar.
- The anchored surface observes its content, so asynchronously loaded picker results can use the space around the anchor. Menus and confirmations stay in the browser top layer. Intentional scrolling remains in the tray, load columns, and long popovers.

[After captures](../polish-2/after/)

## Remaining verification

The geometry checks cover the specified fixture and breakpoints. They measure the native input box and CSS line metrics. Browser-owned glyph placement and native picker chrome on Safari and Firefox still require separate visual checks. Rounded Scratch notches and scroll edges intentionally extend to their designated boundaries. Keyboard operation was exercised in Chromium. Screen-reader output, physical displays, and live drop-zone hardware were outside the audit.
