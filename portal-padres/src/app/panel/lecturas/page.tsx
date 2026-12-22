import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { aceptaciones, alumnos, apoderados, incidencias, incidenciasLeidas, vinculos } from "@/db/schema";
import { Marca, MarcaNivel, Titulo, Vacio } from "@/components/ui";
import { reglamentoVigente } from "@/lib/padre";
import { fechaCorta, momento } from "@/lib/reloj";
import { paginaPersonal } from "@/lib/sesion";

export default async function Lecturas({ searchParams }: { searchParams: Promise<{ solo?: string }> }) {
  await paginaPersonal("lecturas.ver");
  const solo = (await searchParams).solo === "pendientes", db = await getDb(), reg = await reglamentoVigente();
  const [aps, links, inc, leidas, acept] = await Promise.all([
    db.select().from(apoderados).orderBy(apoderados.nombre), db.select().from(vinculos),
    db.select({ i: incidencias, alumno: alumnos.nombre }).from(incidencias).innerJoin(alumnos, eq(alumnos.id, incidencias.alumnoId)).orderBy(desc(incidencias.fecha)),
    db.select().from(incidenciasLeidas), reg ? db.select().from(aceptaciones).where(eq(aceptaciones.reglamentoId, reg.id)) : [],
  ]);
  const deReg = aps.map((a) => ({ ...a, cuando: acept.find((x) => x.apoderadoId === a.id)?.aceptado }));
  const filas = inc.flatMap(({ i, alumno }) => links.filter((l) => l.alumnoId === i.alumnoId).map((l) => ({ i, alumno, ap: aps.find((a) => a.id === l.apoderadoId)!, cuando: leidas.find((x) => x.incidenciaId === i.id && x.apoderadoId === l.apoderadoId && x.version === i.version)?.leida })));
  const Estado = ({ cuando, activo, si }: { cuando?: number; activo: number | null; si: string }) => (cuando ? <><Marca tono="bien">{si}</Marca><span className="mt-1 block text-sm text-suave">{momento(cuando)}</span></> : <Marca tono={activo ? "medio" : "neutro"}>{activo ? "Pendiente" : "Aún no activa su acceso"}</Marca>);
  const r = deReg.filter((a) => !solo || !a.cuando), f = filas.filter((x) => !solo || !x.cuando);
  return (
    <>
      <Titulo extra={<a className="btn btn-borde" href={solo ? "/panel/lecturas" : "/panel/lecturas?solo=pendientes"}>{solo ? "Ver todos" : "Ver solo pendientes"}</a>}>Confirmaciones de lectura</Titulo>
      <div className="grid items-start gap-8 xl:grid-cols-2">
        <section>
          <h2 className="mb-2 text-lg font-bold">Reglamento{reg && `, versión ${reg.version}`} <span className="font-normal text-suave">({deReg.filter((a) => a.cuando).length} de {deReg.length})</span></h2>
          {r.length ? <div className="caja overflow-x-auto"><table className="tabla"><thead><tr><th>Apoderado</th><th>Estado</th></tr></thead><tbody>{r.map((a) => <tr key={a.id}><td>{a.nombre}</td><td><Estado cuando={a.cuando} activo={a.activado} si="Aceptado" /></td></tr>)}</tbody></table></div> : <Vacio>Nadie por mostrar.</Vacio>}
        </section>
        <section>
          <h2 className="mb-2 text-lg font-bold">Incidencias <span className="font-normal text-suave">({filas.filter((x) => x.cuando).length} de {filas.length})</span></h2>
          {f.length ? <div className="caja overflow-x-auto"><table className="tabla"><thead><tr><th>Incidencia</th><th>Apoderado</th><th>Estado</th></tr></thead><tbody>{f.map((x) => <tr key={x.i.id + x.ap.id}><td><b>{x.alumno}</b><span className="mb-1 block text-sm text-suave">{fechaCorta(x.i.fecha)} · {x.i.categoria}</span><MarcaNivel nivel={x.i.nivel} /></td><td>{x.ap.nombre}</td><td><Estado cuando={x.cuando} activo={x.ap.activado} si="Enterado" /></td></tr>)}</tbody></table></div> : <Vacio>Nada por mostrar.</Vacio>}
        </section>
      </div>
    </>
  );
}
