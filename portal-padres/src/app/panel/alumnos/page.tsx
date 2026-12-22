import Link from "next/link";
import { Marca, MarcaPago, Titulo, Vacio } from "@/components/ui";
import { accesoDe, grados, tablero, TEXTO_QR, TONO_QR } from "@/lib/panel";
import { paginaPersonal, tiene } from "@/lib/sesion";
import { plano } from "@/sheets/leerLibro";

export default async function Alumnos({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = await paginaPersonal("alumnos.ver"), q = await searchParams, verPagos = tiene(p, "pagos.ver");
  const todos = await tablero();
  const l = todos.filter((x) => (!q.q || plano(`${x.nombre} ${x.apoderados.map((a) => `${a.nombre} ${a.dni}`).join(" ")}`).includes(plano(q.q))) && (!q.grado || x.grado === q.grado)
    && (!q.matricula || (q.matricula === "pagada") === x.pagada) && (!q.acceso || accesoDe(x) === q.acceso) && (!verPagos || !q.pago || (x.pagada && x.pago.estado === q.pago)));
  return (
    <>
      <Titulo>Alumnos y accesos</Titulo>
      <form className="caja mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]" key={JSON.stringify(q)}>
        <input name="q" type="search" className="campo" placeholder="Alumno, apoderado o DNI" aria-label="Buscar" defaultValue={q.q} />
        <select name="grado" className="campo" aria-label="Grado" defaultValue={q.grado ?? ""}><option value="">Todos los grados</option>{grados(todos).map((g) => <option key={g}>{g}</option>)}</select>
        <select name="matricula" className="campo" aria-label="Matrícula" defaultValue={q.matricula ?? ""}><option value="">Toda matrícula</option><option value="pagada">Pagada</option><option value="pendiente">Pendiente</option></select>
        <select name="acceso" className="campo" aria-label="Acceso" defaultValue={q.acceso ?? ""}><option value="">Todo acceso</option>{Object.entries(TEXTO_QR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className="btn btn-azul">Filtrar</button>
      </form>
      <p className="mb-2 text-sm text-suave">{l.length} de {todos.length} alumnos{q.pago === "deuda" && verPagos ? " · con deuda vencida" : ""}</p>
      {!l.length ? <Vacio>Ningún alumno coincide con el filtro.</Vacio> : (
        <ul className="caja divide-y divide-linea">
          {l.map((x) => (
            <li key={x.id}>
              <Link href={`/panel/alumnos/${x.id}`} className="grid gap-x-4 gap-y-2 px-4 py-3 hover:bg-tinta-cla md:grid-cols-[1.3fr_1fr_1.3fr] md:items-center">
                <span className="min-w-0"><b>{x.nombre}</b><span className="block text-sm text-suave">{x.grado}{x.seccion && ` · ${x.seccion}`}{!x.enHoja && " · ya no está en la hoja"}</span></span>
                <span className="min-w-0 text-sm">{x.apoderados.map((a) => a.nombre).join(", ") || <span className="text-suave">Sin apoderado registrado</span>}</span>
                <span className="flex flex-wrap gap-1.5"><Marca tono={x.pagada ? "bien" : "medio"}>{x.pagada ? "Matrícula pagada" : "Matrícula pendiente"}</Marca><Marca tono={TONO_QR[accesoDe(x)]} icono={false}>QR: {TEXTO_QR[accesoDe(x)].toLowerCase()}</Marca>{verPagos && x.pagada && x.pago.estado !== "alDia" && <MarcaPago estado={x.pago.estado} />}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
