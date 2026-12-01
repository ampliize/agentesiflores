// Webhook de saída: avisa o sistema da loja sobre o que os agentes fizeram.
// Assinatura: X-IFlores-Signature = hex(HMAC-SHA256(segredo, corpo)).
import crypto from 'node:crypto';
import { bus } from '../core/events.js';
import { db } from '../core/store.js';
import { eventoIflores } from '../core/integrations/iflores-mapa.js';

export function iniciarWebhooks() {
  bus.on('webhook', async ({ tenantId, event, payload }) => {
    const hook = (await db().get('tenants', tenantId))?.webhook;
    if (!hook?.enabled || !hook.url) return;
    // A iFlores aceita só eventos agent.* (pedido, alteracao, campanha, automacao, transferencia); o tipo original vai em data.tipo.
    const tipo = eventoIflores(event);
    if (!tipo) return;
    const id = `evt_${crypto.randomUUID()}`; // o mesmo id em todas as tentativas: a iFlores deduplica por ele
    const body = JSON.stringify({ id, event: tipo, tenant_id: tenantId, sent_at: new Date().toISOString(), data: { tipo: event, ...payload } });
    const sig = crypto.createHmac('sha256', hook.secret || '').update(body).digest('hex');
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      try {
        const r = await fetch(hook.url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-iflores-signature': sig, 'x-iflores-event': tipo }, body, signal: AbortSignal.timeout(5000) });
        if (r.status < 500 && r.status !== 429) return;
      } catch { /* tenta de novo */ }
      await new Promise((ok) => setTimeout(ok, 1000 * 2 ** tentativa));
    }
  });
}
export function assinaturaValida(secret, raw, sig) {
  if (!secret || !sig) return false;
  const exp = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return exp.length === String(sig).length && crypto.timingSafeEqual(Buffer.from(exp), Buffer.from(String(sig)));
}
