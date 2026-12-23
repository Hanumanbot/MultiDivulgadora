/* Checkout de assinatura — Stripe (cartão) e Pix (avulso e
 * Pix recorrente/Pix Automático). Pix aparece em todas as regiões, inclusive
 * en/USD (Multi Promoter), sempre cobrado em BRL — a interface avisa.
 * O plano só é ativado pelo webhook confirmado no servidor; o retorno do
 * navegador mostra apenas "confirmação pendente". Sem chaves no servidor,
 * os endpoints respondem 503 e a mensagem honesta aparece aqui. */
(function () {
  'use strict';
  function i18n() { return window.MDI18N || { lang: 'pt', currency: 'BRL', t: function (k) { return k; } }; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var csrf = null;
  async function session() {
    var r = await fetch('/api/auth/me');
    if (!r.ok) return null;
    var d = await r.json().catch(function () { return {}; });
    csrf = d.csrf_token || csrf;
    return d;
  }
  function modal(html) {
    closeModal();
    var back = document.createElement('div');
    back.id = 'md-checkout-modal';
    back.setAttribute('data-no-i18n', '');
    back.style.cssText = 'position:fixed;inset:0;z-index:80;background:rgba(10,16,40,.55);display:flex;align-items:center;justify-content:center;padding:18px';
    back.innerHTML = '<div role="dialog" aria-modal="true" style="background:#fff;color:#121a36;border-radius:18px;max-width:460px;width:100%;max-height:92vh;overflow:auto;padding:26px;box-shadow:0 24px 60px rgba(0,0,0,.3);font-family:Manrope,system-ui,sans-serif">' + html + '</div>';
    back.addEventListener('click', function (e) { if (e.target === back) closeModal(); });
    document.body.appendChild(back);
    return back;
  }
  var pixPollTimer = null;
  function stopPixPolling() {
    if (pixPollTimer) { clearInterval(pixPollTimer); pixPollTimer = null; }
  }
  function closeModal() {
    stopPixPolling();
    var m = document.getElementById('md-checkout-modal');
    if (m) m.remove();
  }
  // Confirmação na própria tela do Pix: enquanto o modal está aberto,
  // consulta o status a cada 3s (teto de 15 min) e troca o conteúdo para
  // sucesso/expirado/recusado sem exigir refresh. Fechar o modal para o
  // polling; a liberação em si continua sendo só pela confirmação no
  // servidor — aqui é só o reflexo visual.
  function showPixResult(state, detailHtml) {
    stopPixPolling();
    var ok = state === 'confirmed';
    var icon = ok
      ? '<div aria-hidden="true" style="width:64px;height:64px;margin:0 auto 14px;border-radius:50%;background:#00b894;color:#fff;font:800 34px/64px Manrope,sans-serif;text-align:center">✓</div>'
      : '<div aria-hidden="true" style="width:64px;height:64px;margin:0 auto 14px;border-radius:50%;background:#f3f5fc;color:#1E3A8A;font:800 34px/64px Manrope,sans-serif;text-align:center">!</div>';
    modal(icon +
      '<h3 style="margin:0 0 10px;text-align:center;font-family:Poppins,Manrope,sans-serif;color:#1E3A8A">' +
      esc(ok ? i18n().t('pixConfirmed') : i18n().t(state === 'expired' ? 'pixExpired' : 'pixRejected')) + '</h3>' +
      (detailHtml ? '<p style="margin:0 0 18px;text-align:center;color:#4a5470;font-size:15px">' + detailHtml + '</p>' : '') +
      '<button type="button" id="md-ck-continue" style="width:100%;min-height:48px;border:0;border-radius:12px;background:#FFAD00;font:800 15px Manrope,sans-serif;cursor:pointer">' + esc(i18n().t('pixContinue')) + '</button>');
    document.getElementById('md-ck-continue').addEventListener('click', function () {
      closeModal();
      // Recarrega só depois do clique, para o painel já mostrar o plano novo.
      location.reload();
    });
  }
  function startPixPolling(correlationId, provider) {
    if (!correlationId) return;
    stopPixPolling();
    var startedAt = Date.now();
    var maxMs = 15 * 60 * 1000;
    var tick = async function () {
      if (!document.getElementById('md-checkout-modal')) { stopPixPolling(); return; }
      if (Date.now() - startedAt > maxMs) {
        stopPixPolling();
        var el = document.getElementById('md-pix-status');
        if (el) el.textContent = i18n().t('pixStillWaiting');
        return;
      }
      try {
        var r = await fetch('/api/checkout/pix-status?correlation_id=' + encodeURIComponent(correlationId));
        if (!r.ok) return; // erro transitório: tenta de novo no próximo ciclo
        var d = await r.json().catch(function () { return {}; });
        if (d.state === 'confirmed') {
          var key = d.kind === 'recurring' || provider === 'openpix-recurring' ? 'pixConfirmedRecurring' : 'pixConfirmedPlan';
          showPixResult('confirmed', esc(i18n().t(key, { plan: d.plan_name || d.plan || '' })));
        } else if (d.state === 'expired' || d.state === 'cancelled') {
          showPixResult('expired', '');
        } else if (d.state === 'rejected' || d.state === 'failed') {
          showPixResult('rejected', '');
        }
      } catch (e) { /* sem rede agora: próximo ciclo tenta de novo */ }
    };
    pixPollTimer = setInterval(tick, 3000);
    tick();
  }
  function showError(text) {
    modal('<h3 style="margin:0 0 10px;font-family:Poppins,Manrope,sans-serif;color:#1E3A8A">' + esc(i18n().t('subscription')) + '</h3>' +
      '<p style="margin:0 0 18px">' + esc(text) + '</p>' +
      '<button type="button" id="md-ck-close" style="width:100%;min-height:46px;border:0;border-radius:12px;background:#FFAD00;font:800 15px Manrope,sans-serif;cursor:pointer">' + esc(i18n().t('close')) + '</button>');
    document.getElementById('md-ck-close').addEventListener('click', closeModal);
  }
  async function postCheckout(provider, plan, period, extra) {
    var payload = { plan: plan, billing_period: period, lang: i18n().lang };
    if (extra) Object.keys(extra).forEach(function (k) { payload[k] = extra[k]; });
    var r = await fetch('/api/checkout/' + provider, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf || '' },
      body: JSON.stringify(payload)
    });
    var d = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
    return d;
  }
  async function start(provider, plan, period, extra) {
    var me = await session();
    if (!me) { location.href = '/login.html?cadastro=1&plan=' + encodeURIComponent(plan); return; }
    modal('<p style="margin:0;text-align:center;font-weight:700">' + esc(i18n().t('processing')) + '</p>');
    try {
      var d = await postCheckout(provider, plan, period, extra);
      if (provider === 'stripe') {
        if (!d.url) throw new Error(i18n().t('checkoutNotConfigured'));
        location.href = d.url;
        return;
      }
      // OpenPix: exibe QR + copia-e-cola; ativação só pelo webhook.
      var qr = d.qr_code_image ? '<img alt="QR Code Pix" src="' + esc(d.qr_code_image) + '" style="width:220px;height:220px;display:block;margin:0 auto 14px">' : '';
      var link = d.payment_link_url ? '<p style="text-align:center;margin:0 0 12px"><a href="' + esc(d.payment_link_url) + '" target="_blank" rel="noopener">' + esc(d.payment_link_url) + '</a></p>' : '';
      modal('<h3 style="margin:0 0 12px;text-align:center;font-family:Poppins,Manrope,sans-serif;color:#1E3A8A">' + esc(i18n().t(provider === 'openpix-recurring' ? 'recurringTitle' : 'pixTitle')) + '</h3>' + qr + link +
        (d.br_code ? '<textarea readonly id="md-pix-code" style="width:100%;min-height:74px;border:1px solid #c9d3ee;border-radius:10px;padding:10px;font-size:12px">' + esc(d.br_code) + '</textarea>' +
          '<button type="button" id="md-pix-copy" style="width:100%;min-height:46px;margin-top:10px;border:0;border-radius:12px;background:#FFAD00;font:800 15px Manrope,sans-serif;cursor:pointer">' + esc(i18n().t('pixCopy')) + '</button>' : '') +
        '<p style="margin:14px 0 0;color:#4a5470;font-size:14px">' + esc(i18n().t(provider === 'openpix-recurring' ? 'recurringWaiting' : 'pixWaiting')) + '</p>' +
        '<p id="md-pix-status" role="status" aria-live="polite" style="margin:10px 0 0;text-align:center;color:#00876f;font:700 14px Manrope,sans-serif">' + esc(i18n().t('pixAwaiting')) + '</p>' +
        '<button type="button" id="md-ck-close" style="width:100%;min-height:44px;margin-top:14px;border:1px solid #c9d3ee;border-radius:12px;background:#fff;font:700 15px Manrope,sans-serif;cursor:pointer">' + esc(i18n().t('close')) + '</button>');
      var copyBtn = document.getElementById('md-pix-copy');
      if (copyBtn) copyBtn.addEventListener('click', async function () {
        try { await navigator.clipboard.writeText(d.br_code); copyBtn.textContent = i18n().t('pixCopied'); } catch (e) {}
      });
      document.getElementById('md-ck-close').addEventListener('click', closeModal);
      startPixPolling(d.correlation_id, provider);
    } catch (err) {
      showError(err && err.message ? err.message : String(err));
    }
  }
  // plan: ini|pro|cre|emp; period: monthly|annual.
  // Três opções em TODAS as regiões (inclusive en/USD, Multi Promoter):
  // Pix avulso, Pix recorrente e cartão Stripe. Pix só liquida em BRL, então
  // as duas opções Pix usam o preço BRL do plano — a interface avisa isso
  // fora do português ("Pix (charged in BRL)"). O plano ativado é o mesmo.
  function field(id, label, attrs) {
    return '<label style="display:block;margin:0 0 10px;font:700 13px Manrope,sans-serif;color:#26315c">' + esc(label) +
      '<input id="' + id + '" ' + (attrs || '') + ' style="display:block;width:100%;box-sizing:border-box;margin-top:4px;min-height:42px;border:1px solid #c9d3ee;border-radius:10px;padding:9px 11px;font:500 15px Manrope,sans-serif"></label>';
  }
  async function recurringForm(plan, period) {
    var me = await session();
    if (!me) { location.href = '/login.html?cadastro=1&plan=' + encodeURIComponent(plan); return; }
    var profile = {};
    try {
      var pr = await fetch('/api/profile');
      if (pr.ok) profile = await pr.json();
    } catch (e) {}
    var api = i18n();
    var brlNote = api.lang === 'pt' ? '' : '<p style="margin:0 0 12px;color:#4a5470;font-size:14px"><b>' + esc(api.t('pixChargedBrl')) + '</b></p>';
    modal('<h3 style="margin:0 0 8px;font-family:Poppins,Manrope,sans-serif;color:#1E3A8A">' + esc(api.t('recurringTitle')) + '</h3>' +
      '<p style="margin:0 0 12px;color:#4a5470;font-size:14px">' + esc(api.t('recurringExplain')) + '</p>' + brlNote +
      '<form id="md-rec-form">' +
      field('md-rec-name', api.t('fullName'), 'required autocomplete="name" value="' + esc(profile.name || (me.user && me.user.name) || '') + '"') +
      field('md-rec-tax', api.t('taxId'), 'required inputmode="numeric" autocomplete="off" placeholder="000.000.000-00"') +
      field('md-rec-email', api.t('email'), 'required type="email" autocomplete="email" value="' + esc(profile.email || (me.user && me.user.email) || '') + '"') +
      field('md-rec-phone', api.t('phone'), 'required type="tel" autocomplete="tel" value="' + esc(profile.phone || '') + '"') +
      field('md-rec-zip', api.t('zipCode'), 'required inputmode="numeric" autocomplete="postal-code" placeholder="00000-000"') +
      field('md-rec-street', api.t('street'), 'required autocomplete="street-address"') +
      '<div style="display:grid;grid-template-columns:1fr 2fr;gap:10px">' +
      field('md-rec-number', api.t('number'), 'required') +
      field('md-rec-neighborhood', api.t('neighborhood'), 'required') + '</div>' +
      '<div style="display:grid;grid-template-columns:2fr 1fr;gap:10px">' +
      field('md-rec-city', api.t('city'), 'required autocomplete="address-level2"') +
      field('md-rec-state', api.t('state'), 'required maxlength="2" placeholder="SP"') + '</div>' +
      field('md-rec-complement', api.t('complement'), 'autocomplete="address-line2"') +
      '<button type="submit" style="width:100%;min-height:50px;border:0;border-radius:12px;background:#00b894;color:#fff;font:800 16px Manrope,sans-serif;cursor:pointer;margin-top:4px">' + esc(api.t('authorizeRecurring')) + '</button>' +
      '<button type="button" id="md-ck-close" style="width:100%;min-height:42px;margin-top:8px;border:0;background:transparent;font:700 14px Manrope,sans-serif;cursor:pointer;color:#4a5470">' + esc(api.t('close')) + '</button>' +
      '</form>');
    document.getElementById('md-ck-close').addEventListener('click', closeModal);
    document.getElementById('md-rec-form').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var v = function (id) { return document.getElementById(id).value.trim(); };
      var customer = {
        name: v('md-rec-name'), taxID: v('md-rec-tax'), email: v('md-rec-email'), phone: v('md-rec-phone'),
        address: {
          zipcode: v('md-rec-zip'), street: v('md-rec-street'), number: v('md-rec-number'),
          neighborhood: v('md-rec-neighborhood'), city: v('md-rec-city'), state: v('md-rec-state'),
          complement: v('md-rec-complement')
        }
      };
      start('openpix-recurring', plan, period, { customer: customer });
    });
  }
  function subscribe(plan, period) {
    period = period === 'annual' || period === 'a' ? 'annual' : 'monthly';
    if (plan === 'free') { location.href = '/login.html?cadastro=1'; return; }
    var api = i18n();
    var brl = api.lang === 'pt' ? '' : ' — ' + api.t('pixChargedBrl');
    var opt = function (id, title, desc, bg) {
      return '<button type="button" id="' + id + '" style="width:100%;min-height:56px;border:0;border-radius:12px;background:' + bg + ';color:#fff;cursor:pointer;margin-bottom:10px;padding:10px 14px;text-align:left">' +
        '<span style="display:block;font:800 16px Manrope,sans-serif">' + esc(title) + '</span>' +
        '<span style="display:block;font:500 13px Manrope,sans-serif;opacity:.92;margin-top:2px">' + esc(desc) + '</span></button>';
    };
    modal('<h3 style="margin:0 0 16px;font-family:Poppins,Manrope,sans-serif;color:#1E3A8A">' + esc(api.t('choosePayment')) + '</h3>' +
      opt('md-pay-pix', api.t('payPixOneOff') + brl, api.t('payPixOneOffDesc'), '#00b894') +
      opt('md-pay-pix-rec', api.t('payPixRecurring') + brl, api.t('payPixRecurringDesc'), '#00876f') +
      opt('md-pay-card', api.t('payCard') + ' (Stripe)', '', '#1E3A8A') +
      '<button type="button" id="md-ck-close" style="width:100%;min-height:42px;margin-top:2px;border:0;background:transparent;font:700 14px Manrope,sans-serif;cursor:pointer;color:#4a5470">' + esc(api.t('close')) + '</button>');
    document.getElementById('md-pay-pix').addEventListener('click', function () { start('openpix', plan, period); });
    document.getElementById('md-pay-pix-rec').addEventListener('click', function () { recurringForm(plan, period); });
    document.getElementById('md-pay-card').addEventListener('click', function () { start('stripe', plan, period); });
    document.getElementById('md-ck-close').addEventListener('click', closeModal);
  }
  // Status + cancelamento da recorrência no cartão Assinatura (área logada).
  async function loadRecurringStatus() {
    var box = document.getElementById('sub-recurring-status');
    if (!box) return;
    var me = await session();
    if (!me) return;
    try {
      var r = await fetch('/api/subscriptions/openpix');
      if (!r.ok) return;
      var d = await r.json().catch(function () { return {}; });
      var sub = d.subscription;
      if (!sub || sub.status === 'cancelled' || sub.status === 'rejected') { box.innerHTML = ''; return; }
      var api = i18n();
      var label = { active: 'recurringActive', pending_authorization: 'recurringPending', past_due: 'recurringPastDue' }[sub.status] || 'recurringPending';
      var next = sub.next_charge_at
        ? ' · ' + api.t('nextCharge') + ': ' + new Date(sub.next_charge_at).toLocaleDateString(api.lang === 'pt' ? 'pt-BR' : api.lang)
        : '';
      box.innerHTML = '<p class="sub" style="margin:0 0 8px"><b>' + esc(api.t(label)) + '</b>' + esc(next) + '</p>' +
        '<button class="btn" type="button" id="sub-rec-cancel">' + esc(api.t('cancelRecurring')) + '</button>';
      document.getElementById('sub-rec-cancel').addEventListener('click', async function () {
        if (!window.confirm(api.t('cancelRecurringConfirm'))) return;
        try {
          var cr = await fetch('/api/subscriptions/openpix/cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf || '' },
            body: '{}'
          });
          var cd = await cr.json().catch(function () { return {}; });
          if (!cr.ok) throw new Error(cd.error || ('HTTP ' + cr.status));
          box.innerHTML = '<p class="sub" style="margin:0">' + esc(api.t('recurringCancelledMsg')) + '</p>';
        } catch (err) { showError(err && err.message ? err.message : String(err)); }
      });
    } catch (e) {}
  }
  // Aviso de retorno do checkout (?checkout=success|cancelled) — nunca ativa
  // plano aqui; só informa que a confirmação vem pelo webhook.
  function returnNotice() {
    var q = new URLSearchParams(location.search).get('checkout');
    if (!q) return;
    var text = q === 'success' ? i18n().t('checkoutPending') : i18n().t('checkoutCancelled');
    var bar = document.createElement('div');
    bar.setAttribute('data-no-i18n', '');
    bar.setAttribute('role', 'status');
    bar.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:22px;z-index:70;max-width:min(560px,calc(100vw - 32px));background:#121a36;color:#fff;border-radius:14px;padding:14px 18px;box-shadow:0 16px 40px rgba(0,0,0,.3);font-family:Manrope,system-ui,sans-serif;font-size:15px';
    bar.textContent = text;
    document.body.appendChild(bar);
    setTimeout(function () { bar.remove(); }, 12000);
    history.replaceState(null, '', location.pathname + location.hash);
  }
  window.MDCheckout = { subscribe: subscribe, start: start, recurringForm: recurringForm, loadRecurringStatus: loadRecurringStatus };
  function init() { returnNotice(); loadRecurringStatus(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
