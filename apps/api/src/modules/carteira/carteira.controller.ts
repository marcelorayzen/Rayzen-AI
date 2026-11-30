import { Controller, Get, Query } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { CarteiraService } from './carteira.service'

@ApiTags('carteira')
@Controller('carteira')
export class CarteiraController {
  constructor(private readonly carteira: CarteiraService) {}

  @Get()
  @ApiOperation({
    summary: 'Todos os projetos vivos numa resposta: meta, de onde vem a fila (plano ou síntese), '
      + 'próximos passos, última atividade, o que espera o Marcelo e o custo da semana. '
      + '?pausados=1 inclui os pausados.',
  })
  listar(@Query('pausados') pausados?: string) {
    return this.carteira.carteira(pausados === '1' || pausados === 'true')
  }
}
