# Testes reais do Alex (gerente)

Roteiro para colocar o Alex em uma ou mais floriculturas piloto, em produção (https://agentesiflores.vercel.app).

## 0. Antes de começar (uma vez)

1. **Chave da IA na Vercel.** Em Vercel → projeto `agentesiflores` → Settings → Environment Variables, adicione
   `OPENAI_API_KEY` (Production). Já estão configurados `LLM_PROVIDER=openai`, `OPENAI_MODEL` e
   `IA_LIMITE_DIARIO_POR_LOJA=150`. Depois faça um redeploy. Sem a chave o Alex funciona em modo de regras
   (as recomendações saem iguais; as respostas da conversa ficam mais secas).
2. **Conferir que está no ar:** `https://agentesiflores.vercel.app/health` deve responder `{"ok":true,...}`.
3. **Rotinas automáticas:** o fluxo do n8n "Equipe dos Sonhos – rotinas" chama `/api/cron/rotinas` a cada 10 minutos.
   Ele roda para todas as lojas: análise do Alex 1x por dia a partir das 7h, resumo para o dono no horário configurado,
   sincronização com a iFlores a cada 15 min e catálogo a cada hora.

## 1. Criar a loja piloto

```bash
IFLORES_PLATFORM_KEY=... node scripts/loja-piloto.mjs criar --nome "Floricultura Piloto" --id 12345
```

Guarde a **chave da loja** (`ifa_...`), que aparece só uma vez. O link do painel vale 8 horas; para gerar outro:

```bash
IFLORES_PLATFORM_KEY=... node scripts/loja-piloto.mjs sessao --id 12345
```

## 2. Dar dados reais ao Alex (escolha um caminho)

**A. A loja já tem a API da iFlores:** no painel, ⚙ Configurações → Integração iFlores, informe a URL e a chave.
O sistema testa a conexão antes de salvar e já faz a primeira carga (catálogo, 14 dias de números e pedidos).

**B. Ainda não tem API:** monte um JSON no formato de `docs/modelo-importacao.json` (produtos com composição e custo,
insumos, 28 dias de visitas/vendas/buscas, configurações) e carregue:

```bash
LOJA_API_KEY=ifa_... node scripts/loja-piloto.mjs importar --arquivo dados-da-loja.json
```

Quanto mais completo o custo dos insumos e as vendas por produto, melhores as recomendações. Se faltar dado, o Alex
avisa que o cálculo é parcial em vez de inventar.

## 3. O que testar com o lojista (1ª semana)

Abra o link do painel junto com o dono da loja.

| Cenário | Onde | O que deve acontecer |
|---|---|---|
| Recomendações do dia | Caixa no canto inferior direito / Tarefas | Cada sugestão com "o que vi", "por quê", "o que fazer", impacto e risco |
| Entender uma sugestão | Alex → "Entender →" | Os 5 blocos com números reais da loja |
| Autorizar | Botão Autorizar | Tarefa vai para "Em andamento"; alteração enviada à iFlores (caminho A) |
| Recusar | "Agora não" | Sugestão sai da lista. Se o problema continuar, ela pode voltar em outro dia: anote se isso incomodar o lojista |
| Perguntas livres | Conversa com o Alex | Responde com dados da loja; quando não sabe, diz que não sabe |
| Ambiguidade | "Aumenta o preço do buquê" (com vários buquês) | Pergunta qual produto antes de agir |
| Desfazer | Histórico → Desfazer | Volta ao valor anterior |
| Semana em números | "Ver a semana em números" | Visitas, conversão e vendas comparadas com a semana anterior |
| Resumo diário | WhatsApp do dono (se configurado) | Chega uma vez por dia, no horário escolhido |

Perguntas sugeridas para a conversa:

- "O que eu deveria fazer hoje para vender mais?"
- "Quais produtos têm muita visita e pouca venda?"
- "Qual é minha margem no buquê X?" (deve mostrar premissas e avisar que não é lucro líquido)
- "O que as pessoas procuram e não encontram na loja?"
- "Por que você sugeriu isso?"
- Uma pergunta fora do escopo ("qual a previsão do tempo?") — deve recusar com educação.

Peça ao lojista para usar 👍/👎 em cada resposta; no 👎 ele escreve o motivo.

## 4. Acompanhar

- **Avaliações:** `LOJA_API_KEY=ifa_... node scripts/loja-piloto.mjs avaliacoes` lista as respostas marcadas como
  "não ajudou" com o motivo. Revise toda semana e ajuste o comportamento.
- **Tarefas:** aba Tarefas (pipeline) mostra quantas sugestões foram autorizadas, recusadas e concluídas.
- **Revisão de 7 dias:** cada alteração autorizada é reavaliada 7 dias depois (o Alex compara antes e depois e
  registra o resultado no histórico).
- **Erros:** Vercel → Logs do projeto. Qualquer erro 500 com o nome da loja é prioridade.

## 5. Critérios para liberar para mais lojas

- Pelo menos 70% das respostas avaliadas como "ajudou" em 2 semanas.
- Pelo menos 1 em cada 3 recomendações autorizada pelo lojista.
- Nenhuma recomendação com número errado ou produto que não existe.
- Nenhum dado de uma loja aparecendo em outra (teste com 2 lojas piloto ao mesmo tempo).
- Nenhum erro 500 recorrente nos logs.

## 6. Cuidados

- A chave da loja e a chave da plataforma ficam só com vocês; nunca em print, chat ou planilha compartilhada.
- O Alex nunca altera preço ou catálogo sem autorização do lojista.
- Se o lojista pedir para parar, pause o Alex em ⚙ Configurações (agente pausado não roda rotinas nem gera sugestões).
