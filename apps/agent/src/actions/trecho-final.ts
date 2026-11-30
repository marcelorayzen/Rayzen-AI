/**
 * O fim de um texto longo, cortado em fronteira (A1.4).
 *
 * `slice(-max)` cortava onde caísse: em 25/11 duas perguntas gravadas começavam em
 * "mmands were refused." e "en/sessao-…". O corte recua até o começo da linha (no máximo
 * `folga` caracteres a mais); se a linha é longa demais, avança até o próximo espaço. O "… "
 * na frente diz que há texto antes — o cartão não pode parecer o começo real da mensagem.
 */
export function trechoFinal(texto: string, max: number, folga = 300): string {
  if (texto.length <= max) return texto
  const corte = texto.length - max
  const inicioDaLinha = texto.lastIndexOf('\n', corte - 1) + 1
  let inicio: number
  if (inicioDaLinha > 0 && corte - inicioDaLinha <= folga) {
    inicio = inicioDaLinha
  } else {
    const espaco = texto.slice(corte).search(/\s/)
    inicio = espaco >= 0 ? corte + espaco + 1 : corte
  }
  return `… ${texto.slice(inicio).trimStart()}`
}
