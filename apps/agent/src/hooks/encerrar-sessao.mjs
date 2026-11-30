/**
 * A1.0b — ao encerrar a sessão, o Rayzen se atualiza sozinho.
 *
 * Grafo, plano e checkpoint dependiam de alguém lembrar de pedir; o grafo ficou parado de 22/06 a
 * 25/11 sem ninguém notar. Este módulo é chamado pelo `rayzen-hook.mjs`, que atende os dois
 * clientes: o Claude Code (evento `SessionEnd`) e o Codex, cuja ponte repassa o `Stop` com
 * `rayzenClient: 'codex'`. O Codex não tem fim de sessão, então o `Stop` dele encerra com intervalo
 * mínimo por sessão.
 *
 * Passos, em ordem, cada um com o resultado registrado, e a falha de um não impede os seguintes:
 *   1. grafo      — enfileira `jarvis:graphify_sync` no agent desktop (roda `graphify update .` e
 *                   envia as dependências ao Rayzen). Ação `low`/`autonomo`; reaproveita a
 *                   implementação tipada em vez de duplicá-la aqui.
 *   2. plano      — a sincronização da A1.0, lendo o plano vigente do repositório, se houver.
 *   3. checkpoint — `POST /synthesis/checkpoint` (202; a síntese corre no servidor).
 * Por fim, um evento `session_end` com os passos, para o Marcelo conferir no painel.
 *
 * Roda num processo destacado (ver `dispararEncerramento`): o Claude Code dá pouco tempo aos
 * hooks de `SessionEnd` antes de sair, e nada disso deve segurar o fechamento.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sincronizarPlanoVigente } from './sincronizar-plano.mjs'

// ── A7.5: quanto a sessão interativa gastou ──────────────────────────────────
// Em 29/11 o site "saiu caro", e o Rayzen só sabia o custo da sandbox (US$ 3,01): o grosso foram
// as sessões interativas, que não passam pelo LiteLLM nem pelo `cost_records`. O transcript do
// Claude Code traz o `usage` de cada resposta; aqui se soma por modelo. Só tokens, sem dólar: a
// sessão é por assinatura e o preço por token não foi conferido. O total é o ACUMULADO do
// transcript, então uma sessão retomada grava de novo um número maior (a carteira fica com o maior).

const zerado = () => ({ entrada: 0, saida: 0, cacheLido: 0, cacheCriado: 0 })

/**
 * Cada resposta aparece numa linha por bloco de conteúdo, todas com o mesmo `message.id` e o mesmo
 * `usage`: somar linha a linha contaria a mesma resposta duas ou três vezes. Vale uma por id.
 */
function usosDoArquivo(caminho, usos) {
  let texto
  try { texto = readFileSync(caminho, 'utf8') } catch { return }
  for (const linha of texto.split('\n')) {
    if (!linha.includes('"usage"')) continue
    let registro
    try { registro = JSON.parse(linha) } catch { continue }
    const m = registro?.message
    if (registro?.type !== 'assistant' || !m?.usage || typeof m.id !== 'string') continue
    usos.set(m.id, { modelo: typeof m.model === 'string' ? m.model : 'desconhecido', usage: m.usage })
  }
}

/** Tokens do transcript e dos subagentes dele (`<sessão>/subagents/*.jsonl`), ou null sem nada. */
export function tokensDoTranscript(transcriptPath) {
  if (typeof transcriptPath !== 'string' || !transcriptPath.endsWith('.jsonl') || !existsSync(transcriptPath)) return null
  const usos = new Map()
  usosDoArquivo(transcriptPath, usos)
  const pastaDosSubagentes = join(transcriptPath.slice(0, -'.jsonl'.length), 'subagents')
  let subagentes = 0
  try {
    for (const nome of readdirSync(pastaDosSubagentes)) {
      if (!nome.endsWith('.jsonl')) continue
      subagentes++
      usosDoArquivo(join(pastaDosSubagentes, nome), usos)
    }
  } catch { /* sessão sem subagente */ }
  if (usos.size === 0) return null
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  const total = zerado()
  const porModelo = {}
  for (const { modelo, usage } of usos.values()) {
    const parcela = {
      entrada: n(usage.input_tokens), saida: n(usage.output_tokens),
      cacheLido: n(usage.cache_read_input_tokens), cacheCriado: n(usage.cache_creation_input_tokens),
    }
    const doModelo = porModelo[modelo] ?? (porModelo[modelo] = zerado())
    for (const k of Object.keys(parcela)) { total[k] += parcela[k]; doModelo[k] += parcela[k] }
  }
  return { total, porModelo, respostas: usos.size, subagentes }
}

/** "1,2 mi" / "35 mil" — para o resumo do evento, legível no painel. */
function grandeza(v) {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace('.', ',')} mi`
  if (v >= 1_000) return `${Math.round(v / 1_000)} mil`
  return String(v)
}

export const INTERVALO_CODEX_MS = 30 * 60 * 1000
const TIMEOUT_MS = 15_000
const MARCAS = join(tmpdir(), 'rayzen-encerramento.json')

export function deveEncerrar({ evento, cliente, ultimoEm, agora }) {
  if (evento === 'SessionEnd') return true
  if (evento === 'Stop' && cliente === 'codex') {
    return typeof ultimoEm !== 'number' || agora - ultimoEm >= INTERVALO_CODEX_MS
  }
  return false
}

export function ultimoEncerramento(sessionId) {
  try { return JSON.parse(readFileSync(MARCAS, 'utf8'))[sessionId] ?? null } catch { return null }
}

export function marcarEncerramento(sessionId, agora) {
  let marcas = {}
  try { marcas = JSON.parse(readFileSync(MARCAS, 'utf8')) } catch { /* primeiro uso */ }
  // Só as marcas recentes importam para o intervalo; o resto é lixo acumulado.
  for (const [id, em] of Object.entries(marcas)) if (agora - em > 24 * 60 * 60 * 1000) delete marcas[id]
  marcas[sessionId] = agora
  try { writeFileSync(MARCAS, JSON.stringify(marcas)) } catch { /* sem marca, o pior é encerrar de novo */ }
}

// ── A1.0c: testes que a sessão rodou ─────────────────────────────────────────
// Não vira TestRun: o pass rate do painel de QA é do repositório inteiro (`pnpm qa:ingest` e o
// CI), e uma sessão que rodou um spec só apareceria como "10 de 10". Vai como evidência no
// `session_end`, com o `description` do comando, que é o sinal; o comando em si é ruído.

const MAX_TESTES = 20

function arquivoDeTestes(sessionId) {
  return join(tmpdir(), `rayzen-testes-${String(sessionId).replace(/[^\w-]/g, '_')}.json`)
}

/** Resumo do jest/vitest (`Tests: 2 failed, 1108 passed, 1110 total`), ou null se não houver. */
export function resumoDeTeste(saida) {
  if (typeof saida !== 'string') return null
  const linhas = [...saida.matchAll(/(?:^|\s)Tests:?[ \t]+(\d[^\n]*)/gm)].map((m) => m[1].trim())
  return linhas.length ? linhas.slice(-3).join(' | ') : null
}

export function testesDaSessao(sessionId) {
  try { return JSON.parse(readFileSync(arquivoDeTestes(sessionId), 'utf8')) } catch { return [] }
}

export function registrarTeste(sessionId, { descricao, resumo }) {
  const lista = [...testesDaSessao(sessionId), { em: new Date().toISOString(), descricao: descricao ?? '(sem descrição)', resumo }]
  try { writeFileSync(arquivoDeTestes(sessionId), JSON.stringify(lista.slice(-MAX_TESTES))) } catch { /* evidência é melhor esforço */ }
}

function limparTestes(sessionId) {
  try { unlinkSync(arquivoDeTestes(sessionId)) } catch { /* nada registrado */ }
}

async function enviar(url, metodo, corpo, apiToken) {
  const r = await fetch(url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(apiToken ? { Authorization: `Bearer ${apiToken}` } : {}) },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!r.ok) throw new Error(`HTTP ${r.status} em ${new URL(url).pathname}`)
  return r.json().catch(() => ({}))
}

export async function encerrarSessao({ repoRoot, projectId, sessionId, cliente, apiUrl, apiToken, transcriptPath }) {
  const passos = []
  async function passo(nome, fn) {
    const inicio = Date.now()
    let ok = true
    let detalhe
    try {
      detalhe = String(await fn())
    } catch (erro) {
      ok = false
      detalhe = String(erro?.message ?? erro).slice(0, 300)
    }
    passos.push({ passo: nome, ok, ms: Date.now() - inicio, detalhe })
  }

  await passo('grafo', async () => {
    if (!repoRoot) throw new Error('fora de um repositório git')
    const tarefa = await enviar(`${apiUrl}/tasks`, 'POST', {
      module: 'jarvis',
      action: 'graphify_sync',
      payload: { cwd: repoRoot, projectId },
      targetRole: 'desktop',
      idempotencyKey: `session-end:${sessionId}:${Date.now()}`,
    }, apiToken)
    return `tarefa ${tarefa.id ?? '?'} enfileirada no agent desktop`
  })

  await passo('plano', async () => {
    if (!repoRoot) return 'sem plano vigente neste repositório'
    const r = await sincronizarPlanoVigente({ repoRoot, projectId, apiUrl, apiToken })
    if (!r) return 'não sincronizado'
    if (r.skipped === 'sem_bloco') return 'sem plano vigente neste repositório'
    return r.skipped ?? `${r.source}: meta ${r.status}, ${r.nextSteps.length} próximos passos`
  })

  await passo('checkpoint', async () => {
    const r = await enviar(`${apiUrl}/synthesis/checkpoint`, 'POST', { projectId, note: `fim de sessão (${cliente})` }, apiToken)
    return r.checkpointId ?? 'iniciado'
  })

  const testes = testesDaSessao(sessionId)
  const resumoTestes = testes.length
    ? ` · testes: ${testes.length} rodada${testes.length > 1 ? 's' : ''} (última: ${testes[testes.length - 1].resumo})`
    : ''
  const tokens = tokensDoTranscript(transcriptPath)
  const resumoTokens = tokens
    ? ` · tokens: ${grandeza(tokens.total.saida)} de saída, ${grandeza(tokens.total.entrada + tokens.total.cacheLido + tokens.total.cacheCriado)} de entrada`
    : ''
  const resumo = passos.map((p) => `${p.passo} ${p.ok ? '✓' : '✗'}`).join(' · ')
  const gravado = await enviar(`${apiUrl}/events/cli`, 'POST', {
    source: 'cli',
    type: 'note',
    content: `Fim de sessão: ${resumo}${resumoTestes}${resumoTokens}`,
    projectId,
    metadata: { kind: 'session_end', cliente, sessionId, passos, testes, ...(tokens ? { tokens } : {}) },
  }, apiToken).then(() => true, () => false)
  // Só limpa o que chegou: se o evento falhou, o próximo encerramento leva de novo.
  if (gravado) limparTestes(sessionId)

  return passos
}

const ESTE_ARQUIVO = fileURLToPath(import.meta.url)

/**
 * Chamado pelo hook: solta um processo destacado e volta na hora. O token vai pelo ambiente,
 * não pela linha de comando (que aparece na lista de processos).
 */
export function dispararEncerramento({ repoRoot, projectId, sessionId, cliente, apiUrl, apiToken, transcriptPath }) {
  const filho = spawn(process.execPath, [ESTE_ARQUIVO, JSON.stringify({ repoRoot, projectId, sessionId, cliente, apiUrl, transcriptPath })], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, RAYZEN_API_TOKEN: apiToken ?? '' },
  })
  filho.unref()
}

if (process.argv[1] && fileURLToPath(`file:///${process.argv[1].replace(/\\/g, '/')}`) === ESTE_ARQUIVO && process.argv[2]) {
  const args = JSON.parse(process.argv[2])
  encerrarSessao({ ...args, apiToken: process.env.RAYZEN_API_TOKEN ?? '' })
    .catch(() => null)
    .finally(() => process.exit(0))
}
