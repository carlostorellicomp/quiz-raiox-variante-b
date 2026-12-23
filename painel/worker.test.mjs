import assert from 'node:assert';
import w, { recomendacao, emailOk, telOk, link, montaEmail, html } from './worker.js';

const r = recomendacao('arrojado', false);
assert.equal(r.perfil, 'moderado'); assert.equal(r.ativos[0], 'Tesouro Selic'); assert.equal(r.ajustado, true);
assert.equal(recomendacao('constructor', true), null);
assert.equal(emailOk(' A@B.com '), 'a@b.com'); assert.equal(emailOk('x@y'), '');
assert.equal(telOk('+55 (11) 99999-0000'), '5511999990000'); assert.equal(telOk('123'), '');
assert.equal(link('Ana <b> Silva', recomendacao('conservador', true)), 'https://raiox.onenegociosdigitais.com/?r=1&perfil=conservador&reserva=sim&nome=Ana');
const m = montaEmail('<script>x', recomendacao('moderado', false), true);
assert.ok(!m.html.includes('<script>') && !m.subject.includes('<') && m.html.includes('Reserva primeiro') && m.html.includes('invite.kraken.com'));
assert.equal(html('<"&>'), '&lt;&quot;&amp;&gt;');

// Banco e Resend simulados: cadastro, gratuito sem repetir, compra, pedido repetido, chave errada.
const rows = []; const enviados = [];
const DB = { prepare(sql) { let a = []; const st = {
  bind(...x) { a = x; return st; },
  async first() {
    if (sql.includes("enviado LIKE")) return rows.find(l => l.email === a[0] && String(l.enviado).startsWith('Sim')) || null;
    if (sql.includes('WHERE pedido')) return rows.find(l => l.pedido === a[0]) || null;
    if (sql.includes('WHERE email')) return [...rows].reverse().find(l => l.email === a[0]) || null;
    if (sql.includes('WHERE tel')) return [...rows].reverse().find(l => l.tel === a[0]) || null;
  },
  async run() {
    if (sql.startsWith('INSERT')) { const c = sql.match(/\(([^)]+)\)/)[1].split(','); const o = { id: rows.length + 1 }; c.forEach((k, i) => o[k] = a[i]); rows.push(o); }
    else { const l = rows.find(x => x.id === a[3]); Object.assign(l, { status: 'Comprou', enviado: a[0], pedido: a[1], link: a[2] }); }
  },
  async all() { return { results: [...rows].reverse() }; } }; return st; } };
globalThis.fetch = async (u, o) => { enviados.push(JSON.parse(o.body)); return { ok: true }; };
const env = { DB, RESEND_KEY: 'x', CHAVE: 'kiw', PAINEL: 'pan' };
const post = (q, b) => w.fetch(new Request('https://x/' + q, { method: 'POST', body: JSON.stringify(b) }), env);

await post('', { nome: 'Ana Teste', email: 'ana@x.com', telefone: '5511999990000', perfil: 'moderado', reserva: false, nota: 42, respostas: { p10: 'R$ 10 mil' } });
assert.equal(rows[0].status, 'Novo'); assert.equal(enviados.length, 0);
await post('', { nome: 'Bia', email: 'bia@x.com', telefone: '5511988880000', perfil: 'conservador', reserva: true, funil: 'brigadeiro' });
await post('', { nome: 'Bia', email: 'bia@x.com', telefone: '5511988880000', perfil: 'conservador', reserva: true, funil: 'brigadeiro' });
assert.equal(enviados.length, 1); assert.equal(rows[1].status, 'Gratuito'); assert.equal(rows[2].enviado, 'Sim (já tinha recebido)');
const venda = { order_id: 'p1', order_status: 'paid', Customer: { full_name: 'Ana Teste', email: 'ana@x.com', mobile: '+5511999990000' }, TrackingParameters: {} };
await post('?k=errada', venda); assert.equal(enviados.length, 1);
await post('?k=kiw', venda); await post('?k=kiw', venda);
assert.equal(enviados.length, 2); assert.equal(rows[0].status, 'Comprou'); assert.ok(rows[0].link.includes('perfil=moderado&reserva=nao'));
assert.deepEqual(enviados[1].to, ['ana@x.com']);
await post('?k=kiw', { order_id: 'p2', order_status: 'paid', Customer: { email: 'novo@x.com' }, TrackingParameters: { sck: 'perfil_arrojado.res_sim' } });
assert.equal(enviados.length, 3); assert.equal(rows[3].perfil, 'arrojado');
await post('?k=kiw', { order_id: 'p3', order_status: 'refunded', Customer: { email: 'z@x.com' } }); assert.equal(enviados.length, 3);
assert.equal(await (await w.fetch(new Request('https://x/?p=errada'), env)).text(), 'ok');
const pagina = await (await w.fetch(new Request('https://x/?p=pan'), env)).text();
assert.ok(pagina.includes('ana@x.com') && pagina.includes('wa.me/5511999990000'));
await post('?k=kiw', { order_id: 'p4', order_status: 'paid', Customer: { full_name: 'Lia', email: 'lia@x.com' }, TrackingParameters: { sck: 'lp_a' } });
assert.equal(enviados.length, 4); assert.ok(enviados[3].html.includes('?pos=1')); assert.equal(rows[4].enviado, 'Sim (sem perfil: link das perguntas)');
console.log('ok');
