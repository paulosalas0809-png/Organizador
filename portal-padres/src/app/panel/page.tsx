import Link from "next/link";
import { asc, desc } from "drizzle-orm";
import { getDb } from "@/db";
import { alumnos, incidencias } from "@/db/schema";
import { MarcaNivel, Marca, Titulo } from "@/components/ui";
import { accesoDe, tablero, TEXTO_QR, TONO_QR } from "@/lib/panel";
import { fechaCorta } from "@/lib/reloj";
import { paginaPersonal, tiene } from "@/lib/sesion";
import { eq } from "drizzle-orm";

export default async function InicioPanel({ searchParams }: { searchParams: Promise<{ sin?: string }> }) {
  const p = await paginaPersonal();
  const sin = (await searchParams).sin;
  const aviso = sin && <p className="mb-4 rounded-lg bg-mal-f px-4 py-3 text-mal">Tu cuenta no tiene permiso para esa sección.</p>;
  if (p.rol === "profesor") return <>{aviso}<Titulo>Hola, {p.nombre}</Titulo><p>En <Link className="font-semibold text-azul underline" href="/panel/docente">Mis cursos</Link> registras notas y en <Link className="font-semibold text-azul underline" href="/panel/incidencias">Incidencias</Link>, lo ocurrido con tus alumnos.</p></>;
  const verAlumnos = tiene(p, "alumnos.ver");
  const filas = verAlumnos ? await tablero() : [];
  const cuenta = (f: (x: (typeof filas)[number]) => boolean) => filas.filter(f).length;
  const datos: [string, number, string][] = [
    ["Matrículas pagadas", cuenta((x) => x.pagada), "/panel/alumnos?matricula=pagada"], ["Matrículas pendientes", cuenta((x) => !x.pagada), "/panel/alumnos?matricula=pendiente"],
    ["Accesos activados", cuenta((x) => accesoDe(x) === "activado"), "/panel/alumnos?acceso=activado"],
    ...(tiene(p, "pagos.ver") ? [["Con deuda vencida", cuenta((x) => x.pagada && x.pago.estado === "deuda"), "/panel/alumnos?pago=deuda"] as [string, number, string]] : []),
  ];
  const porHacer = filas.filter((x) => ["listo", "vencido", "sinApoderado"].includes(accesoDe(x)));
  const ultimas = tiene(p, "incidencias.crear") ? await (await getDb()).select({ i: incidencias, a: alumnos.nombre }).from(incidencias).innerJoin(alumnos, eq(alumnos.id, incidencias.alumnoId)).orderBy(desc(incidencias.fecha), asc(alumnos.nombre)).limit(5) : [];
  return (
    <>
      {aviso}
      <Titulo>Hola, {p.nombre}</Titulo>
      {verAlumnos && <dl className="caja mb-6 grid grid-cols-2 lg:grid-cols-4">{datos.map(([t, n, r]) => <Link key={t} href={r} className="border-b border-r border-linea p-4 hover:bg-tinta-cla"><dt className="text-suave">{t}</dt><dd className="text-3xl font-bold tabular-nums">{n}</dd></Link>)}</dl>}
      <div className="grid gap-6 xl:grid-cols-2">
        {verAlumnos && (
          <section>
            <h2 className="mb-2 text-lg font-bold">Accesos por entregar</h2>
            <ul className="caja divide-y divide-linea">
              {porHacer.slice(0, 8).map((x) => <li key={x.id}><Link className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-tinta-cla" href={`/panel/alumnos/${x.id}`}><span><b>{x.nombre}</b><span className="block text-sm text-suave">{x.grado}</span></span><Marca tono={TONO_QR[accesoDe(x)]}>{TEXTO_QR[accesoDe(x)]}</Marca></Link></li>)}
              {!porHacer.length && <li className="px-4 py-3 text-suave">No hay accesos pendientes.</li>}
            </ul>
            {porHacer.length > 8 && <p className="mt-2 text-sm text-suave">Y {porHacer.length - 8} más en Alumnos y accesos.</p>}
          </section>
        )}
        {tiene(p, "incidencias.crear") && (
          <section>
            <h2 className="mb-2 text-lg font-bold">Últimas incidencias</h2>
            <ul className="caja divide-y divide-linea">
              {ultimas.map(({ i, a }) => <li key={i.id}><Link className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-tinta-cla" href={`/panel/incidencias#${i.id}`}><span><b>{a}</b><span className="block text-sm text-suave">{fechaCorta(i.fecha)} · {i.categoria}</span></span><MarcaNivel nivel={i.nivel} /></Link></li>)}
              {!ultimas.length && <li className="px-4 py-3 text-suave">Todavía no hay incidencias.</li>}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}
