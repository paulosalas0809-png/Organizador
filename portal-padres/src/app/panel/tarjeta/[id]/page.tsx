import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { apoderados, codigosQr } from "@/db/schema";
import { BotonCopiar, BotonDescargarPng, BotonImprimir } from "@/components/cliente";
import { Titulo } from "@/components/ui";
import { leerAjustes } from "@/lib/ajustes";
import { hijosDe } from "@/lib/qr";
import { paginaPersonal } from "@/lib/sesion";
import { ANCHO, tarjeta } from "@/lib/tarjeta";

export default async function Tarjeta({ params }: { params: Promise<{ id: string }> }) {
  await paginaPersonal("qr.emitir");
  const db = await getDb();
  const qr = await db.query.codigosQr.findFirst({ where: eq(codigosQr.id, (await params).id) });
  if (!qr) notFound();
  const ap = (await db.query.apoderados.findFirst({ where: eq(apoderados.id, qr.apoderadoId) }))!;
  const hijos = (await hijosDe(ap.id)).filter((h) => h.habilitado);
  const volver = <Link href={hijos[0] ? `/panel/alumnos/${hijos[0].id}` : "/panel/alumnos"} className="no-imprimir text-azul underline">Volver al alumno</Link>;
  if (qr.estado !== "activo" || qr.expira < Date.now() || !hijos.length)
    return <>{volver}<Titulo>Esta tarjeta ya no sirve</Titulo><p>{qr.estado === "usado" ? "El padre ya activó su acceso con ella. Ahora entra con su DNI y su PIN." : "Fue revocada, venció o la matrícula ya no figura como pagada."}</p></>;
  const a = await leerAjustes();
  const conPin = Boolean(qr.pinHash);
  const t = await tarjeta(qr.id, a.colegio, hijos, conPin ? "pin" : "dni");
  const mensaje = `Hola, ${ap.nombre.split(" ")[0]}. 👋\n\nLa matrícula 2027 de ${hijos.map((h) => h.nombre).join(" y ")} está confirmada. Ya puedes entrar al Portal de Padres de *${a.colegio}* para ver notas, conducta y pagos.\n\n1. Abre este enlace: ${t.enlace}\n2. Escribe ${conPin ? "el PIN que te dará el colegio" : "tu DNI"}.\n3. Crea tu PIN de 6 números.\n\nCódigo de respaldo: ${t.codigo}\n\nEl enlace es personal y sirve una sola vez. Por favor, no lo compartas.`;
  const cel = ap.celular.replace(/\D/g, "");
  const local = /localhost|127\.0\.0\.1/.test(t.base);
  return (
    <>
      {volver}
      <div className="no-imprimir mt-2"><Titulo>Tarjeta de acceso</Titulo></div>
      {local && <p className="no-imprimir mb-4 rounded-lg bg-medio-f px-4 py-3 text-medio">Estás en tu computadora, así que este QR solo abre aquí. Cuando publiques la app, usará su dirección de internet.</p>}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,26rem)_1fr]">
        <div className="max-w-md [&_svg]:h-auto [&_svg]:w-full" role="img" aria-label={`Tarjeta QR de ${hijos.map((h) => h.nombre).join(" y ")}. Código de respaldo ${t.codigo}`} dangerouslySetInnerHTML={{ __html: t.svg }} />
        <div className="no-imprimir min-w-0 space-y-5">
          <div className="flex flex-wrap gap-2"><BotonDescargarPng svg={t.svg} ancho={ANCHO} alto={t.alto} nombre={`acceso-${hijos[0].nombre.toLowerCase().normalize("NFD").replace(/[^a-z ]/g, "").replace(/ +/g, "-")}.png`} /><BotonImprimir /></div>
          <section>
            <h2 className="mb-2 text-lg font-bold">Mensaje para WhatsApp</h2>
            <div className="mb-3 flex flex-wrap gap-2"><BotonCopiar texto={mensaje}>Copiar mensaje</BotonCopiar>{cel.length >= 9 && <a className="btn btn-borde" target="_blank" rel="noreferrer" href={`https://wa.me/${cel.length === 9 ? `51${cel}` : cel}?text=${encodeURIComponent(mensaje)}`}>Abrir WhatsApp</a>}</div>
            <p id="mensaje" className="caja whitespace-pre-wrap p-4 [overflow-wrap:anywhere]">{mensaje}</p>
          </section>
        </div>
      </div>
    </>
  );
}
