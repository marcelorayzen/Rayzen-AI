import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { AgentSessionController } from '../agent-session.controller'
import { AgentSessionService } from '../agent-session.service'
import { PendingReplyService } from '../pending-reply.service'

/**
 * A1.7 (padrão do OpenBot) — enquanto a pessoa assume a sessão pelo VS Code, a sessão não age.
 * Antes, "Assumir no VS Code" era só um link: a sessão seguia escrevendo na pasta em que a pessoa
 * estava mexendo, e uma aprovação no celular soltava a etapa seguinte por cima.
 */
function servico(sessao: Record<string, unknown> | null = { id: 's1', status: 'active', assumidaPor: null, assumidaEm: null, liveLog: '' }) {
  const prisma = {
    agentSession: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue(sessao),
      update: jest.fn().mockResolvedValue(sessao),
    },
  }
  const svc = new AgentSessionService(prisma as never, { enviar: jest.fn() } as never, {} as never, {} as never)
  return { svc, prisma }
}

describe('AgentSessionService — assumir e devolver', () => {
  it('assumir grava quem e quando, só em sessão viva e ainda livre', async () => {
    const { svc, prisma } = servico()
    await svc.assumir('s1', 'marcelo')
    const [arg] = prisma.agentSession.updateMany.mock.calls[0]
    expect(arg.where).toEqual({ id: 's1', status: { in: ['active', 'waiting'] }, assumidaEm: null })
    expect(arg.data).toEqual({ assumidaPor: 'marcelo', assumidaEm: expect.any(Date) })
    // O log ao vivo diz que a próxima etapa espera.
    expect(prisma.agentSession.update.mock.calls[0][0].data.liveLog).toMatch(/assumida por marcelo/)
  })

  it('assumir de novo o que já é seu não é conflito; de outra pessoa é', async () => {
    const minha = servico({ id: 's1', status: 'active', assumidaPor: 'marcelo' })
    minha.prisma.agentSession.updateMany.mockResolvedValue({ count: 0 })
    await expect(minha.svc.assumir('s1', 'marcelo')).resolves.toBeDefined()

    const alheia = servico({ id: 's1', status: 'active', assumidaPor: 'outra' })
    alheia.prisma.agentSession.updateMany.mockResolvedValue({ count: 0 })
    await expect(alheia.svc.assumir('s1', 'marcelo')).rejects.toBeInstanceOf(ConflictException)
  })

  it('sessão encerrada não se assume; inexistente é 404', async () => {
    const fim = servico({ id: 's1', status: 'completed', assumidaPor: null })
    fim.prisma.agentSession.updateMany.mockResolvedValue({ count: 0 })
    await expect(fim.svc.assumir('s1', 'marcelo')).rejects.toThrow(/completed/)

    const nada = servico(null)
    nada.prisma.agentSession.updateMany.mockResolvedValue({ count: 0 })
    await expect(nada.svc.assumir('s1', 'marcelo')).rejects.toBeInstanceOf(NotFoundException)
  })

  it('devolver limpa o controle; devolver o que está livre não faz nada', async () => {
    const { svc, prisma } = servico()
    await svc.devolver('s1')
    expect(prisma.agentSession.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 's1', assumidaEm: { not: null } },
      data: { assumidaPor: null, assumidaEm: null },
    })

    const livre = servico()
    livre.prisma.agentSession.updateMany.mockResolvedValue({ count: 0 })
    await livre.svc.devolver('s1')
    expect(livre.prisma.agentSession.update).not.toHaveBeenCalled()
  })

  /** Sem isto, a espera de 30 min pela resposta venceria com a pessoa trabalhando no VS Code. */
  it('o poll da resposta diz ao agent que a sessão está assumida, e não consome resposta', async () => {
    const { svc, prisma } = servico({ id: 's1', assumidaEm: new Date(), pendingReply: 'ok' })
    expect(await svc.pollReply('s1')).toEqual({ reply: null, assumida: true })
    expect(prisma.agentSession.update).not.toHaveBeenCalled()
  })
})

describe('PendingReplyService.responder — com a pessoa no controle, responder é recusado', () => {
  it('recusa com 409 e não grava nada', async () => {
    const prisma = {
      agentSession: {
        findUnique: jest.fn().mockResolvedValue({ id: 's1', status: 'waiting', assumidaEm: new Date(), assumidaPor: 'marcelo' }),
        update: jest.fn(),
      },
    }
    const svc = new PendingReplyService(prisma as never)
    await expect(svc.responder('s1', 'Aprovado, continue')).rejects.toThrow(/com marcelo no VS Code/)
    expect(prisma.agentSession.update).not.toHaveBeenCalled()
  })
})

describe('AgentSessionController — assumir e devolver são de pessoa', () => {
  const svc = { assumir: jest.fn(), devolver: jest.fn() }
  const controller = new AgentSessionController(svc as never)
  const servicoReq = { headers: {}, rayzenPrincipal: { id: 'service:agent', type: 'service' as const } }
  const pessoa = { headers: {}, rayzenPrincipal: { id: 'marcelo', type: 'human' as const } }

  beforeEach(() => jest.clearAllMocks())

  it('o token do agent não tira nem devolve o controle', () => {
    expect(() => controller.assumir('s1', servicoReq as never)).toThrow(ForbiddenException)
    expect(() => controller.devolver('s1', servicoReq as never)).toThrow(ForbiddenException)
    expect(svc.assumir).not.toHaveBeenCalled()
    expect(svc.devolver).not.toHaveBeenCalled()
  })

  it('pessoa assume (gravando quem) e devolve', () => {
    controller.assumir('s1', pessoa as never)
    controller.devolver('s1', pessoa as never)
    expect(svc.assumir).toHaveBeenCalledWith('s1', 'marcelo')
    expect(svc.devolver).toHaveBeenCalledWith('s1')
  })
})
