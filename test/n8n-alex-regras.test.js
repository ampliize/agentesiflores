// Regras do Alex no n8n (n8n/codigo/alex-regras.js) com duas lojas.
// O Code node roda uma loja por vez; aqui provamos que a saída de uma loja só usa os dados dela.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const regras = readFileSync(new URL('../n8n/codigo/alex-regras.js', import.meta.url), 'utf8');
const simulador = readFileSync(new URL('../n8n/codigo/simulador-analytics.js', import.meta.url), 'utf8');

function rodar(lojaId, entrada) {
  const $input = { first: () => ({ json: entrada }) };
  const $ = (nome) => { assert.equal(nome, 'Loja por loja'); return { first: () => ({ json: { loja_id: lojaId } }) }; };
  return new Function('$input', '$', regras)($input, $)[0].json;
}

function somar(dias) {
  const w = { dias_com_dado: dias.length, visitas: 0, carrinhos: 0, checkouts: 0, pedidos: 0, faturamento: 0,
    vendas_por_produto: {}, visitas_por_produto: {}, metricas_indisponiveis: [] };
  for (const d of dias) {
    for (const k of ['visitas', 'carrinhos', 'checkouts', 'pedidos', 'faturamento']) w[k] += d[k];
    for (const [k, v] of Object.entries(d.vendas)) w.vendas_por_produto[k] = (w.vendas_por_produto[k] || 0) + v;
    for (const [k, v] of Object.entries(d.buscas)) w.visitas_por_produto[k] = (w.visitas_por_produto[k] || 0) + v;
  }
  return w;
}

const catalogoA = [
  { external_id: '101', external_coll: 'products', nome: 'Buquê A', preco: 189.9, ativo: true, estoque: 20, ordem: 2, descricao: 'x' },
  { external_id: '102', external_coll: 'products', nome: 'Orquídea A', preco: 149.9, ativo: true, estoque: 8, ordem: 1, descricao: 'x' },
  { external_id: '103', external_coll: 'products', nome: 'Girassóis A', preco: 119.9, ativo: false, estoque: 0, ordem: 3 },
  { external_id: '104', external_coll: 'products', nome: 'Cesta A', preco: 229.9, ativo: true, estoque: null, ordem: 4 },
  { external_id: '201', external_coll: 'addons', nome: 'Cartão A', preco: 9.9, ativo: true },
];

test('simulador + regras: loja A recebe as 4 recomendações, só com produtos dela', () => {
  const r = new Function('$input', simulador)({ first: () => ({ json: { headers: { authorization: 'Bearer t' }, query: { de: '2026-11-21', ate: '2026-12-04' } } }) })[0].json;
  assert.equal(r.status, 200);
  const dias = r.body.dias;
  assert.equal(dias.length, 14);
  const saida = rodar('loja-A', { a: somar(dias.slice(-7)), b: somar(dias.slice(0, 7)), produtos: catalogoA });
  assert.equal(saida.loja_id, 'loja-A');
  assert.deepEqual(saida.recs.map((x) => x.id), ['queda:visitas', 'indisp:103', 'destaque:101', 'semvenda:104']);
  const texto = JSON.stringify(saida.recs);
  assert.ok(!texto.includes('Rosa B') && !texto.includes('901'), 'nenhum dado da loja B');
  for (const rec of saida.recs) {
    assert.ok(rec.dado && rec.interpretacao && rec.recomendacao && rec.acompanhamento.janela_dias === 7);
    if (rec.autorizacao.acao) assert.equal(rec.autorizacao.acao.acao, 'definir_destaques');
  }
  assert.deepEqual(saida.recs[2].autorizacao.acao.params.ids, ['101', '102', '104']);
});

test('duas lojas: a saída de B não usa catálogo nem métricas de A', () => {
  const catalogoB = [{ external_id: '901', external_coll: 'products', nome: 'Rosa B', preco: 50, ativo: true, estoque: 3, ordem: 1 }];
  const semanaB = { dias_com_dado: 7, visitas: 100, carrinhos: 10, checkouts: 5, pedidos: 4, faturamento: 200,
    vendas_por_produto: { '901': 4 }, visitas_por_produto: { '901': 30 }, metricas_indisponiveis: ['buscas'] };
  const saidaB = rodar('loja-B', { a: semanaB, b: semanaB, produtos: catalogoB });
  assert.equal(saidaB.loja_id, 'loja-B');
  const texto = JSON.stringify(saidaB);
  for (const proibido of ['101', '102', '103', '104', 'Buquê A', 'Orquídea A']) assert.ok(!texto.includes(proibido), proibido);
  assert.deepEqual(saidaB.recs, []); // estável e já em primeiro: nada a recomendar
});

test('loja sem métricas não recebe recomendação inventada', () => {
  const s = rodar('loja-C', { a: { dias_com_dado: 0 }, b: null, produtos: catalogoA });
  assert.deepEqual(s.recs, []);
  assert.deepEqual(s.avisos, ['sem_metricas']);
});

test('simulador exige token', () => {
  const r = new Function('$input', simulador)({ first: () => ({ json: { headers: {}, query: {} } }) })[0].json;
  assert.equal(r.status, 401);
});

// ---- casos vistos na primeira loja real (Divina Flor, dez/2026)
const mapearMetricas = readFileSync(new URL('../n8n/codigo/mapear-metricas.js', import.meta.url), 'utf8');
const mapearCatalogo = readFileSync(new URL('../n8n/codigo/mapear-catalogo.js', import.meta.url), 'utf8');
const rodarCode = (code, lojaId, resposta) => new Function('$input', '$', code)(
  { first: () => ({ json: { resposta } }) }, () => ({ first: () => ({ json: { loja_id: lojaId } }) }))[0].json;

test('dia com pedido e 0 visitas vira visitas não medidas (não zero)', () => {
  const s = rodarCode(mapearMetricas, 'loja-A', { metricas_indisponiveis: ['buscas'], dias: [
    { data: '2026-12-03', visitas: 0, carrinhos: 0, checkouts: 0, pedidos: 2, faturamento: 99, vendas: { x: 1 } },
    { data: '2026-12-01', visitas: 0, carrinhos: 0, checkouts: 0, pedidos: 0, faturamento: 0 },
    { data: '2026-11-24', visitas: 67, carrinhos: 4, checkouts: 4, pedidos: 1, faturamento: 134 } ] });
  assert.equal(s.loja_id, 'loja-A');
  assert.equal(s.dias[0].visitas, null);
  assert.deepEqual(s.dias[0].metricas_indisponiveis, ['buscas', 'visitas']);
  assert.equal(s.dias[1].visitas, 0);
  assert.equal(s.dias[2].visitas, 67);
});

test('sem visitas medidas o Alex não afirma queda nem conversão', () => {
  const semana = (fat, vis, ind) => ({ dias_com_dado: 7, visitas: vis, carrinhos: 0, checkouts: 0, pedidos: 8, faturamento: fat,
    vendas_por_produto: { '101': 2 }, visitas_por_produto: {}, metricas_indisponiveis: ind });
  const s = rodar('loja-A', { a: semana(200, 0, ['visitas']), b: semana(900, 300, []), produtos: catalogoA });
  assert.ok(!s.recs.some((r) => r.tipo === 'queda'));
  assert.ok(s.avisos.includes('visitas_nao_medidas'));
});

test('controla_estoque = false: estoque não conta e produto segue disponível', () => {
  const s = rodarCode(mapearCatalogo, 'loja-B', { produtos: [
    { id: 'p1', nome: 'Buquê', preco: 100, ativo: true, estoque: 0, controla_estoque: false, ordem: 1 },
    { id: 'p2', nome: 'Rosa', preco: 10, ativo: true, estoque: 0, controla_estoque: true, ordem: 2 } ], complementos: [] });
  assert.equal(s.loja_id, 'loja-B');
  assert.equal(s.produtos[0].estoque, null);
  assert.equal(s.produtos[1].estoque, 0);
});

test('destaque: empate na ordem conta como já estar na frente', () => {
  const cat = [
    { external_id: '1', external_coll: 'products', nome: 'Buquê', preco: 100, ativo: true, estoque: null, ordem: 1 },
    { external_id: '2', external_coll: 'products', nome: 'Orquídea', preco: 90, ativo: true, estoque: null, ordem: 1 } ];
  const semana = { dias_com_dado: 7, visitas: 300, carrinhos: 30, checkouts: 20, pedidos: 10, faturamento: 1000,
    vendas_por_produto: { '2': 5 }, visitas_por_produto: {}, metricas_indisponiveis: [] };
  const s = rodar('loja-A', { a: semana, b: semana, produtos: cat });
  assert.ok(!s.recs.some((r) => r.tipo === 'destaque'));
});
