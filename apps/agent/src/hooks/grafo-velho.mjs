/**
 * Aviso de grafo de código velho, para o contexto injetado na abertura (A1.0b).
 *
 * De 22/06 a 25/11 o `graph.json` ficou parado e o contexto o servia com cara de atual: a
 * ausência de atualização não muda nada visível. Desde a A1.0b o fim de sessão atualiza o grafo;
 * se mesmo assim ele passar do limite, é porque o encerramento não está rodando, e isso precisa
 * aparecer. Calado abaixo do limite, pelo mesmo motivo do aviso do agent parado: aviso em todo
 * prompt treina a ignorar o aviso.
 *
 * A data é a do arquivo (mtime), nunca `new Date()`.
 */
import { statSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Uma semana: o fim de sessão atualiza o grafo; passar disso é o encerramento falhando. */
export const GRAFO_VELHO_MS = 7 * 24 * 60 * 60 * 1000

/** Sobe a partir do cwd procurando `graphify-out/graph.json`; sem `git`, para não pesar no prompt. */
export function idadeDoGrafo(cwd, agora) {
  let atual = cwd
  for (let i = 0; i < 8 && atual; i++) {
    try {
      return { idadeMs: agora - statSync(join(atual, 'graphify-out', 'graph.json')).mtimeMs }
    } catch { /* sobe um nível */ }
    const pai = dirname(atual)
    if (pai === atual) break
    atual = pai
  }
  return null
}

function formatarDias(ms) {
  const h = Math.round(ms / 3_600_000)
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`
}

export function avisoGrafoVelho(cwd, agora) {
  if (!cwd) return null
  const grafo = idadeDoGrafo(cwd, agora)
  if (!grafo || grafo.idadeMs < GRAFO_VELHO_MS) return null
  return `⚠️ grafo de código **parado há ${formatarDias(grafo.idadeMs)}** — o fim de sessão deveria atualizá-lo. Rode \`graphify update .\` e confira o evento \`session_end\` no painel.`
}
