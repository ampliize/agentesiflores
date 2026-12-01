// Contrato publicado da API iFlores (catálogo com complementos e bairros, sync paginado, alterações parciais
// com UUID da iFlores, webhook agent.*), sempre com duas lojas para provar o isolamento.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMemoryStore, db, comLoja } from '../src/core/store.js';
import { init } from '../src/core/index.js';
import { ativarContexto } from '../src/server/contexto.js';
import { aplicarCatalogo, idLocal } from '../src/core/importacao.js';
import { paraChangesIflores, eventoIflores } from '../src/core/integrations/iflores-mapa.js';
import { sincronizar } from '../src/core/crm.js';
import { getSettings } from '../src/core/catalog.js';

delete process.env.ANTHROPIC_API_KEY; delete process.env.OPENAI_API_KEY;
const A = 'loja_contrato_a'; const B = 'loja_contrato_b';
const tenant = (id, base_url = '', token = '') => ({ id, tenant_id: id, name: id, status: 'active', plano: { agentes: { alex: true } }, iflores: { base_url, token, connected: !!base_url }, webhook: { url: '', enabled: false, secret: 'x'.repeat(48) } });

const catalogoIflores = {
  produtos: [{ id: 'uuid-p1', nome: 'Buquê de rosas', preco: 159.9, preco_promocional: 149.9, categoria: 'Buquês', ativo: true, estoque: 10 }],
  complementos: [{ id: 'uuid-c1', nome: 'Cartão', preco: 8, ativo: true }],
  insumos: [],
  entregas: [{ id: 'uuid-b1', nome: 'Centro', frete: 10 }],
  limitacoes: ['insumos e composicao tecnica nao possuem tabela neste projeto'],
};

before(async () => {
  ativarContexto(); init(createMemoryStore());
  await db().put('tenants', tenant(A)); await db().put('tenants', tenant(B));
});

test('catálogo da iFlores: complementos, bairros e limitações entram só na loja certa', async () => {
  await comLoja(A, () => aplicarCatalogo(A, catalogoIflores));
  const cartao = await db().get('products', idLocal(A, 'uuid-c1'));
  assert.equal(cartao.tipo, 'complemento'); assert.equal(cartao.external_coll, 'addons');
  const rosas = await db().get('products', idLocal(A, 'uuid-p1'));
  assert.equal(rosas.preco_promocional, 149.9); assert.equal(rosas.external_coll, 'products');
  const s = await getSettings(A);
  assert.deepEqual(s.fretes.map((f) => [f.bairro, f.valor, f.external_id]), [['Centro', 10, 'uuid-b1']]);
  assert.ok(s.iflores_limitacoes[0].includes('insumos'));
  assert.equal((await db().list('products', B)).length, 0);
  assert.ok(!(await getSettings(B)).fretes?.some((f) => f.external_id === 'uuid-b1'));
});

test('alteração vira patch parcial com UUID e nomes da iFlores; o que a iFlores não tem não é enviado', () => {
  const antes = { id: `${A}:ifl:uuid-p1`, external_id: 'uuid-p1', external_coll: 'products', nome: 'Buquê', preco: 159.9, ativo: true, tags: [] };
  const [lote] = paraChangesIflores({ change_id: 'chg_1', descricao: 'Preço', ops: [
    { coll: 'products', id: antes.id, before: antes, after: { ...antes, preco: 169.9, tags: ['novo'] } },
    { coll: 'products', id: `${A}:cartao`, before: { id: `${A}:cartao`, tipo: 'complemento', ativo: true }, after: { id: `${A}:cartao`, tipo: 'complemento', ativo: false } },
    { coll: 'products', id: `${A}:ifl:uuid-c1`, before: { external_id: 'uuid-c1', external_coll: 'addons', ativo: true }, after: { external_id: 'uuid-c1', external_coll: 'addons', ativo: false } },
    { coll: 'settings', id: A, before: { fretes: [{ bairro: 'Centro', valor: 10, external_id: 'uuid-b1' }] }, after: { fretes: [{ bairro: 'Centro', valor: 12, external_id: 'uuid-b1' }] } },
  ] });
  assert.deepEqual(lote, { change_id: 'chg_1', descricao: 'Preço', ops: [
    { coll: 'products', id: 'uuid-p1', after: { price: 169.9 } },
    { coll: 'addons', id: 'uuid-c1', after: { is_available: false } },
    { coll: 'neighborhoods', id: 'uuid-b1', after: { delivery_fee: 12 } },
  ] });
  assert.deepEqual(paraChangesIflores({ change_id: 'x', ops: [{ coll: 'products', id: 'y', before: { tags: [] }, after: { tags: ['a'] } }] }), []);
  const muitas = Array.from({ length: 60 }, (_, i) => ({ coll: 'products', id: `p${i}`, before: { external_id: `u${i}`, preco: 1 }, after: { external_id: `u${i}`, preco: 2 } }));
  const lotes = paraChangesIflores({ change_id: 'grande', ops: muitas });
  assert.deepEqual(lotes.map((l) => [l.change_id, l.ops.length]), [['grande', 50], ['grande-2', 10]]);
});

test('eventos do webhook seguem os aceitos pela iFlores', () => {
  assert.equal(eventoIflores('pedido.pago'), 'agent.pedido');
  assert.equal(eventoIflores('produto.indisponivel'), 'agent.alteracao');
  assert.equal(eventoIflores('avaliacao.recebida'), null);
});

test('sync percorre has_more e grava clientes e pedidos só na loja da chave', async () => {
  const chamadas = [];
  const srv = http.createServer((req, res) => {
    chamadas.push([req.url, req.headers.authorization]);
    const pagina2 = req.url.includes('desde=c1');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(pagina2
      ? { cursor: 'c2', has_more: false, clientes: [], pedidos: [{ id: 'uuid-o1', numero: 10592, telefone: '5579999999999', cliente_nome: 'Ana', itens: [{ produto_id: 'uuid-p1', nome: 'Buquê', preco: 159.9, qtd: 1 }], total: 169.9, status: 'novo', pago: false, data_entrega: '2026-12-03', modalidade: 'entrega' }] }
      : { cursor: 'c1', has_more: true, clientes: [{ id: 'uuid-cli', telefone: '5579999999999', nome: 'Ana', aceita_marketing: false }], pedidos: [] }));
  }).listen(0);
  try {
    await db().put('tenants', tenant(A, `http://127.0.0.1:${srv.address().port}`, 'ifa_teste'));
    const r = await comLoja(A, () => sincronizar(A));
    assert.equal(r.recebidos, 2);
    assert.equal(chamadas.filter(([u]) => u.startsWith('/v1/sync')).length, 2);
    assert.ok(chamadas.every(([, auth]) => auth === 'Bearer ifa_teste'));
    const pedido = (await db().list('orders', A))[0];
    assert.equal(pedido.pagamento.status, 'pendente');
    assert.equal(pedido.itens[0].produto_id, idLocal(A, 'uuid-p1'));
    assert.equal((await db().get('sync_estado', `${A}:sync`))?.cursor ?? (await db().list('sync_estado', A))[0].cursor, 'c2');
    assert.equal((await db().list('orders', B)).length, 0);
    assert.equal((await db().list('customers', B)).length, 0);
  } finally { srv.close(); }
});
