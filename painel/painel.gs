/**
 * Painel de leads do quiz Raio-X — Google Planilhas + Apps Script.
 *
 * O quiz envia cada cadastro para este script. Ele:
 *   1. grava o lead na aba "Leads" (o painel do time comercial);
 *   2. manda para o lead um e-mail com a recomendação do perfil dele.
 *
 * Instalação (uma vez):
 *   1. Crie uma planilha no Google Planilhas com a conta que vai enviar os e-mails.
 *   2. Extensões > Apps Script. Apague o que estiver lá e cole este arquivo inteiro.
 *   3. Escolha a função "setup" e clique em Executar. Autorize quando o Google pedir.
 *   4. Escolha a função "teste" e clique em Executar: aparece uma linha na planilha e chega um e-mail para você.
 *   5. Implantar > Nova implantação > tipo "App da Web" > Executar como: "Eu" > Quem pode acessar: "Qualquer pessoa" > Implantar.
 *   6. Copie a URL que termina em /exec e cole em CONFIG.leadWebhook no index.html do quiz.
 *
 * Depois de editar este código: Implantar > Gerenciar implantações > editar > Versão: "Nova versão". Sem isso a mudança não entra no ar.
 */

var PAGINA = 'https://carlostorellicomp.github.io/quiz-raiox-variante-b/';   // endereço do quiz
var REMETENTE = 'Notorius Wealth';
var ABA = 'Leads';
var STATUS = ['Novo', 'Chamado', 'Respondeu', 'Em negociação', 'Fechou', 'Sem interesse'];
var COLS = ['Data', 'Nome', 'E-mail', 'WhatsApp', 'Chamar', 'Perfil', 'Reserva', 'Ativos', 'Nota', 'Investido',
            'Status', 'Observações', 'Origem', 'Campanha', 'Anúncio', 'Variante', 'E-mail enviado'];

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

/** Cria a aba do painel, o cabeçalho e a lista de status. Pode rodar de novo sem perder dados. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(ABA) || ss.insertSheet(ABA);
  sh.getRange(1, 1, 1, COLS.length).setValues([COLS]).setFontWeight('bold').setBackground('#0E2213').setFontColor('#A8E63A');
  sh.setFrozenRows(1);
  var col = COLS.indexOf('Status') + 1;
  sh.getRange(2, col, sh.getMaxRows() - 1, 1)
    .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUS, true).build());
  if (!sh.getFilter()) sh.getRange(1, 1, sh.getMaxRows(), COLS.length).createFilter();
}

/** Recebe o cadastro do quiz. */
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);   // dois cadastros ao mesmo tempo não escrevem na mesma linha
    registrar_(JSON.parse(e.postData.contents));
  } catch (err) {
    console.error(err);
  } finally {
    lock.releaseLock();
  }
  return ContentService.createTextOutput('ok');
}

function registrar_(d) {
  // Tudo que chega aqui vem da internet: nada é usado sem validar.
  var nome = limpa_(d.nome, 60);
  var email = String(d.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) email = '';
  var tel = String(d.telefone || '').replace(/\D/g, '');
  if (tel.length < 12 || tel.length > 13) tel = '';
  if (!email && !tel) return;

  var rec = recomendacao_(String(d.perfil || ''), d.reserva === true);
  var nota = Math.max(0, Math.min(100, parseInt(d.nota, 10) || 0));
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ABA);

  // Um e-mail por endereço: quem refaz o quiz entra de novo no painel, mas não recebe outro e-mail.
  var repetido = false;
  if (email && sh.getLastRow() > 1) {
    repetido = !!sh.getRange(2, COLS.indexOf('E-mail') + 1, sh.getLastRow() - 1, 1)
      .createTextFinder(email).matchEntireCell(true).findNext();
  }

  var enviado = 'Não (sem e-mail ou perfil)';
  if (email && rec) {
    if (repetido) enviado = 'Não (repetido)';
    else if (MailApp.getRemainingDailyQuota() < 1) enviado = 'Não (cota do dia esgotada)';
    else {
      try { enviarEmail_(nome, email, rec); enviado = 'Sim'; }
      catch (err) { console.error(err); enviado = 'Erro'; }
    }
  }

  var resp = d.respostas || {};
  sh.appendRow([
    new Date(), nome, email, tel ? '+' + tel : '',
    tel ? 'https://wa.me/' + tel : '',   // link puro: fórmula HYPERLINK muda de separador conforme o idioma da planilha
    rec ? NOME_PERFIL[rec.perfil] + (rec.ajustado ? ' (era arrojado)' : '') : '',
    rec ? (rec.reserva ? 'Com reserva' : 'Sem reserva') : '',
    rec ? rec.ativos.join(', ') : '',
    nota, limpa_(resp.p10, 40), 'Novo', '',
    limpa_(d.utm_source, 80), limpa_(d.utm_campaign, 120), limpa_(d.utm_content, 120), limpa_(d.variante, 40), enviado
  ]);
}

/** Texto seguro para a planilha: sem quebra de linha, com limite de tamanho e sem virar fórmula. */
function limpa_(v, max) {
  var t = String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
  return /^[=+\-@]/.test(t) ? "'" + t : t;
}

function html_(t) {
  return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function enviarEmail_(nome, email, rec) {
  var primeiro = nome.replace(/^'/, '').split(' ')[0];
  var link = PAGINA + '?r=1&perfil=' + rec.perfil + '&reserva=' + (rec.reserva ? 'sim' : 'nao') +
             (primeiro ? '&nome=' + encodeURIComponent(primeiro) : '');
  var itens = rec.ativos.map(function (a, i) {
    return '<tr><td style="padding:10px 12px;border-bottom:1px solid #e6eadf;font-weight:700;color:#0E2213">' + (i + 1) + '. ' + html_(a) +
           '</td><td style="padding:10px 12px;border-bottom:1px solid #e6eadf;color:#55635a;font-size:13px">' + html_(TIPO[a]) + '</td></tr>';
  }).join('');
  var avisos =
    (rec.ajustado ? '<p>Suas respostas indicam perfil arrojado. Como você ainda não tem reserva de emergência, a recomendação segue a do perfil moderado.</p>' : '') +
    (rec.reserva ? '' : '<p><b>Reserva primeiro.</b> Monte a sua reserva de emergência no Tesouro Selic antes de comprar os outros ativos.</p>');
  var corpo =
    '<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#1c2a20;font-size:15px;line-height:1.5">' +
    '<p>' + (primeiro ? 'Olá, ' + html_(primeiro) + '.' : 'Olá.') + '</p>' +
    '<p>Este é o resultado do seu Raio-X do patrimônio. Perfil <b>' + NOME_PERFIL[rec.perfil] + '</b>, ' +
    (rec.reserva ? 'com' : 'sem') + ' reserva de emergência. Estes são os seus 5 ativos:</p>' +
    '<table style="border-collapse:collapse;width:100%;margin:6px 0 14px">' + itens + '</table>' + avisos +
    '<p style="margin:22px 0"><a href="' + link + '" style="background:#A8E63A;color:#0E2213;font-weight:700;text-decoration:none;padding:14px 22px;border-radius:10px;display:inline-block">Abrir minha recomendação completa</a></p>' +
    '<p>Na página você encontra a explicação de cada ativo, o botão para baixar em PDF e o acesso à ferramenta.</p>' +
    '<p>Felipe Guimarães<br><span style="color:#55635a">Analista CNPI · Notorius Wealth</span></p>' +
    '<p style="color:#8a958d;font-size:11.5px;margin-top:24px">São ativos que a Notorius considera interessantes para o seu perfil no momento atual, sem percentual de alocação. Rentabilidade passada não é garantia de rentabilidade futura.</p></div>';
  MailApp.sendEmail({
    to: email,
    name: REMETENTE,
    subject: (primeiro ? primeiro + ', seus' : 'Seus') + ' 5 ativos do Raio-X',
    htmlBody: corpo
  });
}

/** Rode uma vez depois do setup: confere a regra, grava um lead de exemplo e manda o e-mail para você. */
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
  registrar_({
    nome: 'Lead de Teste', email: Session.getActiveUser().getEmail(), telefone: '5511999999999',
    perfil: 'arrojado', reserva: false, nota: 47, respostas: { p10: 'R$ 10 a 50 mil' },
    utm_source: 'teste', variante: 'teste'
  });
}
