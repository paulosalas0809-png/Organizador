import { Formulario } from "@/components/cliente";
import { Campo, Casilla, Titulo } from "@/components/ui";
import { leerAjustes } from "@/lib/ajustes";
import { paginaPersonal } from "@/lib/sesion";
import { guardarAjustes } from "../../acciones-panel";

const Bloque = ({ titulo, children }: { titulo: string; children: React.ReactNode }) => <fieldset className="caja space-y-3 p-4"><legend className="sr-only">{titulo}</legend><h2 className="text-lg font-bold">{titulo}</h2>{children}</fieldset>;

export default async function PaginaAjustes() {
  await paginaPersonal("admin");
  const a = await leerAjustes();
  const N = ({ k, t, y, max = 365 }: { k: "diaVencimiento" | "diasProximo" | "diasTolerancia" | "montoMatricula" | "qrDias" | "syncMinutos" | "notaMinima"; t: string; y?: string; max?: number }) => <Campo nombre={k} etiqueta={t} ayuda={y} type="number" inputMode="decimal" min={0} max={max} step="any" defaultValue={a[k]} required />;
  return (
    <>
      <Titulo>Ajustes</Titulo>
      <Formulario accion={guardarAjustes} boton="Guardar ajustes" className="max-w-3xl space-y-5">
        <Bloque titulo="Colegio"><Campo nombre="colegio" etiqueta="Nombre del colegio" defaultValue={a.colegio} maxLength={80} required /><Campo nombre="telefono" etiqueta="Teléfono para consultas" defaultValue={a.telefono} maxLength={30} ayuda="Lo ven los padres." /></Bloque>
        <Bloque titulo="Qué ve el padre sobre pagos">
          <Casilla nombre="mostrarEstado" etiqueta="Estado de pago en el inicio" ayuda="«Al día», «Próximo a vencer» o «Con deuda pendiente»." marcada={a.mostrarEstado} />
          <Casilla nombre="mostrarCronograma" etiqueta="Cronograma de pensiones mes a mes" marcada={a.mostrarCronograma} />
          <Casilla nombre="mostrarMontos" etiqueta="Montos en soles" marcada={a.mostrarMontos} />
          <Casilla nombre="mostrarAvisoDeuda" etiqueta="Recordatorio cuando hay deuda" marcada={a.mostrarAvisoDeuda} />
          <Campo nombre="mensajeDeuda" etiqueta="Texto del recordatorio"><textarea id="mensajeDeuda" name="mensajeDeuda" className="campo" rows={3} maxLength={500} defaultValue={a.mensajeDeuda} /></Campo>
          <Casilla nombre="ocultarNotasConDeuda" etiqueta="Ocultar las notas mientras haya deuda vencida" ayuda="Viene apagado. Antes de encenderlo, revisa que la norma vigente se lo permita al colegio. Incidencias, avisos y reglamento nunca se ocultan por deuda." marcada={a.ocultarNotasConDeuda} />
        </Bloque>
        <Bloque titulo="Reglas de cobro"><div className="grid gap-4 sm:grid-cols-2"><N k="diaVencimiento" t="Día en que vence la pensión" y="0 = último día del mes." max={31} /><N k="diasProximo" t="Avisar cuántos días antes" max={30} /><N k="diasTolerancia" t="Días de tolerancia" y="Pasados estos días figura como vencida." max={60} /><N k="montoMatricula" t="Monto mínimo de matrícula" y="0 = cualquier pago registrado la da por pagada." max={10000} /></div></Bloque>
        <Bloque titulo="Accesos QR">
          <Campo nombre="activacion" etiqueta="Dato para activar el QR"><select id="activacion" name="activacion" className="campo" defaultValue={a.activacion}><option value="dni">DNI del apoderado</option><option value="pin">PIN que genera el colegio (más seguro)</option></select></Campo>
          <N k="qrDias" t="Días para usar el QR antes de que venza" />
        </Bloque>
        <Bloque titulo="Notas y profesores"><N k="notaMinima" t="Nota mínima aprobatoria" max={20} /><Casilla nombre="moduloProfesores" etiqueta="Encender el módulo de profesores (Fase 2)" ayuda="Los profesores podrán entrar y registrar notas e incidencias de sus alumnos asignados." marcada={a.moduloProfesores} /></Bloque>
        <Bloque titulo="Sincronización"><N k="syncMinutos" t="Leer la hoja cada cuántos minutos" y="Mínimo 2." max={1440} /></Bloque>
      </Formulario>
    </>
  );
}
