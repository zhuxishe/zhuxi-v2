import type { PDFPageProxy } from "pdfjs-dist"
import { createClient } from "@/lib/supabase/client"

export const MAX_SIZE_MB = 100
const MAX_PAGES = 500
const MAX_PAGE_EDGE = 16_383 // WebP dimension limit
const MAX_PAGE_PIXELS = 16_777_216 // 64 MiB for the output RGBA canvas

export class PdfLimitError extends Error {}

async function renderPageImage(page: PDFPageProxy): Promise<Blob> {
  const viewport = page.getViewport({ scale: 2 })
  const { width, height } = viewport
  if (!Number.isFinite(width) || !Number.isFinite(height)
      || width < 1 || height < 1 || width > MAX_PAGE_EDGE || height > MAX_PAGE_EDGE
      || width * height > MAX_PAGE_PIXELS) {
    throw new PdfLimitError(`第 ${page.pageNumber} 页尺寸超出限制，请缩小页面后重试`)
  }

  const canvas = document.createElement("canvas")
  try {
    canvas.width = width
    canvas.height = height
    await page.render({ canvas, viewport }).promise
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Canvas encoding failed")), "image/webp", 0.75)
    })
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

type Progress = (message: string) => void
type PageReady = (index: number, total: number, blob: Blob) => Promise<void>

export async function convertPdfPages(file: File, onPage: PageReady, onProgress?: Progress) {
  if (file.size > MAX_SIZE_MB * 1024 * 1024) throw new PdfLimitError(`文件不能超过 ${MAX_SIZE_MB}MB`)
  const { GlobalWorkerOptions, getDocument, version } = await import("pdfjs-dist")
  const assets = new URL(`/pdfjs/${version}/`, window.location.origin).href
  GlobalWorkerOptions.workerSrc = assets + "pdf.worker.min.mjs"

  // Use the renderer only: no Viewer, annotation actions or scripting manager.
  const task = getDocument({
    data: await file.arrayBuffer(),
    cMapUrl: assets + "cmaps/",
    standardFontDataUrl: assets + "standard_fonts/",
    iccUrl: assets + "iccs/",
    wasmUrl: assets + "wasm/",
    enableXfa: false,
    canvasMaxAreaInBytes: MAX_PAGE_PIXELS * 4,
  })
  try {
    const pdf = await task.promise
    if (pdf.numPages > MAX_PAGES) throw new PdfLimitError(`剧本最多支持 ${MAX_PAGES} 页`)
    for (let index = 1; index <= pdf.numPages; index++) {
      onProgress?.(`转换并上传 ${index}/${pdf.numPages}...`)
      const page = await pdf.getPage(index)
      let blob: Blob
      try {
        blob = await renderPageImage(page)
      } finally {
        page.cleanup()
      }
      await onPage(index, pdf.numPages, blob)
    }
  } finally {
    await task.destroy()
  }
}

export async function convertAndUpload(
  file: File,
  scriptId: string,
  batchId: string,
  onProgress: Progress,
  uploadedPaths: string[],
) {
  const supabase = createClient()
  await convertPdfPages(file, async (index, _total, blob) => {
    const padded = String(index).padStart(3, "0")
    // Canvas falls back to PNG in browsers without a WebP encoder.
    if (blob.type !== "image/webp" && blob.type !== "image/png") throw new Error("Unsupported canvas image")
    const extension = blob.type === "image/png" ? "png" : "webp"
    const path = `pages/${scriptId}/${batchId}/page_${padded}.${extension}`
    // A lost response may still have committed the object. Let the existing
    // server cleanup verify references for every attempted path.
    uploadedPaths.push(path)
    const { error } = await supabase.storage.from("scripts").upload(path, blob, {
      contentType: blob.type,
      upsert: false,
    })
    if (error) throw new Error(`上传第 ${index} 页失败: ${error.message}`)
  }, onProgress)
}
