-- Equipe dos Sonhos: base da arquitetura n8n + Supabase (docs/arquitetura-alex/ARQUITETURA-ALEX.pdf, seções 3 e 4).
-- Esquema separado "equipe": não toca na tabela public.docs usada pelo servidor atual.
-- Regra: o n8n só acessa este esquema por funções (RPC) que recebem p_loja_id e validam a posse de cada registro.

create schema if not exists equipe;

-- ============================================================ tabelas
create table equipe.lojas (
  id               uuid primary key default gen_random_uuid(),
  iflores_store_id text unique not null,
  nome             text not null,
  status           text not null default 'ativa' check (status in ('ativa','pausada','cancelada')),
  fuso             text not null default 'America/Sao_Paulo',
  criado_em        timestamptz not null default now()
);

create table equipe.lojas_credenciais (
  loja_id               uuid primary key references equipe.lojas(id) on delete cascade,
  iflores_base_url      text not null default 'https://www.iflores.app.br/v1',
  iflores_token_secret  uuid,                 -- id em vault.secrets
  webhook_secret_secret uuid not null,        -- id em vault.secrets
  webhook_url           text not null default 'https://www.iflores.app.br/v1/webhook'
);

create table equipe.agentes_loja (
  loja_id uuid references equipe.lojas(id) on delete cascade,
  agente  text check (agente in ('alex','sol','mari','caio')),
  ativo   boolean not null default true,
  pausado boolean not null default false,
  config  jsonb not null default '{}',
  primary key (loja_id, agente)
);

create table equipe.plataforma_chaves (       -- X-Platform-Key: só o hash fica no banco
  id uuid primary key default gen_random_uuid(),
  nome text not null, hash text unique not null, ativo boolean not null default true,
  criado_em timestamptz not null default now()
);

create table equipe.precos (                  -- créditos cobrados por ação
  acao text primary key, creditos int not null check (creditos >= 0), descricao text
);
insert into equipe.precos values
  ('alex.analise', 3, 'Análise diária completa'),
  ('alex.conversa', 1, 'Mensagem na conversa'),
  ('alex.executar', 2, 'Executar ação autorizada'),
  ('alex.resumo', 1, 'Resumo diário'),
  ('alex.revisao', 0, 'Revisão de 7 dias'),
  ('alex.desfazer', 0, 'Desfazer alteração');

create table equipe.creditos_saldo (
  loja_id uuid primary key references equipe.lojas(id) on delete cascade,
  saldo bigint not null default 0 check (saldo >= 0),
  atualizado timestamptz not null default now()
);

create table equipe.creditos_movimentos (
  id bigserial primary key,
  loja_id uuid not null references equipe.lojas(id) on delete cascade,
  tipo text not null check (tipo in ('compra','bonus','debito','estorno','ajuste')),
  quantidade bigint not null, saldo_apos bigint not null,
  agente text, acao text, idempotencia text not null, detalhes jsonb not null default '{}',
  criado_em timestamptz not null default now(),
  unique (loja_id, idempotencia)
);

create table equipe.uso_ia (
  id bigserial primary key,
  loja_id uuid not null references equipe.lojas(id) on delete cascade,
  agente text not null, acao text not null, modelo text not null,
  tokens_in int not null, tokens_out int not null, custo_usd numeric(10,6) not null,
  execucao_id text, criado_em timestamptz not null default now()
);

create table equipe.produtos (
  loja_id uuid not null references equipe.lojas(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  external_id text not null,
  external_coll text not null default 'products' check (external_coll in ('products','addons')),
  nome text not null, descricao text, categoria text,
  preco numeric(12,2), preco_promocional numeric(12,2),
  ativo boolean, estoque int, ordem int, destaque boolean not null default false,
  custo numeric(12,2), atualizado timestamptz not null default now(),
  primary key (loja_id, id), unique (loja_id, external_id)
);

create table equipe.metricas_diarias (
  loja_id uuid not null references equipe.lojas(id) on delete cascade,
  dia date not null,
  visitas int, carrinhos int, checkouts int, pedidos int, faturamento numeric(12,2),
  vendas_por_produto jsonb not null default '{}',
  visitas_por_produto jsonb not null default '{}',
  visitas_por_pagina jsonb not null default '{}',
  metricas_indisponiveis text[] not null default '{}',
  primary key (loja_id, dia)
);

create table equipe.recomendacoes (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references equipe.lojas(id) on delete cascade,
  chave text not null, tipo text not null, prioridade int not null, titulo text not null,
  conteudo jsonb not null,
  status text not null default 'aguardando_dono'
    check (status in ('aguardando_dono','autorizada','executada','recusada','expirada','falhou')),
  decidido_por text, decidido_em timestamptz,
  revisar_em date, linha_base jsonb, revisao jsonb,
  criado_em timestamptz not null default now(), atualizado timestamptz not null default now()
);
create unique index recomendacoes_aberta_unica on equipe.recomendacoes (loja_id, chave) where status = 'aguardando_dono';
create index on equipe.recomendacoes (loja_id, status);

create table equipe.alteracoes (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references equipe.lojas(id) on delete cascade,
  change_id text not null,
  origem text not null check (origem in ('recomendacao','conversa','desfazer')),
  recomendacao_id uuid references equipe.recomendacoes(id),
  desfaz_id uuid references equipe.alteracoes(id),
  descricao text not null, ops jsonb not null,
  status text not null default 'pendente' check (status in ('pendente','enviada','aplicada','falhou','desfeita')),
  resposta_iflores jsonb, autorizado_por text not null,
  criado_em timestamptz not null default now(), atualizado timestamptz not null default now(),
  unique (loja_id, change_id)
);
create index on equipe.alteracoes (loja_id, criado_em desc);

create table equipe.conversas (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references equipe.lojas(id) on delete cascade,
  agente text not null default 'alex',
  papel text not null check (papel in ('dono','agente','sistema')),
  texto text not null, dados jsonb,
  criado_em timestamptz not null default now()
);
create index on equipe.conversas (loja_id, agente, criado_em desc);

create table equipe.feedback (
  id bigserial primary key,
  loja_id uuid not null references equipe.lojas(id) on delete cascade,
  mensagem_id uuid references equipe.conversas(id) on delete set null,
  util boolean not null, comentario text, criado_em timestamptz not null default now()
);

create table equipe.eventos (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references equipe.lojas(id) on delete cascade,
  tipo text not null, payload jsonb not null,
  enviado_em timestamptz, tentativas int not null default 0, erro text,
  criado_em timestamptz not null default now()
);

create table equipe.sync_estado (
  loja_id uuid references equipe.lojas(id) on delete cascade,
  recurso text check (recurso in ('catalog','sync','analytics')),
  cursor text, ultimo_ok timestamptz, ultimo_erro text,
  primary key (loja_id, recurso)
);

create index on equipe.uso_ia (loja_id, criado_em);
create index on equipe.creditos_movimentos (loja_id, criado_em desc);

-- ============================================================ acesso
-- RLS em tudo e nenhuma política: só as funções abaixo (security definer) leem e gravam.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'equipe' loop
    execute format('alter table equipe.%I enable row level security', t);
  end loop; end $$;
revoke all on schema equipe from public, anon, authenticated;
revoke all on all tables in schema equipe from public, anon, authenticated;
grant usage on schema equipe to service_role;
alter default privileges in schema equipe revoke execute on functions from public;

-- ============================================================ funções internas
create or replace function equipe._dono(p_loja_id uuid) returns void
language plpgsql stable set search_path = equipe, pg_temp as $$
begin
  if p_loja_id is null or not exists (select 1 from lojas where id = p_loja_id) then
    raise exception 'nao_encontrado' using errcode = 'P0002';
  end if;
end $$;

-- ============================================================ lojas e acesso
create or replace function equipe.verificar_plataforma(p_chave text) returns boolean
language sql stable security definer set search_path = equipe, extensions, pg_temp as $$
  select exists (select 1 from plataforma_chaves
                  where ativo and hash = encode(extensions.digest(coalesce(p_chave,''), 'sha256'), 'hex'));
$$;

-- Gera uma chave de plataforma e devolve o valor UMA vez (guarde no gerenciador de senhas).
create or replace function equipe.gerar_chave_plataforma(p_nome text) returns text
language plpgsql security definer set search_path = equipe, extensions, pg_temp as $$
declare k text := 'ifp_' || encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into plataforma_chaves(nome, hash) values (p_nome, encode(extensions.digest(k, 'sha256'), 'hex'));
  return k;
end $$;

create or replace function equipe.resolver_loja(p_ref text, p_agente text default 'alex') returns jsonb
language plpgsql stable security definer set search_path = equipe, pg_temp as $$
declare l lojas; a agentes_loja; s bigint;
begin
  select * into l from lojas where id::text = p_ref or iflores_store_id = p_ref limit 1;
  if l.id is null then return jsonb_build_object('ok', false, 'erro', 'loja_nao_encontrada'); end if;
  if l.status <> 'ativa' then return jsonb_build_object('ok', false, 'erro', 'loja_' || l.status); end if;
  select * into a from agentes_loja where loja_id = l.id and agente = p_agente;
  if a.loja_id is null or not a.ativo then return jsonb_build_object('ok', false, 'erro', 'agente_nao_contratado'); end if;
  if a.pausado then return jsonb_build_object('ok', false, 'erro', 'agente_pausado'); end if;
  select saldo into s from creditos_saldo where loja_id = l.id;
  return jsonb_build_object('ok', true, 'loja_id', l.id, 'iflores_store_id', l.iflores_store_id, 'nome', l.nome,
    'fuso', l.fuso, 'agente', p_agente, 'config', a.config, 'saldo', coalesce(s, 0));
end $$;

create or replace function equipe.listar_lojas_ativas(p_agente text default 'alex') returns jsonb
language sql stable security definer set search_path = equipe, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('loja_id', l.id, 'iflores_store_id', l.iflores_store_id,
           'fuso', l.fuso, 'config', a.config) order by l.criado_em), '[]')
    from lojas l join agentes_loja a on a.loja_id = l.id
   where l.status = 'ativa' and a.agente = p_agente and a.ativo and not a.pausado;
$$;

-- Cria a loja (idempotente por iflores_store_id). webhook_secret só volta na criação.
create or replace function equipe.provisionar_loja(p_iflores_store_id text, p_nome text, p_agentes text[] default array['alex'],
  p_base_url text default null, p_token text default null, p_bonus bigint default 50) returns jsonb
language plpgsql security definer set search_path = equipe, extensions, pg_temp as $$
declare l lojas; seg text; tok uuid; ag text; nova boolean := false;
begin
  if coalesce(trim(p_iflores_store_id), '') = '' or coalesce(trim(p_nome), '') = '' then
    raise exception 'dados_invalidos' using errcode = '22023';
  end if;
  select * into l from lojas where iflores_store_id = p_iflores_store_id;
  if l.id is null then
    nova := true;
    insert into lojas(iflores_store_id, nome) values (p_iflores_store_id, p_nome) returning * into l;
    seg := encode(extensions.gen_random_bytes(24), 'hex');
    if p_token is not null then tok := vault.create_secret(p_token, 'iflores_token_' || l.id); end if;
    insert into lojas_credenciais(loja_id, iflores_base_url, iflores_token_secret, webhook_secret_secret)
    values (l.id, coalesce(p_base_url, 'https://www.iflores.app.br/v1'), tok, vault.create_secret(seg, 'webhook_secret_' || l.id));
    insert into creditos_saldo(loja_id) values (l.id);
    if p_bonus > 0 then perform creditar_creditos(l.id, p_bonus, 'bonus', 'bonus-boas-vindas'); end if;
  else
    update lojas set nome = p_nome where id = l.id;
    if p_token is not null then perform trocar_token_iflores(l.id, p_token, p_base_url); end if;
  end if;
  foreach ag in array coalesce(p_agentes, array['alex']) loop
    insert into agentes_loja(loja_id, agente) values (l.id, ag)
    on conflict (loja_id, agente) do update set ativo = true;
  end loop;
  return jsonb_build_object('loja_id', l.id, 'nova', nova, 'webhook_secret', seg);
end $$;

create or replace function equipe.trocar_token_iflores(p_loja_id uuid, p_token text, p_base_url text default null) returns void
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare c lojas_credenciais;
begin
  perform _dono(p_loja_id);
  select * into c from lojas_credenciais where loja_id = p_loja_id;
  if c.iflores_token_secret is null then
    update lojas_credenciais set iflores_token_secret = vault.create_secret(p_token, 'iflores_token_' || p_loja_id) where loja_id = p_loja_id;
  else
    perform vault.update_secret(c.iflores_token_secret, p_token);
  end if;
  if p_base_url is not null then update lojas_credenciais set iflores_base_url = p_base_url where loja_id = p_loja_id; end if;
end $$;

create or replace function equipe.atualizar_loja(p_loja_id uuid, p_status text default null, p_agente text default null,
  p_agente_ativo boolean default null, p_pausado boolean default null, p_config jsonb default null) returns jsonb
language plpgsql security definer set search_path = equipe, pg_temp as $$
begin
  perform _dono(p_loja_id);
  if p_status is not null then update lojas set status = p_status where id = p_loja_id; end if;
  if p_agente is not null then
    update agentes_loja set ativo = coalesce(p_agente_ativo, ativo), pausado = coalesce(p_pausado, pausado),
           config = case when p_config is null then config else config || p_config end
     where loja_id = p_loja_id and agente = p_agente;
    if not found then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
  end if;
  return resolver_loja(p_loja_id::text, coalesce(p_agente, 'alex'));
end $$;

-- Lê token e segredo do Vault. Usar só dentro do n8n; nunca devolver ao front.
create or replace function equipe.credenciais_iflores(p_loja_id uuid) returns jsonb
language plpgsql stable security definer set search_path = equipe, pg_temp as $$
declare c lojas_credenciais; tok text; seg text;
begin
  perform _dono(p_loja_id);
  select * into c from lojas_credenciais where loja_id = p_loja_id;
  select decrypted_secret into tok from vault.decrypted_secrets where id = c.iflores_token_secret;
  select decrypted_secret into seg from vault.decrypted_secrets where id = c.webhook_secret_secret;
  return jsonb_build_object('base_url', c.iflores_base_url, 'token', tok, 'webhook_url', c.webhook_url, 'webhook_secret', seg);
end $$;

-- ============================================================ créditos
create or replace function equipe.creditar_creditos(p_loja_id uuid, p_qtd bigint, p_tipo text, p_idem text,
  p_detalhes jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare novo bigint; ex creditos_movimentos;
begin
  perform _dono(p_loja_id);
  if p_tipo not in ('compra','bonus','estorno','ajuste') then raise exception 'tipo_invalido' using errcode = '22023'; end if;
  if p_qtd = 0 or (p_qtd < 0 and p_tipo <> 'ajuste') then raise exception 'quantidade_invalida' using errcode = '22023'; end if;
  select * into ex from creditos_movimentos where loja_id = p_loja_id and idempotencia = p_idem;
  if ex.id is not null then return jsonb_build_object('ok', true, 'repetido', true, 'saldo', ex.saldo_apos); end if;
  insert into creditos_saldo(loja_id) values (p_loja_id) on conflict do nothing;
  -- ajuste negativo (estorno de compra) pode zerar, nunca deixar negativo
  update creditos_saldo set saldo = greatest(saldo + p_qtd, 0), atualizado = now() where loja_id = p_loja_id returning saldo into novo;
  insert into creditos_movimentos(loja_id, tipo, quantidade, saldo_apos, idempotencia, detalhes)
  values (p_loja_id, p_tipo, p_qtd, novo, p_idem, p_detalhes);
  return jsonb_build_object('ok', true, 'saldo', novo);
end $$;

create or replace function equipe.debitar_creditos(p_loja_id uuid, p_qtd bigint, p_agente text, p_acao text, p_idem text,
  p_detalhes jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare novo bigint; ex creditos_movimentos;
begin
  perform _dono(p_loja_id);
  if p_qtd < 0 then raise exception 'quantidade_invalida' using errcode = '22023'; end if;
  select * into ex from creditos_movimentos where loja_id = p_loja_id and idempotencia = p_idem;
  if ex.id is not null then return jsonb_build_object('ok', true, 'repetido', true, 'saldo', ex.saldo_apos); end if;
  if p_qtd = 0 then return jsonb_build_object('ok', true, 'saldo', (select saldo from creditos_saldo where loja_id = p_loja_id)); end if;
  update creditos_saldo set saldo = saldo - p_qtd, atualizado = now()
   where loja_id = p_loja_id and saldo >= p_qtd returning saldo into novo;
  if novo is null then return jsonb_build_object('ok', false, 'erro', 'saldo_insuficiente',
    'saldo', coalesce((select saldo from creditos_saldo where loja_id = p_loja_id), 0)); end if;
  insert into creditos_movimentos(loja_id, tipo, quantidade, saldo_apos, agente, acao, idempotencia, detalhes)
  values (p_loja_id, 'debito', -p_qtd, novo, p_agente, p_acao, p_idem, p_detalhes);
  return jsonb_build_object('ok', true, 'saldo', novo);
end $$;

-- Debita pelo preço da tabela equipe.precos (o n8n não precisa saber o valor).
create or replace function equipe.debitar_acao(p_loja_id uuid, p_acao text, p_idem text, p_detalhes jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare pr precos;
begin
  select * into pr from precos where acao = p_acao;
  if pr.acao is null then raise exception 'acao_sem_preco: %', p_acao using errcode = '22023'; end if;
  return debitar_creditos(p_loja_id, pr.creditos, split_part(p_acao, '.', 1), p_acao, p_idem, p_detalhes)
         || jsonb_build_object('creditos', pr.creditos);
end $$;

-- Devolve o débito de uma execução que falhou (idempotente).
create or replace function equipe.estornar_debito(p_loja_id uuid, p_idem_original text) returns jsonb
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare m creditos_movimentos;
begin
  perform _dono(p_loja_id);
  select * into m from creditos_movimentos where loja_id = p_loja_id and idempotencia = p_idem_original and tipo = 'debito';
  if m.id is null then return jsonb_build_object('ok', true, 'nada_a_estornar', true); end if;
  return creditar_creditos(p_loja_id, -m.quantidade, 'estorno', 'estorno:' || p_idem_original, jsonb_build_object('acao', m.acao));
end $$;

create or replace function equipe.extrato_creditos(p_loja_id uuid, p_limite int default 30) returns jsonb
language plpgsql stable security definer set search_path = equipe, pg_temp as $$
begin
  perform _dono(p_loja_id);
  return jsonb_build_object('saldo', coalesce((select saldo from creditos_saldo where loja_id = p_loja_id), 0),
    'extrato', coalesce((select jsonb_agg(jsonb_build_object('em', criado_em, 'tipo', tipo, 'acao', acao,
        'quantidade', quantidade, 'saldo_apos', saldo_apos) order by criado_em desc)
      from (select * from creditos_movimentos where loja_id = p_loja_id order by criado_em desc, id desc limit least(p_limite, 200)) m), '[]'));
end $$;

create or replace function equipe.registrar_uso_ia(p_loja_id uuid, p_agente text, p_acao text, p_modelo text,
  p_tokens_in int, p_tokens_out int, p_custo_usd numeric, p_execucao_id text default null) returns void
language plpgsql security definer set search_path = equipe, pg_temp as $$
begin
  perform _dono(p_loja_id);
  insert into uso_ia(loja_id, agente, acao, modelo, tokens_in, tokens_out, custo_usd, execucao_id)
  values (p_loja_id, p_agente, p_acao, p_modelo, p_tokens_in, p_tokens_out, p_custo_usd, p_execucao_id);
end $$;

create or replace function equipe.chamadas_ia_hoje(p_loja_id uuid) returns int
language sql stable security definer set search_path = equipe, pg_temp as $$
  select count(*)::int from uso_ia u join lojas l on l.id = u.loja_id
   where u.loja_id = p_loja_id and (u.criado_em at time zone l.fuso)::date = (now() at time zone l.fuso)::date;
$$;

-- ============================================================ dados da iFlores
-- p_produtos: [{external_id, external_coll?, nome, descricao?, categoria?, preco?, preco_promocional?, ativo?, estoque?, ordem?}]
create or replace function equipe.salvar_produtos(p_loja_id uuid, p_produtos jsonb) returns int
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare n int;
begin
  perform _dono(p_loja_id);
  insert into produtos as p (loja_id, external_id, external_coll, nome, descricao, categoria, preco, preco_promocional, ativo, estoque, ordem)
  select p_loja_id, x->>'external_id', coalesce(x->>'external_coll', 'products'), x->>'nome', x->>'descricao', x->>'categoria',
         (x->>'preco')::numeric, (x->>'preco_promocional')::numeric, (x->>'ativo')::boolean, (x->>'estoque')::int, (x->>'ordem')::int
    from jsonb_array_elements(p_produtos) x
   where coalesce(x->>'external_id', '') <> '' and coalesce(x->>'nome', '') <> ''
  on conflict (loja_id, external_id) do update set
    external_coll = excluded.external_coll, nome = excluded.nome, descricao = excluded.descricao, categoria = excluded.categoria,
    preco = excluded.preco, preco_promocional = excluded.preco_promocional, ativo = excluded.ativo,
    estoque = excluded.estoque, ordem = excluded.ordem, atualizado = now();
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function equipe.listar_produtos(p_loja_id uuid) returns jsonb
language plpgsql stable security definer set search_path = equipe, pg_temp as $$
begin
  perform _dono(p_loja_id);
  return coalesce((select jsonb_agg(to_jsonb(p) - 'loja_id' order by p.ordem nulls last, p.nome) from produtos p where p.loja_id = p_loja_id), '[]');
end $$;

-- p_dias: [{dia, visitas, carrinhos, checkouts, pedidos, faturamento, vendas_por_produto, visitas_por_produto, visitas_por_pagina, metricas_indisponiveis}]
create or replace function equipe.salvar_metricas(p_loja_id uuid, p_dias jsonb) returns int
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare n int;
begin
  perform _dono(p_loja_id);
  insert into metricas_diarias as m (loja_id, dia, visitas, carrinhos, checkouts, pedidos, faturamento,
    vendas_por_produto, visitas_por_produto, visitas_por_pagina, metricas_indisponiveis)
  select p_loja_id, (x->>'dia')::date, (x->>'visitas')::int, (x->>'carrinhos')::int, (x->>'checkouts')::int,
         (x->>'pedidos')::int, (x->>'faturamento')::numeric,
         coalesce(x->'vendas_por_produto', '{}'), coalesce(x->'visitas_por_produto', '{}'), coalesce(x->'visitas_por_pagina', '{}'),
         coalesce(array(select jsonb_array_elements_text(x->'metricas_indisponiveis')), '{}')
    from jsonb_array_elements(p_dias) x where x ? 'dia'
  on conflict (loja_id, dia) do update set
    visitas = excluded.visitas, carrinhos = excluded.carrinhos, checkouts = excluded.checkouts, pedidos = excluded.pedidos,
    faturamento = excluded.faturamento, vendas_por_produto = excluded.vendas_por_produto,
    visitas_por_produto = excluded.visitas_por_produto, visitas_por_pagina = excluded.visitas_por_pagina,
    metricas_indisponiveis = excluded.metricas_indisponiveis;
  get diagnostics n = row_count;
  return n;
end $$;

-- Soma de uma janela de dias terminando em p_fim (inclusive). Base de toda análise do Alex.
create or replace function equipe.janela_metricas(p_loja_id uuid, p_fim date, p_dias int default 7) returns jsonb
language plpgsql stable security definer set search_path = equipe, pg_temp as $$
declare r jsonb;
begin
  perform _dono(p_loja_id);
  with d as (select * from metricas_diarias where loja_id = p_loja_id and dia between p_fim - (p_dias - 1) and p_fim),
  vp as (select k, sum(v::numeric) s from d, jsonb_each_text(d.vendas_por_produto) e(k, v) group by k),
  vv as (select k, sum(v::numeric) s from d, jsonb_each_text(d.visitas_por_produto) e(k, v) group by k)
  select jsonb_build_object(
    'inicio', p_fim - (p_dias - 1), 'fim', p_fim, 'dias_com_dado', (select count(*) from d),
    'visitas', coalesce((select sum(visitas) from d), 0), 'carrinhos', coalesce((select sum(carrinhos) from d), 0),
    'checkouts', coalesce((select sum(checkouts) from d), 0), 'pedidos', coalesce((select sum(pedidos) from d), 0),
    'faturamento', coalesce((select sum(faturamento) from d), 0),
    'conversao', case when coalesce((select sum(visitas) from d), 0) > 0 then round((select sum(pedidos) from d)::numeric / (select sum(visitas) from d), 4) end,
    'ticket', case when coalesce((select sum(pedidos) from d), 0) > 0 then round((select sum(faturamento) from d) / (select sum(pedidos) from d), 2) end,
    'vendas_por_produto', coalesce((select jsonb_object_agg(k, s) from vp), '{}'),
    'visitas_por_produto', coalesce((select jsonb_object_agg(k, s) from vv), '{}'),
    'metricas_indisponiveis', coalesce((select to_jsonb(array_agg(distinct u.x)) from d, unnest(d.metricas_indisponiveis) as u(x)), '[]'))
  into r;
  return r;
end $$;

create or replace function equipe.sync_cursor(p_loja_id uuid, p_recurso text) returns jsonb
language plpgsql stable security definer set search_path = equipe, pg_temp as $$
begin
  perform _dono(p_loja_id);
  return coalesce((select to_jsonb(s) - 'loja_id' from sync_estado s where loja_id = p_loja_id and recurso = p_recurso),
                  jsonb_build_object('recurso', p_recurso, 'cursor', null));
end $$;

create or replace function equipe.salvar_sync(p_loja_id uuid, p_recurso text, p_cursor text default null, p_erro text default null) returns void
language plpgsql security definer set search_path = equipe, pg_temp as $$
begin
  perform _dono(p_loja_id);
  insert into sync_estado(loja_id, recurso, cursor, ultimo_ok, ultimo_erro)
  values (p_loja_id, p_recurso, p_cursor, case when p_erro is null then now() end, p_erro)
  on conflict (loja_id, recurso) do update set
    cursor = coalesce(excluded.cursor, sync_estado.cursor),
    ultimo_ok = coalesce(excluded.ultimo_ok, sync_estado.ultimo_ok),
    ultimo_erro = excluded.ultimo_erro;
end $$;

-- ============================================================ recomendações
-- p_recs: lista no formato da seção 8.3 do PDF (campo "id" vira a chave).
create or replace function equipe.salvar_recomendacoes(p_loja_id uuid, p_recs jsonb) returns jsonb
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare x jsonb; aberta recomendacoes; ids uuid[] := '{}'; novo uuid;
begin
  perform _dono(p_loja_id);
  for x in select * from jsonb_array_elements(p_recs) loop
    select * into aberta from recomendacoes where loja_id = p_loja_id and chave = x->>'id' and status = 'aguardando_dono';
    if aberta.id is not null then
      update recomendacoes set conteudo = x, titulo = x->>'titulo', prioridade = (x->>'prioridade')::int, atualizado = now()
       where id = aberta.id;
      ids := ids || aberta.id;
    else
      insert into recomendacoes(loja_id, chave, tipo, prioridade, titulo, conteudo)
      values (p_loja_id, x->>'id', x->>'tipo', (x->>'prioridade')::int, x->>'titulo', x) returning id into novo;
      ids := ids || novo;
    end if;
  end loop;
  return to_jsonb(ids);
end $$;

create or replace function equipe.listar_recomendacoes(p_loja_id uuid, p_status text default 'aguardando_dono') returns jsonb
language plpgsql stable security definer set search_path = equipe, pg_temp as $$
begin
  perform _dono(p_loja_id);
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'status', r.status, 'criado_em', r.criado_em,
      'revisar_em', r.revisar_em, 'revisao', r.revisao) || r.conteudo - 'id' order by r.prioridade, r.criado_em)
    from recomendacoes r where r.loja_id = p_loja_id and (p_status is null or r.status = p_status)), '[]');
end $$;

create or replace function equipe.obter_recomendacao(p_loja_id uuid, p_rec_id uuid) returns jsonb
language plpgsql stable security definer set search_path = equipe, pg_temp as $$
declare r recomendacoes;
begin
  select * into r from recomendacoes where id = p_rec_id and loja_id = p_loja_id;
  if r.id is null then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
  return to_jsonb(r) - 'loja_id';
end $$;

create or replace function equipe.decidir_recomendacao(p_loja_id uuid, p_rec_id uuid, p_decisao text, p_por text) returns jsonb
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare r recomendacoes;
begin
  if p_decisao not in ('autorizar','recusar') then raise exception 'decisao_invalida' using errcode = '22023'; end if;
  update recomendacoes set status = case p_decisao when 'autorizar' then 'autorizada' else 'recusada' end,
         decidido_por = p_por, decidido_em = now(), atualizado = now()
   where id = p_rec_id and loja_id = p_loja_id and status = 'aguardando_dono'
  returning * into r;
  if r.id is null then
    if exists (select 1 from recomendacoes where id = p_rec_id and loja_id = p_loja_id) then
      raise exception 'ja_decidida' using errcode = '55000';
    end if;
    raise exception 'nao_encontrado' using errcode = 'P0002';
  end if;
  return to_jsonb(r) - 'loja_id';
end $$;

-- Depois de executar: fixa a linha de base e a data de revisão (ou marca falha e volta para o dono).
create or replace function equipe.concluir_recomendacao(p_loja_id uuid, p_rec_id uuid, p_ok boolean,
  p_linha_base jsonb default null, p_revisar_em date default null) returns jsonb
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare r recomendacoes;
begin
  update recomendacoes set
    status = case when p_ok then 'executada' else 'aguardando_dono' end,
    linha_base = case when p_ok then p_linha_base end, revisar_em = case when p_ok then p_revisar_em end, atualizado = now()
   where id = p_rec_id and loja_id = p_loja_id and status = 'autorizada'
  returning * into r;
  if r.id is null then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
  return to_jsonb(r) - 'loja_id';
end $$;

create or replace function equipe.revisoes_devidas(p_loja_id uuid, p_hoje date) returns jsonb
language plpgsql stable security definer set search_path = equipe, pg_temp as $$
begin
  perform _dono(p_loja_id);
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'titulo', titulo, 'linha_base', linha_base,
      'revisar_em', revisar_em, 'metrica', conteudo->'acompanhamento'->'metrica'))
    from recomendacoes where loja_id = p_loja_id and status = 'executada' and revisao is null and revisar_em <= p_hoje), '[]');
end $$;

create or replace function equipe.salvar_revisao(p_loja_id uuid, p_rec_id uuid, p_revisao jsonb) returns void
language plpgsql security definer set search_path = equipe, pg_temp as $$
begin
  update recomendacoes set revisao = p_revisao || jsonb_build_object('em', now()), atualizado = now()
   where id = p_rec_id and loja_id = p_loja_id and status = 'executada';
  if not found then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
end $$;

-- ============================================================ alterações (histórico com desfazer)
-- p_ops: [{coll, id, before, after}] no formato interno; o n8n converte para a iFlores (seção 9 do PDF).
create or replace function equipe.registrar_alteracao(p_loja_id uuid, p_change_id text, p_origem text, p_descricao text,
  p_ops jsonb, p_por text, p_recomendacao_id uuid default null, p_desfaz_id uuid default null) returns jsonb
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare a alteracoes;
begin
  perform _dono(p_loja_id);
  if p_recomendacao_id is not null and not exists (select 1 from recomendacoes where id = p_recomendacao_id and loja_id = p_loja_id) then
    raise exception 'nao_encontrado' using errcode = 'P0002';
  end if;
  if p_desfaz_id is not null and not exists (select 1 from alteracoes where id = p_desfaz_id and loja_id = p_loja_id) then
    raise exception 'nao_encontrado' using errcode = 'P0002';
  end if;
  insert into alteracoes(loja_id, change_id, origem, descricao, ops, autorizado_por, recomendacao_id, desfaz_id)
  values (p_loja_id, p_change_id, p_origem, p_descricao, p_ops, p_por, p_recomendacao_id, p_desfaz_id)
  on conflict (loja_id, change_id) do nothing
  returning * into a;
  if a.id is null then select * into a from alteracoes where loja_id = p_loja_id and change_id = p_change_id; end if;
  return to_jsonb(a) - 'loja_id';
end $$;

create or replace function equipe.atualizar_alteracao(p_loja_id uuid, p_change_id text, p_status text, p_resposta jsonb default null) returns jsonb
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare a alteracoes;
begin
  update alteracoes set status = p_status, resposta_iflores = coalesce(p_resposta, resposta_iflores), atualizado = now()
   where loja_id = p_loja_id and change_id = p_change_id returning * into a;
  if a.id is null then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
  if p_status = 'aplicada' and a.desfaz_id is not null then
    update alteracoes set status = 'desfeita', atualizado = now() where id = a.desfaz_id and loja_id = p_loja_id;
  end if;
  return to_jsonb(a) - 'loja_id';
end $$;

-- Gera a alteração inversa. Recusa se não estiver aplicada, se já foi desfeita ou se é de outra loja.
create or replace function equipe.preparar_desfazer(p_loja_id uuid, p_alteracao_id uuid) returns jsonb
language plpgsql stable security definer set search_path = equipe, pg_temp as $$
declare a alteracoes;
begin
  select * into a from alteracoes where id = p_alteracao_id and loja_id = p_loja_id;
  if a.id is null then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
  if a.status <> 'aplicada' or a.origem = 'desfazer' then raise exception 'nao_pode_desfazer' using errcode = '55000'; end if;
  return jsonb_build_object('change_id', 'desfazer-' || a.change_id, 'origem', 'desfazer', 'desfaz_id', a.id,
    'descricao', 'Desfez: ' || a.descricao,
    'ops', (select jsonb_agg(jsonb_build_object('coll', o->'coll', 'id', o->'id', 'before', o->'after', 'after', o->'before'))
              from jsonb_array_elements(a.ops) o));
end $$;

create or replace function equipe.listar_alteracoes(p_loja_id uuid, p_limite int default 50) returns jsonb
language plpgsql stable security definer set search_path = equipe, pg_temp as $$
begin
  perform _dono(p_loja_id);
  return coalesce((select jsonb_agg(to_jsonb(a) - 'loja_id' || jsonb_build_object('pode_desfazer', a.status = 'aplicada' and a.origem <> 'desfazer')
      order by a.criado_em desc)
    from (select * from alteracoes where loja_id = p_loja_id order by criado_em desc limit least(p_limite, 200)) a), '[]');
end $$;

-- ============================================================ conversa, feedback, eventos
create or replace function equipe.salvar_mensagem(p_loja_id uuid, p_papel text, p_texto text, p_dados jsonb default null,
  p_agente text default 'alex') returns jsonb
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare c conversas;
begin
  perform _dono(p_loja_id);
  insert into conversas(loja_id, agente, papel, texto, dados) values (p_loja_id, p_agente, p_papel, p_texto, p_dados) returning * into c;
  return to_jsonb(c) - 'loja_id';
end $$;

create or replace function equipe.obter_mensagem(p_loja_id uuid, p_mensagem_id uuid) returns jsonb
language plpgsql stable security definer set search_path = equipe, pg_temp as $$
declare c conversas;
begin
  select * into c from conversas where id = p_mensagem_id and loja_id = p_loja_id;
  if c.id is null then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
  return to_jsonb(c) - 'loja_id';
end $$;

create or replace function equipe.historico_conversa(p_loja_id uuid, p_n int default 20, p_agente text default 'alex') returns jsonb
language plpgsql stable security definer set search_path = equipe, pg_temp as $$
begin
  perform _dono(p_loja_id);
  return coalesce((select jsonb_agg(to_jsonb(c) - 'loja_id' order by c.criado_em)
    from (select * from conversas where loja_id = p_loja_id and agente = p_agente order by criado_em desc limit least(p_n, 200)) c), '[]');
end $$;

create or replace function equipe.salvar_feedback(p_loja_id uuid, p_mensagem_id uuid, p_util boolean, p_comentario text default null) returns void
language plpgsql security definer set search_path = equipe, pg_temp as $$
begin
  if not exists (select 1 from conversas where id = p_mensagem_id and loja_id = p_loja_id) then
    raise exception 'nao_encontrado' using errcode = 'P0002';
  end if;
  insert into feedback(loja_id, mensagem_id, util, comentario) values (p_loja_id, p_mensagem_id, p_util, p_comentario);
end $$;

create or replace function equipe.registrar_evento(p_loja_id uuid, p_tipo text, p_payload jsonb, p_enviado boolean default false,
  p_erro text default null) returns uuid
language plpgsql security definer set search_path = equipe, pg_temp as $$
declare i uuid;
begin
  perform _dono(p_loja_id);
  insert into eventos(loja_id, tipo, payload, enviado_em, tentativas, erro)
  values (p_loja_id, p_tipo, p_payload, case when p_enviado then now() end, 1, p_erro) returning id into i;
  return i;
end $$;

-- ============================================================ permissões das funções
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'equipe'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop; end $$;
revoke all on function equipe._dono(uuid) from service_role;
