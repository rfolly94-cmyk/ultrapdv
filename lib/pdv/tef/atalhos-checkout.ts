import { classificarFormaTef, type FormaTef } from "@/lib/pdv/tef/regras";

export type FormaAtalhoTef = FormaTef & {
  id: string;
  permite_parcelamento?: boolean | null;
  ordem?: number | null;
};

export type OpcaoCreditoTef = {
  codigo: "avista" | "parcelado";
  rotulo: string;
};

function chaveForma(forma: FormaTef) {
  return `${forma.codigo ?? ""} ${forma.tipo ?? ""} ${forma.nome ?? ""}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export const MENSAGEM_PIX_MAQUININHA_SEM_REGISTRO =
  "O PIX pela maquininha ainda não pode ser registrado na venda. Nenhuma cobrança foi iniciada. Escolha outra forma de pagamento.";

export const MENSAGEM_PIX_MAQUININHA_SEM_COMPROVACAO =
  "O PIX pela maquininha precisa da confirmação da maquininha para este valor. A venda não foi registrada.";

const CHAVE_MOTOR_PIX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:pix:(\d+)$/i;

/**
 * A chave do motor TEF comprova um PIX da maquininha deste valor exato.
 * Só confere o formato: a existência da operação no journal é conferida por
 * validarTefNaFinalizacao antes da gravação.
 */
export function chaveMotorComprovaPixMaquininha(
  chave: string | null | undefined,
  valorCentavos: number
) {
  const encontrada = CHAVE_MOTOR_PIX.exec(String(chave ?? "").trim());
  return Boolean(
    encontrada &&
      Number.isSafeInteger(valorCentavos) &&
      valorCentavos > 0 &&
      Number(encontrada[1]) === valorCentavos
  );
}

export function ehPixMaquininha(forma: FormaTef | null | undefined) {
  if (!forma || forma.permite_fiado === true) return false;
  const chave = chaveForma(forma);
  if (!chave.includes("pix")) return false;
  if (
    chave.includes("geranet") ||
    chave.includes("bank") ||
    chave.includes("qr") ||
    chave.includes("dinamico") ||
    chave.includes("estatico") ||
    chave.includes("local")
  ) {
    return false;
  }
  return chave.includes("maquininha") || chave.includes("paygo") || (chave.includes("c6") && chave.includes("pay"));
}

export function escolherFormaTef<T extends FormaAtalhoTef>(formas: T[], modalidade: "debito" | "credito") {
  const candidatas = formas
    .filter((forma) => classificarFormaTef(forma) === modalidade)
    .slice()
    .sort((a, b) => {
      const peso = (forma: T) => (chaveForma(forma).includes("c6") ? 0 : 1);
      const porNome = peso(a) - peso(b);
      if (porNome !== 0) return porNome;
      return (a.ordem ?? 99) - (b.ordem ?? 99);
    });
  return candidatas[0] ?? null;
}

export function escolherPixMaquininha<T extends FormaAtalhoTef>(formas: T[]) {
  const candidatas = formas
    .filter((forma) => ehPixMaquininha(forma))
    .slice()
    .sort((a, b) => (a.ordem ?? 99) - (b.ordem ?? 99));
  return candidatas[0] ?? null;
}

export function opcoesCreditoTef(forma: FormaAtalhoTef | null): OpcaoCreditoTef[] {
  if (!forma || classificarFormaTef(forma) !== "credito") return [];
  const opcoes: OpcaoCreditoTef[] = [{ codigo: "avista", rotulo: "À vista" }];
  if (forma.permite_parcelamento === true) {
    opcoes.push({ codigo: "parcelado", rotulo: "Parcelado no PinPad" });
  }
  return opcoes;
}

export function modalidadePinpadDaForma(forma: FormaTef | null | undefined): "debito" | "credito" | "pix" | null {
  const cartao = classificarFormaTef(forma);
  if (cartao) return cartao;
  if (ehPixMaquininha(forma)) return "pix";
  return null;
}
