// Code node "Mapear catálogo" (Equipe · Alex · Catálogo). Converte /v1/catalog para equipe.salvar_produtos.
// Produto com controla_estoque = false não tem estoque de verdade: estoque fica null (disponível se ativo).
const r = $input.first().json.resposta || {};
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const mapa = (p, coll) => ({
  external_id: String(p.id),
  external_coll: coll,
  nome: p.nome ?? p.name,
  descricao: p.descricao ?? p.description ?? null,
  categoria: p.categoria ?? p.category ?? (coll === 'addons' ? 'Complementos' : null),
  preco: num(p.preco ?? p.price),
  preco_promocional: num(p.preco_promocional ?? p.promotional_price),
  ativo: p.ativo ?? p.is_available ?? true,
  estoque: p.controla_estoque === false ? null : num(p.estoque ?? p.stock_quantity),
  ordem: num(p.ordem ?? p.display_order),
});
const produtos = [
  ...(r.produtos || []).filter((p) => p && p.id != null).map((p) => mapa(p, 'products')),
  ...(r.complementos || []).filter((p) => p && p.id != null).map((p) => mapa(p, 'addons')),
];
return [{ json: { loja_id: $('Loja por loja').first().json.loja_id, produtos } }];
