import {
  IngestionError,
  MAX_LOCATORS,
  MAX_TEXT_LENGTH,
  type ParsedText,
  type TextLocator,
} from "./types";

export class TextBuilder {
  private readonly parts: string[] = [];
  private readonly locators: TextLocator[] = [];
  private length = 0;

  add(value: string, paragraph: number, page?: number) {
    if (!value.trim()) return;
    const start = this.length + (this.parts.length ? 1 : 0);
    const end = start + value.length;
    if (end > MAX_TEXT_LENGTH || this.locators.length >= MAX_LOCATORS) {
      throw new IngestionError("extraction_limit");
    }
    this.parts.push(value);
    this.locators.push({
      start,
      end,
      paragraph,
      ...(page === undefined ? {} : { page }),
    });
    this.length = end;
  }

  finish(): ParsedText {
    return { text: this.parts.join("\n"), locators: this.locators };
  }
}

export function parsePlainText(bytes: Uint8Array): ParsedText {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (text.length > MAX_TEXT_LENGTH)
    throw new IngestionError("extraction_limit");
  // Plain text has no fixed header. Reject controls typical of disguised binaries.
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    const lineEndingOrTab = code === 9 || code === 10 || code === 13;
    if ((code < 32 && !lineEndingOrTab) || (code >= 127 && code <= 159)) {
      throw new IngestionError("invalid_file");
    }
  }

  // Keep internal line endings and blank lines for exact byte-decoded text offsets.
  const locators: TextLocator[] = [];
  let paragraph = 0;
  for (const match of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/gu)) {
    paragraph += 1;
    const line = match[0].replace(/(?:\r\n?|\n)$/u, "");
    if (!line.trim()) continue;
    if (locators.length >= MAX_LOCATORS)
      throw new IngestionError("extraction_limit");
    locators.push({
      start: match.index,
      end: match.index + line.length,
      paragraph,
    });
  }
  return { text, locators };
}
