import {
  Uint8ArrayReader,
  ZipReader,
  type Entry,
} from "@zip.js/zip.js/index-native.js";
import { SaxesParser, type SaxesTagNS } from "saxes";
import { TextBuilder } from "./text";
import { IngestionError, MAX_LOCATORS, type ParsedText } from "./types";

const MAX_PART_BYTES = 2 * 1024 * 1024;
const MAX_ENTRIES = 512;
const MAX_XML_DEPTH = 128;
const documentPart = "word/document.xml";
const wordNamespaces = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);
const contentTypesNs =
  "http://schemas.openxmlformats.org/package/2006/content-types";
const packageRelsNs =
  "http://schemas.openxmlformats.org/package/2006/relationships";
const officeDocumentRel = new Set([
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
  "http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument",
]);
const documentContentType =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";

function assertValid(condition: unknown): asserts condition {
  if (!condition) throw new IngestionError("invalid_file");
}

async function parseXml(
  entries: Map<string, Entry>,
  name: string,
  handlers: {
    open: (tag: SaxesTagNS, depth: number) => void;
    close?: (depth: number) => void;
    text?: (value: string) => void;
  },
) {
  const entry = entries.get(name);
  assertValid(entry && !entry.directory && entry.getData);
  if (entry.uncompressedSize > MAX_PART_BYTES) {
    throw new IngestionError("extraction_limit");
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0;
  parser.on("error", () => {
    throw new IngestionError("invalid_file");
  });
  parser.on("doctype", () => {
    throw new IngestionError("invalid_file");
  });
  parser.on("opentag", (tag) => {
    depth += 1;
    if (depth > MAX_XML_DEPTH) throw new IngestionError("extraction_limit");
    handlers.open(tag, depth);
  });
  parser.on("closetag", () => {
    handlers.close?.(depth);
    depth -= 1;
  });
  if (handlers.text) {
    parser.on("text", handlers.text);
    parser.on("cdata", handlers.text);
  }

  let byteLength = 0;
  await entry.getData(
    new WritableStream<Uint8Array>({
      write(chunk) {
        byteLength += chunk.byteLength;
        if (byteLength > MAX_PART_BYTES)
          throw new IngestionError("extraction_limit");
        parser.write(decoder.decode(chunk, { stream: true }));
      },
    }),
    { checkSignature: true, useWebWorkers: false, useCompressionStream: true },
  );
  assertValid(byteLength === entry.uncompressedSize);
  parser.write(decoder.decode()).close();
}

export async function parseDocx(bytes: Uint8Array): Promise<ParsedText> {
  const zip = new ZipReader(new Uint8ArrayReader(bytes), {
    strictness: "strict",
    useWebWorkers: false,
    useCompressionStream: true,
  });
  try {
    const entries = new Map<string, Entry>();
    for await (const entry of zip.getEntriesGenerator()) {
      if (entries.size >= MAX_ENTRIES)
        throw new IngestionError("extraction_limit");
      assertValid(!entry.encrypted && !entries.has(entry.filename));
      assertValid(
        !/(^|\/)(?:vba[^/]*|activeX|embeddings)(?:\/|$)|\.(?:bin|exe|dll|js|vbs)$/iu.test(
          entry.filename,
        ),
      );
      entries.set(entry.filename, entry);
    }

    let validMain = false;
    await parseXml(entries, "[Content_Types].xml", {
      open(tag, depth) {
        if (depth === 1)
          assertValid(tag.uri === contentTypesNs && tag.local === "Types");
        if (depth !== 2 || tag.uri !== contentTypesNs) return;
        const contentType = tag.attributes.ContentType?.value;
        assertValid(
          contentType &&
            !/macroenabled|vbaproject|activex|oleobject/iu.test(contentType),
        );
        if (tag.attributes.PartName?.value === `/${documentPart}`) {
          assertValid(!validMain && contentType === documentContentType);
          validMain = true;
        }
      },
    });
    assertValid(validMain);

    let validTarget = false;
    await parseXml(entries, "_rels/.rels", {
      open(tag, depth) {
        if (depth === 1)
          assertValid(
            tag.uri === packageRelsNs && tag.local === "Relationships",
          );
        const type = tag.attributes.Type?.value;
        if (
          depth !== 2 ||
          tag.uri !== packageRelsNs ||
          !type ||
          !officeDocumentRel.has(type)
        )
          return;
        const target = tag.attributes.Target?.value;
        const mode = tag.attributes.TargetMode?.value;
        assertValid(
          !validTarget &&
            (!mode || mode === "Internal") &&
            target?.replace(/^\//u, "") === documentPart,
        );
        validTarget = true;
      },
    });
    assertValid(validTarget);

    const builder = new TextBuilder();
    let documentNs = "";
    let inBody = false;
    let hasBody = false;
    let paragraphCount = 0;
    const paragraphs: { depth: number; number: number; text: string }[] = [];
    let textDepth = 0;
    let skippedDepth = 0;
    const extracted: { number: number; text: string }[] = [];
    await parseXml(entries, documentPart, {
      open(tag, depth) {
        if (depth === 1) {
          assertValid(wordNamespaces.has(tag.uri) && tag.local === "document");
          documentNs = tag.uri;
        }
        if (depth === 2 && tag.uri === documentNs && tag.local === "body") {
          assertValid(!hasBody);
          hasBody = inBody = true;
        }
        if (!inBody || tag.uri !== documentNs || skippedDepth) return;
        if (tag.local === "del" || tag.local === "moveFrom") {
          skippedDepth = depth;
          return;
        }
        if (tag.local === "p") {
          paragraphCount += 1;
          if (paragraphCount > MAX_LOCATORS)
            throw new IngestionError("extraction_limit");
          paragraphs.push({ depth, number: paragraphCount, text: "" });
        }
        const paragraph = paragraphs.at(-1);
        if (!paragraph) return;
        if (tag.local === "t") textDepth = depth;
        if (tag.local === "tab") paragraph.text += "\t";
        if (tag.local === "br" || tag.local === "cr") paragraph.text += "\n";
      },
      text(value) {
        const paragraph = paragraphs.at(-1);
        if (paragraph && textDepth && !skippedDepth) paragraph.text += value;
      },
      close(depth) {
        if (textDepth === depth) textDepth = 0;
        if (skippedDepth === depth) skippedDepth = 0;
        const paragraph = paragraphs.at(-1);
        if (paragraph?.depth === depth) {
          extracted.push(paragraph);
          paragraphs.pop();
        }
        if (depth === 2) inBody = false;
      },
    });
    assertValid(hasBody);
    for (const paragraph of extracted.sort((a, b) => a.number - b.number)) {
      builder.add(paragraph.text, paragraph.number);
    }
    return builder.finish();
  } finally {
    await zip.close();
  }
}
