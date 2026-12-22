import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { ajustes } from "@/db/schema";
import { esDemo } from "./entorno";

const ZONA = "America/Lima";
export const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Setiembre", "Octubre", "Noviembre", "Diciembre"];
export const DIA_MS = 86_400_000;

let desfase: number | undefined;

/**
 * Momento actual. En Demo el reloj está adelantado al 25 de mayo de 2027, para que haya pensiones pagadas,
 * por vencer y vencidas. Sesiones, vencimiento de QR y bloqueos usan siempre la hora real (Date.now).
 */
export async function ahora(): Promise<number> {
  if (!esDemo()) return Date.now();
  if (desfase === undefined) {
    const fila = await (await getDb()).query.ajustes.findFirst({ where: eq(ajustes.clave, "demo_desfase") });
    desfase = Number(fila?.valor ?? 0);
  }
  return Date.now() + desfase;
}

/** AAAA-MM-DD en hora de Lima. */
export function diaDe(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
}
export const hoy = async () => diaDe(await ahora());

export function fechaLarga(dia: string): string {
  const [a, m, d] = dia.split("-").map(Number);
  return `${d} de ${MESES[m - 1].toLowerCase()} de ${a}`;
}
export function fechaCorta(dia: string): string {
  const [a, m, d] = dia.split("-");
  return `${d}/${m}/${a}`;
}
export function momento(ms: number): string {
  const hora = new Intl.DateTimeFormat("es-PE", { timeZone: ZONA, hour: "numeric", minute: "2-digit", hour12: true }).format(ms);
  return `${fechaCorta(diaDe(ms))}, ${hora}`;
}
/** Días de `a` a `b` (positivo si `b` es después). */
export function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DIA_MS);
}
export const soles = (n: number) => `S/ ${n.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Muestra un momento guardado con la hora real (sesiones, QR, sincronización) en el mismo calendario que ve la app. */
export async function momentoReal(ms: number): Promise<string> {
  return momento(ms + Math.round(((await ahora()) - Date.now()) / 1000) * 1000);
}
