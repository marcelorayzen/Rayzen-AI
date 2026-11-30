import { BadRequestException, NotFoundException } from '@nestjs/common'
import { GraphService } from '../graph.service'

/**
 * A1.2 — marcar critério da meta com evidência (`rayzen_update_goal_criterion`).
 *
 * Decisão do Marcelo (25/11): **o plano manda.** Na meta que vem do plano vigente, cada
 * sincronização sobrescreve os critérios com os `[ ]`/`[x]` do arquivo — e desde a A1.0b isso
 * acontece em todo fim de sessão. Marcar no Rayzen seria desfeito no mesmo dia, em silêncio.
 * Então, com plano vigente, a evidência é gravada e a resposta diz para marcar no plano; sem
 * plano, marca direto. Em qualquer caso, a evidência entra como evento de decisão.
 */
describe('GraphService.concluirCriterio — evidência, e o plano manda', () => {
  const criterios = [
    { id: 'x1', text: 'Pedido pelo celular', done: false },
    { id: 'x2', text: 'Cartão mostra etapa', done: false },
  ]

  function montar(opts: { planSource?: unknown; semMeta?: boolean } = {}) {
    const goal = { id: 'g1', projectId: 'p1', successCriteria: criterios }
    const prisma = {
      projectGoal: {
        findFirst: jest.fn().mockResolvedValue(opts.semMeta ? null : goal),
        findUniqueOrThrow: jest.fn().mockResolvedValue(goal),
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...goal, ...data })),
      },
    }
    const stateService = {
      get: jest.fn().mockResolvedValue({ nextSteps: [], planSource: opts.planSource ?? null }),
      refresh: jest.fn().mockResolvedValue({}),
      updatePlanning: jest.fn().mockResolvedValue({}),
    }
    const events = { create: jest.fn().mockResolvedValue({ id: 'ev1' }) }
    const service = new GraphService(
      prisma as never, stateService as never, {} as never,
      { get: jest.fn().mockReturnValue(undefined) } as never, {} as never, events as never,
    )
    return { service, prisma, events }
  }

  const planoAtivo = { source: 'docs/plano-duas-trilhas.md', status: 'ativa', nextSteps: [] }

  it('meta do plano vigente: não marca no Rayzen, grava a evidência e diz onde marcar', async () => {
    const { service, prisma, events } = montar({ planSource: planoAtivo })
    const r = await service.concluirCriterio('p1', 'x1', true, 'commit 7dd639c')

    expect(prisma.projectGoal.update).not.toHaveBeenCalled()
    expect(r).toMatchObject({ marcado: false, motivo: 'plano_vigente', criterio: { id: 'x1', done: false } })
    expect(r.instrucao).toContain('docs/plano-duas-trilhas.md')
    expect(r.instrucao).toContain('- [x] x1')
    expect(events.create).toHaveBeenCalledTimes(1)
    expect(events.create).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'p1', intent: 'decision',
      content: expect.stringMatching(/x1.*Pedido pelo celular.*commit 7dd639c/s),
    }))
  })

  it('meta sem plano: marca e grava UM evento de decisão, com a evidência nele', async () => {
    const { service, prisma, events } = montar()
    const r = await service.concluirCriterio('p1', 'x2', true, 'ensaio no celular, 25/11')

    expect(prisma.projectGoal.update).toHaveBeenCalled()
    const gravados = prisma.projectGoal.update.mock.calls[0][0].data.successCriteria as typeof criterios
    expect(gravados.find((c) => c.id === 'x2')!.done).toBe(true)
    expect(r).toMatchObject({ marcado: true, criterio: { id: 'x2', done: true } })
    expect(events.create).toHaveBeenCalledTimes(1)
    expect(events.create.mock.calls[0][0].content).toContain('ensaio no celular, 25/11')
  })

  it('plano já concluído não segura a meta: marca direto', async () => {
    const { service, prisma } = montar({ planSource: { ...planoAtivo, status: 'concluida' } })
    const r = await service.concluirCriterio('p1', 'x1', true, 'commit abc')
    expect(prisma.projectGoal.update).toHaveBeenCalled()
    expect(r.marcado).toBe(true)
  })

  it('critério inexistente é 404 com os ids válidos — não some calado', async () => {
    const { service, events } = montar()
    const erro: unknown = await service.concluirCriterio('p1', 'x9', true, 'commit abc').catch((e: unknown) => e)
    expect(erro).toBeInstanceOf(NotFoundException)
    expect(String((erro as Error).message)).toContain('x1')
    expect(events.create).not.toHaveBeenCalled()
  })

  it('sem meta ativa é 404', async () => {
    const { service } = montar({ semMeta: true })
    await expect(service.concluirCriterio('p1', 'x1', true, 'commit abc')).rejects.toBeInstanceOf(NotFoundException)
  })

  it('evidência é obrigatória: marcar sem dizer por quê é o que a ferramenta existe para evitar', async () => {
    const { service } = montar()
    await expect(service.concluirCriterio('p1', 'x1', true, '   ')).rejects.toBeInstanceOf(BadRequestException)
  })
})
