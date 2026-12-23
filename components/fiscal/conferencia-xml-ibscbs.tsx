import type { ConferenciaXmlIbscbs } from "@/lib/fiscal/reforma/conferir-xml-emissao";

/** Resultado da conferência do XML autorizado (IBS/CBS). Informativo: não reenvia nada. */
export function ConferenciaXmlIbscbsAviso({ conferencia }: { conferencia: ConferenciaXmlIbscbs | null }) {
  if (!conferencia || conferencia.ok) return null;
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-950">
      <p className="font-semibold">Conferência do XML autorizado: IBS/CBS com divergência</p>
      <p className="mt-1">
        A nota continua autorizada e não será reenviada. Leve estes pontos à contabilidade; a correção, se couber, é por
        carta de correção ou NF-e complementar.
      </p>
      <ul className="mt-1 list-disc pl-5">
        {conferencia.divergencias.slice(0, 10).map((divergencia, indice) => (
          <li key={indice}>
            {divergencia.item ? `Item ${divergencia.item}: ` : ""}
            {divergencia.mensagem}
            {divergencia.rejeicao ? ` (rejeição ${divergencia.rejeicao})` : ""}
          </li>
        ))}
      </ul>
      {conferencia.divergencias.length > 10 && (
        <p className="mt-1 text-xs">E mais {conferencia.divergencias.length - 10} ponto(s).</p>
      )}
    </div>
  );
}
