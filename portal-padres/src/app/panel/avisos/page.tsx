import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { alumnos, avisos } from "@/db/schema";
import { Formulario } from "@/components/cliente";
import { Campo, Parrafos, Titulo, Vacio } from "@/components/ui";
import { grados } from "@/lib/panel";
import { momento } from "@/lib/reloj";
import { paginaPersonal } from "@/lib/sesion";
import { borrarAviso, publicarAviso } from "../../acciones-panel";

export default async function Avisos() {
  await paginaPersonal("avisos.gestionar");
  const db = await getDb(), l = await db.select().from(avisos).orderBy(desc(avisos.publicado));
  const gs = grados((await db.select().from(alumnos)).map((a) => ({ grado: a.gradoManual || a.grado })));
  return (
    <>
      <Titulo>Avisos</Titulo>
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Formulario accion={publicarAviso} boton="Publicar aviso" limpiar className="caja space-y-3 p-4">
          <Campo nombre="titulo" etiqueta="Título" maxLength={120} required />
          <Campo nombre="cuerpo" etiqueta="Mensaje"><textarea id="cuerpo" name="cuerpo" className="campo" rows={4} maxLength={3000} required /></Campo>
          <Campo nombre="grado" etiqueta="Para"><select id="grado" name="grado" className="campo"><option value="">Todas las familias</option>{gs.map((g) => <option key={g}>{g}</option>)}</select></Campo>
        </Formulario>
        <div className="space-y-3">
          {!l.length && <Vacio>Todavía no hay avisos.</Vacio>}
          {l.map((a) => <article key={a.id} className="caja p-4"><h2 className="font-bold">{a.titulo}</h2><p className="text-sm text-suave">{a.grado || "Todas las familias"} · {momento(a.publicado)} · {a.autorNombre}</p><div className="my-2"><Parrafos texto={a.cuerpo} /></div><Formulario accion={borrarAviso} boton="Borrar" estilo="btn-mal" className="" confirmar="Las familias dejarán de ver este aviso."><input type="hidden" name="id" value={a.id} /></Formulario></article>)}
        </div>
      </div>
    </>
  );
}
