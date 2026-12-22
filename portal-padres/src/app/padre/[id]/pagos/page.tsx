import { RecordatorioDeuda } from "@/components/padre";
import { Marca, MarcaCuota, Titulo } from "@/components/ui";
import { hijoDelPadre, pagosDe } from "@/lib/padre";
import { fechaCorta, fechaLarga, MESES, momentoReal, soles } from "@/lib/reloj";
import { estadoSync } from "@/sheets/sincronizar";

export default async function Pagos({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { hijo, ajustes } = await hijoDelPadre(id);
  const [{ cuotas, vencido }, sync] = [await pagosDe(id), await estadoSync()];
  const m = hijo.matricula;
  const anio = cuotas[0]?.anio;
  return (
    <div className="space-y-6">
      <Titulo>Pagos y pensiones</Titulo>
      <section className="caja p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">Matrícula 2027</h2><Marca tono={hijo.habilitado ? "bien" : "medio"}>{hijo.habilitado ? "Pagada" : m?.estadoHoja === "parcial" ? "Pago incompleto" : "Pendiente"}</Marca></div>
        <p className="mt-1 text-suave">{hijo.habilitado ? (m?.estadoHoja === "pagada" ? `${ajustes.mostrarMontos ? soles(m.monto) : "Pago registrado"}${m.fecha ? `, ${fechaLarga(m.fecha)}` : ""}` : "Validada por el colegio") : `Todavía no figura el pago completo.${ajustes.telefono ? ` Consultas: ${ajustes.telefono}.` : ""}`}</p>
      </section>
      <RecordatorioDeuda cuotas={cuotas} ajustes={ajustes} />
      {ajustes.mostrarCronograma && cuotas.length > 0 && (
        <section>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-lg font-bold">Pensiones {anio}</h2>{ajustes.mostrarMontos && vencido > 0 && <p>Pendiente: <b>{soles(vencido)}</b></p>}</div>
          <ul className="caja divide-y divide-linea">
            {cuotas.map((c) => (
              <li key={`${c.anio}-${c.mes}`} className="flex items-center justify-between gap-3 px-4 py-3">
                <span><span className="block font-bold">{MESES[c.mes - 1]}</span><span className="text-sm text-suave">Vence el {fechaCorta(c.vence)}</span></span>
                <span className="text-right"><MarcaCuota estado={c.estado} />{ajustes.mostrarMontos && <span className="mt-1 block text-sm tabular-nums">{c.pagado > 0 && c.saldo > 0 ? `Falta ${soles(c.saldo)} de ${soles(c.monto)}` : soles(c.monto)}</span>}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {sync?.ultimaBuena && <p className="text-sm text-suave">Actualizado el {await momentoReal(sync.ultimaBuena)}<br />Un pago reciente puede tardar en aparecer.</p>}
    </div>
  );
}
