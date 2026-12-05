# Fluxos n8n da Equipe dos Sonhos (Alex)

Fonte dos fluxos criados no n8n (Workflow SDK). O n8n é a cópia em produção; aqui fica o histórico.

| Fluxo | ID no n8n | Quando roda | O que faz |
|---|---|---|---|
| Equipe · CORE · Chamar iFlores | R3VDrIEe8JKCDSkU | chamado por outros fluxos | Lê credenciais da loja no Vault e chama a API da iFlores |
| Equipe · Alex · Catálogo (1h) | PgYhaFrcAKxEtzyS | a cada hora | `/catalog` → `equipe.salvar_produtos` |
| Equipe · Alex · Métricas (diário 06:00) | mw0K0A83YPhztIIh | 06:00 (São Paulo) | `/analytics/diario` (14 dias) → `equipe.salvar_metricas` |
| Equipe · Alex · Análise diária (07:00) | gvSM8Ar1S5S8IfZx | 07:00 (São Paulo) | `n8n/codigo/alex-regras.js` → `equipe.salvar_recomendacoes` |
| Equipe · TESTE · Simulador iFlores | HzXxu6xaSy9B03Tk | webhook | Imita a API da iFlores com dados fictícios |

Regras:
- Toda leitura e escrita passa pelas funções `equipe.*` com `loja_id`; uma loja por vez no loop.
- Erro de uma loja não para as outras (fica em `equipe.sync_estado` ou `equipe.eventos`).
- Todos os nós Postgres usam a credencial **Equipe Supabase Postgres** (pooler do projeto iFlores Agentes).
- O simulador só pode ser usado em loja de teste: `trocar_token_iflores(loja, token, 'https://n8n-n8n.dgwpoe.easypanel.host/webhook/eds-sim-iflores/v1')`.
- Teste com duas lojas: `test/n8n-alex-regras.test.js`.
