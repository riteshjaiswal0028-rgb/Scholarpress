/**
 * Pictures inside a PDF page, as PNG files with their place on the page.
 * Used by the reading view and by the Scholarly download so a figure that is a picture in the author's PDF is shown where it belongs
 * instead of a "see the original PDF" box. Pure functions plus one pdf.js walk; no DOM and no canvas, so it runs in the server runtime.
 * Only raster pictures are read. Charts drawn with vector lines are not pictures, so their captions stay as they are.
 */

export interface PdfImagePlacement {
  /** 1-based page number. */
  page: number;
  /** Lower-left corner and size on the page, in PDF points (same space as the text positions). */
  x: number; y: number; w: number; h: number;
  png: Uint8Array;
  /** Pixel size of `png`. */
  px: number; py: number;
}

/** The part of a pdf.js page this module uses. */
export interface PdfjsPageLike {
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[] }>;
  objs: { get(id: string, cb?: (o: unknown) => void): unknown };
  commonObjs: { get(id: string, cb?: (o: unknown) => void): unknown };
}
export interface PdfjsOps { save: number; restore: number; transform: number; paintImageXObject: number; paintInlineImageXObject: number; paintImageXObjectRepeat?: number }

const MAX_SIDE = 1600;
const MAX_PIXELS = 12_000_000;

let crcTable: Uint32Array | null = null;
function crc32(buf: Uint8Array, start: number, end: number): number {
  if (!crcTable) { crcTable = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; } }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflate(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate");
  const w = cs.writable.getWriter();
  void w.write(raw as unknown as BufferSource).catch(() => undefined);
  void w.close().catch(() => undefined);
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

/** Pixels as 8-bit samples: 1 (grey), 3 (RGB) or 4 (RGBA) per pixel, whichever the data length says. Null when the length matches none. */
function toSamples(width: number, height: number, data: Uint8Array | Uint8ClampedArray): { channels: 1 | 3 | 4; px: Uint8Array } | null {
  const n = width * height;
  if (data.length === n * 4) return { channels: 4, px: data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.length) };
  if (data.length === n * 3) return { channels: 3, px: data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.length) };
  if (data.length === n) return { channels: 1, px: data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.length) };
  const stride = (width + 7) >> 3;
  if (data.length === stride * height) { // one bit per pixel, 1 = white
    const px = new Uint8Array(n);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) px[y * width + x] = (data[y * stride + (x >> 3)]! >> (7 - (x & 7))) & 1 ? 255 : 0;
    return { channels: 1, px };
  }
  return null;
}

/** Box-average the picture down by a whole factor so a page of figures stays a reasonable size. */
function shrink(width: number, height: number, channels: number, px: Uint8Array, f: number): { width: number; height: number; px: Uint8Array } {
  const nw = Math.max(1, Math.floor(width / f)), nh = Math.max(1, Math.floor(height / f));
  const out = new Uint8Array(nw * nh * channels);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) for (let c = 0; c < channels; c++) {
    let sum = 0, cnt = 0;
    for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) { sum += px[((y * f + dy) * width + (x * f + dx)) * channels + c]!; cnt++; }
    out[(y * nw + x) * channels + c] = Math.round(sum / cnt);
  }
  return { width: nw, height: nh, px: out };
}

/** PNG file bytes for raw pixel data (grey 1 bit, RGB or RGBA). Null when the data cannot be read or is too large. */
export async function encodePng(width: number, height: number, data: Uint8Array | Uint8ClampedArray): Promise<{ png: Uint8Array; width: number; height: number } | null> {
  if (!(width > 0 && height > 0) || width * height > MAX_PIXELS) return null;
  const s = toSamples(width, height, data);
  if (!s) return null;
  let { channels, px } = s; let w = width, h = height;
  if (channels === 4) { // a picture with no transparency is stored as RGB, a third smaller
    let opaque = true;
    for (let i = 3; i < px.length; i += 4) if (px[i] !== 255) { opaque = false; break; }
    if (opaque) { const rgb = new Uint8Array(w * h * 3); for (let i = 0, j = 0; i < px.length; i += 4) { rgb[j++] = px[i]!; rgb[j++] = px[i + 1]!; rgb[j++] = px[i + 2]!; } px = rgb; channels = 3; }
  }
  const f = Math.ceil(Math.max(w, h) / MAX_SIDE);
  if (f > 1) { const r = shrink(w, h, channels, px, f); w = r.width; h = r.height; px = r.px; }
  const rowLen = w * channels;
  const raw = new Uint8Array((rowLen + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (rowLen + 1)] = 0; raw.set(px.subarray(y * rowLen, (y + 1) * rowLen), y * (rowLen + 1) + 1); }
  const idat = await deflate(raw);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = channels === 4 ? 6 : channels === 3 ? 2 : 0;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return { png: out, width: w, height: h };
}

const mul = (m: number[], t: number[]) => [m[0]! * t[0]! + m[2]! * t[1]!, m[1]! * t[0]! + m[3]! * t[1]!, m[0]! * t[2]! + m[2]! * t[3]!, m[1]! * t[2]! + m[3]! * t[3]!, m[0]! * t[4]! + m[2]! * t[5]! + m[4]!, m[1]! * t[4]! + m[3]! * t[5]! + m[5]!] as number[];

async function getObj(page: PdfjsPageLike, id: string): Promise<unknown> {
  const store = id.startsWith("g_") ? page.commonObjs : page.objs;
  return await Promise.race([
    new Promise<unknown>((res) => { try { store.get(id, (o) => res(o)); } catch { res(null); } }),
    new Promise<unknown>((res) => setTimeout(() => res(null), 3000)),
  ]);
}

interface ImgData { width?: number; height?: number; data?: Uint8Array | Uint8ClampedArray }

/**
 * The raster pictures painted on one page, each with its place. Decorative bits (tiny pictures, a full-page background) are left out.
 * `budget.left` is the number of PNG bytes still allowed for the whole document; a picture that would go over is skipped.
 */
export async function collectPageImages(page: PdfjsPageLike, ops: PdfjsOps, pageNumber: number, pageW: number, pageH: number, budget: { left: number }): Promise<PdfImagePlacement[]> {
  const out: PdfImagePlacement[] = [];
  let list: { fnArray: number[]; argsArray: unknown[] };
  try { list = await page.getOperatorList(); } catch { return out; }
  let ctm = [1, 0, 0, 1, 0, 0]; const stack: number[][] = [];
  const seen = new Set<string>();
  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i]!; const args = list.argsArray[i] as unknown[] | null;
    if (fn === ops.save) { stack.push(ctm.slice()); continue; }
    if (fn === ops.restore) { ctm = stack.pop() ?? ctm; continue; }
    if (fn === ops.transform && args) { ctm = mul(ctm, args as number[]); continue; }
    const isImg = fn === ops.paintImageXObject || fn === ops.paintInlineImageXObject || (ops.paintImageXObjectRepeat !== undefined && fn === ops.paintImageXObjectRepeat);
    if (!isImg || !args) continue;
    const w = Math.hypot(ctm[0]!, ctm[1]!), h = Math.hypot(ctm[2]!, ctm[3]!);
    const x = Math.min(ctm[4]!, ctm[4]! + ctm[0]! + ctm[2]!), y = Math.min(ctm[5]!, ctm[5]! + ctm[1]! + ctm[3]!);
    if (w < 40 || h < 30) continue;
    if (w > pageW * 0.97 && h > pageH * 0.97) continue;
    const key = `${typeof args[0] === "string" ? args[0] : "inline" + i}:${Math.round(x)}:${Math.round(y)}`;
    if (seen.has(key)) continue; seen.add(key);
    const obj = (typeof args[0] === "string" ? await getObj(page, args[0]) : args[0]) as ImgData | null;
    if (!obj || !obj.width || !obj.height || !obj.data) continue;
    const enc = await encodePng(obj.width, obj.height, obj.data);
    if (!enc || enc.png.length > budget.left) continue;
    budget.left -= enc.png.length;
    out.push({ page: pageNumber, x, y, w, h, png: enc.png, px: enc.width, py: enc.height });
  }
  return out;
}
