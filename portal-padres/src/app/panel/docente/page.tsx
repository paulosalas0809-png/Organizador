import Link from "next/link";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { asignaciones, cursos, usuarios } from "@/db/schema";
import { Titulo, Vacio } from "@/components/ui";
import { leerAjustes } from "@/lib/ajustes";
import { paginaPersonal } from "@/lib/sesion";

export default async function MisCursos() {
  const p = await paginaPersonal("notas.registrar");
  if (!(await leerAjustes()).moduloProfesores) redirect("/panel");
  const l = await (await getDb()).select({ a: asignaciones, curso: cursos.nombre, prof: usuarios.nombre }).from(asignaciones).innerJoin(cursos, eq(cursos.id, asignaciones.cursoId)).innerJoin(usuarios, eq(usuarios.id, asignaciones.profesorId)).where(p.rol === "admin" ? undefined : eq(asignaciones.profesorId, p.id)).orderBy(cursos.nombre);
  return <><Titulo>{p.rol === "admin" ? "Cursos de los profesores" : "Mis cursos"}</Titulo>{l.length ? <ul className="caja divide-y divide-linea">{l.map(({ a, curso, prof }) => <li key={a.id}><Link className="block px-4 py-3 hover:bg-tinta-cla" href={`/panel/docente/${a.id}`}><b>{curso}</b><span className="block text-sm text-suave">{a.grado} {a.seccion}{p.rol === "admin" && ` · ${prof}`}</span></Link></li>)}</ul> : <Vacio>Todavía no tienes cursos asignados. Los asigna el Admin.</Vacio>}</>;
}
