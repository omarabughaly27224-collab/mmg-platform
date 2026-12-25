# M6 and M7 status report: dashboard, notifications, CAD and BIM files

25 December 2026

## Fully implemented and tested

| Feature | Evidence |
| --- | --- |
| Executive dashboard: totals, stages, design status, project comparison, filters | Uses the approved design, or the latest one marked as an estimate. Counts projects without data |
| Notifications, with a choice of kinds | Tested: the right people, never the person who acted, and switched-off kinds stay off |
| DXF export for AutoCAD: every floor plan on named layers | Opened by ezdxf with no errors. Outline areas equal the model |
| IFC4 export for Revit: storeys, slabs, walls, windows, doors, spaces with areas | IfcOpenShell validation with all schema rules: no messages. Areas, heights and opening count equal the model |
| Plot from a DXF file, with a choice of units and outline | Reads a file written by ezdxf. Curves are reported, not straightened. Browser test |
| Cash flow over time with customer instalments, from M8 | A 15-month example matches a hand calculation. Six other payment plans add up to the same profit |
| Daily backup of the built-in database | A copy was opened as a working database |

## Partially implemented

- **Project management:** stages, status, history and comparison. No tasks or schedules.
- **CAD and BIM:** no IFC import, and no DWG or Revit files. Those need a licence decision.
- **M8:** backups and cash flow. Hosting, load tests and a security review remain.

## Not implemented

- Trends over time on the dashboard. The history needed for them has only just started.
- M5, MMG's past projects. It needs real drawings.
- AI concepts. They need an AI account.
- Alerts for failed imports and system errors.

## Tests run

| Test | Result |
| --- | --- |
| Type check | Passed |
| Engine, 3D, server and database | 107 of 107 passed |
| Browser journeys in Chrome | 3 of 3 passed |
| ezdxf 1.4.5 and IfcOpenShell 0.9 | No errors |

## Known limits

- **Files were not opened in AutoCAD or Revit.** Neither is on this computer. An MMG engineer should open one of each before relying on them.
- The facade styles are not exported. IFC has plain walls with windows.
- Shapes with curved sides cannot be used as a plot.
- Backups are on the same disk as the data.
- Cash flow spreads sales and construction evenly. It leaves out loan interest, tax, late customers and price rises.
