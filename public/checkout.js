/* Checkout de assinatura — Stripe (cartão/EUA) e OpenPix/Woovi (Pix/Brasil).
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
    back.innerHTML = '<div role="dialog" aria-modal="true" style="background:#fff;color:#121a36;border-radius:18px;max-width:420px;width:100%;padding:26px;box-shadow:0 24px 60px rgba(0,0,0,.3);font-family:Manrope,system-ui,sans-serif">' + html + '</div>';
    back.addEventListener('click', function (e) { if (e.target === back) closeModal(); });
    document.body.appendChild(back);
    return back;
  }
  function closeModal() {
    var m = document.getElementById('md-checkout-modal');
    if (m) m.remove();
  }
  function showError(text) {
    modal('<h3 style="margin:0 0 10px;font-family:Poppins,Manrope,sans-serif;color:#1E3A8A">' + esc(i18n().t('subscription')) + '</h3>' +
      '<p style="margin:0 0 18px">' + esc(text) + '</p>' +
      '<button type="button" id="md-ck-close" style="width:100%;min-height:46px;border:0;border-radius:12px;background:#FFAD00;font:800 15px Manrope,sans-serif;cursor:pointer">' + esc(i18n().t('close')) + '</button>');
    document.getElementById('md-ck-close').addEventListener('click', closeModal);
  }
  async function postCheckout(provider, plan, period) {
    var r = await fetch('/api/checkout/' + provider, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf || '' },
      body: JSON.stringify({ plan: plan, billing_period: period, lang: i18n().lang })
    });
    var d = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
    return d;
  }
  async function start(provider, plan, period) {
    var me = await session();
    if (!me) { location.href = '/login.html?cadastro=1&plan=' + encodeURIComponent(plan); return; }
    modal('<p style="margin:0;text-align:center;font-weight:700">' + esc(i18n().t('processing')) + '</p>');
    try {
      var d = await postCheckout(provider, plan, period);
      if (provider === 'stripe') {
        if (!d.url) throw new Error(i18n().t('checkoutNotConfigured'));
        location.href = d.url;
        return;
      }
      // OpenPix: exibe QR + copia-e-cola; ativação só pelo webhook.
      var qr = d.qr_code_image ? '<img alt="QR Code Pix" src="' + esc(d.qr_code_image) + '" style="width:220px;height:220px;display:block;margin:0 auto 14px">' : '';
      var link = d.payment_link_url ? '<p style="text-align:center;margin:0 0 12px"><a href="' + esc(d.payment_link_url) + '" target="_blank" rel="noopener">' + esc(d.payment_link_url) + '</a></p>' : '';
      modal('<h3 style="margin:0 0 12px;text-align:center;font-family:Poppins,Manrope,sans-serif;color:#1E3A8A">' + esc(i18n().t('pixTitle')) + '</h3>' + qr + link +
        (d.br_code ? '<textarea readonly id="md-pix-code" style="width:100%;min-height:74px;border:1px solid #c9d3ee;border-radius:10px;padding:10px;font-size:12px">' + esc(d.br_code) + '</textarea>' +
          '<button type="button" id="md-pix-copy" style="width:100%;min-height:46px;margin-top:10px;border:0;border-radius:12px;background:#FFAD00;font:800 15px Manrope,sans-serif;cursor:pointer">' + esc(i18n().t('pixCopy')) + '</button>' : '') +
        '<p style="margin:14px 0 0;color:#4a5470;font-size:14px">' + esc(i18n().t('pixWaiting')) + '</p>' +
        '<button type="button" id="md-ck-close" style="width:100%;min-height:44px;margin-top:14px;border:1px solid #c9d3ee;border-radius:12px;background:#fff;font:700 15px Manrope,sans-serif;cursor:pointer">' + esc(i18n().t('close')) + '</button>');
      var copyBtn = document.getElementById('md-pix-copy');
      if (copyBtn) copyBtn.addEventListener('click', async function () {
        try { await navigator.clipboard.writeText(d.br_code); copyBtn.textContent = i18n().t('pixCopied'); } catch (e) {}
      });
      document.getElementById('md-ck-close').addEventListener('click', closeModal);
    } catch (err) {
      showError(err && err.message ? err.message : String(err));
    }
  }
  // plan: ini|pro|cre|emp; period: monthly|annual.
  // en/USD ou host multipromoter.com => Stripe direto. pt/BRL => escolha Pix ou cartão.
  function subscribe(plan, period) {
    period = period === 'annual' || period === 'a' ? 'annual' : 'monthly';
    if (plan === 'free') { location.href = '/login.html?cadastro=1'; return; }
    var api = i18n();
    if (api.currency === 'USD' || api.lang !== 'pt') { start('stripe', plan, period); return; }
    modal('<h3 style="margin:0 0 16px;font-family:Poppins,Manrope,sans-serif;color:#1E3A8A">' + esc(api.t('choosePayment')) + '</h3>' +
      '<button type="button" id="md-pay-pix" style="width:100%;min-height:50px;border:0;border-radius:12px;background:#00b894;color:#fff;font:800 16px Manrope,sans-serif;cursor:pointer;margin-bottom:10px">' + esc(api.t('payPix')) + ' (OpenPix)</button>' +
      '<button type="button" id="md-pay-card" style="width:100%;min-height:50px;border:0;border-radius:12px;background:#1E3A8A;color:#fff;font:800 16px Manrope,sans-serif;cursor:pointer">' + esc(api.t('payCard')) + ' (Stripe)</button>' +
      '<button type="button" id="md-ck-close" style="width:100%;min-height:42px;margin-top:12px;border:0;background:transparent;font:700 14px Manrope,sans-serif;cursor:pointer;color:#4a5470">' + esc(api.t('close')) + '</button>');
    document.getElementById('md-pay-pix').addEventListener('click', function () { start('openpix', plan, period); });
    document.getElementById('md-pay-card').addEventListener('click', function () { start('stripe', plan, period); });
    document.getElementById('md-ck-close').addEventListener('click', closeModal);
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
  window.MDCheckout = { subscribe: subscribe, start: start };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', returnNotice);
  else returnNotice();
})();
