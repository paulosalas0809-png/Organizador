import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clock, Circle } from "lucide-react";
import type { EstadoPago, EstadoPension } from "@/lib/pagos";
import { TEXTO_CUOTA, TEXTO_PAGO } from "@/lib/pagos";

export type Tono = "bien" | "medio" | "mal" | "neutro";
const TONO: Record<Tono, string> = { bien: "bg-bien-f text-bien", medio: "bg-medio-f text-medio", mal: "bg-mal-f text-mal", neutro: "bg-tinta-cla text-tinta" };
const ICONO = { bien: CheckCircle2, medio: Clock, mal: AlertTriangle, neutro: Circle };

export function Marca({ tono, children, icono = true }: { tono: Tono; children: ReactNode; icono?: boolean }) {
  const I = ICONO[tono];
  return <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-sm font-semibold whitespace-nowrap ${TONO[tono]}`}>{icono && <I size={15} aria-hidden />}{children}</span>;
}
export const tonoPago: Record<EstadoPago, Tono> = { alDia: "bien", porVencer: "medio", deuda: "mal" };
export const tonoCuota: Record<EstadoPension, Tono> = { pagada: "bien", porVencer: "medio", vencida: "mal", pendiente: "neutro" };
export const MarcaPago = ({ estado }: { estado: EstadoPago }) => <Marca tono={tonoPago[estado]}>{TEXTO_PAGO[estado]}</Marca>;
export const MarcaCuota = ({ estado }: { estado: EstadoPension }) => <Marca tono={tonoCuota[estado]}>{TEXTO_CUOTA[estado]}</Marca>;
export const NIVEL: Record<string, { texto: string; tono: Tono }> = { informativo: { texto: "Informativo", tono: "neutro" }, leve: { texto: "Leve", tono: "medio" }, moderado: { texto: "Moderado", tono: "medio" }, grave: { texto: "Grave", tono: "mal" } };
export const MarcaNivel = ({ nivel }: { nivel: string }) => <Marca tono={NIVEL[nivel].tono} icono={nivel === "grave"}>{NIVEL[nivel].texto}</Marca>;

export function Vacio({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-[#8a9690] px-4 py-8 text-center text-suave">{children}</p>;
}
export function Titulo({ children, extra }: { children: ReactNode; extra?: ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">{children}</h1>{extra}</div>;
}
export function Campo({ nombre, etiqueta, ayuda, children, ...p }: { nombre: string; etiqueta: string; ayuda?: string; children?: ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="min-w-0">
      <label className="etiqueta" htmlFor={p.id ?? nombre}>{etiqueta}</label>
      {children ?? <input id={nombre} name={nombre} className="campo" {...p} />}
      {ayuda && <p className="ayuda">{ayuda}</p>}
    </div>
  );
}
export function Casilla({ nombre, etiqueta, ayuda, marcada, ...p }: { nombre: string; etiqueta: string; ayuda?: string; marcada?: boolean; disabled?: boolean }) {
  return (
    <label className="flex items-start gap-3 py-1.5">
      <input type="checkbox" name={nombre} defaultChecked={marcada} className="mt-0.5 size-5 shrink-0 accent-azul" {...p} />
      <span><span className="font-semibold">{etiqueta}</span>{ayuda && <span className="block text-sm text-suave">{ayuda}</span>}</span>
    </label>
  );
}
export function Parrafos({ texto }: { texto: string }) {
  return <>{texto.split(/\n{2,}/).map((p, i) => <p key={i} className="mt-2 whitespace-pre-line first:mt-0">{p}</p>)}</>;
}
export function CintaDemo({ texto }: { texto: string }) {
  return <p className="no-imprimir bg-tiza px-4 py-1.5 text-center text-sm font-semibold text-texto">{texto}</p>;
}
