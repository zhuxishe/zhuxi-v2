import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { convertAndUpload, convertPdfPages, PdfLimitError } from "./pdf-conversion"

const mocks = vi.hoisted(() => ({
  options: { workerSrc: "" },
  getDocument: vi.fn(),
  upload: vi.fn(),
  from: vi.fn(),
}))
vi.mock("pdfjs-dist", () => ({
  version: "6.5.438",
  GlobalWorkerOptions: mocks.options,
  getDocument: mocks.getDocument,
}))
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ storage: { from: mocks.from } }) }))

const file = new File(["PDF"], "script.pdf", { type: "application/pdf" })
const blob = new Blob(["WebP"], { type: "image/webp" })
const canvas = { width: 0, height: 0, toBlob: vi.fn() }
const createElement = vi.fn()
const page = {
  pageNumber: 1, getViewport: vi.fn(), render: vi.fn(), cleanup: vi.fn(),
}
const pdf = { numPages: 1, getPage: vi.fn() }
const destroy = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal("window", { location: { origin: "https://preview.invalid" } })
  vi.stubGlobal("document", { createElement })
  mocks.options.workerSrc = ""
  mocks.from.mockReturnValue({ upload: mocks.upload })
  mocks.upload.mockResolvedValue({ error: null })
  mocks.getDocument.mockReturnValue({ promise: Promise.resolve(pdf), destroy })
  pdf.numPages = 1
  pdf.getPage.mockResolvedValue(page)
  page.getViewport.mockReturnValue({ width: 1190.5, height: 1683.6 })
  page.render.mockReturnValue({ promise: Promise.resolve() })
  canvas.toBlob.mockImplementation((callback) => callback(blob))
  createElement.mockReturnValue(canvas)
})
afterEach(() => vi.unstubAllGlobals())

describe("script PDF conversion", () => {
  it("loads same-origin versioned resources and preserves sequential WebP uploads and progress", async () => {
    pdf.numPages = 2
    const paths: string[] = []
    const progress = vi.fn()
    await convertAndUpload(file, "s1", "b1", progress, paths)
    const base = "https://preview.invalid/pdfjs/6.5.438/"
    expect(mocks.options.workerSrc).toBe(base + "pdf.worker.min.mjs")
    expect(mocks.getDocument).toHaveBeenCalledWith(expect.objectContaining({
      cMapUrl: base + "cmaps/", wasmUrl: base + "wasm/",
      standardFontDataUrl: base + "standard_fonts/", iccUrl: base + "iccs/",
      enableXfa: false, canvasMaxAreaInBytes: 64 * 1024 * 1024,
    }))
    expect(progress.mock.calls).toEqual([["转换并上传 1/2..."], ["转换并上传 2/2..."]])
    expect(page.getViewport).toHaveBeenCalledWith({ scale: 2 })
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/webp", 0.75)
    expect(paths).toEqual(["pages/s1/b1/page_001.webp", "pages/s1/b1/page_002.webp"])
    expect(mocks.from).toHaveBeenCalledWith("scripts")
    expect(mocks.upload).toHaveBeenNthCalledWith(2, paths[1], blob, { contentType: "image/webp", upsert: false })
    expect(page.cleanup).toHaveBeenCalledTimes(2)
    expect(canvas.width + canvas.height).toBe(0)
    expect(destroy).toHaveBeenCalledOnce()
  })

  it("limits file bytes before reading and page count before rendering", async () => {
    const huge = { size: 100 * 1024 * 1024 + 1, arrayBuffer: vi.fn() }
    await expect(convertPdfPages(huge as unknown as File, vi.fn())).rejects.toThrow(PdfLimitError)
    expect(huge.arrayBuffer).not.toHaveBeenCalled()
    pdf.numPages = 501
    await expect(convertPdfPages(file, vi.fn())).rejects.toThrow(PdfLimitError)
    expect(pdf.getPage).not.toHaveBeenCalled()
    expect(destroy).toHaveBeenCalledOnce()
  })

  it.each([[0, 5], [10, -1], [0.5, 100], [NaN, 1], [2, Infinity], [16_384, 1], [1, 16_384], [4096, 4097]])(
    "rejects unsafe canvas %s × %s before allocation", async (width, height) => {
      page.getViewport.mockReturnValue({ width, height })
      await expect(convertPdfPages(file, vi.fn())).rejects.toThrow(PdfLimitError)
      expect(createElement).not.toHaveBeenCalled()
      expect(page.cleanup).toHaveBeenCalledOnce()
      expect(destroy).toHaveBeenCalledOnce()
    },
  )

  it("uses the actual MIME and path for browsers that encode PNG instead", async () => {
    const fallback = new Blob(["image"], { type: "image/png" })
    canvas.toBlob.mockImplementationOnce(callback => callback(fallback))
    const paths: string[] = []
    await convertAndUpload(file, "s", "b", vi.fn(), paths)
    expect(paths).toEqual(["pages/s/b/page_001.png"])
    expect(mocks.upload).toHaveBeenCalledWith(paths[0], fallback, { contentType: "image/png", upsert: false })
  })

  it("rejects unexpected canvas formats before uploading", async () => {
    canvas.toBlob.mockImplementationOnce(callback => callback(new Blob(["x"], { type: "text/html" })))
    await expect(convertAndUpload(file, "s", "b", vi.fn(), [])).rejects.toThrow("Unsupported canvas image")
    expect(mocks.upload).not.toHaveBeenCalled()
    expect(destroy).toHaveBeenCalledOnce()
  })

  it("keeps every attempted storage path available for cleanup after an ambiguous failure", async () => {
    pdf.numPages = 3
    mocks.upload.mockResolvedValueOnce({ error: null }).mockRejectedValueOnce(new Error("lost response"))
    const paths: string[] = []
    await expect(convertAndUpload(file, "s", "b", vi.fn(), paths)).rejects.toThrow("lost response")
    expect(paths).toEqual(["pages/s/b/page_001.webp", "pages/s/b/page_002.webp"])
    expect(pdf.getPage).toHaveBeenCalledTimes(2)
    expect(destroy).toHaveBeenCalledOnce()
  })

  it("destroys the loading task even when parsing fails", async () => {
    mocks.getDocument.mockImplementation(() => ({ promise: Promise.reject(new Error("invalid PDF")), destroy }))
    await expect(convertPdfPages(file, vi.fn())).rejects.toThrow("invalid PDF")
    expect(destroy).toHaveBeenCalledOnce()
  })

  it.each(["render", "encode"])("releases the page and canvas when %s fails", async failure => {
    if (failure === "render") page.render.mockImplementation(() => ({ promise: Promise.reject(new Error()) }))
    else canvas.toBlob.mockImplementation(callback => callback(null))
    await expect(convertAndUpload(file, "s", "b", vi.fn(), [])).rejects.toThrow()
    expect(mocks.upload).not.toHaveBeenCalled()
    expect(canvas.width + canvas.height).toBe(0)
    expect(page.cleanup).toHaveBeenCalledOnce()
    expect(destroy).toHaveBeenCalledOnce()
  })
})
