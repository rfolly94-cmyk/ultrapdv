# TEF pela nuvem: implantação, reversão e homologação

Situação em 21/12/2026: **implementado e testado neste computador, em commit local. Sem push, sem publicação, sem migration aplicada e sem PinPad.** A arquitetura está em `docs/arquitetura-tef-nuvem.md`.

A homologação PayGo **não está aprovada** para este formato. Faltam os testes físicos da seção 6 e a resposta da PayGo sobre os pontos de captura (seção 5).

## 1. O que mudou

| Parte | Mudança |
|---|---|
| Motor TEF | Leitura e gravação de arquivos sem conflito entre processos; uma só sessão da PGWebLib por computador; comandos assinados |
| Connector | Trava por computador, rotas do TEF pela nuvem e recusa de cobrança sem autorização depois que a empresa passa ao modo nuvem. Continua único, em `127.0.0.1:18181` |
| Banco | Migration `20261229100000_tef_nuvem_por_terminal.sql` |
| Site | Cobrança, resultado, retomada de pagamento sem venda, pontos por terminal e painel do administrador |

`MotorPayGo.cs`, que contém o fluxo homologado, não foi alterado. A PGWebLib é a mesma.

### Migration

- Cria `tef_motor_pontos` (ponto por terminal e ambiente) e `tef_motor_ordens` (menu, instalação, PinPad).
- Acrescenta caixa, terminal, sessão, chave e resolução a `tef_motor_operacoes`, que está vazia.
- Copia o ponto de homologação da empresa para o terminal que já usa o TEF, **somente se houver um único**. Não reinstala nada.
- O ponto de produção nunca esteve no banco: o administrador informa na tela.
- Nenhuma empresa muda de modo. Todas seguem em `local`.
- Tabelas com RLS e sem acesso direto. As funções rodam só pelo servidor.

O código publicado hoje não usa as funções trocadas. Por isso ela pode ser aplicada antes do código.

## 2. Configurações

| Onde | Nome | Conteúdo |
|---|---|---|
| Vercel, produção | `ULTRAPDV_TEF_CHAVE_HOMOLOGACAO` | Chave privada de homologação |
| Vercel, produção | `ULTRAPDV_TEF_CHAVE_PRODUCAO` | Chave privada de produção. Crie só depois da homologação |
| Instalador | `UltraPDV.TEF/src/UltraPDV.TEF.Host/chaves-servidor.json` | Chaves públicas. Só a de homologação, `b-B8UAqObwAtcri5nB1756SbAbd049pJKK61k1il9QI`, criada em 21/12/2026 |

### Criar a chave de homologação

**Já criada em 21/12/2026.** Não rode de novo, ou o instalador deixa de corresponder à chave da Vercel. Para referência, rode na pasta do projeto, no seu computador. O arquivo fica fora do projeto e do OneDrive:

```powershell
node scripts/gerar-chave-tef.mjs homologacao "$env:USERPROFILE\tef-homologacao.txt"
```

O comando acrescenta a chave pública a `chaves-servidor.json`, que pode ser versionado. A privada nunca vai para o repositório, chat ou e-mail.

### Configurar a Vercel

1. Copie a chave sem mostrá-la na tela:

```powershell
Get-Content -Raw "$env:USERPROFILE\tef-homologacao.txt" | Set-Clipboard
```

2. No projeto da Vercel, em Settings > Environment Variables, crie `ULTRAPDV_TEF_CHAVE_HOMOLOGACAO`, só para **Production**, marcada como **Sensitive**, e cole o valor.
3. Depois de salvar, apague o arquivo e limpe a área de transferência:

```powershell
Remove-Item "$env:USERPROFILE\tef-homologacao.txt"
```

```powershell
Set-Clipboard -Value " "
```

Se o histórico da área de transferência (Windows + V) estiver ligado, limpe-o também. A variável só passa a valer na próxima publicação.

**Trocar a chave:** gere outra, distribua o Connector com as duas públicas e só então troque a variável. Se a privada vazar, volte as empresas ao modo local, troque a variável e distribua um Connector sem a pública antiga.

## 3. Connector 1.3.66

| Item | Situação |
|---|---|
| Arquivo | `print-agent/dist/UltraPDV-Conector-Setup-1.3.66.exe`, 65.118.751 bytes |
| SHA256 | `36528D74361BC7919F7B9150BD355D906288DCB05686D06BF148ED6B3408C415` |
| Versão | Igual em `version.json`, `package.json` e nos dois `.csproj` |
| Ambiente | Aceita ordens da nuvem só de homologação |
| Assinatura digital | Não tem. O Windows avisa editor desconhecido |
| Instalado em algum computador | Não |

O arquivo com data e hora no nome (`1.3.66-20261221-072150`) é o ensaio sem chave: não o distribua. Para montar de novo:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File print-agent/installer/build.ps1
```

Confira que o pacote levou a chave de homologação e, se montou de novo, anote o SHA256 na tabela:

```powershell
Get-Content print-agent/installer/staging/bin/tef/motor/chaves-servidor.json
```

```powershell
Get-FileHash print-agent/dist/UltraPDV-Conector-Setup-1.3.66.exe
```

O 1.3.66 com essa chave serve para a **homologação**. Produção exige a chave própria dentro do instalador, portanto uma versão seguinte.

### Atualizar um computador

1. Resolver pagamentos pendentes e fechar o caixa daquele computador.
2. Conferir o SHA256 com `Get-FileHash`.
3. Instalar por cima. Não desinstale antes.
4. Abrir `http://127.0.0.1:18181/health` e conferir a versão e a porta 18181.
5. Em Configurações > Terminais, conferir que continua pareado.
6. Imprimir um teste.

`%ProgramData%\UltraPDV` é preservado. Nunca apague essa pasta: ela guarda as provas financeiras.

## 4. Implantação

Cada passo pede autorização própria. Só avance se o anterior estiver conferido.

| # | Passo | Conferir | Se falhar |
|---|---|---|---|
| 1 | Resposta da PayGo (seção 5) e dois pontos de homologação | Por escrito | Não avançar |
| 2 | Cópia do banco e caixas fechados | Restauração possível | Não avançar |
| 3 | Aplicar a migration `20261229100000` | Todas as empresas em `local`; caixas e vendas funcionam | A migration é uma transação: com erro, nada fica |
| 4 | Publicar o código | Vender em dinheiro, abrir e fechar caixa | Republicar o deploy anterior |
| 5 | Colocar a chave de homologação na Vercel. Publicar de novo | A tela de TEF libera "Cobrar pela nuvem" | Remover a variável |
| 6 | Instalar o Connector 1.3.66 no Terminal 1 | Versão, pareamento e impressão | Instalar a versão anterior por cima |
| 7 | Ambiente em homologação, cadastrar o ponto e mudar para "Pela nuvem" | Roteiro da seção 6 com um computador | "Voltar ao modo local" |
| 8 | Instalar no Terminal 3 com o ponto dele | Roteiro completo com dois PinPads | Usar maquininha separada no Terminal 3; o modo é da empresa inteira |
| 9 | Aprovação da homologação pela PayGo | Por escrito | Continuar em homologação |
| 10 | Chave de produção, Connector em versão seguinte com as duas chaves e pontos de produção | Aprovação do administrador por terminal | Voltar ao modo local |
| 11 | Piloto: um caixa por alguns dias, depois dois | Extrato da PayGo igual ao sistema todos os dias | Voltar ao modo local |

**Não publique o código antes da migration.** Finalizar venda e fechar caixa não dependem dela no modo local, mas as telas de TEF, sim.

A empresa SMARTCELL emite NFC-e automática. No roteiro, cada venda concluída gera uma nota de homologação.

## 5. Perguntas para a PayGo

1. Cada computador do mesmo CNPJ precisa de um ponto próprio? Quantos estão liberados?
2. O que acontece com o primeiro computador se o ponto dele for instalado em outro?
3. A pendência é por ponto ou por estabelecimento?
4. A homologação exige roteiro com dois terminais?
5. O motor foi recompilado e a autorização agora chega pelo navegador, com as mesmas chamadas à biblioteca. Isso exige nova homologação?

O sistema trabalha com **um ponto por computador**, a leitura mais segura. Se a PayGo disser outra coisa, reveja antes do passo 7.

## 6. Roteiro físico com dois PinPads

Só com sua autorização na hora, **ambiente de homologação** e cartões de teste. T1 é o Terminal 1 e T3 o Terminal 3, ambos abertos em `ultrapdv.app`. Anote hora, NSU e valor.

### Preparação

| # | Faça | Esperado | OK |
|---|---|---|---|
| 1 | Conferir versão do Connector, porta 18181 e pareamento | Iguais nos dois | |
| 2 | Cadastrar o ponto A no T1 e o B no T3 | Salvos | |
| 3 | Tentar cadastrar o ponto A também no T3 | Recusado | |
| 4 | Instalar e testar comunicação e PinPad em cada um | Aprovado nos dois | |

### Um computador

| # | Faça | Esperado | OK |
|---|---|---|---|
| 5 | Crédito à vista de R$ 1,00 | Aprovado, venda gravada, comprovante impresso | |
| 6 | Débito, crédito parcelado e PIX na maquininha | Idem | |
| 7 | Cartão recusado | Sem venda; pode tentar de novo | |
| 8 | Cancelar na maquininha antes de passar o cartão | Sem venda; nova tentativa permitida | |
| 9 | Dois cliques rápidos em cobrar | Uma cobrança | |
| 10 | Cancelar uma venda paga pelo menu TEF | Comprovante de cancelamento; a venda perde o pagamento | |
| 11 | Reimprimir comprovante e relatório pelo menu | Impressos | |

### Falhas

| # | Faça | Esperado | OK |
|---|---|---|---|
| 12 | Desligar a internet depois de aparecer "insira o cartão" | A maquininha conclui ou desfaz. Ao voltar, o resultado aparece | |
| 13 | Fechar a aba logo após a aprovação e abrir o PDV | Aparece "Pagamento na maquininha sem venda". "Concluir a venda" não cobra de novo | |
| 14 | Desligar o T1 da tomada durante a cobrança | Ao ligar: confirmada ou desfeita, nunca duas | |
| 15 | Desligar o T1 depois da aprovação e antes da venda | O pagamento reaparece com os itens | |
| 16 | Fechar o caixa do T1 com pagamento sem venda | Recusado | |
| 17 | Encerrar o Connector pelo Gerenciador de Tarefas durante a cobrança | Igual ao 14 | |

### Dois computadores juntos

| # | Faça | Esperado | OK |
|---|---|---|---|
| 18 | Ao mesmo tempo: crédito de R$ 1,00 no T1 e débito de R$ 2,00 no T3 | Cada PinPad mostra o próprio valor; cada venda no seu caixa | |
| 19 | Com o T1 pendente, vender e fechar o caixa no T3 | Funciona | |
| 20 | Cancelar no T1 a venda do T1 e no T3 a do T3 | Dois comprovantes | |
| 21 | Repetir 18 com "Um caixa por terminal" ligado e desligado | Mesmo resultado | |
| 22 | Entrar com o login do T1 em um computador não pareado e cobrar | Recusado | |
| 23 | Relatório da PayGo | Quantidade e soma iguais às do sistema | |

**Reprova o roteiro:** cobrança em dobro, valor diferente, pagamento no PinPad errado, venda paga sem cobrança ou diferença no item 23. Pare, não corrija nada à mão e registre o caso.

## 7. Reversão

| Problema | O que fazer |
|---|---|
| Uma empresa com problema no TEF | Resolver os pagamentos abertos e tocar em "Voltar ao modo local". No site, isso significa usar maquininha separada |
| Site com defeito | Voltar as empresas ao modo local **primeiro**. Ainda com o site novo, fazer uma operação TEF em cada computador que usou a nuvem: a primeira avisa que ele voltou ao modo local, e é preciso repeti-la. Sem isso, o computador continua recusando o TEF local. Só então republicar o deploy anterior. O código anterior convive com a migration, mas não mostra pagamentos sem venda |
| Connector com defeito | Instalar a versão anterior por cima, com a empresa no modo local e sem pagamento aberto |
| Banco | Normalmente não é preciso desfazer: o código anterior convive com a migration. Se ninguém usou a nuvem, `sql/reverter_tef_nuvem_por_terminal.sql` restaura a estrutura, com autorização e depois de voltar o site. Ele se recusa a rodar se houver cobrança, ordem ou empresa no modo nuvem; nesse caso, não apagar tabelas nem colunas |

Se houver pagamento sem resultado, resolva **antes** de reverter. Com o computador perdido, o administrador confere no extrato da PayGo e usa "Marcar como resolvido": isso libera o caixa, com autor e motivo, e não registra nem estorna a venda.

**Trocar de computador:** resolver pendências, "Trocar de computador", pedir a liberação à PayGo, "A PayGo liberou", parear o novo, cadastrar e instalar o ponto. Nunca reinstale um ponto com pendência.

## 8. Resultados dos testes locais

Banco local descartável e maquininha simulada. Nenhuma cobrança real, nota fiscal ou gravação em produção.

| Verificação | Resultado |
|---|---|
| Testes web | 2.713 de 2.713. Os 19 antigos foram atualizados mantendo o que verificavam |
| Motor TEF | 271 de 271. Os testes que abrem a biblioteca PayGo real não foram executados |
| Connector | 134 de 134 |
| Ensaio completo: 4 computadores, 2 empresas | 69 de 69 |
| Motor do instalador 1.3.66 com a chave real: 11 ordens, das quais 10 adulteradas ou indevidas | 10 recusadas; a válida parou em computador não pareado, sem abrir a biblioteca |
| Disputas simultâneas no banco | 54 de 54, mais 8 rodadas de cobrança contra fechamento |
| Regras da migration | 57 de 57 |
| Operação simultânea de caixas, estoque, fiado, financeiro e cancelamentos | 10.000 operações, 21 conferências corretas |
| Roteiros anteriores de caixa, vendas e permissões | Iguais com e sem a migration |

O ensaio cobre cobrança simultânea, duplicidade, queda antes e depois da aprovação, resposta perdida, valor alterado, aprovação forjada, prova reutilizada, sessão clonada, cancelamento pelo menu e pagamento sem venda.

Erros de cancelamento que apareciam só no banco local: faltava nele um arquivo de conversão do português. Produção usa outra configuração e não tem o problema. Corrigido na cópia local.

### Não testado

- PinPad, cartão e servidor da PayGo reais.
- PDV completo em navegador com login. As telas novas foram vistas isoladas, com dados de exemplo.
- Instalação do 1.3.66 e atualização por cima do 1.3.65.
- Emissão fiscal real.

## 9. Riscos e limites

- Quem controla o Windows do caixa pode alterar os arquivos locais, e o TPM assinaria o que eles dizem. Confira o extrato da PayGo.
- Em produção, o ponto é digitado pelo técnico na instalação. O motor não informa qual foi digitado: confira na tela da PayGo.
- Se a biblioteca aprovar logo depois de um cancelamento, a autorização só é desfeita na operação seguinte. O comportamento já existia e não foi alterado, por ser do fluxo homologado.
- Comprovante de cancelamento só reimprime no computador que cancelou.
- Concluir uma venda já paga exige o Connector aberto e o TEF habilitado.
- O resultado só chega ao site com o UltraPDV aberto naquele computador. Até lá, o administrador vê a operação em aberto.
- O instalador não tem assinatura digital.
