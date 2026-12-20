# Múltiplos caixas

Plano aprovado em 19/12/2026. Cada fase só começa com autorização.

| Fase | Escopo | Situação |
|---|---|---|
| 1 | Segurança e integridade financeira | Validada: 23 testes aprovados em 20/12/2026. Faltam publicação e `20261219130000` |
| 2 | Terminais e identificação pelo Connector | Implementada. Migration aplicada em 20/12/2026 e validada no localhost; código no commit `6cb02cc`, sem deploy |
| 3 | Sessão de caixa por terminal e operador | Implementada. Migration `20261221100000` aplicada em 20/12/2026 e validada no localhost com a opção desligada; código sem commit nem deploy |
| 4 | Conferência, resumo, filtros e impressão | Planejada |
| 5 | Testes simultâneos e implantação gradual | Planejada |

## Fase 1: como ficou

- O navegador não executa mais as funções financeiras. O servidor valida sessão, plano e permissão e chama `srv_*` por `rpcServidor` (`lib/supabase/rpc-servidor.ts`).
- Quatro coisas separadas: cancelamento comercial (`vendas.status`), cancelamento fiscal (`fiscal_emissoes`), estorno do pagamento (`vendas_devolucoes`) e saída do dinheiro (`caixa_movimentacoes`, tipo `estorno_venda`).
- Cancelar não exige caixa aberto. Só a entrega do dinheiro exige, e a saída entra na sessão aberta naquele momento, ligada ao movimento original por `estorno_de_id`.
- Editar uma venda lança só a diferença (`ajuste_venda`) no caixa aberto.
- Sangria e suprimento usam chave de idempotência.
- Fechamento cego oculta os valores do caixa aberto e os totais por forma de pagamento no Início, nos relatórios e na IA (`lib/caixa/cego-pagamentos.ts`). A consulta de cada venda continua: quem somar venda por venda ainda chega a um valor aproximado.
- No banco, formas de pagamento e configuração PIX só podem ser gravadas pelo administrador da empresa. A tela de PIX grava pelo servidor.
- Teste manual: `docs/roteiro-teste-caixa-fase1.md`.
- Nada histórico é corrigido. `sql/caixa_divergencias_historicas.sql` lista os indícios, só leitura.

### Ordem de implantação

1. Migrations `20261219110000` (formas de pagamento), `20261219111000` (configuração PIX) e `20261219120000` (aditiva), nesta ordem. O código anterior continua funcionando com as três. Confira antes e depois com `sql/fase1_conferencia_migrations.sql`.
2. Publicação do código. Sem a `20261219120000`, o código novo não vende.
3. Migration `20261219130000` (fecha o acesso direto). Antes do passo 2, ela interrompe as vendas. Confirme também que o aplicativo mobile não chama funções nem grava tabelas direto no Supabase.

Situação em 19/12/2026: passo 1 aplicado no Supabase e registrado no histórico. Passos 2 e 3 aguardam autorização.

### Cobranças PIX na `20261219130000`

- A migration retira de usuários comuns a gravação direta em `cobrancas_pix`. Sem isso, qualquer usuário da empresa pode marcar uma cobrança como paga.
- Emissão, confirmação manual, webhook C6, consulta e reconciliação gravam com o cliente do servidor (`createAdminClient`), que não perde acesso. O vínculo com a venda é feito por função `SECURITY DEFINER`.
- A leitura pelas telas continua pela RLS.
- Testado em banco local com a migration aplicada: gerar, confirmar, marcar como paga e vincular funcionam pelo servidor; usuário comum lê, mas não grava. As chamadas reais ao provedor não foram testadas.

## Fase 2: como ficou

- Tabelas `terminais`, `terminais_acessos` (um registro por login) e `terminais_eventos` (histórico), por empresa. O navegador não lê nem grava nelas.
- O computador é reconhecido pelo `dispositivoId` que o Connector já informa em `/health`. Sem Connector, por um identificador guardado no navegador. O Connector e o motor TEF não mudaram.
- A credencial é um cookie `httpOnly`, assinado no servidor e válido só para a empresa. Desativar ou substituir muda a versão e invalida a anterior.
- O primeiro computador com Connector vira terminal sozinho ao abrir PDV, Caixa ou a tela de Terminais. Depois disso, o computador de quem tem `configuracoes.editar_empresa` também entra ativo; os demais ficam pendentes. Sem resposta do Connector, nenhum computador é cadastrado sozinho: o já conhecido é reconhecido e a tela procura o Connector de novo em 5, 15, 30 e 60 segundos. Computador que não terá o Connector é cadastrado pelo administrador em Configurações > Terminais, "Cadastrar sem Connector". Se instalar o Connector depois, ele ganha outro terminal; use "Substituir computador" para unir os dois.
- O mesmo computador volta sempre ao mesmo terminal. Em outra empresa, tem outro terminal.
- Login: a chave é o `session_id` do token e o horário vem de `amr`. Atualizar a página ou renovar o token só muda o último acesso, atualizado a cada tela aberta e a cada 10 minutos.
- `caixas.terminal_id` guarda onde o caixa foi aberto. Continua um caixa aberto por empresa: sessão por terminal é da Fase 3.
- Terminal com caixa aberto não é desativado. Caixa aberto sem terminal identificado bloqueia a desativação de qualquer terminal ativo.
- Substituir: o computador novo assume nome, número, caixa e histórico do terminal, inclusive com caixa aberto.
- Nesta fase, terminal pendente ou desativado não impede vender nem abrir caixa. Só deixa o caixa sem terminal.
- Gestão em Configurações > Terminais. Ver exige `configuracoes.acessar`; alterar, `configuracoes.editar_empresa`.
- Não consome licença nem tem limite. Há no máximo 20 pedidos pendentes por empresa.
- Limites: o servidor não verifica o identificador, que vem do navegador. Serve para identificar, não para autorizar cobrança; isso segue no pareamento do TEF. Computadores clonados com o Connector instalado têm o mesmo identificador.

Implantação: a migration `20261220100000` exige a `20261219120000`, independe da `20261219130000` e pode vir antes ou depois do código. Sem ela, a tela avisa que o recurso não está disponível e o resto funciona como antes.

## Fase 3: como ficou

- Opção por empresa em Configurações > Caixa, "Um caixa por terminal", desligada por padrão. Desligada, nada muda: um caixa por empresa, usado por todos. Só muda com todos os caixas fechados e exige `configuracoes.editar_empresa`.
- Ligada: um caixa aberto por terminal, só de quem o abriu. Venda, recebimento de fiado, devolução, edição e gaveta entram no caixa do terminal e do operador que fazem a operação. Abrir exige terminal ativo.
- O servidor informa o terminal ao banco no cabeçalho `x-ultrapdv-terminal`, lido da credencial assinada (`lib/terminais/cabecalho.ts`). O banco confere empresa, login, chave e prazo. Só as funções `srv_*` leem o cabeçalho.
- A escolha do caixa fica em `caixa_travar_aberto_interno`. Funções novas que lançam no caixa devem usá-la.
- Intervenção: o administrador informa o motivo e, por 30 minutos, pode fazer sangria, suprimento e fechar o caixa de outra pessoa. Não permite vender nele. Reabrir caixa alheio registra a intervenção com o motivo da reabertura. Fica em `caixa_eventos`.
- Reabertura: o último caixa do terminal, sem outro aberto nele. Caixa de um modo não reabre no outro.
- Pendências que impedem fechar, só com a opção ligada: PIX recebido sem venda ou ainda no prazo, criado naquele caixa (`cobrancas_pix.caixa_id`), e TEF em andamento ou sem confirmação no Connector do terminal. O administrador pode fechar com justificativa; a transação não é alterada.
- PIX Local aguardando confirmação manual não impede o fechamento, porque não tem prazo nem confirmação do banco. O banco exige a prova assinada com o TEF livre.
- O estado do TEF vem da prova assinada pelo Connector, levada pelo navegador (seção "Prova assinada do terminal"). Sem ela, só o administrador fecha, com justificativa.

Implantação: a migration `20261221100000` exige a `20261219120000` e a `20261220100000` e independe da `20261219130000`. Pode vir antes ou depois do código. Só ligue a opção com o código novo publicado: o anterior não encontra o caixa por terminal e não vende.

### Validação em 20/12/2026

Opção desligada em todas as empresas. Com ela desligada, as funções `rpc_*` usadas pelo site publicado fazem o ciclo completo (abrir, vender, sangria, gaveta, fechar, reabrir) como antes, em banco local com as mesmas funções. Com ela ligada, o site publicado recusa abrir e vender; nada é gravado.

Credencial do terminal antes da prova assinada (os dois itens em negrito são resolvidos pela `20261222100000`):

- Cookie alterado (terminal, versão, empresa ou assinatura) é recusado. Outra empresa não acessa nada com a credencial ou o identificador alheio.
- Credencial copiada, com outro operador: não vende, não movimenta, não abre gaveta e não fecha o caixa de quem o abriu.
- **Credencial copiada, com o login do mesmo operador: funciona em outro computador.** O cookie não prova qual é o computador.
- **O identificador do computador basta para receber a credencial dele.** `POST /api/terminais/identificar` não o verifica, e qualquer usuário da empresa pode lê-lo em `tef_motor_terminais`. Com ele, outro usuário da empresa se passa por um terminal livre, abre caixa nele em nome próprio e o ocupa.
- Desativar ou substituir o terminal invalida a credencial copiada, mas, se ele continuar ativo, o identificador a emite de novo.

PIX: enquanto a `20261219130000` não for aplicada, um usuário da empresa pode alterar `cobrancas_pix` direto e tirar a pendência do caixa antes de fechar. Com ela, o banco recusa.

## Prova assinada do terminal

Implementada em 20/12/2026. Migration `20261222100000` aplicada no Supabase em 20/12/2026 e validada no localhost no modo tradicional, com a opção desligada. Código sem commit nem deploy; Connector novo não gerado.

Até parear, o caixa tradicional abre sem terminal gravado: só a prova identifica o computador.

Como funciona:

1. O administrador pareia o computador uma vez em Configurações > Terminais. O motor cria uma chave que não sai do computador: no chip TPM ou, sem ele, no Windows.
2. O servidor cria um desafio de uso único, válido por 60 segundos, preso a empresa, usuário, login, terminal, operação, caixa e endereço do site.
3. O navegador leva o desafio ao Connector em `POST /tef/csharp` e devolve a assinatura. Ele não escolhe nada.
4. O servidor confere a assinatura (`lib/terminais/prova.ts`); o banco consome o desafio e emite a credencial do login.

Regras:

- Credencial: 15 minutos com a opção ligada, renovada em segundo plano; 12 horas no modo tradicional. Vender usa só a credencial. Abrir, movimentar, fechar e reabrir exigem uma prova própria, aceita há no máximo 60 segundos e usada uma vez.
- Cópia: cada prova revela um segredo que só vale uma vez e grava o próximo. Se duas cópias usam a mesma identidade, a segunda a aparecer bloqueia o terminal. Só um novo pareamento libera.
- Desativar, substituir ou parear de novo invalida a chave, as credenciais e os desafios anteriores. Reativar exige parear.
- TEF: a prova assina motor ocupado, executando, aguardando confirmação, aguardando decisão, resultado desconhecido, operação administrativa, outros estados e pagamento sem venda, em homologação e produção. Só tudo zerado permite fechar. Estado desconhecido ou ilegível bloqueia.
- O Connector só assina para endereços escritos na lista de origens. A origem assinada também é conferida no servidor.
- Connector antigo: continua imprimindo e vendendo no modo tradicional. Para parear, a tela pede a atualização.
- Códigos do banco: `UP001` pede a prova; `UP002` é pendência de PIX ou TEF.

Limitações:

- Sem TPM, a chave fica no Windows, marcada como não exportável. Quem tiver acesso de administrador ao perfil ou uma imagem do disco pode copiá-la. A cópia só é percebida quando os dois computadores se identificam; até lá, a cópia funciona.
- O tipo de proteção é informado pelo motor, sem atestado do fabricante do TPM.
- Um programa com controle do computador pareado pode pedir assinaturas ao próprio Connector, mentir a origem ou se passar por ele. A prova diz qual é o computador, não que ele está livre de vírus.
- Cookies do login e do terminal roubados juntos permitem vender em outro lugar por até 15 minutos. Não abrem, movimentam nem fecham caixa.
- A chave é do usuário do Windows que pareou. Outro usuário do Windows, formatação, restauração de backup de `%ProgramData%\UltraPDV` ou limpeza do TPM exigem parear de novo.
- PIX: a alteração direta de `cobrancas_pix` continua possível até a `20261219130000`.

Implantação, com autorização em cada passo:

1. Migration `20261222100000` (exige a `20261221100000`). Não afeta o site publicado com a opção desligada. Com o código novo e sem ela, tudo segue no modo tradicional.
2. Código.
3. Connector novo, com versão nova em `version.json`, `package.json` e nos dois `.csproj`.
4. Parear os computadores e só então ligar a opção. O banco recusa ligar sem nenhum computador pareado.

PayGo: cobrança, confirmação, cancelamento, desfazimento, recuperação e comprovantes não mudaram, nem a PGWebLib. O executável do motor muda, então refaça a validação básica da homologação antes de distribuir.

## Venda assinada pelo computador

Autorizada e implementada em 20/12/2026, testada em banco local. A migration `20261223100000_venda_assinada_pelo_computador.sql` foi aplicada em 20/12/2026, com a opção desligada. O Connector novo não foi gerado e o código não foi publicado.

Um login copiado (cookie roubado) deixa de bastar para vender:

- Ao abrir, o Connector cria uma chave temporária só em memória (`print-agent/src/operacao-assinada.mjs`). O resumo dela é reconhecido pela chave do computador pareado na identificação (`identificar:<resumo>`). O motor TEF não mudou nesta etapa.
- Cada operação leva uma assinatura sobre todos os dados enviados, o alvo, o login, a empresa, o endereço do site, o horário (2 minutos) e um número de uso único (`lib/terminais/operacao.ts`). O servidor confere a assinatura (`autorizarOperacao`); o banco confere o computador e recusa a repetição (`UP003`).
- Operações: venda, edição, NF-e que cria venda, recebimento e estorno de fiado, cancelamento de venda e de itens, devolução.
- Vale quando a empresa liga "Vender só em computadores pareados" (desligada por padrão) ou "Um caixa por terminal". Desligadas, nada é assinado.
- Rota do Mobile: aceita o próprio login do aplicativo e recusa login já usado no site. O aplicativo não mudou.
- Antes de cobrar no TEF ou no PIX, o PDV confirma que o computador pode registrar a venda.
- Parear um computador e desligar uma das duas opções pedem a senha de quem está logado.
- Com a proteção ligada, o navegador não grava direto em `vendas`, `vendas_itens` e `vendas_pagamentos`.

Medido localmente: assinar no Connector, mediana 6,9 ms e p95 16,3 ms; conferir no servidor, 0,2 ms; no banco, cerca de 0,6 ms a mais por venda.

Não resolve:

- Programa malicioso no próprio computador pareado, que pode pedir assinaturas ao Connector.
- Com a proteção ligada e o Connector fechado, o computador não vende.
- Abrir e fechar caixa, sangria e suprimento não são assinados no modo tradicional. Mudar só o cliente ou a observação de uma venda também não.
- `cobrancas_pix` e as demais gravações diretas continuam dependendo da `20261219130000`.
- A troca de senha por quem roubou a sessão depende da opção "Secure password change" do Supabase Auth.

Ordem para ligar: publicar o código, aplicar a `20261219130000`, gerar e instalar o Connector novo, parear todos os computadores e só então ligar a opção.

## Regras para as próximas fases

Operador e acesso:

- O usuário autenticado é o operador. Sem login adicional, PIN ou troca rápida.
- Registrar login, último acesso e logout explícito. Atualizar a página ou renovar o token não é novo login.
- Abertura e fechamento do caixa têm horários próprios.
- A sessão pertence a empresa, terminal e operador. Só o operador responsável opera nela, conforme suas permissões; o administrador autorizado intervém com auditoria.
- Outro funcionário entra com as próprias credenciais e abre a própria sessão depois do encerramento da anterior naquele terminal.
- Sair sem fechar preserva a sessão para ser retomada.

Terminais:

- Todo terminal tem identificação persistente pelo Connector e credencial segura, inclusive em empresa com um só computador.
- O vínculo do primeiro terminal é simplificado.
- Computador sem Connector depende de autorização administrativa.
- Vincular de novo reutiliza o mesmo terminal, sem duplicar registro.
- No máximo uma sessão aberta por terminal.

TEF e PIX:

- Transação financeira pendente bloqueia o fechamento.
- Com o Connector indisponível, o administrador autorizado pode fechar excepcionalmente, com justificativa e auditoria. A transação desconhecida continua desconhecida.
- Recuperação e reconciliação são preservadas. O motor TEF não muda.

Resumo de caixas:

- Individual e consolidado, conferência parcial, fechamento cego, filtros, impressão e reimpressão.
- Exibe operador, terminal, login, abertura e fechamento.
- Produtos, estoque, clientes, financeiro e numerações continuam compartilhados pela empresa.

Fora do escopo: filiais, grupos empresariais, planos e licenciamento.
