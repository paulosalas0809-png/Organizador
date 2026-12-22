import type { Metadata } from "next";
import { LogOut, Menu } from "lucide-react";
import { EnlaceNav, Formulario } from "@/components/cliente";
import { CintaDemo } from "@/components/ui";
import { leerAjustes } from "@/lib/ajustes";
import { esDemo } from "@/lib/entorno";
import { NOMBRE_ROL, type Permiso } from "@/lib/permisos";
import { refrescarDatos } from "@/lib/refrescar";
import { fechaLarga, hoy, momentoReal } from "@/lib/reloj";
import { paginaPersonal, tiene } from "@/lib/sesion";
import { estadoSync } from "@/sheets/sincronizar";
import { salirPersonal, sincronizarAhora } from "../acciones-panel";

export const metadata: Metadata = { title: "Panel del colegio" };

const MENU: [string, string, Permiso | "admin" | null][] = [
  ["/panel", "Inicio", null], ["/panel/alumnos", "Alumnos y accesos", "alumnos.ver"], ["/panel/docente", "Mis cursos", "notas.registrar"], ["/panel/incidencias", "Incidencias", "incidencias.crear"],
  ["/panel/lecturas", "Confirmaciones", "lecturas.ver"], ["/panel/avisos", "Avisos", "avisos.gestionar"], ["/panel/reglamento", "Reglamento", "reglamento.gestionar"], ["/panel/reportes", "Reportes", "reportes.ver"],
  ["/panel/auditoria", "Auditoría", "auditoria.ver"], ["/panel/usuarios", "Usuarios y permisos", "admin"], ["/panel/hojas", "Google Sheets", "admin"], ["/panel/ajustes", "Ajustes", "admin"],
];

export default async function MarcoPanel({ children }: { children: React.ReactNode }) {
  const p = await paginaPersonal();
  await refrescarDatos();
  const a = await leerAjustes(), s = await estadoSync();
  const menu = MENU.filter(([r, , permiso]) => (!permiso || tiene(p, permiso)) && (r !== "/panel/docente" || a.moduloProfesores));
  const enlaces = menu.map(([r, texto]) => <EnlaceNav key={r} href={r} exacto={r === "/panel"} activo="block rounded-md bg-tiza px-3 py-2 font-bold text-texto" normal="block rounded-md px-3 py-2 text-white hover:bg-white/15">{texto}</EnlaceNav>);
  return (
    <div className="min-h-dvh bg-mesa">
      {esDemo() && <CintaDemo texto={`Demo con datos inventados · hoy es ${fechaLarga(await hoy())}`} />}
      <div className="lg:grid lg:grid-cols-[15rem_1fr]">
        <aside className="no-imprimir bg-tinta text-white lg:min-h-dvh">
          <div className="flex items-start justify-between gap-3 px-4 py-4 lg:block">
            <div className="leading-tight"><p className="text-lg font-bold">{a.colegio}</p><p className="mt-1 text-sm text-white/85">{p.nombre} · {NOMBRE_ROL[p.rol]}</p></div>
            <form action={salirPersonal} className="lg:mt-3"><button className="inline-flex min-h-10 items-center gap-2 rounded-md border border-white/50 px-3 text-sm"><LogOut size={16} aria-hidden />Salir</button></form>
          </div>
          <nav aria-label="Panel" className="hidden space-y-1 px-3 pb-6 lg:block">{enlaces}</nav>
          <details className="border-t border-white/20 lg:hidden"><summary className="flex items-center gap-2 px-4 py-3 font-semibold"><Menu size={20} aria-hidden />Menú</summary><nav aria-label="Panel" className="space-y-1 px-3 pb-4">{enlaces}</nav></details>
        </aside>
        <div className="min-w-0">
          {p.rol !== "profesor" && (
            <div className="no-imprimir flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-linea bg-white px-4 py-2 lg:px-8">
              <p className={`text-sm ${s?.error ? "font-semibold text-mal" : "text-suave"}`}>{s?.error ? `${s.error} Se muestra la última lectura buena.` : null} {s?.ultimaBuena ? `Hoja leída el ${await momentoReal(s.ultimaBuena)}` : "La hoja todavía no se ha leído"}</p>
              {tiene(p, "sync.ejecutar") && <Formulario accion={sincronizarAhora} boton="Sincronizar ahora" estilo="btn-borde !min-h-10 text-sm" className="" />}
            </div>
          )}
          <main className="px-4 py-6 lg:px-8">{children}</main>
        </div>
      </div>
    </div>
  );
}
