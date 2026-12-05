import { workflow, node, trigger, sticky, newCredential, splitInBatches, nextBatch, expr } from '@n8n/workflow-sdk';

const agenda = trigger({
  type: 'n8n-nodes-base.scheduleTrigger',
  version: 1.2,
  config: { name: 'Todo dia 06:00', parameters: { rule: { interval: [{ field: 'days', triggerAtHour: 6, triggerAtMinute: 0 }] } } }
});

const listar = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Listar lojas com Alex ativo',
    parameters: { operation: 'executeQuery', query: "select equipe.listar_lojas_ativas('alex') as lojas" },
    credentials: { postgres: newCredential('Equipe Supabase Postgres') }
  }
});

const separar = node({
  type: 'n8n-nodes-base.splitOut',
  version: 1,
  config: { name: 'Uma loja por item', parameters: { fieldToSplitOut: 'lojas' } }
});

const loop = splitInBatches({ version: 3, config: { name: 'Loja por loja', parameters: { batchSize: 1 } } });

const buscar = node({
  type: 'n8n-nodes-base.executeWorkflow',
  version: 1.2,
  config: {
    name: 'Buscar métricas na iFlores',
    onError: 'continueErrorOutput',
    parameters: {
      source: 'database',
      workflowId: { __rl: true, mode: 'id', value: 'R3VDrIEe8JKCDSkU', cachedResultName: 'Equipe · CORE · Chamar iFlores' },
      workflowInputs: {
        mappingMode: 'defineBelow',
        value: {
          loja_id: expr('{{ $json.loja_id }}'),
          metodo: 'GET',
          caminho: expr("/analytics/diario?de={{ $now.minus({ days: 14 }).toFormat('yyyy-MM-dd') }}&ate={{ $now.minus({ days: 1 }).toFormat('yyyy-MM-dd') }}"),
          corpo: expr('{{ {} }}')
        },
        matchingColumns: [],
        schema: [
          { id: 'loja_id', displayName: 'loja_id', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string' },
          { id: 'metodo', displayName: 'metodo', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string' },
          { id: 'caminho', displayName: 'caminho', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string' },
          { id: 'corpo', displayName: 'corpo', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'object' }
        ]
      },
      mode: 'once',
      options: { waitForSubWorkflow: true }
    }
  }
});

const mapear = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Mapear dias',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const r = $input.first().json.resposta || {};
const indisponiveis = Array.isArray(r.metricas_indisponiveis) ? r.metricas_indisponiveis : [];
const n = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const dias = (r.dias || []).filter((d) => d && d.data).map((d) => ({
  dia: String(d.data).slice(0, 10),
  visitas: n(d.visitas),
  carrinhos: n(d.carrinhos),
  checkouts: n(d.checkouts),
  pedidos: n(d.pedidos),
  faturamento: n(d.faturamento),
  vendas_por_produto: obj(d.vendas),
  visitas_por_produto: obj(d.buscas),
  visitas_por_pagina: obj(d.visitas_pagina),
  metricas_indisponiveis: indisponiveis,
}));
return [{ json: { loja_id: $('Loja por loja').first().json.loja_id, dias } }];`
    }
  }
});

const salvar = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Salvar métricas',
    parameters: {
      operation: 'executeQuery',
      query: "select equipe.salvar_metricas($1::uuid, $2::jsonb) as salvos, equipe.salvar_sync($1::uuid, 'analytics', null, null) as sync",
      options: { queryReplacement: expr('{{ $json.loja_id }},{{ JSON.stringify($json.dias) }}') }
    },
    credentials: { postgres: newCredential('Equipe Supabase Postgres') }
  }
});

const erro = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Registrar erro da loja',
    parameters: {
      operation: 'executeQuery',
      query: "select equipe.salvar_sync($1::uuid, 'analytics', null, $2) as sync",
      options: { queryReplacement: expr("{{ $('Loja por loja').first().json.loja_id }},{{ String($json.error?.message ?? $json.error ?? 'erro desconhecido').slice(0, 500) }}") }
    },
    credentials: { postgres: newCredential('Equipe Supabase Postgres') }
  }
});

const nota = sticky('## Alex · Métricas (todo dia 06:00)\nPara cada loja com o Alex ativo: busca os últimos 14 dias em /analytics/diario e grava em equipe.metricas_diarias.\n\nUma loja com erro não para as outras: o erro fica em equipe.sync_estado.', [], { color: 5 });

export default workflow('equipe-alex-metricas', 'Equipe · Alex · Métricas (diário 06:00)')
  .add(agenda)
  .to(listar)
  .to(separar)
  .to(loop.onEachBatch(
    buscar.onError(erro.to(nextBatch(loop)))
      .to(mapear.to(salvar.to(nextBatch(loop))))
  ))
  .add(nota)
  .group('Lojas', [listar, separar], { description: 'Lista as lojas com o Alex ativo, uma por item.' })
  .group('Gravar', [mapear, salvar], { description: 'Converte os dias da iFlores para o formato do Supabase e grava.' });
