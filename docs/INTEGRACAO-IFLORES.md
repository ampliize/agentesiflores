# Integração iFlores ↔ Equipe dos Sonhos (guia técnico)

Para o time da iFlores. Descreve como ativar a Equipe para uma loja, abrir o painel, manter o CRM sincronizado e
o que a iFlores precisa expor. Regras de separação entre lojas: `ISOLAMENTO.md`.

```
 iFlores (backend)                                   Equipe dos Sonhos
 ─────────────────                                   ─────────────────
 1. contratação  ── POST /api/v1/plataforma/lojas ──►  cria a loja, devolve api_key
 2. menu         ── POST .../lojas/{id}/sessao  ────►  token de 8 h → iframe /painel?token=
 3. eventos      ── POST /api/v1/eventos  ──────────►  pedidos, pagamentos, clientes, avaliações
 4. API da loja  ◄── GET /v1/sync, /v1/catalog ─────   CRM e catálogo (pull por cursor)
                 ◄── POST /v1/orders, /v1/customers ─  fila de saída com novas tentativas
                 ◄── POST /v1/changes ──────────────   alterações feitas pelo Alex
 5. webhook      ◄── POST {url da loja} ────────────   o que os agentes fizeram (assinado)
```

## 1. Ativar a Equipe para uma loja

```http
POST /api/v1/plataforma/lojas
X-Platform-Key: <IFLORES_PLATFORM_KEY>
Content-Type: application/json

{ "nome": "Floricultura Jardim Encantado", "iflores_store_id": "12345",
  "iflores": { "base_url": "https://api.iflores.app.br/lojas/12345", "token": "<token da loja>" },
  "agentes": ["alex", "flora", "mari", "caio", "sol"] }
```

Resposta `201`: `{ loja_id, api_key, webhook_secret, panel_url }`. A `api_key` e o `webhook_secret` aparecem uma única vez; guarde-os cifrados.
`agentes` define a contratação (individual ou combo). Enviar `base_url` e `token` deixa a iFlores já conectada,
então o lojista não precisa fazer esse passo.

## 2. Abrir o painel dentro da iFlores

A cada acesso do lojista ao menu, gere uma sessão curta:

```http
POST /api/v1/plataforma/lojas/12345/sessao
X-Platform-Key: <IFLORES_PLATFORM_KEY>
```

```html
<iframe src="{panel_url}" style="width:100%;height:100vh;border:0"></iframe>
```

O servidor envia `Content-Security-Policy: frame-ancestors` com `https://*.iflores.app.br` (ajuste com `FRAME_ANCESTORS`).

## 3. Eventos que a iFlores envia

```http
POST /api/v1/eventos
Authorization: Bearer ifa_...
X-IFlores-Signature: hex(HMAC-SHA256(segredo_do_webhook, corpo))   (recomendado)

{ "id": "evt_8f2c", "type": "payment.confirmed", "data": { "external_id": "P77" } }
```

O campo `id` torna o envio **idempotente**: o mesmo evento reenviado é ignorado. Envie sempre.

| type | data | O que acontece |
|---|---|---|
| `payment.confirmed` | `order_id` ou `external_id` | Pedido marcado como pago; automação "Confirmação de pagamento" avisa o cliente; CRM recalcula a etapa |
| `order.created` / `order.updated` | pedido no formato de `/v1/sync` | Upsert do pedido e do contato no CRM |
| `order.status` | `order_id`/`external_id`, `status` (`em_producao`, `saiu_para_entrega`, `entregue`, `cancelado`) | "Saiu para entrega" avisa o cliente; "entregue" agenda o pós-venda |
| `customer.created` / `customer.updated` | `id`, `telefone`, `nome`, `email`, `aceita_marketing`, `tags`, `datas` | Upsert do contato |
| `customer.optout` | `telefone` | Remove o consentimento de marketing |
| `review.created` | `nota`, `comentario`, `cliente` | Nota ≥ 4 vira tarefa de post de depoimento para a Mari |

## 4. API que a iFlores precisa expor

Chamada com `Authorization: Bearer <token da loja>` no `base_url` da loja. Sem ela, a Equipe funciona com a base
local (modo demonstração).

| Método | Rota | Uso | Resposta |
|---|---|---|---|
| GET | `/v1/store` | testar conexão | `{ id, nome }` |
| GET | `/v1/analytics/diario?de=AAAA-MM-DD&ate=AAAA-MM-DD` | **Alex**: visitas, páginas visitadas, buscas e vendas por produto, funil por dia | `{ dias: [{ data, visitas, visitas_pagina: { home, categoria, produto }, carrinhos, checkouts, pedidos, faturamento, vendas: { produto_id: qtd }, buscas: { produto_id: visualizações } }] }` |
| GET | `/v1/sync?desde={cursor}` | CRM: clientes e pedidos alterados desde o cursor | `{ cursor, clientes: [...], pedidos: [...] }` |
| GET | `/v1/catalog` | produtos (com composição), insumos, entregas, fretes | ver formato abaixo |
| POST | `/v1/customers` · PUT `/v1/customers/{id}` | contatos criados/editados pela Flora ou no CRM | `{ id }` |
| POST | `/v1/orders` | pedidos criados pela Flora | `{ id, link_pagamento }` |
| POST | `/v1/changes` | alterações do Alex (produto ativo, estoque, destaque, datas, horários, fretes, catálogo comemorativo) | `{ ok }` |

Formatos:
- **cliente**: `{ id, telefone, nome, email, aceita_marketing, tags[], datas[{ tipo, data }] }`
- **pedido**: `{ id, numero, telefone, cliente_nome, itens[{ produto_id, nome, preco, qtd }], total, status, pago, data_entrega, modalidade, link_pagamento, criado_em }`
- **alteração**: `{ change_id, descricao, ops: [{ coll, id, after }] }`. `after` é o documento completo depois da mudança; `null` remove.
- **catálogo** (`GET /v1/catalog`):
  ```json
  {
    "produtos": [{ "id": 101, "nome": "Buquê Paixão 12 Rosas", "preco": 199.9, "categoria": "Buquês", "descricao": "...",
                   "tags": ["amor"], "tipo": "produto", "ativo": true, "estoque": null, "destaque": false, "comemorativo": false,
                   "composicao": [{ "insumo_id": "i1", "qtd": 12 }], "composicao_texto": "", "custo": null }],
    "insumos":  [{ "id": "i1", "nome": "Rosa vermelha", "unidade": "haste", "custo": 3.2, "tipo": "flor",
                   "perda_pct": 12, "estoque": 40, "estoque_minimo": 10, "multiplo": 20 }],
    "configuracoes": { "horarios": { "seg": ["08:00", "19:00"], "dom": null }, "corte_mesmo_dia": "15:00",
                       "janelas": ["09h-12h", "12h-15h"], "capacidade_pedidos_dia": 40,
                       "retirada": { "ativa": true, "endereco": "..." }, "fretes": [{ "bairro": "Centro", "valor": 10, "ativo": true }],
                       "categorias": ["Buquês"], "destaques_home": [101] }
  }
  ```
  `tipo` é `produto` ou `complemento`. `custo` é o custo do produto quando não há ficha técnica (`composicao`). Os ids são os da
  iFlores; a Equipe guarda cada registro como `{loja}:ifl:{id}` e devolve o `external_id` nas alterações (`/v1/changes`).
  O catálogo é puxado ao conectar e depois a cada hora, exceto enquanto houver alteração do Alex ainda não confirmada pela iFlores.

Regras:
- Sem o `/v1/analytics/diario`, o Alex não consegue dizer de onde vêm os visitantes nem o efeito dos destaques da página inicial. As recomendações mostram essa limitação.
- `GET /v1/sync` deve devolver tudo que mudou desde o cursor, em ordem, e um cursor novo. Reenviar o mesmo registro é seguro: a Equipe faz upsert por `id`.
- Os envios da Equipe passam por uma fila: em erro, ela tenta de novo com espera crescente (1 min, 2 min, 4 min… até 6 h, 8 tentativas). Responda 2xx só quando gravou.

## 4.1 Carga de uma loja piloto (antes da API da iFlores)

Para testar com uma loja real antes de a API acima estar pronta, envie os dados no mesmo formato:

```http
POST /api/v1/importar
Authorization: Bearer ifa_...
Content-Type: application/json

{ "produtos": [...], "insumos": [...], "configuracoes": {...},
  "dias": [{ "data": "2026-11-20", "visitas": 180, "visitas_pagina": { "home": 110, "categoria": 40, "produto": 30 },
             "carrinhos": 15, "checkouts": 9, "pedidos": 6, "faturamento": 1020.5, "vendas": { "101": 3 }, "buscas": { "101": 22 } }],
  "clientes": [...], "pedidos": [...] }
```

Cada parte é opcional e a carga pode ser repetida (faz upsert). Os dias vindos da iFlores substituem os números do dia.
Modelo completo: `docs/modelo-importacao.json`. Script de apoio: `scripts/loja-piloto.mjs`.

## 5. Webhook de saída (opcional)

Configure com `PUT /api/v1/webhook` `{ "url": "https://...", "enabled": true }` e receba `{ event, tenant_id, sent_at, data }` com o header
`X-IFlores-Signature` (HMAC-SHA256 do corpo com o segredo da loja). Exemplos: `agent.pedido`, `agent.alteracao`,
`agent.campanha`, `agent.automacao`, `agent.transferencia`.

## 6. WhatsApp e Meta

- Webhook do WhatsApp Cloud API: `{PUBLIC_URL}/webhooks/whatsapp/{loja_id}` com o verify token `WHATSAPP_VERIFY_TOKEN`.
- Imagens das peças para o Instagram: `{PUBLIC_URL}/media/posts/{id}/{n}.png`. `PUBLIC_URL` precisa ser HTTPS público.
- Mensagens fora da janela de 24 h do WhatsApp (pós-venda, datas especiais) exigem modelos aprovados na Meta. Cadastre os modelos com os mesmos textos das automações.

## 7. Variáveis do servidor

| Variável | Para quê |
|---|---|
| `IFLORES_PLATFORM_KEY` | chave da iFlores para criar lojas e sessões |
| `APP_SECRET` | assina os tokens de sessão do painel |
| `PUBLIC_URL` | endereço público (webhooks e imagens) |
| `ANTHROPIC_API_KEY`, `AI_MODEL` | IA dos agentes (sem chave: modo demonstração) |
| `IA_LIMITE_DIARIO_POR_LOJA` | limite de chamadas de IA por loja por dia (padrão 400) |
| `LIMITE_REQ_POR_MINUTO` | limite de requisições por loja (padrão 240) |
| `ROTINAS_CONCORRENCIA` | quantas lojas processar em paralelo nas rotinas (padrão 8) |
| `DB_PATH` | arquivo SQLite (para muitas lojas, trocar por Postgres mantendo a interface do store) |

## 10. Adaptação ao contrato publicado pela iFlores (dez/2026)

O documento da iFlores descreve o que está no ar em `https://www.iflores.app.br/v1`. O núcleo traduz assim
(`src/core/integrations/iflores-mapa.js` e `src/core/importacao.js`):

| Assunto | iFlores | Equipe dos Sonhos |
|---|---|---|
| Complementos | lista `complementos`, alterados pela coleção `addons` | produto `tipo: complemento`, `external_coll: addons` |
| Bairros | `entregas: [{ id, nome, frete }]`, alterados por `neighborhoods.delivery_fee` | `settings.fretes` com `external_id` |
| Insumos | não existem (`insumos: []`) | margem fica marcada como cálculo parcial |
| Alterações | patch parcial, campos em inglês, UUID da iFlores, até 50 ops | `products.preco → price`, `ativo → is_available`, `estoque → stock_quantity`, `nome → name`, `descricao → description`, `categoria → category`, `preco_promocional → promotional_price`. Campos que a iFlores não tem (tags, composição, destaque) não são enviados |
| Sync | `has_more` + `cursor` opaco | percorre até 10 páginas por rodada (limite de 60 chamadas/min) |
| Analytics | `metricas_indisponiveis`, `observacao` | guardado nas configurações e mostrado em "A semana em números"; o Alex não tira conclusão de buscas ou visitas por produto |
| Webhook | `POST /v1/webhook`, eventos `agent.*`, `id` estável, HMAC hex | `pedido.* → agent.pedido`, `produto.*`/`alteracao.* → agent.alteracao`; outros eventos não são enviados; 3 tentativas com o mesmo `id` |
| Provisionamento | envia `iflores: { base_url, token }` | webhook padrão `{base_url}/v1/webhook`; `webhook_secret` de 48 caracteres (mínimo da iFlores: 32) |
