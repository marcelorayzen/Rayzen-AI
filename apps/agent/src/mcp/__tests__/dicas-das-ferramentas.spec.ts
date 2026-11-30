import { spawnSync } from 'child_process'
import { readFileSync } from 'fs'
import { join, resolve } from 'path'

/**
 * A4.4 (30/11): o índice M8ven achou as 33 ferramentas do MCP sem nenhuma dica de comportamento.
 * As dicas moram em `dicas-das-ferramentas.mjs`, fonte única dos dois servidores. Este teste é o
 * anti-drift: ferramenta nova sem dica falha aqui, e a dica de leitura não pode divergir da lista
 * `FERRAMENTAS_DE_LEITURA`, que é a fronteira de verdade.
 *
 * Os servidores são ESM executados direto pelo Node, sem build: o módulo é lido num processo à
 * parte e os servidores, como texto (mesmo recurso de `escopo-leitura.spec.ts`).
 */
const DIR = resolve(__dirname, '..')
const HTTP = readFileSync(join(DIR, 'rayzen-mcp-http.mjs'), 'utf8')
const STDIO = readFileSync(join(DIR, 'rayzen-mcp.mjs'), 'utf8')

type Dicas = { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean }

function rodar<T>(corpo: string): T {
  const modulo = join(DIR, 'dicas-das-ferramentas.mjs').replace(/\\/g, '/')
  const script = `import * as m from 'file:///${modulo}'; const r = await (async () => { ${corpo} })(); console.log(JSON.stringify(r))`
  const r = spawnSync(process.execPath, ['--input-type=module', '--eval', script], { encoding: 'utf8' })
  expect(r.stderr).toBe('')
  return JSON.parse(r.stdout) as T
}

const DICAS = rodar<Record<string, Dicas>>('return m.DICAS_DAS_FERRAMENTAS')

function nomesDasFerramentas(fonte: string): string[] {
  const bloco = fonte.slice(fonte.indexOf('const TOOLS = ['))
  return [...bloco.matchAll(/^ {4}name: '(rayzen_[a-z_]+)'/gm)].map((m) => m[1])
}

function lista(fonte: string, nome: string): string[] {
  const bloco = fonte.match(new RegExp(`const ${nome} = new Set\\(\\[([\\s\\S]*?)\\]\\)`))?.[1] ?? ''
  return [...bloco.matchAll(/'(rayzen_[a-z_]+)'/g)].map((m) => m[1])
}

const doHttp = nomesDasFerramentas(HTTP)
const doStdio = nomesDasFerramentas(STDIO)
const leitura = lista(HTTP, 'FERRAMENTAS_DE_LEITURA')
const propostas = lista(HTTP, 'FERRAMENTAS_DE_PROPOSTA')

describe('MCP — dicas de comportamento das ferramentas (A4.4)', () => {
  it('as listas foram encontradas (senão os testes abaixo passariam vazios)', () => {
    expect(doHttp.length).toBeGreaterThan(30)
    expect(doStdio.length).toBeGreaterThan(20)
    expect(leitura.length).toBeGreaterThan(10)
    expect(propostas.length).toBeGreaterThan(3)
  })

  it('toda ferramenta dos dois servidores tem dica', () => {
    const semDica = [...new Set([...doHttp, ...doStdio])].filter((n) => !DICAS[n])
    expect(semDica).toEqual([])
  })

  it('nenhuma dica sobra sem ferramenta (nome errado vira dica morta)', () => {
    const todas = new Set([...doHttp, ...doStdio])
    expect(Object.keys(DICAS).filter((n) => !todas.has(n))).toEqual([])
  })

  it('cada dica traz as quatro, todas booleanas', () => {
    for (const [nome, d] of Object.entries(DICAS)) {
      for (const k of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const) {
        expect([nome, k, typeof d[k]]).toEqual([nome, k, 'boolean'])
      }
    }
  })

  it('toda ferramenta da lista FERRAMENTAS_DE_LEITURA se declara só leitura', () => {
    expect(leitura.filter((n) => !DICAS[n]?.readOnlyHint)).toEqual([])
  })

  /**
   * O inverso não vale por inteiro: o `rayzen_blueprint_preview` só lê ("sem salvar nada"), mas
   * ficou fora do token de leitura por escolha. Exceção nova precisa entrar aqui de propósito.
   */
  it('fora da lista de leitura, só as exceções nomeadas se declaram só leitura', () => {
    const excecoes = doHttp.filter((n) => DICAS[n]?.readOnlyHint && !leitura.includes(n))
    expect(excecoes).toEqual(['rayzen_blueprint_preview'])
  })

  it('proposta não é leitura nem destrói: o efeito máximo é um cartão esperando aprovação', () => {
    for (const n of propostas) expect([n, DICAS[n].readOnlyHint, DICAS[n].destructiveHint]).toEqual([n, false, false])
  })

  it('destrutiva nunca é marcada como leitura', () => {
    expect(Object.entries(DICAS).filter(([, d]) => d.destructiveHint && d.readOnlyHint).map(([n]) => n)).toEqual([])
  })

  it('só a rayzen_agent_task sai do Rayzen (age na máquina do agent desktop)', () => {
    expect(Object.entries(DICAS).filter(([, d]) => d.openWorldHint).map(([n]) => n)).toEqual(['rayzen_agent_task'])
  })

  it('os dois servidores listam as ferramentas passando por comDicas', () => {
    expect(HTTP).toMatch(/ListToolsRequestSchema, async \(\) => \(\{\s*tools: comDicas\(/)
    expect(STDIO).toContain('ListToolsRequestSchema, async () => ({ tools: comDicas(TOOLS) })')
  })

  it('comDicas acrescenta annotations sem mexer na lista recebida', () => {
    const r = rodar<{ saida: Array<{ name: string; annotations?: Dicas }>; original: Array<Record<string, unknown>> }>(`
      const original = [{ name: 'rayzen_get_state', description: 'x' }, { name: 'rayzen_add_event' }]
      const saida = m.comDicas(original)
      return { saida, original }
    `)
    expect(r.saida[0].annotations).toMatchObject({ readOnlyHint: true })
    expect(r.saida[1].annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false })
    expect(r.original[0]).not.toHaveProperty('annotations')
  })
})
