import type { GrupoFiscalGeranetFonte } from "@/lib/fiscal/geranet/montar-item";
import type {
  GrupoFiscalVivo,
  ProdutoFiscalVivo,
  ProdutoVivo,
} from "@/lib/fiscal/snapshot-tributario-venda";

import { aplicarMotorTributarioNaEmissao } from "./aplicar-emissao";
import { baseTributariaDoItem } from "./base-tributaria";
import { carregarRegrasMatrizEmpresa, carregarTpRegimeIbscbsEmpresa } from "./carregar-regras";
import type { ContextoOperacaoFiscal, Crt, ResultadoItemTributacao } from "./tipos";

/**
 * Motor tributário para rotas sem venda/snapshot (emissão avulsa de produto e
 * pré-visualizações): a regra base é o grupo fiscal ATUAL do produto, no
 * mesmo formato do snapshot, e a matriz da empresa é aplicada por cima.
 * Mesmo núcleo das emissões de venda: NF-e e NFC-e não divergem.
 *
 * O CFOP da base segue a operação escolhida pela rota (interna ou
 * interestadual), para que a pré-visualização sem UF de destino não troque o
 * CFOP; regras por UF de destino só casam quando a UF é conhecida.
 */
export async function aplicarMotorAoGrupoVivo(p: {
  cliente: unknown;
  empresaId: string;
  crt: number;
  ufEmitente: string;
  modelo: "55" | "65";
  ambiente: "1" | "2";
  dataEmissao: string;
  operacao: "interna" | "interestadual";
  ufDestino?: string | null;
  indicadorIe?: "1" | "2" | "9" | null;
  consumidorFinal?: boolean;
  ipiIndustrial?: boolean;
  grupo: GrupoFiscalVivo & Record<string, unknown>;
  fiscalProduto: ProdutoFiscalVivo | null;
  produto: ProdutoVivo & { id?: string | null; nome?: string | null };
  quantidade?: number | string | null;
  valorUnitario?: number | string | null;
  desconto?: number | string | null;
}): Promise<
  | {
      ok: true;
      grupo: GrupoFiscalGeranetFonte;
      cfop: string;
      tpRegimeIbscbs: string | null;
      contexto: ContextoOperacaoFiscal;
      resultado: ResultadoItemTributacao;
      avisos: string[];
    }
  | { ok: false; mensagem: string }
> {
  let regras;
  let tpRegimeIbscbs: string | null;
  try {
    [{ regras }, tpRegimeIbscbs] = await Promise.all([
      carregarRegrasMatrizEmpresa(p.cliente as Parameters<typeof carregarRegrasMatrizEmpresa>[0], p.empresaId),
      carregarTpRegimeIbscbsEmpresa(p.cliente as Parameters<typeof carregarTpRegimeIbscbsEmpresa>[0], p.empresaId),
    ]);
  } catch (error) {
    return { ok: false, mensagem: error instanceof Error ? error.message : "Não foi possível carregar a tributação da empresa." };
  }

  const base = baseTributariaDoItem({ grupo: p.grupo, fiscalProduto: p.fiscalProduto, produto: p.produto });
  if (!base) return { ok: false, mensagem: "Grupo Fiscal não encontrado ou inativo." };
  const cfopOperacao = String(
    (p.operacao === "interestadual" ? p.grupo.cfop_interestadual : p.grupo.cfop_interno) ?? ""
  ).trim();

  const ufEmitente = String(p.ufEmitente ?? "").toUpperCase();
  const ufDestino =
    String(p.ufDestino ?? "").toUpperCase() || (p.operacao === "interna" ? ufEmitente : "");
  const contexto: ContextoOperacaoFiscal = {
    empresaId: p.empresaId,
    crt: p.crt as Crt,
    ufEmitente,
    modelo: p.modelo,
    tipoNota: "1",
    finalidade: "1",
    dataEmissao: p.dataEmissao,
    ambiente: p.ambiente,
    tpRegimeIbscbs,
    ipiIndustrial: p.ipiIndustrial === true,
    destinatario: {
      uf: ufDestino || null,
      indicadorIe: p.indicadorIe ?? "9",
      consumidorFinal: p.consumidorFinal ?? true,
    },
  };

  const aplicado = aplicarMotorTributarioNaEmissao({
    contexto,
    regras,
    item: {
      indice: 1,
      produtoId: p.produto.id ? String(p.produto.id) : null,
      descricao: p.produto.nome ? String(p.produto.nome) : null,
      snapshot: cfopOperacao
        ? { ...base, cfop: cfopOperacao, cfop_interno: cfopOperacao, cfop_interestadual: cfopOperacao }
        : base,
      quantidade: p.quantidade ?? 1,
      valorUnitario: p.valorUnitario ?? undefined,
      desconto: p.desconto ?? 0,
    },
  });
  if (!aplicado.ok) return { ok: false, mensagem: aplicado.mensagem };
  return {
    ok: true,
    grupo: aplicado.grupo,
    cfop: aplicado.cfop,
    tpRegimeIbscbs,
    contexto,
    resultado: aplicado.resultado,
    avisos: aplicado.avisos,
  };
}
