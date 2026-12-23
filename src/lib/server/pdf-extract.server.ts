import { toPdfItems, type PdfPageText } from "@/lib/domain/pdf-structure";
import { collectPageImages, type PdfjsPageLike } from "@/lib/domain/pdf-images";

/** Total PNG bytes allowed for the pictures of one document (the reading view sends them to the browser inline). */
const IMAGE_BUDGET = 5_000_000;

/**
 * The text (with positions) and raster pictures of every page of a PDF, for the reading view and for the Scholarly download.
 * Returns null when the file has more than `maxPages` pages.
 */
export async function readPdfPages(bytes: Uint8Array, opts: { maxPages: number; images: boolean }): Promise<PdfPageText[] | null> {
  const { getDocumentProxy, getResolvedPDFJS } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes);
  if (pdf.numPages > opts.maxPages) return null;
  const ops = ((await getResolvedPDFJS()) as unknown as { OPS: Record<string, number> }).OPS;
  const o = { save: ops["save"]!, restore: ops["restore"]!, transform: ops["transform"]!, paintImageXObject: ops["paintImageXObject"]!, paintInlineImageXObject: ops["paintInlineImageXObject"]!, ...(ops["paintImageXObjectRepeat"] !== undefined ? { paintImageXObjectRepeat: ops["paintImageXObjectRepeat"] } : {}) };
  const budget = { left: IMAGE_BUDGET };
  const pages: PdfPageText[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const pg = await pdf.getPage(i);
    const vp = pg.getViewport({ scale: 1 });
    const items = toPdfItems(await pg.getTextContent());
    const images = opts.images ? (await collectPageImages(pg as unknown as PdfjsPageLike, o, i, vp.width, vp.height, budget)).map(({ x, y, w, h, png }) => ({ x, y, w, h, png })) : [];
    pages.push({ width: vp.width, height: vp.height, items, images });
  }
  return pages;
}
