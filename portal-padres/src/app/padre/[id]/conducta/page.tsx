import { CheckCheck } from "lucide-react";
import { Formulario } from "@/components/cliente";
import { SinMatricula } from "@/components/padre";
import { MarcaNivel, Parrafos, Titulo, Vacio } from "@/components/ui";
import { hijoDelPadre, incidenciasDe } from "@/lib/padre";
import { NOMBRE_ROL } from "@/lib/permisos";
import { fechaLarga, momento } from "@/lib/reloj";
import { marcarEnterado } from "@/app/acciones-padre";

export default async function Conducta({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { hijo, padre, ajustes } = await hijoDelPadre(id);
  if (!hijo.habilitado) return <SinMatricula telefono={ajustes.telefono} />;
  const lista = await incidenciasDe(id, padre.id);
  return (
    <>
      <Titulo>Conducta e incidencias</Titulo>
      {!lista.length && <Vacio>No hay incidencias registradas.</Vacio>}
      <div className="space-y-4">
        {lista.map((i) => (
          <article key={i.id} className={`caja p-4 ${i.leida ? "" : "border-2 border-pizarra"}`}>
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">{i.categoria}</h2><MarcaNivel nivel={i.nivel} /></div>
            <p className="text-sm text-suave">{fechaLarga(i.fecha)}{i.editada && " · actualizada por el colegio"}</p>
            <div className="mt-3"><Parrafos texto={i.descripcion} /></div>
            {i.accion && <div className="mt-3 rounded-lg bg-pizarra-cla p-3"><p className="text-sm font-bold">Acuerdo o acción tomada</p><Parrafos texto={i.accion} /></div>}
            <p className="mt-3 text-sm text-suave">Registrado por {i.autorNombre} ({NOMBRE_ROL[i.autorRol]})</p>
            <div className="mt-3">
              {i.leida ? <p className="flex items-center gap-2 font-semibold text-bien"><CheckCheck size={20} aria-hidden />Enterado el {momento(i.leida)}</p>
                : <Formulario accion={marcarEnterado} boton="Marcar como enterado" estilo="btn-verde" ancho className=""><input type="hidden" name="id" value={i.id} /><input type="hidden" name="version" value={i.version} /></Formulario>}
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
