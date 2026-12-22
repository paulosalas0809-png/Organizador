import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { Aviso } from "./errores";

export type Estado = { ok?: string; error?: string; pin?: string; n?: number };

/** Envuelve una acción del servidor: los avisos se muestran; los errores inesperados se registran sin mostrar detalles. */
export async function correr(f: () => Promise<Estado | void | string>): Promise<Estado> {
  try {
    const r = await f();
    return { ...(typeof r === "string" ? { ok: r } : (r ?? {})), n: Date.now() };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof Aviso) return { error: e.message, n: Date.now() };
    if (e instanceof ZodError) return { error: e.issues[0]?.message ?? "Revisa los datos.", n: Date.now() };
    console.error(e);
    return { error: "Algo falló de nuestro lado. Inténtalo otra vez.", n: Date.now() };
  }
}
export const campo = (fd: FormData, k: string) => { const v = fd.get(k); return typeof v === "string" ? v.trim() : ""; };
