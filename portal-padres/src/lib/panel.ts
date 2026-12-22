import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { alumnos, apoderados, codigosQr, matriculas, pensiones, vinculos } from "@/db/schema";
import { leerAjustes } from "./ajustes";
import { cronograma, matriculaPagada, resumenPago } from "./pagos";
import { hoy } from "./reloj";

export type EstadoQr = "bloqueado" | "listo" | "entregado" | "activado" | "revocado" | "vencido" | "sinApoderado";
export const TEXTO_QR: Record<EstadoQr, string> = { bloqueado: "Bloqueado", listo: "Listo para generar", entregado: "Sin activar", activado: "Activado", revocado: "Revocado", vencido: "Vencido", sinApoderado: "Falta apoderado" };
export const TONO_QR = { bloqueado: "neutro", listo: "medio", entregado: "medio", activado: "bien", revocado: "mal", vencido: "mal", sinApoderado: "medio" } as const;

export function estadoQr(habilitado: boolean, qr: { estado: string; expira: number } | undefined): EstadoQr {
  if (qr?.estado === "usado") return "activado";
  if (!habilitado) return "bloqueado";
  if (!qr) return "listo";
  if (qr.estado === "revocado") return "revocado";
  return qr.expira < Date.now() ? "vencido" : "entregado";
}

/** Todos los alumnos con matrícula, pagos y accesos, en pocas consultas. */
export async function tablero() {
  const db = await getDb();
  const [filas, cuotas, links, qrs, a, dia] = await Promise.all([
    db.select({ a: alumnos, m: matriculas }).from(alumnos).leftJoin(matriculas, eq(matriculas.alumnoId, alumnos.id)).orderBy(alumnos.nombre),
    db.select().from(pensiones),
    db.select({ alumnoId: vinculos.alumnoId, ap: apoderados }).from(vinculos).innerJoin(apoderados, eq(apoderados.id, vinculos.apoderadoId)),
    db.select().from(codigosQr).orderBy(codigosQr.creado), leerAjustes(), hoy(),
  ]);
  const qrDe = new Map(qrs.map((q) => [q.apoderadoId, q])); // queda el último de cada apoderado
  const pagoDe = new Map<string, boolean>(filas.map((f) => [f.a.id, matriculaPagada(f.m)]));
  const cuotasDe = new Map<string, typeof cuotas>();
  for (const c of cuotas) cuotasDe.set(c.alumnoId, [...(cuotasDe.get(c.alumnoId) ?? []), c]);
  const habilitados = new Set(links.filter((l) => pagoDe.get(l.alumnoId)).map((l) => l.ap.id));
  return filas.map(({ a: al, m }) => {
    const suyos = links.filter((l) => l.alumnoId === al.id).map((l) => ({ ...l.ap, qr: qrDe.get(l.ap.id), estadoQr: estadoQr(habilitados.has(l.ap.id), qrDe.get(l.ap.id)) }));
    return { ...al, grado: al.gradoManual || al.grado, gradoHoja: al.grado, matricula: m, pagada: pagoDe.get(al.id)!, pago: resumenPago(cronograma(cuotasDe.get(al.id) ?? [], dia, a)), apoderados: suyos };
  });
}
export type FilaTablero = Awaited<ReturnType<typeof tablero>>[number];
export const accesoDe = (f: FilaTablero): EstadoQr => (!f.apoderados.length ? (f.pagada ? "sinApoderado" : "bloqueado") : (f.apoderados.find((a) => a.estadoQr === "activado") ?? f.apoderados[0]).estadoQr);
export const grados = (l: { grado: string }[]) => [...new Set(l.map((x) => x.grado))].sort((a, b) => a.localeCompare(b, "es"));
