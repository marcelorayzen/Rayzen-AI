# Estado do projeto — {{nome}}

**Atualizado em:** {{data}} · **Modo:** {{Rápido/Padrão/Crítico}}

Este é o documento que o próximo agente lê primeiro. É fotografia datada, não promessa.

## Como ler os estados

**Decidido** é escolha aprovada. **Implementado** é código no HEAD. **Testado** exige caso
executado com resultado conhecido. **Implantado** exige versão confirmada no ambiente.
**Em uso** exige ação real observada. Nenhum implica o seguinte.

## Fotografia

| área | estado | evidência e limite |
|---|---|---|
| {{área}} | {{Decidido/Implementado/Testado/Implantado/Em uso}} | {{commit, teste, link — e o que NÃO foi provado}} |

## Decisões ativas

- {{ADR-0001 — título}} (`docs/decisions/`)

## Perguntas em aberto

- TODO(decisão): {{…}}

## Plano

O Rayzen espelha este bloco: a meta e os critérios vão para o Goal Graph, e as tarefas abertas
viram os próximos passos do projeto, na ordem em que estão aqui. Sem o bloco, o Rayzen adivinha a
fila pelos eventos. Para mudar a fila, edite este arquivo, não o Rayzen. Critério se marca com
`- [x]`; fechar a meta é trocar `status=ativa` por `status=concluida`.

<!-- rayzen:meta status=ativa -->
# {{meta do marco atual, numa frase}}

- [ ] c1 {{critério verificável}}
- [ ] c2 {{critério verificável}}
<!-- /rayzen:meta -->

Tarefas, em ordem (o id é uma letra e um número, e o título fica todo em negrito):

- [ ] **P1 {{próxima tarefa}}** — aceite: {{critério verificável}}
- [ ] **P2 {{…}}**
