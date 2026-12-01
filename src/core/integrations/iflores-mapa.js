// Tradução entre os documentos internos e o contrato publicado da API iFlores (docs/INTEGRACAO-IFLORES.md, seção 3.7).
// A iFlores aceita alteração parcial: só os campos permitidos, com nomes em inglês e o UUID da iFlores.
// O que não existe na iFlores (composição, tags, destaque booleano...) fica só aqui e não é enviado.

const CAMPOS_PRODUTO = { nome: 'name', descricao: 'description', preco: 'price', preco_promocional: 'promotional_price', categoria: 'category', ativo: 'is_available', estoque: 'stock_quantity', ordem: 'display_order' };
const CAMPOS_COMPLEMENTO = { nome: 'name', descricao: 'description', preco: 'price', ativo: 'is_available', ordem: 'display_order' };
const MAX_OPS = 50;

const igual = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function opProduto(o) {
  const doc = o.after || o.before;
  if (!doc?.external_id) return null; // produto criado só aqui: a iFlores não o conhece
  const complemento = doc.external_coll === 'addons' || doc.tipo === 'complemento';
  const coll = complemento ? 'addons' : 'products';
  if (o.after === null) return { coll, id: doc.external_id, after: null };
  const mapa = complemento ? CAMPOS_COMPLEMENTO : CAMPOS_PRODUTO;
  const after = {};
  for (const [nosso, deles] of Object.entries(mapa)) if (nosso in o.after && !igual(o.after[nosso], o.before?.[nosso])) after[deles] = o.after[nosso];
  return Object.keys(after).length ? { coll, id: doc.external_id, after } : null;
}

function opsFretes(o) {
  const antes = new Map((o.before?.fretes || []).map((f) => [f.external_id, f]));
  const ops = [];
  for (const f of o.after?.fretes || []) {
    if (!f.external_id) continue;
    const a = antes.get(f.external_id); const after = {};
    if (!igual(f.valor, a?.valor)) after.delivery_fee = f.valor;
    if (!igual(f.bairro, a?.bairro)) after.name = f.bairro;
    if (Object.keys(after).length) ops.push({ coll: 'neighborhoods', id: f.external_id, after });
  }
  return ops;
}

/**
 * Recebe a alteração da fila ({ change_id, descricao, ops: [{ coll, id, before, after }] }) e devolve
 * as chamadas para POST /v1/changes (no máximo 50 operações cada). Lista vazia: nada a enviar.
 */
export function paraChangesIflores(change) {
  const ops = [];
  for (const o of change.ops || []) {
    if (o.coll === 'products') { const op = opProduto(o); if (op) ops.push(op); }
    else if (o.coll === 'settings') ops.push(...opsFretes(o));
  }
  const lotes = [];
  for (let i = 0; i < ops.length; i += MAX_OPS) {
    lotes.push({ change_id: i ? `${change.change_id}-${i / MAX_OPS + 1}` : change.change_id, descricao: change.descricao, ops: ops.slice(i, i + MAX_OPS) });
  }
  return lotes;
}

/** Eventos que o webhook da iFlores aceita (seção 5). Eventos sem correspondência não são enviados. */
const EVENTOS = { 'pedido.': 'agent.pedido', 'produto.': 'agent.alteracao', 'alteracao.': 'agent.alteracao', 'campanha.': 'agent.campanha', 'automacao.': 'agent.automacao', 'transferencia.': 'agent.transferencia', 'atendimento.': 'agent.transferencia' };
export function eventoIflores(evento) {
  const k = Object.keys(EVENTOS).find((p) => String(evento).startsWith(p));
  return k ? EVENTOS[k] : null;
}
