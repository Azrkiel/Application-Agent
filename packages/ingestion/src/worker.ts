import { parseDocument } from "./parser";
import { type WorkerInput } from "./types";

self.addEventListener("message", async (event: MessageEvent<WorkerInput>) => {
  const result = await parseDocument(event.data);
  self.postMessage({ type: "extraction-result", result });
});
