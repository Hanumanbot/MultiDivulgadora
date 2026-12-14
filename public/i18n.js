/* Multi Divulgadora / Multi Promoter — i18n + marca por região.
 *
 * Regra única de marca/idioma/moeda (ajustar SÓ aqui e no espelho do servidor):
 *  - host multipromoter.com ou www.multipromoter.com
 *      => marca "Multi Promoter", idioma padrão en, moeda USD, checkout Stripe
 *  - host multidivulgadora.com.br (e qualquer outro, ex. localhost)
 *      => marca "Multi Divulgadora", idioma padrão pt, moeda BRL
 *  - idioma en fora do domínio dos EUA também usa a marca "Multi Promoter".
 *  - seleção manual de idioma (seletor PT/EN/ES) VENCE o padrão do host e a
 *    detecção automática; fica salva em localStorage + cookie `md_lang`.
 *  - sem escolha manual: navigator.language (idioma do computador do cliente),
 *    com o cookie `md_lang_hint` (Accept-Language, gravado pelo servidor)
 *    como dica. O domínio multipromoter.com ainda pode não resolver — a regra
 *    fica pronta para quando o DNS apontar.
 */
(function () {
  'use strict';
  var SUPPORTED = ['pt', 'en', 'es'];
  var HOST_RULES = [
    { hosts: ['multipromoter.com', 'www.multipromoter.com'], brand: 'Multi Promoter', lang: 'en', currency: 'USD', provider: 'stripe' },
    { hosts: ['multidivulgadora.com.br', 'www.multidivulgadora.com.br'], brand: 'Multi Divulgadora', lang: 'pt', currency: 'BRL', provider: null }
  ];
  var DEFAULT_RULE = { brand: 'Multi Divulgadora', lang: 'pt', currency: 'BRL', provider: null };
  // Preços USD mensais PROVISÓRIOS (aguardando aprovação do Rodrigo).
  // Espelho no servidor: PLAN_PRICES_USD em server/index.js. Sem conversão
  // automática de câmbio: são valores próprios, editáveis num lugar só.
  var PLAN_PRICES_USD = { free: 0, ini: 12, pro: 19, cre: 29, emp: 59 };
  var PLAN_PRICES_BRL = { free: 0, ini: 59.90, pro: 89.90, cre: 149, emp: 300 };

  // Dicionário de textos da interface (chaves próprias, usadas via t()).
  var UI = {
    pt: {
      subscribe: 'Assinar agora', startFree: 'Começar grátis', login: 'Entrar',
      perMonth: '/mês', from: 'a partir de', mostChosen: 'Mais escolhido',
      billedAnnually: 'cobrado anualmente', talkConsultant: 'Falar com consultor',
      payPix: 'Pagar com Pix', payCard: 'Pagar com cartão', choosePayment: 'Como você quer pagar?',
      payPixOneOff: 'Pix avulso', payPixOneOffDesc: 'Paga o período uma vez, sem recorrência',
      payPixRecurring: 'Pix recorrente', payPixRecurringDesc: 'Autoriza uma vez e debita automaticamente todo período',
      pixChargedBrl: 'Cobrado em reais (BRL)',
      recurringTitle: 'Pix recorrente (Pix Automático)',
      recurringExplain: 'Você paga a primeira parcela e autoriza a recorrência no app do seu banco. Os próximos períodos debitam sozinhos; dá para cancelar quando quiser.',
      taxId: 'CPF ou CNPJ', zipCode: 'CEP', street: 'Rua', number: 'Número', neighborhood: 'Bairro',
      city: 'Cidade', state: 'UF', complement: 'Complemento (opcional)', fullName: 'Nome completo',
      email: 'E-mail', phone: 'Telefone/WhatsApp com DDD', authorizeRecurring: 'Pagar e autorizar recorrência',
      recurringWaiting: 'Leia o QR Code ou abra o link no app do seu banco para pagar a primeira parcela e autorizar a recorrência. O plano libera após a confirmação automática.',
      recurringActive: 'Pix recorrente ativo', recurringPending: 'Pix recorrente aguardando autorização',
      recurringRejected: 'Pix recorrente recusado', recurringCancelled: 'Pix recorrente cancelado',
      recurringPastDue: 'Pix recorrente com cobrança recusada', cancelRecurring: 'Cancelar Pix recorrente',
      cancelRecurringConfirm: 'Cancelar a recorrência? Os próximos débitos param; o período já pago continua valendo.',
      recurringCancelledMsg: 'Recorrência cancelada. Nenhum novo débito será feito.',
      nextCharge: 'Próxima cobrança', fillRequired: 'Preencha os campos obrigatórios.',
      checkoutNotConfigured: 'Pagamento ainda não configurado — nenhuma cobrança foi feita.',
      checkoutPending: 'Pagamento recebido pelo provedor. A confirmação do plano acontece automaticamente em instantes; se não atualizar, recarregue a página.',
      checkoutCancelled: 'Checkout cancelado — nenhuma cobrança foi feita.',
      loginToSubscribe: 'Entre ou crie sua conta para assinar.',
      pixTitle: 'Pague com Pix', pixCopy: 'Copiar código Pix', pixCopied: 'Copiado!',
      pixWaiting: 'Depois de pagar, a confirmação é automática pelo webhook — o plano libera sozinho.',
      subscription: 'Assinatura', currentPlan: 'Plano atual', periodMonthly: 'Mensal', periodAnnual: 'Anual (-20%)',
      legalNotice: '', language: 'Idioma', close: 'Fechar', processing: 'Processando...',
      groupsUpTo: 'Envio para {n} grupos', groupOne: 'Envio para 1 grupo', groupsRange: 'De 25 a 300 grupos'
    },
    en: {
      subscribe: 'Subscribe now', startFree: 'Start free', login: 'Log in',
      perMonth: '/month', from: 'from', mostChosen: 'Most popular',
      billedAnnually: 'billed annually', talkConsultant: 'Talk to sales',
      payPix: 'Pay with Pix', payCard: 'Pay by card', choosePayment: 'How would you like to pay?',
      payPixOneOff: 'One-time Pix', payPixOneOffDesc: 'Pay for the period once, no recurring debit',
      payPixRecurring: 'Recurring Pix', payPixRecurringDesc: 'Authorize once and it debits automatically each period',
      pixChargedBrl: 'Pix (charged in BRL)',
      recurringTitle: 'Recurring Pix (Pix Automático)',
      recurringExplain: 'You pay the first installment and authorize the recurrence in your Brazilian bank app. Later periods debit automatically; cancel anytime.',
      taxId: 'CPF or CNPJ (Brazilian tax ID)', zipCode: 'ZIP code (CEP)', street: 'Street', number: 'Number', neighborhood: 'Neighborhood',
      city: 'City', state: 'State (UF)', complement: 'Complement (optional)', fullName: 'Full name',
      email: 'Email', phone: 'Phone/WhatsApp with area code', authorizeRecurring: 'Pay and authorize recurrence',
      recurringWaiting: 'Scan the QR code or open the link in your Brazilian bank app to pay the first installment and authorize the recurrence. Your plan activates after automatic confirmation.',
      recurringActive: 'Recurring Pix active', recurringPending: 'Recurring Pix awaiting authorization',
      recurringRejected: 'Recurring Pix rejected', recurringCancelled: 'Recurring Pix cancelled',
      recurringPastDue: 'Recurring Pix charge rejected', cancelRecurring: 'Cancel recurring Pix',
      cancelRecurringConfirm: 'Cancel the recurrence? Future debits stop; the period already paid remains valid.',
      recurringCancelledMsg: 'Recurrence cancelled. No further debits will be made.',
      nextCharge: 'Next charge', fillRequired: 'Please fill in the required fields.',
      checkoutNotConfigured: 'Payments are not configured yet — you have not been charged.',
      checkoutPending: 'Payment received by the provider. Your plan activates automatically in a few moments; refresh if it does not update.',
      checkoutCancelled: 'Checkout cancelled — you have not been charged.',
      loginToSubscribe: 'Log in or create your account to subscribe.',
      pixTitle: 'Pay with Pix', pixCopy: 'Copy Pix code', pixCopied: 'Copied!',
      pixWaiting: 'After paying, confirmation is automatic via webhook — your plan unlocks by itself.',
      subscription: 'Subscription', currentPlan: 'Current plan', periodMonthly: 'Monthly', periodAnnual: 'Annual (-20%)',
      legalNotice: 'This legal document is currently available in Portuguese (Brazil) and the Portuguese version prevails.',
      language: 'Language', close: 'Close', processing: 'Processing...',
      groupsUpTo: 'Send to {n} groups', groupOne: 'Send to 1 group', groupsRange: '25 to 300 groups'
    },
    es: {
      subscribe: 'Suscribirse ahora', startFree: 'Empezar gratis', login: 'Entrar',
      perMonth: '/mes', from: 'desde', mostChosen: 'Más elegido',
      billedAnnually: 'cobrado anualmente', talkConsultant: 'Hablar con un asesor',
      payPix: 'Pagar con Pix', payCard: 'Pagar con tarjeta', choosePayment: '¿Cómo quieres pagar?',
      payPixOneOff: 'Pix único', payPixOneOffDesc: 'Paga el período una vez, sin recurrencia',
      payPixRecurring: 'Pix recurrente', payPixRecurringDesc: 'Autoriza una vez y debita automáticamente cada período',
      pixChargedBrl: 'Pix (cobrado en BRL)',
      recurringTitle: 'Pix recurrente (Pix Automático)',
      recurringExplain: 'Pagas la primera cuota y autorizas la recurrencia en la app de tu banco brasileño. Los próximos períodos debitan solos; cancela cuando quieras.',
      taxId: 'CPF o CNPJ', zipCode: 'CEP', street: 'Calle', number: 'Número', neighborhood: 'Barrio',
      city: 'Ciudad', state: 'UF', complement: 'Complemento (opcional)', fullName: 'Nombre completo',
      email: 'Correo', phone: 'Teléfono/WhatsApp con código de área', authorizeRecurring: 'Pagar y autorizar recurrencia',
      recurringWaiting: 'Lee el código QR o abre el enlace en la app de tu banco brasileño para pagar la primera cuota y autorizar la recurrencia. Tu plan se activa tras la confirmación automática.',
      recurringActive: 'Pix recurrente activo', recurringPending: 'Pix recurrente esperando autorización',
      recurringRejected: 'Pix recurrente rechazado', recurringCancelled: 'Pix recurrente cancelado',
      recurringPastDue: 'Pix recurrente con cargo rechazado', cancelRecurring: 'Cancelar Pix recurrente',
      cancelRecurringConfirm: '¿Cancelar la recurrencia? Los próximos débitos se detienen; el período ya pagado sigue válido.',
      recurringCancelledMsg: 'Recurrencia cancelada. No se harán nuevos débitos.',
      nextCharge: 'Próximo cargo', fillRequired: 'Completa los campos obligatorios.',
      checkoutNotConfigured: 'El pago aún no está configurado — no se hizo ningún cargo.',
      checkoutPending: 'Pago recibido por el proveedor. Tu plan se activa automáticamente en unos instantes; recarga si no se actualiza.',
      checkoutCancelled: 'Pago cancelado — no se hizo ningún cargo.',
      loginToSubscribe: 'Entra o crea tu cuenta para suscribirte.',
      pixTitle: 'Paga con Pix', pixCopy: 'Copiar código Pix', pixCopied: '¡Copiado!',
      pixWaiting: 'Después de pagar, la confirmación es automática por webhook — tu plan se libera solo.',
      subscription: 'Suscripción', currentPlan: 'Plan actual', periodMonthly: 'Mensual', periodAnnual: 'Anual (-20%)',
      legalNotice: 'Este documento legal está disponible por ahora en portugués (Brasil) y esa versión prevalece.',
      language: 'Idioma', close: 'Cerrar', processing: 'Procesando...',
      groupsUpTo: 'Envío a {n} grupos', groupOne: 'Envío a 1 grupo', groupsRange: 'De 25 a 300 grupos'
    }
  };

  // Tradução de textos existentes nas páginas (chave = texto pt exato).
  // O motor troca nós de texto idênticos; textos dinâmicos são reprocessados
  // via MutationObserver. Para traduzir algo novo, adicione a linha aqui.
  var TEXT = {
    en: {
      'Para quem é': 'Who it is for', 'Como funciona': 'How it works', 'Multipoderes': 'Superpowers',
      'Link de pagamento IA': 'AI payment link', 'Preços': 'Pricing', 'Assinar agora': 'Subscribe now',
      'Entrar': 'Log in', 'Começar grátis': 'Start free', 'Recursos': 'Features', 'Contato': 'Contact',
      'Legal': 'Legal', 'Política de privacidade': 'Privacy policy', 'Termos de uso': 'Terms of use',
      'Todos os direitos reservados.': 'All rights reserved.',
      'Venda e divulgue no WhatsApp no piloto automático, com inteligência artificial': 'Sell and promote on WhatsApp on autopilot, with artificial intelligence',
      'Acesso imediato': 'Instant access', 'Cancele quando quiser': 'Cancel anytime', 'Suporte humano no WhatsApp': 'Human support on WhatsApp',
      'Divulgar à mão toma o seu dia e rende pouco': 'Promoting by hand eats your day and earns little',
      'Para quem vende como afiliado e para quem tem a própria loja': 'For affiliate sellers and for shop owners',
      'Você configura uma vez. A plataforma trabalha o dia inteiro.': 'Set it up once. The platform works all day.',
      'Multipoderes para quem vende no WhatsApp': 'Superpowers for WhatsApp sellers',
      'Novo em todos os planos': 'New on every plan', 'Novo': 'New',
      'Gere pagamento por PIX, Link de Pagamento ou Boleto em até 21x por IA': 'Generate Pix, payment-link or boleto charges in up to 21 installments with AI',
      'Marketplaces integrados': 'Integrated marketplaces', 'Tudo o que vem na plataforma': 'Everything included in the platform',
      'Planos': 'Plans', 'Todos com link de pagamento IA e 7 dias de garantia. No anual, economize 20%.': 'All plans include the AI payment link and a 7-day guarantee. Save 20% on annual billing.',
      'Perguntas frequentes': 'Frequently asked questions', 'Comece grátis hoje': 'Start free today',
      'Crie sua conta e teste o plano Free sem cartão de crédito. Quando quiser crescer, é só trocar de plano.': 'Create your account and try the Free plan with no credit card. Upgrade whenever you are ready to grow.',
      'Criar conta grátis': 'Create free account', 'Já tem conta?': 'Already have an account?',
      'Nome completo': 'Full name', 'Senha': 'Password', 'E-mail': 'Email',
      'Mínimo de 8 caracteres': 'At least 8 characters',
      'Seg a sex, 9h às 18h': 'Mon to Fri, 9am to 6pm (BRT)',
      'Entrar com o Google': 'Continue with Google', 'Criar conta': 'Create account',
      'Entre com e-mail e senha, ou crie sua conta grátis.': 'Log in with email and password, or create your free account.',
      '← Voltar para a página inicial': '← Back to the home page',
      'Você recebe': 'You get', 'tudo pronto': 'everything ready', '. Seu trabalho é divulgar o link.': '. Your job is to share the link.',
      'Criar minha conta grátis': 'Create my free account', 'Como funciona': 'How it works',
      'Comissão e acumulado, sem mistério': 'Commission and balance, no mystery',
      'Pronto para divulgar?': 'Ready to promote?', 'Começar agora': 'Start now', 'Página inicial': 'Home page',
      'Crie sua conta e fale com o lojista para entrar no programa de afiliados dele.': 'Create your account and talk to the shop owner to join their affiliate program.',
      // Área logada: navegação, títulos e indicadores
      'Menu': 'Menu', 'Visão geral': 'Overview', 'Afiliados': 'Affiliates', 'Banco de anúncios': 'Ad catalog',
      'Registrar venda': 'Record sale', 'Sair da conta': 'Log out', 'Sair': 'Log out',
      'O resumo da sua operação de divulgação.': 'A summary of your promotion operation.',
      'Conexões, grupos e a fila de postagens.': 'Connections, groups and the post queue.',
      'Vendas por afiliado': 'Sales by affiliate', 'Quem mais vendeu até agora, pelo total registrado.': 'Top sellers so far, by recorded total.',
      'Plano': 'Plan', 'Grupos de WhatsApp': 'WhatsApp groups', 'Afiliados ativos': 'Active affiliates',
      'Anúncios': 'Ads', 'Posts na fila': 'Queued posts', 'Total vendido': 'Total sold', 'Comissão a receber': 'Commission receivable',
      'Conexões (números)': 'Connections (numbers)', 'O número que vai divulgar nos grupos.': 'The number that will post to your groups.',
      'Grupos': 'Groups', 'Onde as ofertas vão ser divulgadas.': 'Where offers will be promoted.',
      'Fila de postagens': 'Post queue', 'Posts agendados para os grupos, na ordem de envio.': 'Posts scheduled for your groups, in sending order.',
      'Ofertas que os afiliados divulgam. Cole o link do marketplace.': 'Offers your affiliates promote. Paste the marketplace link.',
      'Registrar venda de afiliado': 'Record an affiliate sale',
      'Afiliado': 'Affiliate', 'Grupo': 'Group', 'Comissão': 'Commission', 'Vendas': 'Sales',
      'Acumulado': 'Accumulated', 'A receber': 'Receivable', 'Carregando...': 'Loading...',
      'Assinatura': 'Subscription', 'Plano atual': 'Current plan', 'Mensal': 'Monthly', 'Anual (-20%)': 'Annual (-20%)',
      'Pagar com Pix': 'Pay with Pix', 'Pagar com cartão': 'Pay by card'
    },
    es: {
      'Para quem é': 'Para quién es', 'Como funciona': 'Cómo funciona', 'Multipoderes': 'Superpoderes',
      'Link de pagamento IA': 'Link de pago con IA', 'Preços': 'Precios', 'Assinar agora': 'Suscribirse ahora',
      'Entrar': 'Entrar', 'Começar grátis': 'Empezar gratis', 'Recursos': 'Funciones', 'Contato': 'Contacto',
      'Legal': 'Legal', 'Política de privacidade': 'Política de privacidad', 'Termos de uso': 'Términos de uso',
      'Todos os direitos reservados.': 'Todos los derechos reservados.',
      'Venda e divulgue no WhatsApp no piloto automático, com inteligência artificial': 'Vende y promociona en WhatsApp en piloto automático, con inteligencia artificial',
      'Acesso imediato': 'Acceso inmediato', 'Cancele quando quiser': 'Cancela cuando quieras', 'Suporte humano no WhatsApp': 'Soporte humano en WhatsApp',
      'Divulgar à mão toma o seu dia e rende pouco': 'Promocionar a mano consume tu día y rinde poco',
      'Para quem vende como afiliado e para quem tem a própria loja': 'Para afiliados y para dueños de tienda',
      'Você configura uma vez. A plataforma trabalha o dia inteiro.': 'Configuras una vez. La plataforma trabaja todo el día.',
      'Multipoderes para quem vende no WhatsApp': 'Superpoderes para vendedores de WhatsApp',
      'Novo em todos os planos': 'Nuevo en todos los planes', 'Novo': 'Nuevo',
      'Marketplaces integrados': 'Marketplaces integrados', 'Tudo o que vem na plataforma': 'Todo lo que incluye la plataforma',
      'Planos': 'Planes', 'Todos com link de pagamento IA e 7 dias de garantia. No anual, economize 20%.': 'Todos incluyen link de pago con IA y 7 días de garantía. Ahorra 20% en el plan anual.',
      'Perguntas frequentes': 'Preguntas frecuentes', 'Comece grátis hoje': 'Empieza gratis hoy',
      'Criar conta grátis': 'Crear cuenta gratis', 'Já tem conta?': '¿Ya tienes cuenta?',
      'Nome completo': 'Nombre completo', 'Senha': 'Contraseña', 'E-mail': 'Correo',
      'Mínimo de 8 caracteres': 'Mínimo de 8 caracteres',
      'Entrar com o Google': 'Continuar con Google', 'Criar conta': 'Crear cuenta',
      'Entre com e-mail e senha, ou crie sua conta grátis.': 'Entra con correo y contraseña, o crea tu cuenta gratis.',
      '← Voltar para a página inicial': '← Volver a la página inicial',
      'Criar minha conta grátis': 'Crear mi cuenta gratis',
      'Comissão e acumulado, sem mistério': 'Comisión y acumulado, sin misterio',
      'Pronto para divulgar?': '¿Listo para promocionar?', 'Começar agora': 'Empezar ahora', 'Página inicial': 'Página inicial',
      'Menu': 'Menú', 'Visão geral': 'Resumen', 'Afiliados': 'Afiliados', 'Banco de anúncios': 'Banco de anuncios',
      'Registrar venda': 'Registrar venta', 'Sair da conta': 'Salir', 'Sair': 'Salir',
      'O resumo da sua operação de divulgação.': 'El resumen de tu operación de promoción.',
      'Conexões, grupos e a fila de postagens.': 'Conexiones, grupos y la cola de publicaciones.',
      'Vendas por afiliado': 'Ventas por afiliado', 'Plano': 'Plan', 'Grupos de WhatsApp': 'Grupos de WhatsApp',
      'Afiliados ativos': 'Afiliados activos', 'Anúncios': 'Anuncios', 'Posts na fila': 'Publicaciones en cola',
      'Total vendido': 'Total vendido', 'Comissão a receber': 'Comisión por recibir',
      'Grupos': 'Grupos', 'Fila de postagens': 'Cola de publicaciones',
      'Registrar venda de afiliado': 'Registrar venta de afiliado',
      'Afiliado': 'Afiliado', 'Grupo': 'Grupo', 'Comissão': 'Comisión', 'Vendas': 'Ventas',
      'Acumulado': 'Acumulado', 'A receber': 'Por recibir', 'Carregando...': 'Cargando...',
      'Assinatura': 'Suscripción', 'Plano atual': 'Plan actual', 'Mensal': 'Mensual', 'Anual (-20%)': 'Anual (-20%)',
      'Pagar com Pix': 'Pagar con Pix', 'Pagar com cartão': 'Pagar con tarjeta'
    }
  };

  function normalize(v) {
    var s = String(v || '').toLowerCase().replace('_', '-');
    if (s.indexOf('pt') === 0) return 'pt';
    if (s.indexOf('en') === 0) return 'en';
    if (s.indexOf('es') === 0) return 'es';
    return null;
  }
  function cookie(name) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : null;
  }
  function hostRule() {
    var h = String(location.hostname || '').toLowerCase();
    for (var i = 0; i < HOST_RULES.length; i++) {
      if (HOST_RULES[i].hosts.indexOf(h) >= 0) return HOST_RULES[i];
    }
    return DEFAULT_RULE;
  }
  function manualLang() {
    try { return normalize(localStorage.getItem('md_lang')) || normalize(cookie('md_lang')); }
    catch (e) { return normalize(cookie('md_lang')); }
  }
  function detectLang() {
    return manualLang()
      || normalize(navigator.language)
      || normalize((navigator.languages || [])[0])
      || normalize(cookie('md_lang_hint'))
      || hostRule().lang
      || 'pt';
  }

  var rule = hostRule();
  var state = { lang: detectLang(), rule: rule };
  function brand() {
    if (rule.brand === 'Multi Promoter') return 'Multi Promoter';
    return state.lang === 'en' ? 'Multi Promoter' : 'Multi Divulgadora';
  }
  function currency() {
    if (rule.currency === 'USD') return 'USD';
    return state.lang === 'pt' ? 'BRL' : 'USD';
  }
  function t(key, vars) {
    var s = (UI[state.lang] && UI[state.lang][key]) || UI.pt[key] || key;
    if (vars) Object.keys(vars).forEach(function (k) { s = s.split('{' + k + '}').join(String(vars[k])); });
    return s;
  }
  function locale() { return state.lang === 'pt' ? 'pt-BR' : (state.lang === 'es' ? 'es' : 'en-US'); }
  function formatMoney(value, cur) {
    try { return Number(value || 0).toLocaleString(locale(), { style: 'currency', currency: cur || currency() }); }
    catch (e) { return (cur || currency()) + ' ' + Number(value || 0).toFixed(2); }
  }
  function planPrice(planId, period) {
    var table = currency() === 'USD' ? PLAN_PRICES_USD : PLAN_PRICES_BRL;
    var monthly = table[planId] || 0;
    return period === 'annual' || period === 'a' ? Math.round(monthly * 0.8 * 100) / 100 : monthly;
  }

  function translateTextNode(node) {
    if (!node.nodeValue || !node.nodeValue.trim()) return;
    var parent = node.parentElement;
    if (!parent || /^(SCRIPT|STYLE|TEXTAREA)$/.test(parent.tagName)) return;
    if (parent.closest && parent.closest('[data-no-i18n]')) return;
    var raw = node.nodeValue;
    var trimmed = raw.trim();
    var dict = TEXT[state.lang] || {};
    var out = dict[trimmed];
    if (!out && brand() === 'Multi Promoter' && trimmed.indexOf('Multi Divulgadora') >= 0) {
      out = trimmed.split('Multi Divulgadora').join('Multi Promoter');
    }
    if (out && out !== trimmed) node.nodeValue = raw.replace(trimmed, out);
  }
  function apply(root) {
    document.documentElement.lang = state.lang === 'pt' ? 'pt-BR' : state.lang;
    if (document.title && brand() === 'Multi Promoter') {
      document.title = document.title.split('Multi Divulgadora').join('Multi Promoter');
    }
    var scope = root && root.querySelectorAll ? root : document;
    var walker = document.createTreeWalker(scope === document ? document.body : scope, NodeFilter.SHOW_TEXT);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(translateTextNode);
    scope.querySelectorAll('[placeholder]').forEach(function (el) {
      var dict = TEXT[state.lang] || {};
      if (dict[el.getAttribute('placeholder')]) el.setAttribute('placeholder', dict[el.getAttribute('placeholder')]);
    });
    scope.querySelectorAll('[aria-label]').forEach(function (el) {
      var v = el.getAttribute('aria-label');
      if (brand() === 'Multi Promoter' && v && v.indexOf('Multi Divulgadora') >= 0) {
        el.setAttribute('aria-label', v.split('Multi Divulgadora').join('Multi Promoter'));
      }
    });
    document.querySelectorAll('[data-lang-btn]').forEach(function (b) {
      var on = b.getAttribute('data-lang-btn') === state.lang;
      b.setAttribute('aria-pressed', String(on));
      b.style.opacity = on ? '1' : '.55';
      b.style.fontWeight = on ? '800' : '600';
    });
    var notice = document.querySelector('[data-legal-notice]');
    if (notice) {
      var txt = t('legalNotice');
      notice.textContent = txt;
      notice.style.display = txt ? '' : 'none';
    }
  }

  function selectorHtml() {
    return '<span class="md-lang-selector" role="group" aria-label="' + t('language') + '" data-no-i18n ' +
      'style="display:inline-flex;gap:2px;align-items:center;border:1px solid rgba(128,140,170,.45);border-radius:999px;padding:3px 6px;font-size:13px;line-height:1">' +
      SUPPORTED.map(function (l) {
        return '<button type="button" data-lang-btn="' + l + '" aria-pressed="false" ' +
          'style="border:0;background:transparent;cursor:pointer;padding:4px 7px;border-radius:999px;color:inherit;font:inherit">' +
          l.toUpperCase() + '</button>';
      }).join('') + '</span>';
  }
  function mountSelector() {
    var slots = document.querySelectorAll('[data-lang-selector]');
    if (slots.length) {
      slots.forEach(function (slot) { if (!slot.querySelector('.md-lang-selector')) slot.innerHTML = selectorHtml(); });
    } else if (!document.querySelector('.md-lang-selector')) {
      var wrap = document.createElement('div');
      wrap.setAttribute('data-no-i18n', '');
      wrap.style.cssText = 'position:fixed;top:14px;right:14px;z-index:60;background:rgba(255,255,255,.92);border-radius:999px;box-shadow:0 4px 16px rgba(0,0,0,.14)';
      wrap.innerHTML = selectorHtml();
      document.body.appendChild(wrap);
    }
    document.querySelectorAll('[data-lang-btn]').forEach(function (b) {
      b.addEventListener('click', function () { setLang(b.getAttribute('data-lang-btn')); });
    });
  }
  function setLang(lang) {
    var next = normalize(lang);
    if (!next || SUPPORTED.indexOf(next) < 0) return;
    try { localStorage.setItem('md_lang', next); } catch (e) {}
    document.cookie = 'md_lang=' + next + '; Path=/; Max-Age=' + (365 * 24 * 60 * 60) + '; SameSite=Lax';
    if (next === state.lang) { apply(); return; }
    state.lang = next;
    // Recarrega para re-renderizar conteúdo dinâmico (planos, dashboard) já no
    // idioma novo, sem estados misturados. A escolha manual já está salva.
    location.reload();
  }

  var observer = null;
  function observe() {
    if (!window.MutationObserver || observer) return;
    var timer = null;
    observer = new MutationObserver(function () {
      clearTimeout(timer);
      timer = setTimeout(function () { apply(); }, 60);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
  function init() {
    mountSelector();
    apply();
    observe();
    document.dispatchEvent(new CustomEvent('md:lang', { detail: api }));
  }

  var api = {
    get lang() { return state.lang; },
    get brand() { return brand(); },
    get currency() { return currency(); },
    get hostRule() { return rule; },
    t: t, setLang: setLang, apply: apply, formatMoney: formatMoney,
    planPrice: planPrice, PLAN_PRICES_USD: PLAN_PRICES_USD, PLAN_PRICES_BRL: PLAN_PRICES_BRL
  };
  window.MDI18N = api;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
