/**
 * Syntax gate for the shipped ESM sources. Parses every JavaScript file under
 * `src/` (recursively) with Bun's transpiler without executing it, so `check`
 * needs no separate Node binary (a Bun `node` shim would run the module
 * instead of only parsing it).
 *
 * The walk is recursive on purpose: `src/locales/*.js` are shipped modules and
 * must be parsed like the engine files.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const transpiler = new Bun.Transpiler({ loader: "js" });

/**
 * @param {string} directory
 * @returns {Promise<string[]>}
 */
async function findSources(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await findSources(path)));
    else if (entry.name.endsWith(".js")) files.push(path);
  }
  return files.sort();
}

const files = await findSources("src");
let failed = false;

for (const file of files) {
  try {
    transpiler.scan(await readFile(file, "utf8"));
  } catch (error) {
    failed = true;
    console.error(`${file}: ${error instanceof Error ? error.message : error}`);
  }
}

if (failed) process.exit(1);
console.log(`syntax ok (${files.length} files)`);
