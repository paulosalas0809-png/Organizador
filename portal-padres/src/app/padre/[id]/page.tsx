import Link from "next/link";
import { ChevronRight, MessageSquareText, ScrollText } from "lucide-react";
import { RecordatorioDeuda, SinMatricula } from "@/components/padre";
import { MarcaPago, Parrafos } from "@/components/ui";
import { aceptacionDe, avisosPara, hijoDelPadre, incidenciasDe, notasDe, pagosDe, reglamentoVigente } from "@/lib/padre";
import { porCurso } from "@/lib/notas";
import { diaDe, fechaLarga, MESES, soles } from "@/lib/reloj";

export default async function Resumen({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { hijo, padre, ajustes } = await hijoDelPadre(id);
  if (!hijo.habilitado) return <SinMatricula telefono={ajustes.telefono} />;
  const [pagos, incidencias, reg, avisos, notas] = await Promise.all([pagosDe(id), incidenciasDe(id, padre.id), reglamentoVigente(), avisosPara(hijo.grado, 4), notasDe(id)]);
  const sinLeer = incidencias.filter((i) => !i.leida).length;
  const faltaReglamento = reg && !(await aceptacionDe(reg.id, padre.id));
  const oculto = ajustes.ocultarNotasConDeuda && pagos.estado === "deuda";
  const cursos = porCurso(notas);
  const general = cursos.length ? Math.round((cursos.reduce((s, c) => s + c.promedio, 0) / cursos.length) * 10) / 10 : null;
  const s = pagos.siguiente;
  return (
    <div className="space-y-6">
      <h1 className="sr-only">Resumen de {hijo.nombre}</h1>
      {(sinLeer > 0 || faltaReglamento) && (
        <section aria-label="Pendientes" className="divide-y divide-[#d9b535] overflow-hidden rounded-xl bg-tiza">
          {sinLeer > 0 && <Link href={`/padre/${id}/conducta`} className="flex items-center gap-3 p-4 font-semibold"><MessageSquareText aria-hidden /><span className="flex-1">{sinLeer === 1 ? "Hay 1 incidencia por leer" : `Hay ${sinLeer} incidencias por leer`}</span><ChevronRight aria-hidden /></Link>}
          {faltaReglamento && <Link href={`/padre/${id}/reglamento`} className="flex items-center gap-3 p-4 font-semibold"><ScrollText aria-hidden /><span className="flex-1">Falta aceptar el reglamento 2027</span><ChevronRight aria-hidden /></Link>}
        </section>
      )}
      {ajustes.mostrarEstado && (
        <section className="caja p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">Pagos</h2><MarcaPago estado={pagos.estado} /></div>
          {s && <p className="mt-2">Próxima pensión: <b>{MESES[s.mes - 1]}</b>{ajustes.mostrarMontos && `, ${soles(s.saldo)}`}. Vence el {fechaLarga(s.vence)}.</p>}
          <Link className="mt-2 inline-block font-semibold text-pizarra underline" href={`/padre/${id}/pagos`}>Ver pagos</Link>
        </section>
      )}
      <RecordatorioDeuda cuotas={pagos.cuotas} ajustes={ajustes} />
      {general !== null && !oculto && (
        <section className="caja flex items-center gap-4 p-4">
          <p className="text-5xl font-bold tabular-nums text-pizarra">{general.toFixed(1)}</p>
          <div><h2 className="text-lg font-bold">Promedio general</h2><Link className="font-semibold text-pizarra underline" href={`/padre/${id}/notas`}>Ver notas por curso</Link></div>
        </section>
      )}
      <section>
        <h2 className="mb-2 text-lg font-bold">Avisos del colegio</h2>
        {avisos.length ? <div className="caja divide-y divide-linea">{avisos.map((a) => <article key={a.id} className="p-4"><h3 className="font-bold">{a.titulo}</h3><p className="text-sm text-suave">{fechaLarga(diaDe(a.publicado))}</p><div className="mt-1.5"><Parrafos texto={a.cuerpo} /></div></article>)}</div> : <p className="text-suave">Por ahora no hay avisos.</p>}
      </section>
    </div>
  );
}
