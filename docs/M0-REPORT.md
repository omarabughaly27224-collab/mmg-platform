# M0 status report: foundation

25 December 2026

## Fully implemented and tested

| Feature | Evidence |
| --- | --- |
| Database with migrations | Data survives a restart. The PostgreSQL driver was tested over a network connection |
| First administrator | Only from this computer, only once, even when two requests race |
| Sign-in, sign-out, password change | Hashed passwords, hidden session cookie, 5 attempts a minute per address |
| Seven roles, editable | Every role tried against every route, using a table copied by hand from the plan |
| Users | Create, change role, disable, reset password. The last administrator cannot be removed |
| Audit trail | One record per change, saved together with the change. The database refuses edits and deletes |
| Projects library | Create, edit, search, archive by status. An edit made on an old copy is refused |
| Arabic and English screens | Checked at 360 and 1366 pixels wide, with no console errors |
| Version control | Local only. Nothing was uploaded |
| Framework page build scripts | Now in `tools/framework-page`. A rebuild gives an identical page |

## Partially implemented

- System settings: password, language and feature labels only.

## Not implemented

- M1 to M8. The settings screen labels each of those features "Planned".

## Tests run

| Test | Result |
| --- | --- |
| Type check | Passed |
| Server and database tests | 35 of 35 passed |
| Browser journey in Chrome | 1 of 1 passed |
| Four safeguards removed on purpose | Tests caught three. The fourth had a second layer hiding it, so a direct test was added |
| Original project files | 18 of 18 unchanged |

## Differences from the plan

- Permissions are a fixed list in code, not a table, because code enforces each one. Which role has which permission is in the database.
- Feature labels are in code for the same reason.
- The files table waits for M5 and project members for M6. Nothing uses them yet.
- `audit:view` is a new permission. The plan did not say who sees the audit trail, so only administrators do.
- Failed sign-ins are recorded too.

## Known limits

- Not yet run against a full PostgreSQL server, only against the same database engine inside Node.
- The audit protection stops the application and normal database use. A database owner could still remove it. M8 sets up a restricted account.
- Sign-in attempt counting is kept in memory, so it suits one server process.
- No email, so there is no self-service password recovery. An administrator resets it.
- `npm audit` lists 4 moderate warnings in a development tool. It is not part of the running application.

## Next: M1

Plot drawing and entry, setbacks, limits, validation and buildable area. No input from MMG is needed to start.
