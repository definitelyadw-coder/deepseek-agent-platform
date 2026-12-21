# Changes

## Bug fixes

| File | What | Why |
|---|---|---|
| main.py | `conn()` is now a context manager that closes the SQLite connection (and uses a 10 s busy timeout). | `with sqlite3.connect(...)` only commits; every call (several per request/broadcast) leaked an open connection. |
| main.py | Added Origin check middleware for non-GET requests and the `/ws` WebSocket (configurable `ALLOWED_ORIGINS`). | The panel is unauthenticated: any website the user visited could POST to `127.0.0.1:8000` (`/api/stop`, `/api/pause`, `/api/test` spending API tokens) or open the WebSocket and read objectives/results (cross-site WebSocket hijacking). Same-origin use and non-browser clients are unaffected. |
| main.py | `deepseek()` raises a clear `Unexpected API response` error for non-JSON / malformed bodies; `null` content/usage handled. Network errors (`httpx.HTTPError`) are reported as `API request failed: ...`; `/api/test` returns 502 for them. | Previously a proxy HTML page or missing `choices` produced bare `KeyError`/`JSONDecodeError` messages like `'choices'`. |
| main.py | `/api/pause` returns 409 when no run is active. | Pausing while idle set status to `Paused` permanently (resume then returned 409), leaving the UI stuck in a wrong state. |
| main.py | `/api/stop` only sets "Stopping safely" when a run is active. | When idle, the action text stuck on "Stopping safely" forever. |
| main.py | "Already running" check uses the runner task instead of `status=='Running'`. | A paused run has status `Paused`, so Start could launch a second concurrent loop alongside the paused one. |
| main.py | WebSocket handler removes the client in `finally` and also covers the initial send. | Non-disconnect errors left dead sockets in the hub set. Bare `except:` in `Hub.send` narrowed to `Exception`. |
| main.py | Settings validation: `token_budget`/`max_runtime` ≥ 1, `request_interval`/`max_retries` ≥ 0, `base_url` must be http(s), `model` non-empty; API key whitespace stripped. | Negative/zero values or a garbage URL were accepted and broke later runs. |
| main.py | `config()` re-initialises the DB if the config row is missing; `DATA_DIR` default is `data/` next to `main.py` instead of the current working directory; `index.html` read as UTF-8. | Robustness against a deleted DB / launching from another directory / non-UTF-8 locales. Removed unused `uuid`, `typing.Any` imports. |
| static/app.js | WebSocket uses `wss://` on HTTPS pages. | `ws://` is blocked as mixed content behind HTTPS, so live updates never worked there. |
| static/app.js | `api()` tolerates non-JSON error responses and shows FastAPI validation messages; Pause/Stop/Remove key/initial settings load now catch errors. | Previously a 500/HTML error threw a JSON parse error, and rejected promises were unhandled (silent failures). |

## Improvements

| File | What | Why |
|---|---|---|
| requirements.txt | Removed unused `playwright` and `pydantic-settings`. | Neither is imported; Playwright is heavy and generally not installable on Termux (the documented target), so `pip install -r requirements.txt` failed or was slow for no benefit. |
| requirements-dev.txt | New: pytest + ruff. | Tests existed but no test dependencies were declared. |
| .env.example, README.md | Documented that `.env` is only loaded with `uvicorn --env-file .env`; removed unused `APP_SECRET`; added `ALLOWED_ORIGINS`; real test instructions. | README said `cp .env.example .env` but nothing ever read the file. |
| .gitignore | New: ignores `.env`, `data/`, venvs, caches, Android build output. | Prevents committing the plaintext API key stored in `data/agent.sqlite3` or `.env`. |
| tests/conftest.py, tests/test_app.py | Tests run against a temp `DATA_DIR` with no env key; added tests for validation, idle pause/stop, cross-origin rejection, missing key, and a mocked full run (tokens/calls counted). | Old tests wrote into the real `./data` DB (overwriting the user's settings, e.g. setting a fake API key). |

## Not changed / notes
- Android wrapper and workflow left as-is (no Android SDK available to build here).
- `max_retries` and `request_interval` are still stored but unused (documented in README already).
- The app still has no authentication; keep it on localhost / a trusted LAN.
