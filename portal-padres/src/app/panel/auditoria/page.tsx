import Link from "next/link";
import { desc, like, or } from "drizzle-orm";
import { getDb } from "@/db";
import { auditoria } from "@/db/schema";
import { Titulo, Vacio } from "@/components/ui";
import { NOMBRE_ROL } from "@/lib/permisos";
import { momento } from "@/lib/reloj";
import { paginaPersonal } from "@/lib/sesion";

const POR_PAGINA = 50;
export default async function Auditoria({ searchParams }: { searchParams: Promise<{ q?: string; p?: string }> }) {
  await paginaPersonal("auditoria.ver");
  const s = await searchParams, q = s.q?.trim() ?? "", pag = Math.max(1, Math.floor(Number(s.p)) || 1);
  const l = await (await getDb()).select().from(auditoria).where(q ? or(like(auditoria.actor, `%${q}%`), like(auditoria.accion, `%${q}%`), like(auditoria.detalle, `%${q}%`)) : undefined).orderBy(desc(auditoria.momento), desc(auditoria.id)).limit(POR_PAGINA + 1).offset((pag - 1) * POR_PAGINA);
  const ir = (n: number) => `/panel/auditoria?${new URLSearchParams({ q, p: String(n) })}`;
  return (
    <>
      <Titulo>Auditoría</Titulo>
      <form className="mb-4 flex gap-3"><input key={q} name="q" type="search" className="campo sm:!w-80" placeholder="Persona, acción o alumno" aria-label="Buscar" defaultValue={q} /><button className="btn btn-borde">Buscar</button></form>
      {!l.length ? <Vacio>Sin registros.</Vacio> : <ul className="caja divide-y divide-linea">{l.slice(0, POR_PAGINA).map((r) => <li key={r.id} className="grid gap-x-4 px-4 py-3 md:grid-cols-[12rem_14rem_1fr]"><span className="text-sm text-suave">{momento(r.momento)}</span><span>{r.actor}<span className="block text-sm text-suave">{NOMBRE_ROL[r.rol] ?? r.rol}</span></span><span className="min-w-0 break-words"><b>{r.accion}</b><span className="block">{r.detalle}</span></span></li>)}</ul>}
      <div className="mt-4 flex gap-3">{pag > 1 && <Link className="btn btn-borde" href={ir(pag - 1)}>Más recientes</Link>}{l.length > POR_PAGINA && <Link className="btn btn-borde" href={ir(pag + 1)}>Más antiguos</Link>}</div>
    </>
  );
}
