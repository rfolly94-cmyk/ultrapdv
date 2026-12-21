// Cria a chave que assina as cobranças TEF pela nuvem. Rode uma vez por ambiente, no seu computador:
//   node scripts/gerar-chave-tef.mjs homologacao C:\caminho\fora\do\projeto\chave.txt
// A privada vai só para o arquivo indicado: cole-a na variável da Vercel e apague o arquivo.
// A pública entra em chaves-servidor.json, que vai dentro do instalador do Connector.
import { createHash, generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VARIAVEL = { homologacao: "ULTRAPDV_TEF_CHAVE_HOMOLOGACAO", producao: "ULTRAPDV_TEF_CHAVE_PRODUCAO" };
const repositorio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [ambiente, destino, publicas = path.join(repositorio, "UltraPDV.TEF/src/UltraPDV.TEF.Host/chaves-servidor.json")] = process.argv.slice(2);

function sair(mensagem) {
  console.error(mensagem);
  process.exit(1);
}

if (!Object.hasOwn(VARIAVEL, ambiente ?? "") || !destino) {
  sair("Uso: node scripts/gerar-chave-tef.mjs homologacao|producao <arquivo fora do projeto>");
}
const relativo = path.relative(repositorio, path.resolve(destino));
if (!relativo.startsWith("..") && !path.isAbsolute(relativo)) {
  sair("A chave privada não pode ficar dentro do projeto. Escolha outra pasta.");
}

const lista = JSON.parse(fs.readFileSync(publicas, "utf8"));
const par = generateKeyPairSync("ec", { namedCurve: "P-256" });
const publica = par.publicKey.export({ format: "der", type: "spki" });
const kid = createHash("sha256").update(publica).digest("base64url");

// "wx": nunca substitui uma chave que já existe. As públicas anteriores ficam, para trocar a chave sem parar os caixas.
try {
  fs.writeFileSync(destino, par.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"), { flag: "wx", mode: 0o600 });
} catch (erro) {
  sair(erro.code === "EEXIST" ? "Esse arquivo já existe. Nada foi alterado." : `Não foi possível gravar a chave (${erro.code}). Nada foi alterado.`);
}
fs.writeFileSync(publicas, `${JSON.stringify([...lista, { kid, ambiente, chavePublica: publica.toString("base64") }], null, 2)}\n`);
console.log(`Chave de ${ambiente} criada. Identificador: ${kid}`);
console.log(`Cole o conteúdo do arquivo na variável ${VARIAVEL[ambiente]} da Vercel e depois apague o arquivo.`);
