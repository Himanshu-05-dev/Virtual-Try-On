# 01 — Project Setup

> Read `PROJECT.md` first. This doc covers Phase 0: repo, tooling, env, Supabase, Redis.
> Scope: setup only. Do not build features here.

## Goal
A running skeleton: React app, Express API, worker process, Supabase connected,
Redis connected, one health-check endpoint working end to end.

## Prerequisites
- Node.js 20 LTS or newer, npm (or pnpm)
- Git, a GitHub repo
- A Supabase project (free tier)
- A Redis instance: **Upstash free tier** (preferred, laptop has only 12 GB RAM)
  or local Redis if the machine can handle it
- No local GPU. All model inference is mock or cloud.

## Repo layout
Follow the structure in `PROJECT.md` section 5. Create:

```
repo/
├── PROJECT.md
├── docs/
├── client/
├── server/
├── packages/shared/      # optional, shared zod schemas and types
├── .gitignore
├── .env.example
└── package.json          # workspaces root
```

Use npm/pnpm **workspaces** so `client`, `server`, `shared` live in one repo.

## Tasks

### 1. Initialize
- `git init`, add `.gitignore` (node_modules, `.env`, dist, build output)
- Root `package.json` with workspaces: `client`, `server`, `packages/*`

### 2. Client
- Vite + React + TypeScript + Tailwind
- A single page that calls `GET /api/health` and shows the result
- Env: `VITE_API_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`

### 3. Server
- Node + Express + TypeScript (`tsx` for dev, `tsc` for build)
- Two entry points:
  - `src/api.ts` — Express app
  - `src/worker.ts` — BullMQ worker (can just log "worker started" for now)
- Libraries: `express`, `cors`, `zod`, `dotenv`, `pino` (logging), `bullmq`, `ioredis`,
  `@supabase/supabase-js`
- `GET /api/health` returns `{ ok: true, redis: boolean, db: boolean }`
- Central config file `src/config.ts` that reads and validates env with zod.
  The app must **fail fast** at startup if a required variable is missing.

### 4. Scripts (server/package.json)
```
"dev:api":    run src/api.ts with watch
"dev:worker": run src/worker.ts with watch
"build":      tsc
"start:api":  node dist/api.js
"start:worker": node dist/worker.js
"test":       vitest
```
Root scripts: `dev` runs client + api + worker together (e.g. with `concurrently`).

### 5. Environment variables (`.env.example`)
```
# Server
PORT=4000
NODE_ENV=development
CLIENT_ORIGIN=http://localhost:5173

# Supabase
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=        # server only, never expose to client

# Redis
REDIS_URL=

# Try-on
TRYON_PROVIDER=mock               # mock | huggingface | replicate
HF_SPACE_ID=yisol/IDM-VTON
REPLICATE_API_TOKEN=

# Limits
DAILY_TRYON_LIMIT=10
MAX_CLOTHING_ITEMS_PER_OUTFIT=4
```
Never commit `.env`. Never put `SUPABASE_SERVICE_ROLE_KEY` in the client.

### 6. Tooling
- ESLint + Prettier
- `vitest` for tests
- Optional: Husky pre-commit running lint + tests
- Optional: Sentry (free tier) wired into API and worker, behind an env flag

## Rules
- Do not add auth, DB tables, or try-on logic in this phase.
- Do not commit secrets.
- Keep dependencies minimal; justify each addition.

## Definition of done
- [ ] `npm run dev` starts client, API and worker locally
- [ ] Client page shows result of `/api/health`
- [ ] Health check confirms Redis and Supabase connectivity
- [ ] App fails fast with a clear message when env is missing
- [ ] `.env.example` is complete and `.env` is git-ignored
- [ ] First commit pushed to GitHub
