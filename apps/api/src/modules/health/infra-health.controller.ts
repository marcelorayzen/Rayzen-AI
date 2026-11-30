import { Controller, Get, Headers } from '@nestjs/common'
import { ApiTags, ApiOperation } from '@nestjs/swagger'
import { Public } from '../auth/public.decorator'
import { AuthService } from '../auth/auth.service'
import { matchesServiceToken } from '../auth/service-token'
import { InfraHealthService, type InfraHealthReport } from './infra-health.service'

/** O que um anônimo recebe: só se está de pé, sem o mapa da pilha. */
export type InfraHealthPublico = Pick<InfraHealthReport, 'ok' | 'checkedAt'>

@ApiTags('health')
@Controller('infra')
export class InfraHealthController {
  constructor(
    private readonly svc: InfraHealthService,
    private readonly auth: AuthService,
  ) {}

  /**
   * Continua `@Public()`: monitor de fora e a tela de login precisam saber se a api está de pé.
   * O detalhe (nomes dos serviços, tipo do token do hook, último contato do agent desktop, que diz
   * quando o PC do Marcelo está ligado) só vai para quem se identifica: JWT da web ou o token de
   * serviço (a sonda do panorama da V2). Achado A3 da auditoria de 29/11/2026, no repositório
   * `rayzen-site` (`docs/entrega/AUDITORIA-2026-11-29.md`).
   */
  @Public()
  @Get('health')
  @ApiOperation({ summary: 'Status de infraestrutura; o detalhe por serviço exige autenticação' })
  async check(
    @Headers('authorization') authorization?: string,
  ): Promise<InfraHealthReport | InfraHealthPublico> {
    const relatorio = await this.svc.check()
    if (this.identificado(authorization)) return relatorio
    return { ok: relatorio.ok, checkedAt: relatorio.checkedAt }
  }

  private identificado(authorization?: string): boolean {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : ''
    if (!token) return false
    return matchesServiceToken(token) || this.auth.principalFromToken(token) !== null
  }
}
