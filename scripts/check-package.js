/**
 * Packaging gate: verify the npm tarball content.
 *
 * Runs `npm pack --dry-run --json` and asserts:
 * - the public artifacts that must ship are present
 * - dev-only sources are absent
 * - every `exports` target (import/types) resolves inside the package
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const npmCommand = process.platform === "win32" ? (process.env.ComSpec ?? "cmd.exe") : "npm";
const npmArgs =
  process.platform === "win32"
    ? ["/d", "/s", "/c", "npm pack --dry-run --json"]
    : ["pack", "--dry-run", "--json"];
const raw = execFileSync(npmCommand, npmArgs, { encoding: "utf8" });
// npm echoes the prepack scripts before the JSON payload; strip everything up
// to the leading `[` of the --json array to stay robust on every platform.
const start = raw.indexOf("[");
const end = raw.lastIndexOf("]");
if (start < 0 || end < 0) {
  console.error(`npm pack --dry-run --json did not produce a JSON array:\n${raw}`);
  process.exit(1);
}
const [result] = JSON.parse(raw.slice(start, end + 1));
const paths = result.files.map((f) => f.path);
const has = (p) => paths.includes(p);
const hasPrefix = (prefix) => paths.some((p) => p.startsWith(prefix));

const errors = [];

const mustInclude = [
  "dist/combobox.js",
  "dist/combobox.min.js",
  "dist/combobox.standalone.min.js",
  "dist/combobox.css",
  "dist/combobox.min.css",
  "dist/types/index.d.ts",
  "dist/types/combobox.d.ts",
  "dist/types/combo-box.d.ts",
  "dist/types/helpers.d.ts",
  "dist/types/define.d.ts",
  "src/index.js",
  "src/combo-box.js",
  "src/helpers.js",
  "src/define.js",
  "src/combobox.js",
  "src/combobox.css",
  "custom-elements.json",
  "README.md",
  "LICENSE",
];
for (const p of mustInclude) {
  if (!has(p)) {
    errors.push(`missing from package: ${p}`);
  }
}

for (const prefix of ["src/", "dist/types/"]) {
  if (!hasPrefix(prefix)) {
    errors.push(`missing files under ${prefix}`);
  }
}

for (const prefix of ["test/", "demo/", "scripts/", "docs/", ".github/", ".temp/"]) {
  if (hasPrefix(prefix)) {
    errors.push(`unexpected dev files under ${prefix}`);
  }
}

const pkg = JSON.parse(readFileSync("package.json", "utf8"));

function collectExportTargets(entry) {
  if (typeof entry === "string") {
    return [entry];
  }
  if (!entry || typeof entry !== "object") {
    return [];
  }
  let targets = [];
  for (const value of Object.values(entry)) {
    targets = targets.concat(collectExportTargets(value));
  }
  return targets;
}

/**
 * Expand a package-relative glob (single `*` wildcard allowed) over the tarball
 * paths. Node resolves wildcard subpaths per file, so a wildcard target that
 * matches nothing makes the documented subpath unusable.
 * @param {string} pattern
 * @param {string[]} candidates
 * @returns {boolean}
 */
function globMatches(pattern, candidates) {
  const rel = pattern.replace(/^\.\//, "");
  const regex = new RegExp(
    `^${rel
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join("[^/]*")}$`,
  );
  return candidates.some((candidate) => regex.test(candidate));
}

for (const [subpath, entry] of Object.entries(pkg.exports ?? {})) {
  if (subpath.includes("*")) {
    for (const target of collectExportTargets(entry)) {
      if (!globMatches(target, paths)) {
        errors.push(`exports["${subpath}"] -> ${target} matches no file in package`);
      }
    }
    continue;
  }
  for (const target of collectExportTargets(entry)) {
    const rel = target.replace(/^\.\//, "");
    if (!has(rel)) {
      errors.push(`exports["${subpath}"] -> ${target} not found in package`);
    }
  }
}

// Every sideEffects entry must resolve to a real file inside the tarball: a
// stale CSS/bundle path there would silently break bundler tree-shaking slots.
for (const target of pkg.sideEffects ?? []) {
  if (!globMatches(target, paths)) {
    errors.push(`sideEffects -> ${target} matches no file in package`);
  }
}

// The `./locales/*` wildcard maps the documented extensionless specifier
// (`@lekoala/combobox/locales/fr`) to a real `.js` file. A missing `.js` suffix
// resolves to a non-existent path and a missing `sideEffects` glob lets
// bundlers tree-shake the module's `setDefaultMessages` side effect away — both
// make the documented import silently do nothing.
const localeImports = pkg.sideEffects ?? [];
if (localeImports.includes("./src/locales/*.js") === false) {
  errors.push("sideEffects must list ./src/locales/*.js so locale imports keep their side effect");
}
const localeEntry = pkg.exports?.["./locales/*"];
if (localeEntry) {
  const importTarget = typeof localeEntry === "string" ? localeEntry : localeEntry.import;
  const typesTarget = typeof localeEntry === "string" ? null : localeEntry.types;
  if (!String(importTarget ?? "").endsWith(".js")) {
    errors.push(`exports["./locales/*"].import must end with .js: ${importTarget}`);
  }
  if (typesTarget != null && !String(typesTarget).endsWith(".d.ts")) {
    errors.push(`exports["./locales/*"].types must end with .d.ts: ${typesTarget}`);
  }
  const langs = paths
    .filter((p) => p.startsWith("src/locales/") && p.endsWith(".js"))
    .map((p) => p.slice("src/locales/".length, -".js".length));
  for (const lang of langs) {
    if (!has(`dist/types/locales/${lang}.d.ts`)) {
      errors.push(`locale types missing for ${lang}: dist/types/locales/${lang}.d.ts`);
    }
  }
}

if (errors.length) {
  console.error("Package check failed:");
  for (const e of errors) {
    console.error(`  - ${e}`);
  }
  process.exit(1);
}

console.log(`package ok: ${paths.length} files, ${(result.unpackedSize / 1024).toFixed(1)} kB unpacked`);
