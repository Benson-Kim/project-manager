# ADR-0096 — Compact sizes everywhere, from one place

- **Status:** Accepted
- **Date:** 2026-12-17
- **Amends:** STANDARDS §5.3 (control sizes and the list bar)
- **Migrations:** none. No server change.

## Context

The to-do views moved to small controls and a short bar with the less-used tools behind ⋮. Every
other screen kept 40 px buttons, 44 px rows and 14 px text, written out as fixed classes in about
140 files. The client asked for the whole app to look like the to-dos. It was agreed that everyone gets
it, with no setting; every list gets the to-do bar; all text gets smaller, table rows and form
entries included; the left menu and the top header too.

## Decision

1. **Sizes have names, set once in `globals.css`.** A control says `min-h-control`, never
   `min-h-10`. One media query makes them large for touch screens, windows under 768 px and paper.

   | | Computer | Phone, touch, paper |
   | --- | --- | --- |
   | Buttons, inputs, filters, tabs, menu items (`control`) | 32 px | 40 px |
   | Small row actions (`mini`) | 28 px | 36 px |
   | Table rows | 36 px | 44 px |
   | Left menu rows (`nav`) | 36 px, 13 px text | 44 px, 16 px text |
   | Top header (`shell`) | 48 px | 56 px |
   | Control, table and form text (`text-sm`) | 12 px | 14 px |
   | Page titles (`text-base`) | 14 px | 16 px |
   | Padding in cards, panels and drawers (`pad`) | 12 px | 16 px |

2. **Nothing anyone clicks is under 24 px** (WCAG 2.2 target size, AA).
3. **Paper keeps its text.** Printed pages, PDFs, and a document drawn on screen as a sheet of paper
   (`data-paper`: a notes page, minutes, a report) keep the old text sizes. So do shapes on
   drawing surfaces, and long written text stays 14 px.
4. **Every list has one bar:** search, filters, List / Grid, then ⋮ with Table layout, Full screen,
   Print and the list's own exports. Every list can therefore go full screen.
5. **A row height someone saved is kept.** Only the default row height went from 44 to 36 px.
6. **A guardrail test** (`src/tests/compact-ui-guardrails.test.ts`) fails when a fixed control height
   comes back. Drawn shapes are listed there by file.

## Alternatives considered

- **A compact setting per person.** Two looks to design, test and support; it was turned down.
- **A smaller root font size.** One line, but it shrinks paper, spacing and shapes as well, and
  overrides a reader's own browser text size.
- **Changing the fixed classes to smaller fixed classes.** Phones would lose their touch targets.

## Consequences

- More rows fit on a screen. People find Print, Full screen and the exports behind ⋮ on every list.
- A window made narrower than 768 px on a computer gets the large sizes.
- A laptop whose main pointer is its touch screen gets the large sizes; one with a mouse or a
  touchpad gets the small ones.
