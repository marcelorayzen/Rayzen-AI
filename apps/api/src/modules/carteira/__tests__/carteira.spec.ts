import { montarCarteira, tokensDoFimDeSessao, type DadosDaCarteira } from '../carteira'

/**
 * A7.2 (29/11): a carteira responde "como estão os produtos" numa ida só. Medido no mesmo dia:
 * dos 12 projetos, só o Rayzen AI tinha plano; nos outros, a meta e a fila eram a síntese do
 * modelo (o `rayzen-site` dizia "concluir para publicação" já publicado). Por isso cada linha diz
 * de onde vem a fila.
 */
const vazio: DadosDaCarteira = {
  projetos: [], estados: [], metas: [], atividade: [], sandbox: [],
  perguntas: [], aprovacoes: [], parados: [], finsDeSessao: [],
}

const SITE = { id: 'site', name: 'rayzen-site', status: 'active' }
const MARC = { id: 'marc', name: 'rayzen-marcenaria', status: 'active' }

describe('montarCarteira', () => {
  it('plano vigente: a meta é a do Goal Graph, a fila vem do arquivo e os critérios são contados', () => {
    const [linha] = montarCarteira({
      ...vazio,
      projetos: [SITE],
      estados: [{
        projectId: 'site', objective: 'Concluir para publicação',
        nextSteps: [{ id: 'plano-0', title: 'P1 Vitrine' }, { id: 'plano-1', title: 'P2 Contato' }],
        planSource: { source: 'docs/ESTADO-DO-PROJETO.md', status: 'ativa', nextSteps: [] },
      }],
      metas: [{ projectId: 'site', title: 'Site vendendo', successCriteria: [{ done: true }, { done: false }] }],
    })
    expect(linha).toMatchObject({
      nome: 'rayzen-site', meta: 'Site vendendo', fonteDaFila: 'plano',
      arquivoDoPlano: 'docs/ESTADO-DO-PROJETO.md', criterios: { feitos: 1, total: 2 },
      proximos: ['P1 Vitrine', 'P2 Contato'],
    })
  })

  it('sem plano, a fila é marcada como síntese e a meta cai no objetivo do estado', () => {
    const [linha] = montarCarteira({
      ...vazio,
      projetos: [MARC],
      estados: [{ projectId: 'marc', objective: 'Versão no rodapé', nextSteps: ['Rodar testes'], planSource: null }],
    })
    expect(linha).toMatchObject({ meta: 'Versão no rodapé', fonteDaFila: 'sintese', arquivoDoPlano: null, proximos: ['Rodar testes'], criterios: null })
  })

  it('plano concluído não manda mais: a fila volta a ser síntese', () => {
    const [linha] = montarCarteira({
      ...vazio,
      projetos: [SITE],
      estados: [{ projectId: 'site', objective: null, nextSteps: ['x'], planSource: { source: 'docs/ESTADO-DO-PROJETO.md', status: 'concluida' } }],
    })
    expect(linha.fonteDaFila).toBe('sintese')
  })

  it('projeto sem estado nenhum aparece, com a fila vazia, em vez de sumir', () => {
    const [linha] = montarCarteira({ ...vazio, projetos: [MARC] })
    expect(linha).toMatchObject({ meta: null, fonteDaFila: 'vazia', proximos: [], ultimaAtividade: null })
  })

  it('mostra no máximo três próximos passos', () => {
    const [linha] = montarCarteira({
      ...vazio, projetos: [MARC],
      estados: [{ projectId: 'marc', objective: null, nextSteps: ['a', 'b', 'c', 'd'], planSource: null }],
    })
    expect(linha.proximos).toEqual(['a', 'b', 'c'])
  })

  it('quem espera o Marcelo vem primeiro, mesmo parado há mais tempo; depois, o mais recente', () => {
    const outro = { id: 'pdv', name: 'Rayzen-PDV', status: 'active' }
    const linhas = montarCarteira({
      ...vazio,
      projetos: [SITE, MARC, outro],
      atividade: [
        { projectId: 'site', ts: new Date('2026-11-29T23:00:00Z') },
        { projectId: 'marc', ts: new Date('2026-11-27T18:00:00Z') },
      ],
      aprovacoes: [{ projectId: 'marc', n: 1 }],
    })
    expect(linhas.map((l) => l.nome)).toEqual(['rayzen-marcenaria', 'rayzen-site', 'Rayzen-PDV'])
    expect(linhas[0].esperandoVoce).toEqual({ perguntas: 0, aprovacoes: 1, parados: 0 })
  })

  it('custo da sandbox vem arredondado em centavos, com o número de sessões', () => {
    const [linha] = montarCarteira({ ...vazio, projetos: [SITE], sandbox: [{ projectId: 'site', sessoes: 2, usd: 3.0149 }] })
    expect(linha.semana).toMatchObject({ sessoesSandbox: 2, sandboxUsd: 3.01 })
  })

  /**
   * O total gravado no fim de sessão é o acumulado do transcript (A7.5). Uma sessão retomada
   * encerra de novo, com o mesmo id e um número maior: somar contaria a primeira parte em dobro.
   */
  it('tokens interativos: vale o maior total de cada sessão, e as sessões diferentes somam', () => {
    const fim = (sessionId: string, entrada: number, saida: number) => ({
      projectId: 'site', metadata: { kind: 'session_end', sessionId, tokens: { total: { entrada, saida, cacheLido: 0, cacheCriado: 0 } } },
    })
    const [linha] = montarCarteira({
      ...vazio, projetos: [SITE],
      finsDeSessao: [fim('s1', 100, 10), fim('s1', 300, 30), fim('s2', 50, 5), { projectId: 'site', metadata: { kind: 'session_end', sessionId: 's3' } }],
    })
    expect(linha.semana.sessoesInterativas).toBe(2)
    expect(linha.semana.tokens).toEqual({ entrada: 350, saida: 35, cacheLido: 0, cacheCriado: 0 })
  })

  it('sem fim de sessão com tokens, o custo interativo é null, não zero', () => {
    const [linha] = montarCarteira({ ...vazio, projetos: [SITE] })
    expect(linha.semana.tokens).toBeNull()
  })
})

describe('tokensDoFimDeSessao', () => {
  it('ignora o session_end de antes da A7.5 (sem tokens) e metadado torto', () => {
    expect(tokensDoFimDeSessao({ kind: 'session_end', sessionId: 's1' })).toBeNull()
    expect(tokensDoFimDeSessao(null)).toBeNull()
    expect(tokensDoFimDeSessao({ sessionId: 1, tokens: { total: {} } })).toBeNull()
  })

  it('campo que não é número vira zero, em vez de NaN na soma', () => {
    expect(tokensDoFimDeSessao({ sessionId: 's', tokens: { total: { entrada: '10', saida: 5 } } }))
      .toEqual({ sessionId: 's', total: { entrada: 0, saida: 5, cacheLido: 0, cacheCriado: 0 } })
  })
})
