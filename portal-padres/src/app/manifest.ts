import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { leerAjustes } from "@/lib/ajustes";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  await connection();
  const { colegio } = await leerAjustes();
  return {
    id: "/padre", name: `Portal de Padres 2027 - ${colegio}`, short_name: "Portal Padres", lang: "es-PE",
    start_url: "/padre", scope: "/", display: "standalone", background_color: "#f3f7f3", theme_color: "#1d4a3c",
    icons: [
      { src: "/icono-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icono-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icono-512-mascara.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
