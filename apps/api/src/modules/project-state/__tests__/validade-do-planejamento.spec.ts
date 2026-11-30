import { ProjectStateService, DIAS_SEM_CITACAO, MIN_EVENTOS_DE_ATIVIDADE } from '../project-state.service'

/**
 * A1.3 — a síntese não copia item velho para sempre.
 *
 * (a) Em 24/11 os 5 marcos do Rayzen AI eram cenários já feitos. Com meta ativa, os marcos
 *     passam a ser os critérios da meta, pendentes primeiro — mesma regra do objetivo: o que
 *     tem dono determinístico não se pede ao modelo.
 *
 * (b) A regra incremental ("item sem evidência de mudança é copiado") nunca deixava nada sair.
 *     Medido em 25/11 sobre os 58 blockers/nextSteps de todos os projetos contra 120 dias de
 *     eventos: 8 citados em até 3 dias, **nenhum** entre 4 e 14, 6 entre 15 e 120, e 44 (76%)
 *     nunca citados. O vão entre 4 e 14 dias separa os dois grupos; 7 é o meio dele. Projeto
 *     parado não perde nada: lá ninguém cita porque ninguém trabalha, e o estado provavelmente
 *     está certo — só cai o que não foi citado enquanto o projeto andava.
 */
const DIA = 86_400_000

function evento(content: string, diasAtras = 0) {
  return { id: `e-${content.slice(0, 8)}`, type: 'note', intent: 'decision', content, metadata: null, ts: new Date(Date.now() - diasAtras * DIA) }
}

function montar(opts: {
  resposta?: Record<string, unknown>
  existing?: Record<string, unknown> | null
  goal?: { title: string; successCriteria: Array<{ id: string; text: string; done: boolean }> } | null
  novos?: ReturnType<typeof evento>[]
  recentes?: ReturnType<typeof evento>[]
}) {
  const upsert = jest.fn().mockImplementation(({ create, update }) => ({
    id: 'st1', projectId: 'p1', graphLinks: [], updatedAt: new Date(),
    ...(opts.existing ? update : create),
  }))
  const prisma = {
    project:          { findUnique: jest.fn().mockResolvedValue({ id: 'p1', name: 'Proj', description: null }) },
    projectState:     { findUnique: jest.fn().mockResolvedValue(opts.existing ?? null), upsert },
    // Duas consultas de evento: os novos desde o último refresh (têm `ts.gt`) e a janela de
    // atividade dos últimos dias (têm `ts.gte`).
    event: {
      findMany: jest.fn().mockImplementation(({ where }) =>
        Promise.resolve(where?.ts?.gte ? (opts.recentes ?? []) : (opts.novos ?? []))),
    },
    sessionArtifact:  { findMany: jest.fn().mockResolvedValue([]) },
    projectDocument:  { findMany: jest.fn().mockResolvedValue([]) },
    projectGoal:      { findFirst: jest.fn().mockResolvedValue(opts.goal ? { id: 'g1', description: null, ...opts.goal } : null) },
    conversationMessage: { create: jest.fn().mockResolvedValue(null) },
  }
  const service = new ProjectStateService(
    prisma as never, { get: () => undefined } as never,
    { compute: jest.fn().mockResolvedValue(null) } as never,
    { promoteStaleEvents: jest.fn().mockResolvedValue(null) } as never,
    { get: jest.fn(), set: jest.fn(), del: jest.fn() } as never,
    { llmTokensTotal: { inc: jest.fn() }, llmRequestDuration: { observe: jest.fn() } } as never,
    { getConfig: () => ({}) } as never,
  )
  const resposta = {
    objective: 'Obj', stage: 'building', blockers: [], recentDecisions: [], nextSteps: [], risks: [],
    docGaps: [], riskLevel: 'low', milestones: [], backlog: [], activeFocus: '', definitionOfDone: '',
    ...opts.resposta,
  }
  ;(service as unknown as { llm: unknown }).llm = { chat: { completions: { create: jest.fn().mockResolvedValue({
    choices: [{ message: { content: JSON.stringify(resposta) } }], usage: { total_tokens: 1 },
  }) } } }
  const gravado = () => {
    const call = upsert.mock.calls[0][0]
    return (opts.existing ? call.update : call.create) as Record<string, any>
  }
  return { service, gravado }
}

const estado = (over: Record<string, unknown> = {}) => ({
  objective: 'Obj', stage: 'building', activeFocus: null, updatedAt: new Date(Date.now() - DIA),
  blockers: [], nextSteps: [], recentDecisions: [], risks: [], backlog: [], milestones: [], graphLinks: [],
  planSource: null, ...over,
})

const ativo = () => Array.from({ length: MIN_EVENTOS_DE_ATIVIDADE }, (_, i) => evento(`Decidido trocar provedor de pagamento ${i}`, 1))

describe('A1.3 (a) — com meta ativa, os marcos são os critérios da meta', () => {
  const goal = {
    title: 'Marco X',
    successCriteria: [
      { id: 'x1', text: 'Pedido pelo celular continua no fio', done: true },
      { id: 'x2', text: 'Cartão mostra etapa', done: false },
      { id: 'x3', text: 'Sessão interrompida retoma', done: false },
    ],
  }

  it('pendentes primeiro (o primeiro ativo), feitos depois; o que o modelo sugeriu é ignorado', async () => {
    const { service, gravado } = montar({
      goal, existing: estado(),
      resposta: { milestones: [{ title: 'Cenário já feito de ontem', status: 'active' }] },
    })
    await service.refresh('p1')
    const marcos = gravado().milestones as Array<{ title: string; status: string }>
    expect(marcos.map((m) => [m.title, m.status])).toEqual([
      ['Cartão mostra etapa', 'active'],
      ['Sessão interrompida retoma', 'pending'],
      ['Pedido pelo celular continua no fio', 'done'],
    ])
  })

  it('no máximo 5, e os pendentes têm a vaga', async () => {
    const muitos = { title: 'M', successCriteria: [
      { id: 'd1', text: 'Feito um', done: true },
      ...Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, text: `Pendente número ${i}`, done: false })),
    ] }
    const { service, gravado } = montar({ goal: muitos, existing: estado() })
    await service.refresh('p1')
    const marcos = gravado().milestones as Array<{ title: string; status: string }>
    expect(marcos).toHaveLength(5)
    expect(marcos.every((m) => m.status !== 'done')).toBe(true)
  })

  it('sem meta, os marcos continuam vindo da síntese', async () => {
    const { service, gravado } = montar({ existing: estado(), resposta: { milestones: [{ title: 'Lançar o checkout', status: 'active' }] } })
    await service.refresh('p1')
    expect((gravado().milestones as Array<{ title: string }>).map((m) => m.title)).toEqual(['Lançar o checkout'])
  })
})

describe('A1.3 (b) — blocker e próximo passo sem citação deixam de ser copiados', () => {
  const velho = new Date(Date.now() - (DIAS_SEM_CITACAO + 3) * DIA).toISOString()

  it('item citado por evento novo renova o vistoEm', async () => {
    const { service, gravado } = montar({
      existing: estado({ blockers: [{ id: 'blocker-1', title: 'Gateway de pagamento recusa cartão', vistoEm: velho }] }),
      resposta: { blockers: ['Gateway de pagamento recusa cartão'] },
      novos: [evento('Investigado: gateway de pagamento recusa cartão internacional')],
      recentes: ativo(),
    })
    await service.refresh('p1')
    const [b] = gravado().blockers as Array<{ title: string; vistoEm: string }>
    expect(b.title).toBe('Gateway de pagamento recusa cartão')
    expect(Date.now() - Date.parse(b.vistoEm)).toBeLessThan(60_000)
  })

  it('sem citação há mais que o limite, com o projeto andando, sai', async () => {
    const { service, gravado } = montar({
      existing: estado({
        blockers: [{ id: 'blocker-1', title: 'Falha na exclusão do mirror abandonado', vistoEm: velho }],
        nextSteps: [{ id: 'next-1', title: 'Documentar as novas políticas RLS', vistoEm: velho }],
      }),
      resposta: { blockers: ['Falha na exclusão do mirror abandonado'], nextSteps: ['Documentar as novas políticas RLS'] },
      recentes: ativo(),
    })
    await service.refresh('p1')
    expect(gravado().blockers).toEqual([])
    expect(gravado().nextSteps).toEqual([])
  })

  it('projeto parado não perde o estado: sem atividade, nada é derrubado', async () => {
    const { service, gravado } = montar({
      existing: estado({ blockers: [{ id: 'blocker-1', title: 'Aguardando credencial do banco', vistoEm: velho }] }),
      resposta: { blockers: ['Aguardando credencial do banco'] },
      recentes: [],
    })
    await service.refresh('p1')
    expect((gravado().blockers as Array<{ title: string }>).map((b) => b.title)).toEqual(['Aguardando credencial do banco'])
  })

  it('item antigo sem vistoEm ganha a tolerância a partir de agora, em vez de cair no deploy', async () => {
    const { service, gravado } = montar({
      existing: estado({ blockers: [{ id: 'blocker-1', title: 'Aguardando credencial do banco' }] }),
      resposta: { blockers: ['Aguardando credencial do banco'] },
      recentes: ativo(),
    })
    await service.refresh('p1')
    const [b] = gravado().blockers as Array<{ vistoEm: string }>
    expect(Date.now() - Date.parse(b.vistoEm)).toBeLessThan(60_000)
  })

  it('próximos passos do plano vigente não passam por isso: o plano manda', async () => {
    const plano = { source: 'docs/plano-duas-trilhas.md', status: 'ativa', nextSteps: ['A1.3 A síntese não copia item velho'] }
    const { service, gravado } = montar({
      existing: estado({ planSource: plano, nextSteps: [{ id: 'plano-0', title: 'A1.3 A síntese não copia item velho', vistoEm: velho }] }),
      recentes: ativo(),
    })
    await service.refresh('p1')
    expect((gravado().nextSteps as Array<{ title: string }>).map((n) => n.title)).toEqual(['A1.3 A síntese não copia item velho'])
  })
})

/**
 * A1.10 — editar o planejamento à mão não zera o `vistoEm`. Antes, a normalização dos nós
 * reconstruía só `id`, `title` e `description`: uma edição pelo `rayzen_update_planning`, ou a
 * limpeza do "Confirmar critério" no `toggleCriteria`, apagava a data e o item ganhava de novo
 * 7 dias de tolerância.
 */
describe('A1.10 — updatePlanning preserva o vistoEm pelo id', () => {
  const VISTO_A = '2026-11-10T12:00:00.000Z'
  const VISTO_B = '2026-11-12T12:00:00.000Z'

  function comEstado() {
    const linha = {
      id: 'st1', projectId: 'p1', objective: 'Obj', stage: 'building', updatedAt: new Date(),
      milestones: [], backlog: [], graphLinks: [], recentDecisions: [], risks: [], docGaps: [],
      blockers: [{ id: 'b1', title: 'Deploy travado', vistoEm: VISTO_A }],
      nextSteps: [
        { id: 'n1', title: 'Escrever o teste', vistoEm: VISTO_A },
        { id: 'n2', title: 'Revisar o PR', vistoEm: VISTO_B },
      ],
    }
    const update = jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...linha, ...data }))
    const prisma = { projectState: { findUnique: jest.fn().mockResolvedValue(linha), update } }
    const service = new ProjectStateService(
      prisma as never, { get: () => undefined } as never, {} as never, {} as never,
      { get: jest.fn(), set: jest.fn(), del: jest.fn() } as never, {} as never, { getConfig: () => ({}) } as never,
    )
    return { service, update }
  }

  it('editar o título de um item mantém a data dele; item novo nasce sem data', async () => {
    const { service, update } = comEstado()
    await service.updatePlanning('p1', {
      nextSteps: [{ id: 'n1', title: 'Escrever o teste de integração' }, 'Item novo à mão', { id: 'n2', title: 'Revisar o PR' }],
    })
    const gravados = update.mock.calls[0][0].data.nextSteps as Array<{ id: string; vistoEm?: string }>
    expect(gravados.find((n) => n.id === 'n1')?.vistoEm).toBe(VISTO_A)
    expect(gravados.find((n) => n.id === 'n2')?.vistoEm).toBe(VISTO_B)
    // Sem data: a próxima síntese dá "agora" (regra da A1.3 para item novo).
    expect(gravados.find((n) => !['n1', 'n2'].includes(n.id))?.vistoEm).toBeUndefined()
  })

  it('item que volta só pelo título (sem id) reencontra id e data', async () => {
    const { service, update } = comEstado()
    await service.updatePlanning('p1', { blockers: ['Deploy travado'] })
    expect(update.mock.calls[0][0].data.blockers).toEqual([{ id: 'b1', title: 'Deploy travado', vistoEm: VISTO_A }])
  })

  /** A data é de quem viu a citação, não de quem edita: senão uma edição renovaria o prazo. */
  it('vistoEm mandado por quem edita é ignorado', async () => {
    const { service, update } = comEstado()
    await service.updatePlanning('p1', { nextSteps: [{ id: 'n1', title: 'Escrever o teste', vistoEm: '2099-01-01T00:00:00.000Z' }] })
    expect((update.mock.calls[0][0].data.nextSteps as Array<{ vistoEm?: string }>)[0].vistoEm).toBe(VISTO_A)
  })
})
