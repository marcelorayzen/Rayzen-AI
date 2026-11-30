import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Onde mora o plano de um repositório, em ordem de precedência.
 *
 * Até 29/11 só o Rayzen AI tinha plano (`docs/plano-duas-trilhas.md`): nos outros projetos, a meta
 * e os próximos passos eram a síntese do modelo, refeita a cada atualização. O `rayzen-site` seguia
 * com "concluir para publicação" depois de publicado. Agora qualquer projeto do padrão Rayzen põe
 * o bloco `rayzen:meta` e as tarefas no `docs/ESTADO-DO-PROJETO.md`, que todo projeto do padrão já
 * tem, e o Rayzen espelha o arquivo como espelha o plano do Rayzen AI.
 *
 * Vale o primeiro arquivo da lista que existe **e** tem o bloco: no Rayzen AI, o
 * `plano-duas-trilhas.md` continua mandando mesmo que um dia exista um ESTADO no repositório.
 *
 * `.local/PLANO.md` (30/11) é para repositório PÚBLICO: marcenaria, desafio-kodie e Itapevi guardam
 * as notas internas em `.local/`, fora do git, e o kodie tirou de propósito as menções ao Rayzen
 * do que é publicado. Plano interno no ESTADO versionado iria para o GitHub aberto.
 */
export const ARQUIVOS_DE_PLANO = ['docs/plano-duas-trilhas.md', 'docs/ESTADO-DO-PROJETO.md', '.local/PLANO.md']

const normalizar = (p) => String(p).replace(/\\/g, '/')
const mesmoCaminho = (a, b) => normalizar(a).toLowerCase() === normalizar(b).toLowerCase()

/** Raiz do repositório de um arquivo de plano editado, ou null se o caminho não é de plano. */
export function raizDoPlanoEditado(filePath) {
  if (!filePath) return null
  const caminho = normalizar(filePath)
  const rel = ARQUIVOS_DE_PLANO.find((r) => caminho.toLowerCase().endsWith(`/${r.toLowerCase()}`))
  return rel ? caminho.slice(0, caminho.length - rel.length - 1) : null
}

/**
 * O arquivo que governa o repositório, ou null. Exige `.git` na raiz (pasta, ou arquivo num
 * worktree): um `docs/ESTADO-DO-PROJETO.md` dentro de subpasta não fala pelo repositório.
 */
export function planoDoRepositorio(raiz) {
  if (!raiz || !existsSync(join(raiz, '.git'))) return null
  for (const rel of ARQUIVOS_DE_PLANO) {
    const arquivo = join(raiz, rel)
    if (existsSync(arquivo) && lerPlanoVigente(readFileSync(arquivo, 'utf8'))) return { arquivo, rel }
  }
  return null
}

export function lerPlanoVigente(markdown) {
  const bloco = markdown.match(/<!-- rayzen:meta status=(ativa|concluida) -->\s*#\s+([^\n]+)([\s\S]*?)<!-- \/rayzen:meta -->/)
  if (!bloco) return null
  const [, status, titulo, corpo] = bloco
  const criterios = [...corpo.matchAll(/^- \[([ x])\]\s+([\w.-]+)\s+(.+)$/gm)]
    .map(([, marcado, id, text]) => ({ id, text: text.trim(), done: marcado === 'x' }))
  return { status, title: titulo.trim(), successCriteria: criterios }
}

export function tarefasAbertas(markdown) {
  return [...markdown.matchAll(/^- \[ \]\s+\*\*([A-Z]\d[\w.]*)\s+([^*]+)\*\*/gm)]
    .map(([, id, title]) => `${id} ${title.trim()}`)
}

/**
 * Toda escrita confere o status: em 25/11 o fim de sessão marcou "plano ✓" com a rota
 * respondendo 404, porque nada olhava a resposta. Na leitura da meta, só 404 quer dizer "não
 * há meta"; outro erro interrompe, porque cair no POST criaria uma meta duplicada.
 */
async function pedir(url, init) {
  const r = await fetch(url, init)
  if (!r.ok) throw new Error(`HTTP ${r.status} em ${new URL(url).pathname}`)
  return r
}

/**
 * Duas entradas: `filePath` (o hook, a cada edição: só age se o arquivo editado é o que governa) e
 * `repoRoot` (o fim de sessão: acha sozinho o arquivo que governa).
 */
export async function sincronizarPlanoVigente({ filePath, repoRoot, projectId, apiUrl, apiToken }) {
  if (!projectId || !apiUrl) return null
  const raiz = repoRoot ?? raizDoPlanoEditado(filePath)
  if (!raiz) return null
  const plano = planoDoRepositorio(raiz)
  if (!plano) return { skipped: 'sem_bloco' }
  if (!repoRoot && !mesmoCaminho(plano.arquivo, filePath)) return { skipped: 'outro_arquivo_governa', source: plano.rel }
  const markdown = readFileSync(plano.arquivo, 'utf8')
  const meta = lerPlanoVigente(markdown)
  const headers = { 'Content-Type': 'application/json', ...(apiToken ? { Authorization: `Bearer ${apiToken}` } : {}) }
  const base = `${apiUrl}/projects/${encodeURIComponent(projectId)}`
  const lida = await fetch(`${base}/graph/goal`, { headers })
  if (!lida.ok && lida.status !== 404) throw new Error(`HTTP ${lida.status} ao ler a meta`)
  const atual = lida.ok ? await lida.json().catch(() => null) : null
  const goal = atual?.goal ?? atual
  if (meta.status === 'concluida' && goal?.id) {
    await pedir(`${base}/graph/goal/${encodeURIComponent(goal.id)}/status`, {
      method: 'PATCH', headers, body: JSON.stringify({ status: 'achieved' }),
    })
  } else if (meta.status === 'ativa') {
    const url = goal?.id ? `${base}/graph/goal/${encodeURIComponent(goal.id)}` : `${base}/graph/goal`
    await pedir(url, { method: goal?.id ? 'PATCH' : 'POST', headers, body: JSON.stringify({ title: meta.title, successCriteria: meta.successCriteria }) })
  }
  const body = { source: plano.rel, status: meta.status, nextSteps: tarefasAbertas(markdown) }
  await pedir(`${base}/state/plano-vigente`, { method: 'PUT', headers, body: JSON.stringify(body) })
  return body
}

/**
 * A edição de um plano, vinda do hook. O dono do plano é o projeto do repositório ONDE O ARQUIVO
 * ESTÁ, resolvido pela raiz dele (`resolverProjeto(raiz)`), nunca o projeto da sessão.
 *
 * 30/11: com o plano no `ESTADO-DO-PROJETO.md` de qualquer repositório, uma sessão aberta no
 * `rayzen-ai` que editasse o ESTADO do `rayzen-site` gravaria a meta do site no Rayzen AI, porque
 * o hook usava o projeto da pasta da sessão. Quando o dono não se resolve, nada é gravado: escrever
 * no projeto errado é pior que não escrever.
 */
export async function sincronizarPlanoEditado({ filePath, resolverProjeto, apiUrl, apiToken }) {
  const raiz = raizDoPlanoEditado(filePath)
  if (!raiz) return null
  const projectId = await resolverProjeto(raiz)
  if (!projectId) return { skipped: 'dono_nao_resolvido', raiz }
  const r = await sincronizarPlanoVigente({ filePath, projectId, apiUrl, apiToken })
  return r && { ...r, projectId }
}
