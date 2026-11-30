/**
 * A4.4 (30/11): as dicas de comportamento de cada ferramenta do MCP (`annotations` da
 * especificação: `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`).
 *
 * O índice M8ven, analisando o espelho público em 30/11, achou as 33 ferramentas sem nenhuma dica.
 * Sem elas, o cliente trata uma leitura como se pudesse mudar alguma coisa e pede confirmação para
 * tudo, ou, pior, trata uma escrita que substitui como se só acrescentasse.
 *
 * Fonte única dos dois servidores (`rayzen-mcp-http.mjs` e `rayzen-mcp.mjs`). Ferramenta nova sem
 * entrada aqui falha o teste `dicas-das-ferramentas.spec.ts`, e as de leitura são conferidas contra
 * a lista `FERRAMENTAS_DE_LEITURA` do servidor HTTP: as duas listas não podem divergir.
 *
 * Dica é dica: quem garante o que cada token pode chamar continua sendo o escopo no servidor.
 */

/** Só lê do Rayzen. */
const LEITURA = Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false })
/** Cria um cartão de proposta; nada acontece sem a aprovação de uma pessoa. */
const PROPOSTA = Object.freeze({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false })
/** Grava algo novo no Rayzen sem mexer no que existe; repetir grava de novo. */
const ACRESCENTA = Object.freeze({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false })
/** Substitui o que existe no Rayzen; repetir com os mesmos argumentos dá no mesmo. */
const SUBSTITUI = Object.freeze({ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false })

export const DICAS_DAS_FERRAMENTAS = Object.freeze({
  // Leitura
  rayzen_get_context: LEITURA,
  rayzen_search_memory: LEITURA,
  rayzen_get_state: LEITURA,
  rayzen_get_events: LEITURA,
  rayzen_get_wiki: LEITURA,
  rayzen_get_goal: LEITURA,
  rayzen_get_resume: LEITURA,
  rayzen_get_autonomy: LEITURA,
  rayzen_list_projects: LEITURA,
  rayzen_list_specialists: LEITURA,
  rayzen_list_files: LEITURA,
  rayzen_read_file: LEITURA,
  rayzen_project_overview: LEITURA,
  rayzen_portfolio: LEITURA,
  // Analisa o blueprint e devolve o que seria criado, "sem salvar nada".
  rayzen_blueprint_preview: LEITURA,
  rayzen_guardian_status: LEITURA,

  // Propostas: o efeito máximo é um envelope esperando aprovação.
  rayzen_propose_project: PROPOSTA,
  rayzen_propose_session: PROPOSTA,
  rayzen_propose_routine: PROPOSTA,
  rayzen_propose_memory: PROPOSTA,
  rayzen_propose_knowledge: PROPOSTA,

  // Escrita que só acrescenta
  rayzen_add_event: ACRESCENTA,
  rayzen_register_decision: ACRESCENTA,
  rayzen_capture_learning: ACRESCENTA,
  rayzen_checkpoint: ACRESCENTA,
  rayzen_create_project: ACRESCENTA,
  rayzen_blueprint_import: ACRESCENTA,
  rayzen_blueprint_import_markdown: ACRESCENTA,
  rayzen_blueprint_create_feature_plan: ACRESCENTA,
  // Dispara uma análise e grava o relatório.
  rayzen_guardian_analyze: ACRESCENTA,

  // Escrita que substitui
  rayzen_update_planning: SUBSTITUI,
  rayzen_set_project_status: SUBSTITUI,
  rayzen_update_goal_criterion: SUBSTITUI,
  // Cria a meta nova e PAUSA a anterior; chamar duas vezes cria duas.
  rayzen_create_goal: Object.freeze({ ...SUBSTITUI, idempotentHint: false }),

  // Fora do Rayzen: executa ações no agent desktop (arquivos, terminal, git), atrás da whitelist.
  rayzen_agent_task: Object.freeze({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }),
})

/** A lista de ferramentas com as dicas, para o `tools/list`. Não altera a lista recebida. */
export function comDicas(ferramentas) {
  return ferramentas.map((f) => {
    const dicas = DICAS_DAS_FERRAMENTAS[f.name]
    return dicas ? { ...f, annotations: { ...dicas } } : f
  })
}
