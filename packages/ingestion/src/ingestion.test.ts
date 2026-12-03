import {
  Uint8ArrayWriter,
  TextReader,
  ZipWriter,
} from "@zip.js/zip.js/index-native.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deriveResumeCandidates,
  extractDocument,
  EXTRACTION_TIMEOUT_MS,
  MAX_SOURCE_BYTES,
} from "./index";
import { parseDocument } from "./parser";
import { MAX_TEXT_LENGTH, type WorkerInput } from "./types";

const encoder = new TextEncoder();

function localWorker(): Worker {
  const worker = {
    postMessage(request: WorkerInput) {
      queueMicrotask(async () => {
        const result = await parseDocument(request);
        worker.onmessage?.({ data: { type: "extraction-result", result } });
      });
    },
    onmessage: vi.fn(),
    terminate: vi.fn(),
  };
  return worker as unknown as Worker;
}

const run = { createWorker: localWorker };

function pdf(contents: string[], catalogExtra = ""): Uint8Array<ArrayBuffer> {
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${catalogExtra} >>`,
    `<< /Type /Pages /Kids [${contents.map((_, index) => `${4 + index * 2} 0 R`).join(" ")}] /Count ${contents.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...contents.flatMap((body, index) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
      `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
    ]),
  ];
  let data = "%PDF-1.4\n";
  const entries = ["0000000000 65535 f \n"];
  for (const [index, object] of objects.entries()) {
    entries.push(`${String(data.length).padStart(10, "0")} 00000 n \n`);
    data += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  data += `xref\n0 ${entries.length}\n${entries.join("")}trailer\n<< /Size ${entries.length} /Root 1 0 R >>\nstartxref\n${data.length}\n%%EOF\n`;
  return encoder.encode(data);
}

async function docx(document: string, extras: [string, string][] = []) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), {
    useWebWorkers: false,
  });
  const parts: [string, string][] = [
    [
      "[Content_Types].xml",
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ],
    [
      "_rels/.rels",
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ],
    ["word/document.xml", document],
    ...extras,
  ];
  for (const [name, source] of parts) {
    await writer.add(name, new TextReader(source));
  }
  return writer.close();
}

const word = (body: string) =>
  `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}</w:body></w:document>`;

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("local document extraction", () => {
  it("retains original bytes and hashes independently of the display name", async () => {
    const bytes = encoder.encode(
      "  Synthetic résumé 🚀\r\n\r\nReduced processing time 12.50% in 2024-02.  \r\n",
    );
    const immutableInput = bytes.slice();
    const first = await extractDocument({ name: "résumé.TXT", bytes }, run);
    const second = await extractDocument({ name: "renamed.md", bytes }, run);
    expect(first.contentHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(second.contentHash).toBe(first.contentHash);
    expect(first.bytes).toEqual(immutableInput);
    expect(first.bytes).not.toBe(bytes);
    expect(first.text).toBe(new TextDecoder().decode(bytes));
    const candidates = deriveResumeCandidates(first);
    expect(candidates.map(({ span }) => span.paragraph)).toEqual([1, 3]);
    expect(candidates[1].value.value).toBe(
      "Reduced processing time 12.50% in 2024-02.",
    );
    for (const { span, value } of candidates) {
      expect(value.value).toBe(span.quote);
      expect(first.text.slice(span.start, span.end)).toBe(span.quote);
    }
  });

  it("keeps distinct columns and pages addressable in a synthetic PDF", async () => {
    const bytes = pdf([
      "BT /F1 12 Tf 1 0 0 1 55 700 Tm (Reduced time 12.50%) Tj 1 0 0 1 337 700 Tm (Project 2024-02) Tj 1 0 0 1 55 680 Tm (Role: Design) Tj ET",
      "BT /F1 12 Tf 55 700 Td (Second page) Tj ET",
    ]);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const record = await extractDocument({ name: "synthetic.pdf", bytes }, run);
    const candidates = deriveResumeCandidates(record);
    expect(
      candidates.map(({ span }) => [span.quote, span.page, span.paragraph]),
    ).toEqual([
      ["Reduced time 12.50%", 1, 1],
      ["Project 2024-02", 1, 2],
      ["Role: Design", 1, 3],
      ["Second page", 2, 1],
    ]);
    for (const { span } of candidates) {
      expect(record.text.slice(span.start, span.end)).toBe(span.quote);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("flags an image-only PDF for review", async () => {
    const bytes = pdf([
      "q 1 0 0 1 55 700 cm BI /W 1 /H 1 /BPC 8 /CS /G ID X EI Q",
    ]);
    const record = await extractDocument({ name: "scanned.pdf", bytes }, run);
    expect(record.warnings).toEqual(["no_text"]);
    expect(deriveResumeCandidates(record)).toEqual([]);
  });

  it("reads DOCX paragraphs and table text without following external links", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const bytes = await docx(
      word(
        '<w:p><w:r><w:t>2019–2021 &amp; </w:t></w:r><w:hyperlink r:id="rId2"><w:r><w:t>2.00%</w:t></w:r></w:hyperlink></w:p><w:p/><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Native table text</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
      ),
      [
        [
          "word/_rels/document.xml.rels",
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Target="https://example.invalid/private" TargetMode="External"/></Relationships>',
        ],
      ],
    );
    const record = await extractDocument(
      { name: "synthetic.docx", bytes },
      run,
    );
    expect(record.text).toBe("2019–2021 & 2.00%\nNative table text");
    expect(
      deriveResumeCandidates(record).map(({ span }) => span.paragraph),
    ).toEqual([1, 3]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects malformed, disguised, executable, and oversized files", async () => {
    const malformedDocx = await docx(word("<w:p>"));
    const activeDocx = await docx(word("<w:p/>"), [
      ["word/vbaProject.bin", "synthetic"],
    ]);
    const dtdDocx = await docx(
      '<!DOCTYPE w:document SYSTEM "https://example.invalid/private">' +
        word("<w:p/>"),
    );
    const activePdf = pdf(
      [""],
      "/OpenAction << /S /JavaScript /JS (synthetic) >>",
    );
    const invalidFiles = [
      { name: "mismatch.docx", bytes: encoder.encode("text") },
      { name: "mismatch.md", bytes: encoder.encode("%PDF-") },
      { name: "malformed.pdf", bytes: encoder.encode("%PDF-broken") },
      { name: "malformed.docx", bytes: malformedDocx },
      { name: "active.docx", bytes: activeDocx },
      { name: "malformed.docx", bytes: dtdDocx },
      { name: "active.pdf", bytes: activePdf },
      { name: "binary.txt", bytes: Uint8Array.of(0, 1, 2) },
      {
        name: "mime.txt",
        mimeType: "application/pdf",
        bytes: encoder.encode("text"),
      },
    ];
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    for (const file of invalidFiles) {
      await expect(extractDocument(file, run)).rejects.toMatchObject({
        code: "invalid_file",
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    await expect(
      extractDocument(
        { name: "oversized.txt", bytes: new Uint8Array(MAX_SOURCE_BYTES + 1) },
        run,
      ),
    ).rejects.toMatchObject({ code: "too_large" });
    await expect(
      extractDocument(
        {
          name: "oversized.txt",
          bytes: encoder.encode("x".repeat(MAX_TEXT_LENGTH + 1)),
        },
        run,
      ),
    ).rejects.toMatchObject({ code: "extraction_limit" });
  });

  it("terminates a stalled worker at the extraction deadline", async () => {
    vi.useFakeTimers();
    const worker = { postMessage: vi.fn(), terminate: vi.fn() };
    const bytes = encoder.encode("Synthetic material");
    const result = extractDocument(
      { name: "timeout.txt", bytes },
      {
        createWorker: () => worker as unknown as Worker,
      },
    );
    const expected = expect(result).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(EXTRACTION_TIMEOUT_MS - 1);
    expect(worker.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expected;
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});
