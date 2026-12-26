import JSZip, { type JSZipObject } from "jszip"
import { SaxesParser } from "saxes"

// The import RPC accepts 10,000 answers and a round spans at most 100 days.
// Keep room for extra form columns, but bound all sheets ExcelJS would load.
export const MAX_SHEET_ROWS = 10_001
export const MAX_SHEET_COLUMNS = 512
const MAX_CELLS = 250_000
const MAX_EXPANDED_BYTES = 32 * 1024 * 1024
const MAX_ENTRIES = 1024
const MAX_XML_ELEMENTS = 1_000_000
const MAX_PARSE_MS = 10_000
const TOO_LARGE = "Excel 工作表过大，请拆分表格后分别预览并追加导入"
const INVALID = "Excel 格式无效，请重新另存为 .xlsx 后上传"

class WorkbookError extends Error {}

function checkIndex(value: number, max: number) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new WorkbookError(TOO_LARGE)
  return value
}

function address(value: string) {
  const match = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i.exec(value)
  if (!match) throw new WorkbookError(INVALID)
  let column = 0
  for (const letter of match[1].toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64
  return { column: checkIndex(column, MAX_SHEET_COLUMNS), row: checkIndex(Number(match[2]), MAX_SHEET_ROWS) }
}

type Budget = { bytes: number; cells: number; merges: number; elements: number; checkTime: () => void }

function countRange(ref: string, budget: Budget) {
  const [first, last = first] = ref.split(":")
  const start = address(first), end = address(last)
  budget.cells += (Math.abs(end.row - start.row) + 1) * (Math.abs(end.column - start.column) + 1)
  if (budget.cells > MAX_CELLS) throw new WorkbookError(TOO_LARGE)
}

function xmlParser(budget: Budget, sheet: boolean) {
  let depth = 0
  let styledColumns = 0
  let rows = 0
  let column = 0
  const parser = new SaxesParser()
  parser.on("doctype", () => { throw new WorkbookError(INVALID) })
  // ExcelJS expands named cell ranges as well as worksheet merges.
  let definedName = false
  parser.on("text", value => {
    if (!definedName) return
    if (value.length > 32_767) throw new WorkbookError(TOO_LARGE)
    for (const range of value.matchAll(/\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3}\$?\d+/gi)) {
      countRange(range[0], budget)
    }
  })
  parser.on("closetag", () => { depth--; definedName = false })
  parser.on("opentag", ({ name, attributes }) => {
    if (++depth > 128 || ++budget.elements > MAX_XML_ELEMENTS) throw new WorkbookError(TOO_LARGE)
    const tag = name.split(":").pop()
    if (tag === "definedName") definedName = !["_xlnm.Print_Area", "_xlnm.Print_Titles"].includes(attributes.name)
    if (!sheet) return
    if (tag === "row") {
      checkIndex(++rows, MAX_SHEET_ROWS)
      if (attributes.r) checkIndex(Number(attributes.r), MAX_SHEET_ROWS)
      column = 0
    } else if (tag === "col") {
      // A whole-column style may legitimately extend to the XLSX format limit.
      const from = checkIndex(Number(attributes.min), 16_384)
      const to = checkIndex(Number(attributes.max), 16_384)
      styledColumns += Math.abs(to - from) + 1
      if (styledColumns > 16_384) throw new WorkbookError(TOO_LARGE)
    } else if (tag === "c") {
      column = attributes.r ? address(attributes.r).column : checkIndex(column + 1, MAX_SHEET_COLUMNS)
      budget.cells++
    } else if (tag === "mergeCell") {
      // Materializing merged ranges also creates cells that are absent in XML.
      if (++budget.merges > 2048) throw new WorkbookError(TOO_LARGE)
      countRange(attributes.ref, budget)
    }
    if (budget.cells > MAX_CELLS) throw new WorkbookError(TOO_LARGE)
  })
  return parser
}

// Count bytes emitted by the inflater; ZIP directory size fields are only claims.
// Stop the current stream on rejection and never start the next entry.
function inspectEntry(entry: JSZipObject, budget: Budget) {
  const sheet = /xl\/worksheets\/sheet\d+\.xml/i.test(entry.name)
  const parser = sheet || /\.(?:xml|rels)$/i.test(entry.name) ? xmlParser(budget, sheet) : null
  const decoder = new TextDecoder("utf-8", { fatal: true })
  return new Promise<void>((resolve, reject) => {
    const stream = entry.nodeStream("nodebuffer")
    let stopped = false
    stream.on("data", (chunk: Buffer) => {
      if (stopped) return
      try {
        budget.checkTime()
        budget.bytes += chunk.byteLength
        if (budget.bytes > MAX_EXPANDED_BYTES) throw new WorkbookError(TOO_LARGE)
        parser?.write(decoder.decode(chunk, { stream: true }))
      } catch (error) {
        stopped = true
        stream.pause()
        reject(error)
      }
    })
    stream.on("error", reject)
    stream.on("end", () => {
      if (stopped) return
      try {
        parser?.write(decoder.decode()).close()
        resolve()
      } catch (error) { reject(error) }
    })
  })
}

export async function inspectRoundWorkbook(buffer: Buffer) {
  if (buffer.length > 2 * 1024 * 1024) throw new WorkbookError("Excel 文件不能超过2MB，请拆分后分别追加导入")
  const start = performance.now()
  const checkTime = () => {
    if (performance.now() - start > MAX_PARSE_MS) throw new WorkbookError("Excel 解析超时，请拆分后重新预览")
  }
  const budget = { bytes: 0, cells: 0, merges: 0, elements: 0, checkTime }
  try {
    const archive = await JSZip.loadAsync(buffer)
    const entries = Object.values(archive.files)
    if (entries.length > MAX_ENTRIES) throw new WorkbookError(TOO_LARGE)
    if (!archive.file("xl/workbook.xml")) throw new WorkbookError(INVALID)
    for (const entry of entries) {
      checkTime()
      if (!entry.dir) await inspectEntry(entry, budget)
    }
    checkTime()
    return checkTime
  } catch (error) {
    if (error instanceof WorkbookError) throw error
    throw new WorkbookError(INVALID)
  }
}
