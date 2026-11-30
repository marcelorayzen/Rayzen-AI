import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const modulo = resolve(__dirname, '..', 'sincronizar-plano.mjs').replace(/\\/g, '/')

function executar(nome: string, chamada: string) {
  const script = `import { ${nome} } from 'file:///${modulo}'; const resultado = ${chamada}; console.log(JSON.stringify(resultado))`
  return spawnSync(process.execPath, ['--input-type=module', '--eval', script], { encoding: 'utf8' })
}

describe('sincronizar-plano', () => {
  it('lê critérios e o status do bloco ativo', () => {
    const markdown = '<!-- rayzen:meta status=ativa -->\n# Meta\n- [ ] c1 Primeiro\n- [x] c2 Segundo\n<!-- /rayzen:meta -->'
    const r = executar('lerPlanoVigente', `lerPlanoVigente(${JSON.stringify(markdown)})`)
    expect(r.status).toBe(0)
    expect(JSON.parse(r.stdout)).toEqual({
      status: 'ativa', title: 'Meta',
      successCriteria: [{ id: 'c1', text: 'Primeiro', done: false }, { id: 'c2', text: 'Segundo', done: true }],
    })
  })

  it('acha a raiz do repositório pelo arquivo de plano editado, com barra do Windows', () => {
    const r = executar('raizDoPlanoEditado', `[
      raizDoPlanoEditado(${JSON.stringify('C:\\p\\site\\docs\\ESTADO-DO-PROJETO.md')}),
      raizDoPlanoEditado('/p/rayzen-ai/docs/plano-duas-trilhas.md'),
      raizDoPlanoEditado('/p/site/docs/BACKLOG.md'),
      raizDoPlanoEditado(undefined),
    ]`)
    expect(r.status).toBe(0)
    expect(JSON.parse(r.stdout)).toEqual(['C:/p/site', '/p/rayzen-ai', null, null])
  })

  it('usa somente tarefas abertas como fila', () => {
    const markdown = '- [x] **A1.0 Feita**\n- [ ] **A1.1 Próxima**\n- [ ] **B1.1 Depois**'
    const r = executar('tarefasAbertas', `tarefasAbertas(${JSON.stringify(markdown)})`)
    expect(r.status).toBe(0)
    expect(JSON.parse(r.stdout)).toEqual(['A1.1 Próxima', 'B1.1 Depois'])
  })
})

/**
 * 29/11: o plano vale para todo projeto do padrão Rayzen, no `docs/ESTADO-DO-PROJETO.md`. A
 * edição só sincroniza quando o arquivo editado é o que governa o repositório.
 */
describe('sincronizar-plano — plano por projeto', () => {
  const META = '<!-- rayzen:meta status=ativa -->\n# Produto X no ar\n- [ ] p1 Primeiro\n<!-- /rayzen:meta -->\n- [ ] **P1 Fazer a vitrine**\n'

  function repo(arquivos: Record<string, string>, comGit = true): string {
    const raiz = mkdtempSync(join(tmpdir(), 'rayzen-plano-'))
    if (comGit) mkdirSync(join(raiz, '.git'))
    mkdirSync(join(raiz, 'docs'))
    for (const [nome, conteudo] of Object.entries(arquivos)) writeFileSync(join(raiz, 'docs', nome), conteudo)
    return raiz.replace(/\\/g, '/')
  }

  function sincronizar(args: string) {
    const script = `
      import { sincronizarPlanoVigente } from 'file:///${modulo}'
      const chamadas = []
      globalThis.fetch = async (url, init = {}) => {
        chamadas.push({ caminho: new URL(url).pathname, metodo: init.method ?? 'GET', corpo: init.body ? JSON.parse(init.body) : null })
        return { ok: true, status: 200, json: async () => ({ goal: { id: 'g1' } }) }
      }
      const saida = await sincronizarPlanoVigente({ ...${args}, projectId: 'p1', apiUrl: 'http://api.test', apiToken: 'tk' })
      console.log(JSON.stringify({ saida, chamadas }))
    `
    const r = spawnSync(process.execPath, ['--input-type=module', '--eval', script], { encoding: 'utf8' })
    expect(r.stderr).toBe('')
    return JSON.parse(r.stdout) as { saida: Record<string, unknown> | null; chamadas: Array<{ caminho: string; metodo: string; corpo: Record<string, unknown> | null }> }
  }

  it('editar o ESTADO-DO-PROJETO com o bloco grava meta e próximos passos daquele projeto', () => {
    const raiz = repo({ 'ESTADO-DO-PROJETO.md': META })
    const { saida, chamadas } = sincronizar(`{ filePath: '${raiz}/docs/ESTADO-DO-PROJETO.md' }`)
    expect(saida).toEqual({ source: 'docs/ESTADO-DO-PROJETO.md', status: 'ativa', nextSteps: ['P1 Fazer a vitrine'] })
    expect(chamadas.find((c) => c.metodo === 'PATCH')!.corpo).toMatchObject({ title: 'Produto X no ar' })
    expect(chamadas.map((c) => c.caminho)).toContain('/projects/p1/state/plano-vigente')
  })

  it('ESTADO sem o bloco não escreve nada: o projeto continua com a síntese', () => {
    const raiz = repo({ 'ESTADO-DO-PROJETO.md': '# Estado\n\nsem meta ainda\n' })
    const { saida, chamadas } = sincronizar(`{ filePath: '${raiz}/docs/ESTADO-DO-PROJETO.md' }`)
    expect(saida).toEqual({ skipped: 'sem_bloco' })
    expect(chamadas).toEqual([])
  })

  it('no Rayzen AI o plano-duas-trilhas manda: editar um ESTADO do mesmo repositório não sobrescreve', () => {
    const raiz = repo({ 'plano-duas-trilhas.md': META, 'ESTADO-DO-PROJETO.md': META.replace('Produto X', 'Outro') })
    const { saida, chamadas } = sincronizar(`{ filePath: '${raiz}/docs/ESTADO-DO-PROJETO.md' }`)
    expect(saida).toEqual({ skipped: 'outro_arquivo_governa', source: 'docs/plano-duas-trilhas.md' })
    expect(chamadas).toEqual([])
  })

  it('fim de sessão acha sozinho o arquivo que governa', () => {
    const raiz = repo({ 'ESTADO-DO-PROJETO.md': META })
    const { saida } = sincronizar(`{ repoRoot: '${raiz}' }`)
    expect(saida).toMatchObject({ source: 'docs/ESTADO-DO-PROJETO.md' })
  })

  it('docs/ESTADO-DO-PROJETO.md fora da raiz de um repositório não fala por ele', () => {
    const raiz = repo({ 'ESTADO-DO-PROJETO.md': META }, false)
    const { saida, chamadas } = sincronizar(`{ filePath: '${raiz}/docs/ESTADO-DO-PROJETO.md' }`)
    expect(saida).toEqual({ skipped: 'sem_bloco' })
    expect(chamadas).toEqual([])
  })
})

/**
 * 30/11: uma sessão aberta no `rayzen-ai` ia editar o ESTADO do `rayzen-site`. O hook usava o
 * projeto da pasta da SESSÃO e gravaria a meta do site no Rayzen AI. O dono do plano é o
 * repositório onde o arquivo está.
 */
describe('sincronizar-plano — o dono do plano é o repositório do arquivo', () => {
  const META = '<!-- rayzen:meta status=ativa -->\n# Site pronto\n- [ ] c1 Um\n<!-- /rayzen:meta -->\n- [ ] **P1 Fazer**\n'

  function repo(): string {
    const raiz = mkdtempSync(join(tmpdir(), 'rayzen-dono-'))
    mkdirSync(join(raiz, '.git'))
    mkdirSync(join(raiz, 'docs'))
    writeFileSync(join(raiz, 'docs', 'ESTADO-DO-PROJETO.md'), META)
    return raiz.replace(/\\/g, '/')
  }

  function editar(filePath: string, donos: Record<string, string>) {
    const script = `
      import { sincronizarPlanoEditado } from 'file:///${modulo}'
      const chamadas = []
      const pedidas = []
      globalThis.fetch = async (url, init = {}) => {
        chamadas.push({ caminho: new URL(url).pathname, metodo: init.method ?? 'GET' })
        return { ok: true, status: 200, json: async () => ({ goal: { id: 'g1' } }) }
      }
      const donos = ${JSON.stringify(donos)}
      const saida = await sincronizarPlanoEditado({
        filePath: ${JSON.stringify(filePath)},
        resolverProjeto: async (raiz) => { pedidas.push(raiz); return donos[raiz] ?? null },
        apiUrl: 'http://api.test', apiToken: 'tk',
      })
      console.log(JSON.stringify({ saida, chamadas, pedidas }))
    `
    const r = spawnSync(process.execPath, ['--input-type=module', '--eval', script], { encoding: 'utf8' })
    expect(r.stderr).toBe('')
    return JSON.parse(r.stdout) as { saida: Record<string, unknown> | null; chamadas: Array<{ caminho: string }>; pedidas: string[] }
  }

  it('grava no projeto do repositório do arquivo, resolvido pela raiz dele', () => {
    const raiz = repo()
    const { saida, chamadas, pedidas } = editar(`${raiz}/docs/ESTADO-DO-PROJETO.md`, { [raiz]: 'projeto-do-site' })
    expect(pedidas).toEqual([raiz])
    expect(saida).toMatchObject({ projectId: 'projeto-do-site', source: 'docs/ESTADO-DO-PROJETO.md' })
    expect(chamadas.every((c) => c.caminho.startsWith('/projects/projeto-do-site/'))).toBe(true)
  })

  it('sem dono resolvido, não grava em lugar nenhum', () => {
    const raiz = repo()
    const { saida, chamadas } = editar(`${raiz}/docs/ESTADO-DO-PROJETO.md`, {})
    expect(saida).toEqual({ skipped: 'dono_nao_resolvido', raiz })
    expect(chamadas).toEqual([])
  })

  it('arquivo que não é plano nem pergunta o dono', () => {
    const { saida, pedidas } = editar('/p/site/src/main.ts', {})
    expect(saida).toBeNull()
    expect(pedidas).toEqual([])
  })

  /**
   * Repositório público guarda o plano em `.local/PLANO.md`, fora do git (30/11): marcenaria,
   * desafio-kodie e Itapevi já mantêm as notas internas em `.local/`.
   */
  it('plano em .local/PLANO.md, para repositório público, sincroniza com a fonte certa', () => {
    const raiz = mkdtempSync(join(tmpdir(), 'rayzen-local-')).replace(/\\/g, '/')
    mkdirSync(join(raiz, '.git'))
    mkdirSync(join(raiz, '.local'))
    writeFileSync(join(raiz, '.local', 'PLANO.md'), META)
    const { saida } = editar(`${raiz}/.local/PLANO.md`, { [raiz]: 'projeto-publico' })
    expect(saida).toMatchObject({ projectId: 'projeto-publico', source: '.local/PLANO.md', nextSteps: ['P1 Fazer'] })
  })

  it('com ESTADO e .local/PLANO.md, o ESTADO manda e editar o local não sobrescreve', () => {
    const raiz = repo()
    mkdirSync(join(raiz, '.local'))
    writeFileSync(join(raiz, '.local', 'PLANO.md'), META.replace('Site pronto', 'Outro'))
    const { saida, chamadas } = editar(`${raiz}/.local/PLANO.md`, { [raiz]: 'p' })
    expect(saida).toMatchObject({ skipped: 'outro_arquivo_governa', source: 'docs/ESTADO-DO-PROJETO.md' })
    expect(chamadas).toEqual([])
  })
})
