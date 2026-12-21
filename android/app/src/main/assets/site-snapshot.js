(() => {
  const visible = e => {
    const s = getComputedStyle(e), r = e.getBoundingClientRect();
    return s.visibility !== 'hidden' && s.display !== 'none' && r.width > 0 && r.height > 0;
  };
  const text = e => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
  const label = e => [
    e.getAttribute('aria-label'), e.labels && [...e.labels].map(text).join(' '),
    e.placeholder, e.name, text(e).slice(0, 180)
  ].filter(Boolean).join(' · ').slice(0, 240);
  // Values and query strings are deliberately absent, including hidden fields.
  const nodes = [...document.querySelectorAll('input,textarea,select,button,a[href],[role=button]')]
    .filter(e => visible(e) && e.type !== 'hidden')
    .sort((a, b) => Number(a.tagName === 'A') - Number(b.tagName === 'A')).slice(0, 100);
  window.__radarNodes = nodes;
  const elements = nodes.map((e, index) => ({
    index, tag: e.tagName.toLowerCase(), type: e.type || '', label: label(e),
    placeholder: e.placeholder || '', name: e.name || '', disabled: !!e.disabled,
    checked: ['checkbox', 'radio'].includes(e.type) ? e.checked : undefined,
    options: e.tagName === 'SELECT' ? [...e.options].slice(0, 25).map(o => ({value: o.value, label: o.text})) : undefined
  }));
  const body = (document.body?.innerText || '').slice(0, 6500);
  const challenge = !!document.querySelector(
    'iframe[src*="recaptcha"],iframe[src*="hcaptcha"],iframe[src*="turnstile"],' +
    'script[src*="recaptcha"],script[src*="hcaptcha"],script[src*="turnstile"],.cf-turnstile,.g-recaptcha,.h-captcha'
  ) || /just a moment|checking your browser|verify you are human|проверка браузера|подтвердите.{0,15}человек|cloudflare ray id/i.test(body + document.title);
  const sensitive = nodes.some(e => e.type === 'tel' || /cc-number|cc-csc/.test(e.autocomplete) ||
    (e.type === 'checkbox' && e.checked));
  return JSON.stringify({
    url: location.origin + location.pathname, title: document.title.slice(0, 200),
    text: body, elements, challenge,
    challengeKey: challenge ? location.origin + location.pathname : '',
    sensitive, loading: document.readyState === 'loading'
  });
})()
