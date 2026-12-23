/**
 * Leads e e-mail do quiz Raio-X — Cloudflare Worker + D1 + Resend. Substitui o painel.gs (Google).
 *
 *   POST /            cadastro do quiz: grava o lead ("Novo"). No funil gratuito grava "Gratuito" e manda o e-mail.
 *   POST /?k=CHAVE    aviso "compra aprovada" da Kiwify: marca "Comprou" e manda o e-mail com o link da recomendação.
 *   GET  /?p=PAINEL   painel do time comercial: lista de leads com link de WhatsApp.
 *
 * Publicar depois de editar: npx wrangler deploy (nesta pasta). Teste das regras: node worker.test.mjs
 */

const PAGINA = 'https://raiox.onenegociosdigitais.com/';
const DE = 'Notorius Wealth <raiox@noreply.onenegociosdigitais.com>';
const FUNIS_GRATIS = ['brigadeiro'];   // CONFIG.funilGratis no index.html

// Mesmos links de CONFIG.bonus no index.html.
const BONUS = [
  { titulo: 'Abra sua conta com benefícios na Kraken', texto: 'Utilize o link para ter cashback e bônus em Bitcoin.', url: 'https://invite.kraken.com/J7oX/umwyjzn7', botao: 'Abrir minha conta na Kraken' },
  { titulo: 'Acesso à comunidade V3 Investimentos', texto: 'Tenha acesso a experts de investimento e tire as suas dúvidas.', url: 'https://chat.whatsapp.com/Ir2fqERSNaH0AIVpgYkuwb', botao: 'Entrar na comunidade' }
];

// Mesma regra do index.html (REC). Se mudar um ativo lá, mude aqui também.
const REC = {
  conservador: { com: ['IAU', 'IVV', 'VT', 'Bitcoin', 'USDC'], sem: ['Tesouro Selic', 'IAU', 'IVV', 'Bitcoin', 'USDC'] },
  moderado: { com: ['IAU', 'QQQ', 'HACK', 'IVV', 'Bitcoin'], sem: ['Tesouro Selic', 'IAU', 'QQQ', 'IVV', 'Bitcoin'] },
  arrojado: { com: ['IAU', 'CELH', 'QQQ', 'Bitcoin', 'Ethereum'] }   // arrojado sem reserva cai no moderado (trava da reserva)
};
const TIPO = {
  'Tesouro Selic': 'Renda fixa · Brasil', 'IAU': 'ETF · ouro', 'IVV': 'ETF · S&P 500', 'VT': 'ETF · ações globais',
  'QQQ': 'ETF · Nasdaq-100', 'HACK': 'ETF · cibersegurança', 'CELH': 'Ação · EUA', 'Bitcoin': 'Cripto',
  'Ethereum': 'Cripto', 'USDC': 'Cripto · dólar digital'
};
const NOME_PERFIL = { conservador: 'Conservador', moderado: 'Moderado', arrojado: 'Arrojado' };

export function recomendacao(perfil, temReserva) {
  if (!Object.prototype.hasOwnProperty.call(REC, perfil)) return null;
  const ajustado = perfil === 'arrojado' && !temReserva;
  if (ajustado) perfil = 'moderado';
  return { perfil, reserva: temReserva, ajustado, ativos: REC[perfil][temReserva ? 'com' : 'sem'] };
}
export function emailOk(v) {
  const t = String(v || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t) && t.length <= 120 ? t : '';
}
export function telOk(v) {
  const t = String(v || '').replace(/\D/g, '');
  return t.length >= 12 && t.length <= 13 ? t : '';
}
export function limpa(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
}
export function html(t) {
  return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
// Só letras: o nome vem do formulário e entra no assunto do e-mail e no link.
function primeiroNome(nome) { return String(nome || '').split(' ')[0].replace(/[^A-Za-zÀ-ÿ'-]/g, '').slice(0, 30); }

/** Endereço da página de recomendação do cliente: vai no e-mail e na coluna "Recomendação" do painel. */
export function link(nome, rec) {
  const p = primeiroNome(nome);
  return PAGINA + '?r=1&perfil=' + rec.perfil + '&reserva=' + (rec.reserva ? 'sim' : 'nao') + (p ? '&nome=' + encodeURIComponent(p) : '');
}

function botao(url, texto) {
  return '<p style="margin:14px 0 22px"><a href="' + html(url) + '" style="background:#A8E63A;color:#0E2213;font-weight:700;text-decoration:none;padding:14px 22px;border-radius:10px;display:inline-block">' + html(texto) + '</a></p>';
}

/** pago = true: e-mail de quem comprou. false: funil gratuito. rec = null: comprou pela LP, sem quiz; o e-mail leva o link das perguntas. */
export function montaEmail(nome, rec, pago) {
  const p = primeiroNome(nome);
  if (!rec) return {
    subject: (p ? p + ', falta' : 'Falta') + ' 1 passo para os seus 5 ativos',
    html: '<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#1c2a20;font-size:15px;line-height:1.5"><p>' + (p ? 'Olá, ' + html(p) + '.' : 'Olá.') + '</p>' +
      '<p>Seu pagamento foi aprovado. Responda 12 perguntas rápidas sobre o seu perfil e veja na hora os 5 ativos certos para você, com os seus bônus.</p>' +
      botao(PAGINA + '?pos=1', 'Responder e ver meus 5 ativos') +
      '<p>Felipe Guimarães<br><span style="color:#55635a">Analista CNPI · Notorius Wealth</span></p>' +
      '<p style="color:#8a958d;font-size:11.5px;margin-top:24px">Investimentos envolvem riscos. Rentabilidade passada não garante rentabilidade futura. A decisão de investir é sua.</p></div>'
  };
  const itens = rec.ativos.map((a, i) =>
    '<tr><td style="padding:10px 12px;border-bottom:1px solid #e6eadf;font-weight:700;color:#0E2213">' + (i + 1) + '. ' + html(a) +
    '</td><td style="padding:10px 12px;border-bottom:1px solid #e6eadf;color:#55635a;font-size:13px">' + html(TIPO[a]) + '</td></tr>').join('');
  const bonus = BONUS.filter(b => b.url).map((b, i) =>
    '<p style="margin:18px 0 0"><b>Bônus ' + (i + 1) + ': ' + html(b.titulo) + '</b><br>' + html(b.texto) + '</p>' + botao(b.url, b.botao)).join('');
  const corpo =
    '<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#1c2a20;font-size:15px;line-height:1.5">' +
    '<p>' + (p ? 'Olá, ' + html(p) + '.' : 'Olá.') + '</p>' +
    '<p>' + (pago ? 'Seu pagamento foi aprovado. ' : '') + 'Seus 5 ativos estão prontos.</p>' +
    botao(link(nome, rec), 'Abrir minha recomendação completa') +
    '<p>Estes são os seus 5 ativos:</p>' +
    '<table style="border-collapse:collapse;width:100%;margin:6px 0 14px">' + itens + '</table>' +
    (rec.reserva ? '' : '<p><b>Reserva primeiro.</b> Monte a sua reserva de emergência no Tesouro Selic antes de comprar os outros ativos.</p>') +
    '<p>Na página você encontra a explicação de cada ativo e pode baixar a recomendação em PDF.</p>' +
    (bonus ? '<h3 style="margin:26px 0 0;color:#0E2213">Seus bônus</h3>' + bonus : '') +
    '<p>Felipe Guimarães<br><span style="color:#55635a">Analista CNPI · Notorius Wealth</span></p>' +
    '<p style="color:#8a958d;font-size:11.5px;margin-top:24px">São ativos que a Notorius considera interessantes para o seu perfil no momento atual, sem percentual de alocação. Investimentos envolvem riscos. Rentabilidade passada não garante rentabilidade futura. A decisão de investir é sua.</p></div>';
  return { subject: (p ? p + ', seus' : 'Seus') + ' 5 ativos e bônus', html: corpo };
}

async function enviar(env, nome, email, rec, pago) {
  const m = montaEmail(nome, rec, pago);
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: DE, to: [email], subject: m.subject, html: m.html })
    });
    if (r.ok) return 'Sim';
    console.error('resend', r.status, await r.text());
  } catch (err) { console.error(err); }
  return 'Erro (enviar manualmente)';
}

const CAMPOS = ['data', 'nome', 'email', 'tel', 'perfil', 'reserva', 'ajustado', 'nota', 'investido', 'status', 'origem', 'campanha', 'anuncio', 'variante', 'enviado', 'pedido', 'link', 'funil'];
function inserir(env, o) {
  return env.DB.prepare('INSERT INTO leads (' + CAMPOS.join(',') + ') VALUES (' + CAMPOS.map(() => '?').join(',') + ')')
    .bind(...CAMPOS.map(c => o[c] == null ? null : o[c])).run();
}
function campoRec(rec) {
  return rec ? { perfil: rec.perfil, reserva: rec.reserva ? 1 : 0, ajustado: rec.ajustado ? 1 : 0 } : { perfil: '', reserva: null, ajustado: 0 };
}

/** Cadastro do quiz. Tudo que chega aqui vem da internet, nada é usado sem validar. */
async function registrar(env, d) {
  const email = emailOk(d.email), tel = telOk(d.telefone);
  if (!email && !tel) return;
  const rec = recomendacao(String(d.perfil || ''), d.reserva === true);
  const gratis = FUNIS_GRATIS.includes(String(d.funil || '').toLowerCase());
  const nome = limpa(d.nome, 60);
  let enviado = '';
  if (gratis) {
    // Um e-mail por endereço: quem refaz o quiz (ou usa o formulário para disparar e-mails) não recebe de novo.
    const ja = email && await env.DB.prepare("SELECT 1 FROM leads WHERE email=? AND enviado LIKE 'Sim%' LIMIT 1").bind(email).first();
    if (!email) enviado = 'Não (sem e-mail)';
    else if (!rec) enviado = 'Não (perfil não encontrado, enviar manualmente)';
    else if (ja) enviado = 'Sim (já tinha recebido)';
    else enviado = await enviar(env, nome, email, rec, false);
  }
  await inserir(env, {
    data: new Date().toISOString(), nome, email, tel, ...campoRec(rec),
    nota: Math.max(0, Math.min(100, parseInt(d.nota, 10) || 0)), investido: limpa((d.respostas || {}).p10, 40),
    status: gratis ? 'Gratuito' : 'Novo', origem: limpa(d.utm_source, 80), campanha: limpa(d.utm_campaign, 120),
    anuncio: limpa(d.utm_content, 120), variante: limpa(d.variante, 40), enviado, pedido: '',
    link: gratis && rec ? link(nome, rec) : '', funil: gratis ? String(d.funil).toLowerCase() : 'principal'
  });
}

/** Aviso da Kiwify. Só "compra aprovada" gera entrega; o resto é ignorado. */
async function compra(env, d) {
  if (d.order_status !== 'paid' && d.webhook_event_type !== 'order_approved') return;
  const c = d.Customer || {}, t = d.TrackingParameters || {};
  const email = emailOk(c.email), tel = telOk(c.mobile), pedido = limpa(d.order_id, 60);
  // A Kiwify reenvia o aviso quando não recebe resposta: o mesmo pedido não gera dois e-mails.
  if (pedido && await env.DB.prepare('SELECT 1 FROM leads WHERE pedido=? LIMIT 1').bind(pedido).first()) return;

  // Acha o cadastro do quiz pelo e-mail; se o comprador usou outro e-mail no checkout, pelo WhatsApp.
  let l = email ? await env.DB.prepare('SELECT * FROM leads WHERE email=? ORDER BY id DESC LIMIT 1').bind(email).first() : null;
  if (!l && tel) l = await env.DB.prepare('SELECT * FROM leads WHERE tel=? ORDER BY id DESC LIMIT 1').bind(tel).first();

  let rec = l && l.perfil ? recomendacao(l.perfil, l.reserva === 1) : null;
  if (!rec) {   // sem cadastro: o perfil vem no link do checkout (sck = perfil_moderado.res_sim)
    const sck = String(t.sck || ''), mp = sck.match(/perfil_([a-z]+)/), mr = sck.match(/res_(sim|nao)/);
    rec = recomendacao(mp ? mp[1] : '', !!mr && mr[1] === 'sim');
  }
  const nome = limpa(c.full_name || c.first_name || (l ? l.nome : ''), 60);
  const url = rec ? link(nome, rec) : '';
  let enviado;
  if (!email) enviado = 'Não (sem e-mail)';
  else {
    enviado = await enviar(env, nome, email, rec, true);
    if (!rec && enviado === 'Sim') enviado = 'Sim (sem perfil: link das perguntas)';   // compra pela LP, sem quiz
  }

  if (l) {
    await env.DB.prepare("UPDATE leads SET status='Comprou', enviado=?, pedido=?, link=? WHERE id=?").bind(enviado, pedido, url, l.id).run();
  } else {
    await inserir(env, {
      data: new Date().toISOString(), nome, email, tel, ...campoRec(rec), nota: null, investido: '', status: 'Comprou',
      origem: limpa(t.utm_source, 80), campanha: limpa(t.utm_campaign, 120), anuncio: limpa(t.utm_content, 120),
      variante: limpa(t.src, 40), enviado, pedido, link: url, funil: 'principal'
    });
  }
}

async function painel(env) {
  // shortcut: mostra os 2000 leads mais recentes, sem paginação nem edição de status; trocar quando o volume passar disso.
  const { results } = await env.DB.prepare('SELECT * FROM leads ORDER BY id DESC LIMIT 2000').all();
  const linhas = results.map(l => '<tr><td>' + html(String(l.data || '').slice(0, 16).replace('T', ' ')) + '</td><td>' + html(l.nome) + '</td><td>' + html(l.email) +
    '</td><td>' + (l.tel ? '<a href="https://wa.me/' + html(l.tel) + '" target="_blank" rel="noopener">+' + html(l.tel) + '</a>' : '') +
    '</td><td>' + html(l.status) + '</td><td>' + html(l.funil) + '</td><td>' + html(l.perfil ? NOME_PERFIL[l.perfil] + (l.ajustado ? ' (era arrojado)' : '') + (l.reserva ? ' · com reserva' : ' · sem reserva') : '') +
    '</td><td>' + html(l.nota) + '</td><td>' + html(l.investido) + '</td><td>' + html(l.enviado) +
    '</td><td>' + (l.link ? '<a href="' + html(l.link) + '" target="_blank" rel="noopener">abrir</a>' : '') +
    '</td><td>' + html([l.origem, l.campanha, l.anuncio].filter(Boolean).join(' / ')) + '</td></tr>').join('');
  return new Response('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Leads Raio-X</title>' +
    '<style>body{font:14px Arial,sans-serif;margin:16px;color:#1c2a20}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #dde3d8;padding:8px;text-align:left;white-space:nowrap}th{background:#0E2213;color:#A8E63A;position:sticky;top:0}div{overflow:auto}</style>' +
    '<h1>Leads Raio-X (' + results.length + ')</h1><p>Horário em UTC (Brasília = 3 horas a menos). "Novo" = cadastrou e não comprou.</p><div><table><tr><th>Data</th><th>Nome</th><th>E-mail</th><th>WhatsApp</th><th>Status</th><th>Funil</th><th>Perfil</th><th>Nota</th><th>Investido</th><th>E-mail enviado</th><th>Recomendação</th><th>Origem</th></tr>' +
    linhas + '</table></div></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

export default {
  async fetch(req, env) {
    const q = new URL(req.url).searchParams;
    if (req.method === 'GET') {
      return q.get('p') && q.get('p') === env.PAINEL ? painel(env) : new Response('ok');
    }
    if (req.method !== 'POST') return new Response('ok');
    try {
      const texto = await req.text();
      if (texto.length > 20000) return new Response('ok');
      const d = JSON.parse(texto), k = q.get('k');
      // Só a Kiwify conhece a chave: sem ela ninguém dispara o e-mail de compra.
      if (k) { if (k === env.CHAVE) await compra(env, d); }
      else await registrar(env, d);
    } catch (err) { console.error(err); }
    return new Response('ok');   // sempre 200: o quiz não espera resposta e a Kiwify não fica reenviando
  }
};
