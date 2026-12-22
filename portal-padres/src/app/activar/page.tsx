import type { Metadata } from "next";
import Link from "next/link";
import { CodigoDelQr, Formulario } from "@/components/cliente";
import { Puerta } from "@/components/puerta";
import { Campo } from "@/components/ui";
import { leerAjustes } from "@/lib/ajustes";
import { activar } from "../acciones-padre";

export const metadata: Metadata = { title: "Activar acceso" };

export default async function Activar() {
  const { activacion } = await leerAjustes();
  return (
    <Puerta titulo="Activa tu acceso" texto="Solo se hace una vez. Después entrarás con tu DNI y tu PIN." pie={<Link className="underline" href="/entrar">Ya tengo mi PIN</Link>}>
      <Formulario accion={activar} boton="Activar y entrar" estilo="btn-verde" ancho>
        <CodigoDelQr />
        {activacion === "dni"
          ? <Campo nombre="dato" etiqueta="DNI del apoderado" ayuda="Para comprobar que eres tú." autoComplete="off" maxLength={12} required />
          : <Campo nombre="dato" etiqueta="PIN que te dio el colegio" ayuda="Son 6 números. Te lo entregaron aparte de la tarjeta." inputMode="numeric" autoComplete="off" maxLength={6} required />}
        <Campo nombre="pin" etiqueta="Crea tu PIN de 6 números" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} required />
        <Campo nombre="pin2" etiqueta="Repite tu PIN" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} required />
      </Formulario>
    </Puerta>
  );
}
