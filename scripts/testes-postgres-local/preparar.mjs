// Monta o banco local de regressão a partir do retrato da estrutura publicada.
//
//   ultrapdv_regressao_base  estrutura do retrato, sem as migrations novas
//   ultrapdv_regressao_seed  base + migrations posteriores ao retrato + dados fictícios + auxiliares
//
// Só fala com PostgreSQL em 127.0.0.1. Não lê .env, não usa credenciais do Supabase
// e nunca toca o banco publicado.
//
// Uso:
//   $env:PG_BIN = "C:\caminho\pgsql\bin"   # psql, createdb, dropdb do PostgreSQL 17
//   $env:PGPORT = "55432"                  # opcional (padrão 55432)
//   node scripts/testes-postgres-local/preparar.mjs
//   node scripts/testes-postgres-local/preparar.mjs --atualizar-retrato saida-do-supabase.json
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "../..");
export const PG_BIN = process.env.PG_BIN;
export const PORTA = process.env.PGPORT || "55432";
export const H = ["-h", "127.0.0.1", "-p", PORTA, "-U", process.env.PGUSER || "postgres"];
export const ENV = { ...process.env, PGHOST: "127.0.0.1", PGCLIENTENCODING: "UTF8", PGOPTIONS: "-c lc_messages=C" };
delete ENV.DATABASE_URL;
delete ENV.PGPASSWORD;

export function exigirBinarios() {
  if (!PG_BIN || !fs.existsSync(path.join(PG_BIN, process.platform === "win32" ? "psql.exe" : "psql"))) {
    throw new Error("Defina PG_BIN com a pasta bin de um PostgreSQL 17 local (psql, createdb, dropdb).");
  }
}
export const bin = (nome) => path.join(PG_BIN, process.platform === "win32" ? `${nome}.exe` : nome);

function psqlArquivo(db, arquivo) {
  execFileSync(bin("psql"), [...H, "-d", db, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", arquivo], { env: ENV, stdio: ["ignore", "ignore", "pipe"] });
}

/** Converte o retrato do catálogo em DDL executável no PostgreSQL local. */
export function montarEstrutura(retrato, nomeBanco) {
  const por = {};
  for (const o of retrato.objetos) (por[o.k] ??= []).push(o);
  const out = [`-- Gerado de estrutura-producao.json (${retrato.extraido_em}). Somente estrutura.
SET check_function_bodies = off;
SET client_min_messages = warning;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN NOINHERIT; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN NOINHERIT; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS extensions; CREATE SCHEMA IF NOT EXISTS auth; CREATE SCHEMA IF NOT EXISTS vault; CREATE SCHEMA IF NOT EXISTS storage;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA public, extensions, auth TO anon, authenticated, service_role;
ALTER DATABASE ${nomeBanco} SET search_path = "$user", public, extensions;
SET search_path = public, extensions;
-- Equivalentes locais das funções de autenticação do Supabase.
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $f$ SELECT nullif(current_setting('request.jwt.claim.role', true), '')::text $f$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $f$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $f$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO anon, authenticated, service_role;
-- Vault simulado: sem criptografia, só para as funções compilarem. Nunca guarde segredo real aqui.
CREATE TABLE IF NOT EXISTS vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, description text, secret text, key_id uuid, nonce bytea, created_at timestamptz default now(), updated_at timestamptz default now());
CREATE OR REPLACE VIEW vault.decrypted_secrets AS SELECT *, secret AS decrypted_secret FROM vault.secrets;
`];
  for (const o of por.extref || []) {
    const m = o.d.match(/^(\w+)\.(\w+)\((.*)\)$/s);
    out.push(`CREATE TABLE IF NOT EXISTS ${m[1]}.${m[2]} (${m[3]});`);
    out.push(`DO $$ BEGIN BEGIN ALTER TABLE ${m[1]}.${m[2]} ADD PRIMARY KEY (id); EXCEPTION WHEN others THEN NULL; END; END $$;`);
  }
  // Índices únicos antes das FKs: algumas FKs compostas dependem deles.
  for (const k of ["seq", "table", "func", "default", "con_p", "con_u", "con_x", "con_c", "index", "con_f", "view", "trigger", "rls", "policy", "grant_t", "acl_f"]) {
    out.push(`\n-- ${k}`);
    for (const o of por[k] || []) out.push(o.d.trim().replace(/;?$/, ";"));
  }
  return out.join("\n") + "\n";
}

function recriar(db, modelo) {
  execFileSync(bin("dropdb"), [...H, "--if-exists", "--force", db], { env: ENV, stdio: "ignore" });
  execFileSync(bin("createdb"), [...H, ...(modelo ? ["-T", modelo] : []), db], { env: ENV });
}

export function migrationsPosteriores(ultima) {
  return fs.readdirSync(path.join(RAIZ, "supabase/migrations"))
    .filter((f) => /^\d{14}_.*\.sql$/.test(f) && f.slice(0, 14) > ultima)
    .sort();
}

function principal() {
  exigirBinarios();
  const arg = process.argv.indexOf("--atualizar-retrato");
  if (arg > 0) {
    const bruto = JSON.parse(fs.readFileSync(process.argv[arg + 1], "utf8"));
    const atual = JSON.parse(fs.readFileSync(path.join(AQUI, "estrutura-producao.json"), "utf8"));
    const objetos = bruto.rows?.[0]?.r ?? bruto.objetos;
    if (!Array.isArray(objetos)) throw new Error("Arquivo sem a lista de objetos do retrato.");
    const ultima = process.argv[arg + 2];
    if (!/^\d{14}$/.test(ultima ?? "")) throw new Error("Informe também a última migration aplicada (14 dígitos).");
    fs.writeFileSync(path.join(AQUI, "estrutura-producao.json"), JSON.stringify({ ...atual, extraido_em: new Date().toISOString().slice(0, 10), ultima_migration: ultima, objetos }));
    console.log(`Retrato atualizado: ${objetos.length} objetos, última migration ${ultima}.`);
    return;
  }
  const retrato = JSON.parse(fs.readFileSync(path.join(AQUI, "estrutura-producao.json"), "utf8"));
  const tmp = fs.mkdtempSync(path.join((process.env.TEMP || "/tmp"), "ultrapdv-regressao-"));
  const ddl = path.join(tmp, "estrutura.sql");
  fs.writeFileSync(ddl, montarEstrutura(retrato, "ultrapdv_regressao_base"));
  recriar("ultrapdv_regressao_base");
  psqlArquivo("ultrapdv_regressao_base", ddl);
  console.log(`Estrutura carregada: ${retrato.objetos.length} objetos (retrato de ${retrato.extraido_em}).`);

  recriar("ultrapdv_regressao_seed", "ultrapdv_regressao_base");
  for (const m of migrationsPosteriores(retrato.ultima_migration)) {
    psqlArquivo("ultrapdv_regressao_seed", path.join(RAIZ, "supabase/migrations", m));
    console.log(`Migration aplicada no banco local: ${m}`);
  }
  psqlArquivo("ultrapdv_regressao_seed", path.join(AQUI, "dados-teste.sql"));
  psqlArquivo("ultrapdv_regressao_seed", path.join(AQUI, "auxiliares.sql"));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("Banco modelo pronto: ultrapdv_regressao_seed.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principal();
