// Authorization lives in iFlores Admin, not in the model's prompt or tenant settings.
import { db } from './store.js';

const READ_ACTIONS = new Set(['acesso','recomendacoes','consultar_catalogo','consultar_vendas','chat','relatorio','resumo','compras','consultar_sol','notificacoes','alertas']);
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const error = (status, message) => Object.assign(new Error(message), {status});
export const isDemo = tenant => tenant?.demo === true && !tenant.iflores_store_id && !tenant.iflores?.connected && !tenant.iflores?.token;

// Options are injectable for deterministic tests. Production uses a fixed server URL and key.
export async function checkAlexPolicy(tenant, actions, {url=globalThis.process?.env?.IFLORES_ALEX_POLICY_URL, key=globalThis.process?.env?.IFLORES_PLATFORM_KEY, request=globalThis.fetch}={}) {
  if(!tenant || !Array.isArray(actions) || !actions.length || actions.some(a=>!READ_ACTIONS.has(a))) return false;
  if(isDemo(tenant)) return true;
  if(!uuid.test(tenant.iflores_store_id||'')) return false;
  if(!url || !key) throw error(503,'Permissões do Admin indisponíveis.');
  let target;
  try { target=new URL(url); } catch { throw error(503,'Permissões do Admin indisponíveis.'); }
  if(target.protocol!=='https:' || target.username || target.password || target.search || target.hash) throw error(503,'Permissões do Admin indisponíveis.');
  try {
    const res=await request(target.href,{method:'POST',headers:{'content-type':'application/json','x-platform-key':key},body:JSON.stringify({store_id:tenant.iflores_store_id,acoes:[...new Set(['acesso',...actions])]}),redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!res.ok) throw new Error('policy unavailable');
    const data=await res.json();
    if(typeof data?.allowed!=='boolean') throw new Error('invalid policy result');
    return data.allowed;
  } catch { throw error(503,'Permissões do Admin indisponíveis.'); }
}
export async function allowedAlex(tenantId,...actions) {
  return checkAlexPolicy(await db().get('tenants',tenantId),actions);
}
export async function requireAlex(tenantId,...actions) {
  if(!await allowedAlex(tenantId,...actions)) throw error(403,'Esta ação do Alex está bloqueada pelo Admin do iFlores.');
}
// No mutation in real stores until an approved write scope and confirmed remote transaction exist.
export async function requireAlexWrite(tenantId) {
  if(!isDemo(await db().get('tenants',tenantId))) throw error(403,'Alterações reais ainda não estão liberadas pelo iFlores.');
}
