# Múltiplos caixas

Plano aprovado em 19/12/2026. Cada fase só começa com autorização.

| Fase | Escopo | Situação |
|---|---|---|
| 1 | Segurança e integridade financeira | Validada: 23 testes aprovados em 20/12/2026. Faltam publicação e `20261219130000` |
| 2 | Terminais e identificação pelo Connector | Implementada. Migration aplicada em 20/12/2026 e validada no localhost; código sem commit nem deploy |
| 3 | Sessão de caixa por terminal e operador | Planejada |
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
- O primeiro computador com Connector vira terminal sozinho ao abrir PDV, Caixa ou a tela de Terminais. Depois disso, o computador de quem tem `configuracoes.editar_empresa` também entra ativo; os demais ficam pendentes. Sem Connector, sempre depende de autorização.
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
