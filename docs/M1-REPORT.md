# M1 status report: site and land engine

25 December 2026

## Fully implemented and tested

| Feature | Evidence |
| --- | --- |
| Rectangle, square, L shape, triangle and any other simple shape, up to 60 corners | 10 plots calculated by hand, each also rotated three ways and drawn in reverse. All within 0.01 m² |
| Any number of street sides, street width and setback per side | Tested with five street sides |
| Land after setbacks | Also checked on 400 random plots, half of them star-shaped with sharp corners, against an independent distance test |
| Coverage, floors, height and FAR limits, and which one decides | Tested one by one |
| Preliminary parking count | Rounded up, and shown as unknown when data is missing |
| Specific messages for wrong, conflicting or missing data | Each message has a test |
| Editor: drag, add and remove corners, exact lengths, coordinates, free drawing, undo, zoom | Full browser journey in Chrome |
| Saving, permissions, protection from old copies, audit trail | Every role tried against both new routes |

The browser and the server use the same engine. The server recalculates on every save and read, and refuses results sent by a browser.

## Partially implemented

- Source of the limits is recorded as text. Attaching the official document needs file storage, which comes in M5.
- Usage and "other constraints" are recorded but do not affect the numbers yet.

## Not implemented

- Buildings, floor plans and 3D. That is M2.

## Tests run

| Test | Result |
| --- | --- |
| Type check | Passed |
| Engine, server and database tests | 58 of 58 passed |
| Browser journeys in Chrome | 2 of 2 passed |

Problems found by testing and fixed: a setback error of about 6 m² at very sharp inward corners, a wrong message for a boundary that folds back, and a drawing area taller than a laptop screen.

## Differences from the plan

- Plots are stored as one checked record per project, not three tables. Results are never stored, so they cannot go out of date.
- Internal precision is a tenth of a millimetre instead of a whole one, to keep the 0.01 m² target on large slanted plots.
- One plot per project for now.

## Known limits

- Floor heights start at 4 m for the ground floor and 3 m above. These are assumptions the user can change.
- Where a corner points sharply into the plot (over 300 degrees), the setback follows the corner instead of extending both lines. The editor asks for an engineer's check there.
- Limits are only those the user enters. The screen says this is not proof of legal compliance.

## Next: M2

Building footprint, core, floors, unit areas, floor plans, elevations and the 3D studio.
