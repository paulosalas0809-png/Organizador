import { BookOpenText, House, LogOut, MessageSquareText, ReceiptText, ScrollText } from "lucide-react";
import { EnlaceNav, SelectorHijo } from "@/components/cliente";
import { CintaDemo } from "@/components/ui";
import { esDemo } from "@/lib/entorno";
import { hijoDelPadre } from "@/lib/padre";
import { refrescarDatos } from "@/lib/refrescar";
import { fechaLarga, hoy } from "@/lib/reloj";
import { salirPadre } from "@/app/acciones-padre";

export default async function MarcoPadre({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { hijo, hijos, ajustes } = await hijoDelPadre(id);
  await refrescarDatos();
  const nav = [["", "Inicio", House], ["/notas", "Notas", BookOpenText], ["/conducta", "Conducta", MessageSquareText], ["/pagos", "Pagos", ReceiptText], ["/reglamento", "Reglamento", ScrollText]] as const;
  const corto = (n: string) => n.split(" ").slice(2).join(" ") || n;
  return (
    <div className="min-h-dvh pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-10">
      {esDemo() && <CintaDemo texto={`Demo con datos inventados · hoy es ${fechaLarga(await hoy())}`} />}
      <header className="bg-pizarra px-4 pb-5 pt-[max(1rem,env(safe-area-inset-top))] text-white">
        <div className="mx-auto max-w-2xl">
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 truncate">{ajustes.colegio}</p>
            <form action={salirPadre}><button className="-mr-2 inline-flex min-h-11 items-center gap-1.5 px-2"><LogOut size={18} aria-hidden />Salir</button></form>
          </div>
          <p className="mt-2 text-[1.7rem] font-bold leading-tight">{hijo.nombre}</p>
          <p className="mt-1">{hijo.grado}{hijo.seccion && ` · Sección ${hijo.seccion}`} · Año escolar 2027</p>
          {hijos.length > 1 && <SelectorHijo actual={hijo.id} hijos={hijos.map((h) => ({ id: h.id, nombre: corto(h.nombre), grado: h.grado }))} />}
        </div>
      </header>
      <nav aria-label="Secciones" className="fixed inset-x-0 bottom-0 z-10 border-t border-linea bg-white pb-[env(safe-area-inset-bottom)] sm:static sm:border-b sm:border-t-0">
        <div className="mx-auto grid max-w-2xl grid-cols-5">
          {nav.map(([r, t, I]) => (
            <EnlaceNav key={t} href={`/padre/${id}${r}`} exacto={!r} activo="flex flex-col items-center gap-0.5 border-t-4 border-pizarra pb-2 pt-1.5 text-[13px] font-bold text-pizarra sm:border-t-0 sm:border-b-4 sm:py-2" normal="flex flex-col items-center gap-0.5 border-t-4 border-transparent pb-2 pt-1.5 text-[13px] text-suave sm:border-t-0 sm:border-b-4 sm:py-2">
              <I size={23} aria-hidden />{t}
            </EnlaceNav>
          ))}
        </div>
      </nav>
      <main className="mx-auto max-w-2xl px-4 py-6">{children}</main>
    </div>
  );
}
