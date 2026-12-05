// Alex · regras (modo regras, sem IA). Porta de src/core/agents/alex-analise.js para o n8n.
// Entrada: { a: janela 7 dias até ontem, b: 7 dias anteriores, produtos: catálogo da loja }.
// Ids de produto nas métricas são os external_id da iFlores.
const AMOSTRA_LOJA = 200;
const AMOSTRA_PRODUTO = 40;
const entrada = $input.first().json;
const lojaId = $('Loja por loja').first().json.loja_id;

const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0);
const soma = (o) => Object.values(o || {}).reduce((s, x) => s + num(x), 0);
const pct = (v, casas = 1) => `${(v * 100).toFixed(casas).replace('.', ',')}%`;
const sg = (v) => `${v >= 0 ? '+' : ''}${pct(v)}`;
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function janela(j) {
  const w = {
    dias: num(j && j.dias_com_dado), visitas: num(j && j.visitas), carrinhos: num(j && j.carrinhos),
    checkouts: num(j && j.checkouts), pedidos: num(j && j.pedidos), faturamento: num(j && j.faturamento),
    vendas: {}, buscas: {}, indisponiveis: (j && j.metricas_indisponiveis) || [],
  };
  for (const [k, v] of Object.entries((j && j.vendas_por_produto) || {})) w.vendas[k] = num(v);
  for (const [k, v] of Object.entries((j && j.visitas_por_produto) || {})) w.buscas[k] = num(v);
  // recalcula sem arredondar: a identidade visitas × conversão × ticket precisa fechar
  w.conversao = w.visitas ? w.pedidos / w.visitas : 0;
  w.ticket = w.pedidos ? w.faturamento / w.pedidos : 0;
  w.conversao_produtos = soma(w.buscas) ? soma(w.vendas) / soma(w.buscas) : 0;
  return w;
}

function decompor(a, b) {
  if (!a.faturamento || !b.faturamento || !a.visitas || !b.visitas || !a.pedidos || !b.pedidos) return null;
  const total = Math.log(a.faturamento / b.faturamento);
  const logs = { visitas: Math.log(a.visitas / b.visitas), conversao: Math.log(a.conversao / b.conversao), ticket: Math.log(a.ticket / b.ticket) };
  const partes = {};
  for (const [k, p] of Object.entries(logs)) partes[k] = { efeito: Math.exp(p) - 1 };
  if (Math.abs(Object.values(logs).reduce((s, x) => s + x, 0) - total) > 1e-9) return null;
  const principal = Object.entries(logs).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))[0][0];
  return { variacao: a.faturamento / b.faturamento - 1, partes, principal };
}

const etapas = (w) => ({
  carrinho: w.visitas ? w.carrinhos / w.visitas : 0,
  pagamento: w.carrinhos ? w.checkouts / w.carrinhos : 0,
  pedido: w.checkouts ? w.pedidos / w.checkouts : 0,
});
const ROTULO_ETAPA = { carrinho: 'de quem visita, poucos colocam produto no carrinho', pagamento: 'de quem põe no carrinho, poucos iniciam o pagamento', pedido: 'de quem inicia o pagamento, poucos concluem' };
const NOME_ETAPA = { carrinho: 'colocar no carrinho', pagamento: 'iniciar o pagamento', pedido: 'concluir o pedido' };

function disponibilidade(p) {
  if (p.ativo === false) return { ok: false, motivo: 'desativado na loja' };
  if (p.estoque !== null && p.estoque !== undefined && Number(p.estoque) <= 0) return { ok: false, motivo: 'sem estoque' };
  return { ok: true };
}

function montar(o) {
  return {
    id: o.id, titulo: o.titulo, tipo: o.tipo, prioridade: o.prioridade,
    dado: o.dado, fatos: o.fatos || [], hipoteses: o.hipoteses || [],
    interpretacao: o.interpretacao, recomendacao: o.recomendacao,
    confianca: o.confianca || 'media', limitacoes: o.limitacoes || [],
    autorizacao: { pergunta: o.pergunta || null, acao: o.acao || null },
    acompanhamento: { metrica: o.metrica || null, janela_dias: 7, revisar_em: null, linha_base: null,
      descricao: o.acompanhamentoTexto || `Vou comparar ${o.metricaRotulo} nos 7 dias antes da mudança com os 7 dias depois. Isso mostra se mudou, não prova a causa.` },
  };
}

const a = janela(entrada.a);
const b = janela(entrada.b);
const todos = Array.isArray(entrada.produtos) ? entrada.produtos : [];
const produtos = todos.filter((p) => (p.external_coll || 'products') === 'products');
const porId = Object.fromEntries(produtos.map((p) => [String(p.external_id), p]));
const lojaConv = a.conversao_produtos;

function topVendidos(w, n) {
  return produtos.filter((p) => disponibilidade(p).ok)
    .map((p) => ({ id: String(p.external_id), nome: p.nome, vendas: w.vendas[String(p.external_id)] || 0 }))
    .filter((x) => x.vendas > 0).sort((x, y) => y.vendas - x.vendas).slice(0, n);
}

function recQueda() {
  // sem visitas medidas nas duas semanas não dá para separar visitas, conversão e ticket
  if (semVisitas) return [];
  const d = decompor(a, b);
  if (!d || d.variacao > -0.1) return [];
  const confianca = a.visitas >= AMOSTRA_LOJA && b.visitas >= AMOSTRA_LOJA ? 'alta' : 'baixa';
  const p = d.principal;
  const fatos = [
    `Visitas: ${sg(d.partes.visitas.efeito)} (${a.visitas} contra ${b.visitas}).`,
    `Taxa de compra: ${sg(d.partes.conversao.efeito)} (${pct(a.conversao)} contra ${pct(b.conversao)}).`,
    `Ticket médio: ${sg(d.partes.ticket.efeito)} (${brl(a.ticket)} contra ${brl(b.ticket)}).`,
  ];
  const limitacoes = confianca === 'baixa' ? [`Poucas visitas na amostra (${a.visitas} e ${b.visitas}); a leitura é provisória.`] : [];
  const base = { id: `queda:${p}`, tipo: 'queda', prioridade: 1, confianca, fatos, metricaRotulo: 'o faturamento', metrica: { nome: 'faturamento' } };
  const dado = `Faturamento de ${brl(a.faturamento)} nos últimos 7 dias, ${sg(d.variacao)} em relação aos 7 anteriores (${brl(b.faturamento)}).`;
  if (p === 'visitas') {
    const top = topVendidos(a, 3);
    return [montar({ ...base, titulo: 'Queda de faturamento causada por menos visitas', dado,
      interpretacao: 'O maior efeito veio de menos pessoas chegando à loja. Isso costuma ser falta de divulgação ou de procura, mas os dados desta loja não dizem de onde vêm os visitantes.',
      hipoteses: ['A divulgação diminuiu ou os anúncios perderam alcance.', 'A procura caiu na época.'],
      recomendacao: 'Pôr os produtos que mais vendem no início da página inicial, onde ainda chega a maior parte dos visitantes, e acompanhar se as visitas voltam.',
      pergunta: top.length ? `Quer que eu coloque ${top.map((x) => x.nome).join(', ')} nessa ordem nos destaques da página inicial?` : null,
      acao: top.length ? { acao: 'definir_destaques', params: { ids: top.map((x) => x.id) } } : null,
      limitacoes: [...limitacoes, 'Não tenho a origem dos visitantes (anúncio, busca ou redes); a hipótese de divulgação não está confirmada.'] })];
  }
  if (p === 'conversao') {
    const ea = etapas(a); const eb = etapas(b);
    const piora = Object.keys(ea).map((k) => ({ k, mudanca: eb[k] ? ea[k] / eb[k] - 1 : 0 })).sort((x, y) => x.mudanca - y.mudanca)[0];
    const hip = { carrinho: ['Preço, foto ou descrição pouco convincentes para quem chega.'], pagamento: ['Frete ou prazo de entrega pouco claros no fim da compra.'], pedido: ['Pagamento falhando ou cliente desistindo ao ver o total com frete.'] };
    return [montar({ ...base, titulo: 'Visitantes estão saindo sem comprar', dado,
      interpretacao: `O maior efeito veio de mais visitantes saindo sem comprar. A etapa que mais piorou foi a de ${NOME_ETAPA[piora.k]}: ${ROTULO_ETAPA[piora.k]}.`,
      hipoteses: hip[piora.k],
      recomendacao: 'Verificar primeiro a etapa que piorou (frete, prazo, pagamento na iFlores e disponibilidade dos produtos mais vistos). Não é uma ação que eu consiga executar sozinho.',
      limitacoes })];
  }
  return [montar({ ...base, titulo: 'Clientes comprando menos por pedido', dado,
    interpretacao: 'O maior efeito veio de clientes comprando menos por pedido. Visitas e taxa de compra se mantiveram.',
    hipoteses: ['Menos complementos sendo vendidos.', 'Mix de produtos mais baratos vendido nesta semana.'],
    recomendacao: 'Oferecer complementos (cartão, chocolate, pelúcia) no fechamento da compra e destacar arranjos de maior valor. Essas ações dependem do atendimento e da equipe.',
    limitacoes })];
}

function recIndisponivel() {
  const out = [];
  for (const p of produtos) {
    const disp = disponibilidade(p); if (disp.ok) continue;
    const id = String(p.external_id); const views = a.buscas[id] || 0; if (views < 15) continue;
    const perdido = Math.round(views * lojaConv * num(p.preco) * 100) / 100;
    out.push(montar({ id: `indisp:${id}`, tipo: 'indisponivel', prioridade: 2, titulo: `${p.nome} está indisponível e ainda recebe visitas`,
      dado: `${views} visualizações nos últimos 7 dias, com o produto ${disp.motivo}.`,
      fatos: [`Motivo: ${disp.motivo}.`, `Vendas no período: ${a.vendas[id] || 0}.`],
      hipoteses: [`Se o produto estivesse disponível, a loja venderia perto de ${brl(perdido)} a mais, usando a taxa média da loja.`],
      interpretacao: 'Clientes chegam até o produto e não conseguem comprar. Isso é venda perdida, não falta de interesse.',
      recomendacao: 'Repor o estoque se houver como comprar. Se não houver, tirar o produto da divulgação e de anúncios até voltar.',
      pergunta: 'Quantas unidades chegaram? Com o número eu atualizo o estoque.',
      metrica: { nome: 'vendas_produto', produto_id: id }, metricaRotulo: `as vendas de ${p.nome}`,
      limitacoes: ['A estimativa de venda perdida usa a taxa média da loja e é só uma referência.'] }));
  }
  return out.slice(0, 2);
}

function recDestaque() {
  const top = topVendidos(a, 1)[0]; if (!top || top.vendas < 3) return [];
  const views = a.buscas[top.id] || 0; const taxa = views ? top.vendas / views : null;
  if (taxa !== null && taxa < lojaConv) return [];
  // ordem atual da vitrine: produtos disponíveis com "ordem" definida, do menor para o maior
  const comOrdem = produtos.filter((p) => p.ordem !== null && p.ordem !== undefined && disponibilidade(p).ok);
  const vitrine = comOrdem.sort((x, y) => Number(x.ordem) - Number(y.ordem)).map((p) => String(p.external_id));
  const menorOrdem = comOrdem.length ? Number(comOrdem[0].ordem) : null;
  const ordemTop = porId[top.id] && porId[top.id].ordem !== null && porId[top.id].ordem !== undefined ? Number(porId[top.id].ordem) : null;
  // já está entre os primeiros (empates contam: várias lojas usam a mesma ordem para muitos produtos)
  if (vitrine[0] === top.id || (ordemTop !== null && ordemTop <= menorOrdem)) return [];
  const totalVendas = soma(a.vendas) || 1;
  const nomes = vitrine.slice(0, 5).map((id) => porId[id] && porId[id].nome).filter(Boolean);
  const limitacoes = a.visitas < AMOSTRA_LOJA ? ['Poucas visitas na semana para afirmar o efeito dos destaques.'] : [];
  limitacoes.push('A ordem atual vem do campo "ordem" do catálogo da iFlores.');
  return [montar({ id: `destaque:${top.id}`, tipo: 'destaque', prioridade: 3, titulo: `Colocar ${top.nome} em primeiro nos destaques`,
    dado: `${top.vendas} vendas nos últimos 7 dias, ${pct(top.vendas / totalVendas, 0)} do total da loja.`,
    fatos: [nomes.length ? `Ordem atual: ${nomes.join(', ')}.` : 'A loja ainda não tem ordem definida para os produtos.',
      taxa !== null ? `Taxa de compra do produto: ${pct(taxa)} (média da loja: ${pct(lojaConv)}).` : 'Visualizações do produto não foram medidas.'],
    hipoteses: ['Com mais destaque, mais visitantes encontram este produto.'],
    interpretacao: 'Um produto que vende bem e não aparece no começo da página deixa dinheiro na mesa.',
    recomendacao: `Colocar ${top.nome} em primeiro e manter os outros destaques atrás, e acompanhar se as vendas dele sobem.`,
    pergunta: `Quer que eu coloque ${top.nome} em primeiro nos destaques da página inicial?`,
    acao: { acao: 'definir_destaques', params: { ids: [top.id, ...vitrine.filter((id) => id !== top.id)].slice(0, 6) } },
    confianca: a.visitas >= AMOSTRA_LOJA ? 'alta' : 'baixa', metrica: { nome: 'vendas_produto', produto_id: top.id }, metricaRotulo: `as vendas de ${top.nome}`,
    limitacoes })];
}

function recVisitasSemVenda() {
  const out = [];
  for (const p of produtos) {
    if (!disponibilidade(p).ok) continue;
    const id = String(p.external_id); const views = a.buscas[id] || 0; if (views < AMOSTRA_PRODUTO) continue;
    const vendas = a.vendas[id] || 0; const taxa = vendas / views;
    if (taxa > lojaConv * 0.5) continue;
    out.push(montar({ id: `semvenda:${id}`, tipo: 'visitas_sem_venda', prioridade: 4, titulo: `${p.nome} recebe visitas e quase não vende`,
      dado: `${views} visualizações e ${vendas} venda(s) nos últimos 7 dias (${pct(taxa)} de compra; média da loja ${pct(lojaConv)}).`,
      fatos: [`Preço: ${brl(p.preco)}.`, `Descrição cadastrada: ${p.descricao ? 'sim' : 'não'}.`],
      hipoteses: ['Preço alto para o que a foto mostra.', 'Foto pouco atrativa.', 'Descrição não responde dúvidas comuns.'],
      interpretacao: 'Muita gente olha e não compra. O problema está na oferta do produto, não na procura.',
      recomendacao: 'Revisar foto, descrição e preço antes de qualquer campanha. Testar uma mudança de cada vez.',
      metrica: { nome: 'conversao_produto', produto_id: id }, metricaRotulo: `a taxa de compra de ${p.nome}` }));
  }
  return out.slice(0, 2);
}

let recs = [];
const avisos = [];
// a iFlores marca dias em que os pedidos chegaram mas as visitas não foram registradas
const semVisitas = a.indisponiveis.includes('visitas') || b.indisponiveis.includes('visitas');
if (semVisitas) avisos.push('visitas_nao_medidas');
if (!a.dias) avisos.push('sem_metricas');
else recs = [...recQueda(), ...recIndisponivel(), ...recDestaque(), ...recVisitasSemVenda()]
  .sort((x, y) => x.prioridade - y.prioridade).slice(0, 6);
if (a.indisponiveis.length) {
  for (const r of recs) r.limitacoes.push(`A iFlores não mediu: ${a.indisponiveis.join(', ')}.`);
}
return [{ json: { loja_id: lojaId, recs, avisos, dias_com_dado: a.dias } }];
