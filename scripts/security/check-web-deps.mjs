// Pin the security floor of the Web toolchain. This is an offline regression
// check for known issues, not a substitute for checking current advisories.
import { readFileSync } from "node:fs"
import { load } from "js-yaml"
import { satisfies, valid } from "semver"

const ranges = {
  next: ">=16.5.3",
  sharp: ">=0.35.6",
  "libheif-js": ">=1.23.7",
  "@line/liff": ">=2.31.1",
  "pdfjs-dist": ">=6.2.108",
  "@babel/core": ">=7.29.6",
  "@humanfs/node": ">=0.16.8",
  "@vitest/mocker": ">=4.1.12",
  "baseline-browser-mapping": ">=2.11.0",
  "brace-expansion": ">=5.0.12",
  browserslist: ">=4.28.7",
  "cross-spawn": ">=7.1.1",
  esbuild: ">=0.28.1",
  "form-data": ">=4.0.6",
  glob: ">=14.0.6",
  immutable: ">=5.1.8",
  "js-yaml": ">=4.3.2",
  minimatch: ">=11.0.8",
  nanoid: ">=3.3.18",
  parse5: ">=8.1.1",
  postcss: ">=8.5.23",
  semver: "^6.3.2 || >=7.8.6",
  "source-map-js": ">=1.2.2",
  terser: ">=5.51.3",
  tmp: ">=0.2.6",
  unzipper: ">=0.12.5",
  vite: "^8.1.7 || >=9",
  vitest: ">=4.1.12",
  ws: ">=8.23.0",
  // LIFF 2.32 no longer needs this chain. Prevent accidental reintroduction.
  axios: ">=1.22.0",
  "follow-redirects": ">=1.16.2",
}

const lock = load(readFileSync(new URL("../../pnpm-lock.yaml", import.meta.url), "utf8"))
if (String(lock.lockfileVersion) !== "9.0") throw Error("Check the Web dependency traversal for this lockfile format")
const root = lock.importers["."]
const seen = new Set()
const failures = []
const packages = new Set()

// Walk both production and development graphs. Keep the peer context in the
// visited key, including aliases and optional platform-specific packages.
function visit(name, reference, path) {
  const key = Object.hasOwn(lock.snapshots, name + "@" + reference) ? name + "@" + reference : reference
  if (seen.has(key)) return
  const snapshot = lock.snapshots[key]
  if (!snapshot) throw Error("Unresolved Web dependency: " + [...path, key].join(" → "))
  seen.add(key)
  const id = key.split("(")[0]
  const split = id.lastIndexOf("@")
  const pkg = id.slice(0, split)
  const version = id.slice(split + 1)
  if (!lock.packages[id] || !valid(version)) throw Error("Unexpected package identifier: " + id)
  packages.add(id)
  if (Object.hasOwn(ranges, pkg) && !satisfies(version, ranges[pkg])) {
    failures.push([...path, id].join(" → ") + " (requires " + ranges[pkg] + ")")
  }
  for (const [child, ref] of Object.entries({ ...snapshot.dependencies, ...snapshot.optionalDependencies })) {
    visit(child, ref, [...path, id])
  }
}

for (const group of [root.dependencies, root.devDependencies, root.optionalDependencies]) {
  for (const [name, spec] of Object.entries(group ?? {})) visit(name, spec.version, [])
}
if (!packages.size) throw Error("Missing Web dependency graph")
if (failures.length) throw Error("Web dependency regression:\n" + failures.join("\n"))
console.log("Web dependency floors passed:", packages.size, "package versions,", seen.size, "snapshots")
