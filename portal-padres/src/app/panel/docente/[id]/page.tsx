import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { asignaciones, cursos, evaluaciones, notas } from "@/db/schema";
import { Formulario } from "@/components/cliente";
import { Campo, Titulo, Vacio } from "@/components/ui";
import { leerAjustes } from "@/lib/ajustes";
import { listaDeAsignacion } from "@/lib/docente";
import { PERIODOS, TIPOS } from "@/lib/notas";
import { fechaCorta, hoy } from "@/lib/reloj";
import { paginaPersonal } from "@/lib/sesion";
import { crearEvaluacion, guardarNotas } from "../../../acciones-panel";

export default async function CursoDocente({ params }: { params: Promise<{ id: string }> }) {
  const p = await paginaPersonal("notas.registrar"), db = await getDb(), { id } = await params;
  if (!(await leerAjustes()).moduloProfesores) redirect("/panel");
  const a = await db.query.asignaciones.findFirst({ where: eq(asignaciones.id, id) });
  if (!a || (p.rol !== "admin" && a.profesorId !== p.id)) notFound();
  const curso = (await db.query.cursos.findFirst({ where: eq(cursos.id, a.cursoId) }))!, al = await listaDeAsignacion(a);
  const evs = await db.select().from(evaluaciones).where(and(eq(evaluaciones.cursoId, a.cursoId), eq(evaluaciones.grado, a.grado), eq(evaluaciones.seccion, a.seccion))).orderBy(desc(evaluaciones.fecha));
  const ns = evs.length ? await db.select().from(notas).where(inArray(notas.evaluacionId, evs.map((e) => e.id))) : [];
  return (
    <>
      <Link href="/panel/docente" className="text-azul underline">Volver a cursos</Link>
      <Titulo>{curso.nombre}, {a.grado} {a.seccion}</Titulo>
      <details className="caja mb-5 p-4"><summary className="font-bold text-azul">Crear evaluación</summary>
        <Formulario accion={crearEvaluacion} boton="Crear" limpiar className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <input type="hidden" name="asignacion" value={id} />
          <Campo nombre="nombre" etiqueta="Nombre" placeholder="Práctica 2" maxLength={80} required />
          <Campo nombre="tipo" etiqueta="Tipo"><select id="tipo" name="tipo" className="campo">{Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
          <Campo nombre="periodo" etiqueta="Periodo"><select id="periodo" name="periodo" className="campo">{PERIODOS.map((x) => <option key={x}>{x}</option>)}</select></Campo>
          <Campo nombre="peso" etiqueta="Peso" type="number" min={0.5} max={10} step={0.5} defaultValue={1} required /><Campo nombre="fecha" etiqueta="Fecha" type="date" defaultValue={await hoy()} required />
        </Formulario>
      </details>
      {!evs.length && <Vacio>Crea la primera evaluación para registrar notas.</Vacio>}
      <div className="space-y-4">
        {evs.map((e, i) => (
          <details key={e.id} className="caja p-4" open={i === 0}><summary><b>{e.nombre}</b> <span className="text-suave">{TIPOS[e.tipo]} · {e.periodo} · {fechaCorta(e.fecha)} · peso {e.peso}</span></summary>
            <Formulario accion={guardarNotas} boton="Guardar notas" className="mt-3 max-w-xl space-y-3"><input type="hidden" name="asignacion" value={id} /><input type="hidden" name="evaluacion" value={e.id} />
              {al.map((x) => <div key={x.id} className="flex items-center justify-between gap-3"><label htmlFor={`${e.id}-${x.id}`}>{x.nombre}</label><input id={`${e.id}-${x.id}`} name={`n_${x.id}`} className="campo !w-24 text-right" inputMode="decimal" maxLength={5} defaultValue={ns.find((n) => n.evaluacionId === e.id && n.alumnoId === x.id)?.nota ?? ""} /></div>)}
            </Formulario>
          </details>
        ))}
      </div>
    </>
  );
}
