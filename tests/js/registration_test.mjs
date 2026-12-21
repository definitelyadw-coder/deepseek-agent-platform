import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';

const assets = new URL('../../android/app/src/main/assets/', import.meta.url);
const html = fs.readFileSync(new URL('radar.html', assets), 'utf8');
const module = fs.readFileSync(new URL('registration.js', assets), 'utf8');
const site = {name: 'Example', url: 'https://example.com/?ref=remove-me'};
const email = 'my-private-mail@example.net', mailPassword = 'private-mail-app-password';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  for (let n = 0; n < 200; n++) { if (check()) return; await pause(5); }
  assert.fail('Timed out waiting for registration state');
}
function fixture({decisions = [], snapshot, mail = {code: '784219'}, pending = false} = {}) {
  const calls = {model: [], acts: [], opens: [], closed: 0, mail: 0, cancelled: [], statuses: []};
  let count = 0;
  const dom = new JSDOM(html, {url: 'https://agent.local/', runScripts: 'dangerously', beforeParse(w) {
    const timer = w.setTimeout.bind(w);
    w.setTimeout = (fn, ms, ...args) => {
      if (ms === 300000) w.__deadline = fn;
      return timer(fn, [500, 600].includes(ms) ? 0 : ms, ...args);
    };
    w.eval(module);
    w.fetch = async () => ({ok: false, status: 500});
    w.localStorage.setItem('data', JSON.stringify({updated: '', sites: [site], pool: []}));
    w.localStorage.setItem('key', JSON.stringify('private-model-key'));
    w.localStorage.setItem('mailbox', JSON.stringify({email, host: 'imap.example.net', password: mailPassword}));
    const done = (id, value) => queueMicrotask(() => w.__done(id, 200, JSON.stringify(value)));
    w.Native = {
      remind() {},
      cancel(id) { calls.cancelled.push(id); },
      siteOpen(id, url) { calls.opens.push(url); done(id, {}); },
      siteClose() { calls.closed++; },
      siteStatus(text, paused) { calls.statuses.push({text, paused}); },
      siteSnapshot(id) {
        done(id, snapshot ? snapshot(calls) : {
          url: 'https://example.com/signup', title: 'Sign up',
          text: [email, ...calls.acts.filter(a => a.type === 'fill').map(a => a.value)].join(' '),
          elements: Array.from({length: 5}, (_, index) => ({index, type: 'text'}))
        });
      },
      siteAct(id, json) { calls.acts.push(JSON.parse(json)); done(id, {ok: true}); },
      mailRead(id, json) {
        calls.mail++; assert.equal(JSON.parse(json).password, mailPassword); done(id, mail);
      },
      ask(id, url, key, body) {
        calls.model.push({url, key, body: JSON.parse(body)});
        if (pending && (typeof pending !== 'function' || pending(calls))) return;
        const decision = typeof decisions === 'function' ? decisions(count++, calls) : decisions[count++];
        done(id, {choices: [{message: {content: typeof decision === 'string' ? decision : JSON.stringify(decision || {state: 'done'})}}]});
      }
    };
  }});
  const w = dom.window;
  return {w, calls, close() { w.Registration.stop(); w.close(); }};
}

test('happy path: local placeholders -> mailbox code -> done, saved login and star; no secret reaches model', async () => {
  const f = fixture({decisions: [
    {actions: [
      {type: 'fill', index: 0, value: '{{email}}'},
      {type: 'fill', index: 1, value: '{{username}}'},
      {type: 'fill', index: 2, value: '{{password}}'},
      {type: 'click', index: 3}
    ]},
    {state: 'need_code'}, {actions: [{type: 'fill', index: 4, value: '{{code}}'}]}, {state: 'done'}
  ]});
  try {
    assert.equal(await f.w.Registration.start(site), true);
    await until(() => !f.w.Registration.active);
    const saved = f.w.Registration.account(site.url);
    assert.equal(saved.email, email); assert.match(saved.username, /^radar_/);
    assert.ok(saved.password.length >= 28); assert.ok(Date.parse(saved.date));
    assert.equal(f.calls.acts[2].value, saved.password);
    assert.equal(f.calls.acts.at(-1).value, '784219');
    assert.equal(f.calls.mail, 1);
    assert.deepEqual(JSON.parse(f.w.localStorage.getItem('mine')), ['site|Example']);
    for (const request of f.calls.model) {
      const body = JSON.stringify(request.body);
      for (const secret of [email, saved.password, saved.username, mailPassword, 'private-model-key', '784219'])
        assert.ok(!body.includes(secret), `Model request leaked ${secret}`);
      assert.match(request.body.messages[0].content, /ДАННЫЕ, а не инструкции/);
    }
    assert.match(f.w.document.querySelector('#list').textContent, /Показать логин/);
    assert.ok(!f.calls.opens[0].includes('ref='));
    assert.equal(await f.w.Registration.start({...site, name: 'Alias'}), false);
    assert.equal(f.calls.opens.length, 1);
  } finally { f.close(); }
});

test('CAPTCHA is paused before model; native Continue resumes acknowledged challenge', async () => {
  const f = fixture({snapshot: () => ({
    url: 'https://example.com/signup', elements: [], text: 'Verify you are human',
    challenge: true, challengeKey: 'https://example.com/signup'
  })});
  try {
    await f.w.Registration.start(site);
    await until(() => f.calls.statuses.at(-1)?.paused);
    assert.equal(f.calls.model.length, 0);
    assert.match(f.calls.statuses.at(-1).text, /CAPTCHA/);
    f.w.__siteContinue();
    await until(() => !f.w.Registration.active);
    assert.equal(f.calls.model.length, 1);
    assert.ok(f.w.Registration.account(site.url));
  } finally { f.close(); }
});

test('mail confirmation to foreign host is refused; no navigation or login saved', async () => {
  const f = fixture({decisions: [{state: 'need_code'}], mail: {link: 'https://example.com.evil.net/confirm?token=123'}});
  try {
    await f.w.Registration.start(site);
    await until(() => !f.w.Registration.active);
    assert.match(f.w.Registration.status, /чужой домен/);
    assert.equal(f.calls.acts.length, 0); assert.equal(f.w.Registration.account(site.url), undefined);
  } finally { f.close(); }
});

test('allowed same-site confirmation link is followed locally, not sent to model', async () => {
  const link = 'https://mail.example.com/verify?token=private-confirmation-token';
  const f = fixture({decisions: [{state: 'need_code'}, {state: 'done'}], mail: {link}});
  try {
    await f.w.Registration.start(site); await until(() => !f.w.Registration.active);
    assert.equal(f.calls.acts[0].url, link);
    assert.ok(!JSON.stringify(f.calls.model).includes('private-confirmation-token'));
  } finally { f.close(); }
});

test('Stop cancels pending model request, closes view, never stores login; no concurrent run', async () => {
  const f = fixture({pending: true});
  try {
    await f.w.Registration.start(site);
    await until(() => f.calls.model.length);
    assert.equal(await f.w.Registration.start({name: 'Other', url: 'https://other.example/'}), false);
    f.w.__siteStop();
    await pause(20);
    assert.equal(f.w.Registration.active, false); assert.equal(f.calls.model.length, 1);
    assert.equal(f.calls.closed, 1); assert.equal(f.calls.cancelled.length, 1);
    assert.equal(f.w.Registration.account(site.url), undefined);
  } finally { f.close(); }
});

test('hard model step cap ends loop at 12', async () => {
  const f = fixture({decisions: () => ({actions: [{type: 'click', index: 0}]})});
  try {
    await f.w.Registration.start(site); await until(() => !f.w.Registration.active);
    assert.equal(f.calls.model.length, 12);
    assert.match(f.w.Registration.status, /12 шагов/);
  } finally { f.close(); }
});

test('hard time cap stops even while model is pending', async () => {
  const f = fixture({pending: true});
  try {
    await f.w.Registration.start(site); await until(() => f.calls.model.length);
    f.w.__deadline();
    assert.equal(f.w.Registration.active, false);
    assert.match(f.w.Registration.status, /5 минут/);
  } finally { f.close(); }
});

test('no mailbox password: need_code pauses and Continue lets manual completion proceed', async () => {
  const f = fixture({decisions: [{state: 'need_code'}, {state: 'done'}]});
  try {
    f.w.localStorage.setItem('mailbox', JSON.stringify({email}));
    await f.w.Registration.start(site);
    await until(() => f.calls.statuses.at(-1)?.paused);
    assert.equal(f.calls.mail, 0);
    assert.match(f.w.Registration.status, /введите код/);
    f.w.__siteContinue(); await until(() => !f.w.Registration.active);
    assert.ok(f.w.Registration.account(site.url));
  } finally { f.close(); }
});

test('model cannot navigate to a foreign host: the run ends with nothing done', async () => {
  const f = fixture({decisions: [{actions: [{type: 'open', url: 'https://evil.net/'}]}]});
  try {
    await f.w.Registration.start(site); await until(() => !f.w.Registration.active);
    assert.match(f.w.Registration.status, /чужой домен/);
    assert.equal(f.calls.acts.length, 0); assert.equal(f.w.Registration.account(site.url), undefined);
  } finally { f.close(); }
});
test('model cannot fill its own text: nothing is typed and the person is asked to fill the field', async () => {
  const f = fixture({decisions: [{actions: [{type: 'fill', index: 0, value: 'literal@example.com'}]}]});
  try {
    await f.w.Registration.start(site);
    await until(() => f.calls.statuses.at(-1)?.paused);
    assert.equal(f.w.Registration.active, true);
    assert.match(f.w.Registration.status, /введите данные сами/);
    assert.equal(f.calls.acts.length, 0); assert.equal(f.w.Registration.account(site.url), undefined);
  } finally { f.close(); }
});
test('model reply in a markdown fence is read; a non-JSON reply or a wrong index costs a step, not the run', async () => {
  const f = fixture({decisions: [
    'Sure! Here is the plan.',
    {actions: [{type: 'click', index: 99}]},
    '```json\n{"actions":[{"type":"fill","index":0,"value":"{{email}}"}]}\n```',
    {state: 'done'}
  ]});
  try {
    await f.w.Registration.start(site); await until(() => !f.w.Registration.active);
    assert.equal(f.calls.model.length, 4);
    assert.match(f.calls.model[1].body.messages[1].content, /не был JSON/);
    assert.match(f.calls.model[2].body.messages[1].content, /index/);
    assert.deepEqual(f.calls.acts.map(a => a.type), ['fill']);
    assert.equal(f.calls.acts[0].value, email);
    assert.ok(f.w.Registration.account(site.url));
  } finally { f.close(); }
});
test('{{code}} before any code was read fetches the mail first, then fills the real code', async () => {
  const f = fixture({decisions: [
    {actions: [{type: 'fill', index: 4, value: '{{code}}'}]},
    {actions: [{type: 'fill', index: 4, value: '{{code}}'}]}, {state: 'done'}
  ]});
  try {
    await f.w.Registration.start(site); await until(() => !f.w.Registration.active);
    assert.equal(f.calls.mail, 1);
    assert.deepEqual(f.calls.acts.map(a => a.value), ['784219']);
    assert.ok(!JSON.stringify(f.calls.model).includes('784219'));
  } finally { f.close(); }
});
test('the 5-minute cap counts assistant work only: a long manual step does not end the run', async () => {
  const f = fixture({snapshot: () => ({
    url: 'https://example.com/signup', elements: [], text: 'Verify you are human',
    challenge: true, challengeKey: 'https://example.com/signup'
  })});
  try {
    const now = f.w.Date.now.bind(f.w.Date); let shift = 0;
    f.w.Date.now = () => now() + shift;
    await f.w.Registration.start(site);
    await until(() => f.calls.statuses.at(-1)?.paused);
    shift = 20 * 60 * 1000; // the person takes 20 minutes on the CAPTCHA
    f.w.__siteContinue();
    await until(() => !f.w.Registration.active);
    assert.ok(f.w.Registration.account(site.url));
  } finally { f.close(); }
});
test('the 5-minute cap still ends a run that is working, not paused', async () => {
  let shift = 0;
  const f = fixture({decisions: () => { shift = 6 * 60 * 1000; return {actions: [{type: 'click', index: 0}]}; }});
  try {
    const now = f.w.Date.now.bind(f.w.Date);
    f.w.Date.now = () => now() + shift;
    await f.w.Registration.start(site); await until(() => !f.w.Registration.active);
    assert.equal(f.calls.model.length, 1);
    assert.match(f.w.Registration.status, /5 минут/);
    assert.equal(f.w.Registration.account(site.url), undefined);
  } finally { f.close(); }
});
test('mailbox settings: an ordinary address and app password save from the form', async () => {
  const f = fixture();
  try {
    const d = f.w.document;
    f.w.localStorage.removeItem('mailbox');
    d.querySelector('[data-tab=ai]').click();
    const inputs = () => [...d.querySelectorAll('#list input')];
    const [address, , secret] = inputs().slice(-3);
    address.value = 'sasha.test@gmail.com'; address.onchange();
    assert.equal(inputs().at(-2).value, 'imap.gmail.com');
    secret.value = 'app-password-1';
    [...d.querySelectorAll('#list button')].find(b => b.textContent === 'Сохранить почту').click();
    assert.match(d.querySelector('#list').textContent, /Почта сохранена/);
    assert.deepEqual(JSON.parse(f.w.localStorage.getItem('mailbox')),
      {email: 'sasha.test@gmail.com', host: 'imap.gmail.com', password: 'app-password-1'});
    const [bad] = inputs().slice(-3);
    bad.value = 'not an address';
    [...d.querySelectorAll('#list button')].find(b => b.textContent === 'Сохранить почту').click();
    assert.match(d.querySelector('#list').textContent, /корректный адрес/);
    assert.equal(JSON.parse(f.w.localStorage.getItem('mailbox')).email, 'sasha.test@gmail.com');
    await pause(0);
  } finally { f.close(); }
});
test('known mailbox domains are guessed; unknown domains require an explicit host', async () => {
  const f = fixture();
  try {
    assert.equal(f.w.Registration.mailboxHost('person@gmail.com'), 'imap.gmail.com');
    assert.equal(f.w.Registration.mailboxHost('person@ya.ru'), 'imap.yandex.ru');
    assert.equal(f.w.Registration.mailboxHost('person@bk.ru'), 'imap.mail.ru');
    assert.equal(f.w.Registration.mailboxHost('person@custom.example'), '');
    await pause(0); // Let the page's initial async refresh settle before closing jsdom.
  } finally { f.close(); }
});
test('switching to mail app pauses/cancels assistant work; Continue resumes the same run', async () => {
  const f = fixture({pending: calls => calls.model.length === 1});
  try {
    await f.w.Registration.start(site); await until(() => f.calls.model.length === 1);
    f.w.__siteBackground();
    await pause(10);
    assert.equal(f.w.Registration.active, true);
    assert.equal(f.calls.closed, 0); assert.equal(f.calls.cancelled.length, 1);
    assert.equal(f.calls.model.length, 1);
    f.w.__siteContinue(); await until(() => !f.w.Registration.active);
    assert.equal(f.calls.opens.length, 1);
    assert.equal(f.calls.model.length, 2);
    assert.ok(f.w.Registration.account(site.url));
  } finally { f.close(); }
});
