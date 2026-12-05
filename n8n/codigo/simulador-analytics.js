// Simulador iFlores · /v1/analytics/diario?de=AAAA-MM-DD&ate=AAAA-MM-DD
// Cenário: últimos 7 dias com metade das visitas dos 7 anteriores (queda por visitas),
// Girassóis (103) inativo e ainda visto, Buquê (101) mais vendido sem ser o 1º, Cesta (104) muito vista e sem venda.
const auth = String(($input.first().json.headers || {}).authorization || '');
if (!auth.startsWith('Bearer ')) return [{ json: { status: 401, body: { erro: 'token_ausente' } } }];
const q = $input.first().json.query || {};
const hoje = new Date(); hoje.setUTCHours(0, 0, 0, 0);
const ate = q.ate ? new Date(q.ate + 'T00:00:00Z') : new Date(hoje.getTime() - 86400000);
const de = q.de ? new Date(q.de + 'T00:00:00Z') : new Date(ate.getTime() - 13 * 86400000);
if (isNaN(ate) || isNaN(de) || de > ate) return [{ json: { status: 400, body: { erro: 'periodo_invalido' } } }];
const dias = [];
for (let t = de.getTime(); t <= ate.getTime(); t += 86400000) {
  const idx = Math.round((ate.getTime() - t) / 86400000); // 0 = último dia
  const recente = idx < 7;
  const f = recente ? 1 : 2;
  const vendas = { '101': 1 * f, '102': (idx % 2) * f };
  const pedidos = vendas['101'] + vendas['102'] + (recente ? 0 : 0);
  dias.push({
    data: new Date(t).toISOString().slice(0, 10),
    visitas: 50 * f, visitas_pagina: { home: 30 * f, categoria: 10 * f, produto: 10 * f },
    carrinhos: 6 * f, checkouts: 3 * f, pedidos, faturamento: Math.round(pedidos * 150 * 100) / 100,
    vendas, buscas: { '101': 8 * f, '102': 6 * f, '103': 5 * f, '104': 12 * f },
  });
}
return [{ json: { status: 200, body: { dias, metricas_indisponiveis: [], observacao: 'Simulador da Equipe dos Sonhos: dados fictícios.' } } }];
