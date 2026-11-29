# big-development-workflow

Agentes, workflows, steps do fluxo (`steps/`) e connectors do fluxo de desenvolvimento:

- `connectors/`: GitHub, Jira, SonarQube, Veracode, AWS, Datadog, Figma, Zephyr e o `mock_changes` (sistema de mudanças simulado);
- `skills/`: aws, datadog, code-review, code-reading, review, run, simplify e verify;
- `tools/LSP.ts`: a ferramenta que pergunta ao language server do arquivo (definições, referências, chamadas, diagnósticos, impacto);
- `language-servers/`: clangd, gopls, pyright, rust-analyzer e typescript, com a receita de instalação de cada um;
- `environments.ts`: os ambientes do release (develop, HINT, HEXT, PROD), que `release.ts`, os workflows e o connector AWS importam; o SDK recebe a lista (`environmentOptions(environments)`, `release({ environments })`) e não traz ambiente nenhum.

## Usar no big

    big link .

Além do fluxo, a camada acrescenta ao big:

- `safety/allowed-commands.json`: comandos e runners de desenvolvimento (cargo, bun, npm, gh, kubectl, aws, terraform, docker…), somados por camada à lista inicial do big, que traz só o shell básico e o git;
- `openers/vscode.ts`: abre arquivo e pastas no VS Code (`vscode://file`), com um `.code-workspace` ao lado do item quando são várias pastas;
- `context/pointers/symbols.ts`: a cada prompt, aponta os arquivos e símbolos que casam com ele (`git grep` por definições).

## Testar

    big sdk install node_modules/@brunozilio/sdk
    bun test

O harness em `test/` roda os connectors com um host falso (`FakeHttp`, crypto, encoding, clock, memory, mcp, oauth), no mesmo formato do host do big, e a ferramenta LSP com um `ctx.lsp` falso (`test/tool.ts`).

## Rodar um workflow com fixtures

    big workflow run default
    big workflow run pull-request --item '{"id":"i2", ...}'
    bun run workflows            # roda cada arquivo de fixtures/ e confere que termina (aceita o caminho do big: bun scripts/workflows.ts ./big)

`big workflow run <nome>` lê `workflows/<nome>.ts` e as respostas de `fixtures/<nome>.json` (ou `--fixtures <arquivo>`), roda o workflow sem host nenhum e imprime cada comando respondido e o estado final; sai com erro se o workflow não termina `completed`. `--name` escolhe o workflow quando o arquivo registra mais de um, `--item` troca o item.

Um arquivo de fixtures tem `workflow` (o nome registrado), `item` (o que o gatilho entrega), `rounds` (máximo de ativações, padrão 256) e `replies`. Em `replies`, a chave é `capacidade.ação` para chamadas de connector (`tracker.create_issue`, `code.merge`) e o tipo para os demais comandos (`agent`, `exec`, `wait.human`, `wait.poll`, `event`, `status.set`); `call` e `*` valem como último recurso. O valor é a resposta, ou um objeto só de chaves `$`:

- `{"$replies": [a, b]}`: uma resposta por chamada, na ordem; a última se repete;
- `{"$when": [{"$match": {...}, "$reply": x}, ...]}`: a primeira regra cujo `$match` está contido no comando (objeto em parte, lista com qualquer elemento) responde; cada regra aceita `$reply`, `$replies`, `$error` ou `$unanswered`, e a sem `$match` vale para o resto;
- `{"$error": "mensagem"}`: a chamada falha;
- `{"$unanswered": true}`: o comando fica sem resposta (o `event` de um `race`, por exemplo).

O mesmo `fixtures/` roda no `bun test` (`test/workflow/replayed.test.ts`, pelo `drive` do harness com `test/workflow/replies.ts`), então a fixture que o big aceita é a que o teste confere.

Uma variante de um workflow fica em `fixtures/<nome>.<variante>.json` e roda com `big workflow run <nome> --fixtures fixtures/<nome>.<variante>.json`; `package.changes` liga uma conexão de mudanças (`bindings.changes` com campos e perfis por ambiente) e passa pela abertura, atualização e consulta de cada mudança até `done`, por `sleep` em HEXT e pelo evento `changes.status.changed` em PROD.

As regras de resposta do big (Rust) e de `replies.ts` são conferidas pelos mesmos vetores, que vêm com o SDK em `node_modules/@brunozilio/sdk/content/sdk/conformance/replies.json` (chave de cada comando, casamento de padrões e sequências de comandos com a resposta, o erro, o comando deixado sem resposta ou a falha esperada); `test/workflow/conformance.test.ts` roda esses vetores aqui e o big roda os mesmos no próprio teste, então reinstalar o SDK traz os vetores novos.
