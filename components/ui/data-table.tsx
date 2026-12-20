import type { ReactNode } from "react";

export function DataTable({
  children,
  minWidth = 900,
  layout = "auto",
}: {
  children: ReactNode;
  minWidth?: number;
  /** "fixo": table-layout fixed, com larguras definidas num <colgroup>. */
  layout?: "auto" | "fixo";
}) {
  const fixo = layout === "fixo";
  return (
    <div className="updv-table-shell">
      <div className={fixo ? "updv-table-scroll updv-table-scroll-fixo" : "updv-table-scroll"}>
        <table className={fixo ? "updv-table updv-table-fixo" : "updv-table"} style={{ minWidth }}>
          {children}
        </table>
      </div>
    </div>
  );
}

export function DataTableEmpty({
  colSpan,
  children,
}: {
  colSpan: number;
  children: ReactNode;
}) {
  return (
    <tr>
      <td colSpan={colSpan} className="updv-table-empty">
        {children}
      </td>
    </tr>
  );
}
