/**
 * A7.2 (29/11): como estão todos os projetos, numa resposta só.
 *
 * Desde 29/11 o Marcelo constrói na pasta de cada projeto e o Rayzen acompanha. Para ele conversar
 * e gerenciar tudo daqui, a pergunta "como estão os produtos" precisa de uma resposta que não
 * dependa de chamar uma ferramenta por projeto, nem de o modelo lembrar de cada um.
 *
 * Cada linha diz de onde vem a fila (`plano`, quando o repositório tem o bloco `rayzen:meta`, ou
 * `sintese`, quando é o resumo do modelo a partir dos eventos): sem isso, palpite e plano
 * pareceriam a mesma coisa. Esta função só monta; quem consulta é o `CarteiraService`.
 */

export type TokensDaSessao = { entrada: number; saida: number; cacheLido: number; cacheCriado: number }

export interface LinhaDaCarteira {
  id: string
  nome: string
  status: string
  /** A meta ativa do Goal Graph; sem meta, o objetivo do estado. */
  meta: string | null
  fonteDaFila: 'plano' | 'sintese' | 'vazia'
  arquivoDoPlano: string | null
  criterios: { feitos: number; total: number } | null
  /** Os três primeiros próximos passos, na ordem do estado. */
  proximos: string[]
  ultimaAtividade: string | null
  esperandoVoce: { perguntas: number; aprovacoes: number; parados: number }
  semana: {
    sessoesSandbox: number
    sandboxUsd: number
    /** Sessões interativas (Claude Code) que gravaram tokens no fim de sessão (A7.5). */
    sessoesInterativas: number
    tokens: TokensDaSessao | null
  }
}

export interface DadosDaCarteira {
  projetos: Array<{ id: string; name: string; status: string }>
  estados: Array<{ projectId: string; objective: string | null; nextSteps: unknown; planSource: unknown }>
  metas: Array<{ projectId: string; title: string; successCriteria: unknown }>
  atividade: Array<{ projectId: string | null; ts: Date | null }>
  sandbox: Array<{ projectId: string; sessoes: number; usd: number }>
  perguntas: Array<{ projectId: string; n: number }>
  aprovacoes: Array<{ projectId: string | null; n: number }>
  parados: Array<{ projectId: string | null; n: number }>
  finsDeSessao: Array<{ projectId: string | null; metadata: unknown }>
}

const MAX_PROXIMOS = 3

function porProjeto<T extends { projectId: string | null }>(lista: T[]): Map<string, T> {
  const mapa = new Map<string, T>()
  for (const item of lista) if (item.projectId && !mapa.has(item.projectId)) mapa.set(item.projectId, item)
  return mapa
}

function tituloDoPasso(passo: unknown): string | null {
  if (typeof passo === 'string') return passo.trim() || null
  if (passo && typeof passo === 'object' && typeof (passo as { title?: unknown }).title === 'string') {
    return ((passo as { title: string }).title).trim() || null
  }
  return null
}

function planoDoEstado(planSource: unknown): { source: string; status: string } | null {
  if (!planSource || typeof planSource !== 'object') return null
  const { source, status } = planSource as { source?: unknown; status?: unknown }
  return typeof source === 'string' && typeof status === 'string' ? { source, status } : null
}

const numero = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** O total de tokens que o `session_end` gravou, ou null se ele não traz (sessão de antes da A7.5). */
export function tokensDoFimDeSessao(metadata: unknown): { sessionId: string; total: TokensDaSessao } | null {
  if (!metadata || typeof metadata !== 'object') return null
  const { sessionId, tokens } = metadata as { sessionId?: unknown; tokens?: { total?: Record<string, unknown> } }
  const t = tokens?.total
  if (typeof sessionId !== 'string' || !t) return null
  return {
    sessionId,
    total: { entrada: numero(t.entrada), saida: numero(t.saida), cacheLido: numero(t.cacheLido), cacheCriado: numero(t.cacheCriado) },
  }
}

const somaDe = (t: TokensDaSessao) => t.entrada + t.saida + t.cacheLido + t.cacheCriado

/**
 * O total gravado é o ACUMULADO do transcript: uma sessão retomada encerra de novo com o mesmo
 * `sessionId` e um número maior. Somar os dois contaria em dobro; vale o maior por sessão.
 */
function tokensDaSemana(fins: DadosDaCarteira['finsDeSessao']) {
  const porProjeto = new Map<string, Map<string, TokensDaSessao>>()
  for (const fim of fins) {
    const lido = fim.projectId ? tokensDoFimDeSessao(fim.metadata) : null
    if (!lido) continue
    const sessoes = porProjeto.get(fim.projectId!) ?? new Map<string, TokensDaSessao>()
    const atual = sessoes.get(lido.sessionId)
    if (!atual || somaDe(lido.total) > somaDe(atual)) sessoes.set(lido.sessionId, lido.total)
    porProjeto.set(fim.projectId!, sessoes)
  }
  const resultado = new Map<string, { sessoes: number; tokens: TokensDaSessao }>()
  for (const [projectId, sessoes] of porProjeto) {
    const tokens: TokensDaSessao = { entrada: 0, saida: 0, cacheLido: 0, cacheCriado: 0 }
    for (const t of sessoes.values()) {
      tokens.entrada += t.entrada; tokens.saida += t.saida
      tokens.cacheLido += t.cacheLido; tokens.cacheCriado += t.cacheCriado
    }
    resultado.set(projectId, { sessoes: sessoes.size, tokens })
  }
  return resultado
}

export function montarCarteira(dados: DadosDaCarteira): LinhaDaCarteira[] {
  const estados = porProjeto(dados.estados)
  const metas = porProjeto(dados.metas)
  const atividade = porProjeto(dados.atividade)
  const sandbox = porProjeto(dados.sandbox)
  const perguntas = porProjeto(dados.perguntas)
  const aprovacoes = porProjeto(dados.aprovacoes)
  const parados = porProjeto(dados.parados)
  const tokens = tokensDaSemana(dados.finsDeSessao)

  const linhas = dados.projetos.map((p): LinhaDaCarteira => {
    const estado = estados.get(p.id)
    const meta = metas.get(p.id)
    const plano = planoDoEstado(estado?.planSource)
    const planoManda = plano?.status === 'ativa'
    const proximos = (Array.isArray(estado?.nextSteps) ? estado!.nextSteps as unknown[] : [])
      .map(tituloDoPasso).filter((t): t is string => !!t).slice(0, MAX_PROXIMOS)
    const criterios = Array.isArray(meta?.successCriteria)
      ? {
          feitos: (meta!.successCriteria as Array<{ done?: unknown }>).filter((c) => c?.done === true).length,
          total: (meta!.successCriteria as unknown[]).length,
        }
      : null
    const daSandbox = sandbox.get(p.id)
    const interativas = tokens.get(p.id)
    return {
      id: p.id,
      nome: p.name,
      status: p.status,
      meta: meta?.title ?? estado?.objective ?? null,
      fonteDaFila: planoManda ? 'plano' : proximos.length ? 'sintese' : 'vazia',
      arquivoDoPlano: planoManda ? plano!.source : null,
      criterios: criterios && criterios.total > 0 ? criterios : null,
      proximos,
      ultimaAtividade: atividade.get(p.id)?.ts?.toISOString() ?? null,
      esperandoVoce: {
        perguntas: perguntas.get(p.id)?.n ?? 0,
        aprovacoes: aprovacoes.get(p.id)?.n ?? 0,
        parados: parados.get(p.id)?.n ?? 0,
      },
      semana: {
        sessoesSandbox: daSandbox?.sessoes ?? 0,
        sandboxUsd: Math.round((daSandbox?.usd ?? 0) * 100) / 100,
        sessoesInterativas: interativas?.sessoes ?? 0,
        tokens: interativas?.tokens ?? null,
      },
    }
  })

  // Quem espera o Marcelo vem primeiro; depois, o mais recente. Projeto sem atividade vai ao fim.
  const espera = (l: LinhaDaCarteira) => l.esperandoVoce.perguntas + l.esperandoVoce.aprovacoes + l.esperandoVoce.parados
  return linhas.sort((a, b) =>
    Number(espera(b) > 0) - Number(espera(a) > 0)
    || (b.ultimaAtividade ?? '').localeCompare(a.ultimaAtividade ?? ''))
}
