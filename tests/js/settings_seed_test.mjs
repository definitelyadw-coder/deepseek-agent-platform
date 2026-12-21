import fs from 'fs'; import { JSDOM } from 'jsdom'; import assert from 'assert';
const html = fs.readFileSync(new URL('../../android/app/src/main/assets/radar.html', import.meta.url),'utf8');
const calls = [];
const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://agent.local/', beforeParse(w) {
  w.eval(fs.readFileSync(new URL('../../android/app/src/main/assets/registration.js', import.meta.url), 'utf8'));
  w.fetch = async () => ({ ok: false, status: 500, json: async () => ([]) });
  w.Native = {
    remind() {},
    check(id, url) { setTimeout(() => w.__done(id, 200, ''), 0); },
    ask(id, url, key, body) { calls.push({ url, key, body: JSON.parse(body) }); setTimeout(() => w.__done(id, 200, JSON.stringify({ choices: [{ message: { content: 'ok-report' } }] })), 0); },
  };
} });
const w = dom.window, d = w.document;
const sleep = ms => new Promise(r => setTimeout(r, ms));
await sleep(50);
d.querySelector('[data-tab=ai]').click();
let [key, base, model] = d.querySelectorAll('#list input');
assert.equal(base.value, 'https://inference.freepi.ai/v1'); assert.equal(model.value, 'deepseek-v4.1-flash');
const btn = t => [...d.querySelectorAll('#list button')].find(b => b.textContent.startsWith(t));
assert.equal(btn('Разобрать').disabled, true);
// bad address rejected
base.value = 'http://evil.example/v1'; key.value = 'k-123'; btn('Сохранить').click();
assert.match(d.querySelector('#list').textContent, /должен начинаться с https/);
assert.equal(w.localStorage.getItem('key'), null);
// defaults saved with key
[key, base, model] = d.querySelectorAll('#list input');
key.value = ' k-123 '; btn('Сохранить').click();
assert.equal(JSON.parse(w.localStorage.getItem('key')), 'k-123');
btn('Разобрать').click(); await sleep(100);
assert.equal(calls.length, 1);
assert.equal(calls[0].url, 'https://inference.freepi.ai/v1/chat/completions');
assert.equal(calls[0].body.model, 'deepseek-v4.1-flash'); assert.equal(calls[0].key, 'k-123');
assert.match(d.querySelector('#list').textContent, /ok-report/);
// custom values with trailing slash
[key, base, model] = d.querySelectorAll('#list input');
base.value = 'https://api.deepseek.com/'; model.value = 'deepseek-chat'; btn('Сохранить').click();
btn('Разобрать').click(); await sleep(100);
assert.equal(calls[1].url, 'https://api.deepseek.com/chat/completions'); assert.equal(calls[1].body.model, 'deepseek-chat'); assert.equal(calls[1].key, 'k-123');
console.log('PASS 4 checks: defaults, https-only, request url/model, custom values');
