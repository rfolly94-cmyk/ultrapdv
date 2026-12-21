# TEF PayGo pelo ultrapdv.app em vários computadores: arquitetura recomendada

Aprovada em 21/12/2026 e **implementada localmente (fases A, B, C e a parte de telas da E), em commit local e sem publicação.** Resultados, implantação, reversão e roteiro físico em `docs/tef-nuvem-implantacao.md`. As fases D e F dependem de PinPad e da PayGo. As seções abaixo descrevem a situação **antes** da implementação. Atualiza `docs/plano-tef-nuvem.md`, aprovado em 16/12/2026, com o que mudou desde então: terminais pareados com TPM, prova assinada, venda assinada e caixa por operador.

## 1. Resumo

O servidor na Vercel não alcança o Connector, que só escuta no computador do caixa. A solução é o **navegador do próprio caixa levar mensagens assinadas** entre os dois:

1. O servidor confere tudo, grava a operação e assina uma autorização para **uma** cobrança.
2. O navegador entrega a autorização ao Connector daquele computador, em `127.0.0.1:18181`.
3. O motor confere a assinatura, cobra e confirma pelo fluxo atual.
4. O motor assina o resultado lido do journal, com a chave do TPM.
5. O servidor confere e só então aceita o pagamento na venda.

O navegador só transporta: mudar valor, empresa, terminal ou resultado invalida a assinatura. Cada computador fala apenas com o próprio Connector, então um caixa não aciona o PinPad de outro.

`MotorPayGo` (sequência de chamadas à PGWebLib, confirmação e recuperação), a PGWebLib e o formato dos journals **não mudam**.

## 2. O que já existe

| Peça | Situação |
|---|---|
| Navegador falando com o Connector a partir de `https://ultrapdv.app` | Funciona: os Terminais 1 e 3 foram pareados pelo site publicado em 20/12/2026 |
| Chave do computador no TPM e prova assinada | Em produção |
| Venda assinada pelo computador | Publicada, com a opção desligada |
| Formato da autorização e do resultado, em TypeScript e C# | Escrito e testado; não ligado a nada |
| `tef_motor_operacoes`: operação gravada antes da cobrança, uma aberta por terminal | No banco, vazia |
| Aprovação de produção por terminal | No banco e no código |
| Cobrança, resultado assinado, retomada | **Falta** |

Seis arquivos do servidor ainda chamam `127.0.0.1`: as rotas `motor` e `motor/producao`, `finalizacao.ts`, `sinais-cobranca.ts`, `politica-empresa-servidor.ts` e `comprovante-cancelamento-servidor.ts`.

## 3. Mudanças em relação ao plano de 16/12

### 3.1 Uma só identidade por computador

O plano previa um pareamento próprio do TEF (`ChaveTerminal`), com chave em software. Hoje existe a identidade do terminal (`IdentidadeComputador`), no TPM, que detecta cópia. **Usar só a segunda.** O caixa é pareado uma vez, em Configurações > Terminais, e ninguém usa o pareamento do TEF hoje.

O cadastro do TEF e o do terminal têm identificadores diferentes e se ligam pelo computador. Essa ligação passa a ser gravada e conferida.

### 3.2 Ponto de captura por terminal

Hoje a configuração guarda um ponto de homologação e um de produção **por empresa**, e o de homologação é enviado a qualquer computador que instale. O segundo caixa receberia o ponto do primeiro.

Nova tabela de pontos, por empresa, terminal e ambiente:

- um ponto ativo por terminal e ambiente;
- o mesmo ponto nunca ativo em dois terminais, nem em duas empresas;
- situação: cadastrado, instalado, aguardando liberação da PayGo, desativado;
- a instalação usa somente o ponto daquele terminal; sem ponto cadastrado, não instala;
- o ponto atual da empresa vai para o Terminal 1, sem reinstalar.

### 3.3 A operação aponta para o caixa

`tef_motor_operacoes` guarda empresa, usuário e terminal TEF. Falta gravar o **terminal do caixa, o caixa e o login**, resolvidos no servidor. Assim o pagamento fica ligado ao operador certo antes mesmo da venda.

- Com o controle de caixa ativo, sem caixa aberto não há autorização.
- No modo independente, o caixa precisa ser do operador e daquele computador.
- Operação aberta, ou pagamento confirmado sem venda, impede fechar **aquele** caixa.
- No modo tradicional o caixa é compartilhado, mas a cobrança continua presa ao computador que cobrou.

### 3.4 Uma sessão da biblioteca por computador

A PayGo não permite usar a biblioteca em vários processos ao mesmo tempo. Hoje o Connector abre um processo por comando e não impede dois simultâneos: a reserva do PinPad existe só na memória de cada processo. A recuperação feita antes da venda cobre boa parte dos casos da mesma empresa, mas **não** duas empresas no mesmo computador nem dois cliques no mesmo instante. Isto vem da leitura do código; não foi reproduzido com PinPad.

Correção: uma trava única por computador no Connector e outra, do Windows, no motor. Quem chega depois recebe "maquininha em uso", sem abrir a biblioteca.

### 3.5 Gravação de arquivos

Causa comprovada da falha intermitente (seção 8). O mesmo padrão é usado nos journals, que são regravados a cada 5 segundos durante a cobrança. Corrigir **antes** da nuvem, porque o navegador passará a consultar o motor com mais frequência.

## 4. Fluxo da venda

```
 Servidor (Vercel)            Navegador do caixa          Connector + motor
   │                               │── 1. pede desafio ────────►│
   │◄─ 2. cobrar (venda assinada) ─│◄── desafio ────────────────│
   │ confere e grava a operação    │                            │
   │── 3. autorização assinada ───►│── 4. entrega ─────────────►│ confere
   │                               │◄── 5. cartão, senha, QR ──►│ cobra e confirma
   │                               │◄── 6. resultado assinado ──│ lê o journal
   │◄─ 7. resultado ───────────────│                            │
   │ confere: "confirmada"         │                            │
   │◄─ 8. finaliza a venda ────────│                            │
   │ venda + vínculo no banco      │                            │
   │── 9. ordem de vínculo ───────►│───────────────────────────►│ grava no journal
```

No passo 2 o servidor confere sessão, permissão, plano, terminal pareado e ativo, caixa, ponto do terminal, aprovação de produção, valores e estoque da venda, e ausência de operação aberta naquele terminal.

A autorização vale uma vez, por 2 minutos contados pelo Connector, e cobre a confirmação da mesma cobrança. Nenhuma função da Vercel fica esperando o cliente digitar a senha. A senha digitada na tela vai direto ao Connector e deixa de passar pela nuvem.

### Comandos

| Grupo | Regra |
|---|---|
| Vender, cancelar, administrar | Autorização assinada |
| Instalar, configurar, testar PinPad | Autorização assinada; só administrador em produção |
| Confirmar e recuperar o que já começou | Aceitos no próprio computador, sem internet nem plano |
| Consultar | Aceito no computador; para o servidor, só resposta assinada |

Depois que uma empresa passa ao modo nuvem naquele computador, o Connector **deixa de aceitar cobrança sem autorização** para ela. Sem isso, outro programa poderia usar o caminho antigo.

## 5. Isolamento

| Entre | Como |
|---|---|
| Empresas | Empresa da sessão, dentro da assinatura; chave, pasta, ponto e operações separados |
| Terminais da mesma empresa | Uma operação aberta **por terminal**: a pendência do Caixa 1 não bloqueia o Caixa 2 |
| Homologação e produção | Ambiente assinado nos dois sentidos; pastas e pontos separados |
| Empresas no mesmo computador | Uma chave por empresa; uso alternado do PinPad pela trava da seção 3.4 |
| Vendas | Um pagamento só entra em uma venda, garantido por índice único no banco |

Cancelamento: a PayGo pede os dados originais, que estão no journal do computador que cobrou. A tela mostrará em qual terminal cancelar.

## 6. Falhas e recuperação

| Falha | O que acontece |
|---|---|
| Internet cai antes da autorização | Nada é cobrado |
| Internet cai durante a cobrança | O motor termina sozinho; o resultado é entregue quando a conexão voltar |
| Aba fechada depois do pagamento | Ao abrir o PDV, aparece "pagamento sem venda" com os itens salvos |
| Computador desliga | O motor recupera ao ligar, pelas regras atuais; o servidor mantém só aquele terminal bloqueado |
| Resposta perdida | A operação fica "desconhecida". Nunca é tratada como recusa e não cobra de novo |
| Recusa do cartão | A nova tentativa tem número próprio e só é liberada com prova de que a anterior não foi paga |
| Venda recusada após o pagamento | O pagamento fica reservado à mesma venda; corrige-se e conclui-se sem cobrar |

A recuperação no computador é automática. O registro na nuvem acontece quando o UltraPDV for aberto nele. Se ninguém abrir, a operação continua aberta e o painel do administrador a mostra.

Regra que protege contra cobrança tardia: antes de provar "não existe cobrança com esta chave", o Connector invalida os desafios em aberto. Só então o servidor pode expirar a operação.

## 7. Requisitos da PayGo

Documentação oficial, consultada em 21/12/2026:

| Regra | Fonte | Efeito aqui |
|---|---|---|
| Reativar o ponto ou ativar em outra máquina exige liberação da PayGo | [Liberação](https://paygodev.readme.io/docs/libera%C3%A7%C3%A3o-do-ponto-de-captura-pdc) | Um ponto por terminal; trocar computador segue esse pedido |
| Se o ponto for reinstalado com transação pendente, ela continua pendente, mas deixa de impedir novas vendas | [FAQ](https://paygodev.readme.io/docs/faq-geral.md) | Nunca reinstalar com pendência: o bloqueio sumiria e a cobrança ficaria sem solução |
| A biblioteca não é usada por vários processos ao mesmo tempo | [Fluxo operacional](https://paygodev.readme.io/docs/fluxo-operacional) | Seção 3.4 |
| Confirmação e cancelamento usam os dados da transação original | [Funções](https://paygodev.readme.io/docs/6-fun%C3%A7%C3%B5es-da-biblioteca.md) | Dados sempre lidos do journal |

Os exemplos oficiais mostram **dois pontos (85530 e 86132) no mesmo CNPJ**, portanto um estabelecimento pode ter mais de um. Não encontramos uma frase que obrigue um ponto por computador. É a leitura mais segura, e **precisa de confirmação por escrito da PayGo**, com as perguntas de `docs/fase5-piloto-e-liberacao.md`, seção 3. Acrescente: "a mudança do transporte, sem alterar as chamadas à biblioteca, exige nova homologação?"

## 8. Falha intermitente do motor: causa

- **Sintoma:** com o computador carregado, `File.Move` falha com "acesso negado" em `IdentidadeComputador.Gravar`.
- **Causa:** `IdentidadeComputador.Abrir` lê o arquivo fora da trava. Enquanto um processo lê, o Windows não deixa outro substituir o arquivo.
- **Prova:** programa isolado com o mesmo padrão, 800 gravações com três leitores.

| Leitura e gravação | Erros |
|---|---|
| Como está hoje | 122 gravações e 70 leituras |
| Só leitura compartilhada | 109 gravações |
| Só repetir a gravação | 77 leituras |
| **As duas correções juntas** | **Nenhum** |

- **Efeito hoje:** a identificação do terminal falha e pode ser repetida.
- **Risco maior:** `RepositorioJournal` usa o mesmo padrão. Se a falha cair na gravação de uma cobrança em andamento, a operação vai para recuperação e bloqueia aquele terminal. O código não cobra de novo, mas o operador para. Não foi observado em venda.
- **Correção:** ler permitindo a substituição e repetir a gravação por até 2 segundos, em `IdentidadeComputador` e `RepositorioJournal`. Não toca nas chamadas à PayGo, mas muda o executável: exige Connector novo e validação básica da homologação.

## 9. Fases

Cada fase, migration, publicação, instalador e teste com a PayGo pede autorização própria.

| Fase | Entrega | Pronto quando |
|---|---|---|
| **A. Motor firme** | Gravação de arquivos e trava única por computador | Teste intermitente passa repetidas vezes sob carga; dois processos nunca abrem a biblioteca juntos |
| **B. Servidor e banco** | Pontos por terminal, operação ligada ao caixa, autorização e resultado | Três terminais e duas empresas simulados em banco local, com cada falha da seção 6 |
| **C. Connector e PDV** | Comandos assinados, transporte pelo navegador, retomada | Venda completa com biblioteca simulada, sem cobrança dupla nem pagamento perdido |
| **D. Homologação** | Um computador pelo ultrapdv.app e depois os Terminais 1 e 3 juntos | Roteiro com dois PinPads aprovado |
| **E. Administração** | Instalação, PinPad, cancelamento e painel de pagamentos sem venda | Roteiro da PayGo cumprido |
| **F. Piloto em produção** | Uma empresa: um caixa, depois dois | Todas as operações batem com o extrato da PayGo |

As fases A e C saem em **um só Connector novo**, para validar a homologação uma vez.

**Retorno:** o modo é por empresa e volta para o atual só sem operação aberta. Para quem usa o site, voltar significa ficar sem TEF integrado, com maquininha separada.

## 10. Limites que permanecem

- Quem tem controle total do Windows do caixa pode alterar os journals ou pedir assinaturas ao Connector. A conferência com o extrato da PayGo continua necessária.
- Chrome e Edge no Windows. Outros navegadores não foram testados.
- A chave é do usuário do Windows que pareou.
- O navegador precisa estar aberto para iniciar uma cobrança.
- Mobile continua fora: não tem terminal nem Connector.

## 11. Decisões

| # | Decisão | Recomendação |
|---|---|---|
| 1 | Navegador como transporte, com mensagens assinadas | Sim |
| 2 | Usar o pareamento com TPM já existente e abandonar o pareamento próprio do TEF | Sim |
| 3 | Exigir computador pareado para o TEF também no modo tradicional | Sim. Dinheiro, PIX e fiado não mudam |
| 4 | Um ponto por terminal, bloqueado em dois lugares | Sim, com confirmação da PayGo |
| 5 | O Connector entregar resultados à nuvem sem o navegador | Não agora. Reavaliar depois do piloto |

A chave de assinatura do servidor precisa ser criada por você na Vercel, uma para homologação e outra para produção. Ela nunca passa pelo repositório nem pelo chat.
