import { ConflictException, NotFoundException } from '@nestjs/common'
import { GraphController } from '../graph.controller'
import { GraphService } from '../graph.service'

/**
 * A1.9 — o checkbox da web não marca critério da meta que vem do plano.
 *
 * Visto em 27/11: o critério x1 foi marcado na web às 17:25 e voltou a pendente no mesmo minuto,
 * porque a sincronização do plano (todo fim de sessão, desde a A1.0b) reescreve os critérios. O
 * clique "funcionava" e sumia. Mesma regra do `concluirCriterio` (A1.2): o plano manda, e a
 * resposta diz a linha a marcar.
 */
describe('A1.9 — rotas de critério da web com plano vigente', () => {
  const criterios = [{ id: 'x1', text: 'Pedido pelo celular', done: false }]
  const planoAtivo = { source: 'docs/plano-duas-trilhas.md', status: 'ativa', nextSteps: [] }

  function montar(opts: { planSource?: unknown; status?: string; semMeta?: boolean } = {}) {
    const goal = { id: 'g1', projectId: 'p1', status: opts.status ?? 'active', successCriteria: criterios }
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
    const controller = new GraphController(service, {} as never, {} as never)
    return { controller, prisma, events }
  }

  it('checkbox com plano vigente: 409 com a linha a marcar, e nada é gravado', async () => {
    const { controller, prisma, events } = montar({ planSource: planoAtivo })
    const erro = await controller.toggleCriteria('p1', 'g1', 'x1', { done: true }).catch((e: unknown) => e)
    expect(erro).toBeInstanceOf(ConflictException)
    expect((erro as Error).message).toContain('docs/plano-duas-trilhas.md')
    expect((erro as Error).message).toContain('- [x] x1')
    expect(prisma.projectGoal.update).not.toHaveBeenCalled()
    expect(events.create).not.toHaveBeenCalled()
  })

  it('desmarcar também diz a linha certa', async () => {
    const { controller } = montar({ planSource: planoAtivo })
    await expect(controller.toggleCriteria('p1', 'g1', 'x1', { done: false })).rejects.toThrow('- [ ] x1')
  })

  /** "+ critério", editar e excluir trocam a lista inteira, e a sincronização desfaria do mesmo jeito. */
  it('salvar a lista de critérios com plano vigente também é recusado', async () => {
    const { controller, prisma } = montar({ planSource: planoAtivo })
    await expect(controller.updateCriteria('p1', 'g1', { criteria: [] })).rejects.toBeInstanceOf(ConflictException)
    expect(prisma.projectGoal.update).not.toHaveBeenCalled()
  })

  it('sem plano, ou com plano concluído, ou em meta arquivada, o checkbox marca como antes', async () => {
    for (const opts of [{}, { planSource: { ...planoAtivo, status: 'concluida' } }, { planSource: planoAtivo, status: 'achieved' }]) {
      const { controller, prisma } = montar(opts)
      await controller.toggleCriteria('p1', 'g1', 'x1', { done: true })
      expect(prisma.projectGoal.update).toHaveBeenCalledTimes(1)
    }
  })

  it('meta de outro projeto é 404, não um clique aceito', async () => {
    const { controller, prisma } = montar({ semMeta: true })
    await expect(controller.toggleCriteria('p2', 'g1', 'x1', { done: true })).rejects.toBeInstanceOf(NotFoundException)
    expect(prisma.projectGoal.update).not.toHaveBeenCalled()
  })
})
