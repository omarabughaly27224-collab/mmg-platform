# M2 and M3 status report: simulation, finance, comparison and approval

25 December 2026. The rule-based half of M4 is included.

## Fully implemented and tested

| Feature | Evidence |
| --- | --- |
| Building model: footprint, floors, basements, core, corridor, equal units, shops, parking | Areas match hand calculations. On five plot shapes, the spaces fill each floor with no gaps or overlaps |
| Live 3D, with a camera for each facade and any floor opened | The volume of the 3D shapes equals floor area times height, measured from the triangles themselves |
| Floor plans, elevations and hand editing of the shape | Drawn from the same model. Browser test drags a corner and checks the areas |
| Limits checked: coverage, floors, height, FAR, parking, buildable land | One test for each |
| Warnings: divided, narrow or closed-off units, thin building necks | Tested |
| Finance, with every line shown as rate times quantity | Hand-calculated example. A missing price gives no profit instead of a wrong one |
| Money hidden from people without permission | Tested on every address that returns a design |
| Comparison of up to four designs | Browser test |
| Versions, what changed, restore | Old versions cannot be edited, even in the database |
| Submit, return, reject, approve | Nobody can decide on work they prepared. A reason is required to return or reject |
| Four rule-based proposals | On five plot shapes: four clearly different designs, inside every limit |
| Browser edition on GitHub Pages | Same test run on the built site |

## Partially implemented

- **Proposal generator:** works by rules. AI concepts need an AI account.
- **Facade concept:** three looks composed by hand from MMG's own Wesal, Azha and 9Hub pictures, plus a plain one. They are approximations, not copies of the real drawings. Balconies and frames project up to 1.5 m and are not counted in any area or checked against setbacks.
- **Reviews** need several people, so the browser edition does not have them.

## Not implemented

- Reference to MMG's past projects (M5), because no drawings have been supplied.
- Profit over time with instalments (M8).

## Tests run

| Test | Result |
| --- | --- |
| Type check | Passed |
| Engine, 3D, server and database | 92 of 92 passed |
| Browser journeys in Chrome | 3 of 3 passed |

Found by looking at the result and fixed: on an L-shaped plot, one proposal had two blocks joined by a very thin neck.

## Differences from the plan

- three.js is used directly, without React Three Fiber. One scene did not need another library.
- Comparison bars are drawn by the page itself, without ECharts.
- "Sales mix" is separate prices for units, shops and parking.

## Known limits

- One corridor and one core per floor. Large or complex buildings need more.
- Units are zones with an area. There are no rooms, walls or doors inside them.
- Unit sizes can differ, and up to ten groups of floors can differ in size and division (added 26 December). All floors share one core position and one corridor line.
- Floors above the ground can only be smaller than the footprint, not shaped freely.
- GFA, BUA and NSA follow the definitions in the plan, which MMG has not confirmed.
- Default sizes, such as a 5 x 5 m core and 30 m² for each parking space, are assumptions the user can change.
- These are concept designs. A licensed engineer must review them.
