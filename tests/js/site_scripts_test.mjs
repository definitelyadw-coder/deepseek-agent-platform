import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';

const assets = new URL('../../android/app/src/main/assets/', import.meta.url);
const snapshot = fs.readFileSync(new URL('site-snapshot.js', assets), 'utf8');
const act = fs.readFileSync(new URL('site-act.js', assets), 'utf8');
function page(body) {
  const dom = new JSDOM(body, {url: 'https://example.org/signup?token=secret', runScripts: 'dangerously'});
  dom.window.HTMLElement.prototype.getBoundingClientRect = function() {
    return {width: this.style.display === 'none' ? 0 : 100, height: 20};
  };
  const w = dom.window;
  return {w, snapshot: () => JSON.parse(w.eval(snapshot)), act: action => JSON.parse(w.eval(act.replace('__RADAR_ACTION__', JSON.stringify(action)))), close: () => w.close()};
}
test('snapshot indexes visible controls with labels, not values, hidden fields or token query', () => {
  const p = page('<label for=e>Email address</label><input id=e type=email value=private@example.com><input type=hidden value=hidden-secret><input style="display:none"><button>Register</button>');
  try {
    const s = p.snapshot();
    assert.equal(s.elements.length, 2); assert.match(s.elements[0].label, /Email address/);
    assert.equal(s.url, 'https://example.org/signup');
    assert.ok(!JSON.stringify(s).includes('private@example.com')); assert.ok(!JSON.stringify(s).includes('hidden-secret'));
  } finally { p.close(); }
});
test('native setter and bubbling input/change update framework-style controlled forms', () => {
  const p = page('<input name=email><textarea name=bio></textarea><select><option value=a>A</option><option value=b>B</option></select>');
  try {
    const field = p.w.document.querySelector('input');
    let inputEvents = 0, changeEvents = 0, ownSetterCalls = 0;
    const desc = Object.getOwnPropertyDescriptor(p.w.HTMLInputElement.prototype, 'value');
    Object.defineProperty(field, 'value', {get() { return desc.get.call(this); }, set(v) { ownSetterCalls++; desc.set.call(this, v); }});
    p.w.document.addEventListener('input', () => inputEvents++);
    p.w.document.addEventListener('change', () => changeEvents++);
    p.snapshot();
    assert.equal(p.act({type: 'fill', index: 0, value: 'test@example.net'}).ok, true);
    p.act({type: 'fill', index: 1, value: 'Bio'});
    p.act({type: 'fill', index: 2, value: 'b'});
    assert.equal(field.value, 'test@example.net'); assert.equal(ownSetterCalls, 0);
    assert.equal(inputEvents, 3); assert.equal(changeEvents, 3);
    assert.equal(p.w.document.querySelector('select').value, 'b');
  } finally { p.close(); }
});
test('challenge scripts and sensitive inputs are reported; OAuth, consent clicks and phone fill need user', () => {
  const p = page('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script><input type=tel><button>Continue with Google</button><input type=checkbox checked>');
  try {
    const s = p.snapshot(); assert.equal(s.challenge, true); assert.equal(s.sensitive, true);
    assert.ok(p.act({type: 'fill', index: 0, value: '+123'}).need_user);
    assert.ok(p.act({type: 'click', index: 1}).need_user);
    assert.ok(p.act({type: 'click', index: 2}).need_user);
  } finally { p.close(); }
});
test('email continuation is not mistaken for external OAuth sign-in', () => {
  const p = page('<button type=button>Continue with email</button>');
  try {
    let clicks = 0;
    p.w.document.querySelector('button').onclick = () => clicks++;
    p.snapshot();
    assert.equal(p.act({type: 'click', index: 0}).ok, true);
    assert.equal(clicks, 1);
  } finally { p.close(); }
});
test('external link/form actions are manual-only and are not clicked automatically', () => {
  const p = page('<a href="https://other.example/auth">External login</a><form action="https://other.example/signup"><button type=submit>Email signup</button></form>');
  try {
    p.snapshot();
    // Buttons are indexed before navigation links.
    assert.ok(p.act({type: 'click', index: 0}).need_user);
    assert.ok(p.act({type: 'click', index: 1}).need_user);
    assert.equal(p.w.location.hostname, 'example.org');
  } finally { p.close(); }
});
