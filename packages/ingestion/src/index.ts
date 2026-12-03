import {
  EXTRACTION_TIMEOUT_MS,
  IngestionError,
  MAX_SOURCE_BYTES,
  PARSER_VERSION,
  type DocumentFormat,
  type DocumentInput,
  type ExtractedDocument,
  type ParsedText,
  type ResumeCandidate,
  type WorkerInput,
  type WorkerResult,
} from "./types";

export {
  EXTRACTION_TIMEOUT_MS,
  IngestionError,
  MAX_SOURCE_BYTES,
} from "./types";
export type {
  DocumentInput,
  ExtractedDocument,
  IngestionErrorCode,
  ResumeCandidate,
  TextLocator,
} from "./types";

const mimeTypes: Record<DocumentFormat, readonly string[]> = {
  txt: ["text/plain"],
  md: ["text/markdown", "text/x-markdown", "text/plain"],
  pdf: ["application/pdf"],
  docx: [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/zip",
  ],
};

function recognizeFormat(
  name: string,
  mimeType: string | undefined,
  bytes: Uint8Array,
): DocumentFormat {
  const suffix = /\.([^.]+)$/u.exec(name)?.[1].toLowerCase();
  if (
    suffix !== "txt" &&
    suffix !== "md" &&
    suffix !== "pdf" &&
    suffix !== "docx"
  ) {
    throw new IngestionError("unsupported_format");
  }
  const mime = mimeType?.split(";")[0]?.trim().toLowerCase();
  if (
    mime &&
    mime !== "application/octet-stream" &&
    !mimeTypes[suffix].includes(mime)
  ) {
    throw new IngestionError("invalid_file");
  }
  const startsWith = (...signature: number[]) =>
    signature.every((byte, index) => bytes[index] === byte);
  const pdf = startsWith(0x25, 0x50, 0x44, 0x46, 0x2d);
  const zip = startsWith(0x50, 0x4b, 0x03, 0x04);
  if (pdf !== (suffix === "pdf") || zip !== (suffix === "docx")) {
    throw new IngestionError("invalid_file");
  }
  return suffix;
}

function parseInWorker(
  createWorker: () => Worker,
  request: WorkerInput,
): Promise<ParsedText> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = createWorker();
    } catch {
      reject(new IngestionError("parser_unavailable"));
      return;
    }
    const finish = (result: WorkerResult) => {
      clearTimeout(timer);
      worker.terminate();
      if (result.ok) resolve(result.data);
      else reject(new IngestionError(result.code));
    };
    const timer = setTimeout(
      () => finish({ ok: false, code: "timeout" }),
      EXTRACTION_TIMEOUT_MS,
    );
    worker.onmessage = (
      event: MessageEvent<{ type: string; result: WorkerResult }>,
    ) => {
      if (event.data.type === "extraction-result") finish(event.data.result);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish({ ok: false, code: "parser_unavailable" });
    };
    worker.onmessageerror = () =>
      finish({ ok: false, code: "parser_unavailable" });
    try {
      worker.postMessage(request, [request.bytes.buffer]);
    } catch {
      finish({ ok: false, code: "parser_unavailable" });
    }
  });
}

export async function extractDocument(
  input: DocumentInput,
  { createWorker }: { createWorker: () => Worker },
): Promise<ExtractedDocument> {
  if (input.bytes.byteLength > MAX_SOURCE_BYTES) {
    throw new IngestionError("too_large");
  }
  const bytes = new Uint8Array(
    input.bytes instanceof Uint8Array
      ? input.bytes
      : new Uint8Array(input.bytes),
  );
  const format = recognizeFormat(input.name, input.mimeType, bytes);
  const [parsed, digest] = await Promise.all([
    parseInWorker(createWorker, { format, bytes: bytes.slice() }),
    crypto.subtle.digest("SHA-256", bytes),
  ]);
  const contentHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return {
    ...parsed,
    format,
    bytes,
    contentHash,
    parserVersion: PARSER_VERSION,
    warnings: parsed.text.trim() ? [] : ["no_text"],
  };
}

export function deriveResumeCandidates({
  text,
  locators,
}: Pick<ExtractedDocument, "text" | "locators">): ResumeCandidate[] {
  const candidates: ResumeCandidate[] = [];
  for (const locator of locators) {
    const literal = text.slice(locator.start, locator.end);
    const quote = literal.trim();
    if (!quote) continue;
    const start = locator.start + literal.length - literal.trimStart().length;
    candidates.push({
      canonicalKey: "resume.claim",
      value: { kind: "text", value: quote },
      span: { ...locator, start, end: start + quote.length, quote },
    });
  }
  return candidates;
}
