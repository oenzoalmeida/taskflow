# NexoPlan | Caminho crítico

Laboratório local de planejamento. Dadas tarefas com duração e dependências, calcula a menor duração do projeto, o início e o fim mais cedo e mais tarde de cada tarefa, a folga total e um caminho crítico representativo. Todas as tarefas de folga zero são listadas mesmo quando há caminhos empatados.

## Executar

Da raiz do repositório, com Node.js 22, sem instalar dependências:

```bash
node planning/cli.mjs planning/examples/project.json
node --test planning/critical-path.test.mjs
```

O arquivo JSON tem uma propriedade `tasks`. Cada tarefa tem `id` único (1 a 80 caracteres ASCII: letras, números, ponto, sublinhado ou hífen; começa com letra ou número), `duration` positiva e inteira e `dependsOn`, lista de IDs predecessores. Use a mesma unidade em todas as durações. Dependências são do tipo término para início, sem defasagem. O projeto começa em zero; a análise não considera calendários, capacidade de pessoas nem datas reais. Ciclos, IDs repetidos e dependências ausentes dão erro sem cronograma parcial.

## Exemplo

A cadeia `design → api → integration → release` dura 10 unidades. A interface (`ui`) pode consumir até 2 unidades adicionais sem mudar o prazo final; um aumento de 3 unidades leva o projeto a 11. A folga é de cada tarefa no cronograma original: atrasos simultâneos podem consumir a mesma folga.

A implementação usa ordenação topológica de Kahn e duas passagens. O custo é O(V + E), com V tarefas e E dependências. Em caso de empate, retorna um caminho determinado pela ordem de entrada e pela travessia, sem enumerar combinações. O laboratório não integra com a tela de tarefas, o banco ou a autenticação. Nenhuma migração acompanha este experimento.
