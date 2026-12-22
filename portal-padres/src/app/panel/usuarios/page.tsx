import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { alumnos, asignaciones, cursos, permisosRol, usuarios } from "@/db/schema";
import { Formulario } from "@/components/cliente";
import { Campo, Casilla, Marca, Titulo } from "@/components/ui";
import { leerAjustes } from "@/lib/ajustes";
import { grados } from "@/lib/panel";
import { LIMITE, NOMBRE_ROL, PERMISOS, permisosDe, type Permiso } from "@/lib/permisos";
import { paginaPersonal } from "@/lib/sesion";
import { asignarProfesor, crearCurso, guardarPermisos, guardarUsuario, quitarAsignacion } from "../../acciones-panel";

const Roles = ({ id, valor }: { id: string; valor?: string }) => <select id={id} name="rol" className="campo" defaultValue={valor ?? "auxiliar"}>{["admin", "gerente", "auxiliar", "profesor"].map((r) => <option key={r} value={r}>{NOMBRE_ROL[r]}</option>)}</select>;

export default async function Usuarios() {
  await paginaPersonal("admin");
  const db = await getDb(), a = await leerAjustes(), l = await db.select().from(usuarios).orderBy(usuarios.nombre), cambios = await db.select().from(permisosRol);
  const cs = await db.select().from(cursos).orderBy(cursos.nombre), profes = l.filter((u) => u.rol === "profesor");
  const asig = await db.select({ x: asignaciones, prof: usuarios.nombre, curso: cursos.nombre }).from(asignaciones).innerJoin(usuarios, eq(usuarios.id, asignaciones.profesorId)).innerJoin(cursos, eq(cursos.id, asignaciones.cursoId));
  const gs = grados((await db.select().from(alumnos)).map((x) => ({ grado: x.gradoManual || x.grado })));
  return (
    <>
      <Titulo>Usuarios y permisos</Titulo>
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <section>
          <h2 className="mb-2 text-lg font-bold">Personal del colegio</h2>
          <div className="caja divide-y divide-linea">
            {l.map((u) => (
              <details key={u.id} className="px-4">
                <summary className="py-3"><b>{u.nombre}</b> <span className="text-suave">({u.usuario})</span> <Marca tono={u.activo ? "neutro" : "mal"} icono={false}>{u.activo ? NOMBRE_ROL[u.rol] : "Bloqueado"}</Marca></summary>
                <Formulario accion={guardarUsuario} boton="Guardar" className="space-y-3 pb-4">
                  <input type="hidden" name="id" value={u.id} />
                  <Campo nombre="nombre" id={`n-${u.id}`} etiqueta="Nombre" defaultValue={u.nombre} required />
                  <Campo nombre="rol" id={`r-${u.id}`} etiqueta="Rol"><Roles id={`r-${u.id}`} valor={u.rol} /></Campo>
                  <Campo nombre="clave" id={`c-${u.id}`} etiqueta="Clave nueva" type="password" autoComplete="new-password" ayuda="Déjala vacía para no cambiarla." />
                  <Casilla nombre="activo" etiqueta="Puede ingresar" marcada={u.activo} />
                </Formulario>
              </details>
            ))}
          </div>
          <details className="caja mt-4 p-4"><summary className="font-bold text-azul">Crear usuario</summary>
            <Formulario accion={guardarUsuario} boton="Crear usuario" limpiar className="mt-3 space-y-3">
              <Campo nombre="nombre" etiqueta="Nombre" maxLength={80} required /><Campo nombre="usuario" etiqueta="Usuario" autoCapitalize="none" autoComplete="off" maxLength={40} required /><Campo nombre="rol" etiqueta="Rol"><Roles id="rol" /></Campo><Campo nombre="clave" etiqueta="Clave" type="password" autoComplete="new-password" ayuda="Mínimo 10 caracteres." required />
            </Formulario>
          </details>
        </section>
        <section>
          <h2 className="mb-2 text-lg font-bold">Qué puede hacer cada rol</h2>
          <div className="space-y-4">
            {(["gerente", "auxiliar", "profesor"] as const).map((rol) => {
              const tiene = permisosDe(rol, cambios);
              return <details key={rol} className="caja p-4" open={rol === "auxiliar"}><summary className="font-bold">{NOMBRE_ROL[rol]}</summary><Formulario accion={guardarPermisos} boton="Guardar permisos" className="mt-2 space-y-2"><input type="hidden" name="rol" value={rol} />{LIMITE[rol].map((k: Permiso) => <Casilla key={k} nombre={k} etiqueta={PERMISOS[k]} marcada={tiene.has(k)} />)}</Formulario></details>;
            })}
          </div>
          <p className="ayuda">Solo aparecen los permisos que cada rol puede llegar a tener. Usuarios, ajustes y Google Sheets son siempre del Admin.</p>
        </section>
        <section className="xl:col-span-2">
          <h2 className="mb-2 text-lg font-bold">Profesores, cursos y secciones</h2>
          {!a.moduloProfesores && <p className="mb-3 rounded-lg bg-medio-f px-4 py-3 text-medio">Módulo apagado: los profesores no pueden entrar. Puedes dejar todo listo aquí y encenderlo en Ajustes.</p>}
          <div className="grid items-start gap-4 lg:grid-cols-3">
            <div className="caja divide-y divide-linea">{asig.map(({ x, prof, curso }) => <div key={x.id} className="flex items-center justify-between gap-3 px-4 py-3"><span><b>{prof}</b><span className="block text-sm text-suave">{curso} · {x.grado} {x.seccion}</span></span><Formulario accion={quitarAsignacion} boton="Quitar" estilo="btn-mal" className=""><input type="hidden" name="id" value={x.id} /></Formulario></div>)}{!asig.length && <p className="p-4 text-suave">Sin asignaciones.</p>}</div>
            <Formulario accion={asignarProfesor} boton="Asignar" className="caja space-y-3 p-4">
              <Campo nombre="profesor" etiqueta="Profesor"><select id="profesor" name="profesor" className="campo">{profes.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}</select></Campo>
              <Campo nombre="curso" etiqueta="Curso"><select id="curso" name="curso" className="campo">{cs.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
              <Campo nombre="grado" etiqueta="Grado"><select id="grado" name="grado" className="campo">{gs.map((g) => <option key={g}>{g}</option>)}</select></Campo>
              <Campo nombre="seccion" etiqueta="Sección" ayuda="Vacío = todas." maxLength={20} />
            </Formulario>
            <Formulario accion={crearCurso} boton="Crear curso" limpiar className="caja space-y-3 p-4"><Campo nombre="nombre" id="curso-nuevo" etiqueta="Curso nuevo" maxLength={60} required /></Formulario>
          </div>
        </section>
      </div>
    </>
  );
}
