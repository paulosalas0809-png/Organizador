import { Lock } from "lucide-react";
import type { Ajustes } from "@/lib/ajustes";
import type { Cuota } from "@/lib/pagos";
import { MESES, soles } from "@/lib/reloj";

export function SinMatricula({ telefono }: { telefono: string }) {
  return (
    <div className="caja p-6 text-center">
      <Lock className="mx-auto text-suave" size={32} aria-hidden />
      <h2 className="mt-3 text-xl font-bold">Se abrirá con la matrícula 2027</h2>
      <p className="mt-2 text-suave">Todavía no figura el pago de matrícula 2027 de este estudiante. Si ya pagaste, comunícate con el colegio{telefono && ` al ${telefono}`}.</p>
    </div>
  );
}
export function RecordatorioDeuda({ cuotas, ajustes }: { cuotas: Cuota[]; ajustes: Ajustes }) {
  const v = cuotas.filter((c) => c.estado === "vencida");
  if (!ajustes.mostrarAvisoDeuda || !v.length) return null;
  return (
    <div className="rounded-xl bg-medio-f p-4 text-medio">
      <p className="font-bold">{v.map((c) => MESES[c.mes - 1]).join(", ")}{ajustes.mostrarMontos && `: ${soles(v.reduce((s, c) => s + c.saldo, 0))}`}</p>
      <p className="mt-1">{ajustes.mensajeDeuda}</p>
      {ajustes.telefono && <p className="mt-1">Teléfono del colegio: <b>{ajustes.telefono}</b></p>}
    </div>
  );
}
