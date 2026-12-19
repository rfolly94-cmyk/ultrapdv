import { NextRequest, NextResponse } from "next/server";

import {
  executarImportacao,
  MAXIMO_BYTES_IMPORTACAO,
  planejarImportacao,
} from "@/lib/fiscal/tabelas-oficiais/importar";
import { ErroMaster, exigirMaster } from "@/lib/master/exigir-master";
import { ErroAdminPlataforma } from "@/lib/plataforma/contexto";

/**
 * Importação de tabela fiscal oficial (global, compartilhada).
 *
 * Só Master da plataforma. Por padrão é só conferência (dry-run): valida o
 * arquivo, calcula o SHA-256 e devolve o resumo. Grava apenas com
 * `confirmar=true`, numa RPC atômica. Nunca altera decisão de empresa.
 */
export async function POST(request: NextRequest) {
  try {
    const { admin, usuarioId } = await exigirMaster();

    const form = await request.formData();
    const arquivo = form.get("arquivo");
    if (!(arquivo instanceof File)) {
      return NextResponse.json({ ok: false, erro: "Envie o arquivo oficial." }, { status: 422 });
    }
    if (arquivo.size > MAXIMO_BYTES_IMPORTACAO) {
      return NextResponse.json({ ok: false, erro: "Arquivo acima do limite de 30 MB." }, { status: 413 });
    }
    const texto = (nome: string) => String(form.get(nome) ?? "").trim();
    const plano = planejarImportacao({
      metadados: {
        tabela: texto("tabela"),
        versao: texto("versao"),
        fonte: texto("fonte"),
        fonteUrl: texto("fonte_url") || null,
        publicadoEm: texto("publicado_em") || null,
        vigenciaInicio: texto("vigencia_inicio"),
        vigenciaFim: texto("vigencia_fim") || null,
        arquivoNome: arquivo.name,
        hashInformado: texto("hash_sha256") || null,
        ambienteCarga: texto("ambiente_carga") === "teste" ? "teste" : "producao",
        observacao: texto("observacao") || null,
      },
      conteudo: new Uint8Array(await arquivo.arrayBuffer()),
    });

    if (!plano.ok) {
      return NextResponse.json(
        { ok: false, erros: plano.erros, avisos: plano.avisos, hash_sha256: plano.hash_sha256 },
        { status: 422 }
      );
    }

    const resumo = {
      tabela: plano.versao.tabela,
      versao: plano.versao.versao,
      registros: plano.itens.length,
      hash_sha256: plano.versao.hash_sha256,
      vigencia_inicio: plano.versao.vigencia_inicio,
      vigencia_fim: plano.versao.vigencia_fim,
      ambiente_carga: plano.versao.ambiente_carga,
      amostra: plano.itens.slice(0, 5).map((i) => ({ codigo: i.codigo, descricao: i.descricao })),
    };

    if (texto("confirmar") !== "true") {
      return NextResponse.json({ ok: true, conferencia: true, resumo, avisos: plano.avisos });
    }

    const gravado = await executarImportacao(
      admin as unknown as Parameters<typeof executarImportacao>[0],
      plano,
      usuarioId
    );
    if (!gravado.ok) {
      return NextResponse.json({ ok: false, erro: gravado.erro }, { status: 409 });
    }
    return NextResponse.json({ ok: true, versao_id: gravado.versaoId, resumo, avisos: plano.avisos });
  } catch (error) {
    if (error instanceof ErroMaster || error instanceof ErroAdminPlataforma) {
      return NextResponse.json({ ok: false, erro: error.message }, { status: error.status });
    }
    return NextResponse.json({ ok: false, erro: "Falha na importação. Nada foi gravado." }, { status: 500 });
  }
}
