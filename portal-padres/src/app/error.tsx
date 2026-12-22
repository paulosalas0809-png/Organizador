"use client";
export default function ErrorGeneral({ reset }: { reset: () => void }) {
  return <main className="mx-auto max-w-md p-8 text-center"><h1 className="text-2xl font-bold">Algo salió mal</h1><p className="my-4 text-suave">No pudimos cargar esta página. Inténtalo otra vez en un momento.</p><button className="btn btn-verde" onClick={reset}>Reintentar</button></main>;
}
