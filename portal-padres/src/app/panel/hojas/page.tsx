import { Formulario } from "@/components/cliente";
import { Campo, Casilla, Marca, Titulo } from "@/components/ui";
import { esDemo } from "@/lib/entorno";
import { paginaPersonal } from "@/lib/sesion";
import { leerHojaDemo } from "@/sheets/demo";
import { estadoCredencial } from "@/sheets/google";
import { leerMapeo } from "@/sheets/sheetsAdapter";
import { estadoSync } from "@/sheets/sincronizar";
import { editarHojaDemo, guardarMapeo, probarConexion } from "../../acciones-panel";

export default async function Hojas() {
  await paginaPersonal("admin");
  const demo = esDemo(), s = await estadoSync(), m = await leerMapeo(), c = estadoCredencial(), h = demo ? await leerHojaDemo() : null;
  const T = (p: { n: string; e: string; v: string | number; a?: string; r?: boolean }) => <Campo nombre={p.n} etiqueta={p.e} defaultValue={p.v} ayuda={p.a} required={p.r} maxLength={100} />;
  return (
    <>
      <Titulo extra={<Marca tono={s?.error ? "mal" : demo ? "medio" : "bien"}>{s?.error ? "Con error" : demo ? "Usando la hoja de ejemplo" : "Conectado"}</Marca>}>Google Sheets</Titulo>
      {s && <p className="mb-4">Última lectura: {s.alumnos} alumnos, {s.matriculas} matrículas 2027 pagadas y {s.apoderados} filas de apoderados.</p>}
      {Boolean(s?.avisos.length) && <details className="caja mb-5 p-4" open><summary className="font-bold">Para revisar en la hoja ({s!.avisos.length})</summary><ul className="mt-2 list-disc space-y-1 pl-5">{s!.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul></details>}

      {h && (
        <Formulario accion={editarHojaDemo} boton="Guardar hoja de ejemplo" className="caja mb-6 space-y-3 p-4">
          <h2 className="text-lg font-bold">Hoja de ejemplo</h2>
          <p>Marca un pago como si lo hubieras anotado en Google Sheets y luego pulsa «Sincronizar ahora».</p>
          <div className="overflow-x-auto"><table className="tabla"><thead><tr><th>Alumno</th><th>Matrícula 2027</th><th>Pensiones pagadas</th></tr></thead><tbody>
            {h.alumnos.map((a, i) => <tr key={a.nombre}><td>{a.nombre}<span className="block text-sm text-suave">{a.grado}</span></td><td><Casilla nombre={`mat_${i}`} etiqueta="Pagado" marcada={h.matriculas.some((x) => x.nombre === a.nombre)} /></td>
              <td><select name={`pen_${i}`} className="campo min-w-40" aria-label={`Pensiones pagadas de ${a.nombre}`} defaultValue={h.pensiones.filter((x) => x.nombre === a.nombre && x.pagado > 0).length}>{["Ninguna", "Marzo", "Hasta abril", "Hasta mayo", "Hasta junio", "Hasta julio", "Hasta agosto", "Hasta setiembre", "Hasta octubre", "Hasta noviembre", "Todo el año"].map((t, n) => <option key={t} value={n}>{t}</option>)}</select></td></tr>)}
          </tbody></table></div>
        </Formulario>
      )}

      <section className="caja mb-6 space-y-3 p-4">
        <h2 className="text-lg font-bold">Conexión</h2>
        <p>{c.listo ? <>Credencial lista. El libro debe estar compartido como <b>Lector</b> con <b className="break-all">{c.correo}</b>.</> : c.error}</p>
        <p className="text-suave">El portal solo lee el libro, nunca escribe en él. La credencial y el libro se configuran en el servidor (archivo .env) y no se muestran aquí.{demo && " Para usarlos, cambia MODO=real."}</p>
        <Formulario accion={probarConexion} boton="Probar conexión" estilo="btn-borde" className="" />
      </section>

      <Formulario accion={guardarMapeo} boton="Guardar pestañas y columnas" className="space-y-6">
        <h2 className="text-lg font-bold">Pestañas y columnas</h2>
        <p className="!mt-1 text-suave">Viene listo para tu libro «FINANZAS COLEGIO 2026». Mayúsculas y tildes no importan.</p>
        <fieldset className="caja grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-4"><legend className="sr-only">Alumnos y pensiones</legend><h3 className="font-bold sm:col-span-2 xl:col-span-4">Alumnos y pensiones (una pestaña por grado)</h3>
          <div className="sm:col-span-2 xl:col-span-4"><Campo nombre="g_pestanas" etiqueta="Pestañas de grado" ayuda="Una por línea."><textarea id="g_pestanas" name="g_pestanas" className="campo" rows={6} defaultValue={m.grados.pestanas.join("\n")} required /></Campo></div>
          <T n="g_colAlumno" e="Columna del alumno" v={m.grados.colAlumno} r /><T n="g_colPension" e="Columna de la pensión mensual" v={m.grados.colPension} r /><T n="g_colSeccion" e="Columna de sección" v={m.grados.colSeccion} a="Vacío si no existe." /><T n="g_anio" e="Año de las pensiones" v={m.grados.anio} a="Tu libro actual tiene las de 2026. Cámbialo a 2027 con el libro nuevo." r />
        </fieldset>
        <fieldset className="caja grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3"><legend className="sr-only">Matrícula 2027</legend><h3 className="font-bold sm:col-span-2 xl:col-span-3">Matrícula 2027</h3>
          <T n="m_pestana" e="Pestaña" v={m.matricula.pestana} r /><T n="m_colAlumno" e="Columna del alumno" v={m.matricula.colAlumno} r /><T n="m_colGrado" e="Columna del grado" v={m.matricula.colGrado} /><T n="m_colMonto" e="Columna del monto" v={m.matricula.colMonto} /><T n="m_colFecha" e="Columna de la fecha" v={m.matricula.colFecha} />
          <T n="m_colConcepto" e="Columna del concepto" v={m.matricula.colConcepto} /><T n="m_textoConcepto" e="Texto que identifica la matrícula" v={m.matricula.textoConcepto} /><T n="m_colEstado" e="Columna de estado" v={m.matricula.colEstado} a="Solo si tu hoja dice «Pagado»." /><T n="m_textoPagado" e="Texto que significa pagado" v={m.matricula.textoPagado} />
        </fieldset>
        <fieldset className="caja grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3"><legend className="sr-only">Apoderados</legend><h3 className="font-bold sm:col-span-2 xl:col-span-3">Apoderados</h3>
          <T n="a_pestana" e="Pestaña" v={m.apoderados.pestana} a="Vacío = se registran en este panel." /><T n="a_colAlumno" e="Columna del alumno" v={m.apoderados.colAlumno} /><T n="a_colApoderado" e="Columna del apoderado" v={m.apoderados.colApoderado} /><T n="a_colDni" e="Columna del DNI" v={m.apoderados.colDni} /><T n="a_colCelular" e="Columna del celular" v={m.apoderados.colCelular} /><T n="a_colParentesco" e="Columna del parentesco" v={m.apoderados.colParentesco} />
        </fieldset>
      </Formulario>
    </>
  );
}
