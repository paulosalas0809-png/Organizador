import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const nuevoId = () => randomBytes(12).toString("base64url");
export const tokenAleatorio = () => randomBytes(32).toString("base64url");
export const huella = (texto: string) => createHash("sha256").update(texto).digest("hex");
export const firmar = (secreto: string, texto: string) => createHmac("sha256", secreto).update(texto).digest();

export function iguales(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const derivar = (clave: string, sal: string) =>
  new Promise<Buffer>((ok, mal) => scrypt(clave.normalize("NFKC"), sal, 64, (e, k) => (e ? mal(e) : ok(k))));

export async function cifrarClave(clave: string): Promise<string> {
  const sal = randomBytes(16).toString("hex");
  return `${sal}:${(await derivar(clave, sal)).toString("hex")}`;
}

/** Acepta null para gastar el mismo tiempo cuando la cuenta no existe (no delata qué usuarios hay). */
export async function claveCorrecta(clave: string, guardada: string | null | undefined): Promise<boolean> {
  const [sal, hash] = (guardada ?? `${"0".repeat(32)}:${"0".repeat(128)}`).split(":");
  const ok = iguales((await derivar(clave, sal)).toString("hex"), hash);
  return ok && Boolean(guardada);
}
