import { InfraHealthController } from '../infra-health.controller'
import type { InfraHealthReport } from '../infra-health.service'

/**
 * Achado A3 da auditoria de 29/11/2026: `/infra/health` é público e entregava a qualquer um o mapa
 * da pilha e o último contato do agent desktop. Anônimo agora recebe só `{ ok, checkedAt }`.
 */
describe('InfraHealthController.check', () => {
  const de_pe = { ok: true, latencyMs: 3 }
  const relatorio: InfraHealthReport = {
    ok: true,
    services: {
      postgres: de_pe, redis: de_pe, litellm: de_pe, api_v2: de_pe, mcp: de_pe,
      hook_jwt: { ok: true, meta: { fonte: 'token-opaco' } },
      agent_desktop: { ok: true, meta: { lastSeenAt: '2026-11-29T20:00:00.000Z' } },
    },
    checkedAt: '2026-11-29T20:00:01.000Z',
  }

  const ambiente = { ...process.env }
  afterEach(() => { process.env = { ...ambiente } })

  function controlador(jwtValido: string | null = null) {
    const svc = { check: jest.fn().mockResolvedValue(relatorio) }
    const auth = {
      principalFromToken: (t: string) => (jwtValido && t === jwtValido ? { id: 'admin', type: 'human' } : null),
    }
    return new InfraHealthController(svc as never, auth as never)
  }

  it('anônimo recebe só se está de pé', async () => {
    const r = await controlador().check(undefined)
    expect(r).toEqual({ ok: true, checkedAt: relatorio.checkedAt })
    expect(r).not.toHaveProperty('services')
  })

  it('token inválido é tratado como anônimo', async () => {
    const r = await controlador('jwt-bom').check('Bearer outro')
    expect(r).not.toHaveProperty('services')
  })

  it('cabeçalho sem "Bearer " é tratado como anônimo', async () => {
    const r = await controlador('jwt-bom').check('jwt-bom')
    expect(r).not.toHaveProperty('services')
  })

  it('JWT válido da web recebe o detalhe', async () => {
    const r = await controlador('jwt-bom').check('Bearer jwt-bom')
    expect(r).toEqual(relatorio)
  })

  it('token de serviço (sonda do panorama da V2) recebe o detalhe', async () => {
    process.env.AGENT_TOKEN = 'token-de-servico'
    const r = await controlador().check('Bearer token-de-servico')
    expect(r).toEqual(relatorio)
  })
})
