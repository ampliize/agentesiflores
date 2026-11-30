// Loja piloto em produção, para os testes reais do Alex.
//
//   Criar a loja (contrata só o Alex por padrão) e receber a chave e o link do painel:
//     IFLORES_PLATFORM_KEY=... node scripts/loja-piloto.mjs criar --nome "Flores da Ana" [--id 12345] [--agentes alex,sol]
//   Carregar os dados reais da loja (formato em docs/modelo-importacao.json):
//     LOJA_API_KEY=ifa_... node scripts/loja-piloto.mjs importar --arquivo dados-da-loja.json
//   Gerar um novo link de acesso (vale 8 horas) para o lojista:
//     IFLORES_PLATFORM_KEY=... node scripts/loja-piloto.mjs sessao --id 12345
//   Ler as avaliações que o lojista deu às respostas do Alex:
//     LOJA_API_KEY=ifa_... node scripts/loja-piloto.mjs avaliacoes
//
// BASE_URL muda o servidor (padrão: https://agentesiflores.vercel.app). As chaves ficam só no seu terminal.
import fs from 'node:fs';

const BASE = (process.env.BASE_URL || 'https://agentesiflores.vercel.app').replace(/\/$/, '');
const [cmd, ...resto] = process.argv.slice(2);
const arg = (nome, padrao) => { const i = resto.indexOf(`--${nome}`); return i >= 0 ? resto[i + 1] : padrao; };
const sair = (msg) => { console.error(msg); process.exit(1); };
const precisa = (v, nome) => v || sair(`Defina ${nome} (variável de ambiente).`);

async function chamar(caminho, { metodo = 'GET', corpo, plataforma, loja } = {}) {
  const res = await fetch(`${BASE}${caminho}`, {
    method: metodo,
    headers: { ...(plataforma ? { 'x-platform-key': plataforma } : {}), ...(loja ? { authorization: `Bearer ${loja}` } : {}), ...(corpo ? { 'content-type': 'application/json' } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) sair(`${metodo} ${caminho} → ${res.status}: ${json.error || json.mensagem || JSON.stringify(json)}`);
  return json;
}

if (cmd === 'criar') {
  const nome = arg('nome') || sair('Use --nome "Nome da floricultura"');
  const agentes = (arg('agentes', 'alex')).split(',').map((x) => x.trim()).filter(Boolean);
  const r = await chamar('/api/v1/plataforma/lojas', { metodo: 'POST', plataforma: precisa(process.env.IFLORES_PLATFORM_KEY, 'IFLORES_PLATFORM_KEY'), corpo: { nome, iflores_store_id: arg('id') || null, agentes } });
  console.log(`Loja criada: ${r.loja_id}\nAgentes: ${agentes.join(', ')}\n`);
  console.log(`Chave da loja (guarde em local seguro; ela aparece só agora):\n  ${r.api_key}\n`);
  console.log(`Link do painel para o lojista (vale 8 horas):\n  ${r.panel_url}\n`);
  console.log('Próximo passo: carregar os dados da loja com o comando "importar".');
} else if (cmd === 'importar') {
  const arquivo = arg('arquivo') || sair('Use --arquivo dados-da-loja.json');
  const dados = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  const r = await chamar('/api/v1/importar', { metodo: 'POST', loja: precisa(process.env.LOJA_API_KEY, 'LOJA_API_KEY'), corpo: dados });
  console.log(`Importado: ${r.produtos} produto(s), ${r.insumos} insumo(s), ${r.dias} dia(s) de números, ${r.clientes} cliente(s), ${r.pedidos} pedido(s)${r.configuracoes ? ', configurações da loja' : ''}.`);
  const rotinas = await chamar('/api/v1/rotinas', { metodo: 'POST', loja: process.env.LOJA_API_KEY });
  console.log(`Rotinas rodadas agora: ${(rotinas.feitos || []).join(', ') || 'nenhuma'}. As recomendações do Alex já estão no painel.`);
} else if (cmd === 'sessao') {
  const id = arg('id') || sair('Use --id <id da loja na iFlores ou loja_...>');
  const r = await chamar(`/api/v1/plataforma/lojas/${encodeURIComponent(id)}/sessao`, { metodo: 'POST', plataforma: precisa(process.env.IFLORES_PLATFORM_KEY, 'IFLORES_PLATFORM_KEY') });
  console.log(`Link do painel (vale 8 horas):\n  ${r.panel_url}`);
} else if (cmd === 'avaliacoes') {
  const lista = await chamar('/api/v1/feedback', { loja: precisa(process.env.LOJA_API_KEY, 'LOJA_API_KEY') });
  const uteis = lista.filter((f) => f.util).length;
  console.log(`${lista.length} avaliação(ões): ${uteis} ajudou, ${lista.length - uteis} não ajudou.\n`);
  for (const f of lista.filter((x) => !x.util)) console.log(`✗ ${f.em.slice(0, 16)}  "${f.pergunta}"\n  resposta: ${f.resposta.slice(0, 200).replace(/\n/g, ' ')}\n  motivo: ${f.comentario || '(sem comentário)'}\n`);
} else {
  console.log('Comandos: criar, importar, sessao, avaliacoes. Veja o topo deste arquivo.');
}
