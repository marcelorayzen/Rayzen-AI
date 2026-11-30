/**
 * Quando um texto (evento) sustenta outro (critério, blocker, próximo passo).
 *
 * Nasceu no gate de grounding do `GraphService` (propostas de progresso da meta) e passou a
 * servir também à validade do planejamento do ProjectState (A1.3). Uma regra, um lugar: se as
 * duas divergissem, um item "citado" para a meta seria "não citado" para o estado.
 */
export const PALAVRAS_VAZIAS = new Set([
  'para', 'como', 'mais', 'pelo', 'pela', 'esse', 'essa', 'isso', 'este', 'esta',
  'quando', 'onde', 'porque', 'sobre', 'entre', 'ainda', 'depois', 'antes', 'todo',
  'toda', 'todos', 'todas', 'sendo', 'foram', 'estao', 'apenas', 'tambem', 'nao',
  'from', 'that', 'this', 'with', 'have', 'been', 'were', 'what', 'when', 'then',
  // Vocabulário estrutural do próprio domínio: aparece no texto de quase todo
  // critério E em quase todo evento, então só produz coincidência. "project"
  // sozinho já aprovou um falso positivo ("6 módulos congelados", que contém
  // project-memory, casando com "Bash: Invalidate project state cache").
  'criterio', 'criterios', 'projeto', 'project', 'sessao', 'evento', 'eventos',
  'bloco', 'blocos', 'item', 'itens', 'task', 'tasks',
])

/** Tokens em comum exigidos para um texto sustentar o outro. */
export const MIN_TOKENS_EM_COMUM = 2

/** Sem acento, sem pontuação, sem palavra curta, sem palavra vazia. */
export function tokensDeEvidencia(texto: string): Set<string> {
  return new Set(
    String(texto ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 4 && !PALAVRAS_VAZIAS.has(t)),
  )
}

export function tokensEmComum(a: Set<string>, b: Set<string>): number {
  let n = 0
  for (const t of a) if (b.has(t)) n++
  return n
}

export function cita(evento: string, alvo: string): boolean {
  return tokensEmComum(tokensDeEvidencia(evento), tokensDeEvidencia(alvo)) >= MIN_TOKENS_EM_COMUM
}
