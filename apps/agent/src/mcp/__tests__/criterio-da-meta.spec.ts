import { readFileSync } from 'fs'
import { join } from 'path'

/**
 * A1.2 — `rayzen_update_goal_criterion` nos dois servidores MCP.
 *
 * A regra mora na API (`POST /projects/:id/graph/goal/criteria/:criteriaId/evidencia`): com
 * plano vigente o plano manda e a ferramenta só grava a evidência; sem plano, marca. Os dois
 * servidores só repassam — por isso o teste confere a mesma rota e os mesmos campos nos dois.
 * Os `.mjs` rodam sem build, então são lidos como texto, como em `escopo-leitura.spec.ts`.
 */
const stdio = readFileSync(join(__dirname, '..', 'rayzen-mcp.mjs'), 'utf8')
const http = readFileSync(join(__dirname, '..', 'rayzen-mcp-http.mjs'), 'utf8')

function caso(fonte: string): string {
  const i = fonte.indexOf("case 'rayzen_update_goal_criterion'")
  expect(i).toBeGreaterThan(0)
  return fonte.slice(i, fonte.indexOf('break', i))
}

describe.each([['stdio', stdio], ['http', http]])('rayzen_update_goal_criterion — %s', (_nome, fonte) => {
  it('é declarada com projectId, criterionId e evidencia obrigatórios', () => {
    const i = fonte.indexOf("name: 'rayzen_update_goal_criterion'")
    expect(i).toBeGreaterThan(0)
    const def = fonte.slice(i, i + 1800)
    expect(def).toMatch(/required:\s*\[\s*'projectId',\s*'criterionId',\s*'evidencia'\s*\]/)
    expect(def).toContain('plano')
  })

  it('repassa para a rota de evidência, sem default de projeto', () => {
    const corpo = caso(fonte)
    expect(corpo).toContain('requireProjectId(args)')
    expect(corpo).toContain('/graph/goal/criteria/${encodeURIComponent(args.criterionId)}/evidencia')
    expect(corpo).toMatch(/evidencia:\s*args\.evidencia/)
  })
})

it('grava dado: fica fora do escopo de leitura do servidor HTTP', () => {
  const lista = http.slice(http.indexOf('const FERRAMENTAS_DE_LEITURA'), http.indexOf('])', http.indexOf('const FERRAMENTAS_DE_LEITURA')))
  expect(lista).not.toContain('rayzen_update_goal_criterion')
})
