import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

/**
 * 29/11: quem chega ao Hub sem login vai direto para `/login`. Antes, a página desenhava a casca
 * (rótulos SID, custos, catálogo, Goal Graph) e só então o JavaScript mandava para o login. Não
 * vazava dado, porque os dados vêm da API com token, mas avisava a qualquer visitante que ali existe
 * um painel.
 *
 * A checagem é otimista: olha só se o cookie `rayzen_token`, gravado pelo login, existe. Quem
 * garante o acesso continua sendo a API, que valida o JWT em cada chamada. Um token vencido passa
 * por aqui e cai no fluxo de sempre da página.
 */
const COOKIE_DO_LOGIN = 'rayzen_token'

export function proxy(request: NextRequest) {
  if (request.cookies.get(COOKIE_DO_LOGIN)?.value) return NextResponse.next()
  return NextResponse.redirect(new URL('/login', request.url))
}

export const config = {
  matcher: [
    // Tudo, menos o próprio login, os arquivos do Next e qualquer caminho com extensão (`public/`,
    // manifesto, ícones, robots.txt). Sem essa exclusão, a tela de login perderia CSS e imagem.
    '/((?!login|_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)',
  ],
}
