# Plano: um Alex só, o nativo do iFlores

Data: 27/12/2026. A análise foi feita só lendo o Supabase de produção do iFlores, o repositório `Iflores-app/iflores` (commit `8b7dc75`) e o repositório `ampliize/agentesiflores`. Nada foi alterado.

## Decisão

O Alex oficial passa a ser o **Alex nativo do iFlores** (Edge Function `equipe-plataforma` + `alex_nativo_*` no banco).
O Alex do n8n e o motor do Vercel (`agentesiflores`) deixam de atender lojas. O repositório `agentesiflores` fica como referência das regras e dos testes.

Por quê:

- **Já está em produção** e o lojista usa pela tela do iFlores. Não depende de iframe, token externo nem n8n.
- **O isolamento já é o do iFlores.** A loja só é aceita se `stores.user_id` for o usuário logado. As funções `alex_*`, `ia_permissoes_verificar` e `credflores_consumir_*` só rodam pelo servidor; nem `anon` nem `authenticated` conseguem chamá-las.
- **Não muda nada sem o lojista confirmar.** A IA só prepara a proposta; a aplicação exige o botão (`alex_nativo_aprovar_acao`).
- **Já tem permissões por ação, limite diário, créditos e cortesia.**
- O Alex do n8n só atende a Francelina, só simula as ações e depende do GPT-4.1 (possível descontinuação em 14/01/2027, data não confirmada).

## Situação de hoje (27/12)

| Item | Estado |
|---|---|
| Alex nativo | `habilitada=true`, `status_operacional=piloto`, cobrança desligada, modelo gpt-5.4 |
| Lojas liberadas | Davy flores, devflores, França Flores, Florê (sem data de fim) |
| Uso | 3 conversas, 2 lojas, 0 falhas, todas em 27/12 |
| Avisos do Alex (`equipe_avisos`) | 0 (nada alimenta essa tela) |
| Chaves de integração "Equipe dos Sonhos" ativas | 4; uma sem uso desde 01/12 |
| `VITE_EQUIPE_PANEL_ORIGIN` | Não é mais usada por nenhuma tela; o pedido de configurar no miniflores pode ser cancelado |

## Lacunas do Alex nativo

1. **Não conhece os produtos pelo nome.** O contexto só tem contagens e os produtos com estoque baixo. Por isso "desative todos os produtos com lírios" (França Flores) não funcionou.
2. **Uma proposta mexe em um produto só.** Não dá para fazer "todos os produtos com X".
3. **Não há desfazer.** A proposta já guarda `anterior` e `versao`, mas não existe a ação de reverter. A regra do produto exige histórico com desfazer.
4. **As regras são mais pobres que as do n8n.** O nativo tem 5 regras simples. Faltam *queda* (com confiança e período incompleto), *produto indisponível que ainda recebe visitas*, *destaque* e *visitas sem venda*, além dos avisos `visitas_nao_medidas`, `sem_metricas` e `periodo_incompleto`.
5. **Não há análise automática.** As recomendações só aparecem quando o lojista clica; a tela de avisos fica vazia.
6. **Não há medição integrada** (`medicao_integrada=false`), então não dá para ligar a cobrança em créditos com segurança.

## Fases

### Fase 0: Segurança (agora, só a Ampliize, sem código)
- [ ] Trocar a chave `ifa_` que apareceu no link público do ChatGPT e apagar o link compartilhado.
- [ ] Trocar o bypass do Vercel, o `X-Equipe-Token` e a apikey/JWT de homologação que apareceram nas conversas.
- [ ] Revogar no iFlores a chave "Equipe dos Sonhos" sem uso desde 01/12 e as que só serviram para teste.
- [ ] Cancelar o pedido de `VITE_EQUIPE_PANEL_ORIGIN` no miniflores.

**Pronto quando** nenhuma credencial citada em conversa continuar válida.

### Fase 1: Alex entende o catálogo (dev iFlores, homologação)
- [ ] Incluir no contexto do Alex a lista de produtos: id, nome, categoria, preço, preço promocional, disponível, estoque. Limitar a uns 200 produtos e marcar como "dado não confiável".
- [ ] Permitir uma proposta com vários produtos (ex.: desativar 6 produtos), com resumo e um único botão de confirmar.
- [ ] Criar `alex_nativo_desfazer_acao`, que usa `anterior` e só reverte se o produto não mudou depois (`versao`). Ação disponível por 7 dias e registrada no histórico.
- [ ] Testes com duas lojas: uma loja não pode propor, aprovar nem desfazer em produto de outra.

**Pronto quando** "desative os produtos com lírios" gerar uma proposta certa, a aprovação aplicar e o desfazer voltar ao estado anterior, testado na França Flores em homologação.

### Fase 2: Regras e avisos automáticos (dev iFlores + Ampliize)
- [ ] A Ampliize entrega a especificação das regras do n8n (arquivo `n8n/codigo/alex-regras.js` atualizado, com casos de teste).
- [ ] O dev passa essas regras para `alex-nativo.ts` (queda, indisponível com visitas, destaque, visitas sem venda e os avisos). Visitas vêm do `track-store-event`; sem visitas medidas, a regra não roda e mostra o aviso.
- [ ] Uma rotina diária dentro do iFlores (pg_cron ou Edge Function agendada) grava em `equipe_avisos`, no máximo 1 aviso novo por regra por semana e nunca entre 21h e 8h.
- [ ] Ligar `medicao_integrada` do Alex.

**Pronto quando** as 4 lojas piloto receberem avisos corretos por 7 dias seguidos, sem aviso repetido.

### Fase 3: Desligar o Alex do n8n (Ampliize, depois da Fase 2 em produção)
- [ ] Desativar no n8n: Análise diária `gvSM8Ar1S5S8IfZx`, Catálogo `PgYhaFrcAKxEtzyS`, Métricas `mw0K0A83YPhztIIh`, Ponte interna `Jj8amVhuxxB50rjJ`, Atendimento interno V2 `ROx5XR2UN54m57QA` e CORE `R3VDrIEe8JKCDSkU`.
- [ ] Arquivar os fluxos de homologação antigos. Não mexer em fluxos de outros clientes.
- [ ] Revogar as chaves de integração que o n8n usava e a credencial Postgres "agentes iflores".
- [ ] Liberar o Alex nativo para a Francelina antes de desligar o n8n, para ela não ficar sem.
- [ ] No Supabase da Ampliize: manter o schema `equipe` só leitura por 30 dias e depois exportar e apagar.
- [ ] Vercel `agentesiflores`: tirar as rotas `/plataforma/*` do ar (ou pausar o projeto). Não fazer merge de `feat/alex-admin-policy`.

**Pronto quando** nenhuma loja depender do n8n para o Alex e as credenciais antigas estiverem revogadas.

### Fase 4: Sair do piloto
- [ ] Revisar 2 semanas de conversas: erros, respostas inventadas, propostas recusadas.
- [ ] Definir o preço em créditos e ligar `cobranca_credflores_ativa` para o Alex.
- [ ] Mudar `status_operacional` para `operacional` e abrir para mais lojas (modo `selecionadas` → `todas`).

## Riscos

| Risco | Cuidado |
|---|---|
| A Francelina perder o Alex na troca | Liberar o nativo para ela antes da Fase 3 |
| Proposta em massa errada | Resumo obrigatório, limite de produtos por proposta, desfazer |
| Custo de IA ao incluir o catálogo no contexto | Limite de produtos e de tokens; medir na Fase 2 |
| Avisos demais | 1 por regra por semana, horário 8h–21h |
| Mudança direto em produção | Tudo passa por homologação e pela aprovação do Lucas (regra do iFlores) |

---

## Mensagem para o dev do iFlores

> Oi! Decidimos que o Alex oficial é o **nativo do iFlores** (`equipe-plataforma`). Vamos desligar o Alex do n8n quando o nativo cobrir o que falta. O pedido da `VITE_EQUIPE_PANEL_ORIGIN` no miniflores pode ser cancelado, porque nenhuma tela usa mais o iframe.
>
> O que precisamos, nesta ordem, sempre por homologação:
>
> **1. Catálogo no contexto do Alex.** Hoje o `alex_contexto_nativo` só manda contagens. Por isso o pedido "desative todos os produtos com lírios" da França Flores não funcionou. Incluir id, nome, categoria, preço, promoção, disponível e estoque (até ~200 produtos, marcados como dado não confiável).
>
> **2. Proposta com vários produtos.** Um resumo e um botão de confirmar para todos.
>
> **3. Desfazer.** O `alex_nativo_preparar_acao` já guarda `anterior` e `versao`. Falta uma `alex_nativo_desfazer_acao` que reverta só se o produto não mudou depois, por até 7 dias, registrando no histórico.
>
> **4. Regras e avisos diários.** Mandamos a especificação das regras (queda, indisponível com visitas, destaque, visitas sem venda) com casos de teste. A ideia é uma rotina diária dentro do iFlores que grave em `equipe_avisos`, no máximo 1 aviso por regra por semana e nunca entre 21h e 8h. Depois disso, ligar `medicao_integrada` do Alex.
>
> **5. Liberar o Alex para a Francelina** antes de desligarmos o n8n.
>
> Em todas: teste com duas lojas, garantindo que uma loja não propõe, aprova nem desfaz nada em produto de outra.
>
> Do nosso lado: vamos trocar as credenciais que apareceram nas conversas, revogar as chaves de integração sem uso e desligar os fluxos do n8n depois que a parte 4 estiver em produção.
