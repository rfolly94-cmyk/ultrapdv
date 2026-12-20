"use client";

import { useState, type ReactNode } from "react";

import { AppModal } from "./app-modal";
import { PageAlert } from "./page-alert";

/** Pede de novo a senha de quem está logado. A senha só existe enquanto a janela está aberta. */
export function ConfirmarSenhaModal({
  titulo,
  acao,
  pendente,
  erro,
  aoConfirmar,
  aoFechar,
  children,
}: {
  titulo: string;
  acao: string;
  pendente: boolean;
  erro: string | null;
  aoConfirmar: (senha: string) => void;
  aoFechar: () => void;
  children: ReactNode;
}) {
  const [senha, setSenha] = useState("");
  const fechar = () => {
    if (!pendente) {
      aoFechar();
    }
  };
  return (
    <AppModal
      open
      title={titulo}
      size="sm"
      onClose={fechar}
      footer={
        <>
          <button
            type="button"
            className="updv-btn updv-btn-ghost"
            disabled={pendente}
            onClick={fechar}
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="confirmar-senha"
            className="updv-btn updv-btn-primary"
            disabled={pendente || !senha}
          >
            {pendente ? "Aguarde..." : acao}
          </button>
        </>
      }
    >
      <form
        id="confirmar-senha"
        onSubmit={(evento) => {
          evento.preventDefault();
          aoConfirmar(senha);
        }}
      >
        {erro ? (
          <PageAlert type="erro" className="mx-0 mb-3">
            {erro}
          </PageAlert>
        ) : null}
        <p className="text-[13px] text-zinc-600">{children}</p>
        <label className="mt-3 block text-[13px] text-zinc-700">
          Sua senha de acesso
          <input
            type="password"
            autoComplete="current-password"
            className="updv-input mt-1 w-full"
            value={senha}
            autoFocus
            onChange={(evento) => setSenha(evento.target.value)}
          />
        </label>
      </form>
    </AppModal>
  );
}
