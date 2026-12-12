/** Keep generated declarations aligned with the documented public surface. */
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = "dist/types";
const internals = [
  "SelectionCommit",
  "CreationOutcome",
  "ResultSession",
  "AttributeSnapshot",
  "OriginalState",
  "ViewState",
];
const path = join(root, "combobox.d.ts");
let output = readFileSync(path, "utf8");

for (const name of internals) {
  output = output.replace(new RegExp(`export type ${name} = \\{[\\s\\S]*?^\\};\\n`, "m"), "");
}

// Declaration emit preserves the source JSDoc blocks even when their typedefs
// are internal implementation details. Drop those blocks as well.
const lines = output.split("\n");
const kept = [];
for (let index = 0; index < lines.length; index++) {
  if (lines[index] !== "/**") {
    kept.push(lines[index]);
    continue;
  }
  const block = [];
  let end = index;
  while (end < lines.length) {
    const line = lines[end++];
    block.push(line);
    if (line === " */") break;
  }
  index = end - 1;
  if (!internals.some((name) => block.join("\n").includes(`@typedef {Object} ${name}`))) kept.push(...block);
}
output = kept.join("\n");

for (const name of internals) {
  if (output.includes(name)) throw new Error(`${path} still exposes or references internal ${name}`);
}

output = output.replace(/\/\/# sourceMappingURL=.*\n?$/, "");
writeFileSync(path, output);

try {
  unlinkSync(`${path}.map`);
} catch (error) {
  if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
}
