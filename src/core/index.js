// Ponto de entrada do núcleo: inicializa as reações entre agentes e expõe as rotinas.
import { setStore, db } from './store.js';
import { active, getConfig, getTenant } from './team.js';
import { IFloresClient } from './integrations/iflores.js';
import { sincronizarCatalogo } from './importacao.js';
import * as mari from './agents/mari.js';
import * as caio from './agents/caio.js';
import * as alex from './agents/alex.js';
import { requireAlex } from './alex-policy.js';
import { executarAutomacoes, registrarAutomacoes, enviarResumoDono } from './automacoes.js';
import { sincronizar, processarFila } from './crm.js';
import { importarAnalytics } from './agents/alex-analise.js';
import { log } from './events.js';
import { localDate, localTime } from './util.js';

let registrado = false;
export function init(store) {
  setStore(store);
  if (!registrado) { mari.registrar(); caio.registrar(); registrarAutomacoes(); registrado = true; }
}

// Controle de frequência por loja, guardado no banco (na Vercel cada instância começa do zero,
// então um controle só em memória faria as rotinas semanais rodarem a cada chamada do agendador).
const H = 3600e3;

/** Rotinas automáticas de UMA loja. O servidor chama dentro de comLoja(tenantId). */
export async function rotinas(tenantId, { forcar = false, agora = new Date() } = {}) {
  const id = `${tenantId}:rotinas`;
  const estado = (await db().get('rotinas_estado', id)) || { id, tenant_id: tenantId, ultimo: {}, dia: {} };
  estado.ultimo ||= {}; estado.dia ||= {};
  const t = agora.getTime(); const hoje = localDate(agora); const hora = localTime(agora);
  const aCada = (nome, ms) => t - (estado.ultimo[nome] || 0) >= ms;
  const umaVezPorDia = (nome, aPartirDe) => hora >= aPartirDe && estado.dia[nome] !== hoje;
  const feitos = [];
  const run = async (nome, agente, devidoAgora, fn) => {
    if (agente && !(await active(tenantId, agente))) return;
    if (!forcar && !devidoAgora) return;
    estado.ultimo[nome] = t; estado.dia[nome] = hoje; // marca antes de rodar: uma falha não vira repetição em sequência
    try { await fn(); feitos.push(nome); } catch (e) { log(tenantId, agente || 'alex', `Erro na rotina ${nome}: ${e.message}`, { level: 'error' }); }
  };
  try {
    await run('automacoes', null, aCada('automacoes', 10 * 60e3 - 30e3), () => executarAutomacoes(tenantId, agora));
    await run('sincronizacao', null, aCada('sincronizacao', 15 * 60e3 - 30e3), async () => { await sincronizar(tenantId).catch(() => {}); await importarAnalytics(tenantId).catch(() => {}); await processarFila(tenantId); });
    await run('catalogo', null, aCada('catalogo', H - 60e3), async () => { await sincronizarCatalogo(tenantId, new IFloresClient(await getTenant(tenantId))); });
    await run('mari:publicar', 'mari', true, () => mari.publicarDevidos(tenantId, agora));
    await run('mari:plano', 'mari', aCada('mari:plano', 7 * 24 * H), () => mari.planejarSemana(tenantId));
    await run('caio', 'caio', aCada('caio', 6 * H), () => caio.analisar(tenantId));
    // Alex: análise e recomendações uma vez por dia a partir das 7h; resumo para o dono no horário configurado
    await run('alex:analise', 'alex', umaVezPorDia('alex:analise', '07:00'), () => alex.rotina(tenantId));
    const cfg = (await getConfig(tenantId, 'alex')).resumo_diario || {};
    if (cfg.ativo !== false && cfg.whatsapp_dono) {
      await run('alex:resumo', 'alex', umaVezPorDia('alex:resumo', cfg.horario || '19:00'), async () => {
        await requireAlex(tenantId,'resumo','consultar_vendas','notificacoes');
        const r = await alex.resumoDiario(tenantId);
        await enviarResumoDono(tenantId, r.texto, cfg.whatsapp_dono);
      });
    }
  } finally {
    await db().put('rotinas_estado', estado);
  }
  return feitos;
}
