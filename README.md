# NatureGuard API — Package, Deploy and Observe

ESOF401 Software Deployment and Maintenance — Final Assignment (2026-27)
**Eslam Ashraf Elshazly — Student ID 20222022513**

This repository takes the NatureGuard REST API (hiking and camping events, Express 5 + TypeScript,
originally written for my graduation project) and adds the deployment and observability parts:

| Phase | Tool | Files |
| --- | --- | --- |
| Packaging | **Docker** (Engine + Compose) | [`app/Dockerfile`](app/Dockerfile), [`docker-compose.yml`](docker-compose.yml) |
| Deployment (CI/CD) | **GitHub Actions** → GitHub Container Registry | [`.github/workflows/ci.yml`](.github/workflows/ci.yml) |
| Monitoring | **Prometheus + Grafana** (dashboard + alert rules) | [`prometheus/`](prometheus), [`grafana/`](grafana) |
| Logging (bonus) | **Grafana Loki** + Grafana Alloy | [`loki/loki.yml`](loki/loki.yml), [`alloy/config.alloy`](alloy/config.alloy) |

## Architecture

![Architecture diagram](docs/architecture.png)

Text version:

```
 git push ──► GitHub Actions: build ─► test ─► package ─► ghcr.io/<owner>/natureguard-api
                                                            
 docker compose up
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │  api :4000 ──(SQL/TLS)──► Supabase Postgres (hosted)                          │
 │   │  /metrics ◄── scrape every 5s ── prometheus :9090 (alert.rules.yml)       │
 │   │  stdout JSON logs ──► alloy (Docker socket) ──push──► loki :3100          │
 │   └──────────────────────────────────────────────┐                            │
 │                     grafana :3001 ◄── queries ── prometheus + loki            │
 └──────────────────────────────────────────────────────────────────────────────┘
```

## The application

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | Status of the API and its database (`200 ok` / `503 degraded`) |
| `GET /metrics` | Prometheus metrics: `http_requests_total`, `http_request_duration_seconds`, Node.js process metrics |
| `GET /api/v1/events` | Public list of events (filters: `type`, `q`, …) |
| `GET /api/v1/events/:id` | One event |
| `/api/v1/...` | Bookings, payments, transport, meals, photos, reviews (signed-in users) |
| `GET /demo/slow?ms=1500`, `GET /demo/error` | Only when `ENABLE_DEMO_ENDPOINTS=true`: a slow request and a 500, for the demo |

Logs are JSON lines (pino) with `level` (`info` / `warn` / `error`), `service` and `student_id`
on every line. 2xx requests are logged as `info`, 4xx as `warn`, 5xx as `error`.

## Run everything

Requirements: **Docker Desktop** (with WSL 2 on Windows) and **Node.js 22** (only for tests and the traffic script).

1. Create the API settings file. The values (Supabase URL and database connection) are not in
   git on purpose:

   ```bash
   cp app/.env.example app/.env     # then fill in SUPABASE_URL, DATABASE_URL, FRONTEND_ORIGIN
   ```

2. Start the API, Prometheus, Loki, Alloy and Grafana:

   ```bash
   docker compose up -d --build
   docker compose ps                 # all five services should be "running"
   ```

3. Generate traffic (normal requests, 4xx, a few 500s and slow requests):

   ```bash
   node scripts/traffic.mjs 300
   ```

4. Look at the results:

   | What | URL |
   | --- | --- |
   | API health | http://localhost:4000/health |
   | Raw metrics | http://localhost:4000/metrics |
   | Prometheus targets / alerts | http://localhost:9090/targets, http://localhost:9090/alerts |
   | **Grafana dashboard** (admin / admin) | http://localhost:3001 → Dashboards → ESOF401 → *NatureGuard API* |
   | Logs in Grafana | Explore → Loki → `{container="natureguard-api", level="error"}` |

5. Stop: `docker compose down` (add `-v` to also delete the stored metrics and logs).

## Tests

```bash
cd app
npm ci
npm test          # unit tests, no database needed (also run by the pipeline)
```

## CI/CD pipeline

On every push to `main` (and on pull requests) GitHub Actions runs three jobs in order:

1. **Build** — `npm ci`, type check, compile TypeScript.
2. **Test** — unit tests with Vitest.
3. **Package** — builds the Docker image from `app/Dockerfile`; on `main` it is pushed to
   `ghcr.io/<owner>/natureguard-api` with the tags `latest` and `sha-<commit>`.
   The push uses the temporary `GITHUB_TOKEN`; no secret is stored in the repository.

## Useful Loki queries

```logql
{container="natureguard-api"}                                  # all API logs
{container="natureguard-api", level="error"}                   # only errors
{container="natureguard-api", level="warn"} |= "slow"          # search text inside warnings
{container="natureguard-api"} | json | res_statusCode >= 500   # parse JSON and filter on a field
```

## AI assistance

Claude (Anthropic) was used to help write and debug the configuration files; see the report for details.
