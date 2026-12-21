# Local Agent Control Center

A local-first FastAPI dashboard with SQLite-backed settings, activity journal/checkpoints, WebSocket live updates, and a compatible chat-completions connector. It is designed for authorized work and refuses to bypass CAPTCHA, anti-bot controls, or access restrictions.

## Run backend (Python 3.12+; Termux)

```sh
pkg update && pkg install python
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # optional; edit values
uvicorn main:app --env-file .env --host 127.0.0.1 --port 8000
```

`.env` is only read when you pass `--env-file .env` (uvicorn loads it via python-dotenv, included in `uvicorn[standard]`); you can also export the variables in your shell instead. Supported variables: `DEEPSEEK_API_KEY`, `DEEPSEEK_BASE_URL`, `DEEPSEEK_MODEL` (base URL/model are only used as defaults when the database is first created), `DATA_DIR`, `ALLOWED_ORIGINS`.

The Python backend has no browser connector; Android registration below uses a separate native WebView, not Playwright. If you add a Python connector later, install Playwright separately:

```sh
pip install playwright && playwright install chromium
```

Open `http://127.0.0.1:8000` on the device. For another device on a trusted LAN, bind `--host 0.0.0.0` and use the phone's LAN IP; do not expose this unauthenticated control panel to the public internet. Configure the API key/model in Settings or the environment. The environment key takes precedence. SQLite data is stored in `data/agent.sqlite3` next to `main.py` (override with `DATA_DIR`). Browser requests whose `Origin` does not match the server's host are rejected (CSRF / cross-site WebSocket protection); if you put the app behind a proxy with a different public URL, add it to `ALLOWED_ORIGINS`. Back up that directory for settings and checkpoints.

## Build Android APK in GitHub Actions

The repository includes a small Android WebView wrapper. In GitHub, open **Actions → Build Android APK → Run workflow**. When the workflow finishes, download the `agent-control-center-debug-apk` artifact and install `app-debug.apk` (Android may ask to allow installs from that source). The Android app is a separate standalone tool, a free-credit radar: it lists offers from the public `iruine/welfare-radar` data and opens manual searches in the browser. Its UI is `android/app/src/main/assets/radar.html`. No Termux or server is needed. Browsing the list needs no API key; analysis and registration need a compatible chat-completions API key. This is a debug-signed APK for personal testing, not a Play Store release.

## Android 7.0: registration assistant

On a site card, **Зарегистрировать** starts one registration on that selected HTTPS site. Save the API key/address/model and an existing email address in **DeepSeek → Почта агента** first. The app does not provision a mailbox or generate disposable addresses. Defaults remain `https://inference.freepi.ai/v1` and `deepseek-v4.1-flash`.

- A second visible WebView has a native status bar, **Продолжить** and **Стоп/Закрыть**. It never receives the `Native` bridge; only the CSP-protected bundled radar page does. Automatic actions are restricted to the selected site host/subdomains. External HTTPS pages pause automation and remain visible for manual OAuth/sign-in in this same site view; no automatic filling is allowed there. Return to the original site before Continue. Non-HTTPS navigation, local files and access to the bundled privileged origin are blocked.
- The bounded assistant finds a sign-up form, snapshots visible controls, and asks the model for strict JSON actions. Native value setters plus bubbling input/change events support framework forms. At most 12 model requests and 5 minutes of assistant work per run (time you spend on a manual step is not counted, so a CAPTCHA or a trip to the mail app never gets cut off); a reply that is not valid JSON or names a missing control costs one of the 12 requests instead of ending the run; Stop/Back closes the site view and cancels pending work. Leaving the app pauses the assistant and cancels in-flight model/mail work; the site view is retained so you can fetch a code in your mail app, return, and press Continue. No assistant actions run in the background. There are no background runs, batches, referral codes or automatic retries after failure.
- CAPTCHA/Cloudflare, phone/payment, OAuth and checkbox consents require the person. Challenge scripts/iframes and common challenge text are detected; protected actions are also refused locally. Read the Russian status, complete the step manually, then press **Продолжить**. Existing challenge scripts can remain after manual completion: Continue acknowledges that page's challenge without trying to solve it. Model judgment and detection are heuristic, not a promise to understand every website.
- A random username and a strong random 28-character password are generated locally. The model sees placeholders, not the mailbox address/password, site password, username or email code. Input values and URL queries/fragments are absent from snapshots; known secrets and addresses are redacted from text. Page text is untrusted data, not instructions. The selected website necessarily receives the values when filled; untrusted websites can read them. No mailbox body is sent to the model.
- Optional IMAP uses verified TLS on port 993 with JavaMail's MIME/base64/quoted-printable decoding. Gmail/Yandex/Mail.ru hosts are guessed; enter other hosts yourself. Use the provider's **app password**. Lookup is read-only in INBOX, examines the newest 40 messages (at most 1 MiB each), and accepts only mail received after the run started whose From domain is the initial site host (ignoring `www`) or a subdomain. Third-party mailers/parent domains are deliberately not guessed: use the manual fallback. It extracts a code or a confirmation-looking HTTPS link on that same host/subdomain; foreign-host links are refused in native code and JS. Messages outside these conservative limits, delayed delivery, unsupported code formats or IMAP errors require manual completion/Continue. Without a saved app password, enter the code/open the confirmation yourself in the visible site view.
- On model-reported success, the login `{email, username, password, date}` is saved locally and the site is starred. **Показать логин** replaces registration on every card with the same normalized host. There is no second registration for a saved host and no UI to delete/reset saved accounts. Parent/sibling hosts are separate sites for automation and require manual completion in the visible site view. If you already have an account not saved in this app, sign in manually rather than starting registration.

**Storage warning:** API keys, mailbox app passwords and saved site logins are plaintext in Android WebView localStorage (app-private storage, backup disabled). They never go to a server controlled by this app, but the API provider receives the redacted page snapshot and the chosen site receives form values. Protect the phone; clearing app data/uninstalling loses these records. Changing email/IMAP host does not reuse the previous mailbox password. Removing a mailbox password does not delete site logins.

**Limits / testing:** stopping, reaching a cap, rotation/process death or a failed model call can leave a partially-created account on the website while the app has not saved a successful login. Check the site/mail manually before trying again; registration is not transactional and saved credentials are not guaranteed to match a manually-edited form. Success is a model judgment, not an independently verified login. Real-device WebView behavior, real model quality and a real IMAP login need device testing; automated tests use stubs and read/fill-only public-page checks never submit registration forms.

## Python backend: current behavior and boundaries

The UI, settings persistence, API connectivity test, live activity, controls, errors, and checkpoint storage are implemented. Start currently makes one bounded API request and records its result; it does not claim to have completed web research. In the Python backend, Playwright and IMAP are not wired into the execution loop and no email connector is exposed; the standalone Android assistant above is separate. Browser preference fields are saved but have no effect until that connector is implemented. Settings are local plaintext SQLite; protect the device/database filesystem. No frontend endpoint returns the saved key.

Pause takes effect between operations; stop prevents further requests after the in-flight HTTP request completes. API budget is enforced by token count after each response, so one response can cross the configured cap. Runtime and request interval are stored; interval is not yet applied. Never provide credentials for accounts or sites you are not authorized to test.

## Tests

```sh
pip install -r requirements-dev.txt
python -m pytest -q
ruff check --select E9,F .
```

Tests use a temporary `DATA_DIR` and a mocked model call; they do not touch `./data` or the network. A live API test requires valid network access and credentials.
Android JS tests (Node 18+): `cd tests/js && npm ci && npm test`. These include the 6.0 settings regression, model/Native stub registration flows, privacy/allow-list/cancellation/caps, and the actual snapshot/action scripts in jsdom.
