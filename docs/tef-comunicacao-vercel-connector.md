# TEF: comunicação entre Vercel, navegador e Connector

Situação em 16/12/2026. Este documento registra o problema; nenhuma mudança de arquitetura foi feita.

## O problema

Na cobrança TEF, quem chama o Connector é o **servidor Next.js**, não o navegador:

```
navegador ──(1) GET 127.0.0.1:18181/health──────────► Connector   (descoberta: funciona)
navegador ──(2) POST /api/pdv/tef/motor { origem }──► servidor Next.js
servidor  ──(3) POST http://127.0.0.1:18181/tef/csharp ──► ???
```

Com o Next.js rodando no próprio computador do caixa, o passo 3 chega ao Connector. Na Vercel, `127.0.0.1` é a própria função na nuvem: não existe Connector ali e a chamada falha.

Consequência: **pela análise do código, o TEF não funciona em `https://ultrapdv.app`**, só com o Next.js local. Isso não foi testado em produção. A impressão não tem o problema, porque o navegador fala direto com o Connector.

## Onde ocorre

| Arquivo | Linhas | Uso |
|---|---|---|
| `app/api/pdv/tef/motor/route.ts` | 58, 106, 176 | pendências, vínculo, venda, confirmação, recuperação, administração |
| `app/api/pdv/tef/motor/producao/route.ts` | 91, 144 | instalação, configuração e PinPad de produção |
| `lib/pdv/tef/finalizacao.ts` | 59, 616 | consulta e vínculo da operação na finalização da venda |
| `lib/pdv/tef/sinais-cobranca.ts` | 33 | sinais que liberam ou bloqueiam a cobrança |
| `lib/pdv/tef/politica-empresa-servidor.ts` | 161 | consulta ao mudar a política da empresa |

## Efeito esperado na nuvem

- A falha ocorre antes de chegar ao motor, portanto nenhuma cobrança é iniciada.
- `sinais-cobranca` fica sem resposta e a política não libera a cobrança.
- Pendências financeiras locais não podem ser consultadas nem recuperadas pela tela.
- A rota do motor espera até 300 s. O limite de duração da função na Vercel também precisa ser considerado.

## Por que não basta o navegador chamar o Connector

Hoje o servidor lê a resposta do motor diretamente. Se o navegador passar a transportá-la, ela vira dado do cliente. Sem uma prova verificável, alguém poderia:

- informar um pagamento aprovado que não existiu;
- reutilizar a aprovação de outra venda, valor, empresa ou terminal;
- contornar a política de ambiente e de produção, decidida no servidor.

Além disso, `POST /tef/csharp` não autentica o pedido. Ele confere a origem, mas aceita requisições sem `Origin` e de endereços de rede privada.

## O que uma solução precisa preservar

- Connector único, em `127.0.0.1`, porta 18181 (faixa 18181–18190).
- Motor C#, PGWebLib x64 4.1.50.924 e journals atuais.
- Mesma chave com journal existente nunca gera nova cobrança.
- Resultado desconhecido bloqueia e recupera.
- Isolamento por empresa, terminal e ambiente.
- Empresa, valor e ambiente decididos no servidor, nunca pelo navegador.

## Direção a avaliar no plano técnico

1. O servidor valida sessão, permissão, plano e política, e emite uma autorização curta, assinada e de uso único (empresa, terminal, ambiente, comando, valor em centavos e chave).
2. O navegador só transporta essa autorização até o Connector.
3. O Connector confere a assinatura com uma chave pública antes de acionar o motor.
4. O Connector assina o resultado com uma chave do terminal pareado.
5. O servidor verifica assinatura, valor, chave e uso único antes de considerar o pagamento recebido.

A autorização não pode impedir a recuperação de uma operação já iniciada.

Decisões em aberto para o plano:

- pareamento e guarda da chave do terminal;
- compatibilidade com Connectors já instalados;
- queda do navegador entre a cobrança e o registro;
- permissão de acesso à rede local exigida pelo navegador;
- roteiro de homologação.

## Servidor compartilhado na rede local

Verificado em 19/12/2026, para o plano de múltiplos caixas:

- Com o UltraPDV publicado na Vercel, o servidor não alcança o Connector de nenhum caixa. O TEF de múltiplos caixas pela nuvem continua impedido até a mudança descrita acima.
- Rodar o Next em um computador da loja e abrir o sistema nos demais também não resolve: `127.0.0.1` é sempre o computador do servidor. Todos os caixas acionariam o mesmo Connector, com risco de cobrar no PinPad errado.
- O Connector escuta só em `127.0.0.1`. Abrir a porta para a rede não é uma solução aceita.
