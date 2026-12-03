import {
  getDocument,
  VerbosityLevel,
  type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import "pdfjs-dist/legacy/build/pdf.worker.mjs";
import { TextBuilder } from "./text";
import { IngestionError, MAX_TEXT_LENGTH, type ParsedText } from "./types";

const MAX_PAGES = 100;
const MAX_PAGE_ITEMS = 20_000;

interface TextPiece {
  value: string;
  x: number;
  y: number;
  width: number;
  height: number;
  direction: string;
}

async function readPage(page: PDFPageProxy): Promise<TextPiece[]> {
  const reader = page
    .streamTextContent({ disableNormalization: true })
    .getReader();
  const pieces: TextPiece[] = [];
  let length = 0;
  let itemCount = 0;
  let done = false;
  try {
    while (!done) {
      const chunk = await reader.read();
      if (chunk.done) {
        done = true;
        continue;
      }
      for (const item of chunk.value.items) {
        if (++itemCount > MAX_PAGE_ITEMS)
          throw new IngestionError("extraction_limit");
        if (!("str" in item) || !item.str.trim()) continue;
        length += item.str.length;
        if (length > MAX_TEXT_LENGTH)
          throw new IngestionError("extraction_limit");
        const x: number = item.transform[4];
        const y: number = item.transform[5];
        if (![x, y, item.width, item.height].every(Number.isFinite)) {
          throw new IngestionError("invalid_file");
        }
        pieces.push({
          value: item.str,
          x,
          y,
          width: item.width,
          height: item.height,
          direction: item.dir,
        });
      }
    }
    return pieces;
  } finally {
    if (!done) await reader.cancel();
    reader.releaseLock();
  }
}

function addPageText(builder: TextBuilder, pieces: TextPiece[], page: number) {
  let paragraph = 0;
  let row: TextPiece[] = [];
  const flush = () => {
    if (!row.length) return;
    row.sort((a, b) => a.x - b.x);
    let segment: TextPiece[] = [];
    const addSegment = () => {
      if (!segment.length) return;
      const rtl = segment[0].direction === "rtl";
      if (rtl) segment.reverse();
      let line = "";
      let previous: TextPiece | undefined;
      for (const piece of segment) {
        if (previous) {
          const gap = rtl
            ? previous.x - piece.x - piece.width
            : piece.x - previous.x - previous.width;
          if (
            gap >
              Math.max(0.5, Math.min(previous.height, piece.height) * 0.14) &&
            !/\s$/u.test(previous.value) &&
            !/^\s/u.test(piece.value)
          ) {
            line += " ";
          }
        }
        line += piece.value;
        previous = piece;
      }
      builder.add(line, ++paragraph, page);
      segment = [];
    };
    for (const piece of row) {
      const previous = segment.at(-1);
      if (
        previous &&
        piece.x - previous.x - previous.width >
          Math.max(24, previous.height * 2)
      ) {
        addSegment();
      }
      segment.push(piece);
    }
    addSegment();
    row = [];
  };
  pieces.sort((a, b) => b.y - a.y || a.x - b.x);
  for (const piece of pieces) {
    const first = row[0];
    if (
      first &&
      first.y - piece.y >
        Math.max(1.5, Math.min(first.height, piece.height) * 0.32)
    ) {
      flush();
    }
    row.push(piece);
  }
  flush();
}

export async function parsePdf(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<ParsedText> {
  // PDF.js sees only bytes. No URL, external font/CMap locations, or rendering pipeline.
  const task = getDocument({
    data: bytes,
    stopAtErrors: true,
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    useWasm: false,
    verbosity: VerbosityLevel.ERRORS,
  });
  try {
    const document = await task.promise;
    if (document.numPages > MAX_PAGES)
      throw new IngestionError("extraction_limit");
    if (await document.getJSActions()) throw new IngestionError("invalid_file");
    const builder = new TextBuilder();
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      if (await page.getJSActions()) throw new IngestionError("invalid_file");
      addPageText(builder, await readPage(page), number);
      page.cleanup();
    }
    return builder.finish();
  } finally {
    await task.destroy();
  }
}
