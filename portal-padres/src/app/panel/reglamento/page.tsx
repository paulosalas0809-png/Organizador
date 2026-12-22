import { EditorSecciones, Formulario } from "@/components/cliente";
import { Campo, Casilla, Titulo } from "@/components/ui";
import { reglamentoVigente } from "@/lib/padre";
import { diaDe, fechaLarga } from "@/lib/reloj";
import { paginaPersonal } from "@/lib/sesion";
import { publicarReglamento } from "../../acciones-panel";

export default async function ReglamentoPanel() {
  await paginaPersonal("reglamento.gestionar");
  const r = await reglamentoVigente();
  return (
    <>
      <Titulo>Reglamento</Titulo>
      <p className="mb-5 max-w-prose">{r ? `Versión vigente: ${r.version}, publicada por ${r.publicadoPor} el ${fechaLarga(diaDe(r.publicado))}.` : "Todavía no hay un reglamento publicado."} Al publicar cambios se crea una versión nueva y todos los padres deben aceptarla otra vez.</p>
      <Formulario key={r?.id} accion={publicarReglamento} boton="Publicar versión nueva" confirmar="Todos los padres tendrán que aceptar otra vez el reglamento." className="caja max-w-3xl space-y-5 p-4">
        <Campo nombre="titulo" etiqueta="Título" defaultValue={r?.titulo ?? "Reglamento interno 2027"} maxLength={120} required />
        <EditorSecciones inicial={r?.secciones ?? [{ titulo: "", contenido: "" }]} />
        <Campo nombre="pdf" etiqueta="PDF del reglamento (opcional)" type="file" accept="application/pdf" ayuda={r?.pdfNombre ? `Ahora: ${r.pdfNombre}. Si eliges otro, lo reemplaza.` : "Hasta 8 MB. Los padres podrán verlo y descargarlo."} />
        {r?.pdfNombre && <Casilla nombre="quitar_pdf" etiqueta="Quitar el PDF actual" />}
      </Formulario>
    </>
  );
}
