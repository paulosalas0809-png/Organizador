import { eq, lt, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { intentos } from "@/db/schema";
import { Aviso } from "./errores";

/**
 * Cuenta el intento ANTES de comprobar la clave, en una sola sentencia, para que varios intentos
 * simultáneos no se salten el límite. Si la clave es correcta se llama a `soltar`.
 */
export async function frenar(clave: string, maximo: number, minutos = 15): Promise<void> {
  const db = await getDb();
  const t = Date.now(), hasta = t + minutos * 60_000;
  const [fila] = await db.insert(intentos).values({ clave, cuenta: 1, hasta }).onConflictDoUpdate({
    target: intentos.clave,
    set: { cuenta: sql`case when ${intentos.hasta} < ${t} then 1 else ${intentos.cuenta} + 1 end`, hasta: sql`case when ${intentos.hasta} < ${t} then ${hasta} else ${intentos.hasta} end` },
  }).returning();
  if (fila.cuenta > maximo) {
    const faltan = Math.max(1, Math.ceil((fila.hasta - t) / 60_000));
    throw new Aviso(`Demasiados intentos. Espera ${faltan} ${faltan === 1 ? "minuto" : "minutos"} y vuelve a probar.`);
  }
  if (Math.random() < 0.02) await db.delete(intentos).where(lt(intentos.hasta, t));
}
export async function soltar(clave: string): Promise<void> {
  await (await getDb()).delete(intentos).where(eq(intentos.clave, clave));
}
