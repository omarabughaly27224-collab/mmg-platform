# MMG platform

Milestones M0 to M3, M6, and the parts of M4, M7 and M8 listed in the reports. The plan is `docs/PLAN.md`, with a report for each milestone in `docs`.

## Open online

https://omarabughaly27224-collab.github.io/mmg-platform/ is the browser edition: projects, plots, 3D designs and finance, saved only in the visitor's own browser. It has no accounts and no shared data. The full platform below needs a server.

## Run the full platform

Needs Node 24 or later. In this folder:

    npm install
    npm start

Open http://localhost:4100 on the same computer. The first visit asks you to create the first administrator. Data is saved in `data/`. A copy is made on the first start of each day in `data/backups/`, and the last 14 are kept. To restore: stop the server, rename `data/db`, and copy the day you want to `data/db`. These copies are on the same disk, so also keep one somewhere else.

`node e2e/demo.ts` starts a demo at http://localhost:4199, in memory only. Its sign-in details are in that file.

## Check

    npm run typecheck
    npm test
    npm run test:e2e

The browser test uses the installed Google Chrome.

## Production settings

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL` | PostgreSQL address. Without it, the built-in database in `data/` is used |
| `AUTH_SECRET` | Long random text. Required when `NODE_ENV=production` |
| `BASE_URL` | Public address, starting with https |
| `HOST`, `PORT` | Default `127.0.0.1` and `4100` |

## Structure

| Path | Purpose |
| --- | --- |
| `packages/schema` | Input rules, permission list and feature labels, shared by both apps |
| `packages/engine` | Site, building, finance and proposal calculations, used by both apps |
| `apps/api` | Server, database tables and migrations |
| `apps/web` | Screens |
| `e2e` | Browser test and demo |

Every API route must state who may use it, or the server refuses to start. API documentation is at `/api/v1/openapi.json` after signing in.
After changing `apps/api/src/schema.ts`, run `npm run db:generate`.
