# Múltiplos caixas

Plano aprovado em 19/12/2026. Cada fase só começa com autorização.

| Fase | Escopo | Situação |
|---|---|---|
| 1 | Segurança e integridade financeira | Concluída. Migrations aplicadas, inclusive a `20261219130000`; código publicado (`6cb02cc`) |
| 2 | Terminais e identificação pelo Connector | Concluída. Migration `20261220100000` aplicada; código publicado; dois computadores pareados com TPM em produção |
| 3 | Sessão de caixa por terminal e operador | Concluída e validada em produção em 20/12/2026 com dois computadores e dois operadores ao mesmo tempo. Opção ligada de novo na empresa de testes em 20/12/2026, 22:23 |
| 4 | Conferência, resumo, filtros e impressão | Concluída. Publicada (`1b6f678`, permissões em `6aca47a`); migration `20261225100000` aplicada; testes funcionais aprovados em 20/12/2026 |
| 5 | Testes simultâneos e implantação gradual | 5.1 publicada e validada. 5.2 e 5.3 publicadas em 21/12/2026, com as migrations aplicadas; faltam os testes físicos (5.4 a 5.6) |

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

Situação em 20/12/2026: os três passos foram concluídos. O código foi publicado (`6cb02cc`) e a `20261219130000` foi aplicada e validada.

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
- Caixa de outro operador: o administrador só vê, imprime e, em último caso, faz o encerramento administrativo (seção "Etapa 5.1"). A intervenção de 30 minutos foi retirada.
- Reabertura: o último caixa do terminal, sem outro aberto nele. Caixa de um modo não reabre no outro.
- Pendências que impedem fechar, só com a opção ligada: PIX recebido sem venda ou ainda no prazo, criado naquele caixa (`cobrancas_pix.caixa_id`), e TEF em andamento ou sem confirmação no Connector do terminal. O administrador pode fechar o **próprio** caixa com justificativa; a transação não é alterada.
- PIX Local aguardando confirmação manual não impede o fechamento pelo dono, porque não tem prazo nem confirmação do banco. No encerramento administrativo impede. O banco exige a prova assinada com o TEF livre.
- O estado do TEF vem da prova assinada pelo Connector, levada pelo navegador (seção "Prova assinada do terminal"). Sem ela, só o administrador fecha, e só o próprio caixa, com justificativa.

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

## Fase 4: como ficou

Implementada em 20/12/2026. Não tem migration nem altera permissões, Connector, motor TEF, PayGo, motor fiscal ou Mobile.

- **Histórico** (aba "Histórico", antes "Caixas Anteriores"): filtros por período (padrão hoje, até 31 dias, pela data de abertura), terminal, operador e situação (aberto, fechado, com divergência, reaberto). Caixas abertos aparecem qualquer que seja o período. Os filtros ficam na URL e são validados no servidor (`lerFiltrosHistoricoCaixa`, `lib/caixa/historico.ts`); a consulta é sempre da empresa da sessão. Até 200 caixas por consulta; acima disso a tela pede um período menor.
- **Resumo do caixa** (gaveta lateral): operador, terminal, abertura e fechamento; vendas em dinheiro, PIX, crédito, débito, outros e fiado; recebimentos de fiado; saldo inicial, suprimentos, sangrias, devoluções, esperado, contado e divergência; conferência por meio; movimentos e a linha do tempo.
- **Linha do tempo**: abertura, cada fechamento, reaberturas, encerramentos administrativos e fechamentos com justificativa (`caixa_eventos`), com motivo. Intervenções antigas, se houver, continuam aparecendo.
- **Consolidado** (aba "Consolidado"): só com `configuracoes.editar_empresa`; quem não tem cai no Histórico. Totais do período, soma por terminal e por operador, caixas com divergência.
- **Visibilidade**: ver "Permissões por operador".
- **Fechamento cego**: caixa aberto com o cego ligado continua sem o esperado e sem os totais por meio para quem não é administrador, na tela e na impressão. Caixa fechado mostra tudo. O consolidado com caixa aberto oculto mostra "—" no total em vez de somar pela metade.
- **Fiado**: a venda no fiado não entra no livro do caixa e a venda não guarda o caixa. O fiado de cada caixa é calculado pelas vendas finalizadas no período do caixa (no modo por terminal, do operador que abriu o caixa), pelo código gravado no pagamento (`forma_pagamento_codigo = 'FIADO'`). Fica em `lib/caixa/fiado-periodo.ts`, fora do `carregar.ts`: os totais do livro continuam sem ler `vendas_pagamentos`. No modo tradicional o valor é exato; por terminal, se o mesmo operador tiver dois caixas abertos ao mesmo tempo, vai para o aberto há menos tempo.
- **Impressão**: 58 mm e 80 mm usam um layout próprio, sem a tabela larga de movimentos (`linhasRelatorioCaixaTermica`), com linhas para assinatura do operador e do conferente. A4 mantém o relatório completo. Consolidado em `GET /api/impressao/caixa/consolidado`, com sessão, empresa ativa, `caixa.acessar` e `configuracoes.editar_empresa` antes da consulta. A tela permite escolher o papel.
- **PDF simples**: acentos e o espaço do valor em reais saíam como "?" (ex.: "R$?50,00"). `textoDesenhadoNoPdf` agora troca o acento pela letra e o espaço especial por espaço comum. Vale para todos os PDFs simples.
- **PDV**: selo com o operador logado em qualquer tamanho de tela; com caixa aberto, o número do caixa e, no modo por terminal, o terminal.

Testes: `lib/caixa/historico.test.ts` (filtros, visibilidade, fiado, resumo, divergência, consolidado, linha do tempo, impressão térmica e consolidada, proteções das rotas). Não foi feita verificação visual no navegador nem build de produção.

## Permissões por operador

Revisão de 20/12/2026. Código publicado em `6aca47a` e migration `20261225100000_caixa_leitura_por_operador.sql` aplicada no Supabase em seguida, no mesmo dia. Conferido em uso com o modo independente ligado; testes funcionais aprovados no mesmo dia.

"Administrador" aqui é quem tem `configuracoes.editar_empresa`: perfil administrador, gerente por padrão, ou permissão personalizada.

| | Modo tradicional | Modo independente |
|---|---|---|
| Quem não é administrador vê | O caixa compartilhado e os próprios caixas por terminal | Só os caixas que abriu, inclusive os antigos do modo tradicional |
| Sangria, suprimento, fechar, reabrir | No caixa compartilhado, conforme as permissões do Caixa | Só no próprio caixa e no próprio terminal |
| Administrador | Vê todos | Vê, fiscaliza e imprime todos. No de outro operador, só o encerramento administrativo |

- **Sistema**: `caixaVisivelParaUsuario` (`lib/caixa/historico.ts`) vale no histórico, na lista de anteriores do painel, em `carregarDetalheCaixa` (resumo e impressão) e na consulta do assistente (`lib/caixa/visibilidade-servidor.ts`).
- **Banco**: a RLS de `caixas`, movimentos, fechamentos, meios, reaberturas e eventos segue a mesma regra. `srv_intervir_caixa` exige administrador e só serve ao próprio caixa.
- O aviso de caixa aberto em dia anterior e o fechamento cego procuram caixas com o cliente do servidor, porque precisam considerar os de todos os operadores.
- O contador tem `caixa.acessar`, mas não é administrador: no modo independente não vê caixas de operadores.
- Relatórios de vendas e a fila de devoluções pendentes continuam sendo da empresa, conforme as permissões próprias.

### Decisão: administrador não movimenta caixa de outro operador

Decidido em 20/12/2026. No modo independente, o administrador pode ver, fiscalizar e imprimir relatórios de todos os caixas, mas não interfere nas movimentações financeiras de outro operador. O modo tradicional não muda: o caixa é compartilhado.

Cumprida pela etapa 5.1, abaixo. Até 20/12/2026 nenhuma intervenção foi registrada nem houve movimento de terceiro em caixa independente.

Caminho indireto que continua: quem administra usuários pode redefinir a senha do operador e entrar como ele. A etapa 5.2 recusa a redefinição com o caixa independente aberto e registra as demais. O caixa ainda exige o computador pareado em que foi aberto.

Não são interferência no caixa alheio: cancelar, editar ou estornar venda e registrar devolução (o dinheiro sai do caixa de quem faz a operação); substituir o computador de um terminal; o fechamento com justificativa do próprio caixa.

### Etapa 5.1: encerramento administrativo

Implementada em 20/12/2026. Publicada em 20/12/2026: migration `20261226100000` aplicada antes do código. Validada na tela com senha e Connector reais em 20/12/2026: caixas 17 e 18 do Terminal 3.

- Só fecha o caixa independente aberto por outro operador. Não vende, não faz sangria nem suprimento e não reabre. Quem reabre é o operador que abriu, se tiver a permissão.
- Exige `configuracoes.editar_empresa` e `caixa.fechar`, a senha de quem encerra e motivo de 8 a 500 caracteres. A senha é conferida no servidor e nunca vai ao banco.
- Exige o computador pareado em que o caixa foi aberto, com prova assinada nova (finalidade `fechar`) e TEF livre. TEF pendente, em uso ou ilegível impede.
- PIX do caixa sem desfecho impede, mesmo vencido, e também o PIX Local aguardando confirmação. A tela consulta o provedor antes; a consulta não cria nem cancela cobrança.
- Computador substituído ou pareado de novo depois da abertura impede: as transações do computador anterior não aparecem na prova do novo.
- Não há janela de tempo. A dispensa de ser o dono existe só dentro da transação do encerramento (`caixa_em_encerramento_interno`).
- O fechamento é o de sempre (`rpc_confirmar_fechamento_caixa`): não altera movimentos, e o operador original continua no caixa. O registro fica em `caixa_eventos`, tipo `encerramento_administrativo`, com motivo e o retrato em `detalhes`: administrador, operador, terminal, abertura, encerramento, esperado, contado, divergência e meios. Aparece no histórico e na impressão térmica.
- Com fechamento cego e o caixa reaberto, o retrato fica oculto para quem não é administrador.
- Conta como administrador quem tem `editar_empresa`, o que inclui o gerente no perfil padrão.

Consequências: sem o Connector ou com o computador perdido, o encerramento administrativo não é possível, e o caixa segue aberto até o operador fechar. O administrador que não consegue identificar o próprio computador perde a saída que usava a intervenção.

Implantação: aplicar primeiro a migration e publicar o código em seguida. Com a migration e o código antigo, os botões de intervenção passam a mostrar recusa. Com o código novo e sem a migration, o encerramento avisa que não está disponível, mas o banco ainda aceitaria a intervenção.

## Fase 5: situação

Roteiros, liberação, reversão e manual: `docs/fase5-piloto-e-liberacao.md`. Auditoria do piloto, só leitura: `sql/fase5_auditoria_piloto.sql`.

| Etapa | Situação em 21/12/2026 |
|---|---|
| 5.1 Encerramento administrativo | Publicada e validada na tela |
| 5.2 Segurança dos usuários | Implementada e testada em banco local. Migration `20261227100000` aplicada em 21/12/2026; falta conferir a tela |
| 5.3 Concorrência e segurança | Testada em banco local. Dois defeitos corrigidos na migration `20261228100000`, aplicada em 21/12/2026 |
| 5.4 Connector e PayGo | Auditados; testes automáticos executados. Instalação limpa e PinPads: falta fazer |
| 5.5 Piloto | Roteiro pronto; não executado |
| 5.6 Liberação comercial | Critérios e manual prontos; critérios não atendidos |

### 5.2: segurança dos usuários

- Desativar ou remover quem tem caixa aberto é recusado no banco, nos dois modos, com o número do caixa e o terminal.
- Redefinir a senha de quem tem caixa independente aberto é recusado. No modo tradicional é permitido.
- A redefinição exige a senha de quem administra, conferida no servidor. Só administrador redefine a senha de outro administrador, e só quem administra todas as empresas do usuário.
- A redefinição encerra os logins anteriores: as sessões são apagadas e o banco recusa os tokens ainda válidos.
- `usuarios_eventos` guarda responsável, usuário afetado, data e hora. Nunca guarda senha.
- Abrir caixa é recusado durante uma redefinição em andamento, para as duas ações não se cruzarem.

### 5.3: o que os testes trouxeram

Simulação em banco local: 10 conexões, três terminais na mesma empresa e dois operadores de outra em modo tradicional, cada envio repetido. Não passou por navegador, provedor PIX, Geranet nem PinPad.

- **Corrigido:** o reenvio atrasado de uma venda já editada lançava outra entrada no livro do caixa. Existia em produção até 21/12/2026; a consulta não achou venda afetada.
- **Corrigido:** cancelar uma venda fiada e receber do mesmo cliente ao mesmo tempo podia travar uma das duas operações. A recusada não gravava nada.
- A `20261219130000` já está aplicada. Exige a `20261219120000` e o código com `srv_*`, ambos em produção. Desfazê-la reabriria a gravação direta pelo navegador.

### 5.4: pendência do Connector

Com o computador muito carregado, o Windows pode recusar a troca do arquivo de identidade do terminal enquanto outro processo o lê (`IdentidadeComputador.Gravar`). O teste `ProvasSimultaneasNaoPerdemElos` falha às vezes por isso. A identificação falha e pode ser repetida; não há cobrança envolvida. A causa foi comprovada em 21/12/2026 e o mesmo padrão existe nos journals (`docs/arquitetura-tef-nuvem.md`, seção 8). A correção muda o motor, exige Connector novo e nova validação da homologação, por isso não foi feita.

### Mobile

Sem alteração. A venda não entra em caixa nenhum, nos dois modos. O recebimento de fiado entra no caixa compartilhado no modo tradicional e é recusado no independente, porque o aplicativo não tem terminal (pela leitura do código; falta testar).

## Validação em produção da Fase 3

Em 20/12/2026, na empresa de testes, com dados de teste:

- Terminal 1 e Terminal 3 pareados com TPM. O Terminal 2 é um cadastro antigo, pendente e sem Connector; pode ser desativado.
- Com "Um caixa por terminal" ligada, cada operador abriu o próprio caixa ao mesmo tempo: nº 12 (Terminal 3, operador com perfil vendedor e permissões de caixa) e nº 13 (Terminal 1, administrador). Sangria de R$ 30,00 no nº 12 e suprimento de R$ 20,00 no nº 13.
- Fechamentos sem divergência: nº 12 com R$ 50,00 e nº 13 com R$ 70,00 esperados e contados. Cada lançamento ficou no próprio caixa, do próprio operador; nenhuma venda, PIX ou TEF entrou neles.
- Abrir, movimentar e fechar tiveram prova assinada aceita, do terminal certo, com TEF livre, usada uma vez.
- Depois do teste a opção foi desligada. O banco recusou desligá-la enquanto havia caixa aberto.

Correções que o teste trouxe:

- Quem não é administrador não conseguia fechar com o fechamento cego desligado ("Não foi possível iniciar a conferência"). A trava do esperado passou a valer só com o cego ligado (`conferenciaBloqueadaParaUsuario`, `lib/caixa/conferencia.ts`). Publicado em `39d905d`. O defeito existia desde agosto de 2026 e não vinha dos múltiplos caixas.
- O motor TEF do Connector dependia do .NET 8 instalado no computador, e o pareamento falhava sem ele. O Connector 1.3.65 leva o motor com o .NET embutido (`print-agent/installer/build.ps1`, `empacotar-app.mjs --testar-motor`). Foi instalado no Terminal 3; o instalador não foi publicado.

Pendências que ficaram: publicar o instalador 1.3.65 depois de refazer a validação básica da homologação PayGo com o motor novo; 9 cobranças PIX de teste de setembro e outubro, vencidas e ainda "pendente", sem caixa, que não bloqueiam nada.

## Prova assinada do terminal

Implementada em 20/12/2026. Migration `20261222100000` aplicada no Supabase em 20/12/2026 e validada no localhost no modo tradicional, com a opção desligada. Código publicado em 20/12/2026 (`ea05437`). Connector 1.3.64 gerado e instalado; 1.3.65 gerado (ver "Validação em produção da Fase 3").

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

Autorizada e implementada em 20/12/2026, testada em banco local. A migration `20261223100000_venda_assinada_pelo_computador.sql` foi aplicada em 20/12/2026, com a opção desligada. Código publicado em 20/12/2026 (`ea05437`). A opção "Vender só em computadores pareados" continua desligada em produção.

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
- A sessão pertence a empresa, terminal e operador. Só o operador responsável opera nela, conforme suas permissões. O administrador vê, fiscaliza e imprime, mas não movimenta (decisão de 20/12/2026; substitui a intervenção com auditoria).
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
- Com o Connector indisponível, o administrador autorizado pode fechar excepcionalmente, com justificativa e auditoria. Em caixa de outro operador, depende da decisão pendente de 20/12/2026. A transação desconhecida continua desconhecida.
- Recuperação e reconciliação são preservadas. O motor TEF não muda.

Resumo de caixas:

- Individual e consolidado, conferência parcial, fechamento cego, filtros, impressão e reimpressão.
- Exibe operador, terminal, login, abertura e fechamento.
- Produtos, estoque, clientes, financeiro e numerações continuam compartilhados pela empresa.

Fora do escopo: filiais, grupos empresariais, planos e licenciamento.
