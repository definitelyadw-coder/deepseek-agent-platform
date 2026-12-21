# Local Agent Control Center

A local-first FastAPI dashboard with SQLite-backed settings, activity journal/checkpoints, WebSocket live updates, and a compatible chat-completions connector. It is designed for authorized work and refuses to bypass CAPTCHA, anti-bot controls, or access restrictions.

## Run backend (Python 3.12+; Termux)

```sh
pkg update && pkg install python
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn main:app --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000` on the device. For another device on a trusted LAN, bind `--host 0.0.0.0` and use the phone's LAN IP; do not expose this unauthenticated control panel to the public internet. Configure the API key/model in Settings or the environment. The environment key takes precedence. SQLite data is stored in `./data/agent.sqlite3` (override with `DATA_DIR`). Back up that directory for settings and checkpoints.

## Build Android APK in GitHub Actions

The repository includes a small Android WebView wrapper. In GitHub, open **Actions → Build Android APK → Run workflow**. When the workflow finishes, download the `agent-control-center-debug-apk` artifact and install `app-debug.apk` (Android may ask to allow installs from that source). The wrapper is a client for the backend; it does not bundle Python or run the FastAPI agent inside Android. Start the backend on the phone with Termux first, then open the app and connect to `http://127.0.0.1:8000`. For a backend running on another device, enter its reachable LAN URL. This is an unsigned debug APK for personal testing, not a Play Store release.

## Current behavior and boundaries

The UI, settings persistence, API connectivity test, live activity, controls, errors, and checkpoint storage are implemented. Start currently makes one bounded API request and records its result; it does not claim to have completed web research. Playwright and IMAP are not yet wired into the execution loop, and no email connector is exposed. Browser preference fields are saved but have no effect until that connector is implemented. Settings are local plaintext SQLite; protect the device/database filesystem. No frontend endpoint returns the saved key.

Pause takes effect between operations; stop prevents further requests after the in-flight HTTP request completes. API budget is enforced by token count after each response, so one response can cross the configured cap. Runtime and request interval are stored; interval is not yet applied. Never provide credentials for accounts or sites you are not authorized to test.

## Tests

```sh
python -m compileall -q main.py
```

A live API test requires valid network access and credentials.