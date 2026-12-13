/**
 * Painel de leads do quiz Raio-X — Google Planilhas + Apps Script.
 *
 * Este script recebe duas coisas:
 *   1. O cadastro do quiz (nome, e-mail, WhatsApp, perfil): grava uma linha na aba "Leads", status "Novo".
 *   2. O aviso de compra aprovada da Kiwify: marca o lead como "Comprou" e manda o e-mail
 *      com o link da recomendação (PDF em anexo) e os bônus.
 * Quem cadastrou e não comprou fica como "Novo": é a lista do time comercial.
 * Quem entrou pelo funil gratuito (/brigadeiro) fica como "Gratuito" e recebe o e-mail com o link da recomendação já no cadastro, sem pagar.
 * A coluna "Funil" diz por onde o lead entrou: "principal" (pago) ou "brigadeiro" (gratuito).
 * Quem recebeu a entrega ganha, na coluna "Recomendação", o link da página dele (com o botão de baixar o PDF):
 * se o cliente não achar o e-mail, é só copiar esse link e mandar pelo WhatsApp.
 *
 * Instalação (uma vez):
 *   1. Crie uma planilha no Google Planilhas com a conta que vai enviar os e-mails.
 *   2. Extensões > Apps Script. Apague o que estiver lá e cole este arquivo inteiro.
 *   3. Preencha os links em BONUS, logo abaixo.
 *   4. Escolha a função "setup" e clique em Executar. Autorize quando o Google pedir.
 *   5. Escolha a função "teste" e clique em Executar: aparecem dois leads na planilha ("Comprou" e "Gratuito") e chegam dois e-mails para você.
 *   6. Implantar > Nova implantação > tipo "App da Web" > Executar como: "Eu" > Quem pode acessar: "Qualquer pessoa" > Implantar.
 *   7. Copie a URL que termina em /exec e cole em CONFIG.leadWebhook no index.html do quiz.
 *   8. Rode a função "linkKiwify" e copie a URL que aparece no registro de execução.
 *      Na Kiwify: Apps > Webhooks > Criar webhook > cole essa URL > evento "Compra aprovada".
 *   9. Na Kiwify, no produto: página de obrigado = PAGINA + "?u=1" (é a página de upsell).
 *
 * Depois de editar este código: Implantar > Gerenciar implantações > editar > Versão: "Nova versão". Sem isso a mudança não entra no ar.
 */

var PAGINA = 'https://carlostorellicomp.github.io/quiz-raiox-variante-b/';   // endereço do quiz
var REMETENTE = 'Notorius Wealth';
var ABA = 'Leads';
var STATUS = ['Novo', 'Gratuito', 'Chamado', 'Respondeu', 'Em negociação', 'Comprou', 'Sem interesse'];
var FUNIS_GRATIS = ['brigadeiro'];   // funis gratuitos (CONFIG.funilGratis no index.html): o lead recebe o resultado sem pagar
var COLS = ['Data', 'Nome', 'E-mail', 'WhatsApp', 'Chamar', 'Perfil', 'Reserva', 'Ativos', 'Nota', 'Investido',
            'Status', 'Observações', 'Origem', 'Campanha', 'Anúncio', 'Variante', 'E-mail enviado', 'Pedido', 'Recomendação', 'Funil'];

// Bônus que vão no e-mail. Os mesmos links ficam em CONFIG.bonus no index.html. Sem url, o bônus não entra no e-mail.
var BONUS = [
  { titulo: 'Abertura de conta promocional na Kraken', texto: 'Utilize o link para ter cashback e bônus em Bitcoin.', url: '', botao: 'Abrir minha conta na Kraken' },
  { titulo: 'Acesso à comunidade V3 Investimentos', texto: 'Tenha acesso a experts de investimento e tire as suas dúvidas.', url: '', botao: 'Entrar na comunidade' }
];

// Mesma regra do index.html (REC). Se mudar um ativo lá, mude aqui também.
var REC = {
  conservador: { com: ['IAU', 'IVV', 'VT', 'Bitcoin', 'USDC'],       sem: ['Tesouro Selic', 'IAU', 'IVV', 'Bitcoin', 'USDC'] },
  moderado:    { com: ['IAU', 'QQQ', 'HACK', 'IVV', 'Bitcoin'],      sem: ['Tesouro Selic', 'IAU', 'QQQ', 'IVV', 'Bitcoin'] },
  arrojado:    { com: ['IAU', 'CELH', 'QQQ', 'Bitcoin', 'Ethereum'] }   // arrojado sem reserva cai no moderado (trava da reserva)
};
var TIPO = {
  'Tesouro Selic': 'Renda fixa · Brasil', 'IAU': 'ETF · ouro', 'IVV': 'ETF · S&P 500', 'VT': 'ETF · ações globais',
  'QQQ': 'ETF · Nasdaq-100', 'HACK': 'ETF · cibersegurança', 'CELH': 'Ação · EUA', 'Bitcoin': 'Cripto',
  'Ethereum': 'Cripto', 'USDC': 'Cripto · dólar digital'
};
var NOME_PERFIL = { conservador: 'Conservador', moderado: 'Moderado', arrojado: 'Arrojado' };

function recomendacao_(perfil, temReserva) {
  if (!Object.prototype.hasOwnProperty.call(REC, perfil)) return null;
  var ajustado = perfil === 'arrojado' && !temReserva;
  if (ajustado) perfil = 'moderado';
  return { perfil: perfil, reserva: temReserva, ajustado: ajustado, ativos: REC[perfil][temReserva ? 'com' : 'sem'] };
}

function col_(nome) { return COLS.indexOf(nome) + 1; }

/** Cria a aba do painel, o cabeçalho, a lista de status e a chave da Kiwify. Pode rodar de novo sem perder dados. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(ABA) || ss.insertSheet(ABA);
  sh.getRange(1, 1, 1, COLS.length).setValues([COLS]).setFontWeight('bold').setBackground('#0E2213').setFontColor('#A8E63A');
  sh.setFrozenRows(1);
  sh.getRange(2, col_('Status'), sh.getMaxRows() - 1, 1)
    .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUS, true).build());
  if (!sh.getFilter()) sh.getRange(1, 1, sh.getMaxRows(), COLS.length).createFilter();
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('CHAVE')) props.setProperty('CHAVE', Utilities.getUuid());
}

/** Mostra a URL para cadastrar como webhook na Kiwify. Rode depois de implantar. */
function linkKiwify() {
  var url = ScriptApp.getService().getUrl();
  if (!url) throw new Error('Implante o script como App da Web antes (passo 6).');
  Logger.log(url + '?k=' + PropertiesService.getScriptProperties().getProperty('CHAVE'));
}

/** Entrada única: cadastro do quiz (sem chave) ou aviso da Kiwify (com ?k=CHAVE). */
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);   // dois avisos ao mesmo tempo não escrevem na mesma linha
    var d = JSON.parse(e.postData.contents);
    var k = e.parameter && e.parameter.k;
    if (k) {
      // Só a Kiwify conhece a chave: sem ela ninguém consegue disparar o e-mail com a entrega.
      if (k === PropertiesService.getScriptProperties().getProperty('CHAVE')) compra_(d);
    } else {
      registrar_(d);
    }
  } catch (err) {
    console.error(err);
  } finally {
    lock.releaseLock();
  }
  return ContentService.createTextOutput('ok');
}

function email_(v) {
  var t = String(v || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t) && t.length <= 120 ? t : '';
}
function tel_(v) {
  var t = String(v || '').replace(/\D/g, '');
  return t.length >= 12 && t.length <= 13 ? t : '';
}

/** Cadastro do quiz: grava no painel; no funil gratuito também manda o e-mail. Tudo que chega aqui vem da internet, nada é usado sem validar. */
function registrar_(d) {
  var email = email_(d.email), tel = tel_(d.telefone);
  if (!email && !tel) return;
  var rec = recomendacao_(String(d.perfil || ''), d.reserva === true);
  var resp = d.respostas || {};
  var gratis = FUNIS_GRATIS.indexOf(String(d.funil || '').toLowerCase()) >= 0;
  var funil = gratis ? String(d.funil).toLowerCase() : 'principal';
  var nome = limpa_(d.nome, 60);
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ABA);
  var enviado = '';
  if (gratis) {
    // Um e-mail por endereço: quem refaz o quiz (ou tenta usar o formulário para disparar e-mails) não recebe de novo.
    var ja = email && sh.getLastRow() > 1 && sh.getRange(2, 1, sh.getLastRow() - 1, COLS.length).getValues().some(function (l) {
      return String(l[col_('E-mail') - 1]) === email && String(l[col_('E-mail enviado') - 1]).indexOf('Sim') === 0;
    });
    if (!email) enviado = 'Não (sem e-mail)';
    else if (!rec) enviado = 'Não (perfil não encontrado, enviar manualmente)';
    else if (ja) enviado = 'Sim (já tinha recebido)';
    else if (MailApp.getRemainingDailyQuota() < 1) enviado = 'Não (cota do dia esgotada, enviar manualmente)';
    else {
      try { enviarEmail_(nome, email, rec, false); enviado = 'Sim'; }
      catch (err) { console.error(err); enviado = 'Erro (enviar manualmente)'; }
    }
  }
  sh.appendRow(linha_({
    nome: nome, email: email, tel: tel, rec: rec, funil: funil, link: gratis && rec ? link_(nome, rec) : '',
    nota: Math.max(0, Math.min(100, parseInt(d.nota, 10) || 0)), investido: limpa_(resp.p10, 40), status: gratis ? 'Gratuito' : 'Novo',
    origem: limpa_(d.utm_source, 80), campanha: limpa_(d.utm_campaign, 120), anuncio: limpa_(d.utm_content, 120),
    variante: limpa_(d.variante, 40), enviado: enviado, pedido: ''
  }));
}

function linha_(o) {
  return [
    new Date(), o.nome, o.email, o.tel ? "'+" + o.tel : '',
    o.tel ? 'https://wa.me/' + o.tel : '',   // link puro: fórmula HYPERLINK muda de separador conforme o idioma da planilha
    o.rec ? NOME_PERFIL[o.rec.perfil] + (o.rec.ajustado ? ' (era arrojado)' : '') : '',
    o.rec ? (o.rec.reserva ? 'Com reserva' : 'Sem reserva') : '',
    o.rec ? o.rec.ativos.join(', ') : '',
    o.nota, o.investido, o.status, '', o.origem, o.campanha, o.anuncio, o.variante, o.enviado, o.pedido, o.link || '', o.funil || 'principal'
  ];
}

/** Aviso da Kiwify. Só "compra aprovada" gera entrega; o resto é ignorado. */
function compra_(d) {
  if (d.order_status !== 'paid' && d.webhook_event_type !== 'order_approved') return;
  var c = d.Customer || {}, t = d.TrackingParameters || {};
  var email = email_(c.email), tel = tel_(c.mobile), pedido = limpa_(d.order_id, 60);
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ABA);
  var dados = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, COLS.length).getValues() : [];
  var busca = function (coluna, igual) {   // última linha que bate, de baixo para cima
    for (var i = dados.length - 1; i >= 0; i--) if (igual(String(dados[i][col_(coluna) - 1]))) return i;
    return -1;
  };

  // A Kiwify reenvia o aviso quando não recebe resposta: o mesmo pedido não gera dois e-mails.
  if (pedido && busca('Pedido', function (v) { return v === pedido; }) >= 0) return;

  // Acha o cadastro do quiz pelo e-mail; se o comprador usou outro e-mail no checkout, pelo WhatsApp.
  var i = email ? busca('E-mail', function (v) { return v === email; }) : -1;
  if (i < 0 && tel) i = busca('WhatsApp', function (v) { return v.replace(/\D/g, '') === tel; });

  var rec = null;
  if (i >= 0) {
    rec = recomendacao_(String(dados[i][col_('Perfil') - 1]).split(' ')[0].toLowerCase(), dados[i][col_('Reserva') - 1] === 'Com reserva');
  }
  if (!rec) {   // sem cadastro: o perfil vem escondido no link do checkout (sck = perfil_moderado.res_sim)
    var sck = String(t.sck || ''), mp = sck.match(/perfil_([a-z]+)/), mr = sck.match(/res_(sim|nao)/);
    rec = recomendacao_(mp ? mp[1] : '', !!mr && mr[1] === 'sim');
  }

  var nome = limpa_(c.full_name || c.first_name || (i >= 0 ? dados[i][col_('Nome') - 1] : ''), 60);
  var link = rec ? link_(nome, rec) : '';
  var enviado;
  if (!email) enviado = 'Não (sem e-mail)';
  else if (!rec) enviado = 'Não (perfil não encontrado, enviar manualmente)';
  else if (MailApp.getRemainingDailyQuota() < 1) enviado = 'Não (cota do dia esgotada, enviar manualmente)';
  else {
    try { enviarEmail_(nome, email, rec, true); enviado = 'Sim'; }
    catch (err) { console.error(err); enviado = 'Erro (enviar manualmente)'; }
  }

  if (i >= 0) {
    sh.getRange(i + 2, col_('Status')).setValue('Comprou');
    sh.getRange(i + 2, col_('E-mail enviado')).setValue(enviado);
    sh.getRange(i + 2, col_('Pedido')).setValue(pedido);
    sh.getRange(i + 2, col_('Recomendação')).setValue(link);
  } else {
    sh.appendRow(linha_({
      nome: nome, email: email, tel: tel, rec: rec, nota: '', investido: '', status: 'Comprou',
      origem: limpa_(t.utm_source, 80), campanha: limpa_(t.utm_campaign, 120), anuncio: limpa_(t.utm_content, 120),
      variante: limpa_(t.src, 40), enviado: enviado, pedido: pedido, link: link
    }));
  }
}

/** Texto seguro para a planilha: sem quebra de linha, com limite de tamanho e sem virar fórmula. */
function limpa_(v, max) {
  var t = String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
  return /^[=+\-@]/.test(t) ? "'" + t : t;
}

function html_(t) {
  return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function botao_(url, texto) {
  return '<p style="margin:14px 0 22px"><a href="' + html_(url) + '" style="background:#A8E63A;color:#0E2213;font-weight:700;text-decoration:none;padding:14px 22px;border-radius:10px;display:inline-block">' + html_(texto) + '</a></p>';
}

/** Endereço da página de recomendação do cliente: é o mesmo que vai no e-mail e na coluna "Recomendação". */
function link_(nome, rec) {
  var primeiro = nome.replace(/^'/, '').split(' ')[0];
  return PAGINA + '?r=1&perfil=' + rec.perfil + '&reserva=' + (rec.reserva ? 'sim' : 'nao') +
         (primeiro ? '&nome=' + encodeURIComponent(primeiro) : '');
}

/** pago = true: e-mail de quem comprou. false: funil gratuito. */
function enviarEmail_(nome, email, rec, pago) {
  var primeiro = nome.replace(/^'/, '').split(' ')[0].replace(/[^A-Za-zÀ-ÿ'-]/g, '').slice(0, 30);   // só letras: o nome vem do formulário e entra no assunto do e-mail
  var link = link_(nome, rec);
  var itens = rec.ativos.map(function (a, i) {
    return '<tr><td style="padding:10px 12px;border-bottom:1px solid #e6eadf;font-weight:700;color:#0E2213">' + (i + 1) + '. ' + html_(a) +
           '</td><td style="padding:10px 12px;border-bottom:1px solid #e6eadf;color:#55635a;font-size:13px">' + html_(TIPO[a]) + '</td></tr>';
  }).join('');
  var recomendacao =
    '<p>Perfil <b>' + NOME_PERFIL[rec.perfil] + '</b>, ' + (rec.reserva ? 'com' : 'sem') + ' reserva de emergência. Estes são os seus 5 ativos:</p>' +
    '<table style="border-collapse:collapse;width:100%;margin:6px 0 14px">' + itens + '</table>' +
    (rec.ajustado ? '<p>Suas respostas indicam perfil arrojado. Como você ainda não tem reserva de emergência, a recomendação segue a do perfil moderado.</p>' : '') +
    (rec.reserva ? '' : '<p><b>Reserva primeiro.</b> Monte a sua reserva de emergência no Tesouro Selic antes de comprar os outros ativos.</p>');
  var aviso = '<p style="color:#8a958d;font-size:11.5px;margin-top:24px">São ativos que a Notorius considera interessantes para o seu perfil no momento atual, sem percentual de alocação. Rentabilidade passada não é garantia de rentabilidade futura.</p>';
  var estilo = 'font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#1c2a20;font-size:15px;line-height:1.5';
  var bonus = BONUS.filter(function (b) { return b.url; }).map(function (b, i) {
    return '<p style="margin:18px 0 0"><b>Bônus ' + (i + 1) + ': ' + html_(b.titulo) + '</b><br>' + html_(b.texto) + '</p>' + botao_(b.url, b.botao);
  }).join('');

  var corpo =
    '<div style="' + estilo + '">' +
    '<p>' + (primeiro ? 'Olá, ' + html_(primeiro) + '.' : 'Olá.') + '</p>' +
    '<p>' + (pago ? 'Seu pagamento foi aprovado. ' : '') + 'Suas 5 recomendações estão prontas. Aqui está o resultado do seu Raio-X do patrimônio.</p>' + recomendacao +
    botao_(link, 'Abrir minha recomendação completa') +
    '<p>Na página você encontra os seus bônus e a explicação de cada ativo. A recomendação também vai em PDF, em anexo.</p>' +
    (bonus ? '<h3 style="margin:26px 0 0;color:#0E2213">Seus bônus</h3>' + bonus : '') +
    '<p>Felipe Guimarães<br><span style="color:#55635a">Analista CNPI · Notorius Wealth</span></p>' + aviso + '</div>';

  var msg = { to: email, name: REMETENTE, subject: (primeiro ? primeiro + ', seus' : 'Seus') + ' 5 ativos e bônus do Raio-X', htmlBody: corpo };
  try {   // o anexo é um extra: se a conversão para PDF falhar, o e-mail vai mesmo assim
    var pdf = '<html><body><div style="' + estilo + '"><h2 style="color:#0E2213">Notorius Wealth · Recomendação' +
              (primeiro ? ' de ' + html_(primeiro) : '') + '</h2>' + recomendacao + aviso + '</div></body></html>';
    msg.attachments = [Utilities.newBlob(pdf, 'text/html', 'recomendacao.html').getAs('application/pdf').setName('Recomendacao-Notorius.pdf')];
  } catch (err) { console.error(err); }
  MailApp.sendEmail(msg);
}

/** Rode uma vez depois do setup: confere a regra, grava um lead de exemplo, simula a compra e manda o e-mail para você. */
function teste() {
  var r = recomendacao_('arrojado', false);
  if (r.perfil !== 'moderado' || r.ativos[0] !== 'Tesouro Selic') throw new Error('Trava da reserva falhou');
  if (recomendacao_('constructor', true) !== null) throw new Error('Perfil inválido passou');
  Object.keys(REC).forEach(function (p) {
    Object.keys(REC[p]).forEach(function (k) {
      if (REC[p][k].length !== 5 || !REC[p][k].every(function (a) { return TIPO[a]; })) throw new Error('REC inválido: ' + p + '/' + k);
    });
  });
  if (limpa_('=1+1', 10) !== "'=1+1") throw new Error('Fórmula não foi neutralizada');
  var eu = Session.getActiveUser().getEmail();
  registrar_({
    nome: 'Lead Gratuito', email: eu, telefone: '5511988888888', perfil: 'conservador', reserva: true, nota: 60,
    respostas: {}, funil: 'brigadeiro', variante: 'teste'
  });
  registrar_({
    nome: 'Lead de Teste', email: eu, telefone: '5511999999999', perfil: 'arrojado', reserva: false, nota: 47,
    respostas: { p10: 'R$ 10 a 50 mil' }, utm_source: 'teste', variante: 'teste'
  });
  compra_({
    order_id: 'teste-' + Date.now(), order_status: 'paid', webhook_event_type: 'order_approved',
    Customer: { full_name: 'Lead de Teste', email: eu, mobile: '+5511999999999' }, TrackingParameters: {}
  });
}
