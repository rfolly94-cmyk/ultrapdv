import type { PapelImpressao } from "./tipos";
import type {
  AlinhamentoLogoRecibo,
  TamanhoLogoRecibo,
} from "./logo-recibo-personalizada";

/** Caixa da logo na bobina. Sem dependências de Node: serve à tela e ao PDF. */
export function caixaLogoTermica(input: {
  papel: PapelImpressao;
  larguraPx: number;
  alturaPx: number;
  larguraPagina: number;
  margem: number;
  alinhamento?: AlinhamentoLogoRecibo;
  tamanho?: TamanhoLogoRecibo;
}) {
  const area = input.larguraPagina - input.margem * 2;
  const tamanho = input.tamanho === "pequena" || input.tamanho === "grande"
    ? input.tamanho
    : "media";
  const fatorW = tamanho === "pequena" ? 0.45 : tamanho === "grande" ? 0.9 : 0.7;
  const maxH =
    input.papel === "58mm"
      ? tamanho === "pequena"
        ? 24
        : tamanho === "grande"
          ? 48
          : 36
      : input.papel === "80mm"
        ? tamanho === "pequena"
          ? 32
          : tamanho === "grande"
            ? 64
            : 48
        : tamanho === "pequena"
          ? 48
          : tamanho === "grande"
            ? 96
            : 64;
  const maxW =
    input.papel === "a4"
      ? Math.min(tamanho === "grande" ? 220 : tamanho === "pequena" ? 110 : 160, area)
      : Math.max(24, area * fatorW);
  const escala = Math.min(
    maxW / Math.max(input.larguraPx, 1),
    maxH / Math.max(input.alturaPx, 1),
    1
  );
  const w = input.larguraPx * escala;
  const h = input.alturaPx * escala;
  const x =
    input.alinhamento === "esquerda"
      ? input.margem
      : input.alinhamento === "direita"
        ? input.larguraPagina - input.margem - w
        : (input.larguraPagina - w) / 2;
  return { w, h, x };
}
