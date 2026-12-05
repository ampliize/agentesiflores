// Code node "Mapear dias" (Equipe · Alex · Métricas). Converte /v1/analytics/diario para equipe.salvar_metricas.
// Dia com pedido e 0 visitas = registro de visitas pausado na iFlores: visitas, carrinhos e checkouts ficam
// sem valor (null) e o dia leva "visitas" em metricas_indisponiveis. Zero inventado distorce a taxa de compra.
const r = $input.first().json.resposta || {};
const indisponiveis = Array.isArray(r.metricas_indisponiveis) ? r.metricas_indisponiveis : [];
const n = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const dias = (r.dias || []).filter((d) => d && d.data).map((d) => {
  const semVisita = n(d.visitas) === 0 && n(d.pedidos) > 0;
  return {
    dia: String(d.data).slice(0, 10),
    visitas: semVisita ? null : n(d.visitas),
    carrinhos: semVisita ? null : n(d.carrinhos),
    checkouts: semVisita ? null : n(d.checkouts),
    pedidos: n(d.pedidos),
    faturamento: n(d.faturamento),
    vendas_por_produto: obj(d.vendas),
    visitas_por_produto: obj(d.buscas),
    visitas_por_pagina: obj(d.visitas_pagina),
    metricas_indisponiveis: semVisita ? [...indisponiveis, 'visitas'] : indisponiveis,
  };
});
return [{ json: { loja_id: $('Loja por loja').first().json.loja_id, dias } }];
