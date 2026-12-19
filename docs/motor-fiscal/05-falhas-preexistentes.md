# As 19 falhas preexistentes da suíte web

Data: 18/12/2026. Suíte: `node --import ./lib/pdv/tef/register.mjs --test $(find lib -name "*.test.ts")`.

- **Linha de base** (antes das Fases 2 e 4): 2592 testes, 19 falhas.
- **Depois das Fases 2 e 4:** as mesmas 19 falhas, com nomes idênticos (diff vazio).
  - Os testes novos das fases passam.
  - Nenhum teste existente foi enfraquecido. A única alteração em teste antigo é o contrato do IPI (ver item 3 do relatório da Fase 2), que ficou **mais rígido**: nenhum campo fora da OpenAPI é tolerado.

Todas as 19 são testes que leem **o texto do código-fonte** (regex/`includes`), exceto quando indicado. Nenhuma indica, por si, defeito de comportamento. Elas descrevem trechos que foram reescritos depois que o teste foi escrito, principalmente no commit `c99e186` ("corrigir TEF produção, finalização PDV e emissão NFC-e") e na evolução do Connector (1.3.19 → 1.3.63).

**Decisão:** não alterar os testes nem o código nesta etapa. Cada falha precisa de revisão do responsável pelo módulo (PDV/TEF/impressão) para decidir entre duas saídas: atualizar o teste para o novo texto, se o comportamento foi preservado, ou restaurar a garantia, se ela se perdeu. Isso está fora do escopo fiscal das Fases 2 e 4 e envolve o TEF, que não deve ser alterado.

| # | Teste (arquivo) | O que o teste procura | Situação atual | Classificação |
|---|---|---|---|---|
| 1 | mapa: rotas de emissão claimam antes da Geranet (`lib/fiscal/estresse-homologacao.test.ts`) | `await chamarGeranet` depois do claim em `nfce-emitir-venda` | A rota chama `chamarGeranet({` por uma referência tipada, sem o texto `await chamarGeranet`. O claim (`claimTentativaEmissaoFiscal`) continua antes da chamada (linhas ~1940 e ~1974). | Texto mudou; a ordem claim → Geranet está preservada |
| 2 | PDV reutiliza a rota de NFC-e 65 (`lib/fiscal/nfce/nfce-automatica-pdv.test.ts`) | `if (emitirNfceAutomaticoPdv)` / `if (!emitirNfceAutomaticoPdv)` no `pdv-shell` | A decisão passou para `decidirEmissaoAposConfirmacao({ emitirAutomatico: … })` (c99e186) | Texto mudou (refatoração) |
| 3 | CASO 9: PDV com nfce=false não chama Geranet (`lib/plataforma/entitlements/fiscal.test.ts`) | mesmo padrão do item 2 | idem | Texto mudou |
| 4 | PDV não dá rollback se a impressão falhar (`lib/impressao/impressao.test.ts`) | `if (!emitirNfceAutomaticoPdv)` | idem | Texto mudou |
| 5 | agente local escuta só 127.0.0.1 (`lib/impressao/impressao.test.ts`) | versão do Connector `1.3.19` | versão atual `1.3.63` | Valor fixo desatualizado (não é texto de código) |
| 6 | impressão de teste, venda e reimpressão pelo mesmo PDF (`lib/impressao/logo-recibo.test.ts`) | `pdv-shell.tsx` cita `/api/impressao/recibo/` | a rota existe e é usada por Vendas e pelo painel de recibo; o `pdv-shell` passou a imprimir pelo painel compartilhado (`painel-recibo-impressao.tsx`), sem citar a URL | Texto mudou; o PDF compartilhado continua (a parte de comportamento do teste passa) |
| 7 | PDV, Vendas e API compartilham o mesmo motor (`lib/impressao/recibo-layout.test.ts`) | `pdv-shell.tsx` cita `/api/impressao/recibo/` | idem ao item 6 | Texto mudou |
| 8 | o F2 mede o caminho real (`lib/pdv/desempenho/cronometro-finalizacao.test.ts`) | marcador `tef_pagamento` | o marcador saiu em c99e186 | Texto mudou; pedir ao dono do PDV para confirmar a medição |
| 9 | 11. frontend bloqueia (`lib/pdv/pagamentos-teto.test.ts`) | `disabled={isPending \|\| totalCentavos <= 0 \|\| avaliacaoPagamentos.bloqueado}` | expressão do botão reescrita | Texto mudou; confirmar que o bloqueio do teto continua |
| 10 | servidor exige evidência assinada; NFC-e 38/39/40 (`lib/pdv/tef/ambiente-transacao.test.ts`) | `reconciliacao` no trecho analisado | trecho reescrito, a palavra não aparece na janela | Texto mudou; TEF, **não alterar** |
| 11 | instalação comprovada com agente parado (`lib/pdv/tef/assistente-instalacao.test.ts`) | rótulo "Download e status do Connector" | rótulo alterado | Texto de UI mudou |
| 12 | a inicialização explícita envia só "inicializar" (`lib/pdv/tef/inicializacao-biblioteca.test.ts`) | `prepararInicializacaoBiblioteca` | função removida/renomeada em c99e186 (motor C#) | Texto mudou; TEF |
| 13 | o assistente só chama instalar após a decisão (`lib/pdv/tef/instalacao-controlada.test.ts`) | `procedimentoOficialConfirmado: false` | removido em c99e186 | Texto mudou; TEF |
| 14 | empresas e produção isoladas da homologação (`lib/pdv/tef/instalacao-homologacao.test.ts`) | `reinstalacaoAutorizada` | removido em c99e186 | Texto mudou; TEF, revisar garantia |
| 15 | pinpad conectado não vira homologação (`lib/pdv/tef/pinpad-diagnostico.test.ts`) | rótulo `Automática · utilizada COM8` | rótulo atual `busca automatica · utilizada porta 8` | Texto de UI mudou |
| 16 | diagnóstico resolve a empresa na sessão (`pinpad-diagnostico.test.ts`) | o bloco `prepararAcessoPinpad` não contém `empresa_id` | o bloco passou a conter o texto `empresa_id`, além de `resolverContextoAutorizadoEmpresa` | Revisar: precisa confirmar que é filtro de consulta e que a empresa não vem do navegador |
| 17 | Connector 1.3.19 sem porta manual nem COM7 (`pinpad-diagnostico.test.ts`) | além de rotas/COM7 ausentes no Connector (essas verificações passam), exige que `tef-agent/UltraPDVTef.lpr` não exista | o arquivo do experimento Pascal antigo ainda está no repositório (`tef-agent/` é experimento anterior, segundo o CLAUDE.md) | Resíduo de repositório; não há rota nem porta manual. Remover ou não o experimento é decisão do responsável pelo TEF |
| 18 | migration separa os servidores PayGo (`lib/pdv/tef/servidor-paygo.test.ts`) | `print-agent/src/server.mjs` sem `fetch(`/`http.request`/`net.connect` | o Connector atual faz chamadas de rede (TEF em nuvem/pareamento, commits 9016dd0 e b0bc6fd) | Premissa antiga do teste; revisar com a arquitetura TEF em nuvem |
| 19 | histórico aceita saldo negativo só se a empresa permite (`lib/pdv/venda-sem-estoque.test.ts`) | `const estoque = await` antes de `if (usarLivroCaixa)` em `app/pdv/actions.ts` | ordem textual mudou em c99e186 | Texto mudou; confirmar a ordem estoque → caixa |

## Atenção para o responsável

- Os itens **16 e 18** tocam garantias de segurança:
  - empresa vinda da sessão;
  - o Connector não abrir rede de forma indevida.

  Eles merecem revisão humana antes de qualquer ajuste de teste.
- Os itens **10, 12, 13 e 14** pertencem ao TEF. Pela restrição desta etapa ("não alterar o TEF"), ficam documentados e intocados.
