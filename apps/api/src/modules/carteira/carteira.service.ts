import { Injectable } from '@nestjs/common'
import { PrismaService } from '../../prisma/prisma.service'
import { montarCarteira, type LinhaDaCarteira } from './carteira'

const JANELA_DIAS = 7

/**
 * A7.2: as consultas da carteira. Uma por tipo de dado, para todos os projetos de uma vez
 * (nunca uma por projeto): com 12 projetos, seriam 96 idas ao banco.
 */
@Injectable()
export class CarteiraService {
  constructor(private readonly prisma: PrismaService) {}

  async carteira(incluirPausados = false): Promise<{ geradoEm: string; janelaDias: number; projetos: LinhaDaCarteira[] }> {
    const status = incluirPausados ? ['active', 'paused'] : ['active']
    const projetos = await this.prisma.project.findMany({
      where: { status: { in: status } },
      select: { id: true, name: true, status: true },
      orderBy: { createdAt: 'desc' },
    })
    const ids = projetos.map((p) => p.id)
    const desde = new Date(Date.now() - JANELA_DIAS * 24 * 60 * 60 * 1000)
    const doProjeto = { projectId: { in: ids } }
    const daOrigem = { sourceProjectId: { in: ids } }

    const [estados, metas, atividade, sandbox, perguntas, aprovacoes, parados, finsDeSessao] = await Promise.all([
      this.prisma.projectState.findMany({
        where: doProjeto, select: { projectId: true, objective: true, nextSteps: true, planSource: true },
      }),
      // A meta de topo mais recente; sub-meta não fala pelo projeto.
      this.prisma.projectGoal.findMany({
        where: { ...doProjeto, status: 'active', parentGoalId: null },
        select: { projectId: true, title: true, successCriteria: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.event.groupBy({ by: ['projectId'], where: doProjeto, _max: { ts: true } }),
      this.prisma.agentSession.groupBy({
        by: ['projectId'], where: { ...doProjeto, createdAt: { gte: desde } },
        _sum: { costUsd: true }, _count: { _all: true },
      }),
      this.prisma.agentSession.groupBy({
        by: ['projectId'], where: { ...doProjeto, status: 'waiting', pendingQuestion: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.projectHandoff.groupBy({
        by: ['sourceProjectId'], where: { ...daOrigem, status: 'awaiting_approval' }, _count: { _all: true },
      }),
      this.prisma.projectHandoff.groupBy({
        by: ['sourceProjectId'], where: { ...daOrigem, status: { in: ['approved', 'effect_unknown'] } }, _count: { _all: true },
      }),
      this.prisma.event.findMany({
        where: { ...doProjeto, ts: { gte: desde }, metadata: { path: ['kind'], equals: 'session_end' } },
        select: { projectId: true, metadata: true },
      }),
    ])

    return {
      geradoEm: new Date().toISOString(),
      janelaDias: JANELA_DIAS,
      projetos: montarCarteira({
        projetos,
        estados,
        metas,
        atividade: atividade.map((a) => ({ projectId: a.projectId, ts: a._max.ts })),
        sandbox: sandbox.map((s) => ({ projectId: s.projectId, sessoes: s._count._all, usd: s._sum.costUsd ?? 0 })),
        perguntas: perguntas.map((s) => ({ projectId: s.projectId, n: s._count._all })),
        aprovacoes: aprovacoes.map((h) => ({ projectId: h.sourceProjectId, n: h._count._all })),
        parados: parados.map((h) => ({ projectId: h.sourceProjectId, n: h._count._all })),
        finsDeSessao,
      }),
    }
  }
}
