# Múltiplos caixas: piloto e liberação comercial

Escrito em 20/12/2026 (etapas 5.4 a 5.6). O plano geral está em `docs/plano-multiplos-caixas.md`.

Nenhum teste físico deste documento foi executado. Preencha a coluna "Resultado" só com o que foi feito de verdade.

## 1. Antes do piloto

1. Migrations `20261227100000` e `20261228100000` aplicadas e código publicado em 21/12/2026 (seção 7).
2. Terminal 1 e Terminal 3 com o Connector 1.3.65, porta 18181, pareados.
3. Rafael (administrador) no Terminal 1 e Lucas no Terminal 3, cada um com o próprio login e a própria janela do Windows.
4. "Um caixa por terminal" ligada; todos os caixas fechados antes de ligar.
5. NFC-e: a empresa emite automaticamente. Confirme o ambiente fiscal em **homologação** antes de vender. Se não estiver, pare. Em 20/12/2026 estava.
6. Produto de teste de R$ 10,00 com estoque 100 e um cliente com limite de fiado.
7. Anote o último número de venda e rode `sql/fase5_auditoria_piloto.sql` (só leitura). Todas as linhas de verificação devem dar 0.

### Situação conferida em 21/12/2026 (só leitura)

| Item | Situação |
|---|---|
| Caixas abertos | Nenhum |
| Terminais 1 e 3 | Ativos e pareados com TPM |
| Terminal 2 | Pendente, sem Connector; não atrapalha |
| Ambiente fiscal | Homologação, com NFC-e automática ligada: cada venda do roteiro emite uma NFC-e **de teste** |
| "Um caixa por terminal" | Ligada; fechamento cego desligado |
| Produto | "TESTE FASE 1 CAIXA", R$ 10,00, estoque 100 |
| Rafael | Administrador |
| Lucas | Vende, usa fiado, abre, movimenta e fecha. **Não cancela** venda nem recebe fiado: o roteiro já considera isso |
| Último número de venda | 177 |

## 2. Roteiro físico (Terminais 1 e 3)

Pare se um resultado for diferente e anote passo, hora, terminal e número da venda. "Juntos" quer dizer clicar ao mesmo tempo nos dois computadores.

| # | Faça | Esperado | Resultado |
|---|---|---|---|
| 1 | Rafael abre no T1 com R$ 100; Lucas abre no T3 com R$ 50 | Dois caixas, números diferentes, cada um no próprio terminal | |
| 2 | Juntos: venda de 1 unidade em dinheiro, cinco vezes seguidas | 10 vendas, números sem repetição nem salto; estoque 90 | |
| 3 | Lucas vende 3 unidades recebendo R$ 50 | Troco de R$ 20; só R$ 30 entram no caixa do T3 | |
| 4 | Juntos: PIX no T1 e cartão manual no T3 | Cada um só no próprio caixa; dinheiro não muda | |
| 5 | Rafael vende com dinheiro + cartão; Lucas vende fiado | Só a parte em dinheiro entra no T1; o fiado não entra no T3 | |
| 6 | Juntos: suprimento de R$ 20 no T1 e sangria de R$ 10 no T3, com clique duplo | Um movimento em cada | |
| 7 | Rafael recebe R$ 5 do fiado vendido por Lucas | Entra no T1, de quem recebeu | |
| 8 | Lucas tenta cancelar uma venda em dinheiro dele; depois Rafael a cancela no T1 e devolve o dinheiro | Lucas é recusado. A saída fica no T1, de quem devolveu; estoque volta | |
| 9 | Rafael abre o caixa do Lucas pelo histórico | Vê e imprime; não movimenta | |
| 10 | Rafael tenta desativar Lucas e redefinir a senha dele | Recusado, dizendo o número do caixa e o terminal | |
| 11 | Desligue a internet do T3 no meio de uma venda, ligue e clique de novo | Uma só venda | |
| 12 | Feche o navegador do T3 à força e entre de novo | O caixa continua aberto e pode ser retomado | |
| 13 | Saia do Connector no T3 e tente vender e fechar | Venda e fechamento recusados; ao abrir de novo, funciona. O T1 não para | |
| 14 | Lucas entra no T1 e tenta usar o próprio caixa | Recusado: o caixa é do T3 | |
| 15 | Lucas fecha o T3 contando o dinheiro real | Diferença 0,00 ou explicada no papel | |
| 16 | Lucas abre de novo no T3 e sai sem fechar; Rafael faz o encerramento administrativo no T3 | Pede senha, motivo e computador certo; fica no histórico | |
| 17 | Rafael fecha o T1 e imprime o consolidado | Soma dos caixas igual ao consolidado | |
| 18 | Com os caixas fechados, Rafael redefine a senha do Lucas, que estava com o site aberto | A janela antiga do Lucas cai no login; a senha nova entra | |
| 19 | Desligue "Um caixa por terminal" e repita uma venda | Modo tradicional como antes. Ligue de novo ao terminar | |
| 20 | Rode a auditoria | Todas as verificações em 0 | |

## 3. TEF PayGo com dois PinPads

### Limites encontrados

- **O TEF não funciona pelo site publicado.** Quem chama o Connector é o servidor, em `127.0.0.1`, e na Vercel esse endereço não é o caixa (`docs/tef-comunicacao-vercel-connector.md`; solução proposta em `docs/arquitetura-tef-nuvem.md`). Só funciona com o UltraPDV rodando no próprio computador do PinPad. Abrir de um segundo computador o UltraPDV que roda no primeiro cobraria no PinPad **errado**. Impede o TEF comercial em vários caixas até a mudança de `docs/plano-tef-nuvem.md`.
- **O ponto de homologação é um só por empresa** (`tef_configuracoes.ponto_homologacao`) e é enviado sozinho na instalação (`app/api/pdv/tef/motor/route.ts`). O segundo computador receberia o ponto do primeiro. Antes de instalar o segundo, troque o ponto na configuração pelo código próprio dele. O motor só usa esse código na instalação. Em produção o ponto é digitado em cada computador.
- Cancelar ou recuperar pelo histórico depende do journal do computador que cobrou. Faça no mesmo terminal da venda.
- A prova do terminal lê os journals em outro processo. Se coincidir com a gravação de uma cobrança, o Windows pode recusar a gravação: a operação fica para recuperação e bloqueia nova cobrança **naquele** computador. Não foi observado em venda; o mesmo tipo de falha apareceu em teste automático com a máquina sobrecarregada (gravação da identidade do terminal). Causa e correção em `docs/arquitetura-tef-nuvem.md`, seção 8.

### O que a documentação da PayGo diz

Consultada em 20/12/2026.

- Reativar ou ativar o ponto em outra máquina exige liberação do time da PayGo ([liberação do ponto de captura](https://paygodev.readme.io/docs/libera%C3%A7%C3%A3o-do-ponto-de-captura-pdc)).
- Transação pendente pode bloquear **o ponto de captura** até ser resolvida ([confirmação](https://paygodev.readme.io/docs/8-confirma%C3%A7%C3%A3o-de-transa%C3%A7%C3%A3o.md)).
- A biblioteca não pode ser usada por vários processos ou threads ao mesmo tempo ([fluxo operacional](https://paygodev.readme.io/docs/fluxo-operacional)).
- A confirmação usa requisição, referência local, referência externa (NSU), estabelecimento e provedor; o cancelamento usa data, hora, NSU, valor e autorização originais ([funções](https://paygodev.readme.io/docs/6-fun%C3%A7%C3%B5es-da-biblioteca.md)).

Não encontramos texto dizendo se cada computador precisa de ponto próprio. Pelas regras acima, trabalhamos com **um ponto por computador**. Pergunte à PayGo, por escrito:

1. Cada PDV do mesmo CNPJ precisa de um ponto próprio? Quantos estão liberados para nós?
2. O que acontece com o primeiro computador se o mesmo ponto for instalado em outro?
3. A pendência é por ponto ou por estabelecimento?
4. A homologação exige roteiro com dois terminais? O Connector 1.3.65, com o mesmo fluxo e o motor recompilado, precisa de nova validação?

### Como o UltraPDV separa os computadores

| Dado | Separação |
|---|---|
| Dados da PGWebLib e journals | Pasta por empresa e terminal; produção à parte |
| Pendência | Lida só do próprio terminal; no banco, uma operação aberta por terminal |
| Requisição, NSU e referências | Ficam no journal da operação; a confirmação usa as da própria chave |
| Chave da cobrança | Uma por venda, forma e valor. Repetir não cobra de novo |
| Aprovação de produção | Por terminal, computador e instalação |
| Empresa, venda, caixa, operador | A venda é única e aponta para o caixa, que tem terminal e operador. `tef_motor_fiscal` guarda empresa, venda e chave, mas não o terminal: ele é achado pelo caixa da venda |

### Roteiro de homologação (sem cobrança real)

Exige sua autorização na hora, dois pontos de homologação e o UltraPDV rodando em cada computador.

| # | Faça | Esperado | Resultado |
|---|---|---|---|
| T1 | Conferir versão 1.3.65, porta 18181 e ambiente homologação nos dois | Iguais | |
| T2 | Instalar o ponto A no T1; trocar o ponto na configuração; instalar o B no T3 | Cada computador com o próprio ponto | |
| T3 | Teste de comunicação e PinPad em cada um | Aprovado nos dois | |
| T4 | Juntos: crédito R$ 1,00 no T1 e débito R$ 2,00 no T3 | Duas aprovações, comprovantes e NSU próprios, cada venda no seu caixa | |
| T5 | Crédito parcelado, PIX PayGo e recusa de cartão, em cada um | Sem registro de venda na recusa | |
| T6 | Desligar o T1 da tomada depois da aprovação e antes da venda | T1 fica pendente | |
| T7 | Com o T1 pendente, vender no T3 | T3 vende normalmente | |
| T8 | Tentar fechar o caixa do T1 pendente | Recusado; o T3 fecha | |
| T9 | Ligar o T1 e recuperar | Uma cobrança confirmada ou desfeita, nunca duas | |
| T10 | Cancelar pelo T1 a venda do T1 e pelo T3 a do T3 | Dois comprovantes de cancelamento | |
| T11 | Relatório da PayGo | Soma igual à dos dois caixas | |

## 4. Connector 1.3.65

| Item | Situação em 20/12/2026 |
|---|---|
| Versão em `version.json`, `package.json` e nos dois `.csproj` | 1.3.65 em todos |
| Instalador | `print-agent/dist/UltraPDV-Conector-Setup-1.3.65.exe`, 65.098.245 bytes |
| SHA256 | `b74a856265d92cef7eab566c9b542d968d45425dda2c8cecef4335ff07fe73b5` |
| PGWebLib | 4.1.50.924, hash igual ao de `tef-pacote.json` |
| Motor sem o .NET da máquina | Respondeu em ambiente isolado |
| Porta | 1.3.65 escutando só em `127.0.0.1:18181` no computador de desenvolvimento |
| Atualização | O computador de desenvolvimento passou da 1.3.64 para a 1.3.65; o motor instalado é idêntico ao do pacote |
| Assinatura digital | **Não tem.** O Windows mostra aviso de editor desconhecido |
| Instalação limpa em Windows sem .NET | Foi instalado no Terminal 3, onde provavelmente faltava o .NET; não repetida em máquina zerada |

Falta fazer, numa máquina limpa com Windows 10 ou 11 x64: conferir o SHA256 (`Get-FileHash`), instalar, abrir `http://127.0.0.1:18181/health`, parear, imprimir, atualizar por cima e conferir que o pareamento continua, desinstalar e conferir que `%ProgramData%\UltraPDV` ficou. Não apague essa pasta.

## 5. Auditoria e monitoramento

- Todo dia do piloto, com os caixas fechados: rode `sql/fase5_auditoria_piloto.sql` e compare os fechamentos com o papel.
- Cada linha maior que zero para o piloto até ter explicação.
- Olhe também: vendas recusadas com "computador não foi confirmado", PIX parado e nota em `aguardando_reconciliacao`.
- Troca de senha e mudança de acesso ficam em `usuarios_eventos`, com responsável, usuário afetado, data e hora, sem senha.
- Nunca corrija número, movimento ou journal à mão. Registre o caso e trate como correção de código.

## 6. Reversão segura

1. **Parar de usar o modo:** resolver PIX e TEF pendentes, fechar todos os caixas e desligar "Um caixa por terminal". O histórico fica.
2. **Voltar o código:** republicar o deploy anterior na Vercel. As duas migrations continuam compatíveis com o código anterior (`836eda5`), com três diferenças: desativar passa a ser recusado para quem tem caixa aberto, a redefinição antiga não gera registro, e as sessões encerradas recebem recusa em vez de ir para o login.
3. **Connector:** instalar a versão anterior por cima. `%ProgramData%\UltraPDV` é preservado. No Terminal 3, a 1.3.64 exige o .NET 8.
4. Migration não se desfaz apagando tabela. Se preciso, crie outra que restaure a função anterior.

## 7. Ordem de publicação

Cada passo pede autorização própria.

1. Conferir que não há caixa aberto e rodar a auditoria.
2. Migration `20261227100000` (proteção de usuários).
3. Migration `20261228100000` (repetição de venda e ordem de travas).
4. Commit e publicação do código, logo em seguida: sem a `20261227100000`, a tela de usuários avisa que a operação não está disponível.
5. Conferir na tela: editar usuário, redefinir senha, abrir e fechar caixa.
6. Piloto (seção 2).
7. Validação básica da homologação PayGo com o 1.3.65 e só então publicar o instalador.

## 8. Manual resumido

**Instalar:** Connector em cada caixa, Configurações > Terminais, "Parear" com o administrador logado naquele computador. Dê ao terminal o nome escrito na etiqueta do computador.

**Configurar:** um login por operador, com permissão de vender, abrir, movimentar e fechar. Com todos os caixas fechados, ligue "Um caixa por terminal". A opção nasce desligada: quem tem um só caixa não precisa dela.

**Operar:** entrar com o próprio login, abrir o caixa, vender, contar e fechar no mesmo computador. Sair sem fechar mantém o caixa aberto.

| Situação | O que fazer |
|---|---|
| Operador foi embora com o caixa aberto | Administrador, no mesmo computador: encerramento administrativo |
| "Este computador precisa se identificar" | Abrir o Connector e tentar de novo |
| Computador trocado | Fechar o caixa antes; depois "Substituir computador" e parear |
| Cobrança TEF sem resposta | Não cobrar de novo. Usar a recuperação naquele computador |
| Desativar ou trocar a senha de operador | Fechar o caixa dele antes |

## 9. Mobile

Nada foi alterado. Riscos conhecidos:

- A venda do aplicativo não entra em caixa nenhum.
- No modo independente o recebimento de fiado é recusado, porque o aplicativo não tem terminal.
- Depois da redefinição de senha, o aplicativo daquele usuário perde o acesso e precisa entrar de novo. A mensagem que ele mostra não foi testada.
- Dependência para liberar: definir a qual caixa pertence o dinheiro recebido no aplicativo.

## 10. Testes web reprovados

> Atualização de 21/12/2026: os 19 foram atualizados e passam (2.713 de 2.713), na árvore de trabalho. O TEF pelo site e o ponto por terminal foram implementados localmente; o roteiro com dois PinPads passa a ser o de `docs/tef-nuvem-implantacao.md`.

São 19, os mesmos de antes da Fase 5. Cada um foi comparado com o código em 21/12/2026: **nenhum mostra defeito no sistema**. Todos procuram um texto que mudou de lugar.

| Grupo | Quantidade | Motivo |
|---|---|---|
| PDV, recibo e NFC-e | 9 | A venda, a impressão e a emissão foram para outros arquivos. As ordens importantes foram conferidas: valores e estoque antes da cobrança, e reserva da tentativa antes da Geranet nas 8 rotas de emissão |
| TEF antigo | 9 | Procuram telas e rotas que hoje respondem 410 de propósito, ou o texto anterior de um rótulo |
| Versão do Connector | 1 | Espera 1.3.19; a atual é 1.3.65 |

O problema real é outro: um teste para na primeira conferência que falha, e as seguintes **deixam de rodar**. Convém atualizar os do PDV e aposentar os do TEF antigo, um a um.

## 11. Critérios para liberação comercial

Todos precisam estar comprovados. Um só pendente impede a liberação.

| # | Critério | Situação em 20/12/2026 |
|---|---|---|
| 1 | Migrations da seção 7 aplicadas e código publicado | Atendido em 21/12/2026 |
| 2 | Testes automatizados sem falha nova | Atendido localmente |
| 3 | Roteiro da seção 2 com os 20 passos aprovados | Pendente |
| 4 | Cinco dias seguidos de piloto com auditoria em 0 e diferenças explicadas | Pendente |
| 5 | Nenhuma venda duplicada ou em caixa errado no piloto | Pendente |
| 6 | Encerramento, queda e recuperação feitos ao menos uma vez em cada terminal | Pendente |
| 7 | Instalação limpa e atualização do Connector aprovadas em Windows 10 e 11 | Pendente |
| 8 | Empresa em modo tradicional conferida depois da publicação | Pendente |
| 9 | Operador que não participou do desenvolvimento usou o manual sem ajuda | Pendente |
| 10 | Só para vender TEF em vários caixas: comunicação pela nuvem, um ponto por computador, resposta da PayGo e roteiro da seção 3 aprovado | Pendente e bloqueado pela arquitetura atual |

Sem o critério 10, o modo pode ser liberado **sem TEF integrado**: dinheiro, PIX, cartão em maquininha separada e fiado.
