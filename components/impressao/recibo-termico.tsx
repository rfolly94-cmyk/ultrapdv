"use client";

import { useEffect, useMemo, useState } from "react";

import { logoUrlUtilizavel } from "@/lib/empresa/logo-url";
import type { AlinhamentoLogoRecibo } from "@/lib/impressao/logo-recibo-personalizada";
import {
  modulosQrRecibo,
  posicionarRecibo,
  textoImprimivelRecibo,
  type ElementoGeo,
} from "@/lib/impressao/recibo-geometria";
import type { BlocoRecibo, PapelRecibo } from "@/lib/impressao/recibo-layout";

function urlImagemRecibo(src?: string | null) {
  const http = logoUrlUtilizavel(src);
  if (http) {
    return http;
  }
  const valor = String(src ?? "").trim();
  return valor.startsWith("blob:") ? valor : null;
}

function justificarLogo(alinhamento: AlinhamentoLogoRecibo) {
  return alinhamento === "esquerda"
    ? "justify-start"
    : alinhamento === "direita"
      ? "justify-end"
      : "justify-center";
}

/** Tamanho real da imagem: a geometria precisa dele, como o PDF. */
function useDimensoesLogo(url: string | null) {
  const [estado, setEstado] = useState<{
    url: string | null;
    dim: { larguraPx: number; alturaPx: number } | null;
  }>({ url: null, dim: null });

  useEffect(() => {
    if (!url) {
      return;
    }
    let ativo = true;
    const imagem = new Image();
    imagem.onload = () => {
      if (ativo) {
        setEstado({
          url,
          dim: { larguraPx: imagem.naturalWidth, alturaPx: imagem.naturalHeight },
        });
      }
    };
    imagem.onerror = () => {
      if (ativo) setEstado({ url, dim: null });
    };
    imagem.src = url;
    return () => {
      ativo = false;
    };
  }, [url]);

  return url && estado.url === url ? estado.dim : null;
}

function QrRecibo({ url, lado }: { url: string; lado: number }) {
  const qr = useMemo(() => {
    try {
      return modulosQrRecibo(url);
    } catch {
      return null;
    }
  }, [url]);
  if (!qr) {
    return null;
  }
  return (
    <svg
      viewBox={`0 0 ${qr.modulos} ${qr.modulos}`}
      width={`${lado}pt`}
      height={`${lado}pt`}
      shapeRendering="crispEdges"
      aria-hidden
    >
      <rect width={qr.modulos} height={qr.modulos} fill="#fff" />
      {qr.pretos.map(([linha, coluna]) => (
        <rect key={`${linha}-${coluna}`} x={coluna} y={linha} width={1} height={1} fill="#111" />
      ))}
    </svg>
  );
}

/**
 * Pré-visualização do recibo comercial. Desenha a mesma geometria do PDF
 * (lib/impressao/recibo-geometria.ts), em pontos, com Arial/Helvetica.
 */
export function ReciboTermico({
  blocos,
  papel,
  logoUrl,
}: {
  blocos: BlocoRecibo[];
  papel: PapelRecibo;
  logoUrl?: string | null;
}) {
  const urlLogo = blocos.some((bloco) => bloco.tipo === "logo")
    ? urlImagemRecibo(logoUrl)
    : null;
  const dimLogo = useDimensoesLogo(urlLogo);
  const [logoFalhou, setLogoFalhou] = useState<string | null>(null);
  const logoValida = urlLogo && dimLogo && logoFalhou !== urlLogo ? dimLogo : null;
  const geometria = useMemo(
    () => posicionarRecibo(blocos, papel, { logo: logoValida }),
    [blocos, papel, logoValida]
  );
  const blocoLogo = blocos.find(
    (bloco): bloco is Extract<BlocoRecibo, { tipo: "logo" }> => bloco.tipo === "logo"
  );

  const margem = geometria.margemPt;
  let topoFaixa = margem;
  const elementos: Array<{ chave: string; topo: number; elemento: ElementoGeo }> = [];
  geometria.faixas.forEach((faixa, indiceFaixa) => {
    faixa.elementos.forEach((elemento, indice) => {
      elementos.push({ chave: `${indiceFaixa}-${indice}`, topo: topoFaixa, elemento });
    });
    topoFaixa += faixa.altura;
  });

  return (
    <div className="mx-auto max-w-full overflow-x-auto">
      <div
        className="mx-auto rounded-sm bg-white text-[#111] shadow-[0_12px_40px_rgba(0,0,0,0.18)] ring-1 ring-[#d6d0c2]"
        style={{
          position: "relative",
          width: `${geometria.larguraPt}pt`,
          height: `${geometria.alturaConteudoPt + margem * 2}pt`,
          fontFamily: "Arial, Helvetica, 'Liberation Sans', sans-serif",
        }}
      >
        {elementos.map(({ chave, topo, elemento }) => {
          if (elemento.tipo === "texto") {
            return (
              <div
                key={chave}
                style={{
                  position: "absolute",
                  left: `${elemento.x}pt`,
                  top: `${topo + elemento.topo}pt`,
                  width: `${elemento.largura}pt`,
                  height: `${elemento.alturaLinha}pt`,
                  lineHeight: `${elemento.alturaLinha}pt`,
                  fontSize: `${elemento.fontePt}pt`,
                  fontWeight: elemento.negrito ? 700 : 400,
                  textAlign:
                    elemento.alinhamento === "direita"
                      ? "right"
                      : elemento.alinhamento === "centro"
                        ? "center"
                        : "left",
                  whiteSpace: "pre",
                }}
              >
                {textoImprimivelRecibo(elemento.texto)}
              </div>
            );
          }
          if (elemento.tipo === "traco") {
            return (
              <div
                key={chave}
                style={{
                  position: "absolute",
                  left: `${elemento.x1}pt`,
                  width: `${elemento.x2 - elemento.x1}pt`,
                  top: `${topo + elemento.y}pt`,
                  borderTop: `0.6pt ${elemento.leve ? "dotted" : "dashed"} #555`,
                }}
              />
            );
          }
          if (elemento.tipo === "logo" && urlLogo) {
            return (
              <div
                key={chave}
                className={`flex ${justificarLogo(blocoLogo?.alinhamento ?? "centro")}`}
                style={{
                  position: "absolute",
                  left: `${margem}pt`,
                  width: `${geometria.larguraUtilPt}pt`,
                  top: `${topo + elemento.topo}pt`,
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={urlLogo}
                  alt=""
                  className="object-contain"
                  style={{ width: `${elemento.w}pt`, height: `${elemento.h}pt` }}
                  onError={() => setLogoFalhou(urlLogo)}
                />
              </div>
            );
          }
          if (elemento.tipo === "qr") {
            return (
              <div
                key={chave}
                style={{
                  position: "absolute",
                  left: `${elemento.x}pt`,
                  top: `${topo + elemento.topo}pt`,
                }}
              >
                <QrRecibo url={elemento.url} lado={elemento.lado} />
              </div>
            );
          }
          return null;
        })}
      </div>
    </div>
  );
}
