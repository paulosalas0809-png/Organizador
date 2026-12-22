import { desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { alumnos, incidencias, incidenciasLeidas } from "@/db/schema";
import { Formulario } from "@/components/cliente";
import { Campo, MarcaNivel, NIVEL, Parrafos, Titulo, Vacio } from "@/components/ui";
import { alumnosDelProfesor } from "@/lib/docente";
import { NOMBRE_ROL } from "@/lib/permisos";
import { fechaLarga, hoy, momento } from "@/lib/reloj";
import { paginaPersonal, tiene } from "@/lib/sesion";
import { plano } from "@/sheets/leerLibro";
import { guardarIncidencia } from "../../acciones-panel";

const CATEGORIAS = ["Tardanza", "Inasistencia", "Convivencia", "Uniforme", "Tareas", "Uso de celular", "Salud", "Participación", "Felicitación", "Otro"];
type Inc = typeof incidencias.$inferSelect;

export default async function Incidencias({ searchParams }: { searchParams: Promise<{ q?: string; nivel?: string; alumno?: string }> }) {
  const p = await paginaPersonal("incidencias.crear"), q = await searchParams, db = await getDb(), dia = await hoy();
  const suyos = p.rol === "profesor" ? await alumnosDelProfesor(p.id) : await db.select().from(alumnos).where(eq(alumnos.enHoja, true)).orderBy(alumnos.nombre);
  const graves = tiene(p, "incidencias.graves"), todas = tiene(p, "incidencias.editar");
  const nombres = new Map((p.rol === "profesor" ? suyos : await db.select().from(alumnos)).map((a) => [a.id, a]));
  const base = p.rol === "profesor" ? (suyos.length ? await db.select().from(incidencias).where(inArray(incidencias.alumnoId, suyos.map((a) => a.id))).orderBy(desc(incidencias.fecha), desc(incidencias.creada)) : []) : await db.select().from(incidencias).orderBy(desc(incidencias.fecha), desc(incidencias.creada)).limit(300);
  const l = base.filter((i) => (!q.nivel || i.nivel === q.nivel) && (!q.q || plano(nombres.get(i.alumnoId)?.nombre).includes(plano(q.q))));
  const leidas = l.length ? await db.select().from(incidenciasLeidas).where(inArray(incidenciasLeidas.incidenciaId, l.map((i) => i.id))) : [];
  const niveles = Object.entries(NIVEL).filter(([k]) => graves || k === "informativo" || k === "leve");
  const campos = (i?: Inc) => {
    const k = i?.id ?? "nueva";
    return <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Campo nombre="fecha" id={`fecha-${k}`} etiqueta="Fecha" type="date" max={dia} defaultValue={i?.fecha ?? dia} required />
        <Campo nombre="categoria" id={`cat-${k}`} etiqueta="Categoría"><select id={`cat-${k}`} name="categoria" className="campo" defaultValue={i?.categoria ?? ""} required><option value="" disabled>Elegir…</option>{[...new Set([...CATEGORIAS, ...(i ? [i.categoria] : [])])].map((c) => <option key={c}>{c}</option>)}</select></Campo>
        <Campo nombre="nivel" id={`niv-${k}`} etiqueta="Nivel"><select id={`niv-${k}`} name="nivel" className="campo" defaultValue={i?.nivel ?? "informativo"}>{niveles.map(([v, n]) => <option key={v} value={v}>{n.texto}</option>)}</select></Campo>
      </div>
      <Campo nombre="descripcion" id={`des-${k}`} etiqueta="¿Qué pasó?" ayuda="Lo leerá la familia. No menciones los nombres de otros alumnos."><textarea id={`des-${k}`} name="descripcion" className="campo" rows={3} maxLength={3000} defaultValue={i?.descripcion} required /></Campo>
      <Campo nombre="accion" id={`acc-${k}`} etiqueta="Acuerdo o acción tomada"><textarea id={`acc-${k}`} name="accion" className="campo" rows={2} maxLength={2000} defaultValue={i?.accion} /></Campo>
    </>;
  };
  return (
    <>
      <Titulo>Incidencias</Titulo>
      <details className="caja mb-6 p-4" open={Boolean(q.alumno)}>
        <summary className="text-lg font-bold text-azul">Registrar incidencia</summary>
        <Formulario accion={guardarIncidencia} boton="Registrar" limpiar className="mt-4 space-y-3">
          <Campo nombre="alumno" etiqueta="Alumno"><select id="alumno" name="alumno" className="campo" defaultValue={q.alumno ?? ""} required><option value="" disabled>Elegir…</option>{suyos.map((a) => <option key={a.id} value={a.id}>{a.nombre} ({a.gradoManual || a.grado})</option>)}</select></Campo>
          {campos()}
        </Formulario>
      </details>
      <form className="mb-4 flex flex-wrap gap-3" key={JSON.stringify(q)}><input name="q" type="search" className="campo sm:!w-72" placeholder="Buscar alumno" aria-label="Buscar alumno" defaultValue={q.q} /><select name="nivel" className="campo sm:!w-48" aria-label="Nivel" defaultValue={q.nivel ?? ""}><option value="">Todos los niveles</option>{Object.entries(NIVEL).map(([v, n]) => <option key={v} value={v}>{n.texto}</option>)}</select><button className="btn btn-borde">Filtrar</button></form>
      {!l.length && <Vacio>No hay incidencias para mostrar.</Vacio>}
      <div className="space-y-4">
        {l.map((i) => {
          const al = nombres.get(i.alumnoId), lect = leidas.filter((x) => x.incidenciaId === i.id && x.version === i.version), serio = i.nivel === "moderado" || i.nivel === "grave";
          return (
            <article key={i.id} id={i.id} className="caja scroll-mt-4 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="text-lg font-bold">{al?.nombre}</h2><p className="text-sm text-suave">{al?.gradoManual || al?.grado} · {fechaLarga(i.fecha)} · {i.categoria}</p></div><MarcaNivel nivel={i.nivel} /></div>
              <div className="mt-2"><Parrafos texto={i.descripcion} /></div>
              {i.accion && <div className="mt-2"><b>Acuerdo:</b> <Parrafos texto={i.accion} /></div>}
              <p className="mt-2 text-sm text-suave">Registró {i.autorNombre} ({NOMBRE_ROL[i.autorRol]}) el {momento(i.creada)}{i.editada && `, editada el ${momento(i.editada)}`} · {lect.length ? <b className="text-bien">Enterado el {momento(lect[0].leida)}</b> : <b className="text-medio">El padre aún no confirma lectura</b>}</p>
              {(todas || i.autorId === p.id) && (graves || !serio) && <details className="mt-2"><summary className="font-semibold text-azul">Editar</summary><Formulario accion={guardarIncidencia} boton="Guardar cambios" className="mt-3 space-y-3"><input type="hidden" name="id" value={i.id} />{campos(i)}</Formulario></details>}
            </article>
          );
        })}
      </div>
    </>
  );
}
