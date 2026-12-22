import { getDb } from "@/db";
import { incidencias } from "@/db/schema";
import { NIVEL, Titulo } from "@/components/ui";
import { BotonImprimir } from "@/components/cliente";
import { accesoDe, grados, tablero } from "@/lib/panel";
import { soles } from "@/lib/reloj";
import { paginaPersonal, tiene } from "@/lib/sesion";

export default async function Reportes() {
  const p = await paginaPersonal("reportes.ver"), l = await tablero(), inc = await (await getDb()).select({ nivel: incidencias.nivel }).from(incidencias), pagos = tiene(p, "pagos.ver");
  const fila = (nombre: string, x: typeof l) => {
    const m = x.filter((a) => a.pagada);
    return { nombre, total: x.length, pagadas: m.length, activos: x.filter((a) => accesoDe(a) === "activado").length, recaudado: x.reduce((s, a) => s + (a.matricula?.monto ?? 0), 0), alDia: m.filter((a) => a.pago.estado === "alDia").length, por: m.filter((a) => a.pago.estado === "porVencer").length, deuda: m.filter((a) => a.pago.estado === "deuda").length, vencido: x.reduce((s, a) => s + a.pago.vencido, 0) };
  };
  const filas = grados(l).map((g) => fila(g, l.filter((a) => a.grado === g))), total = fila("Total", l);
  const Fila = ({ f, b }: { f: typeof total; b?: boolean }) => <tr className={b ? "bg-tinta-cla font-bold" : ""}><td className="whitespace-nowrap">{f.nombre}</td>{[f.total, f.pagadas, f.activos, ...(pagos ? [soles(f.recaudado), f.alDia, f.por, f.deuda, soles(f.vencido)] : [])].map((v, i) => <td key={i} className="whitespace-nowrap text-right tabular-nums">{v}</td>)}</tr>;
  return (
    <>
      <Titulo extra={<BotonImprimir />}>Reportes</Titulo>
      <h2 className="mb-2 text-lg font-bold">Por grado</h2>
      <div className="caja overflow-x-auto"><table className="tabla"><thead><tr><th>Grado</th>{["Alumnos", "Matriculados", "Accesos activos", ...(pagos ? ["Matrícula cobrada", "Al día", "Por vencer", "Con deuda", "Pensión vencida"] : [])].map((t) => <th key={t} className="text-right">{t}</th>)}</tr></thead><tbody>{filas.map((f) => <Fila key={f.nombre} f={f} />)}<Fila f={total} b /></tbody></table></div>
      {pagos && <p className="ayuda">«Al día», «Por vencer» y «Con deuda» cuentan solo a los matriculados en 2027. «Pensión vencida» suma a todos los alumnos de la hoja.</p>}
      <h2 className="mb-2 mt-8 text-lg font-bold">Incidencias por nivel</h2>
      <dl className="caja grid max-w-2xl grid-cols-2 sm:grid-cols-4">{Object.entries(NIVEL).map(([k, n]) => <div key={k} className="p-4"><dt className="text-suave">{n.texto}</dt><dd className="text-3xl font-bold tabular-nums">{inc.filter((i) => i.nivel === k).length}</dd></div>)}</dl>
    </>
  );
}
