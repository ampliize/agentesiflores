import { paraChangesIflores } from './iflores-mapa.js';
// Cliente da API da iFlores. O contrato está em docs/INTEGRACAO-IFLORES.md.
// Sem loja conectada, a base compartilhada local (store) é a fonte de verdade (demonstração).
export class IFloresClient {
  constructor(tenant) { this.cfg = tenant?.iflores || {}; this.conectado = !!(this.cfg.base_url && this.cfg.token); }
  async req(method, path, body) {
    const res = await fetch(this.cfg.base_url.replace(/\/$/, '') + path, { method, headers: { authorization: `Bearer ${this.cfg.token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`iFlores ${method} ${path}: ${res.status}`);
    const texto = await res.text();
    if (!texto.trim()) throw new Error(`iFlores ${method} ${path} respondeu ${res.status} sem conteúdo`);
    try { return JSON.parse(texto); } catch { throw new Error(`iFlores ${method} ${path} respondeu algo que não é JSON`); }
  }
  ping() { return this.conectado ? this.req('GET', '/v1/store') : Promise.resolve({ demo: true }); }
  /** Sincroniza o catálogo, insumos e configurações para a base compartilhada. */
  async catalogo() { return this.conectado ? this.req('GET', '/v1/catalog') : null; }
  /** Envia uma alteração feita pelo Alex (produto, estoque, datas, fretes...). */
  async aplicar(change) {
    if (!this.conectado) return { demo: true };
    const lotes = paraChangesIflores(change);
    const results = [];
    for (const l of lotes) results.push(...((await this.req('POST', '/v1/changes', l)).results || []));
    return { ok: true, enviados: lotes.length, results };
  }
  async criarPedido(order) { return this.conectado ? this.req('POST', '/v1/orders', order) : null; }
  /** Visitas, buscas por produto, vendas e funil por dia (analytics da loja). */
  async analytics(de, ate) { return this.conectado ? this.req('GET', `/v1/analytics/diario?de=${de}&ate=${ate}`) : null; }
  /** Clientes e pedidos alterados desde o cursor: { clientes: [], pedidos: [], cursor }. */
  async alteracoesDesde(cursor) { return this.req('GET', `/v1/sync?desde=${encodeURIComponent(cursor || '')}`); }
  /** Cria ou atualiza um cliente (com id = atualiza). Retorna { id }. */
  async salvarCliente(c) { return c.id ? this.req('PUT', `/v1/customers/${encodeURIComponent(c.id)}`, c) : this.req('POST', '/v1/customers', c); }
}
