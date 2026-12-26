# Editing plans by hand: status report

26 December 2026. Asked for by the user, outside the original milestones.

## Fully implemented and tested

| Feature | Evidence |
| --- | --- |
| Move the wall between two units | 2 m along a 9.1 m deep side moves 18.2 m², and no other unit changes |
| Swap units, move one to another side, add and remove units | Tests, and the browser journey |
| Move the core and corridor, add up to 4 more cores and 4 more corridors | On four building shapes, every m² is used once |
| Rooms: automatic layout, then move walls, add, rename and remove rooms | On four shapes: rooms fill the unit, and all can be reached from the entrance |
| Doors: automatic, add and remove | A door left without a wall is reported, not drawn |
| Rooms in 3D when a floor is opened, and in the DXF file | Browser test, DXF test |
| Different unit sizes, and floors that differ | See `flexible.test.ts` |
| Delete and bring back designs and projects | Hidden everywhere, complete when they return, recorded in the audit trail |

128 of 128 tests and 3 of 3 browser journeys passed. Designs saved before this change give identical figures: 24 were compared.

## Known limits

- Every wall in a unit is straight and runs along or across the corridor. No curved or slanted walls.
- Cores stand beside the main corridor. All floors share the same core and corridor positions.
- Rooms are the same on every floor of a group.
- Shops on the ground floor are always equal and have no rooms.
- IFC has units without their rooms.
- Automatic room sizes are common ones, not MMG data and not a building code. Air shafts are not included, so many bathrooms and kitchens have no window.
- During one browser test the page crashed once. It did not happen again in later runs or in half a minute of watching, and memory stayed level. The cause is not known.
