import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Formulario } from "@/components/cliente";
import { Puerta } from "@/components/puerta";
import { Campo } from "@/components/ui";
import { CLAVES_DEMO } from "@/db/semilla";
import { leerAjustes } from "@/lib/ajustes";
import { esDemo } from "@/lib/entorno";
import { personalActual } from "@/lib/sesion";
import { entrarPersonal } from "../acciones-panel";

export const metadata: Metadata = { title: "Ingreso del personal" };

export default async function Ingresar() {
  if (await personalActual()) redirect("/panel");
  const { moduloProfesores } = await leerAjustes();
  return (
    <Puerta personal titulo="Ingreso del personal" texto="Usa la cuenta que te creó el Admin." pie={<Link className="underline" href="/entrar">Soy padre o apoderado</Link>}>
      <Formulario accion={entrarPersonal} boton="Entrar" ancho>
        <Campo nombre="usuario" etiqueta="Usuario" autoComplete="username" autoCapitalize="none" required />
        <Campo nombre="clave" etiqueta="Clave" type="password" autoComplete="current-password" required />
      </Formulario>
      {esDemo() && (
        <div className="mt-5 rounded-lg bg-medio-f p-3 text-sm text-medio">
          <p className="font-bold">Cuentas de prueba</p>
          <ul>{Object.entries(CLAVES_DEMO).filter(([u]) => u !== "profesor" || moduloProfesores).map(([u, c]) => <li key={u}>{u} · {c}</li>)}</ul>
        </div>
      )}
    </Puerta>
  );
}
