import { CheckCheck, FileDown } from "lucide-react";
import { BuscadorReglamento, Formulario } from "@/components/cliente";
import { Titulo, Vacio } from "@/components/ui";
import { aceptacionDe, hijoDelPadre, reglamentoVigente } from "@/lib/padre";
import { diaDe, fechaLarga, momento } from "@/lib/reloj";
import { aceptarReglamento } from "@/app/acciones-padre";

export default async function Reglamento({ params }: { params: Promise<{ id: string }> }) {
  const { padre } = await hijoDelPadre((await params).id);
  const r = await reglamentoVigente();
  if (!r) return <><Titulo>Reglamento</Titulo><Vacio>El colegio todavía no publicó el reglamento 2027.</Vacio></>;
  const a = await aceptacionDe(r.id, padre.id);
  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-bold">{r.titulo}</h1><p className="text-suave">Versión {r.version}, publicada el {fechaLarga(diaDe(r.publicado))}</p></div>
      {r.pdfNombre && <div className="space-y-3"><iframe src={`/reglamento-pdf/${r.id}`} title="Reglamento en PDF" className="hidden h-[70vh] w-full rounded-xl border border-linea sm:block" /><a className="btn btn-borde w-full" href={`/reglamento-pdf/${r.id}?descargar=1`}><FileDown size={18} aria-hidden />Descargar PDF</a></div>}
      {r.secciones.length > 0 && <BuscadorReglamento secciones={r.secciones} />}
      {a ? <p className="flex items-center gap-2 rounded-xl bg-bien-f p-4 font-semibold text-bien"><CheckCheck aria-hidden />Aceptaste el reglamento el {momento(a.aceptado)}</p>
        : <Formulario accion={aceptarReglamento} boton="He leído y acepto el reglamento 2027" estilo="btn-verde" ancho><input type="hidden" name="id" value={r.id} /></Formulario>}
    </div>
  );
}
