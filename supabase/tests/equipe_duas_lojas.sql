-- Teste de isolamento e regras do esquema "equipe" com duas lojas (A e B).
-- Rode no SQL Editor do Supabase. Tudo acontece dentro de uma transação que é desfeita no fim:
-- o resultado esperado é o ERRO "TESTES_OK: 35 verificacoes passaram (transacao desfeita)".
-- Qualquer outro erro ("assertion failed" + número da linha) indica a regra que quebrou.
do $$
declare a jsonb; b jsonb; la uuid; lb uuid; r jsonb; rec uuid; alt jsonb; d jsonb; msg jsonb; ok int := 0; falhou boolean; k text;
begin
  a := equipe.provisionar_loja('teste-A', 'Loja A', array['alex'], null, 'ifa_tokenA');
  b := equipe.provisionar_loja('teste-B', 'Loja B', array['alex'], null, 'ifa_tokenB');
  la := (a->>'loja_id')::uuid; lb := (b->>'loja_id')::uuid;
  -- provisionamento: segredo de 48 caracteres só na criação; bônus de 50 créditos
  assert length(a->>'webhook_secret') = 48; ok := ok+1;
  assert (equipe.provisionar_loja('teste-A','Loja A')->>'webhook_secret') is null; ok := ok+1;
  assert (equipe.resolver_loja('teste-A')->>'saldo')::int = 50; ok := ok+1;
  -- T2: resolver_loja para tudo que não pode rodar
  assert equipe.resolver_loja('nao-existe')->>'erro' = 'loja_nao_encontrada'; ok := ok+1;
  assert equipe.resolver_loja('teste-A','sol')->>'erro' = 'agente_nao_contratado'; ok := ok+1;
  perform equipe.atualizar_loja(lb, null, 'alex', null, true);
  assert equipe.resolver_loja('teste-B')->>'erro' = 'agente_pausado'; ok := ok+1;
  assert not exists (select 1 from jsonb_array_elements(equipe.listar_lojas_ativas('alex')) x where x->>'loja_id' = lb::text); ok := ok+1;
  perform equipe.atualizar_loja(lb, null, 'alex', null, false);
  perform equipe.atualizar_loja(lb, 'pausada');
  assert equipe.resolver_loja(lb::text)->>'erro' = 'loja_pausada'; ok := ok+1;
  perform equipe.atualizar_loja(lb, 'ativa');
  -- credenciais no Vault, separadas por loja
  assert equipe.credenciais_iflores(la)->>'token' = 'ifa_tokenA' and equipe.credenciais_iflores(lb)->>'token' = 'ifa_tokenB'; ok := ok+1;
  perform equipe.trocar_token_iflores(la, 'ifa_novoA');
  assert equipe.credenciais_iflores(la)->>'token' = 'ifa_novoA' and equipe.credenciais_iflores(lb)->>'token' = 'ifa_tokenB'; ok := ok+1;
  -- T3: compra repetida credita uma vez; B não é afetada
  perform equipe.creditar_creditos(la, 100, 'compra', 'compra-1');
  perform equipe.creditar_creditos(la, 100, 'compra', 'compra-1');
  assert (equipe.extrato_creditos(la)->>'saldo')::int = 150; ok := ok+1;
  assert (equipe.extrato_creditos(lb)->>'saldo')::int = 50; ok := ok+1;
  -- débito pela tabela de preços, idempotente, sem saldo negativo, estorno uma vez
  r := equipe.debitar_acao(lb, 'alex.analise', 'analise:dia1');
  assert (r->>'saldo')::int = 47 and (r->>'creditos')::int = 3; ok := ok+1;
  assert (equipe.debitar_acao(lb, 'alex.analise', 'analise:dia1')->>'repetido')::boolean; ok := ok+1;
  assert equipe.debitar_creditos(lb, 1000, 'alex', 'x', 'grande')->>'erro' = 'saldo_insuficiente'; ok := ok+1;
  perform equipe.estornar_debito(lb, 'analise:dia1');
  perform equipe.estornar_debito(lb, 'analise:dia1');
  assert (equipe.extrato_creditos(lb)->>'saldo')::int = 50; ok := ok+1;
  -- produtos e métricas: mesmo external_id em lojas diferentes não se misturam
  perform equipe.salvar_produtos(la, '[{"external_id":"p1","nome":"Buquê A","preco":100,"ativo":true}]');
  perform equipe.salvar_produtos(lb, '[{"external_id":"p1","nome":"Buquê B","preco":50}]');
  assert jsonb_array_length(equipe.listar_produtos(la)) = 1 and equipe.listar_produtos(la)->0->>'nome' = 'Buquê A'; ok := ok+1;
  perform equipe.salvar_metricas(la, '[{"dia":"2026-12-01","visitas":100,"pedidos":4,"faturamento":400,"vendas_por_produto":{"p1":2},"metricas_indisponiveis":["buscas"]},{"dia":"2026-12-02","visitas":50,"pedidos":1,"faturamento":100,"vendas_por_produto":{"p1":1}}]');
  perform equipe.salvar_metricas(lb, '[{"dia":"2026-12-01","visitas":9999,"pedidos":99,"faturamento":9999}]');
  r := equipe.janela_metricas(la, '2026-12-02', 7);
  assert (r->>'visitas')::int = 150 and (r->>'faturamento')::numeric = 500 and (r->'vendas_por_produto'->>'p1')::int = 3 and (r->>'ticket')::numeric = 100; ok := ok+1;
  assert r->'metricas_indisponiveis' = '["buscas"]'::jsonb; ok := ok+1;
  -- recomendações: sem duplicar; T1: B não enxerga nem decide recomendação de A
  perform equipe.salvar_recomendacoes(la, '[{"id":"queda:visitas","tipo":"queda","prioridade":1,"titulo":"Queda","acompanhamento":{"metrica":{"nome":"faturamento"}}}]');
  perform equipe.salvar_recomendacoes(la, '[{"id":"queda:visitas","tipo":"queda","prioridade":1,"titulo":"Queda v2"}]');
  assert jsonb_array_length(equipe.listar_recomendacoes(la)) = 1 and equipe.listar_recomendacoes(la)->0->>'titulo' = 'Queda v2'; ok := ok+1;
  assert jsonb_array_length(equipe.listar_recomendacoes(lb)) = 0; ok := ok+1;
  rec := (equipe.listar_recomendacoes(la)->0->>'id')::uuid;
  falhou := false; begin perform equipe.decidir_recomendacao(lb, rec, 'autorizar', 'dono'); exception when others then falhou := sqlerrm = 'nao_encontrado'; end;
  assert falhou; ok := ok+1;
  falhou := false; begin perform equipe.obter_recomendacao(lb, rec); exception when others then falhou := sqlerrm = 'nao_encontrado'; end;
  assert falhou; ok := ok+1;
  perform equipe.decidir_recomendacao(la, rec, 'autorizar', 'dono');
  falhou := false; begin perform equipe.decidir_recomendacao(la, rec, 'autorizar', 'dono'); exception when others then falhou := sqlerrm = 'ja_decidida'; end;
  assert falhou; ok := ok+1;
  -- alterações: change_id idempotente; T8 desfazer (só aplicada, só da própria loja, só uma vez)
  alt := equipe.registrar_alteracao(la, 'chg-1', 'recomendacao', 'Estoque Buquê A 0 → 5',
    '[{"coll":"products","id":"p1","before":{"estoque":0},"after":{"estoque":5}}]', 'dono', rec);
  assert (equipe.registrar_alteracao(la, 'chg-1', 'recomendacao', 'x', '[]', 'dono')->>'id') = alt->>'id'; ok := ok+1;
  falhou := false; begin perform equipe.preparar_desfazer(la, (alt->>'id')::uuid); exception when others then falhou := sqlerrm = 'nao_pode_desfazer'; end;
  assert falhou; ok := ok+1;
  perform equipe.atualizar_alteracao(la, 'chg-1', 'aplicada', '{"ok":true}');
  perform equipe.concluir_recomendacao(la, rec, true, '{"valor":500}', '2026-12-09');
  assert jsonb_array_length(equipe.revisoes_devidas(la, '2026-12-09')) = 1 and jsonb_array_length(equipe.revisoes_devidas(la, '2026-12-08')) = 0; ok := ok+1;
  falhou := false; begin perform equipe.preparar_desfazer(lb, (alt->>'id')::uuid); exception when others then falhou := sqlerrm = 'nao_encontrado'; end;
  assert falhou; ok := ok+1;
  d := equipe.preparar_desfazer(la, (alt->>'id')::uuid);
  assert d->'ops'->0->'after' = '{"estoque":0}'::jsonb and d->>'change_id' = 'desfazer-chg-1'; ok := ok+1;
  perform equipe.registrar_alteracao(la, d->>'change_id', 'desfazer', d->>'descricao', d->'ops', 'dono', null, (d->>'desfaz_id')::uuid);
  perform equipe.atualizar_alteracao(la, d->>'change_id', 'aplicada');
  assert (select status from equipe.alteracoes where id = (alt->>'id')::uuid) = 'desfeita'; ok := ok+1;
  falhou := false; begin perform equipe.preparar_desfazer(la, (alt->>'id')::uuid); exception when others then falhou := sqlerrm = 'nao_pode_desfazer'; end;
  assert falhou; ok := ok+1;
  -- conversa e feedback isolados
  msg := equipe.salvar_mensagem(la, 'agente', 'Olá');
  falhou := false; begin perform equipe.salvar_feedback(lb, (msg->>'id')::uuid, true); exception when others then falhou := sqlerrm = 'nao_encontrado'; end;
  assert falhou; ok := ok+1;
  assert jsonb_array_length(equipe.historico_conversa(lb)) = 0 and jsonb_array_length(equipe.historico_conversa(la)) = 1; ok := ok+1;
  falhou := false; begin perform equipe.listar_produtos(gen_random_uuid()); exception when others then falhou := sqlerrm = 'nao_encontrado'; end;
  assert falhou; ok := ok+1;
  -- chave da plataforma: só o hash fica no banco
  k := equipe.gerar_chave_plataforma('teste');
  assert equipe.verificar_plataforma(k) and not equipe.verificar_plataforma('errada') and not equipe.verificar_plataforma(null); ok := ok+1;
  raise exception 'TESTES_OK: % verificacoes passaram (transacao desfeita)', ok;
end $$;
