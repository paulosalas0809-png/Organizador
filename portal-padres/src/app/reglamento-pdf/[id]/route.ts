import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { reglamentos } from "@/db/schema";
import { padreActual, personalActual } from "@/lib/sesion";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await padreActual()) && !(await personalActual())) return new Response("Ingresa primero al portal.", { status: 401 });
  const r = await (await getDb()).query.reglamentos.findFirst({ where: eq(reglamentos.id, (await params).id) });
  if (!r?.pdfBase64) return new Response("No hay PDF.", { status: 404 });
  const modo = new URL(req.url).searchParams.has("descargar") ? "attachment" : "inline";
  return new Response(Buffer.from(r.pdfBase64, "base64"), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${modo}; filename="reglamento-2027-v${r.version}.pdf"`, "Cache-Control": "private, no-store" } });
}
