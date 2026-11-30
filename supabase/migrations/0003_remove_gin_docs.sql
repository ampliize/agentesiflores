-- O índice GIN em data nunca é usado (o núcleo só filtra por coll, id e tenant_id) e era
-- reescrito a cada gravação, gastando a cota de disco do banco. Pode ser recriado se um dia
-- houver consulta por conteúdo do JSON.
drop index if exists public.docs_coll_data_gin;
