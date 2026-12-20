import { useEffect, useRef, useState } from 'react';
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { Button } from '../shared/ui';

GlobalWorkerOptions.workerSrc = workerUrl;

export default function PdfDocument({ file, onReady }: { file: Blob; onReady?: (ok: boolean) => void }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [failed, setFailed] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let active = true;
    let task: ReturnType<typeof getDocument> | undefined;
    (async () => {
      const data = await file.arrayBuffer();
      if (!active) return;
      task = getDocument({ data, isEvalSupported: false, useSystemFonts: true });
      const document = await task.promise;
      if (active) setPdf(document);
    })().catch(() => { if (active) setFailed(true); });
    return () => { active = false; void task?.destroy(); };
  }, [file]);
  useEffect(() => {
    if (!pdf) return;
    onReady?.(false);
    let active = true;
    let render: RenderTask | undefined;
    (async () => {
      const sheet = await pdf.getPage(page);
      if (!active || !canvas.current) return;
      const original = sheet.getViewport({ scale: 1 });
      const viewport = sheet.getViewport({ scale: Math.min(2, 1500 / Math.max(original.width, original.height)) });
      canvas.current.width = viewport.width;
      canvas.current.height = viewport.height;
      render = sheet.render({ canvas: canvas.current, viewport });
      await render.promise;
      if (active) onReady?.(true);
    })().catch(() => { if (active) setFailed(true); });
    return () => { active = false; render?.cancel(); };
  }, [pdf, page, onReady]);
  if (failed) return <p role="alert">Não foi possível ler este PDF. Verifique se está protegido por palavra-passe ou peça um novo ficheiro.</p>;
  return <div className="pdf-sheet">{!pdf && <p>A abrir o PDF…</p>}<canvas ref={canvas} aria-label={`Página ${page} do documento`} />
    {pdf && pdf.numPages > 1 && <div className="row-between">
      <Button kind="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Anterior</Button>
      <span>{page} / {pdf.numPages}</span>
      <Button kind="secondary" disabled={page === pdf.numPages} onClick={() => setPage(page + 1)}>Seguinte</Button>
    </div>}
  </div>;
}
