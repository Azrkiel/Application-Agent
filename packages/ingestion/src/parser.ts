import { parseDocx } from "./docx";
import { parsePdf } from "./pdf";
import { parsePlainText } from "./text";
import { IngestionError, type WorkerInput, type WorkerResult } from "./types";

export async function parseDocument({
  format,
  bytes,
}: WorkerInput): Promise<WorkerResult> {
  try {
    const data =
      format === "docx"
        ? await parseDocx(bytes)
        : format === "pdf"
          ? await parsePdf(bytes)
          : parsePlainText(bytes);
    return { ok: true, data };
  } catch (error) {
    return {
      ok: false,
      code: error instanceof IngestionError ? error.code : "invalid_file",
    };
  }
}
