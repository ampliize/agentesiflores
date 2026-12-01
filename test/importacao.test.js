// Loja real: importação dos dados da iFlores, conexão com teste de acesso, avaliações e rotinas
// que não repetem. Sempre com duas lojas, para provar que nada passa de uma para a outra.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMemoryStore, db, comLoja } from '../src/core/store.js';
import { init, rotinas } from '../src/core/index.js';
import { ativarContexto } from '../src/server/contexto.js';
import { handle } from '../src/core/api.js';
import { setHired } from '../src/core/team.js';
import { gerarRecomendacoes } from '../src/core/agents/alex-analise.js';
import { addDays, localDate } from '../src/core/util.js';
import { enfileirar } from '../src/core/outbox.js';

delete process.env.ANTHROPIC_API_KEY;
const A = 'loja_real_a'; const B = 'loja_real_b';
const api = (t, method, path, body) => comLoja(t, () => handle({ method, path, body, tenantId: t }));
let srv; let falharPing = false; let catalogoChamado = 0;

const novaLoja = (id, nome) => db().put('tenants', { id, tenant_id: id, name: nome, status: 'active', demo: false,
  plano: { agentes: { alex: true, mari: true, caio: true, sol: true } }, iflores: { base_url: '', token: '', connected: false }, integrations: {}, webhook: { url: '', enabled: false } });

/** Três semanas de números: o buquê 101 vende bem, o 103 recebe visitas e quase não vende. */
function pacote() {
  const hoje = localDate(); const dias = [];
  for (let d = 21; d >= 1; d--) {
    dias.push({ data: addDays(hoje, -d), visitas: 60, carrinhos: 6, checkouts: 4, pedidos: 3, faturamento: 450,
      visitas_pagina: { home: 35, categoria: 15, produto: 10 }, vendas: { 101: 2, 102: 1 }, buscas: { 101: 8, 102: 6, 103: 9 } });
  }
  return {
    insumos: [{ id: 'i1', nome: 'Rosa vermelha', unidade: 'haste', custo: 3.2, tipo: 'flor', perda_pct: 12, estoque: 40 }, { id: 'i2', nome: 'Papel kraft', unidade: 'folha', custo: 1.2, tipo: 'embalagem', estoque: 100 }],
    produtos: [
      { id: 101, nome: 'Buquê Paixão 12 Rosas', preco: 199.9, categoria: 'Buquês', descricao: 'Doze rosas vermelhas.', composicao: [{ insumo_id: 'i1', qtd: 12 }, { insumo_id: 'i2', qtd: 2 }] },
      { id: 102, nome: 'Mini Buquê do Dia', preco: 79.9, categoria: 'Buquês', descricao: 'Mini buquê sortido.', custo: 25 },
      { id: 103, nome: 'Arranjo Elegance', preco: 259.9, categoria: 'Arranjos', descricao: 'Arranjo alto.', custo: 90 },
    ],
    configuracoes: { corte_mesmo_dia: '14:00', fretes: [{ bairro: 'Centro', valor: 10, ativo: true }], destaques_home: [102] },
    dias,
    clientes: [{ id: 'c1', telefone: '(79) 99999-1111', nome: 'Paula Reis', aceita_marketing: true }],
    pedidos: [{ id: 'p1', numero: 501, telefone: '79999991111', cliente_nome: 'Paula Reis', itens: [{ produto_id: 101, nome: 'Buquê Paixão 12 Rosas', preco: 199.9, qtd: 1 }], total: 199.9, status: 'pago', pago: true }],
  };
}

before(async () => {
  ativarContexto(); init(createMemoryStore());
  await novaLoja(A, 'Flores Reais A'); await novaLoja(B, 'Flores Reais B');
  srv = http.createServer((req, res) => {
    const json = (code, x) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
    if (req.headers.authorization !== 'Bearer tok-real') return json(401, {});
    if (req.url === '/v1/store') return falharPing ? json(500, {}) : json(200, { id: 'x', nome: 'Flores Reais B' });
    if (req.url === '/v1/catalog') { catalogoChamado++; const { insumos, produtos, configuracoes } = pacote(); return json(200, { insumos, produtos: produtos.slice(0, 2), configuracoes }); }
    if (req.url.startsWith('/v1/analytics/diario')) return json(200, { dias: pacote().dias.slice(-14) });
    if (req.url.startsWith('/v1/sync')) return json(200, { cursor: 'c1', clientes: [], pedidos: [] });
    return json(404, {});
  }).listen(0);
  await new Promise((r) => srv.on('listening', r));
});
after(() => srv.close());

test('importação: ids da iFlores viram ids da loja, e a outra loja não vê nada', async () => {
  const r = await api(A, 'POST', '/importar', pacote());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual({ ...r.body, configuracoes: undefined }, { produtos: 3, insumos: 2, dias: 21, clientes: 1, pedidos: 1, configuracoes: undefined });
  const prods = (await api(A, 'GET', '/loja/produtos')).body;
  assert.equal(prods.length, 3);
  assert.ok(prods.every((p) => p.id.startsWith(`${A}:ifl:`)));
  const paixao = prods.find((p) => p.nome.startsWith('Buquê Paixão'));
  assert.equal(paixao.composicao[0].insumo_id, `${A}:ifl:i1`, 'composição aponta para o insumo da loja');
  assert.ok(paixao.margem.cmv > 0, 'a margem já sai da ficha técnica importada');
  const cfg = (await api(A, 'GET', '/loja/configuracoes')).body;
  assert.equal(cfg.corte_mesmo_dia, '14:00');
  assert.deepEqual(cfg.destaques_home, [`${A}:ifl:102`]);
  const dia = await comLoja(A, () => db().get('dias', `${A}:${addDays(localDate(), -1)}`));
  assert.equal(dia.vendas[`${A}:ifl:101`], 2, 'vendas por produto com o id da loja');
  const pedido = (await api(A, 'GET', '/pedidos')).body[0];
  assert.equal(pedido.itens[0].produto_id, `${A}:ifl:101`);
  // a loja B continua vazia
  assert.equal((await api(B, 'GET', '/loja/produtos')).body.length, 0);
  assert.equal((await api(B, 'GET', '/pedidos')).body.length, 0);
  assert.equal((await api(B, 'GET', '/crm/contatos')).body.length, 0);
});

test('o Alex recomenda a partir dos dados importados, só com produtos da própria loja', async () => {
  const recs = await comLoja(A, () => gerarRecomendacoes(A));
  assert.ok(recs.length >= 1, 'há sinais para analisar');
  for (const r of recs) {
    if (r.acompanhamento.metrica?.produto_id) assert.ok(r.acompanhamento.metrica.produto_id.startsWith(`${A}:`));
    for (const id of r.autorizacao.acao?.params?.ids || []) assert.ok(id.startsWith(`${A}:`));
  }
  const resp = (await api(A, 'POST', '/agentes/alex/conversar', { texto: 'O que mudou em relação à semana passada?' })).body;
  assert.match(resp.texto, /Últimos 7 dias/);
});

test('importação recusa dados sem o mínimo, sem gravar pela metade a parte inválida', async () => {
  const r = await api(A, 'POST', '/importar', { produtos: [{ id: 9, nome: 'Sem preço' }] });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /preço/);
});

test('conectar a iFlores testa o acesso e já traz catálogo e números', async () => {
  const base = `http://127.0.0.1:${srv.address().port}`;
  falharPing = true;
  const ruim = await api(B, 'PUT', '/integracoes/iflores', { base_url: base, token: 'tok-real' });
  assert.equal(ruim.body.ok, false);
  assert.match(ruim.body.mensagem, /Não consegui acessar/);
  assert.equal((await comLoja(B, () => db().get('tenants', B))).iflores.connected, false, 'não marca como conectada sem acesso');
  falharPing = false;
  const bom = await api(B, 'PUT', '/integracoes/iflores', { base_url: base, token: 'tok-real' });
  assert.equal(bom.body.ok, true, JSON.stringify(bom.body));
  assert.equal(bom.body.primeira_carga.catalogo.produtos, 2);
  assert.equal(bom.body.primeira_carga.numeros.importados, 14);
  assert.ok((await api(B, 'GET', '/loja/produtos')).body.every((p) => p.id.startsWith(`${B}:ifl:`)));
  assert.equal((await api(A, 'GET', '/loja/produtos')).body.length, 3, 'a loja A não foi tocada');
});

test('catálogo não sobrescreve uma alteração do Alex que ainda não chegou à iFlores', async () => {
  const antes = catalogoChamado;
  await comLoja(B, () => enfileirar(B, 'alteracao.aplicar', { change_id: 'x', descricao: 'teste', ops: [{ coll: 'products', id: `${B}:ifl:101`, before: { external_id: '101', preco: 10 }, after: { external_id: '101', preco: 12 } }] }));
  const feitos = await comLoja(B, () => rotinas(B, { forcar: true }));
  assert.ok(feitos.includes('catalogo'));
  assert.equal(catalogoChamado, antes, 'o catálogo não foi puxado enquanto há alteração pendente');
});

test('avaliações das respostas ficam na loja que avaliou', async () => {
  const r = await api(A, 'POST', '/feedback', { agente: 'alex', pergunta: 'p', resposta: 'r', util: false, comentario: 'faltou o produto' });
  assert.equal(r.status, 200);
  assert.equal((await api(A, 'GET', '/feedback')).body.length, 1);
  assert.equal((await api(B, 'GET', '/feedback')).body.length, 0);
  assert.equal((await api(A, 'POST', '/feedback', { util: 'sim' })).status, 400);
});

test('rotinas não se repetem dentro do intervalo, mesmo depois de o processo reiniciar', async () => {
  const C = 'loja_rotina';
  await novaLoja(C, 'Rotinas');
  await setHired(C, 'caio', true); await setHired(C, 'mari', true);
  const t0 = new Date();
  const primeira = await comLoja(C, () => rotinas(C, { agora: t0 }));
  assert.ok(primeira.includes('caio') && primeira.includes('mari:plano'), primeira.join(','));
  // o estado está no banco: uma nova chamada 10 minutos depois não repete as rotinas longas
  const segunda = await comLoja(C, () => rotinas(C, { agora: new Date(t0.getTime() + 10 * 60e3) }));
  assert.ok(!segunda.includes('caio') && !segunda.includes('mari:plano'), segunda.join(','));
  assert.ok(segunda.includes('automacoes'));
  const estado = await comLoja(C, () => db().get('rotinas_estado', `${C}:rotinas`));
  assert.equal(estado.tenant_id, C);
});

test('loja real recém-criada (sem dados) não quebra em nenhuma tela nem nas perguntas ao Alex', async () => {
  const V = 'loja_vazia_real';
  await novaLoja(V, 'Loja Nova');
  const rotas = ['/me', '/equipe', '/atividade', '/resultados', '/tarefas', '/loja/produtos', '/loja/insumos', '/loja/configuracoes', '/loja/alteracoes',
    '/alex/resumo', '/alex/semana', '/alex/compras', '/alex/recomendacoes', '/financas', '/pedidos', '/conteudo/posts', '/conteudo/fotos', '/anuncios',
    '/crm/contatos', '/crm/funil', '/crm/sincronizacao', '/automacoes', '/automacoes/execucoes', '/conexao', '/feedback', '/agentes/alex/config'];
  for (const r of rotas) {
    const res = await api(V, 'GET', r);
    assert.ok(res.status < 500, `${r} → ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  }
  for (const texto of ['Minhas vendas caíram. O que devo fazer?', 'O que mudou em relação à semana passada?', 'Qual produto devo divulgar esta semana?',
    'Vale a pena fazer uma promoção?', 'Quanto de rosa vermelha devo comprar?', 'o que devo fazer?', 'resumo do dia', 'Desfaça a última alteração']) {
    const res = await api(V, 'POST', '/agentes/alex/conversar', { texto });
    assert.equal(res.status, 200, `${texto} → ${JSON.stringify(res.body).slice(0, 200)}`);
    assert.ok(res.body.texto?.length > 0);
  }
  const feitos = await comLoja(V, () => rotinas(V, { forcar: true }));
  const erros = (await api(V, 'GET', '/atividade')).body.filter((a) => /Erro na rotina/.test(a.message));
  assert.deepEqual(erros.map((e) => e.message), [], `rotinas: ${feitos.join(',')}`);
});

test('conexão com a iFlores recusa resposta vazia com mensagem clara', async () => {
  const { IFloresClient } = await import('../src/core/integrations/iflores.js');
  const http = await import('node:http');
  const srv = http.createServer((_q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(); }).listen(0);
  try {
    const cli = new IFloresClient({ iflores: { base_url: `http://127.0.0.1:${srv.address().port}`, token: 'x' } });
    await assert.rejects(() => cli.ping(), /sem conteúdo/);
  } finally { srv.close(); }
});
