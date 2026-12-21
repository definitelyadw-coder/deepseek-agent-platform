(() => {
  // The native host inserts one JSON action below.
  const action = __RADAR_ACTION__;
  const e = window.__radarNodes?.[action.index];
  if (!e || !e.isConnected || e.disabled) return JSON.stringify({error: 'Элемент изменился: нужен новый снимок'});
  const r = e.getBoundingClientRect(), style = getComputedStyle(e);
  if (!r.width || !r.height || style.display === 'none' || style.visibility === 'hidden')
    return JSON.stringify({error: 'Элемент больше не виден'});
  const name = [e.id, e.className, e.name, e.type, e.autocomplete, e.getAttribute('aria-label'), e.textContent, e.href].join(' ');
  if (e.closest('iframe,[class*="captcha"],[id*="captcha"],[class*="turnstile"]') ||
      e.type === 'tel' || /captcha|turnstile|hcaptcha|recaptcha|cc-number|cc-csc|pay(?:ment|pal)|оплат|телефон|oauth|linux\.?do|github|google|\b(?:sign in|log in|continue|sign up) with (?!e-?mail\b|password\b)/i.test(name))
    return JSON.stringify({need_user: 'Проверка, телефон, оплата или внешний вход: выполните этот шаг вручную.'});
  if (action.type === 'fill') {
    if (!['INPUT', 'TEXTAREA', 'SELECT'].includes(e.tagName) || ['checkbox', 'radio', 'file', 'submit', 'button', 'hidden'].includes(e.type))
      return JSON.stringify({error: 'Это не текстовое поле или список'});
    const proto = e.tagName === 'SELECT' ? HTMLSelectElement.prototype :
      e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    e.focus();
    setter.call(e, String(action.value));
    e.dispatchEvent(new Event('input', {bubbles: true, composed: true}));
    e.dispatchEvent(new Event('change', {bubbles: true, composed: true}));
    return JSON.stringify({ok: true});
  }
  if (action.type === 'click') {
    // Leave optional marketing / consent checkboxes to the person.
    if (['checkbox', 'radio'].includes(e.type))
      return JSON.stringify({need_user: 'Проверьте согласия и отметьте нужные флажки вручную, затем «Продолжить».'});
    const destination = e.href || e.getAttribute('formaction') || e.form?.action;
    if (destination) {
      const url = new URL(destination, location.href);
      const root = action.root || location.hostname.replace(/^www\./, '');
      if (url.protocol !== 'https:' || !(url.hostname === root || url.hostname.endsWith('.' + root)))
        return JSON.stringify({need_user: 'Внешний переход/вход: нажмите нужную кнопку вручную. Автоматическое заполнение на другом домене запрещено.'});
    }
    if (e.tagName === 'A' && e.href) {
      const url = new URL(e.href, location.href);
      ['aff', 'ref', 'invite'].forEach(key => url.searchParams.delete(key));
      e.href = url.href;
    }
    e.click();
    return JSON.stringify({ok: true});
  }
  return JSON.stringify({error: 'Неизвестное действие'});
})()
