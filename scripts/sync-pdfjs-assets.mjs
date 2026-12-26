// Run at dev/build time only. The browser and this script resolve the same
// locked pdfjs-dist package, so a new release cannot pair with a stale CDN worker.
import { copyFileSync, cpSync, mkdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const manifest = require.resolve("pdfjs-dist/package.json")
const source = dirname(manifest)
const { version } = JSON.parse(readFileSync(manifest, "utf8"))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Invalid PDF.js package version")

const target = join(fileURLToPath(new URL("../public/pdfjs/", import.meta.url)), version)
mkdirSync(target, { recursive: true })
copyFileSync(join(source, "build/pdf.worker.min.mjs"), join(target, "pdf.worker.min.mjs"))
copyFileSync(join(source, "LICENSE"), join(target, "LICENSE"))
for (const directory of ["cmaps", "standard_fonts", "iccs", "wasm"]) {
  cpSync(join(source, directory), join(target, directory), {
    recursive: true,
    // Canvas rendering needs the image decoders, never the Viewer script engine.
    filter: (file) => !basename(file).startsWith("quickjs-eval."),
  })
}
