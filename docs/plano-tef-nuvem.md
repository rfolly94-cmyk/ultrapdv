# Plano técnico: TEF com o UltraPDV na nuvem

> Em 21/12/2026 a revisão em `docs/arquitetura-tef-nuvem.md` foi aprovada e implementada localmente. Onde os dois divergirem, vale a revisão. Implantação em `docs/tef-nuvem-implantacao.md`.

Versão de 16/12/2026. **Arquitetura aprovada pelo responsável em 16/12/2026.** As fases 0 e 1 estão no código. A fase 2 está escrita e testada localmente, mas **falta validá-la em endereço público de homologação**. Não houve instalador nem deploy. As duas migrations da fase 1 foram aplicadas ao banco em 17/12/2026, com autorização do responsável, após cópia completa e ensaio de restauração. As fases 3 a 6 não foram iniciadas. O problema está descrito em [tef-comunicacao-vercel-connector.md](tef-comunicacao-vercel-connector.md).

## 1. Resumo

Hoje o servidor Next.js chama o Connector em `127.0.0.1`. Na Vercel esse endereço é a própria função, então o TEF não chega ao caixa.

**Proposta:** o navegador do caixa passa a transportar as mensagens, sem autoridade para decidir nada.

1. O servidor decide e **assina uma autorização** para uma cobrança específica.
2. O navegador leva a autorização ao Connector.
3. O motor C# confere a assinatura, cobra e **assina o resultado** lido do journal.
4. O navegador devolve o resultado ao servidor.
5. O servidor confere e só então aceita o pagamento na venda.

O Connector continua único, em `127.0.0.1`, na porta 18181. `MotorPayGo`, a PGWebLib e o formato dos journals não mudam. A migração é por empresa, com retorno ao modo atual.

## 2. Situação encontrada no código

| Ponto | Situação atual | Consequência na nuvem |
|---|---|---|
| Transporte | O servidor chama `/tef/csharp` a partir de 5 arquivos | Não alcança o caixa |
| Prova do pagamento | Na finalização, o servidor pergunta ao Connector e confia na resposta, que não é assinada | Se o navegador transportar, a resposta vira dado do cliente |
| Pedido ao Connector | `/tef/csharp` não autentica; aceita requisição sem `Origin` e de endereço de rede privada | Outro programa do computador pode iniciar cobrança |
| Registro no banco | O fluxo do motor C# não grava a operação antes de cobrar | A nuvem não sabe que existe cobrança em andamento |
| Uso único do pagamento | Garantido pelo vínculo no journal local; a falha ao gravar esse vínculo é ignorada (`app/pdv/actions.ts:966`) | Falta uma trava central |
| Retomada | Depende do `sessionStorage` da aba e do journal | Fechar a aba perde os dados da venda |
| Permissão do navegador | `next.config.ts` já declara `loopback-network`, e a descoberta já usa `targetAddressSpace` | Reaproveitável |

### Problemas que já existem e que o plano precisa tratar

Foram encontrados durante este levantamento. P1, P2 e P3 foram corrigidos na fase 0. P4 está corrigido no código e passa a valer quando a migration da fase 1 for aplicada. P7 e P8 foram corrigidos em 16/12/2026. P5 e P6 continuam abertos.

| # | Problema | Evidência | Tratamento |
|---|---|---|---|
| P1 | **A recuperação ao ligar o Connector não encontra journals de produção.** Ela procura em `{raiz}/{empresa}/{terminal}/journals`, mas a produção grava em `{raiz}/producao/{empresa}/{terminal}/journals`. A venda seguinte ainda dispara a recuperação, portanto não há cobrança dupla por essa causa; a pendência só fica parada até lá. | Reproduzido em pasta temporária: um journal `resultado_desconhecido` de produção não gerou pedido de recuperação | Fase 0 |
| P2 | **Mensagem falsa depois de timeout.** Se a resposta do Connector se perder depois do envio, a rota responde "Nenhuma cobrança foi iniciada", embora a cobrança possa ter ocorrido. | `app/api/pdv/tef/motor/route.ts`, `catch` final | Fase 0 |
| P3 | **O terminal pode ser recriado.** Se `terminal.json` existir mas não puder ser lido, um novo terminal é gerado e os journals anteriores deixam de ser vistos, inclusive as pendências. | `terminalDaEmpresa` em `print-agent/src/server.mjs` | Fase 0 |
| P4 | **A produção é habilitada por empresa, não por caixa.** Só o último teste de PinPad da empresa é considerado. Instalar ou testar o segundo caixa invalida a autorização, e só um caixa passa na verificação por vez. | `carregarPinpadProducao` e `invalidarAutorizacaoProducao` | Fase 1 |
| P5 | **Nova tentativa após recusa.** A chave é formada por venda, modalidade e valor. Repetir o mesmo cartão sem alterar a venda reaproveita a chave, e o motor responde `duplicada`. Constatado por leitura, não executado. | `pdv-shell.tsx` e `MotorPayGo.cs:667` | Fase 3 |
| P6 | **Os journals podem ser alterados por qualquer usuário do Windows.** O instalador concede permissão de modificação ao grupo Usuários em `%ProgramData%\UltraPDV`. | `ultrapdv-connector.nsi:189` | Seção 7 |
| P7 | **O servidor aceitava a mesma chave em dois pagamentos da venda.** A tela permite um só cartão TEF por venda, mas um pedido adulterado poderia repetir a chave em dois pagamentos de mesmo valor. Reproduzido na função real com banco e Connector simulados; agora a venda é recusada. | `lib/pdv/tef/cobranca-repetida.test.ts` | Corrigido |
| P8 | **Um cartão sem comprovação passava quando acompanhava uma cobrança TEF válida.** Havendo uma chave comprovada, a validação terminava sem examinar os demais pagamentos. Um pedido adulterado poderia incluir um segundo cartão sem chave, fora das regras de cartão manual da empresa. A tela não permite essa combinação, e agora o servidor também a recusa. | `lib/pdv/tef/cobranca-repetida.test.ts` | Corrigido |

## 3. Alternativas

| Alternativa | Vantagem | Problema | Decisão |
|---|---|---|---|
| **A. Navegador transporta mensagens assinadas** | Já é o caminho da impressão; sem conexão permanente; não depende da duração das funções | Exige pareamento e permissão do navegador | **Recomendada** |
| B. Connector mantém conexão com a nuvem e recebe comandos | Funciona com a aba fechada | Dá ao Connector uma credencial da nuvem, contrariando a regra atual; mais latência e infraestrutura | Não agora |
| C. Next.js instalado em cada caixa | Funciona hoje | Atualização e segredos em cada cliente; não é o produto SaaS | Só desenvolvimento |
| D. Túnel da nuvem até o caixa | Pouca mudança de código | Expõe o Connector fora de `127.0.0.1` | Rejeitada |
| E. Navegador chama o Connector sem assinatura | Mais simples | Pagamento falso, reuso e troca de valor | Rejeitada |

### Limite que permanece depois da fase 0

Se a resposta perdida for a da **confirmação**, o pagamento pode ficar confirmado sem venda. A tela deixa de negar a cobrança, e o motor não cobra de novo com a mesma chave, mas ainda não existe uma tela para concluir essa venda. Isso é resolvido na fase 4.

## 4. Arquitetura proposta

```
 Servidor (Vercel)              Navegador do caixa            Connector + motor C#
       │                               │                              │
       │                               │ 1. pede desafio ────────────►│
       │                               │◄──────────── desafio + terminal
       │◄── 2. solicita cobrança ──────│                              │
       │ valida tudo e grava operação  │                              │
       │─── 3. autorização assinada ──►│                              │
       │                               │ 4. entrega autorização ─────►│ confere
       │                               │◄──── 5. captura / respostas ►│ cobra e confirma
       │                               │◄──── 6. resultado assinado ──│ lê o journal
       │◄── 7. entrega o resultado ────│                              │
       │ confere e grava "confirmada"  │                              │
       │◄── 8. finaliza a venda ───────│                              │
       │ reserva, registra e vincula   │                              │
       │─── 9. ordem de vínculo ──────►│ ────────────────────────────►│ grava no journal
```

Com isso nenhuma função da Vercel espera o cliente digitar a senha. Os passos 2, 7, 8 e 9 são chamadas curtas.

### 4.1 Autorização do servidor

Conteúdo assinado:

| Campo | Finalidade |
|---|---|
| `versao`, `kid` | Formato e chave usada, para permitir rotação |
| `operacaoId`, `comando` | Operação e ação permitida |
| `empresaId`, `terminalId`, `ambiente` | Isolamento |
| `valorCentavos`, `modalidade`, `parcelas`, `chave` | O que pode ser cobrado |
| `desafio` | Número aleatório gerado pelo Connector, válido uma vez e por 2 minutos |

- **O prazo é medido pelo Connector, desde a criação do desafio.** Assim um relógio errado no caixa não bloqueia nem prolonga a autorização.
- A autorização de venda cobre também a **confirmação da mesma chave**. Hoje a confirmação já é automática; exigir outra ida à nuvem criaria uma pendência se a internet caísse nesse intervalo.
- O desafio impede repetir a autorização. Se essa defesa falhar, a regra atual do journal continua valendo: mesma chave não cobra de novo.

### 4.2 Resultado do motor

Conteúdo assinado: todos os identificadores acima, mais a situação, `confirmada`, `pagamentoRecebido`, `nativo`, data da última alteração do journal, `vendaId` e dados fiscais.

- O resultado é sempre **gerado a partir do journal**. Pode ser pedido de novo quantas vezes for necessário, sem tocar no cartão.
- Em consultas, inclui um número aleatório enviado pelo servidor. Isso impede apresentar uma resposta antiga como se fosse atual.
- Comprovantes trafegam separados, com seu hash dentro do conteúdo assinado. A nuvem não recebe PAN, PIN nem trilha.

### 4.3 Onde a assinatura é feita

**No executável C# (`UltraPDV.TEF.Host`), e não no Node.** É ele que lê o journal e aciona a biblioteca; se a conferência ficasse no Node, bastaria chamar o executável diretamente. A mudança fica numa camada nova do Host, sem alterar `MotorPayGo`.

O algoritmo é **ECDSA P-256 com SHA-256**: está disponível no .NET 8, no Node e no armazenamento de chaves do Windows. O Ed25519 do TEF antigo não existe no .NET 8 sem biblioteca externa.

| Chave | Privada | Pública |
|---|---|---|
| Servidor | Variável de servidor na Vercel, distinta por ambiente; nunca no banco, no navegador ou em log | Embutida no Connector, com espaço para duas chaves durante a rotação |
| Terminal | Armazenamento de chaves do Windows, não exportável | Banco, vinculada a empresa, terminal e dispositivo |

Ambientes de preview não recebem a chave de produção.

### 4.4 Comandos

| Grupo | Comandos | Regra |
|---|---|---|
| Movimentam dinheiro | `vender`, `cancelar`, `administrar` | Autorização assinada, com política completa |
| Configuram | `instalar`, `configurar`, `pinpad` | Autorização assinada; em produção, só administrador |
| Encerram o que já começou | `confirmar`, `recuperar_interrupcao`, `encerrar_pendencia_administrativa` | Aceitos localmente para terminal pareado, **sem depender de internet, plano ou permissão atual** |
| Consultam | `situacao`, `pendencias` | Aceitos localmente; para o servidor só vale a resposta assinada |
| Associam à venda | `vincular` | Autorização assinada, emitida depois da venda gravada |
| Respondem à captura | `responder` | Presos à sessão aleatória já aberta no Connector |

A senha digitada em campo oculto vai direto do navegador ao Connector e deixa de passar pela nuvem.

## 5. Garantias financeiras

### 5.1 Estados da operação na nuvem

```
autorizada ──► em_cobranca ──► confirmada ──► reservada ──► vinculada
     │              │
     │              ├──► nao_efetivada   (só com prova assinada)
     │              └──► desconhecida ──► confirmada | nao_efetivada
     └──► expirada (só com prova assinada de que não há journal)
```

- A operação é gravada **antes** de a autorização sair do servidor.
- **Silêncio nunca significa recusa.** Sem resultado assinado, a operação fica aberta e bloqueia nova cobrança naquele terminal.
- Uma operação aberta por terminal, garantida por índice único.
- O estado nunca regride. Cancelamento é outra operação, ligada à original.

### 5.2 Uso único do pagamento

1. Uma RPC **reserva** a operação confirmada para a chave de idempotência da venda.
2. A RPC de venda atual, que já é idempotente por essa chave, registra a venda.
3. Outra RPC **vincula** a operação à venda.
4. Se o processo parar entre 2 e 3, a repetição encontra a mesma reserva e a mesma venda e conclui o vínculo.

O banco passa a ser a trava principal, com restrição única. O journal permanece como segunda trava e prova local. A RPC de venda não precisa ser alterada.

### 5.3 Nova tentativa após recusa

Cada tentativa recebe um `operacaoId` próprio, criado pelo servidor, e a chave passa a ser `{operacaoId}:{modalidade}:{valor}`. O formato aceito pelo motor é o mesmo. Nova tentativa só é liberada quando a anterior tem prova de `nao_efetivada`. Resolve o P5 sem enfraquecer a regra de não cobrar de novo.

### 5.4 Falhas e comportamento esperado

| Falha | Comportamento |
|---|---|
| Internet cai antes da autorização | Nada é cobrado |
| Autorização emitida, mas a aba fecha | O servidor exige consulta ao terminal. Sem journal, expira; com journal, recupera |
| Internet cai durante a cobrança | O motor termina localmente. A tela informa que há pagamento a registrar e reenvia quando a conexão voltar |
| Aba fecha após a confirmação | Ao reabrir o PDV, a operação aparece como pagamento sem venda, com os itens salvos |
| Computador desliga durante a cobrança | O motor recupera pelas regras atuais; o servidor mantém o bloqueio até receber a prova |
| Venda recusada após o pagamento (estoque, caixa) | O pagamento segue confirmado e reservado à mesma venda; corrige-se o motivo e finaliza-se sem cobrar |
| Vínculo local falha | A venda permanece válida; a ordem de vínculo é reapresentada depois |
| Plano suspenso ou permissão retirada | Bloqueia cobrança nova; permite confirmar, recuperar e registrar o que já começou |
| Conteúdo adulterado | Recusado, auditado e sem efeito financeiro |

Para permitir a retomada em outra aba, a operação guarda os itens e pagamentos da venda, revalidados pelo servidor ao finalizar.

## 6. Pareamento do caixa

1. O administrador abre a configuração TEF no próprio caixa e escolhe **Parear este computador**.
2. O servidor cria um código aleatório de uso único, válido por 5 minutos e gravado só como hash.
3. O Connector cria a chave do terminal, se ainda não existir, e assina o código com empresa, terminal e dispositivo.
4. O servidor confere e grava a chave pública.

- O `terminalId` atual é preservado, com seus journals, ponto instalado e histórico.
- Um computador pode atender mais de uma empresa, com um pareamento para cada uma.
- Revogar impede cobrança nova, mas não impede comprovar operações iniciadas antes da revogação.
- Reinstalar ou trocar o computador exige novo pareamento. A chave não é copiada.

## 7. Segurança e limites

| Ameaça | Proteção |
|---|---|
| Alterar valor, empresa ou ambiente no navegador | Tudo está dentro da assinatura |
| Informar pagamento que não existiu | O servidor só aceita resultado assinado por terminal pareado |
| Usar o mesmo pagamento em duas vendas | Reserva e vínculo únicos no banco |
| Usar pagamento de outra empresa | Chave pública, operação e sessão precisam ser da mesma empresa |
| Homologação virar produção | O ambiente é assinado nos dois sentidos, e os diretórios seguem separados |
| Outro site ou programa iniciar cobrança | Autorização obrigatória; a origem deixa de ser a única barreira |
| Voltar ao modo antigo sem autorização | Com a empresa em modo nuvem, o servidor não aceita resultado sem assinatura |

**Limite que precisa ser conhecido:** quem controla o Windows do caixa pode alterar os journals (P6) ou pedir que a chave assine um conteúdo falso. A assinatura protege contra o navegador, a rede e outros clientes, **não contra o controle total daquele computador**. O Connector roda hoje com a conta do operador. Para reduzir esse risco:

- comparar periodicamente as vendas com o extrato da PayGo ou da adquirente;
- auditar divergências por terminal;
- avaliar, em projeto separado, rodar o motor como serviço do Windows com pasta restrita. É a proteção mais forte, mas precisa ser testada com PinPad, impressão e bandeja.

## 8. Mudanças por componente

### Web

| Local | Mudança |
|---|---|
| `lib/pdv/tef/nuvem/` (novo) | Formato, assinatura, conferência e regras de estado |
| `app/api/pdv/tef/nuvem/*` (novo) | Rotas `autorizar`, `resultado`, `vinculo`, `parear` e `pendencias`, com sessão, empresa, permissão, plano e política em cada uma |
| `lib/pdv/tef/motor-csharp.ts` | `cobrarPeloMotorCsharp` escolhe o transporte informado pelo servidor; a interface para as telas é a mesma |
| `lib/pdv/tef/finalizacao.ts` | No modo nuvem, valida pela operação gravada, sem chamar `127.0.0.1` |
| `sinais-cobranca.ts`, `politica-empresa-servidor.ts`, rota `producao` | No modo nuvem, usam situação assinada |
| Telas do PDV e da configuração | Permissão do navegador, pareamento e pagamentos sem venda |

As rotas atuais continuam iguais para empresas no modo local.

### Connector e motor

| Local | Mudança |
|---|---|
| `UltraPDV.TEF.Host` | Conferir autorização, assinar resultado, criar e usar a chave do terminal |
| `print-agent/src/server.mjs` | Emitir desafio e repassar o envelope; `/health` informa `tef-autorizacao-v1` |
| `MotorPayGo`, PGWebLib, formato do journal | **Sem mudança** |

A versão do Connector sobe nos quatro arquivos que precisam coincidir.

### Banco (migrations da fase 1, aplicadas em 17/12/2026)

| Tabela | Conteúdo | Restrições principais |
|---|---|---|
| `tef_motor_terminais` | Empresa, terminal, dispositivo, nome do caixa, chave pública, situação da produção | Único por empresa e terminal |
| `tef_motor_pareamentos` | Hash do código, validade, uso | Uso único |
| `tef_motor_operacoes` | Estado, valor, modalidade, ambiente, venda, dados para retomada e resultado assinado | Chave única por empresa; uma aberta por terminal; uma venda por operação |
| `tef_motor_empresas` | Nova coluna `transporte`: `local` (padrão) ou `navegador` | — |

Todas com `empresa_id` e RLS: a empresa lê, e só o servidor grava, por RPC atômica com `EXECUTE` restrito. São tabelas novas porque `tef_terminais` só permite uma empresa ativa por computador e `tef_operacoes` guarda o histórico do TEF antigo.

## 9. Navegador e Vercel

- **Chrome e Edge** pedem permissão para uma página acessar o próprio computador. O pedido deve partir de um clique, com explicação na tela. Se for negado, a tela precisa ensinar a reativar.
- A página precisa estar em HTTPS, o que `ultrapdv.app` já atende.
- Empresas com Edge gerenciado podem liberar o endereço pela política `LocalNetworkAccessAllowedForUrls`. Para o Chrome, confirmar o nome da política antes de orientar clientes.
- **Firefox e Safari:** o comportamento não está confirmado. Sugestão: homologar o TEF só em Chrome e Edge no Windows.
- **Vercel:** a documentação consultada informa limite de 300 s no plano Hobby e de até 800 s no Pro. Não é um requisito do novo modo, porque nenhuma função espera a cobrança.

Fontes: [Chrome, acesso à rede local](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access), [Microsoft Edge](https://learn.microsoft.com/en-us/deployedge/ms-edge-local-network-access), [limites da Vercel](https://vercel.com/docs/functions/limitations).

## 9.1 O que a fase 1 definiu

- **Mensagens:** `lib/pdv/tef/nuvem/` e `UltraPDV.TEF/src/UltraPDV.TEF/Nuvem/`, com vetores comuns em `UltraPDV.TEF/vetores/tef-nuvem-v1.json`. Nada disso está ligado ao PDV, ao Connector ou ao `MotorPayGo`.
- **Estados gravados:** `autorizada`, `desconhecida`, `confirmada`, `vinculada`, `nao_efetivada` e `expirada`. Os estados `em_cobranca` e `reservada` do desenho foram dispensados: o servidor não presencia a cobrança, e a operação já nasce presa à chave de idempotência da venda, o que substitui a RPC de reserva.
- **Vários cartões:** cada operação guarda a posição do pagamento na venda. Cada posição aceita uma só cobrança viva, e todos os cartões precisam terminar na mesma venda.
- **Produção por caixa:** a aprovação vale para um terminal, um computador e uma instalação. Validar outro servidor comercial exige nova aprovação em todos os caixas. Sem a migration aplicada, vale a regra anterior, por empresa.
- **Migrations:** `20261216120000_tef_producao_por_terminal.sql` e `20261216121000_tef_nuvem_operacoes.sql`. Aplicar antes de publicar o código e, entre uma coisa e outra, não instalar nem aprovar caixas.

## 9.2 O que a fase 2 definiu

- **Onde está:** `app/api/pdv/tef/nuvem/pareamento` e `situacao`, `lib/pdv/tef/nuvem/`, `print-agent/src/tef-nuvem.mjs`, `ComandosNuvem.cs` e o bloco "Caixas pareados" em Configurações > Financeiro > TEF. A cobrança continua no modo atual.
- **Chave do caixa:** criada no armazenamento de chaves do Windows, não exportável, uma por empresa e terminal. Ela pertence ao **usuário do Windows** que pareou. Outro usuário do mesmo computador aparece como não pareado, e parear nele substitui a chave anterior.
- **Consulta:** mensagem assinada do tipo `situacao`, com os dois ambientes lidos dos journals, sem carregar a PGWebLib nem alterar arquivos. Journal ilegível interrompe a consulta. O desafio vale um minuto, para o mesmo usuário e empresa, e não serve para cobrança.
- **Acesso:** só o administrador pareia, lista e revoga. Parear exige o plano; revogar e consultar não. Quem pode finalizar venda pode consultar o caixa.
- **Revogação:** impede cobrança nova a partir da fase 3, quando o servidor passar a autorizar as cobranças. **No modo atual ela ainda não bloqueia o caixa.** O caixa revogado continua comprovando a própria situação.
- **Connector antigo:** o `/health` novo informa `tef-nuvem-pareamento-v1`. Sem isso, a tela pede a atualização.

**Exigência para a fase 3:** o resultado de uma venda ainda não é assinado em nenhum comando. Antes de assinar `sem_journal`, o Connector precisa cancelar os desafios ainda válidos daquela chave. Sem isso, uma autorização em trânsito poderia cobrar depois de o servidor considerar a operação expirada.

## 10. Fases

Cada fase exige a sua própria autorização. Commit, migration, instalador, deploy e teste com transação são pedidos à parte.

| Fase | Entrega | Critério para avançar |
|---|---|---|
| **0. Correções atuais** | P1, P2 e P3, sem mudar a arquitetura | Testes que falham antes e passam depois; suítes do Connector e do C# sem regressão |
| **1. Base** | Formato das mensagens, vetores de teste comuns a TypeScript e C#, migrations escritas e produção por caixa (P4) | Assinatura válida e adulterada conferidas nos dois lados; RLS testada com duas empresas |
| **2. Pareamento e consulta** | Pareamento e situação assinada, **sem cobrança** | Funciona em endereço público de homologação, com dois caixas e duas empresas |
| **3. Venda em homologação** | Autorização, captura, resultado, reserva, venda e vínculo (inclui P5) | Todas as falhas da seção 5.4 simuladas, sem cobrança dupla nem pagamento perdido |
| **4. Administração e retomada** | Cancelamento, instalação, configuração, PinPad e pagamentos sem venda | Roteiro de homologação da PayGo cumprido |
| **5. Piloto** | Uma empresa em produção, com um caixa e depois dois | Todas as operações do piloto conferidas com o extrato da PayGo |
| **6. Expansão** | Ativação por empresa; depois, fim dos pedidos sem assinatura | Todos os Connectors em uso na versão mínima |

Antes da fase 5, verificar com a PayGo se a mudança na automação exige nova homologação.

### Retorno ao modo anterior

- `transporte` volta para `local`, por empresa, **somente sem operação aberta**.
- O modo local só serve a quem roda o Next.js no próprio computador. Para um cliente da nuvem, retornar significa ficar sem TEF integrado até a correção.
- As tabelas são aditivas e não são apagadas no retorno.
- O Connector novo continua atendendo o modo atual até a fase 6.

### Testes obrigatórios

- Assinatura: campo alterado, chave revogada, chave desconhecida, desafio repetido ou vencido.
- Isolamento: resultado da empresa A apresentado pela empresa B; terminal de outra empresa; homologação apresentada como produção.
- Concorrência: duas abas, dois cliques, dois caixas e duas vendas com o mesmo pagamento.
- Interrupção em cada passo da seção 4: fechar a aba, cortar a internet, encerrar o Connector.
- Os testes automáticos usam biblioteca simulada. Só o roteiro de homologação usa a PGWebLib real, com autorização.

## 11. Decisões necessárias

| # | Decisão | Recomendação |
|---|---|---|
| D1 | Adotar a alternativa A | Sim |
| D2 | Fazer a fase 0 antes do restante | Sim; são correções úteis também no modo atual |
| D3 | Navegadores suportados no TEF | Chrome e Edge no Windows |
| D4 | Quem pode parear um caixa | Só o administrador da empresa |
| D5 | Guardar os itens da venda para retomada | Sim, removendo esses dados depois do vínculo |
| D6 | Aceitar o limite da seção 7 no piloto | Sim, com conferência pelo extrato da PayGo |

## 12. O que não foi verificado

- O comportamento em `https://ultrapdv.app`: a conclusão vem da leitura do código.
- O estado real do banco, inclusive se todas as migrations TEF foram aplicadas.
- Quais versões do Connector estão instaladas nos clientes.
- O plano contratado na Vercel.
- As exigências atuais da PayGo para essa mudança.
- O uso da chave não exportável com um segundo usuário do Windows no mesmo computador. O comportamento descrito em 9.2 vem do projeto, não de um teste.
- O pedido de permissão de rede local do Chrome e do Edge a partir de um endereço público, e a aparência da tela de pareamento no navegador.
