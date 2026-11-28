# big-development-workflow

Agentes, workflows, pacote `packages/dev` e connectors (GitHub, Jira, SonarQube, Veracode) do fluxo de desenvolvimento.

## Usar no big

    big link .

## Testar

    big sdk install node_modules/@brunozilio/sdk
    bun test

O harness em `test/` roda os connectors com um host falso (`FakeHttp`, crypto, encoding, clock, mcp), no mesmo formato do host do big.
