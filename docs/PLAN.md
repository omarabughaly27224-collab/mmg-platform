# MMG Architectural Design and Project Platform: analysis, architecture and roadmap

Version 1, 25 December 2026. Status: waiting for approval. No application code exists yet.

This covers Phases 1 to 4 of the specification. Phase 5 (building) starts after approval.

## 1. What to approve

1. A new, separate application in `mmg-platform/`. The existing pages and PDFs stay untouched.
2. One TypeScript codebase, PostgreSQL, and a small Python service only for CAD/BIM files.
3. The rule that **the engine calculates and the AI proposes**. No area, cost or compliance figure ever comes from the AI model.
4. The build order in section 7, starting with M0 and M1.

Things that need your input are in section 9. Only two of them block early work.

## 2. Phase 1: existing project

| Item | Finding |
| --- | --- |
| Code | Two standalone HTML pages in plain JavaScript |
| Backend, database, API, login, file storage | None |
| AI, 2D/3D, CAD/BIM | None |
| Version control and automated tests | None |
| Saved data | KPI scores in one browser (`localStorage`). The framework page saves nothing |
| Build scripts | In a temporary folder, not in the project |
| Machine | Node 26, Python 3.13 and Git are present. Docker and PostgreSQL are not |

**Reuse:** job roles, approval limits, the 49 document workflows, SOP text, the document numbering format, Arabic right-to-left layout, the Cairo font, and the gold and black branding.

**Cannot be reused:** the page code as an application base. It has no server, users or shared data.

**Technical debt to clear in M0:** no version control, and build scripts stored outside the project.

**MMG facts from its public website:** eight current projects are listed. Several are described as two basements, a ground floor and four typical floors. This is website text, not drawings, so the system has learned nothing from MMG designs yet.

## 3. Phase 2: architecture

A modular monolith: one server with strict internal modules. It is simpler to run than microservices, and modules can be split out later.

```mermaid
flowchart LR
  subgraph Browser["Browser (React)"]
    UI[Screens and dashboards]
    ED[2D site editor, SVG]
    V3[3D studio, three.js]
    EB[engine]
  end
  subgraph Server["Server (Fastify)"]
    API[API and permission checks]
    MOD[Modules: projects, proposals, finance, approvals, knowledge, notifications]
    ES[engine]
    JOB[Background jobs]
  end
  DB[(PostgreSQL)]
  FS[(File storage)]
  PY[CAD/BIM service, Python]
  AI[Claude API]
  UI --> API
  ED --> EB
  EB --> V3
  API --> MOD
  MOD --> ES
  MOD --> DB
  MOD --> JOB
  JOB --> PY
  JOB --> AI
  JOB --> FS
  PY --> FS
```

### 3.1 Components

| Component | Purpose | Talks to |
| --- | --- | --- |
| `packages/engine` | Pure functions: site, building, areas, parking, finance. No screen, network or database code | Imported by browser and server |
| `packages/schema` | One definition of every input and output, used for validation and types | Everything |
| `apps/web` | The 15 screens, Arabic first with English available | API, engine |
| `apps/api` | Permissions, saving, versions, approvals, audit | Database, jobs, engine |
| `services/cad` | Reads and writes DXF and IFC | Jobs, file storage |
| Jobs | Imports, AI calls, exports, notifications | Database queue |

### 3.2 How 2D, 3D and money stay in step

The same engine runs in both places. The browser recalculates on every edit for instant feedback. The server recalculates from the inputs before saving and never trusts totals sent by the browser.

```mermaid
flowchart LR
  A[Plot, setbacks, rules] --> B[Buildable area]
  B --> C[Footprint and core]
  C --> D[Floors and units]
  D --> E[Areas and parking]
  D --> F[2D plans, elevations, 3D model]
  E --> G[Cost, revenue, profit]
  H[Prices and assumptions] --> G
```

Drawings and numbers both come from one building model, so they cannot disagree. No drawing stores its own dimensions.

### 3.3 Geometry engine

- Units: metres on screen, whole millimetres internally, which avoids rounding drift.
- Any simple polygon. Every edge carries: street or neighbour, street width, setback.
- Buildable area is the plot minus a setback strip per edge, plus a correction at inward corners.
- Limits applied in order: setbacks, ground coverage, floor count, height, floor area ratio. The engine reports **which limit is binding**.
- Conflicts are named. Examples: a self-crossing boundary, a stated area that does not match the drawn area, or setbacks that consume the plot.
- Floor plans are built from a core, corridors and unit zones. They are concept layouts, not construction drawings.

**Definitions (proposed, MMG must confirm):**

| Term | Working definition |
| --- | --- |
| GFA | All floor area above ground, measured to the outer face |
| BUA | GFA plus basements and covered projections |
| NSA | Area sold to customers, by unit |
| Efficiency | NSA divided by GFA |

### 3.4 Financial engine

- Revenue: sum of each unit type's sellable area times its price.
- Total cost: land, construction by floor type, finishing, design and permits, marketing and other costs.
- Gross profit: revenue minus total cost. Margin: profit divided by revenue.
- Land cost is not in the specification's list. I added it, because profit without it would mislead.
- MMG sells by instalments, so profit alone hides cash timing. Cash flow over time is planned for M8.
- Every figure carries its source: **actual**, **user assumption** or **estimate**. Each total can be opened to show its formula and inputs.

### 3.5 AI design

| Task | AI does | AI never does |
| --- | --- | --- |
| Proposals | Suggests design strategy, façade concept, parameter values within allowed ranges, and explanations | Areas, costs, compliance |
| Knowledge base | Reads drawings and PDFs, and extracts features with a confidence level | Marks them verified. A person does |
| Comparison | Explains trade-offs using engine figures | Invents scores without a stated basis |

Flow for one proposal: the engine works out what is allowed, the AI returns structured parameters, the engine checks and builds them, and invalid results are rejected or repaired and logged. Each strategy is generated separately, then checked for real difference from the others.

**What "learning from MMG" means here:** extracted, person-verified facts stored in the database and given to the AI as references. It is not training a model. About 30 projects is far too few to train one. Each proposal lists the exact projects it used, and says so when it used none.

**If the AI service is down or disabled:** the rule-based generator still produces the four strategies, labelled as rule-based.

### 3.6 Data model

| Group | Main tables |
| --- | --- |
| Access | users, roles, permissions, role_permissions, project_members |
| Projects | projects, sites, site_edges, constraint_sets |
| Design | proposals, proposal_versions, reviews |
| Finance | assumption_sets, assumption_versions |
| Knowledge | source_projects, source_files, extracted_features |
| System | files, jobs, notifications, notification_settings, audit_log, feature_status |

- Versions are complete, unchangeable snapshots. Restoring creates a new version, so history is never lost.
- Each design has one origin label: historical, AI-generated, human-modified or approved.
- The audit log is add-only. The application's database account cannot edit or delete it.

### 3.7 API

REST with JSON under `/api/v1`: `auth`, `users`, `roles`, `projects`, `sites`, `proposals`, `versions`, `reviews`, `assumptions`, `knowledge`, `files`, `jobs`, `notifications`, `dashboard`, `audit`. The API documentation is generated from the shared schemas.

### 3.8 Permissions

V = view, E = edit, A = approve, no mark = no access.

| Role | Projects | Designs | Finance | Approvals | Users and settings |
| --- | --- | --- | --- | --- | --- |
| System Administrator | V | V | | | E |
| Executive Management | V | V | V | A | |
| Project Manager | E | E | V | | |
| Architect | V | E | | | |
| Financial Analyst | V | V | E | | |
| Reviewer | V | V | V | A | |
| Read-Only User | V | V | | | |

Administrators can change this. The server checks every request; hiding a button is never the protection. Nobody approves their own proposal, which matches the rule already in the MMG framework.

### 3.9 Security

Hashed passwords, secure session cookies, sign-in rate limits, file type and size checks, imported files processed in an isolated service with time limits, daily backups with a tested restore, and secrets kept outside the code. Drawings are sent to an outside AI service only if MMG agrees (section 9).

## 4. Phase 3: technology choices

Versions and licences were checked on 25 December 2026.

| Need | Choice | Why | Limits | Alternative considered |
| --- | --- | --- | --- | --- |
| Language | TypeScript 7 (Apache-2.0) | One engine for browser and server | Python still needed for CAD | Python backend: the engine would be written twice |
| Interface | React 19, Vite 8 (MIT) | Strong 3D and editor support | Not search-engine friendly, irrelevant behind a login | Next.js: extra server features not needed |
| Server | Fastify 5 (MIT) | Built-in schema validation | Fewer built-in conventions | NestJS: heavier for this size |
| Database | PostgreSQL | Relations, JSON and queues in one place | Needs a server in production | SQLite: weak for many simultaneous users |
| Local database | PGlite 0.6 (Apache-2.0) | Runs PostgreSQL inside Node, no Docker. **Tested here** | Development and tests only | Installing PostgreSQL locally |
| Database access | Drizzle (Apache-2.0) | Typed, readable SQL | Still below version 1.0 | Prisma |
| Sign-in | Better Auth (MIT) | Sessions stored in our own database | Our permission rules stay separate | Paid hosted login |
| Jobs | pg-boss (MIT) | Uses PostgreSQL, no extra server | Not for very high volume | Redis queue |
| Polygon maths | clipper2-ts 3 (BSL-1.0) | Robust with irregular shapes. **Tested here** | Inward corners need our own correction | polygon-clipping: no release since 2023 |
| 3D | three.js, React Three Fiber (MIT) | Standard web 3D, geometry built from the model | Concept quality, not photo-real renders | Babylon.js |
| 2D | SVG | Precise, printable, accessible | Slows with very large drawings | Canvas |
| Charts | ECharts 6 (Apache-2.0) | Interactive, handles Arabic | Large download, loaded only when needed | Hand-made charts |
| DXF | ezdxf (MIT, Python) | Mature reading and writing | Cannot read DWG | dxf-parser: read only, last updated 2022 |
| IFC | IfcOpenShell (LGPL-3.0) | Reads and writes IFC | Used as a separate, unmodified library | web-ifc for browser viewing |
| AI | Claude API | Reads PDFs and images, returns data matching our schema | Pay per use, needs internet | Decided behind one interface, so it can be swapped |
| Tests | Vitest (MIT), Playwright (Apache-2.0) | Unit to full browser journeys | | |

### 4.1 DWG and Revit: the main licensing risk

| Route | Situation |
| --- | --- |
| MMG exports DXF or IFC from AutoCAD or Revit | Free, reliable. **Recommended first** |
| LibreDWG | GPL-3.0. Distributing it with a closed product creates obligations. Needs legal review |
| ODA converter | Third-party sources say commercial use needs membership. ODA must confirm |
| Autodesk Platform Services | Paid. Autodesk lists Design Automation at 2 Flex tokens per processing hour. The practical route for Revit files |

Sources: [Autodesk pricing](https://aps.autodesk.com/pricing), [ODA converter](https://www.opendesign.com/guestfiles/oda_file_converter.md), [Claude structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs), [Claude PDF support](https://platform.claude.com/docs/en/build-with-claude/pdf-support), [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing).

### 4.2 Feasibility tests already run

| Test | Result |
| --- | --- |
| Different setback per side: rectangles, a triangle, setbacks that use up the plot | 6 of 6 matched hand calculations |
| L-shaped plot, 3 m on all sides, simple method | **Wrong by 9 m²**: 360 instead of 351 |
| Same plot with the inward-corner correction | 351, correct |
| L-shaped plot, 4 m front and 2 m elsewhere | 399, correct |
| Speed of the simple method | About 0.02 ms per recalculation, fast enough for live editing |
| PostgreSQL inside Node on this machine | Works |

These were throwaway tests, not product code. They become the first permanent tests in M1.

Not tested yet: 3D speed on MMG computers, reading MMG's real drawings, and AI quality and cost. Each is tested at the start of its milestone.

### 4.3 Building rules

A web search found no reliable, current rules for a specific Mokattam plot, and sources conflict on which Cairo rules still apply. So the system will ship with **no built-in legal limits**. Users enter limits from the plot's official site-validity statement and attach it. Results say "meets the limits entered", never "compliant with the law".

## 5. Spec coverage

| Spec part | Where it is delivered |
| --- | --- |
| A1 Historical knowledge base | M5 for PDF, images and DXF. M7 for IFC |
| A2 Land input and plot editor | M1 |
| A3 Proposal generator | M4 |
| A4 2D and 3D simulation | M2, comparison in M3 |
| A5 Parametric engine | M1 and M2 |
| A6 Financial feasibility | M3 |
| A7 Comparison dashboard | M3, AI recommendations in M4 |
| B Level 1, 2, 3 | Level 2 foundations in M1 to M3, Level 1 complete at M5, Level 3 in M7 |
| C1 Project management | M0 basic, M6 full |
| C2 Roles, C3 audit trail | M0 |
| C4 Version control | M3 for proposals and assumptions, M5 for imported data |
| C5 Notifications | M6 |
| D Executive dashboard | M6 |
| E 15 sections | Added with the milestone that makes each one work |
| F Methodology | This document, then the working rules in section 8 |
| G Documentation and deployment | Each milestone, completed in M8 |
| H Rules | Section 8 |

**The 15 screens**

| Milestone | Screens |
| --- | --- |
| M0 | Projects Library, User & Permission Management, System Settings |
| M1 | New Site Creation, Interactive Site Editor |
| M2 | Architectural Proposal Viewer, 2D Floor Plan Viewer, 3D Architectural Studio |
| M3 | Proposal Comparison, Financial Feasibility, Design History & Versions |
| M4 | AI Proposal Generator |
| M5 | Historical MMG Projects |
| M6 | Executive Dashboard, Project Management |

Level 2's engine is built before Level 1's AI on purpose. Without it, the AI proposals would have no real geometry or numbers behind them.

## 6. Status labels

Every feature shows one label in the application: **Fully implemented**, **Partially implemented**, **Simulated** or **Planned**. A label becomes "Fully implemented" only when its acceptance tests pass.

## 7. Phase 4: roadmap

Critical path: M0, M1, M2, M3, M4. M5 can start after M0 as soon as drawings arrive. M6 needs M3.

### M0 Foundation

- **Features:** version control, project setup, database, sign-in, roles, audit trail, basic projects list, feature-status labels, automated tests. Moves the existing page build scripts into the project.
- **Database:** access, projects, audit, files, feature status.
- **Tests:** every role against every protected action, audit record for every change.
- **Done when:** each role can do exactly what the table in 3.8 allows, proven by tests against the API, and the old pages are unchanged.
- **Risk:** low.

### M1 Site and land engine

- **Features:** draw or type a plot, any number of street sides, setbacks and limits, validation, buildable area, binding limit.
- **Depends on:** M0. **Database:** sites, edges, constraint sets.
- **Tests:** rectangle, square, L-shape, triangle, irregular plots with one to five or more street sides, conflicting and missing data, all against hand calculations.
- **Done when:** areas match hand calculations within 0.01 m², and every invalid plot gives a specific message.
- **Risk:** inward and very sharp corners. First case already solved.

### M2 Parametric building, 2D and 3D

- **Features:** footprint, core, floors, basements, unit zones, areas, preliminary parking, floor plans, elevations, 3D studio.
- **Depends on:** M1. **Database:** proposals and versions.
- **Tests:** 3D volume equals floor areas times heights, 2D and 3D dimensions equal the model, each input change updates everything that depends on it.
- **Done when:** changing a plot side, setback, floor count or footprint updates plan, 3D and areas together with no mismatch.
- **Risk:** automatic layouts on awkward plots. Start with common core types and report clearly when none fits.

### M3 Finance, comparison and approval

- **Features:** costs, prices, sales mix, formula view, side-by-side comparison, versions, restore, submit and approve.
- **Depends on:** M2. **Database:** assumptions, versions, reviews.
- **Tests:** worked examples checked by hand and by MMG finance, self-approval blocked, restore checked.
- **Done when:** a finance reviewer reproduces the results in a spreadsheet.
- **Risk:** definitions of BUA and NSA differ. Needs MMG confirmation.

### M4 Proposal generator

- **Features:** the four strategies, rule-based first, then AI concepts, façade ideas, advantages, disadvantages and explanations.
- **Depends on:** M3 and an AI account.
- **Tests:** no proposal breaks an entered limit, proposals differ measurably, AI failures handled, cost per run recorded.
- **Done when:** a new plot of any supported shape gives four valid, distinct, calculated proposals.
- **Risk:** AI quality and cost. Measured on sample plots before full build.

### M5 MMG knowledge base

- **Features:** upload, processing, extracted features, human verification, reference search, references shown on proposals.
- **Depends on:** M0 and MMG's drawings. **Database:** knowledge tables.
- **Tests:** real MMG files compared with a person's reading, damaged and unsupported files rejected clearly.
- **Done when:** extraction accuracy on MMG's own files is measured and reported, and only verified facts are used.
- **Risk:** highest uncertainty. Scanned drawings may read poorly.

### M6 Portfolio, dashboard and notifications

- **Features:** executive dashboard, filters, project stages and history, alerts and their settings.
- **Depends on:** M3. **Database:** notifications and settings.
- **Tests:** totals equal the sum of projects, estimates and missing data marked, hidden data stays hidden per role.
- **Done when:** management can trace every dashboard figure back to a project.
- **Risk:** empty dashboard until real projects are entered. It will say so, not show fake data.

### M7 CAD and BIM

- **Features:** DXF export, IFC export, DXF and IFC import, model checks, then DWG or Revit by the chosen route.
- **Depends on:** M2, and a licence decision for DWG and Revit.
- **Tests:** export, re-import and compare. Files opened in AutoCAD and Revit by an MMG engineer.
- **Done when:** dimensions survive a round trip and an MMG engineer confirms the files open correctly.
- **Risk:** licences, and drawings without consistent layers.

### M8 Production

- **Features:** cash flow over time, deployment, backups, performance, security review, user guide, full documentation, final report.
- **Tests:** restore from backup, load test, permission review, full regression.
- **Done when:** the final report lists what is complete, partial, simulated and planned, with test evidence.
- **Risk:** hosting choice.

## 8. Working rules for every milestone

1. Tests are written with the feature and run before it is called done.
2. Each milestone ends with a report: done, partial, not done, test results, known bugs, next steps.
3. Real data, assumptions and AI output are always labelled.
4. No fake data shown as MMG data. Demo projects are marked "Demo" and can be removed.
5. A failed critical test stops the next milestone.
6. Existing MMG pages, PDFs and data are not changed by this work.

## 9. Decisions and inputs needed

| Needed | Blocks | Working default |
| --- | --- | --- |
| Approval of this plan | M0 | None |
| GFA, BUA and NSA definitions used by MMG | M3 sign-off | Section 3.3 |
| Online or office-only hosting, and number of users | M8 | Design works for both |
| AI account, budget, and consent to send drawings to an outside service | M4 AI part, M5 | AI off, rule-based proposals only |
| Drawings: start with 3 to 5 delivered projects, as DXF, IFC or PDF | M5 | None |
| Real construction costs and prices | Real financial results | Fields left empty, never filled with invented values |
| DWG or Revit licence route | Last part of M7 | DXF and IFC only |
| A licensed architect or engineer to review outputs | Use on real decisions | Outputs marked "concept only" |

## 10. Main risks

| Risk | Response |
| --- | --- |
| The scope is very large | Each milestone is usable on its own |
| Results mistaken for licensed design | Concept label, entered limits shown, professional review required |
| Too few or poor-quality drawings | Start with a small set and report accuracy honestly |
| Outdated building rules | Rules entered per plot with the source document attached |
| Confidential drawings leaving MMG | Off by default until MMG agrees |
