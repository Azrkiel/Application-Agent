import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";
import { z } from "zod";
import { recordSchemas, SCHEMA_VERSION } from "../src/index";

const output = new URL(`../schemas/v${SCHEMA_VERSION}/`, import.meta.url);
const check = process.argv.includes("--check");

if (!check) {
  mkdirSync(output, { recursive: true });
}

for (const [name, schema] of Object.entries(recordSchemas)) {
  const path = fileURLToPath(new URL(`${name}.json`, output));
  const document = z.toJSONSchema(schema, {
    target: "draft-2020-12",
    reused: "ref",
  });
  const content = await format(JSON.stringify(document), {
    ...(await resolveConfig(path)),
    filepath: path,
  });

  if (!check) {
    writeFileSync(path, content);
    continue;
  }

  if (
    !existsSync(path) ||
    readFileSync(path, "utf8").replaceAll("\r\n", "\n") !== content
  ) {
    console.error(`Generated schema is missing or stale: ${path}`);
    process.exitCode = 1;
  }
}
