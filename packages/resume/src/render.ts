import JSZip from "jszip";
import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";
import {
  approveResumeReview,
  type ResumeLine,
  type ResumeReview,
} from "./index";

export type ResumeExport = {
  artifact: "ats" | "review";
  version: 1;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  approvedHash: string;
};

function lineText(line: ResumeLine): string {
  return line.kind === "bullet" ? `• ${line.text}` : line.text;
}

const wordNamespace =
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const packageNamespace = "http://schemas.openxmlformats.org/package/2006";
const relationshipsNamespace =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const xmlDeclaration =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function xmlText(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function relationships(kind: string, target: string) {
  return `<Relationships xmlns="${packageNamespace}/relationships">
    <Relationship Id="rId1" Type="${relationshipsNamespace}/${kind}" Target="${target}"/>
  </Relationships>`;
}

function docxBytes(lines: ResumeLine[]) {
  const archive = new JSZip();
  const paragraphs = lines
    .map((line) => {
      const style =
        line.kind === "title"
          ? "Title"
          : line.kind === "heading"
            ? "Heading1"
            : "Normal";
      return `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>
      <w:r><w:t xml:space="preserve">${xmlText(lineText(line))}</w:t></w:r></w:p>`;
    })
    .join("");
  const files = {
    "[Content_Types].xml": `<Types xmlns="${packageNamespace}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
    </Types>`,
    "_rels/.rels": relationships("officeDocument", "word/document.xml"),
    "word/_rels/document.xml.rels": relationships("styles", "styles.xml"),
    "word/document.xml": `<w:document xmlns:w="${wordNamespace}"><w:body>${paragraphs}
      <w:sectPr><w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="540" w:footer="540" w:gutter="0"/>
      </w:sectPr></w:body></w:document>`,
    "word/styles.xml": `<w:styles xmlns:w="${wordNamespace}">
      <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>
        <w:pPr><w:spacing w:after="70"/></w:pPr>
        <w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="22"/></w:rPr>
      </w:style>
      <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/>
        <w:pPr><w:keepNext/><w:spacing w:after="120"/></w:pPr>
        <w:rPr><w:b/><w:sz w:val="38"/></w:rPr>
      </w:style>
      <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/>
        <w:pPr><w:keepNext/><w:spacing w:before="110" w:after="90"/><w:outlineLvl w:val="0"/></w:pPr>
        <w:rPr><w:b/><w:sz w:val="26"/></w:rPr>
      </w:style>
    </w:styles>`,
  };
  for (const [name, xml] of Object.entries(files)) {
    archive.file(name, xmlDeclaration + xml);
  }
  return archive.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

function fitLines(
  value: string,
  font: PDFFont,
  size: number,
  width: number,
): string[] {
  if (!value) return [""];
  const lines: string[] = [];
  let current = "";
  for (const word of value.split(" ")) {
    if (font.widthOfTextAtSize(word, size) > width) {
      throw new Error(
        "An unbroken word is too wide for PDF export. Review the text or export DOCX.",
      );
    }
    const candidate = current ? `${current} ${word}` : word;
    if (current && font.widthOfTextAtSize(candidate, size) > width) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

async function pdfBytes(lines: ResumeLine[]) {
  const document = await PDFDocument.create();
  const normal = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const width = 612;
  const height = 792;
  const margin = 54;
  let page = document.addPage([width, height]);
  let y = height - margin;
  const layouts = lines.map((line) => {
    const font =
      line.kind === "title" || line.kind === "heading" ? bold : normal;
    const size = line.kind === "title" ? 19 : line.kind === "heading" ? 13 : 10;
    const x = margin + (line.kind === "bullet" ? 10 : 0);
    const value = lineText(line);
    // Standard PDF fonts have a limited character set. Failing closed preserves
    // approved text for names and details that require a different font.
    try {
      font.encodeText(value);
    } catch {
      throw new Error(
        "The PDF font cannot represent all approved characters. Export DOCX to preserve the text.",
      );
    }
    return {
      font,
      size,
      x,
      lines: fitLines(value, font, size, width - x - margin),
      heading: font === bold,
    };
  });
  for (let index = 0; index < layouts.length; index++) {
    const layout = layouts[index];
    const lineHeight = layout.size + 4;
    const next = layouts[index + 1];
    const reserve =
      layout.heading && next
        ? lineHeight * layout.lines.length + next.size + 4
        : lineHeight;
    if (y - reserve < margin && y !== height - margin) {
      page = document.addPage([width, height]);
      y = height - margin;
    }
    for (const segment of layout.lines) {
      if (y - lineHeight < margin) {
        page = document.addPage([width, height]);
        y = height - margin;
      }
      if (segment)
        page.drawText(segment, {
          x: layout.x,
          y: y - layout.size,
          font: layout.font,
          size: layout.size,
        });
      y -= lineHeight;
    }
    y -= layout.heading ? 6 : 3;
  }
  return document.save();
}

export async function renderResume(
  review: ResumeReview,
  approvedHash: string,
  format: "pdf" | "docx",
  artifact: ResumeExport["artifact"] = "ats",
): Promise<ResumeExport> {
  // Snapshot before awaiting to bind the bytes to the same object that was hashed.
  const snapshot = structuredClone(review);
  if ((await approveResumeReview(snapshot)) !== approvedHash) {
    throw new Error(
      "The review changed after approval. Approve the latest version before exporting.",
    );
  }
  const lines =
    artifact === "review" ? snapshot.reviewLines : snapshot.atsLines;
  if (lines.some((line) => /[\p{Cc}\p{Cs}\uFFFE\uFFFF]/u.test(line.text))) {
    throw new Error(
      "The review contains characters unsupported in this document. Edit the text before exporting.",
    );
  }
  const bytes =
    format === "pdf" ? await pdfBytes(lines) : await docxBytes(lines);
  return {
    artifact,
    version: snapshot.version,
    fileName: `${artifact === "review" ? "application-review" : "resume"}-v${snapshot.version}-${approvedHash.slice(0, 12)}.${format}`,
    mimeType:
      format === "pdf"
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    bytes,
    approvedHash,
  };
}
