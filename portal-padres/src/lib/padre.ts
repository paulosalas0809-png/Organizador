import { redirect, notFound } from "next/navigation";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { getDb } from "@/db";
import { aceptaciones, avisos, cursos, evaluaciones, incidencias, incidenciasLeidas, notas, pensiones, reglamentos } from "@/db/schema";
import { leerAjustes } from "./ajustes";
import type { NotaFila } from "./notas";
import { cronograma, resumenPago } from "./pagos";
import { hijosDe } from "./qr";
import { hoy } from "./reloj";
import { padreActual } from "./sesion";

/** Único camino para mostrar datos de un menor a un padre: comprueba sesión y vínculo con ESE alumno. */
export async function hijoDelPadre(alumnoId: string) {
  const padre = await padreActual();
  if (!padre) redirect("/entrar");
  const hijos = await hijosDe(padre.id);
  const hijo = hijos.find((h) => h.id === alumnoId);
  if (!hijo) notFound();
  return { padre, hijos, hijo, ajustes: await leerAjustes() };
}

export async function pagosDe(alumnoId: string) {
  const filas = await (await getDb()).select().from(pensiones).where(eq(pensiones.alumnoId, alumnoId));
  const cuotas = cronograma(filas, await hoy(), await leerAjustes());
  return { cuotas, ...resumenPago(cuotas) };
}

export async function notasDe(alumnoId: string): Promise<NotaFila[]> {
  return (await getDb()).select({ curso: cursos.nombre, periodo: evaluaciones.periodo, tipo: evaluaciones.tipo, nombre: evaluaciones.nombre, peso: evaluaciones.peso, fecha: evaluaciones.fecha, nota: notas.nota })
    .from(notas).innerJoin(evaluaciones, eq(evaluaciones.id, notas.evaluacionId)).innerJoin(cursos, eq(cursos.id, evaluaciones.cursoId)).where(eq(notas.alumnoId, alumnoId));
}

export async function incidenciasDe(alumnoId: string, apoderadoId: string) {
  const db = await getDb();
  const lista = await db.select().from(incidencias).where(eq(incidencias.alumnoId, alumnoId)).orderBy(desc(incidencias.fecha), desc(incidencias.creada));
  const leidas = lista.length ? await db.select().from(incidenciasLeidas).where(and(eq(incidenciasLeidas.apoderadoId, apoderadoId), inArray(incidenciasLeidas.incidenciaId, lista.map((i) => i.id)))) : [];
  return lista.map((i) => ({ ...i, leida: leidas.find((l) => l.incidenciaId === i.id && l.version === i.version)?.leida ?? null }));
}

export async function reglamentoVigente() {
  return (await (await getDb()).select().from(reglamentos).orderBy(desc(reglamentos.version)).limit(1))[0];
}
export async function aceptacionDe(reglamentoId: string, apoderadoId: string) {
  return (await getDb()).query.aceptaciones.findFirst({ where: and(eq(aceptaciones.reglamentoId, reglamentoId), eq(aceptaciones.apoderadoId, apoderadoId)) });
}
export async function avisosPara(grado: string, cuantos = 5) {
  return (await getDb()).select().from(avisos).where(or(eq(avisos.grado, ""), eq(avisos.grado, grado))).orderBy(desc(avisos.publicado)).limit(cuantos);
}
