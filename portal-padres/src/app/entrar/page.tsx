import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Formulario } from "@/components/cliente";
import { Puerta } from "@/components/puerta";
import { Campo } from "@/components/ui";
import { PIN_DEMO } from "@/db/semilla";
import { esDemo } from "@/lib/entorno";
import { padreActual } from "@/lib/sesion";
import { entrarPadre } from "../acciones-padre";

export const metadata: Metadata = { title: "Ingreso de padres" };

export default async function Entrar() {
  if (await padreActual()) redirect("/padre");
  return (
    <Puerta titulo="Hola, familia" texto="Entra con tu DNI y el PIN que creaste." pie={<Link className="underline" href="/ingresar">Soy personal del colegio</Link>}>
      <Formulario accion={entrarPadre} boton="Entrar" estilo="btn-verde" ancho>
        <Campo nombre="dni" etiqueta="DNI del apoderado" autoComplete="username" inputMode="text" maxLength={12} required />
        <Campo nombre="pin" etiqueta="PIN de 6 números" type="password" inputMode="numeric" autoComplete="current-password" maxLength={6} required />
      </Formulario>
      <p className="mt-6 border-t border-linea pt-4">¿Primera vez? <Link className="font-semibold text-pizarra underline" href="/activar">Activa tu acceso</Link> con la tarjeta QR que te dio el colegio.</p>
      <p className="mt-2 text-sm text-suave">Si olvidaste tu PIN, pide un QR nuevo al colegio.</p>
      {esDemo() && <p className="mt-4 rounded-lg bg-medio-f p-3 text-sm text-medio"><b>Prueba:</b> DNI 00000001 (dos hijos, al día) o 00000003 (con deuda). PIN {PIN_DEMO}.</p>}
    </Puerta>
  );
}
