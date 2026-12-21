// In-app replacement for the Python backend: serves /api/* inside the WebView.
(() => {
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const now = () => Date.now() / 1000;
  const defaults = { base_url: 'https://inference.freepi.ai/v1', model: 'deepseek-v4.1-flash', token_budget: 20000,
    max_runtime: 3600, request_interval: 3, max_retries: 2, headless: true, persistent: false };
  const config = () => ({ ...defaults, ...load('config', {}) });
  const state = { status: 'Stopped', task: '', action: 'Idle', started: null, tokens: 0, calls: 0,
    errors: [], completed: [], pending: [] };
  let running = false, stopped = false, paused = false, wake = null, socket = null, seq = 0;
  const waiting = {};

  const snapshot = () => ({ ...state, runtime: state.started ? Math.floor(now() - state.started) : 0,
    events: load('events', []), checkpoint: load('checkpoint', null) });
  const publish = () => socket?.onmessage?.({ data: JSON.stringify({ type: 'snapshot', state: snapshot() }) });
  const checkpoint = () => { save('checkpoint', now()); publish(); };
  const log = (kind, text) => { save('events', [{ ts: now(), kind, text }, ...load('events', [])].slice(0, 80)); publish(); };

  window.__nativeDone = (id, status, body) => { waiting[id]?.({ status, body }); delete waiting[id]; };

  async function deepseek(messages) {
    const cfg = config();
    if (!cfg.api_key) throw Error('Set a DeepSeek API key in Settings.');
    const res = await new Promise(resolve => {
      const id = ++seq;
      waiting[id] = resolve;
      Native.post(id, cfg.base_url.replace(/\/+$/, '') + '/chat/completions', cfg.api_key,
        JSON.stringify({ model: cfg.model, messages, temperature: 0.2 }));
    });
    if (!res.status) throw Error('API request failed: ' + res.body);
    if (res.status >= 400) throw Error(`API HTTP ${res.status}: ${res.body.slice(0, 300)}`);
    try {
      const data = JSON.parse(res.body);
      return [data.choices[0].message.content || '', Number(data.usage?.total_tokens) || 0];
    } catch (e) { throw Error('Unexpected API response: ' + res.body.slice(0, 300)); }
  }

  async function run(objective) {
    Object.assign(state, { status: 'Running', task: objective, action: 'Planning', started: now(),
      tokens: 0, calls: 0, completed: [], pending: [] });
    log('start', 'Agent started: ' + objective);
    checkpoint();
    try {
      if (paused) await new Promise(r => { wake = r; });
      if (!stopped) {
        state.action = 'Calling DeepSeek'; publish();
        const [answer, tokens] = await deepseek([
          { role: 'system', content: 'You are a cautious autonomous research agent. Work only on the user objective. Do not bypass access controls, CAPTCHAs, paywalls, or perform destructive/unauthorized actions. No browser tool is configured in this basic runtime; use your knowledge and clearly label web claims as unverified. Respond with concise operational progress, then a final report when sufficient. Never reveal hidden chain of thought; provide brief decision summaries.' },
          { role: 'user', content: objective }]);
        state.tokens += tokens; state.calls += 1;
        state.completed.push(answer.slice(0, 500));
        log('result', answer);
      }
      state.status = stopped ? 'Stopped' : 'Completed';
      state.action = stopped ? 'Stopped' : 'Finished';
    } catch (e) {
      state.status = 'Error'; state.action = 'Interrupted: ' + e.message;
      state.errors.push(e.message);
      log('error', e.message);
    }
    running = false;
    checkpoint();
  }

  const fail = (status, detail) => { throw { status, detail }; };
  const routes = {
    'GET /api/state': () => snapshot(),
    'GET /api/settings': () => { const { api_key, ...rest } = config(); return { ...rest, key_saved: !!api_key }; },
    'PUT /api/settings': ({ remove_key, api_key, ...data }) => {
      const cfg = { ...config(), ...data };
      if (!/^https:\/\/\S+$/.test(cfg.base_url)) fail(422, 'API base URL must start with https://');
      if (api_key?.trim()) cfg.api_key = api_key.trim();
      if (remove_key) delete cfg.api_key;
      save('config', cfg);
      return { ok: true, key_saved: !!cfg.api_key };
    },
    'POST /api/test': async () => {
      try { const [text] = await deepseek([{ role: 'user', content: 'Reply with exactly: connected' }]);
        return { ok: true, message: text.slice(0, 120) }; }
      catch (e) { fail(400, e.message); }
    },
    'POST /api/start': ({ objective }) => {
      if (!objective?.trim()) fail(400, 'Objective is required');
      if (running) fail(409, 'Agent already running');
      running = true; stopped = false; paused = false;
      run(objective.trim());
      return { ok: true };
    },
    'POST /api/pause': () => {
      if (!running) fail(409, 'No active run to pause.');
      paused = true; state.status = 'Paused'; state.action = 'Paused between operations'; checkpoint();
      return { ok: true };
    },
    'POST /api/resume': () => {
      if (!running) fail(409, 'No active run to resume; start a new objective.');
      paused = false; state.status = 'Running'; wake?.(); publish();
      return { ok: true };
    },
    'POST /api/stop': () => {
      stopped = true; paused = false; wake?.();
      if (running) state.action = 'Stopping safely';
      publish();
      return { ok: true };
    }
  };

  window.fetch = async (url, options = {}) => {
    try {
      const route = routes[`${options.method || 'GET'} ${url}`];
      if (!route) fail(404, 'Not found');
      const body = await route(options.body ? JSON.parse(options.body) : {});
      return { ok: true, status: 200, json: async () => body };
    } catch (e) {
      return { ok: false, status: e.status || 500, json: async () => ({ detail: e.detail || e.message }) };
    }
  };
  window.WebSocket = class { constructor() { socket = this; setTimeout(publish); } };

  addEventListener('DOMContentLoaded', () => {
    const hint = document.querySelector('.hint');
    if (hint) hint.textContent = 'The API key is stored only in this app on your phone.';
  });
})();
