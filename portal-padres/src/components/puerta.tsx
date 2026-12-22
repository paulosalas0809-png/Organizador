import type { ReactNode } from "react";
import { GraduationCap } from "lucide-react";
import { leerAjustes } from "@/lib/ajustes";

/** Marco de las pantallas de ingreso. Verde para familias, azul tinta para el personal. */
export async function Puerta({ titulo, texto, children, personal, pie }: { titulo: string; texto: string; children: ReactNode; personal?: boolean; pie: ReactNode }) {
  const { colegio } = await leerAjustes();
  return (
    <main className={`min-h-dvh ${personal ? "bg-tinta" : "bg-pizarra"} px-4 pb-10 pt-[max(2.5rem,env(safe-area-inset-top))]`}>
      <div className="mx-auto max-w-md">
        <div className="flex items-center gap-3 text-white">
          <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-tiza text-texto"><GraduationCap size={28} aria-hidden /></span>
          <p className="leading-tight"><span className="block text-lg font-bold">{colegio}</span>{personal ? "Panel del colegio" : "Portal de Padres 2027"}</p>
        </div>
        <section className="mt-8 rounded-2xl bg-white p-5 sm:p-7">
          <h1 className="text-2xl font-bold">{titulo}</h1>
          <p className="mb-5 mt-1 text-suave">{texto}</p>
          {children}
        </section>
        <div className="mt-6 text-center text-white">{pie}</div>
      </div>
    </main>
  );
}
