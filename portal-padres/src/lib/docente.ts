import { and, eq, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { alumnos, asignaciones } from "@/db/schema";

const gradoReal = sql`coalesce(${alumnos.gradoManual}, ${alumnos.grado})`;
type Grupo = { grado: string; seccion: string };
const delGrupo = (g: Grupo) => and(eq(gradoReal, g.grado), eq(alumnos.enHoja, true), ...(g.seccion ? [eq(alumnos.seccion, g.seccion)] : []));

export async function listaDeAsignacion(g: Grupo) {
  return (await getDb()).select().from(alumnos).where(delGrupo(g)).orderBy(alumnos.nombre);
}
/** Los únicos alumnos sobre los que un profesor puede ver o registrar algo. */
export async function alumnosDelProfesor(profesorId: string) {
  const db = await getDb();
  const l = await db.select().from(asignaciones).where(eq(asignaciones.profesorId, profesorId));
  return l.length ? db.select().from(alumnos).where(or(...l.map(delGrupo))).orderBy(alumnos.nombre) : [];
}
