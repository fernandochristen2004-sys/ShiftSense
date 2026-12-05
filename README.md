# ShiftSense

[![tests](https://github.com/fernandochristen2004-sys/ShiftSense/actions/workflows/tests.yml/badge.svg)](https://github.com/fernandochristen2004-sys/ShiftSense/actions/workflows/tests.yml)

**Restaurant scheduling that recovers from last-minute call-outs.**

When someone calls in sick, most scheduling tools rely on staff volunteering to cover or the manager picking a replacement by hand. ShiftSense treats it as an optimization problem: it ranks who can replace them, shows the impact of each choice, and changes as little of the existing schedule as possible. Every schedule it produces is checked by an independent validator before the manager sees it.

Built for single-location restaurants with about 10–40 staff.

**Live demo:** [shift-sense.vercel.app](https://shift-sense.vercel.app) (click **Try the demo**, no account needed;
the free API can take about a minute to wake up on the first click)

![Chamari, the host, calls out of Monday lunch. ShiftSense ranks three people who can cover, shows each one's hours and what changes, and publishes Yasmin in her place](docs/images/callout.gif)

## Contents

- [What it does](#what-it-does)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [How the scheduling works](#how-the-scheduling-works)
- [Reproducibility](#reproducibility)
- [Run it yourself](#run-it-yourself)
- [Tests and results](#tests-and-results)
- [Project structure](#project-structure)
- [Design decisions](#design-decisions)

## What it does

**For a call-out**
- **Ranked cover options.** Up to three people who can take the shift, best first, each
  with their hours after covering, tags like *Most room to spare* or *Reaches max hours*,
  and their phone number so the manager can call before choosing.
- **Smallest possible change.** Coverage first, then the fewest changes to the published
  week, then fairness. A typical repair changes 2 assignments.
- **Honest when no one can cover.** It leaves the spot open and explains why, per person:
  "already on this shift", "not available", "would pass max hours".
- **Call-out risk.** Simulates a call-out for every assignment in the week and marks who
  can't be replaced, before it happens.

**For the week**
- **Builds the schedule** with Google OR-Tools (CP-SAT): skills, availability, overlapping
  shifts, max hours, minimum rest, split shifts, overnight closes and time zones.
- **Fair hours** around each person's preferred hours, not just equal hours.
- **Manager locks:** under Edit shift → People, put someone on a shift in a role, or keep
  them off it. Every draft, update and cover option plans around them, with the fewest
  other changes; a lock that can't work (days off, max hours, a clash) is refused with the reason.
- **History:** every change is a numbered version. Open any old version read-only, see
  what differs from the live one, and bring it back as a draft to review and publish.
- **Templates and custom rules** for weeks that repeat.
- **Import a schedule from a photo or PDF.** An AI model reads the file; the manager
  reviews every row before anything is saved.

**For the team**
- People with roles, weekly availability, days off, max and preferred hours, photo and
  phone. Accounts with profile, restaurant settings and logo.
- Works on a phone: one day at a time, with days that have open spots marked.

## Screenshots

| The week | Cover options for a call-out |
|---|---|
| ![Weekly schedule with role bands and open spots](docs/images/schedule.png) | ![Three ranked cover options with hours, tags and phone numbers](docs/images/callout-options.png) |
| **Call-out risk** | **An old version next to the live one** |
| ![Every assignment simulated as a call-out, with who can't be replaced in red](docs/images/callout-risk.png) | ![Version 1 viewed read-only, with differences from the live schedule in green and red](docs/images/history-view.png) |
| **Team** | **On a phone** |
| ![A person's details, roles and hours this week](docs/images/team.png) | <img src="docs/images/phone.png" alt="One day of the schedule on a phone" width="300"> |

## Architecture

```mermaid
flowchart TB
    browser["Browser<br/>(manager, desktop or phone)"]
    subgraph vercel["Vercel"]
        web["Next.js 16 + Tailwind v4<br/>pages, and a /api proxy"]
    end
    subgraph render["Render (Docker)"]
        api["api/<br/>FastAPI routes, login cookie, input checks"]
        services["services/<br/>call-outs, options, risk, history, staff, import"]
        optimizer["optimizer/<br/>OR-Tools CP-SAT solver + independent validator"]
        api --> services --> optimizer
    end
    db[("PostgreSQL on Neon<br/>SQLAlchemy + Alembic")]
    ai["AI model (Gemini by default)<br/>reads uploaded schedule photos"]
    browser --> web -->|"/api/*"| api
    services --> db
    services -.->|"photo import only"| ai
```

- **One site for the browser.** The dashboard forwards `/api/...` to the API, so the login
  cookie (a random token, `HttpOnly`, `SameSite=Lax`) belongs to one site and there's
  no cross-site setup.
- **Three layers in the API, each calling only downward.** `api/` handles HTTP, `services/`
  holds the business rules and database work, and `optimizer/` is pure Python with no
  database or web code, so it can be tested and benchmarked on its own.
- **Schedules are versions, never edited in place.** Each draft, repair or restore is a new
  numbered version based on the one before, which is what makes History and "bring back"
  safe.

Deployment steps for the free tiers of Neon, Render and Vercel: [docs/deploy.md](docs/deploy.md).

## How the scheduling works

```mermaid
flowchart LR
    A[Restaurant data] --> B[Input checks]
    B --> C[Staged CP-SAT solver]
    C --> D[Independent validator]
    D --> E[Schedule + open spots + metrics]
```

The solver optimizes in strict priority order, one stage at a time, so a lower priority
can never make a higher one worse:

1. Fill as many positions as possible
2. Change as few existing assignments as possible (repairs)
3. Get each person as close as possible to their preferred hours
4. Avoid concentrating the remaining difference on one person
5. Balance hours among people with no stated preference

The stages share a time budget. If a later stage runs out of time, the last valid
schedule is kept and reported as `FEASIBLE` rather than `OPTIMAL`.

A **call-out** removes that person from the shift (or the rest of their day) and re-solves
with the published week as the starting point. **Cover options** come from solving once per
candidate with that person locked in, then ranking by open spots, changes and hours.
**Validation** is a separate module, written without the solver, that re-checks every rule
on every result before it's returned.

## Reproducibility

The same input gives the same schedule, on any machine, from a clean checkout.

| What | How |
|---|---|
| **Whole app, one command** | `docker compose up --build` starts Postgres, the API (migrations run first) and the production dashboard. |
| **Exact dependencies** | Python: `requirements.txt` pins direct dependencies and [`constraints.txt`](constraints.txt) pins every transitive one, for any OS. Dashboard: `package-lock.json` with `npm ci`. Versions: Python 3.12 (`.python-version`), Node 24 (`web/.nvmrc`). |
| **Deterministic solver** | `deterministic=True` runs CP-SAT with one worker and a fixed seed. The demo, the seed script and the reproducibility check all use it. |
| **Seeded data** | Synthetic restaurants, call-outs and the demo are generated from a seed, so a "25 staff, seed 42" restaurant is the same everywhere. |
| **Database from zero** | 12 Alembic migrations build the schema from an empty database; the test suite rebuilds it on every run. |
| **Checked on every push** | GitHub Actions runs the 1137 tests against a real Postgres, `scripts/reproduce`, the dashboard's lint, type check and build, and the full Docker stack. |

Check it yourself (no database needed):

```bash
python -m scripts.reproduce
```

```
staff  seed  build         repair        result
   18     1  ed88d6ba7c06  a8153f163b54  same both runs, valid
   18     2  581a4f0f1b4e  4f53cda18c2b  same both runs, valid
   25     1  3dd841a6d725  c6d070d611f1  same both runs, valid
   25     2  a5ddc1afe105  da03863008bc  same both runs, valid

All runs reproducible.
```

Each line builds a week and repairs a call-out twice, then compares fingerprints (a
SHA-256 of every assignment) and runs the validator. The script exits with an error if
anything differs. Fingerprints match across machines as long as each solve finishes
within its time budget; on a much slower machine a stage can stop early and return a
different, equally valid, schedule.

## Run it yourself

### Option A: everything in Docker

Requires [Docker Desktop](https://www.docker.com/products/docker-desktop/).

```bash
git clone https://github.com/fernandochristen2004-sys/ShiftSense.git
cd ShiftSense
docker compose up --build
```

Open http://localhost:3000 and click **Try the demo**. Stop with `Ctrl+C`;
`docker compose down -v` also deletes the local database.

Photo import is off until the API has an AI key: copy `.env.example` to `.env` and set
`GEMINI_API_KEY` (free from Google AI Studio). Everything else works without it.

### Option B: for development (hot reload)

Requires Python 3.12, Node 20.9+ and Docker (for Postgres only).

```bash
git clone https://github.com/fernandochristen2004-sys/ShiftSense.git
cd ShiftSense
docker compose up -d db

python -m venv .venv
# Windows:        .venv\Scripts\activate
# macOS / Linux:  source .venv/bin/activate
pip install -r requirements.txt -c constraints.txt

alembic upgrade head                 # build the database
python -m scripts.seed_demo          # optional: a demo restaurant with a first draft
uvicorn api.main:app --reload        # API on http://localhost:8000 (docs at /docs)
```

In a second terminal:

```bash
cd web
npm ci
npm run dev                          # dashboard on http://localhost:3000
```

### Tests

The database tests use their own database, `shiftsense_test`, which they wipe and rebuild.
Create it once:

```bash
docker exec shiftsense-db createdb -U shiftsense shiftsense_test
python -m pytest -q -n auto
```

Without a reachable database, the database tests are skipped with a reason and the
solver tests still run. Dashboard checks: `cd web && npm run lint && npx tsc --noEmit`.

## Tests and results

- **1137 automated tests** (pytest): solver rules and edge cases (overnight shifts,
  time zones, rest, locks), the independent validator, repairs and cover options, every
  API route with a real Postgres, login and permissions, history, uploads and import.
- **Benchmarks** on synthetic restaurants (5 seeds per size, one laptop,
  `python -m scripts.benchmark`):

| Staff | Build a week (median) | Repair a call-out (median) | Changes per repair |
|---|---|---|---|
| 25 | 0.60 s | 0.30 s | 1–4 |
| 40 | 2.59 s | 0.39 s | 1–4 |

Every returned schedule passed independent validation. Full results:
[docs/benchmarks.md](docs/benchmarks.md). Known boundaries:
[docs/limitations.md](docs/limitations.md).

## Project structure

```
api/          FastAPI routes and request/response models
services/     Business rules: scheduling, call-outs, options, risk, history,
              staff, availability, pictures, schedule import (AI reading)
optimizer/    The engine: CP-SAT model, staged solver, repair, validator,
              explanations, synthetic data. No web or database code.
db/           SQLAlchemy models and session
migrations/   Alembic migrations (schema from an empty database)
web/          Next.js dashboard (app/ pages and components, lib/ API client)
scripts/      seed_demo, reproduce, benchmark, and maintenance helpers
tests/        pytest suite
docs/         Deployment, schema, benchmarks, limitations, images
```

## Design decisions

- **The AI only reads.** Importing a photo uses an AI model to turn the image into rows,
  which the manager reviews. Every scheduling decision comes from the solver, which follows
  hard rules and gives the same answer for the same input.
- **A validator that doesn't trust the solver.** Rules are checked twice, by two pieces of
  code written separately, so a modelling mistake in the solver can't reach a manager.
- **Open spots are reported, not hidden.** When a week can't be fully staffed, ShiftSense
  returns the best possible schedule and lists exactly which positions are short; the
  manager acknowledges them before publishing.
- **Nothing is overwritten.** Repairs and restores create new versions; publishing checks
  the version it was based on, so two managers can't silently undo each other.

## Tech stack

Python 3.12 · FastAPI · Google OR-Tools (CP-SAT) · SQLAlchemy · Alembic · PostgreSQL ·
Pillow · pytest · Next.js 16 · React · TypeScript · Tailwind CSS v4 · Docker ·
GitHub Actions · Render · Vercel · Neon
