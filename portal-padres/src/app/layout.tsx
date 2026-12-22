import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import "./globals.css";
import { leerAjustes } from "@/lib/ajustes";
import { RegistrarPwa } from "@/components/cliente";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  const { colegio } = await leerAjustes();
  return {
    title: { default: `Portal de Padres 2027 - ${colegio}`, template: `%s · ${colegio}` },
    description: "Matrícula, notas, conducta y pagos de tu hijo.",
    manifest: "/manifest.webmanifest",
    appleWebApp: { capable: true, title: "Portal Padres", statusBarStyle: "default" },
    icons: { icon: "/icono-192.png", apple: "/icono-180.png" },
  };
}
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#1d4a3c" };

export default function Raiz({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es-PE">
      <body>{children}<RegistrarPwa /></body>
    </html>
  );
}
