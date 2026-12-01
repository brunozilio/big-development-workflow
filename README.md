# big-development-workflow

Agentes, workflows, steps do fluxo e connectors do fluxo de desenvolvimento. O conteúdo fica em `src/`: o `package.json` declara `"big": { "content": "src", "ignore": ["test"] }`, então `big sdk install` carrega `src/` como a camada e deixa de fora `src/test/` (e sempre `node_modules`). Na raiz ficam só `package.json`, `bun.lock`, `tsconfig.json`, `README.md` e `.gitignore`.

- `steps/`: os steps do fluxo;
- `release/`: o step `promotion` do pacote de release (portões por ambiente, mudanças, tarefas, cartão e a tela de estágios, membros e tarefas), que saiu do SDK do big; `arrival.js` diz quais entregas o pacote aceita (a base em que caíram e se caíram na faixa de onde o fluxo do repositório promove), e o workflow `package` declara isso em `groups.admits`, que o big consulta antes de abrir ou alimentar um pacote. Quem ainda importa `sdk/release/...` é redirecionado para cá pelo `retired.json`;
- `ui/release.tsx`: a tela "Montar pacote" (botão, bandeja de arrastar, linha do pacote com os membros e a trilha de estágios) e o bloco `members`, como módulo de página (ver abaixo);
- `ui/development.tsx` e `ui/development/`: os blocos de desenvolvimento (`issue`, `change`, `review`, `pipeline`, `merge`, `cases`, `findings`, `quality`, `stages`, `tasks`), a forma que a tela lê das respostas cruas dos conectores (`development/shapes.ts`) e a tela Segurança (`host.screen`, rota `/screens/security` e botão no topo), como módulo de página;
- `native/`: a tela nativa dos blocos, para o app do celular. Cada bloco leva `native`: `{ nodes }`, quando os dados já estão nele, ou `{ action, args }`, quando o app pede o desenho à conexão do bloco (`tracker.view`, `code.view`, `pipelines.view`; o app acrescenta `waiting`). Um nó com `waiting` só aparece enquanto a etapa espera resposta (ou só fora dela, com `false`); texto em `{ en, pt, es }` é mostrado no idioma da pessoa; `submit` com `call` chama uma ação da conexão em vez de responder à etapa, e as conversas do diff (`threads`) dizem com que ação se resolve, reabre e responde. O bloco da web não muda; se o desenho falhar, o bloco fica sem `native` e a etapa segue;
- `connectors/`: GitHub, Jira, SonarQube, Veracode, AWS, Datadog, Figma e Zephyr;
- evento depois de leitura: o evento de um connector declara em `after` as ações que mostram o mesmo recurso (`action`), o que os dois têm em comum (`same`, caminho no evento → caminho em `/args` ou `/result`), a lista quando a resposta tem vários (`each`) e o que diz qual é mais novo (`version`, número ou data nos dois lados; do lado do evento vale também `/at`, a hora dele). Quando `version` empata (data com precisão de segundo), `ties` desempata na ordem: cada um compara número ou data, ou a posição em `order` (do mais velho ao mais novo; os da mesma lista empatam), e o que não dá para ordenar não conta como novo. `version` é obrigatória quando a resposta da leitura ou o evento trazem uma data que sirva (a conformidade reprova sem ela); sem `version` a espera só recebe o que chegou depois da resposta da leitura e aconteceu (`at`) depois do pedido dela. Com isso um `ctx.event` recebe o que aconteceu entre a leitura e a espera, só do mesmo recurso e nunca um resultado que a leitura já passou; sem `after` a espera ouve a partir dela mesma. O GitHub declara nas execuções, nos pull requests e nas revisões, e o Jira no comentário, no status e no impedimento;
- escrita condicional: a ação declara em `condition` o argumento que leva o que a leitura mostrou (`arg`), de qual ação e de onde ele sai (`from`) e o que consegue cumprir: `atomic` quando o sistema recusa sozinho (o `sha` do merge no GitHub) ou `replaced`, o lugar da resposta que diz o que alguém mudou no meio e foi sobrescrito. Quando o que se esperava não vale mais, a ação falha com `conflict`, e a reconciliação do big olha de novo em vez de escrever por cima. O Jira não tem pré-condição na API (nem ETag nem versão nas rotas de editar e de transição), então relê logo antes e confere o histórico logo depois: sobra a janela entre a releitura e a escrita, que o histórico conta; para `update_issue`, campo cujo texto do histórico não é o enviado (descrição formatada, campo que não é texto) não dá para conferir;
- `skills/`: aws, datadog, code-review, code-reading, review, run, simplify e verify;
- `plugins/language-servers.ts`: o plugin de language servers, todo em TypeScript sobre as primitivas genéricas do big (`ctx.process` para o processo longo com JSON-RPC sobre Content-Length, `ctx.install` para baixar com SHA-256 ou rodar npm/go na pasta de dados do plugin, `ctx.content.declared` para o catálogo): no início da sessão lê o catálogo, diz o que está disponível (`ctx.plugins["language-servers"]`), escreve a linha de Language servers do prompt e já sobe os servidores com raiz na pasta; depois de cada Edit/Write (`afterWrite`, até 8 s) junta ao resultado os diagnósticos do arquivo e os outros arquivos que usam o que a edição mudou; o cliente LSP, as raízes, a sincronização dos documentos e os relatórios ficam em `plugins/language-servers/`;
- `plugins/affected-tests.ts`: depois de cada Edit/Write num arquivo Rust, Go, Python ou JavaScript/TypeScript com testes, pede ao big (`afterWrite` devolvendo `run`) que rode em segundo plano os testes do que mudou;
- `tools/LSP.ts`: a ferramenta que pergunta ao language server do arquivo (definições, referências, chamadas, diagnósticos, impacto), oferecida só quando o plugin achou servidores; antes de instalar um servidor que falta ela pede a instalação (efeito `install`);
- o vínculo entre ferramenta e plugin é declarado pela ferramenta, em `spec`: `spec.plugin` diz de qual plugin ela é (o `LSP` declara `plugin: "language-servers"`) e o plugin lista em `spec.tools` as ferramentas que são dele (`tools: ["LSP"]`). Com os dois lados declarados e na mesma pasta, a ferramenta age em nome do plugin: alcança os processos e as instalações dele (`ctx.process`, `ctx.install`). Se um lado falta ou vem de outra pasta, o big avisa no log e a ferramenta fica sem eles;
- `language-servers/`: clangd, gopls, pyright, rust-analyzer e typescript, com a receita de instalação de cada um;
- `environments.ts`: os ambientes do release (develop, HINT, HEXT, PROD), que `release.ts`, os workflows e o connector AWS importam; o SDK recebe a lista (`environmentOptions(environments)`) e não traz ambiente nenhum.

## Usar no big

    big sdk install .

A pasta é lida direto do disco: editar vale na hora. De outra máquina, `big sdk install <url do repositório>`; na nuvem, `bigcloud sdk install`.

## Módulos de página

Cada arquivo direto em `src/ui/` (`.tsx`, `.ts`, `.jsx`, `.js`) é um módulo de página: o big lista os das pastas ligadas em `GET /api/ui/modules`, compila o TSX (fábrica `React.createElement`) e serve o JavaScript em `GET /api/ui/modules/<link>/ui/<arquivo>`; a tela carrega cada um depois do login e chama (e espera) o `export default` com o host. O módulo só importa, em tempo de execução, os próprios arquivos ao lado dele dentro de `src/ui/` (caminho relativo com extensão, servidos pela mesma rota sem virar módulo listado); de pacote, só `import type`. Tudo o mais vem do host — `React`, `motion` (com `Reorder` e `useDragControls`), os componentes de `ui` (botões, formulários, markdown, `ChatView`, `BlockView`, comentários, logs…), `useItems`, `useStore`, `useTitle`, `useLanguage`, `useSend`, `useBlock` (item, etapa, versão e `send` da etapa aberta), `useLoad`, `useViewed`, `useProviderOf`, `useBoundLook`, `useNavigate`, `time` (`ago`, `now`), `items` (`DRAG_TYPE`, `membersOf`, `get`, `set`) e `api` (`items`, `createItem`, `input`, `step`, `groupingWorkflow` e `call`, que chama uma ação declarada da conexão e devolve a resposta do conector como veio; tudo passa pelo contrato da tela e tem mock) —, e ele registra `host.block(tipo, componente, { fills })` para um bloco que o núcleo não conhece (com `fills` o bloco ocupa a altura do painel), `host.board(hook)` para pôr ação, bandeja, itens escondidos, arrasto e linha própria na lista de itens, `host.planSection({ id, matches, nested, icon, label, view })` para dizer como se mostra uma seção do plano (história, critérios de aceite, subtarefas, arquivos, riscos… em `development/plan.tsx`; o núcleo só separa o plano em seções), e `host.screen({ id, icon, label, view })` para uma tela com rota `/screens/<id>`, botão no topo e entrada na paleta. Como os módulos da pasta compartilham o mesmo host, `development.tsx` guarda o host em `development/host.ts` e só então importa o resto. As classes de estilo são as que a tela do big já usa; o resto vai em `style`.

Segurança: o módulo roda na origem do app, com os mesmos poderes da tela de quem está logado. O big só serve módulos de pastas que o usuário instalou com `big sdk install`; instale só pastas em que confia.

Além do fluxo, a camada acrescenta ao big:

- `tool-notes/Bash.md`, `tool-notes/Watch.md` e `prompt-notes/auto-mode.md`: o que a ferramenta de shell, o Watch e o revisor de ações sabem do GitHub e do Jira, somado por camada aos textos do big;
- `safety/allowed-commands.json`: comandos e runners de desenvolvimento (cargo, bun, npm, gh, kubectl, aws, terraform, docker…), somados por camada à lista inicial do big, que traz só o shell básico e o git;
- `shell/output.ts`: o que esconder da saída de cargo, npm/bun/jest/vitest, pytest/pip e go test, os invólucros (`npx`, `uv run`, `python -m`…) e as variáveis que deixam essas ferramentas sem cor, somados por camada ao do big, que traz só o git;
- `openers/vscode.ts`: abre arquivo e pastas no VS Code (`vscode://file`), com um `.code-workspace` ao lado do item quando são várias pastas;
- `context/pointers/symbols.ts`: a cada prompt, aponta os arquivos e símbolos que casam com ele (`git grep` por definições).

## Testar

    big sdk package node_modules/@brunozilio/sdk
    bun test

O harness em `src/test/` roda os connectors com um host falso (`FakeHttp`, crypto, encoding, clock, memory, mcp, oauth), no mesmo formato do host do big, e o plugin de language servers e a ferramenta LSP com `ctx.process`, `ctx.install`, `ctx.content` e `ctx.fs` falsos que imitam um language server em memória (`src/test/tool.ts`).

## Rodar um workflow com fixtures

    cd src
    big workflow run default --fixtures test/fixtures/default.json
    big workflow run pull-request --fixtures test/fixtures/pull-request.json --item '{"id":"i2", ...}'
    bun run workflows            # roda cada arquivo de src/test/fixtures/ e confere que termina (aceita o caminho do big: bun src/test/workflows.ts ./big)

`big workflow run <nome>`, de dentro de `src/`, lê `workflows/<nome>.ts` e as respostas do arquivo de `--fixtures` (sem ele, `fixtures/<nome>.json`, que aqui fica em `test/fixtures/`), roda o workflow sem host nenhum e imprime cada comando respondido e o estado final; sai com erro se o workflow não termina `completed`. `--name` escolhe o workflow quando o arquivo registra mais de um, `--item` troca o item.

Um arquivo de fixtures tem `workflow` (o nome registrado), `item` (o que o gatilho entrega), `rounds` (máximo de ativações, padrão 256) e `replies`. Em `replies`, a chave é `capacidade.ação` para chamadas de connector (`tracker.create_issue`, `code.merge`) e o tipo para os demais comandos (`agent`, `exec`, `wait.human`, `wait.poll`, `event`, `status.set`); `call` e `*` valem como último recurso. O valor é a resposta, ou um objeto só de chaves `$`:

- `{"$replies": [a, b]}`: uma resposta por chamada, na ordem; a última se repete;
- `{"$when": [{"$match": {...}, "$reply": x}, ...]}`: a primeira regra cujo `$match` está contido no comando (objeto em parte, lista com qualquer elemento) responde; cada regra aceita `$reply`, `$replies`, `$error` ou `$unanswered`, e a sem `$match` vale para o resto;
- `{"$error": "mensagem"}`: a chamada falha;
- `{"$unanswered": true}`: o comando fica sem resposta (o `event` de um `race`, por exemplo).

O mesmo `src/test/fixtures/` roda no `bun test` (`src/test/workflow/replayed.test.ts`, pelo `drive` do harness com `src/test/workflow/replies.ts`), então a fixture que o big aceita é a que o teste confere.

Uma variante de um workflow fica em `src/test/fixtures/<nome>.<variante>.json` e roda com `big workflow run <nome> --fixtures test/fixtures/<nome>.<variante>.json`; `package.changes` liga uma conexão de mudanças (`bindings.changes` com campos e perfis por ambiente) e passa pela abertura, atualização e consulta de cada mudança até `done`, por `sleep` em HEXT e pelo evento `changes.status.changed` em PROD.

As regras de resposta do big (Rust) e de `replies.ts` são conferidas pelos mesmos vetores, que vêm com o SDK em `node_modules/@brunozilio/sdk/content/sdk/conformance/replies.json` (chave de cada comando, casamento de padrões e sequências de comandos com a resposta, o erro, o comando deixado sem resposta ou a falha esperada); `src/test/workflow/conformance.test.ts` roda esses vetores aqui e o big roda os mesmos no próprio teste, então reinstalar o SDK traz os vetores novos.
