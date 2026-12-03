export const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
export const EXTRACTION_TIMEOUT_MS = 5_000;
export const MAX_TEXT_LENGTH = 250_000;
export const MAX_LOCATORS = 2_000;
export const PARSER_VERSION = "local-1";

export type DocumentFormat = "txt" | "md" | "pdf" | "docx";
export type IngestionErrorCode =
  | "unsupported_format"
  | "invalid_file"
  | "too_large"
  | "extraction_limit"
  | "timeout"
  | "parser_unavailable";

export class IngestionError extends Error {
  constructor(readonly code: IngestionErrorCode) {
    super(code);
    this.name = "IngestionError";
  }
}

export interface DocumentInput {
  name: string;
  mimeType?: string;
  bytes: ArrayBuffer | Uint8Array;
}

export interface TextLocator {
  start: number;
  end: number;
  paragraph: number;
  page?: number;
}

export interface ParsedText {
  text: string;
  locators: TextLocator[];
}

export interface WorkerInput {
  format: DocumentFormat;
  bytes: Uint8Array<ArrayBuffer>;
}

export type WorkerResult =
  | { ok: true; data: ParsedText }
  | { ok: false; code: IngestionErrorCode };

export interface ExtractedDocument extends ParsedText {
  format: DocumentFormat;
  bytes: Uint8Array<ArrayBuffer>;
  contentHash: string;
  parserVersion: string;
  warnings: ["no_text"] | [];
}

export interface ResumeCandidate {
  canonicalKey: "resume.claim";
  value: { kind: "text"; value: string };
  span: TextLocator & { quote: string };
}
