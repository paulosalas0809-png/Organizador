import { redirect } from "next/navigation";
import { hijosDe } from "@/lib/qr";
import { padreActual } from "@/lib/sesion";
import { refrescarDatos } from "@/lib/refrescar";
import { salirPadre } from "../acciones-padre";

export default async function Padre() {
  const p = await padreActual();
  if (!p) redirect("/entrar");
  await refrescarDatos();
  const hijos = await hijosDe(p.id);
  const h = hijos.find((x) => x.habilitado) ?? hijos[0];
  if (h) redirect(`/padre/${h.id}`);
  return <main className="mx-auto max-w-md p-6 text-center"><h1 className="text-2xl font-bold">Hola, {p.nombre}</h1><p className="my-4">Tu cuenta todavía no tiene alumnos vinculados. Comunícate con el colegio.</p><form action={salirPadre}><button className="btn btn-borde">Salir</button></form></main>;
}
