"use client";
import { startTransition, useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check, Copy, Download, Plus, Printer, Search, Trash2 } from "lucide-react";
import type { Estado } from "@/lib/accion";

type Accion = (previo: Estado, fd: FormData) => Promise<Estado>;

/** Formulario conectado al servidor. Si hay un error conserva lo escrito; si `limpiar`, se vacía al guardar. */
export function Formulario({ accion, children, boton, estilo = "btn-azul", limpiar, confirmar, className = "space-y-4", ancho }: { accion: Accion; children?: ReactNode; boton: ReactNode; estilo?: string; limpiar?: boolean; confirmar?: string; className?: string; ancho?: boolean }) {
  const [estado, enviar, cargando] = useActionState(accion, {});
  const [seguro, setSeguro] = useState(false);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (estado.ok && limpiar) ref.current?.reset(); }, [estado, limpiar]);
  return (
    <form ref={ref} className={className} onSubmit={(e) => {
      e.preventDefault();
      if (confirmar && !seguro) return setSeguro(true);
      setSeguro(false);
      const fd = new FormData(e.currentTarget);
      startTransition(() => enviar(fd));
    }}>
      {children}
      <div>
        {seguro ? (
          <div role="alertdialog" aria-label="Confirmar" className="rounded-lg border border-mal bg-mal-f p-3">
            <p className="mb-3 text-mal">{confirmar}</p>
            <div className="flex flex-wrap gap-2"><button className="btn bg-mal text-white">Sí, continuar</button><button type="button" className="btn btn-borde" onClick={() => setSeguro(false)}>Cancelar</button></div>
          </div>
        ) : <button className={`btn ${estilo} ${ancho ? "w-full" : ""}`} disabled={cargando}>{cargando ? "Un momento…" : boton}</button>}
        <div role="status" aria-live="polite">
          {!cargando && estado.error && <p className="mt-2 rounded-lg bg-mal-f px-3 py-2 text-mal">{estado.error}</p>}
          {!cargando && estado.ok && <p className="mt-2 rounded-lg bg-bien-f px-3 py-2 text-bien">{estado.ok}</p>}
          {!cargando && estado.pin && <p className="mt-2 rounded-lg bg-medio-f px-3 py-2 text-medio">PIN de activación: <b className="text-xl tracking-widest">{estado.pin}</b><br />Anótalo ahora: no se vuelve a mostrar. Entrégalo aparte del QR.</p>}
        </div>
      </div>
    </form>
  );
}

export function EnlaceNav({ href, children, exacto, activo, normal }: { href: string; children: ReactNode; exacto?: boolean; activo: string; normal: string }) {
  const ruta = usePathname();
  const si = exacto ? ruta === href : ruta === href || ruta.startsWith(`${href}/`);
  return <Link href={href} aria-current={si ? "page" : undefined} className={si ? activo : normal}>{children}</Link>;
}

/** Cambia de hijo sin salir de la sección en la que está. */
export function SelectorHijo({ hijos, actual }: { hijos: { id: string; nombre: string; grado: string }[]; actual: string }) {
  const ruta = usePathname();
  return (
    <nav aria-label="Elegir hijo" className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1">
      {hijos.map((h) => (
        <Link key={h.id} href={ruta.replace(`/padre/${actual}`, `/padre/${h.id}`)} aria-current={h.id === actual ? "true" : undefined}
          className={`shrink-0 rounded-lg px-3 py-2 text-left leading-tight ${h.id === actual ? "bg-tiza text-texto" : "border border-white/50 text-white"}`}>
          <span className="block font-bold">{h.nombre}</span><span className="text-sm">{h.grado}</span>
        </Link>
      ))}
    </nav>
  );
}

export function BotonCopiar({ texto, children }: { texto: string; children: ReactNode }) {
  const [e, setE] = useState<"" | "si" | "no">("");
  return (
    <button type="button" className="btn btn-verde" onClick={async () => {
      try { await navigator.clipboard.writeText(texto); setE("si"); } catch { setE("no"); }
      setTimeout(() => setE(""), 2500);
    }}>{e === "si" ? <Check size={18} /> : <Copy size={18} />}{e === "si" ? "Mensaje copiado" : e === "no" ? "Copia el texto de abajo" : children}</button>
  );
}
export const BotonImprimir = () => <button type="button" className="btn btn-borde" onClick={() => window.print()}><Printer size={18} />Imprimir</button>;

export function BotonDescargarPng({ svg, ancho, alto, nombre }: { svg: string; ancho: number; alto: number; nombre: string }) {
  const [error, setError] = useState(false);
  return (
    <button type="button" className="btn btn-borde" onClick={() => {
      const img = new Image();
      img.onerror = () => setError(true);
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = ancho * 2; c.height = alto * 2;
        c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
        c.toBlob((b) => {
          if (!b) return setError(true);
          const a = document.createElement("a");
          a.href = URL.createObjectURL(b); a.download = nombre; a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }, "image/png");
      };
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    }}><Download size={18} />{error ? "No se pudo. Usa Imprimir" : "Descargar imagen"}</button>
  );
}

/** Lee el código que viene detrás del # del enlace. Esa parte nunca se envía en la dirección ni queda en registros. */
export function CodigoDelQr() {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    const leer = () => {
      const t = decodeURIComponent(location.hash.slice(1));
      if (!t) return;
      setToken(t);
      history.replaceState(null, "", location.pathname);
    };
    leer();
    window.addEventListener("hashchange", leer);
    return () => window.removeEventListener("hashchange", leer);
  }, []);
  if (token) return <><input type="hidden" name="codigo" value={token} /><p className="flex items-center gap-2 rounded-lg bg-bien-f px-3 py-2 text-bien"><Check size={18} aria-hidden />Código QR leído</p></>;
  return (
    <div>
      <label className="etiqueta" htmlFor="codigo">Código de respaldo</label>
      <input id="codigo" name="codigo" className="campo uppercase" placeholder="Está en tu tarjeta" autoComplete="off" autoCapitalize="characters" maxLength={20} required />
    </div>
  );
}

const sinTildes = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function BuscadorReglamento({ secciones }: { secciones: { titulo: string; contenido: string }[] }) {
  const [q, setQ] = useState("");
  const b = sinTildes(q.trim());
  const l = secciones.filter((s) => !b || sinTildes(`${s.titulo} ${s.contenido}`).includes(b));
  return (
    <div>
      <div className="relative">
        <Search size={20} className="absolute left-3 top-3 text-suave" aria-hidden />
        <input type="search" className="campo pl-10" placeholder="Buscar en el reglamento" aria-label="Buscar en el reglamento" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="caja mt-3 divide-y divide-linea">
        {l.map((s) => (
          <details key={s.titulo + (b ? "*" : "")} open={Boolean(b)} className="px-4">
            <summary className="py-3.5 text-lg font-semibold">{s.titulo}</summary>
            <p className="pb-4 whitespace-pre-line">{s.contenido}</p>
          </details>
        ))}
        {!l.length && <p className="p-4 text-suave">No hay resultados para «{q}».</p>}
      </div>
    </div>
  );
}

export function EditorSecciones({ inicial }: { inicial: { titulo: string; contenido: string }[] }) {
  const [l, setL] = useState(() => inicial.map((s, i) => ({ ...s, k: i })));
  const sig = useRef(inicial.length);
  return (
    <div className="space-y-4">
      {l.map((s, i) => (
        <fieldset key={s.k} className="rounded-lg border border-linea p-3">
          <legend className="px-1 text-sm font-semibold text-suave">Sección {i + 1}</legend>
          <div className="flex gap-2">
            <input name="titulo_seccion" className="campo" aria-label={`Título de la sección ${i + 1}`} placeholder="Título" defaultValue={s.titulo} maxLength={120} />
            <button type="button" className="btn btn-borde" aria-label={`Quitar la sección ${i + 1}`} onClick={() => setL(l.filter((x) => x.k !== s.k))}><Trash2 size={18} /></button>
          </div>
          <textarea name="contenido_seccion" className="campo mt-2" rows={4} aria-label={`Texto de la sección ${i + 1}`} placeholder="Texto" defaultValue={s.contenido} />
        </fieldset>
      ))}
      <button type="button" className="btn btn-borde" onClick={() => setL([...l, { titulo: "", contenido: "", k: sig.current++ }])}><Plus size={18} />Agregar sección</button>
    </div>
  );
}

export function RegistrarPwa() {
  useEffect(() => { if (process.env.NODE_ENV === "production") navigator.serviceWorker?.register("/sw.js").catch(() => {}); }, []);
  return null;
}
