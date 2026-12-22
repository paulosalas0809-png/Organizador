import { redirect } from "next/navigation";
import { padreActual, personalActual } from "@/lib/sesion";

export default async function Inicio() {
  if (await padreActual()) redirect("/padre");
  redirect((await personalActual()) ? "/panel" : "/entrar");
}
