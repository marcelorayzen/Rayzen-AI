import { trechoFinal } from '../trecho-final'
import { analyzeOutput } from '../supervised-session'

/**
 * A1.4 — a pergunta da sessão gravada chegava cortada no começo.
 *
 * `analyzeOutput` guardava `clean.slice(-800)`: os últimos 800 caracteres, cortados onde caísse.
 * Reproduzido em 25/11 com sessões reais: duas perguntas gravadas tinham EXATAMENTE 800
 * caracteres e começavam no meio da palavra — "mmands were refused." onde a saída dizia
 * "**Not done:**\n- Both shell commands were refused.", e "en/sessao-…". O mesmo `content`
 * voltava ao modelo como "[Progresso até aqui]", cortado igual.
 */
const fimReal = [
  '**Done:**',
  '- The file `NOTAS.MD` already existed as an untracked file, and I left it as it was because its content already matches the spec.',
  '- No other file was changed.',
  '',
  '**Not done:**',
  '- Both shell commands were refused. The first, which checked the file and git status, was denied. The second, `git status --porcelain`, came back as "requires approval." So I couldn\'t commit `docs: cria NOTAS.MD`.',
  '- I also couldn\'t run the requested checks (`ls -la`, `cat`, `git status --porcelain`, `git log --oneline -1`).',
  '',
  'Do you want me to retry once the commands are allowed, or should I stop here?',
].join('\n')

describe('trechoFinal — corta em fronteira, nunca no meio da palavra', () => {
  it('texto que cabe volta inteiro, sem marca', () => {
    expect(trechoFinal('Curto e inteiro?', 800)).toBe('Curto e inteiro?')
  })

  it('a saída real de 25/11: começa no início da linha cortada, não em "mmands"', () => {
    const saida = `${'x'.repeat(3000)}\n${fimReal}`
    const corte = 'Both shell commands were refused'
    // O limite cai dentro de "commands", como no caso gravado.
    const max = saida.length - saida.indexOf(corte) - 'Both shell co'.length
    const r = trechoFinal(saida, max)
    expect(r.startsWith('… - Both shell commands were refused.')).toBe(true)
    expect(r.endsWith('should I stop here?')).toBe(true)
  })

  it('linha longa demais para recuar: avança até o próximo espaço', () => {
    const r = trechoFinal(`${'palavra '.repeat(400)}fim da pergunta?`, 100, 20)
    expect(r.startsWith('… ')).toBe(true)
    expect(r.slice(2)).toMatch(/^palavra /)
    expect(r.endsWith('fim da pergunta?')).toBe(true)
  })

  it('o recuo tem teto: nunca passa de max + folga', () => {
    const r = trechoFinal(`${'a'.repeat(2000)}\n${'b '.repeat(600)}`, 800, 300)
    expect(r.length).toBeLessThanOrEqual(800 + 300 + 2)
  })
})

describe('analyzeOutput — o conteúdo da pergunta não começa no meio', () => {
  it('pergunta pelo fallback (última linha com "?")', () => {
    const { type, content } = analyzeOutput(`${'log de execução\n'.repeat(200)}${fimReal}`)
    expect(type).toBe('question')
    expect(content).not.toMatch(/^[a-z]{1,6} /)
    expect(content.startsWith('… ')).toBe(true)
    expect(content.endsWith('should I stop here?')).toBe(true)
  })
})
