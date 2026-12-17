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
      groupsUpTo: 'Envio para {n} grupos', groupOne: 'Envio para 1 grupo', groupsRange: 'De 25 a 300 grupos',
      waConnected: 'Conectado', waConnecting: 'Conectando...', waDisconnected: 'Desconectado',
      waAwaitingProvider: 'Aguardando provedor', waConnError: 'Erro na conexão',
      waConnect: 'Conectar', waDisconnect: 'Desconectar', waSyncGroups: 'Sincronizar grupos',
      waSyncing: 'Sincronizando...', waDelete: 'Excluir',
      waWarning: 'Aviso:',
      waProviderOff: 'o provedor de WhatsApp ainda não está conectado nesta conta. Você já pode cadastrar conexões e grupos e deixar posts agendados, mas nada é enviado até o provedor ser ligado — os posts ficam guardados na fila.',
      waBanWarning: 'Disparo em massa pode banir o número no WhatsApp. Use um número dedicado para divulgação, respeite os intervalos entre envios e evite mensagens para quem não pediu.',
      waQrTitle: 'Conectar WhatsApp',
      waQrSub: 'No celular, abra o WhatsApp em Aparelhos conectados e escaneie o código.',
      waQrGenerating: 'Gerando QR Code...', waQrWaiting: 'Aguardando a leitura do código...',
      waConnectedMsg: 'Número conectado! Sincronize os grupos para começar a divulgar.',
      waDisconnectedMsg: 'Número desconectado.',
      waDisconnectConfirm: 'Desconectar este número? Os posts da fila param de ser enviados por ele.',
      waDeleteConnConfirm: 'Excluir esta conexão? Os grupos dela ficam sem conexão.',
      waConnDeleted: 'Conexão excluída.',
      waConnCreated: 'Conexão cadastrada. Toque em Conectar e escaneie o QR Code com o WhatsApp do número.',
      waSyncResult: 'Grupos sincronizados: {imported} novos, {updated} atualizados, {skipped} fora do limite do plano.',
      waSyncStarted: 'Sincronizando grupos em segundo plano — pode levar alguns minutos na primeira vez. A lista atualiza sozinha.',
      waNoConnTitle: 'Nenhuma conexão ainda',
      waNoConnText: 'Cadastre o primeiro número de WhatsApp no formulário abaixo e conecte pelo QR Code.',
      waNoConnOption: 'Sem conexão por enquanto',
      waQueuedMsg: 'Post agendado. Ele é enviado no horário, pelo número conectado ao grupo.',
      waQueueEmptyTitle: 'Fila vazia',
      waQueueEmptyText: 'Agende o primeiro post abaixo; ele sai no horário pelo número conectado.',
      aiConfigured: "IA conectada. Posts e respostas usam a sua chave (custo no seu provedor).",
      aiNotConfigured: "Nenhuma IA conectada: posts usam o modelo local (não é IA) e respostas automáticas ficam desligadas.",
      aiPosts: "Posts com IA",
      aiReplies: "Respostas automáticas",
      aiModeration: "Moderação",
      aiInstructions: "Tom / instruções",
      aiForbidden: "Palavras proibidas (separadas por vírgula)",
      aiModAction: "Ação de moderação",
      aiActionFlag: "Só sinalizar (padrão seguro)",
      aiActionDelete: "Apagar mensagem para todos",
      aiActionRemove: "Remover participante (cuidado)",
      aiCooldown: "Minutos entre respostas",
      aiSaveGroup: "Salvar grupo",
      aiSave: "Salvar",
      aiNoGroups: "Nenhum grupo ainda. Sincronize os grupos na seção WhatsApp.",
      aiDailyLimitTitle: "Teto diário de respostas por número",
      aiNoOffers: "Cadastre um anúncio ou produto primeiro",
      aiNoPostGroups: "Nenhum grupo com posts de IA ligados. Ligue na configuração acima.",
      aiNoActivity: "Sem atividade ainda",
      aiNoActivityText: "Ligue respostas ou moderação em um grupo para começar.",
      aiNoModerations: "Nenhuma moderação ainda",
      aiConnSaved: "Conexão de IA salva. A chave fica cifrada e nunca é mostrada.",
      aiPickGroup: "Escolha ao menos um grupo.",
      aiPreviewReady: "Prévia gerada. Revise cada texto e confirme o agendamento.",
      aiSchedule: "Confirmar e agendar",
      aiScheduled: "Posts agendados: {n}. Eles saem pela fila no horário escolhido.",
      aiRemoveConfirm: "Remover participante é a ação mais forte e pode gerar atrito no grupo. Confirmar?",
      aiGroupSaved: "Configuração do grupo salva.",
      aiLimitSaved: "Teto diário salvo.",
      navReceiving: "Recebimentos",
      aiVisionModel: "Modelo de visão (foto → anúncio; vazio = modelo acima)",
      aiVideoProvider: "Provedor de vídeo (foto → vídeo)",
      aiVideoModel: "Modelo de vídeo",
      aiVideoBase: "Base URL do vídeo (opcional)",
      aiVideoKey: "Chave de vídeo (cifrada; vazio = usa a chave de IA)",
      photoTitle: "Criar anúncio de foto",
      photoSub: "Envie a foto do produto: sua IA monta o anúncio, você revisa, escolhe imagem com máscara, vídeo ou os dois, e já gera o link de pagamento.",
      photoCost: "A análise da foto e o vídeo usam a sua IA (BYOK): o custo de cada geração cai na sua chave, no seu provedor. A imagem com máscara é gerada aqui, sem custo de IA.",
      photoFile: "Foto do produto (JPEG, PNG ou WebP, até 8 MB)",
      photoAnalyze: "Analisar com minha IA",
      photoFieldTitle: "Título",
      photoPrice: "Preço (R$)",
      photoCategory: "Categoria / nicho",
      photoDesc: "Descrição de venda",
      photoPostText: "Texto do post para os grupos",
      photoCreativeTitle: "Criativo",
      photoChoiceImage: "Imagem com máscara",
      photoChoiceVideo: "Vídeo",
      photoChoiceBoth: "Os dois",
      photoStyle: "Máscara",
      photoCta: "Chamada na máscara",
      photoSquare: "Quadrado 1080×1080",
      photoStory: "Story 1080×1920",
      photoMotion: "Prompt de movimento do vídeo (editável)",
      photoDuration: "Duração do vídeo",
      photoAspect: "Formato do vídeo",
      photoVideoNote: "O vídeo é gerado pelo seu provedor de vídeo (BYOK) e pode levar minutos. Sem provedor de vídeo conectado, a imagem continua funcionando e o vídeo mostra o erro aqui.",
      photoCreateProduct: "Também cadastrar como produto da loja",
      photoPayLink: "Gerar link de pagamento Pix (split para minha subconta)",
      photoGroupNumber: "Nº do grupo do afiliado (opcional)",
      photoSplitNote: "O recebimento é processado pela Multi (conta Woovi da plataforma) com split: a sua parte cai na sua subconta, descontada a taxa da plataforma do seu plano. Você não precisa de conta Woovi própria. Cadastre sua chave Pix em Recebimentos.",
      photoSave: "Salvar anúncio",
      photoTooBig: "Foto muito grande: o limite é 8 MB.",
      photoPickFirst: "Escolha a foto do produto primeiro.",
      photoAnalyzed: "Anúncio gerado pela sua IA. Revise os campos antes de salvar.",
      photoTitleRequired: "Informe o título do anúncio (ou analise a foto com a IA).",
      photoMediaPhoto: "Foto",
      photoMediaSquare: "Criativo quadrado",
      photoMediaStory: "Criativo story",
      photoMediaVideo: "Vídeo",
      photoVideoGenerating: "Gerando vídeo no seu provedor... pode levar minutos.",
      photoMediaError: "Falhou ao gerar.",
      photoDownload: "Baixar",
      photoSaved: "Anúncio salvo:",
      photoPayLinkReady: "Link de pagamento:",
      photoShareTitle: "Divulgar nos grupos",
      photoShareGroups: "Grupos",
      photoShareMedia: "Mídia do post",
      photoShareWhen: "Data e hora",
      photoShareText: "Texto (o link de pagamento entra no fim)",
      photoShareGo: "Agendar nos grupos",
      photoShareNoMedia: "Sem mídia (só texto)",
      photoNoGroups: "Nenhum grupo ainda. Sincronize os grupos na seção WhatsApp.",
      photoSavedWithErrors: "Anúncio salvo, com avisos abaixo (imagem/vídeo/pagamento).",
      photoSavedOk: "Anúncio salvo com criativo pronto para divulgar.",
      photoShared: "Post agendado em {n} grupo(s), com a mídia e o link de pagamento.",
      photoMediaBtn: "Mídia / divulgar",
      photoPayBtn: "Link Pix",
      recvTitle: "Recebimentos",
      recvSub: "Vendas dos seus produtos com link de pagamento Pix.",
      recvTerms: "O recebimento é processado pela Multi (conta Woovi da plataforma) com split para a sua subconta: de cada venda, a taxa da plataforma do seu plano fica com a Multi e o restante fica reservado na sua subconta até você sacar para a sua chave Pix, com a taxa de saque mostrada antes de confirmar. Você não precisa de conta Woovi própria.",
      recvBalance: "Saldo na subconta",
      recvFee: "Taxa da plataforma",
      recvFeeSub: "sobre cada venda",
      recvWithdrawFee: "Taxa de saque",
      recvWithdrawFeeSub: "por saque",
      recvSold: "Total vendido",
      recvBalanceWoovi: "saldo confirmado na Woovi",
      recvBalanceLocal: "estimativa local (vendas menos saques)",
      recvSoldSub: "{n} venda(s) · sua parte {v}",
      recvPixTitle: "Sua chave Pix (subconta e saque)",
      recvPixKey: "Chave Pix",
      recvPixType: "Tipo",
      recvSavePix: "Salvar chave e criar subconta",
      recvWithdrawTitle: "Sacar para minha chave Pix",
      recvAmount: "Valor (R$, vazio = saldo todo)",
      recvWithdraw: "Sacar",
      recvSalesTitle: "Vendas recebidas",
      recvWithdrawalsTitle: "Saques",
      recvColProduct: "Produto",
      recvColGross: "Valor",
      recvColFee: "Taxa Multi",
      recvColSeller: "Sua parte",
      recvColWhen: "Quando",
      recvColAmount: "Valor",
      recvColWithdrawFee: "Taxa",
      recvColNet: "Recebido",
      recvGroup: "grupo {n}",
      recvNotConfigured: "A OpenPix/Woovi da plataforma ainda não está configurada: cadastre sua chave Pix e a subconta é criada quando ela for ligada.",
      recvActive: "Subconta ativa na conta Woovi da Multi, na chave Pix {k}.",
      recvError: "A subconta não foi criada ainda — salve a chave de novo para tentar.",
      recvPending: "Cadastre sua chave Pix para criar sua subconta e gerar links de pagamento.",
      recvNoSales: "Nenhuma venda ainda",
      recvNoSalesText: "Quando um cliente pagar um link de produto, a venda aparece aqui e o saldo entra na subconta.",
      recvNoWithdrawals: "Nenhum saque ainda",
      recvNoWithdrawalsText: "O saldo da subconta fica reservado até você sacar.",
      recvWRequested: "Solicitado",
      recvWFeeDebited: "Taxa debitada, saque pendente",
      recvWSent: "Enviado",
      recvWFailed: "Falhou",
      recvRetry: "Tentar de novo",
      recvPreview: "Saque de {a}: taxa de {f}, você recebe {n} na sua chave Pix.",
      recvPreviewEmpty: "Taxa de saque de {f} por saque, mostrada antes de confirmar.",
      recvSaved: "Chave Pix salva.",
      recvWithdrawSent: "Saque enviado.",
      newTag: "Novo", faq1q: "Como funciona a geração automática de links?",
      faq1a: "Você cadastra seus IDs de afiliado uma vez. Toda oferta que passa pela plataforma tem o link trocado pelo seu, com o SubID certo de cada marketplace.", faq2q: "O que é o link de pagamento gerado por IA?",
      faq2a: "É um link para você receber por um produto ou serviço seu, como um curso, uma mentoria ou um kit. Você informa o que vende, o valor e a forma de pagamento: PIX à vista, ou cartão de crédito (link de pagamento) e boleto em até 21x. A IA cria a cobrança e escreve a mensagem de venda para o grupo. Está incluído em todos os planos da Multi Divulgadora, inclusive no Free.", faq3q: "Funciona para quem não vende em marketplace?",
      faq3a: "Sim. A Multi Divulgadora também atende lojistas que vendem direto no WhatsApp: você cadastra os seus produtos, gera links de pagamento com IA e envia as ofertas para os seus grupos, sem depender de nenhum marketplace.", faq4q: "Como funciona para os meus revendedores e representantes?",
      faq4a: "Cada revendedor ou representante recebe um acesso próprio. Ele divulga os seus produtos nos grupos dele, com um link de pagamento que identifica quem fez a venda, e você acompanha tudo pelo seu painel.", faq5q: "O que é o espelhamento inteligente?",
      faq5a: "A plataforma acompanha grupos de ofertas que você escolher, converte os links para os seus e reenvia para as suas comunidades.", faq6q: "Posso testar grátis sem cartão?",
      faq6a: "Sim. O plano Free não pede cartão e você pode trocar de plano quando quiser.", faq7q: "Quantos grupos posso gerenciar?",
      faq7a: "Depende do plano: de 1 grupo no Iniciante até 300 no Empresarial.", faq8q: "Como a IA ajuda nas vendas?",
      faq8a: "Ela escreve chamadas persuasivas, mantém a frequência de posts, envia nos horários de maior movimento e separa as ofertas por nicho.", faq9q: "Funciona para quem trabalha com achadinhos?",
      faq9a: "Sim. O modo sob demanda e a fila de envios foram pensados para quem posta muitas ofertas por dia.", faq10q: "Posso usar no celular?",
      faq10a: "Sim. A plataforma funciona no navegador do celular e do computador.", faq11q: "O que é multiconexão?",
      faq11a: "É conectar mais de um número de WhatsApp na mesma conta, para dividir grupos ou ter um número reserva.", faq12q: "O que é o modo clone?",
      faq12a: "Ele mantém o texto original da oferta e troca só o link pelo seu. Não funciona com mensagens de vários produtos ao mesmo tempo.", faq13q: "O fura fila prejudica alguma oferta?",
      faq13a: "Não. Ele só muda a ordem: a oferta urgente sai primeiro e as outras continuam na fila.", faq14q: "Tem garantia?",
      faq14a: "Sim, 7 dias. Se não gostar, devolvemos o valor integral.", pow1t: "Link de pagamento IA",
      pow1d: "Descreva o produto e o valor: a IA gera a cobrança por PIX à vista, ou cartão e boleto em até 21x, e a mensagem de venda. Em todos os planos.", pow2t: "Gestão de leads",
      pow2d: "Veja o custo por lead, a retenção dos grupos, quem participa de vários grupos e a origem por DDD.", pow3t: "Intervalos",
      pow3d: "Escolha de 1 a 30 minutos entre envios para não lotar o grupo.", pow4t: "Fura fila",
      pow4d: "Oferta relâmpago passa na frente sem descartar nenhuma outra.", pow5t: "Link preview",
      pow5d: "Mensagem com prévia do produto, imagem e título, direto no WhatsApp.", pow6t: "Multiconexão",
      pow6d: "Vários números de WhatsApp conectados na mesma conta.", pow7t: "Marcar todos",
      pow7d: "Menciona todos os participantes para a oferta não passar despercebida.", pow8t: "SubID por marketplace",
      pow8d: "Rastreie as vendas de cada grupo e campanha com SubIDs próprios.", pow9t: "Horário de funcionamento",
      pow9d: "Defina dias e horários em que a automação pode enviar.", pow10t: "Revendedores e representantes",
      pow10d: "O lojista dá acesso à equipe de vendas: cada um divulga nos próprios grupos, com link identificado, e você acompanha o resultado de cada um.", feat1: "Link de pagamento gerado por IA",
      feat2: "Venda direta no WhatsApp, sem marketplace", feat3: "Acesso para revendedores e representantes",
      feat4: "Geração instantânea de links", feat5: "Envio para vários grupos de WhatsApp",
      feat6: "Espelhamento inteligente", feat7: "TikTok Shop",
      feat8: "Mercado Livre automático", feat9: "Sistema de filas inteligente",
      feat10: "Agendamento de publicações", feat11: "Conteúdo pronto para Instagram",
      feat12: "Segmentação por nicho", feat13: "Chamadas persuasivas com IA",
      feat14: "Modo clone", feat15: "Multiconexão",
      feat16: "Fura fila", feat17: "Marcar todos",
      feat18: "Link preview", feat19: "SubID por marketplace",
      feat20: "Gestão de leads", feat21: "Intervalos personalizados",
      feat22: "Horário de funcionamento", feat23: "Vitrine (página de ofertas)",
      feat24: "Respostas automáticas no Instagram"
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
      groupsUpTo: 'Send to {n} groups', groupOne: 'Send to 1 group', groupsRange: '25 to 300 groups',
      waConnected: 'Connected', waConnecting: 'Connecting...', waDisconnected: 'Disconnected',
      waAwaitingProvider: 'Awaiting provider', waConnError: 'Connection error',
      waConnect: 'Connect', waDisconnect: 'Disconnect', waSyncGroups: 'Sync groups',
      waSyncing: 'Syncing...', waDelete: 'Delete',
      waWarning: 'Warning:',
      waProviderOff: 'the WhatsApp provider is not connected on this account yet. You can already add connections and groups and schedule posts, but nothing is sent until the provider is turned on — posts stay saved in the queue.',
      waBanWarning: 'Mass messaging can get the number banned on WhatsApp. Use a dedicated number for promotion, respect the intervals between sends and avoid messaging people who did not ask for it.',
      waQrTitle: 'Connect WhatsApp',
      waQrSub: 'On your phone, open WhatsApp under Linked devices and scan the code.',
      waQrGenerating: 'Generating QR code...', waQrWaiting: 'Waiting for the code to be scanned...',
      waConnectedMsg: 'Number connected! Sync your groups to start promoting.',
      waDisconnectedMsg: 'Number disconnected.',
      waDisconnectConfirm: 'Disconnect this number? Queued posts will stop being sent from it.',
      waDeleteConnConfirm: 'Delete this connection? Its groups will be left without a connection.',
      waConnDeleted: 'Connection deleted.',
      waConnCreated: 'Connection added. Tap Connect and scan the QR code with that number\'s WhatsApp.',
      waSyncResult: 'Groups synced: {imported} new, {updated} updated, {skipped} beyond the plan limit.',
      waSyncStarted: 'Syncing groups in the background — it can take a few minutes the first time. The list refreshes on its own.',
      waNoConnTitle: 'No connections yet',
      waNoConnText: 'Add your first WhatsApp number below and connect it with the QR code.',
      waNoConnOption: 'No connection for now',
      waQueuedMsg: 'Post scheduled. It will be sent at the chosen time from the number connected to the group.',
      waQueueEmptyTitle: 'Queue is empty',
      waQueueEmptyText: 'Schedule your first post below; it goes out on time from the connected number.',
      aiConfigured: "AI connected. Posts and replies use your key (cost on your provider).",
      aiNotConfigured: "No AI connected: posts use the local template (not AI) and automatic replies stay off.",
      aiPosts: "AI posts",
      aiReplies: "Automatic replies",
      aiModeration: "Moderation",
      aiInstructions: "Tone / instructions",
      aiForbidden: "Forbidden words (comma separated)",
      aiModAction: "Moderation action",
      aiActionFlag: "Flag only (safe default)",
      aiActionDelete: "Delete message for everyone",
      aiActionRemove: "Remove participant (careful)",
      aiCooldown: "Minutes between replies",
      aiSaveGroup: "Save group",
      aiSave: "Save",
      aiNoGroups: "No groups yet. Sync groups in the WhatsApp section.",
      aiDailyLimitTitle: "Daily reply cap per number",
      aiNoOffers: "Add an ad or product first",
      aiNoPostGroups: "No group has AI posts enabled. Turn it on in the settings above.",
      aiNoActivity: "No activity yet",
      aiNoActivityText: "Enable replies or moderation in a group to start.",
      aiNoModerations: "No moderations yet",
      aiConnSaved: "AI connection saved. The key stays encrypted and is never shown.",
      aiPickGroup: "Pick at least one group.",
      aiPreviewReady: "Preview generated. Review each text and confirm scheduling.",
      aiSchedule: "Confirm and schedule",
      aiScheduled: "Posts scheduled: {n}. They go out through the queue at the chosen time.",
      aiRemoveConfirm: "Removing a participant is the strongest action and can cause friction. Confirm?",
      aiGroupSaved: "Group settings saved.",
      aiLimitSaved: "Daily cap saved.",
      navReceiving: "Payouts",
      aiVisionModel: "Vision model (photo → ad; empty = model above)",
      aiVideoProvider: "Video provider (photo → video)",
      aiVideoModel: "Video model",
      aiVideoBase: "Video base URL (optional)",
      aiVideoKey: "Video key (encrypted; empty = uses the AI key)",
      photoTitle: "Create ad from photo",
      photoSub: "Upload the product photo: your AI builds the ad, you review it, choose masked image, video or both, and get the payment link right away.",
      photoCost: "Photo analysis and video use your AI (BYOK): each generation is billed to your key, on your provider. The masked image is generated here, with no AI cost.",
      photoFile: "Product photo (JPEG, PNG or WebP, up to 8 MB)",
      photoAnalyze: "Analyze with my AI",
      photoFieldTitle: "Title",
      photoPrice: "Price (R$)",
      photoCategory: "Category / niche",
      photoDesc: "Sales description",
      photoPostText: "Post text for the groups",
      photoCreativeTitle: "Creative",
      photoChoiceImage: "Masked image",
      photoChoiceVideo: "Video",
      photoChoiceBoth: "Both",
      photoStyle: "Mask",
      photoCta: "Call to action on the mask",
      photoSquare: "Square 1080×1080",
      photoStory: "Story 1080×1920",
      photoMotion: "Video motion prompt (editable)",
      photoDuration: "Video duration",
      photoAspect: "Video format",
      photoVideoNote: "The video is generated by your video provider (BYOK) and can take minutes. With no video provider connected, the image still works and the video shows its error here.",
      photoCreateProduct: "Also register as a store product",
      photoPayLink: "Generate Pix payment link (split to my subaccount)",
      photoGroupNumber: "Affiliate group number (optional)",
      photoSplitNote: "Payment is processed by Multi (the platform Woovi account) with a split: your share lands in your subaccount, minus your plan's platform fee. You do not need your own Woovi account. Register your Pix key under Payouts.",
      photoSave: "Save ad",
      photoTooBig: "Photo too large: the limit is 8 MB.",
      photoPickFirst: "Choose the product photo first.",
      photoAnalyzed: "Ad generated by your AI. Review the fields before saving.",
      photoTitleRequired: "Enter the ad title (or analyze the photo with AI).",
      photoMediaPhoto: "Photo",
      photoMediaSquare: "Square creative",
      photoMediaStory: "Story creative",
      photoMediaVideo: "Video",
      photoVideoGenerating: "Generating video on your provider... it can take minutes.",
      photoMediaError: "Generation failed.",
      photoDownload: "Download",
      photoSaved: "Ad saved:",
      photoPayLinkReady: "Payment link:",
      photoShareTitle: "Share to groups",
      photoShareGroups: "Groups",
      photoShareMedia: "Post media",
      photoShareWhen: "Date and time",
      photoShareText: "Text (the payment link goes at the end)",
      photoShareGo: "Schedule to groups",
      photoShareNoMedia: "No media (text only)",
      photoNoGroups: "No groups yet. Sync groups in the WhatsApp section.",
      photoSavedWithErrors: "Ad saved, with warnings below (image/video/payment).",
      photoSavedOk: "Ad saved with the creative ready to share.",
      photoShared: "Post scheduled in {n} group(s), with media and payment link.",
      photoMediaBtn: "Media / share",
      photoPayBtn: "Pix link",
      recvTitle: "Payouts",
      recvSub: "Sales of your products with a Pix payment link.",
      recvTerms: "Payment is processed by Multi (the platform Woovi account) with a split to your subaccount: from each sale, your plan's platform fee stays with Multi and the rest stays reserved in your subaccount until you withdraw it to your Pix key, with the withdrawal fee shown before you confirm. You do not need your own Woovi account.",
      recvBalance: "Subaccount balance",
      recvFee: "Platform fee",
      recvFeeSub: "on each sale",
      recvWithdrawFee: "Withdrawal fee",
      recvWithdrawFeeSub: "per withdrawal",
      recvSold: "Total sold",
      recvBalanceWoovi: "balance confirmed at Woovi",
      recvBalanceLocal: "local estimate (sales minus withdrawals)",
      recvSoldSub: "{n} sale(s) · your share {v}",
      recvPixTitle: "Your Pix key (subaccount and withdrawal)",
      recvPixKey: "Pix key",
      recvPixType: "Type",
      recvSavePix: "Save key and create subaccount",
      recvWithdrawTitle: "Withdraw to my Pix key",
      recvAmount: "Amount (R$, empty = full balance)",
      recvWithdraw: "Withdraw",
      recvSalesTitle: "Sales received",
      recvWithdrawalsTitle: "Withdrawals",
      recvColProduct: "Product",
      recvColGross: "Amount",
      recvColFee: "Multi fee",
      recvColSeller: "Your share",
      recvColWhen: "When",
      recvColAmount: "Amount",
      recvColWithdrawFee: "Fee",
      recvColNet: "Received",
      recvGroup: "group {n}",
      recvNotConfigured: "The platform OpenPix/Woovi is not configured yet: register your Pix key and the subaccount is created once it is connected.",
      recvActive: "Subaccount active in Multi's Woovi account, on Pix key {k}.",
      recvError: "The subaccount has not been created yet — save the key again to retry.",
      recvPending: "Register your Pix key to create your subaccount and generate payment links.",
      recvNoSales: "No sales yet",
      recvNoSalesText: "When a customer pays a product link, the sale shows here and the balance lands in your subaccount.",
      recvNoWithdrawals: "No withdrawals yet",
      recvNoWithdrawalsText: "Your subaccount balance stays reserved until you withdraw it.",
      recvWRequested: "Requested",
      recvWFeeDebited: "Fee debited, withdrawal pending",
      recvWSent: "Sent",
      recvWFailed: "Failed",
      recvRetry: "Retry",
      recvPreview: "Withdrawal of {a}: {f} fee, you receive {n} on your Pix key.",
      recvPreviewEmpty: "Withdrawal fee of {f} per withdrawal, shown before you confirm.",
      recvSaved: "Pix key saved.",
      recvWithdrawSent: "Withdrawal sent.",
      newTag: "New", faq1q: "How does automatic link generation work?",
      faq1a: "You register your affiliate IDs once. Every offer that goes through the platform has its link replaced with yours, with the right SubID for each marketplace.", faq2q: "What is the AI-generated payment link?",
      faq2a: "It is a link for getting paid for your own product or service, such as a course, mentoring or a kit. You enter what you sell, the amount and the payment method: Pix upfront, or credit card (payment link) and boleto in up to 21 installments. The AI creates the charge and writes the sales message for the group. It is included in every Multi Promoter plan, including Free.", faq3q: "Does it work if I don't sell on a marketplace?",
      faq3a: "Yes. Multi Promoter also serves shop owners who sell directly on WhatsApp: you register your products, generate AI payment links and send offers to your groups, without depending on any marketplace.", faq4q: "How does it work for my resellers and reps?",
      faq4a: "Each reseller or rep gets their own access. They promote your products in their groups with a payment link that identifies who made the sale, and you track everything from your dashboard.", faq5q: "What is smart mirroring?",
      faq5a: "The platform follows offer groups you choose, converts the links to yours and resends them to your communities.", faq6q: "Can I try it free without a card?",
      faq6a: "Yes. The Free plan asks for no card and you can change plans whenever you want.", faq7q: "How many groups can I manage?",
      faq7a: "It depends on the plan: from 1 group on Starter to 300 on Enterprise.", faq8q: "How does AI help with sales?",
      faq8a: "It writes persuasive copy, keeps up the posting frequency, sends at peak times and sorts offers by niche.", faq9q: "Does it work for deal hunters?",
      faq9a: "Yes. On-demand mode and the sending queue were built for people who post many offers a day.", faq10q: "Can I use it on my phone?",
      faq10a: "Yes. The platform works in the browser on your phone and computer.", faq11q: "What is multi-connection?",
      faq11a: "Connecting more than one WhatsApp number to the same account, to split groups or keep a backup number.", faq12q: "What is clone mode?",
      faq12a: "It keeps the original offer text and swaps only the link for yours. It does not work with messages containing several products at once.", faq13q: "Does queue-jumping hurt any offer?",
      faq13a: "No. It only changes the order: the urgent offer goes first and the others stay in the queue.", faq14q: "Is there a guarantee?",
      faq14a: "Yes, 7 days. If you don't like it, we refund the full amount.", pow1t: "AI payment link",
      pow1d: "Describe the product and price: AI generates the charge by Pix upfront, or card and boleto in up to 21 installments, plus the sales message. On every plan.", pow2t: "Lead management",
      pow2d: "See cost per lead, group retention, who joins several groups and origin by area code.", pow3t: "Intervals",
      pow3d: "Choose 1 to 30 minutes between sends so the group is not flooded.", pow4t: "Queue jump",
      pow4d: "Flash offers go first without dropping any other offer.", pow5t: "Link preview",
      pow5d: "Messages with product preview, image and title, right on WhatsApp.", pow6t: "Multi-connection",
      pow6d: "Several WhatsApp numbers connected to the same account.", pow7t: "Tag everyone",
      pow7d: "Mentions every participant so the offer does not go unnoticed.", pow8t: "SubID per marketplace",
      pow8d: "Track sales from each group and campaign with dedicated SubIDs.", pow9t: "Operating hours",
      pow9d: "Set the days and times when automation may send.", pow10t: "Resellers and reps",
      pow10d: "Shop owners give the sales team access: each promotes in their own groups with an identified link, and you track everyone's results.", feat1: "AI-generated payment link",
      feat2: "Sell directly on WhatsApp, no marketplace needed", feat3: "Access for resellers and reps",
      feat4: "Instant link generation", feat5: "Send to several WhatsApp groups",
      feat6: "Smart mirroring", feat7: "TikTok Shop",
      feat8: "Automatic Mercado Livre", feat9: "Smart queue system",
      feat10: "Scheduled posts", feat11: "Ready-made Instagram content",
      feat12: "Niche segmentation", feat13: "Persuasive AI copy",
      feat14: "Clone mode", feat15: "Multi-connection",
      feat16: "Queue jump", feat17: "Tag everyone",
      feat18: "Link preview", feat19: "SubID per marketplace",
      feat20: "Lead management", feat21: "Custom intervals",
      feat22: "Operating hours", feat23: "Storefront (offers page)",
      feat24: "Automatic Instagram replies"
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
      groupsUpTo: 'Envío a {n} grupos', groupOne: 'Envío a 1 grupo', groupsRange: 'De 25 a 300 grupos',
      waConnected: 'Conectado', waConnecting: 'Conectando...', waDisconnected: 'Desconectado',
      waAwaitingProvider: 'Esperando proveedor', waConnError: 'Error de conexión',
      waConnect: 'Conectar', waDisconnect: 'Desconectar', waSyncGroups: 'Sincronizar grupos',
      waSyncing: 'Sincronizando...', waDelete: 'Eliminar',
      waWarning: 'Aviso:',
      waProviderOff: 'el proveedor de WhatsApp aún no está conectado en esta cuenta. Ya puedes registrar conexiones y grupos y programar publicaciones, pero nada se envía hasta activar el proveedor: las publicaciones quedan guardadas en la cola.',
      waBanWarning: 'El envío masivo puede hacer que WhatsApp bloquee el número. Usa un número dedicado para difusión, respeta los intervalos entre envíos y evita mensajes a quien no los pidió.',
      waQrTitle: 'Conectar WhatsApp',
      waQrSub: 'En el celular, abre WhatsApp en Dispositivos vinculados y escanea el código.',
      waQrGenerating: 'Generando código QR...', waQrWaiting: 'Esperando la lectura del código...',
      waConnectedMsg: '¡Número conectado! Sincroniza los grupos para empezar a difundir.',
      waDisconnectedMsg: 'Número desconectado.',
      waDisconnectConfirm: '¿Desconectar este número? Las publicaciones en cola dejarán de enviarse desde él.',
      waDeleteConnConfirm: '¿Eliminar esta conexión? Sus grupos quedarán sin conexión.',
      waConnDeleted: 'Conexión eliminada.',
      waConnCreated: 'Conexión registrada. Toca Conectar y escanea el código QR con el WhatsApp del número.',
      waSyncResult: 'Grupos sincronizados: {imported} nuevos, {updated} actualizados, {skipped} fuera del límite del plan.',
      waSyncStarted: 'Sincronizando grupos en segundo plano — puede tardar unos minutos la primera vez. La lista se actualiza sola.',
      waNoConnTitle: 'Aún no hay conexiones',
      waNoConnText: 'Registra el primer número de WhatsApp abajo y conéctalo con el código QR.',
      waNoConnOption: 'Sin conexión por ahora',
      waQueuedMsg: 'Publicación programada. Se envía a la hora elegida desde el número conectado al grupo.',
      waQueueEmptyTitle: 'Cola vacía',
      waQueueEmptyText: 'Programa tu primera publicación abajo; sale a tiempo desde el número conectado.',
      aiConfigured: "IA conectada. Las publicaciones y respuestas usan tu clave (costo en tu proveedor).",
      aiNotConfigured: "Sin IA conectada: las publicaciones usan la plantilla local (no es IA) y las respuestas automáticas quedan apagadas.",
      aiPosts: "Publicaciones con IA",
      aiReplies: "Respuestas automáticas",
      aiModeration: "Moderación",
      aiInstructions: "Tono / instrucciones",
      aiForbidden: "Palabras prohibidas (separadas por comas)",
      aiModAction: "Acción de moderación",
      aiActionFlag: "Solo señalar (predeterminado seguro)",
      aiActionDelete: "Borrar mensaje para todos",
      aiActionRemove: "Eliminar participante (cuidado)",
      aiCooldown: "Minutos entre respuestas",
      aiSaveGroup: "Guardar grupo",
      aiSave: "Guardar",
      aiNoGroups: "Aún no hay grupos. Sincroniza los grupos en la sección WhatsApp.",
      aiDailyLimitTitle: "Límite diario de respuestas por número",
      aiNoOffers: "Agrega primero un anuncio o producto",
      aiNoPostGroups: "Ningún grupo tiene publicaciones con IA activadas. Actívalo en la configuración de arriba.",
      aiNoActivity: "Sin actividad aún",
      aiNoActivityText: "Activa respuestas o moderación en un grupo para empezar.",
      aiNoModerations: "Sin moderaciones aún",
      aiConnSaved: "Conexión de IA guardada. La clave queda cifrada y nunca se muestra.",
      aiPickGroup: "Elige al menos un grupo.",
      aiPreviewReady: "Vista previa generada. Revisa cada texto y confirma la programación.",
      aiSchedule: "Confirmar y programar",
      aiScheduled: "Publicaciones programadas: {n}. Salen por la cola en el horario elegido.",
      aiRemoveConfirm: "Eliminar un participante es la acción más fuerte y puede causar fricción. ¿Confirmar?",
      aiGroupSaved: "Configuración del grupo guardada.",
      aiLimitSaved: "Límite diario guardado.",
      navReceiving: "Cobros",
      aiVisionModel: "Modelo de visión (foto → anuncio; vacío = modelo de arriba)",
      aiVideoProvider: "Proveedor de video (foto → video)",
      aiVideoModel: "Modelo de video",
      aiVideoBase: "Base URL del video (opcional)",
      aiVideoKey: "Clave de video (cifrada; vacía = usa la clave de IA)",
      photoTitle: "Crear anuncio desde foto",
      photoSub: "Sube la foto del producto: tu IA arma el anuncio, lo revisas, eliges imagen con máscara, video o los dos, y generas el link de pago.",
      photoCost: "El análisis de la foto y el video usan tu IA (BYOK): el costo de cada generación cae en tu clave, en tu proveedor. La imagen con máscara se genera aquí, sin costo de IA.",
      photoFile: "Foto del producto (JPEG, PNG o WebP, hasta 8 MB)",
      photoAnalyze: "Analizar con mi IA",
      photoFieldTitle: "Título",
      photoPrice: "Precio (R$)",
      photoCategory: "Categoría / nicho",
      photoDesc: "Descripción de venta",
      photoPostText: "Texto de la publicación para los grupos",
      photoCreativeTitle: "Creatividad",
      photoChoiceImage: "Imagen con máscara",
      photoChoiceVideo: "Video",
      photoChoiceBoth: "Los dos",
      photoStyle: "Máscara",
      photoCta: "Llamada en la máscara",
      photoSquare: "Cuadrado 1080×1080",
      photoStory: "Story 1080×1920",
      photoMotion: "Prompt de movimiento del video (editable)",
      photoDuration: "Duración del video",
      photoAspect: "Formato del video",
      photoVideoNote: "El video lo genera tu proveedor de video (BYOK) y puede tardar minutos. Sin proveedor de video conectado, la imagen sigue funcionando y el video muestra el error aquí.",
      photoCreateProduct: "También registrar como producto de la tienda",
      photoPayLink: "Generar link de pago Pix (split a mi subcuenta)",
      photoGroupNumber: "N.º de grupo del afiliado (opcional)",
      photoSplitNote: "El cobro lo procesa Multi (cuenta Woovi de la plataforma) con split: tu parte cae en tu subcuenta, descontada la tarifa de la plataforma de tu plan. No necesitas cuenta Woovi propia. Registra tu clave Pix en Cobros.",
      photoSave: "Guardar anuncio",
      photoTooBig: "Foto demasiado grande: el límite es 8 MB.",
      photoPickFirst: "Elige primero la foto del producto.",
      photoAnalyzed: "Anuncio generado por tu IA. Revisa los campos antes de guardar.",
      photoTitleRequired: "Ingresa el título del anuncio (o analiza la foto con la IA).",
      photoMediaPhoto: "Foto",
      photoMediaSquare: "Creatividad cuadrada",
      photoMediaStory: "Creatividad story",
      photoMediaVideo: "Video",
      photoVideoGenerating: "Generando video en tu proveedor... puede tardar minutos.",
      photoMediaError: "Falló la generación.",
      photoDownload: "Descargar",
      photoSaved: "Anuncio guardado:",
      photoPayLinkReady: "Link de pago:",
      photoShareTitle: "Divulgar en los grupos",
      photoShareGroups: "Grupos",
      photoShareMedia: "Medio de la publicación",
      photoShareWhen: "Fecha y hora",
      photoShareText: "Texto (el link de pago va al final)",
      photoShareGo: "Programar en los grupos",
      photoShareNoMedia: "Sin medio (solo texto)",
      photoNoGroups: "Ningún grupo todavía. Sincroniza los grupos en la sección WhatsApp.",
      photoSavedWithErrors: "Anuncio guardado, con avisos abajo (imagen/video/pago).",
      photoSavedOk: "Anuncio guardado con la creatividad lista para divulgar.",
      photoShared: "Publicación programada en {n} grupo(s), con el medio y el link de pago.",
      photoMediaBtn: "Medio / divulgar",
      photoPayBtn: "Link Pix",
      recvTitle: "Cobros",
      recvSub: "Ventas de tus productos con link de pago Pix.",
      recvTerms: "El cobro lo procesa Multi (cuenta Woovi de la plataforma) con split a tu subcuenta: de cada venta, la tarifa de la plataforma de tu plan queda con Multi y el resto queda reservado en tu subcuenta hasta que lo retires a tu clave Pix, con la tarifa de retiro mostrada antes de confirmar. No necesitas cuenta Woovi propia.",
      recvBalance: "Saldo en la subcuenta",
      recvFee: "Tarifa de la plataforma",
      recvFeeSub: "sobre cada venta",
      recvWithdrawFee: "Tarifa de retiro",
      recvWithdrawFeeSub: "por retiro",
      recvSold: "Total vendido",
      recvBalanceWoovi: "saldo confirmado en Woovi",
      recvBalanceLocal: "estimación local (ventas menos retiros)",
      recvSoldSub: "{n} venta(s) · tu parte {v}",
      recvPixTitle: "Tu clave Pix (subcuenta y retiro)",
      recvPixKey: "Clave Pix",
      recvPixType: "Tipo",
      recvSavePix: "Guardar clave y crear subcuenta",
      recvWithdrawTitle: "Retirar a mi clave Pix",
      recvAmount: "Valor (R$, vacío = saldo completo)",
      recvWithdraw: "Retirar",
      recvSalesTitle: "Ventas recibidas",
      recvWithdrawalsTitle: "Retiros",
      recvColProduct: "Producto",
      recvColGross: "Valor",
      recvColFee: "Tarifa Multi",
      recvColSeller: "Tu parte",
      recvColWhen: "Cuándo",
      recvColAmount: "Valor",
      recvColWithdrawFee: "Tarifa",
      recvColNet: "Recibido",
      recvGroup: "grupo {n}",
      recvNotConfigured: "La OpenPix/Woovi de la plataforma aún no está configurada: registra tu clave Pix y la subcuenta se crea cuando se conecte.",
      recvActive: "Subcuenta activa en la cuenta Woovi de Multi, en la clave Pix {k}.",
      recvError: "La subcuenta aún no fue creada — guarda la clave de nuevo para reintentar.",
      recvPending: "Registra tu clave Pix para crear tu subcuenta y generar links de pago.",
      recvNoSales: "Ninguna venta todavía",
      recvNoSalesText: "Cuando un cliente pague un link de producto, la venta aparece aquí y el saldo entra en la subcuenta.",
      recvNoWithdrawals: "Ningún retiro todavía",
      recvNoWithdrawalsText: "El saldo de la subcuenta queda reservado hasta que lo retires.",
      recvWRequested: "Solicitado",
      recvWFeeDebited: "Tarifa debitada, retiro pendiente",
      recvWSent: "Enviado",
      recvWFailed: "Falló",
      recvRetry: "Reintentar",
      recvPreview: "Retiro de {a}: tarifa de {f}, recibes {n} en tu clave Pix.",
      recvPreviewEmpty: "Tarifa de retiro de {f} por retiro, mostrada antes de confirmar.",
      recvSaved: "Clave Pix guardada.",
      recvWithdrawSent: "Retiro enviado.",
      newTag: "Nuevo", faq1q: "¿Cómo funciona la generación automática de enlaces?",
      faq1a: "Registras tus IDs de afiliado una vez. Toda oferta que pasa por la plataforma cambia el enlace por el tuyo, con el SubID correcto de cada marketplace.", faq2q: "¿Qué es el link de pago generado por IA?",
      faq2a: "Es un enlace para cobrar por un producto o servicio tuyo, como un curso, una mentoría o un kit. Indicas qué vendes, el valor y la forma de pago: Pix al contado, o tarjeta de crédito (link de pago) y boleto en hasta 21 cuotas. La IA crea el cargo y escribe el mensaje de venta para el grupo. Está incluido en todos los planes de Multi Divulgadora, incluso en el Free.", faq3q: "¿Funciona para quien no vende en marketplace?",
      faq3a: "Sí. Multi Divulgadora también atiende a tiendas que venden directo en WhatsApp: registras tus productos, generas links de pago con IA y envías las ofertas a tus grupos, sin depender de ningún marketplace.", faq4q: "¿Cómo funciona para mis revendedores y representantes?",
      faq4a: "Cada revendedor o representante recibe un acceso propio. Promociona tus productos en sus grupos, con un link de pago que identifica quién hizo la venta, y tú sigues todo desde tu panel.", faq5q: "¿Qué es el espejado inteligente?",
      faq5a: "La plataforma sigue grupos de ofertas que elijas, convierte los enlaces a los tuyos y los reenvía a tus comunidades.", faq6q: "¿Puedo probar gratis sin tarjeta?",
      faq6a: "Sí. El plan Free no pide tarjeta y puedes cambiar de plan cuando quieras.", faq7q: "¿Cuántos grupos puedo gestionar?",
      faq7a: "Depende del plan: de 1 grupo en Inicial hasta 300 en Empresarial.", faq8q: "¿Cómo ayuda la IA en las ventas?",
      faq8a: "Escribe textos persuasivos, mantiene la frecuencia de publicaciones, envía en los horarios de mayor movimiento y separa las ofertas por nicho.", faq9q: "¿Funciona para quien trabaja con ofertas?",
      faq9a: "Sí. El modo bajo demanda y la cola de envíos fueron pensados para quien publica muchas ofertas por día.", faq10q: "¿Puedo usarlo en el celular?",
      faq10a: "Sí. La plataforma funciona en el navegador del celular y de la computadora.", faq11q: "¿Qué es la multiconexión?",
      faq11a: "Es conectar más de un número de WhatsApp en la misma cuenta, para dividir grupos o tener un número de reserva.", faq12q: "¿Qué es el modo clon?",
      faq12a: "Mantiene el texto original de la oferta y cambia solo el enlace por el tuyo. No funciona con mensajes de varios productos a la vez.", faq13q: "¿Saltar la cola perjudica alguna oferta?",
      faq13a: "No. Solo cambia el orden: la oferta urgente sale primero y las demás siguen en la cola.", faq14q: "¿Hay garantía?",
      faq14a: "Sí, 7 días. Si no te gusta, devolvemos el valor total.", pow1t: "Link de pago con IA",
      pow1d: "Describe el producto y el valor: la IA genera el cargo por Pix al contado, o tarjeta y boleto en hasta 21 cuotas, y el mensaje de venta. En todos los planes.", pow2t: "Gestión de leads",
      pow2d: "Ve el costo por lead, la retención de los grupos, quién participa en varios grupos y el origen por código de área.", pow3t: "Intervalos",
      pow3d: "Elige de 1 a 30 minutos entre envíos para no saturar el grupo.", pow4t: "Saltar la cola",
      pow4d: "La oferta relámpago pasa primero sin descartar ninguna otra.", pow5t: "Vista previa del enlace",
      pow5d: "Mensaje con vista previa del producto, imagen y título, directo en WhatsApp.", pow6t: "Multiconexión",
      pow6d: "Varios números de WhatsApp conectados en la misma cuenta.", pow7t: "Mencionar a todos",
      pow7d: "Menciona a todos los participantes para que la oferta no pase desapercibida.", pow8t: "SubID por marketplace",
      pow8d: "Rastrea las ventas de cada grupo y campaña con SubIDs propios.", pow9t: "Horario de funcionamiento",
      pow9d: "Define los días y horarios en que la automatización puede enviar.", pow10t: "Revendedores y representantes",
      pow10d: "La tienda da acceso al equipo de ventas: cada uno promociona en sus grupos, con link identificado, y sigues el resultado de cada uno.", feat1: "Link de pago generado por IA",
      feat2: "Venta directa en WhatsApp, sin marketplace", feat3: "Acceso para revendedores y representantes",
      feat4: "Generación instantánea de enlaces", feat5: "Envío a varios grupos de WhatsApp",
      feat6: "Espejado inteligente", feat7: "TikTok Shop",
      feat8: "Mercado Libre automático", feat9: "Sistema de colas inteligente",
      feat10: "Programación de publicaciones", feat11: "Contenido listo para Instagram",
      feat12: "Segmentación por nicho", feat13: "Textos persuasivos con IA",
      feat14: "Modo clon", feat15: "Multiconexión",
      feat16: "Saltar la cola", feat17: "Mencionar a todos",
      feat18: "Vista previa del enlace", feat19: "SubID por marketplace",
      feat20: "Gestión de leads", feat21: "Intervalos personalizados",
      feat22: "Horario de funcionamiento", feat23: "Vitrina (página de ofertas)",
      feat24: "Respuestas automáticas en Instagram"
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
      'Conexões (números)': 'Connections (numbers)',
      'Disparo em massa pode banir o número no WhatsApp. Use um número dedicado para divulgação, respeite os intervalos entre envios e evite mensagens para quem não pediu.': 'Mass messaging can get the number banned on WhatsApp. Use a dedicated number for promotion, respect the intervals between sends and avoid messaging people who did not ask for it.', 'O número que vai divulgar nos grupos.': 'The number that will post to your groups.',
      'Grupos': 'Groups', 'Onde as ofertas vão ser divulgadas.': 'Where offers will be promoted.',
      'Fila de postagens': 'Post queue', 'Posts agendados para os grupos, na ordem de envio.': 'Posts scheduled for your groups, in sending order.',
      'Ofertas que os afiliados divulgam. Cole o link do marketplace.': 'Offers your affiliates promote. Paste the marketplace link.',
      'Registrar venda de afiliado': 'Record an affiliate sale',
      'Afiliado': 'Affiliate', 'Grupo': 'Group', 'Comissão': 'Commission', 'Vendas': 'Sales',
      'Acumulado': 'Accumulated', 'A receber': 'Receivable', 'Carregando...': 'Loading...',
      'Assinatura': 'Subscription', 'Plano atual': 'Current plan', 'Mensal': 'Monthly', 'Anual (-20%)': 'Annual (-20%)',
      'Pagar com Pix': 'Pay with Pix', 'Pagar com cartão': 'Pay by card',
      "Gerador de ofertas sem limite": "Unlimited offer generator",
      "Links de afiliado automáticos": "Automatic affiliate links",
      "Imagens para Instagram": "Instagram images",
      "Vitrine personalizada": "Custom storefront",
      "Promoções no WhatsApp": "WhatsApp promotions",
      "Tudo do Iniciante": "Everything in Starter",
      "Gestão de leads": "Lead management",
      "Espelhamento e modo clone": "Mirroring and clone mode",
      "Filas e agendamento": "Queues and scheduling",
      "Fura fila e marcar todos": "Queue jump and tag everyone",
      "Segmentação por nicho": "Niche segmentation",
      "SubID por marketplace": "SubID per marketplace",
      "Respostas no Instagram": "Instagram replies",
      "Tudo do Pro": "Everything in Pro",
      "Conexão extra por R$ 29,90": "Extra connection for R$ 29.90",
      "Tudo do Creators": "Everything in Creators",
      "2 números conectados": "2 connected numbers",
      "Infraestrutura dedicada": "Dedicated infrastructure",
      "Consultoria de configuração": "Setup consulting",
      "Post sob demanda": "On-demand posts",
      "Vitrine básica": "Basic storefront",
      "Iniciante": "Starter",
      "Empresarial": "Enterprise",
      "Falar com consultor": "Talk to sales",
      "1 grupo": "1 group",
      "Envio para 1 grupo": "Send to 1 group",
      "Envio para 5 grupos": "Send to 5 groups",
      "Envio para 15 grupos": "Send to 15 groups",
      "De 25 a 300 grupos": "25 to 300 groups",
      "Link de pagamento IA": "AI payment link"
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
      'Disparo em massa pode banir o número no WhatsApp. Use um número dedicado para divulgação, respeite os intervalos entre envios e evite mensagens para quem não pediu.': 'El envío masivo puede hacer que WhatsApp bloquee el número. Usa un número dedicado para difusión, respeta los intervalos entre envíos y evita mensajes a quien no los pidió.',
      'Vendas por afiliado': 'Ventas por afiliado', 'Plano': 'Plan', 'Grupos de WhatsApp': 'Grupos de WhatsApp',
      'Afiliados ativos': 'Afiliados activos', 'Anúncios': 'Anuncios', 'Posts na fila': 'Publicaciones en cola',
      'Total vendido': 'Total vendido', 'Comissão a receber': 'Comisión por recibir',
      'Grupos': 'Grupos', 'Fila de postagens': 'Cola de publicaciones',
      'Registrar venda de afiliado': 'Registrar venta de afiliado',
      'Afiliado': 'Afiliado', 'Grupo': 'Grupo', 'Comissão': 'Comisión', 'Vendas': 'Ventas',
      'Acumulado': 'Acumulado', 'A receber': 'Por recibir', 'Carregando...': 'Cargando...',
      'Assinatura': 'Suscripción', 'Plano atual': 'Plan actual', 'Mensal': 'Mensual', 'Anual (-20%)': 'Anual (-20%)',
      'Pagar com Pix': 'Pagar con Pix', 'Pagar com cartão': 'Pagar con tarjeta',
      "Gerador de ofertas sem limite": "Generador de ofertas sin límite",
      "Links de afiliado automáticos": "Enlaces de afiliado automáticos",
      "Imagens para Instagram": "Imágenes para Instagram",
      "Vitrine personalizada": "Vitrina personalizada",
      "Promoções no WhatsApp": "Promociones en WhatsApp",
      "Tudo do Iniciante": "Todo lo del Inicial",
      "Gestão de leads": "Gestión de leads",
      "Espelhamento e modo clone": "Espejado y modo clon",
      "Filas e agendamento": "Colas y programación",
      "Fura fila e marcar todos": "Saltar la cola y mencionar a todos",
      "Segmentação por nicho": "Segmentación por nicho",
      "SubID por marketplace": "SubID por marketplace",
      "Respostas no Instagram": "Respuestas en Instagram",
      "Tudo do Pro": "Todo lo del Pro",
      "Conexão extra por R$ 29,90": "Conexión extra por R$ 29,90",
      "Tudo do Creators": "Todo lo del Creators",
      "2 números conectados": "2 números conectados",
      "Infraestrutura dedicada": "Infraestructura dedicada",
      "Consultoria de configuração": "Consultoría de configuración",
      "Post sob demanda": "Publicación bajo demanda",
      "Vitrine básica": "Vitrina básica",
      "Iniciante": "Inicial",
      "Empresarial": "Empresarial",
      "Falar com consultor": "Hablar con un asesor",
      "1 grupo": "1 grupo",
      "Envio para 1 grupo": "Envío a 1 grupo",
      "Envio para 5 grupos": "Envío a 5 grupos",
      "Envio para 15 grupos": "Envío a 15 grupos",
      "De 25 a 300 grupos": "De 25 a 300 grupos"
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
