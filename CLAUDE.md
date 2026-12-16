# UltraPDV

SaaS web, online e multiempresa: PDV, vendas, estoque, caixa, carteira, financeiro, fiscal (NFC-e/NF-e), PIX e TEF. O cliente acessa pelo navegador; o sistema principal roda na nuvem.

Este arquivo consolida `.cursor/rules/multiempresa-fiscal.mdc`, `docs/` e as regras dos LEIA-ME antigos (removidos do repositório no commit `c99e186`, ainda legíveis no histórico). Responda e escreva mensagens ao usuário em português do Brasil.

## Só com autorização explícita do usuário

Uma autorização vale para aquela ação, não para as próximas.

- `git commit`, `git push`, merge ou abertura de PR.
- Deploy ou alteração de configuração na Vercel.
- Aplicar migration, `supabase db push` ou qualquer escrita no banco remoto, inclusive os scripts de `sql/` e `scripts/`.
- Gerar ou publicar instalador do Connector.
- Transmitir documento fiscal, criar cobrança PIX ou executar operação TEF, mesmo em homologação.

Nunca execute `supabase db reset`.

## Forma de trabalhar

- Trate as regras abaixo como premissas conhecidas. Não audite o sistema inteiro a cada tarefa: examine só os arquivos necessários.
- Não refatore módulos fora do escopo. Reutilize helpers e estruturas existentes antes de criar novos.
- Toda funcionalidade nova considera: MULTIEMPRESA + PLANOS/RECURSOS + PERMISSÕES + SEGURANÇA.
- O Next.js aqui é o 16, com mudanças incompatíveis com versões anteriores. Consulte `node_modules/next/dist/docs/` antes de usar uma API. O antigo `middleware.ts` chama-se `proxy.ts`.

## Stack e estrutura

Next.js 16 (App Router), React 19, TypeScript strict, Tailwind 4, Supabase (Postgres 17, Auth, Storage, Vault), Vercel (`ultrapdv.app`). Alias `@/` aponta para a raiz.

| Caminho | Conteúdo |
|---|---|
| `app/`, `components/` | Telas, server actions e APIs (`app/api`) |
| `lib/` | Regras de negócio e testes `*.test.ts` ao lado do código |
| `lib/supabase/` | Clientes `server`, `client`, `admin` e o gate de sessão (`proxy.ts`) |
| `lib/permissoes/`, `lib/plataforma/entitlements/` | Permissão do usuário e recurso do plano |
| `lib/fiscal/`, `lib/geranet/` | Motor fiscal e integração Geranet |
| `lib/pagamentos/pix/` | PIX Local, Geranet e C6 |
| `lib/pdv/tef/` | Política e orquestração TEF no lado web |
| `print-agent/` | UltraPDV Connector: servidor local em Node, com bandeja e instalador NSIS |
| `UltraPDV.TEF/` | Motor TEF em C# (.NET 8, x64) sobre a PGWebLib, distribuído com o Connector |
| `supabase/migrations/` | Migrations incrementais |
| `tef-2/`, `tef-agent/` | Experimentos Pascal/ABI anteriores; não são o motor atual |

## Comandos

```powershell
npm run dev
npx tsc --noEmit --incremental false
npm run lint
node --import ./lib/pdv/tef/register.mjs --test lib/caixa/relatorio.test.ts   # um teste web
cd print-agent; npm test                                                      # Connector
dotnet test UltraPDV.TEF/UltraPDV.TEF.sln                                     # motor C#
```

- `InicializacaoNativaTests` carrega a PGWebLib real (`PW_iInit`). Para evitá-la: `--filter "FullyQualifiedName!~InicializacaoNativaTests"`.
- Muitos testes web verificam o texto do código-fonte por regex. Se um falhar, confirme se o comportamento mudou ou se só o texto mudou. Não ajuste o teste sem entender qual dos dois ocorreu.

## Multiempresa

- A empresa ativa vem da sessão, no servidor: vínculo em `usuarios_empresas` com `usuario_id = auth.uid()`, `principal = true` e `ativo = true`. Use `lib/empresa/empresa-ativa.ts` ou `obterPermissoesSessao()`.
- Nunca use `empresa_id` vindo do frontend como fonte de verdade. Resolva ou valide no servidor.
- Nunca permita leitura ou escrita cruzada entre empresas.
- `createAdminClient()` ignora RLS. Todo uso precisa validar a sessão antes e filtrar explicitamente por `empresa_id`.
- `SUPABASE_SECRET_KEY` é só de servidor: nunca em `NEXT_PUBLIC_*`, componente client, Connector ou log.
- No onboarding, o proprietário entra como `administrador`, `principal` e `ativo`. A empresa é criada por RPC exclusiva de `service_role`, em uma transação. CNPJ já existente é bloqueado, nunca vinculado a outro login. Empresa nova não recebe certificado, CSC nem numeração fictícia.

## Banco

- Dado empresarial tem `empresa_id` e RLS. Exceção só para estruturas realmente globais da plataforma.
- Não altere migration já aplicada. Crie uma nova, com timestamp posterior à última.
- Função `SECURITY DEFINER` define `search_path`, revoga `EXECUTE` de `PUBLIC` e `anon` e concede só aos papéis necessários.
- Operação financeira, de estoque ou de numeração é atômica e idempotente, em RPC.
- A numeração comercial da venda é por empresa e única (`ux_vendas_empresa_numero`). Não renumere vendas existentes.
- As tabelas centrais (`empresas`, `vendas`, `produtos`, `usuarios_empresas`, `fiscal_emissoes` etc.) não têm `CREATE TABLE` nas migrations versionadas. Não presuma a estrutura nem a RLS delas a partir do repositório.

## Planos e permissões

Ordem de decisão: autenticado → vínculo ativo → assinatura operacional → recurso do plano → permissão do usuário → executar. O usuário nunca eleva o plano.

- **Plano** = a empresa possui o recurso? Pertence à empresa. Preserve `planos` e `assinaturas_empresas`.
- **Permissão** = este usuário pode executar a ação nesta empresa?
- Nunca escreva `plano === "premium"` ou nome comercial equivalente. Use recursos (`exigirRecursoEmpresa`, `empresaPossuiRecurso`, `obterLimite`).
- `RECURSOS_COM_ENFORCEMENT` (`lib/plataforma/entitlements/rollout.ts`) define quais recursos bloqueiam. Chave ausente libera; só `false` explícito nega. Perder um recurso não apaga dados nem configuração.
- Permissões: registry em `lib/permissoes/tipos.ts`, presets em `lib/permissoes/presets.ts`, overrides em `usuarios_permissoes_empresas`. Use `temPermissao`/`exigirPermissao`; não espalhe `if (perfil === "caixa")`.
- Esta camada já está ativa. Preserve `usuarios_empresas.perfil`, não crie registry paralelo e não expanda nem refatore a matriz granular sem solicitação específica.
- `proxy.ts` na raiz é obrigatório: sem ele o Next não executa o gate central. Ele também não basta, porque uma Server Action pode ser enviada para outra rota. Repita a permissão na action ou API com `exigirAcessoOperacional`/`negarAcessoOperacional` (`lib/permissoes/exigir-acesso-operacional.ts`).
- Esconder na UI não é proteção. Toda action ou API humana tem guard no servidor, antes da RPC ou da chamada externa.
- Operações internas não exigem plano nem permissão do módulo de tela: baixa de estoque na venda, débito de fiado, vínculo PIX, geração de PDF, cron de reconciliação.
- Fronteiras por recurso: `docs/entitlements-map.md`. Ações e presets: `docs/permissoes-usuarios-map.md`. Se divergirem do código, o código prevalece (ex.: o módulo `caixa` já existe e tem enforcement).
- **Master** (`administradores_plataforma`) é separado das empresas. Nunca use `usuarios_empresas.perfil = "master"`. Rotas Master usam `exigirMaster`.

## Fiscal

- Certificado, CSC, série, numeração, natureza, regras tributárias, emissões e integrações são sempre por empresa; a numeração também é por ambiente.
- **Nunca retransmita automaticamente documento ambíguo.** Timeout ou erro após o envio resulta em `aguardando_reconciliacao`: consulte antes de qualquer reenvio. A reconciliação não reenvia.
- Antes de chamar a Geranet: reserve a numeração (`rpc_reservar_emissao_fiscal`) e obtenha o claim da tentativa (`claimTentativaEmissaoFiscal`).
- A chave de idempotência é estável por documento: NFC-e usa o id da venda, NF-e usa chave determinística própria. Nunca gere chave nova para repetir a mesma venda.
- Se a Geranet autorizou e a gravação local falhou, não retransmita; reconcilie.
- Cancelamento fiscal e comercial são fluxos separados. Cancele primeiro o documento autorizado (justificativa de no mínimo 15 caracteres), depois a venda. O fiscal não estorna estoque, caixa nem carteira.
- O cancelamento comercial é transacional e bloqueia se houver documento autorizado ou recebimento de fiado que impeça o estorno seguro.
- Perda de plano não prende documento em trânsito: reconciliação de status ambíguo e transmissão de contingência já gerada dispensam o recurso, mantendo a permissão.
- Falha ou ausência de NFC-e não desfaz a venda comercial.
- Use o snapshot tributário da venda, não o cadastro atual do produto.
- Nunca grave certificado, senha, CSC, token ou chave em log ou em payload persistido.

## PIX

- Modos por empresa, um ativo por vez: Local/Manual ou Integrado (Geranet, C6). O servidor decide o modo; não aceite modo enviado pelo cliente.
- Não troque o modo com operações pendentes ou pagas ainda não vinculadas a uma venda.
- PIX Local independe do recurso `pix_integrado`.
- Credenciais e material mTLS ficam no Vault, por empresa, provedor e ambiente. Nunca os devolva à interface.
- Webhook é só um aviso: o pagamento é confirmado consultando o provedor. Valide valor e `e2eid`, trate repetição como idempotente e não rebaixe cobrança `paga` ou `vinculado_venda`.

## Vendas, caixa, estoque e carteira

- O PDV web e a NF-e que cria venda nova exigem caixa aberto quando o controle de caixa está ativo. O caixa nunca abre automaticamente. O PDV mobile (`POST /api/pdv/finalizar`) não exige caixa nesta fase.
- Falha de impressão não desfaz venda nem documento fiscal.
- Saldo negativo só quando a empresa permite venda sem estoque.
- Valide a venda (estoque, valores, permissões) antes de iniciar a cobrança TEF.

## TEF PayGo / PGWebLib

Em dúvida sobre o resultado financeiro, bloqueie e recupere; não cobre de novo.

- O motor atual é o C# (`UltraPDV.TEF`), chamado pelo Connector em `POST /tef/csharp`. As demais rotas `/tef/*` e várias de `app/api/pdv/tef/*` respondem 410 `TEF_DESATIVADO` de propósito.
- A PGWebLib é a x64 4.1.50.924, com hash conferido em `print-agent/tef-pacote.json`. Não usa PayGo Windows, Warsaw nem `PathPGWebLib_x64`.
- `PW_iInit = 0` só prova inicialização: não prova ausência de pendência, ponto instalado nem autorização de cobrança.
- Pagamento só é recebido após a confirmação nativa. Mesma chave com journal existente não gera nova cobrança. Resultado desconhecido bloqueia nova venda até a recuperação.
- Só desfaça autorização ainda não confirmada e sem venda vinculada.
- Isolamento por empresa e terminal: `{raiz}/{empresa}/{terminal}/Data`, com produção em diretório próprio. Um ponto de homologação nunca vira produção.
- Produção exige todos: credenciamento comprovado, servidor comercial validado, ponto instalado, PinPad aprovado, nenhuma pendência financeira e aprovação explícita do administrador da empresa.
- Valores trafegam em centavos, convertidos uma única vez; a data do menu administrativo é DDMMAA.
- Nunca apague nem edite à mão journals ou `%ProgramData%\UltraPDV`; são prova financeira. Não abra nem copie perfis antigos em `C:\UltraPDV-TEF` ou `%ProgramData%\PayGo`.
- `ABI_COMPROVADO` e `LAYOUT_HOMOLOGADO` são do conector antigo, continuam `false` e não liberam nem bloqueiam o motor C#. Detalhes em `UltraPDV.TEF/docs/`.
- Limitação conhecida: o servidor Next chama o Connector em `127.0.0.1`, o que não alcança o caixa quando roda na Vercel. Veja `docs/tef-comunicacao-vercel-connector.md`. Não mude essa arquitetura sem plano aprovado.

## UltraPDV Connector

- É só a ponte local para periféricos (impressão, gaveta, TEF). Não armazena credenciais do SaaS, certificado A1, senha, token Geranet, dados fiscais nem regras empresariais. Os dados locais da PGWebLib e os journals TEF são a exceção necessária.
- Escuta somente em `127.0.0.1`, portas 18181–18190. Nunca `0.0.0.0`.
- A atualização preserva `%ProgramData%\UltraPDV`.
- A versão precisa coincidir em `print-agent/version.json`, `print-agent/package.json` e nos dois `.csproj` do motor.

## Segredos

Nunca versione nem exiba `.env*`, certificados, chaves, credenciais PayGo/C6 ou journals. Variáveis usadas: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `NEXT_PUBLIC_SITE_URL`, `CRON_SECRET`, `ULTRAPDV_IA_API_KEY`, `ULTRAPDV_IA_MODEL`, `ULTRAPDV_IA_BASE_URL`, `ULTRAPDV_FISCAL_CEST_URL`. As rotas `/api/cron/*` exigem `Bearer CRON_SECRET`.
