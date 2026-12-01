// Importação dos dados da loja vindos da iFlores: catálogo (produtos, insumos, configurações),
// números do site por dia (analytics), clientes e pedidos.
// Usada pela sincronização automática (GET /v1/catalog e /v1/analytics/diario) e pelo
// POST /api/v1/importar, que carrega uma loja piloto antes de a API da iFlores estar pronta.
// Todo documento recebe o tenant_id da loja e um id prefixado por ela: nada vaza entre lojas.
import { db } from './store.js';
import { now, round2 } from './util.js';
import { DEFAULT_SETTINGS, getSettings } from './catalog.js';
import { aplicarClienteIflores, aplicarPedidoIflores, idLocal } from './crm.js';
import { listarOutbox } from './outbox.js';
import { log } from './events.js';

export { idLocal };
const num = (v, padrao = null) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? padrao : Number(v));
const texto = (v, padrao = '') => (v === null || v === undefined ? padrao : String(v));

function erro(msg) { return Object.assign(new Error(msg), { status: 400 }); }

/** Produtos, insumos e configurações. Faz upsert; produtos e insumos que não vieram ficam como estão. */
export async function aplicarCatalogo(tenantId, cat = {}) {
  const r = { produtos: 0, insumos: 0, configuracoes: false };
  const insumos = cat.insumos || [];
  // Na iFlores, complementos (cartão, chocolate...) vêm numa lista à parte e são alterados pela coleção "addons".
  const produtos = [...(cat.produtos || []), ...(cat.complementos || []).map((c) => ({ ...c, tipo: 'complemento', categoria: c.categoria || 'Complementos', _coll: 'addons' }))];
  for (const i of insumos) if (i?.id == null || !i.nome) throw erro('Cada insumo precisa de id e nome');
  for (const p of produtos) if (p?.id == null || !p.nome || num(p.preco) == null) throw erro('Cada produto precisa de id, nome e preço');
  const insAtuais = await db().getMany('insumos', insumos.map((i) => idLocal(tenantId, i.id)));
  await db().putMany('insumos', insumos.map((i) => {
    const id = idLocal(tenantId, i.id); const atual = insAtuais.get(id);
    return { ...(atual || {}), id, tenant_id: tenantId, external_id: String(i.id), nome: texto(i.nome), unidade: texto(i.unidade, 'un'),
      custo: num(i.custo), tipo: texto(i.tipo, 'flor'), perda_pct: num(i.perda_pct, 0), estoque: num(i.estoque), estoque_minimo: num(i.estoque_minimo), multiplo: num(i.multiplo, 1) };
  }));
  r.insumos = insumos.length;
  const prodAtuais = await db().getMany('products', produtos.map((p) => idLocal(tenantId, p.id)));
  await db().putMany('products', produtos.map((p) => {
    const id = idLocal(tenantId, p.id); const atual = prodAtuais.get(id);
    return { ...(atual || {}), id, tenant_id: tenantId, external_id: String(p.id), nome: texto(p.nome), preco: num(p.preco),
      categoria: texto(p.categoria, atual?.categoria || 'Produtos'), descricao: texto(p.descricao, atual?.descricao || ''), tags: Array.isArray(p.tags) ? p.tags : atual?.tags || [],
      tipo: p.tipo === 'complemento' ? 'complemento' : 'produto', external_coll: p._coll || 'products', preco_promocional: num(p.preco_promocional), ativo: p.ativo !== false, estoque: num(p.estoque), destaque: !!p.destaque, comemorativo: !!p.comemorativo,
      composicao: (p.composicao || []).filter((c) => c?.insumo_id != null && num(c.qtd) != null).map((c) => ({ insumo_id: idLocal(tenantId, c.insumo_id), qtd: num(c.qtd) })),
      composicao_texto: texto(p.composicao_texto, atual?.composicao_texto || ''), custo_informado: num(p.custo, atual?.custo_informado ?? null) };
  }));
  r.produtos = produtos.length;
  // Bairros de entrega da iFlores viram a tabela de fretes (com o UUID para alterar o frete depois).
  const entregas = Array.isArray(cat.entregas) ? cat.entregas.filter((e) => e?.nome) : null;
  const limitacoes = Array.isArray(cat.limitacoes) ? cat.limitacoes.map(String) : null;
  const c = entregas || limitacoes ? { ...(cat.configuracoes || {}) } : cat.configuracoes;
  if (c && typeof c === 'object') {
    const atual = await getSettings(tenantId);
    const permitido = ['horarios', 'horarios_especiais', 'datas_bloqueadas', 'recebendo_pedidos', 'corte_mesmo_dia', 'janelas', 'capacidade_pedidos_dia', 'retirada', 'fretes', 'modo_comemorativo', 'categorias'];
    const novo = Object.fromEntries(Object.entries(c).filter(([k]) => permitido.includes(k)));
    if (Array.isArray(c.destaques_home)) novo.destaques_home = c.destaques_home.map((x) => idLocal(tenantId, x));
    if (entregas) novo.fretes = entregas.map((e) => ({ bairro: texto(e.nome), valor: num(e.frete, 0), ativo: e.ativo !== false, external_id: e.id != null ? String(e.id) : undefined }));
    if (limitacoes) novo.iflores_limitacoes = limitacoes;
    await db().put('settings', { ...DEFAULT_SETTINGS, ...atual, ...novo, id: tenantId, tenant_id: tenantId });
    r.configuracoes = true;
  }
  return r;
}

/**
 * Números do site por dia. Os ids de produto em vendas e buscas são os da iFlores e viram ids locais.
 * O dia vindo da iFlores é a fonte de verdade: substitui os campos recebidos (não soma).
 */
export async function aplicarDias(tenantId, dias = []) {
  const mapa = (obj) => Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [idLocal(tenantId, k), num(v, 0)]));
  for (const d of dias) if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d?.data || ''))) throw erro('Cada dia precisa de data no formato AAAA-MM-DD');
  const atuais = await db().getMany('dias', dias.map((d) => `${tenantId}:${d.data}`));
  const docs = dias.map((d) => {
    const id = `${tenantId}:${d.data}`;
    const atual = atuais.get(id) || { id, tenant_id: tenantId, data: d.data, visitas: 0, carrinhos: 0, checkouts: 0, pedidos: 0, faturamento: 0, vendas: {}, buscas: {}, descontos: 0 };
    const doc = { ...atual, tenant_id: tenantId };
    for (const k of ['visitas', 'carrinhos', 'checkouts', 'pedidos']) if (d[k] != null) doc[k] = num(d[k], 0);
    if (d.faturamento != null) doc.faturamento = round2(num(d.faturamento, 0));
    if (d.descontos != null) doc.descontos = round2(num(d.descontos, 0));
    if (d.visitas_pagina) doc.visitas_pagina = { home: num(d.visitas_pagina.home, 0), categoria: num(d.visitas_pagina.categoria, 0), produto: num(d.visitas_pagina.produto, 0) };
    if (d.vendas) doc.vendas = mapa(d.vendas);
    if (d.buscas) doc.buscas = mapa(d.buscas);
    return doc;
  });
  await db().putMany('dias', docs);
  const n = docs.length;
  return n;
}

/** Importação completa (POST /api/v1/importar). Cada parte é opcional. */
export async function importar(tenantId, dados = {}) {
  if (!dados || typeof dados !== 'object') throw erro('Envie um JSON com produtos, insumos, configuracoes, dias, clientes ou pedidos');
  const r = await aplicarCatalogo(tenantId, dados);
  r.dias = await aplicarDias(tenantId, dados.dias || []);
  r.clientes = 0; r.pedidos = 0;
  for (const c of dados.clientes || []) { if (await aplicarClienteIflores(tenantId, c)) r.clientes++; }
  for (const p of dados.pedidos || []) { if (await aplicarPedidoIflores(tenantId, p)) r.pedidos++; }
  await db().put('sync_importacoes', { id: `${tenantId}:${Date.now()}`, tenant_id: tenantId, em: now(), resultado: r });
  log(tenantId, 'alex', `Dados da loja importados: ${r.produtos} produto(s), ${r.insumos} insumo(s), ${r.dias} dia(s) de números, ${r.clientes} cliente(s), ${r.pedidos} pedido(s)`, { type: 'importacao', level: 'success' });
  return r;
}

/** Puxa o catálogo da iFlores, a não ser que ainda haja alterações do Alex esperando para chegar lá. */
export async function sincronizarCatalogo(tenantId, cli) {
  if (!cli?.conectado) return { conectado: false };
  const pendentes = (await listarOutbox(tenantId)).filter((o) => o.tipo === 'alteracao.aplicar' && o.status !== 'enviado');
  if (pendentes.length) return { adiado: true, motivo: `${pendentes.length} alteração(ões) do Alex ainda não chegaram à iFlores` };
  const cat = await cli.catalogo();
  if (!cat) return { conectado: true, vazio: true };
  return aplicarCatalogo(tenantId, cat);
}
