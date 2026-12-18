# ADR-0098 — One whiteboard open on two screens

- **Status:** Accepted
- **Date:** 2026-12-17
- **Builds on:** ADR-0092 (edit presence) and the cross-window save channel
- **Migrations:** none. No server change.

## Context

A window of the app tells its other windows when it saves, and they reload their data. The whiteboard
took a newer drawing by throwing its canvas away: the view jumped back, and the drawing under way was
lost. When both screens had changed the board, saving stopped with a conflict. A board open on another
computer showed nothing new until it was reloaded.

## Decision

1. **A newer drawing goes into the open one, in place.** The view, the zoom, Undo and the shape being
   drawn stay.
2. **The two are merged shape by shape** (`model/merge.ts`), against the last drawing both had. Each
   side keeps what it added, changed and deleted. Where both changed one shape the later version wins,
   and a change wins over a deletion.
3. **A refused save is merged and sent again.** The conflict choices open only when the other drawing
   does not arrive within 6 seconds.
4. **Another computer is asked for.** An open board looks for a newer drawing every 20 seconds, every 5
   while someone else has it open, and at once when its window comes back into view.

## Alternatives considered

- **A live connection (WebSocket).** Faster, but a second server to run, secure and install for a team
  of this size. The merge would be the same.
- **Sending each stroke to the other windows before it is saved.** Both would then save the same change
  and refuse each other.

## Consequences

- Between windows a shape appears a moment after it is saved, not while it is being drawn.
- Two people who edit the words of one shape at once keep the later words.
