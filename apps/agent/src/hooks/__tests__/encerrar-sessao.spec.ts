import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/**
 * A1.0b — ao encerrar a sessão, o Rayzen se atualiza sozinho.
 *
 * Até 25/11 o grafo, o plano e o checkpoint dependiam de alguém lembrar de pedir. O grafo ficou
 * parado de 22/06 a 25/11 sem ninguém notar. Os módulos são `.mjs` (o hook roda do `src`, sem
 * build), então o teste os executa num processo Node à parte, como `sincronizar-plano.spec.ts`.
 */
const dir = resolve(__dirname, '..').replace(/\\/g, '/')

function rodar(corpo: string) {
  const script = `
    import { deveEncerrar, encerrarSessao, INTERVALO_CODEX_MS, tokensDoTranscript } from 'file:///${dir}/encerrar-sessao.mjs'
    import { avisoGrafoVelho, GRAFO_VELHO_MS } from 'file:///${dir}/grafo-velho.mjs'
    const chamadas = []
    const falhar = new Set(JSON.parse(process.env.FALHAR ?? '[]'))
    globalThis.fetch = async (url, init = {}) => {
      const caminho = new URL(url).pathname
      chamadas.push({ caminho, metodo: init.method ?? 'GET', corpo: init.body ? JSON.parse(init.body) : null })
      if (falhar.has(caminho)) return { ok: false, status: 500, json: async () => ({}) }
      return { ok: true, status: 200, json: async () => (caminho.endsWith('/tasks') ? { id: 't1' } : { goal: { id: 'g1' } }) }
    }
    const saida = await (async () => { ${corpo} })()
    console.log(JSON.stringify({ saida, chamadas }))
  `
  return spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    encoding: 'utf8', env: { ...process.env, FALHAR: process.env.FALHAR ?? '[]' },
  })
}

function json(r: ReturnType<typeof rodar>) {
  expect(r.stderr).toBe('')
  expect(r.status).toBe(0)
  return JSON.parse(r.stdout) as { saida: unknown; chamadas: Array<{ caminho: string; metodo: string; corpo: Record<string, unknown> | null }> }
}

function repoComPlano(arquivo = 'plano-duas-trilhas.md'): string {
  const raiz = mkdtempSync(join(tmpdir(), 'rayzen-enc-'))
  mkdirSync(join(raiz, '.git'))
  mkdirSync(join(raiz, 'docs'))
  writeFileSync(join(raiz, 'docs', arquivo),
    '<!-- rayzen:meta status=ativa -->\n# Meta\n- [ ] x1 Um\n<!-- /rayzen:meta -->\n- [ ] **A1.1 Próxima**\n')
  return raiz.replace(/\\/g, '/')
}

describe('encerrar-sessao — quando encerrar', () => {
  it('SessionEnd do Claude Code sempre encerra; o Stop dele, nunca (é a cada turno)', () => {
    const { saida } = json(rodar(`return [
      deveEncerrar({ evento: 'SessionEnd', cliente: undefined, ultimoEm: null, agora: 1 }),
      deveEncerrar({ evento: 'Stop', cliente: undefined, ultimoEm: null, agora: 1 }),
    ]`))
    expect(saida).toEqual([true, false])
  })

  it('o Codex não tem SessionEnd: o Stop encerra, com intervalo mínimo por sessão', () => {
    const { saida } = json(rodar(`const t = 10 * INTERVALO_CODEX_MS; return [
      deveEncerrar({ evento: 'Stop', cliente: 'codex', ultimoEm: null, agora: t }),
      deveEncerrar({ evento: 'Stop', cliente: 'codex', ultimoEm: t - INTERVALO_CODEX_MS + 1, agora: t }),
      deveEncerrar({ evento: 'Stop', cliente: 'codex', ultimoEm: t - INTERVALO_CODEX_MS, agora: t }),
    ]`))
    expect(saida).toEqual([true, false, true])
  })
})

describe('encerrar-sessao — a sequência', () => {
  const base = (raiz: string) =>
    `return await encerrarSessao({ repoRoot: '${raiz}', projectId: 'p1', sessionId: 's1', cliente: 'claude-code', apiUrl: 'http://api.test', apiToken: 'tk' })`

  it('grafo → plano → checkpoint, e registra o resultado de cada passo num evento', () => {
    const raiz = repoComPlano()
    const { saida, chamadas } = json(rodar(base(raiz)))

    const tarefa = chamadas.find((c) => c.caminho === '/tasks')!
    expect(tarefa.corpo).toMatchObject({ module: 'jarvis', action: 'graphify_sync', targetRole: 'desktop', payload: { cwd: raiz, projectId: 'p1' } })
    expect(String(tarefa.corpo!.idempotencyKey)).toMatch(/^session-end:s1:/)

    const ordem = chamadas.map((c) => c.caminho)
    const iTarefa = ordem.indexOf('/tasks')
    const iPlano = ordem.indexOf('/projects/p1/state/plano-vigente')
    const iCheckpoint = ordem.indexOf('/synthesis/checkpoint')
    const iEvento = ordem.indexOf('/events/cli')
    expect(iTarefa).toBeGreaterThanOrEqual(0)
    expect(iPlano).toBeGreaterThan(iTarefa)
    expect(iCheckpoint).toBeGreaterThan(iPlano)
    expect(iEvento).toBeGreaterThan(iCheckpoint)

    const evento = chamadas[iEvento].corpo!
    expect(evento).toMatchObject({ projectId: 'p1', type: 'note', metadata: { kind: 'session_end', sessionId: 's1' } })
    const passos = (evento.metadata as { passos: Array<{ passo: string; ok: boolean }> }).passos
    expect(passos.map((p) => [p.passo, p.ok])).toEqual([['grafo', true], ['plano', true], ['checkpoint', true]])
    expect(saida).toEqual(passos)
  })

  it('um passo que falha fica registrado como falha e não impede os seguintes', () => {
    process.env.FALHAR = JSON.stringify(['/tasks'])
    try {
      const { chamadas } = json(rodar(base(repoComPlano())))
      const evento = chamadas.find((c) => c.caminho === '/events/cli')!.corpo!
      const passos = (evento.metadata as { passos: Array<{ passo: string; ok: boolean; detalhe: string }> }).passos
      expect(passos[0]).toMatchObject({ passo: 'grafo', ok: false })
      expect(passos[0].detalhe).toContain('500')
      expect(passos.slice(1).map((p) => p.ok)).toEqual([true, true])
      expect(String(evento.content)).toContain('grafo ✗')
    } finally {
      delete process.env.FALHAR
    }
  })

  /**
   * Em 25/11 o passo saiu "plano ✓" com a rota respondendo 404 (a api do servidor ainda não
   * tinha a A1.0): a sincronização não olhava o status HTTP. Sucesso declarado sem conferir é o
   * mesmo silêncio que deixou o grafo parado cinco meses.
   */
  it('sincronização do plano recusada pelo servidor é falha, não sucesso', () => {
    process.env.FALHAR = JSON.stringify(['/projects/p1/state/plano-vigente'])
    try {
      const { chamadas } = json(rodar(base(repoComPlano())))
      const passos = (chamadas.find((c) => c.caminho === '/events/cli')!.corpo!.metadata as { passos: Array<{ passo: string; ok: boolean; detalhe: string }> }).passos
      expect(passos.find((p) => p.passo === 'plano')).toMatchObject({ ok: false })
      expect(passos.find((p) => p.passo === 'plano')!.detalhe).toContain('500')
    } finally {
      delete process.env.FALHAR
    }
  })

  /**
   * 29/11: o plano passou a valer para todo projeto do padrão Rayzen, no
   * `docs/ESTADO-DO-PROJETO.md` que todos já têm. Antes só o Rayzen AI sincronizava.
   */
  it('projeto com o plano no ESTADO-DO-PROJETO sincroniza no fim de sessão', () => {
    const { chamadas } = json(rodar(base(repoComPlano('ESTADO-DO-PROJETO.md'))))
    const plano = chamadas.find((c) => c.caminho === '/projects/p1/state/plano-vigente')!
    expect(plano.corpo).toMatchObject({ source: 'docs/ESTADO-DO-PROJETO.md', status: 'ativa', nextSteps: ['A1.1 Próxima'] })
  })

  it('repositório sem plano vigente não sincroniza plano, e isso não é falha', () => {
    const raiz = mkdtempSync(join(tmpdir(), 'rayzen-enc-')).replace(/\\/g, '/')
    const { chamadas } = json(rodar(base(raiz)))
    expect(chamadas.map((c) => c.caminho)).not.toContain('/projects/p1/state/plano-vigente')
    const passos = (chamadas.find((c) => c.caminho === '/events/cli')!.corpo!.metadata as { passos: Array<{ passo: string; ok: boolean }> }).passos
    expect(passos.find((p) => p.passo === 'plano')).toMatchObject({ ok: true })
  })
})

/**
 * A1.0c — evidência de QA no fim de sessão.
 *
 * Não vira TestRun (`/qa/reports/ingest`): o pass rate do painel é do repositório inteiro, e uma
 * sessão que rodou um spec só apareceria como "10 de 10". Vai no `session_end`, com o
 * `description` do comando (o sinal) e o resumo do runner, nunca o comando em si.
 */
describe('encerrar-sessao — testes que a sessão rodou', () => {
  it('extrai o resumo do jest, inclusive de várias suítes do pnpm recursivo', () => {
    const saida = [
      'apps/api-v2 test: Test Suites: 52 passed, 52 total',
      'apps/api-v2 test: Tests:       410 passed, 410 total',
      'apps/agent test: Tests:       2 failed, 1108 passed, 1110 total',
    ].join('\n')
    const { saida: r } = json(rodar(`const { resumoDeTeste } = await import('file:///${dir}/encerrar-sessao.mjs'); return [
      resumoDeTeste(${JSON.stringify(saida)}),
      resumoDeTeste('Tests  3 passed (3)'),
      resumoDeTeste('compilado sem erros'),
    ]`))
    expect(r).toEqual(['410 passed, 410 total | 2 failed, 1108 passed, 1110 total', '3 passed (3)', null])
  })

  it('o que a sessão registrou vai no session_end e o registro é limpo depois', () => {
    const sessao = `qa-${Date.now()}`
    const raiz = mkdtempSync(join(tmpdir(), 'rayzen-enc-')).replace(/\\/g, '/')
    const { saida, chamadas } = json(rodar(`
      const { registrarTeste, testesDaSessao } = await import('file:///${dir}/encerrar-sessao.mjs')
      registrarTeste('${sessao}', { descricao: 'Run agent hook specs', resumo: '43 passed, 43 total' })
      await encerrarSessao({ repoRoot: '${raiz}', projectId: 'p1', sessionId: '${sessao}', cliente: 'claude-code', apiUrl: 'http://api.test', apiToken: 'tk' })
      return testesDaSessao('${sessao}')
    `))
    const evento = chamadas.find((c) => c.caminho === '/events/cli')!.corpo!
    expect((evento.metadata as { testes: unknown[] }).testes).toEqual([
      expect.objectContaining({ descricao: 'Run agent hook specs', resumo: '43 passed, 43 total' }),
    ])
    expect(String(evento.content)).toContain('testes: 1 rodada')
    expect(saida).toEqual([])
  })

  it('sessão sem testes não inventa evidência', () => {
    const raiz = mkdtempSync(join(tmpdir(), 'rayzen-enc-')).replace(/\\/g, '/')
    const { chamadas } = json(rodar(`return await encerrarSessao({ repoRoot: '${raiz}', projectId: 'p1', sessionId: 'sem-testes-${Date.now()}', cliente: 'claude-code', apiUrl: 'http://api.test', apiToken: 'tk' })`))
    const evento = chamadas.find((c) => c.caminho === '/events/cli')!.corpo!
    expect((evento.metadata as { testes: unknown[] }).testes).toEqual([])
    expect(String(evento.content)).not.toContain('testes')
  })
})

describe('ligação nos hooks', () => {
  const { readFileSync } = jest.requireActual<typeof import('node:fs')>('node:fs')
  const hook = readFileSync(join(__dirname, '..', 'rayzen-hook.mjs'), 'utf8')
  const contexto = readFileSync(join(__dirname, '..', 'rayzen-context-hook.mjs'), 'utf8')

  it('o rayzen-hook dispara o encerramento e não grava o SessionEnd como atividade', () => {
    const iDisparo = hook.indexOf('dispararEncerramento({')
    const iSaida = hook.indexOf("if (hookEvent === 'SessionEnd') process.exit(0)")
    const iPost = hook.indexOf('post(`${cfg.apiUrl}/events/cli`, payload')
    expect(iDisparo).toBeGreaterThan(0)
    expect(iSaida).toBeGreaterThan(iDisparo)
    expect(iPost).toBeGreaterThan(iSaida)
  })

  it('o PostToolUse de Bash/PowerShell registra o resumo de teste pelo description, não pelo comando', () => {
    const inicio = hook.indexOf('// A1.0c')
    expect(inicio).toBeGreaterThan(0)
    const trecho = hook.slice(inicio, inicio + 700)
    expect(hook).toContain('registrarTeste(sessionId')
    expect(trecho).toContain('tool_response')
    expect(trecho).toMatch(/descricao:\s*payload\.tool_input\?\.description/)
    expect(trecho).not.toMatch(/descricao:[^\n]*command/)
  })

  it('o contexto injetado avisa do grafo velho junto com a identidade', () => {
    expect(contexto).toContain("import { avisoGrafoVelho } from './grafo-velho.mjs'")
    expect(contexto).toMatch(/formatarIdentidade\(cfg, projectId, v2Base, extractCwd\(raw\)\)/)
  })
})

describe('grafo-velho — o aviso na abertura', () => {
  function repoComGrafo(idadeMs: number): string {
    const raiz = mkdtempSync(join(tmpdir(), 'rayzen-grafo-'))
    mkdirSync(join(raiz, 'graphify-out'))
    const arquivo = join(raiz, 'graphify-out', 'graph.json')
    writeFileSync(arquivo, '{}')
    const quando = new Date(Date.now() - idadeMs)
    utimesSync(arquivo, quando, quando)
    mkdirSync(join(raiz, 'apps', 'x'), { recursive: true })
    return raiz.replace(/\\/g, '/')
  }

  it('calado quando o grafo é recente, inclusive a partir de uma subpasta', () => {
    const raiz = repoComGrafo(60 * 60 * 1000)
    const { saida } = json(rodar(`return avisoGrafoVelho('${raiz}/apps/x', Date.now())`))
    expect(saida).toBeNull()
  })

  it('avisa com a idade quando passa do limite — a data vem do arquivo, não de agora', () => {
    const raiz = repoComGrafo(30 * 24 * 60 * 60 * 1000)
    const { saida } = json(rodar(`return [avisoGrafoVelho('${raiz}', Date.now()), GRAFO_VELHO_MS]`))
    const [aviso, limite] = saida as [string, number]
    expect(limite).toBeLessThan(30 * 24 * 60 * 60 * 1000)
    expect(aviso).toContain('30d')
    expect(aviso).toContain('graphify update .')
  })

  it('sem grafo no repositório, não inventa aviso', () => {
    const raiz = mkdtempSync(join(tmpdir(), 'rayzen-grafo-')).replace(/\\/g, '/')
    const { saida } = json(rodar(`return avisoGrafoVelho('${raiz}', Date.now())`))
    expect(saida).toBeNull()
  })
})

/**
 * A7.5 (29/11): o site "saiu caro" e o Rayzen só sabia o custo da sandbox (US$ 3,01). As sessões
 * interativas não passam pelo LiteLLM; o custo delas está no `usage` do transcript do Claude Code.
 */
describe('encerrar-sessao — tokens da sessão interativa', () => {
  const resposta = (id: string, model: string, entrada: number, saida: number, cacheLido = 0, cacheCriado = 0) => JSON.stringify({
    type: 'assistant',
    message: { id, model, usage: { input_tokens: entrada, output_tokens: saida, cache_read_input_tokens: cacheLido, cache_creation_input_tokens: cacheCriado } },
  })

  function transcript(linhas: string[], subagentes: Record<string, string[]> = {}): string {
    const pasta = mkdtempSync(join(tmpdir(), 'rayzen-transcript-'))
    const arquivo = join(pasta, 'sessao-1.jsonl')
    writeFileSync(arquivo, linhas.join('\n'))
    if (Object.keys(subagentes).length) {
      mkdirSync(join(pasta, 'sessao-1', 'subagents'), { recursive: true })
      for (const [nome, l] of Object.entries(subagentes)) writeFileSync(join(pasta, 'sessao-1', 'subagents', nome), l.join('\n'))
    }
    return arquivo.replace(/\\/g, '/')
  }

  it('a mesma resposta em várias linhas (um bloco por linha) conta uma vez, e soma por modelo', () => {
    const arquivo = transcript([
      JSON.stringify({ type: 'user', message: { content: 'oi' } }),
      resposta('m1', 'claude-opus-5-5', 2, 100, 1000, 500),
      resposta('m1', 'claude-opus-5-5', 2, 100, 1000, 500),
      resposta('m2', 'claude-haiku-5-5', 10, 20),
      '{ quebrada "usage"',
    ])
    const { saida } = json(rodar(`return tokensDoTranscript('${arquivo}')`))
    expect(saida).toEqual({
      total: { entrada: 12, saida: 120, cacheLido: 1000, cacheCriado: 500 },
      porModelo: {
        'claude-opus-5-5': { entrada: 2, saida: 100, cacheLido: 1000, cacheCriado: 500 },
        'claude-haiku-5-5': { entrada: 10, saida: 20, cacheLido: 0, cacheCriado: 0 },
      },
      respostas: 2,
      subagentes: 0,
    })
  })

  it('os subagentes, gravados ao lado do transcript, entram na conta', () => {
    const arquivo = transcript([resposta('m1', 'claude-opus-5-5', 1, 1)], { 'agent-a.jsonl': [resposta('s1', 'claude-sonnet-5-5', 5, 5)] })
    const { saida } = json(rodar(`return tokensDoTranscript('${arquivo}')`)) as { saida: { total: { saida: number }; subagentes: number } }
    expect(saida.total.saida).toBe(6)
    expect(saida.subagentes).toBe(1)
  })

  it('sem transcript (Codex) ou sem resposta nenhuma, não inventa número', () => {
    const vazio = transcript([JSON.stringify({ type: 'user', message: { content: 'oi' } })])
    const { saida } = json(rodar(`return [tokensDoTranscript(undefined), tokensDoTranscript('/nao/existe.jsonl'), tokensDoTranscript('${vazio}')]`))
    expect(saida).toEqual([null, null, null])
  })

  it('o fim de sessão grava os tokens no session_end e resume no texto', () => {
    const arquivo = transcript([resposta('m1', 'claude-opus-5-5', 2, 35_000, 1_200_000, 0)])
    const raiz = mkdtempSync(join(tmpdir(), 'rayzen-enc-')).replace(/\\/g, '/')
    const { chamadas } = json(rodar(
      `return await encerrarSessao({ repoRoot: '${raiz}', projectId: 'p1', sessionId: 's1', cliente: 'claude-code', apiUrl: 'http://api.test', apiToken: 'tk', transcriptPath: '${arquivo}' })`,
    ))
    const evento = chamadas.find((c) => c.caminho === '/events/cli')!.corpo!
    expect((evento.metadata as { tokens: { total: unknown } }).tokens.total).toEqual({ entrada: 2, saida: 35_000, cacheLido: 1_200_000, cacheCriado: 0 })
    expect(String(evento.content)).toContain('tokens: 35 mil de saída, 1,2 mi de entrada')
  })
})
