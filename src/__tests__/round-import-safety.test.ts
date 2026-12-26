import ExcelJS from "exceljs"
import JSZip from "jszip"
import { describe, expect, it, vi } from "vitest"
import { inspectRoundWorkbook, MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "@/lib/matching/round-import-archive"
import { readRoundMatrix } from "@/lib/matching/round-import-matrix"
import { parseRoundImportWorkbook } from "@/lib/matching/round-import-parser"

const headers = ["姓名", "第一志愿", "第二志愿", "匹配对象的性别倾向", "10/1", "是否倾向选择社团提供的剧本或活动", "给工作人员的话"]
const date = "2026-10-01"

async function workbook(build: (sheet: ExcelJS.Worksheet, book: ExcelJS.Workbook) => void) {
  const book = new ExcelJS.Workbook()
  build(book.addWorksheet("表单"), book)
  return Buffer.from(await book.xlsx.writeBuffer())
}

describe("round XLSX resource budgets", () => {
  it("reads sparse sheets without multiplying row count by column count", async () => {
    const buffer = await workbook(sheet => {
      sheet.addRow(headers)
      const last = sheet.getRow(MAX_SHEET_ROWS)
      last.getCell(1).value = "小林"
      last.getCell(MAX_SHEET_COLUMNS).value = "附加字段"
    })
    const { matrix } = await readRoundMatrix(buffer)
    expect(matrix).toHaveLength(MAX_SHEET_ROWS)
    expect(matrix[100]).toHaveLength(0)
    expect(Object.keys(matrix[MAX_SHEET_ROWS - 1])).toEqual(["0", String(MAX_SHEET_COLUMNS - 1)])
    expect((await parseRoundImportWorkbook(buffer, date, date))[0].rowNumber).toBe(MAX_SHEET_ROWS)
  })

  it("keeps first-sheet-only semantics, rich text, cached formula results and physical row numbers", async () => {
    const buffer = await workbook((sheet, book) => {
      sheet.addRow([null, ...headers])
      sheet.getCell("B4").value = { richText: [{ text: "王" }, { text: "同学" }] }
      sheet.getCell("F4").value = { formula: '"下午"', result: "下午" }
      sheet.getCell("H4").value = { text: "留言", hyperlink: "https://example.invalid/" }
      book.addWorksheet("说明").addRow(["不导入"])
    })
    expect(await parseRoundImportWorkbook(buffer, date, date)).toMatchObject([
      { name: "王同学", rowNumber: 4, message: "留言", availability: { [date]: ["下午"] } },
    ])
  })

  it("allows the full 100-day survey and preserves both endpoint answers", async () => {
    const dates = Array.from({ length: 100 }, (_, day) =>
      new Date(Date.UTC(2026, 0, day + 1)).toISOString().slice(0, 10))
    const buffer = await workbook(sheet => {
      sheet.addRow([...headers.slice(0, 4), ...dates, ...headers.slice(5)])
      sheet.addRow(["王同学", "", "", "", "下午", ...Array(98).fill(""), "晚上"])
    })
    const [row] = await parseRoundImportWorkbook(buffer, dates[0], dates[99])
    expect(row.availability).toEqual({ [dates[0]]: ["下午"], [dates[99]]: ["晚上"] })
  })

  it("applies the 2 MiB file limit in the parser as well as in the upload action", async () => {
    await expect(inspectRoundWorkbook(Buffer.alloc(2 * 1024 * 1024 + 1))).rejects.toThrow("不能超过2MB")
    await expect(inspectRoundWorkbook(Buffer.from("invalid file"))).rejects.toThrow("Excel 格式无效")
  })

  it("rejects excessive worksheet dimensions even on a second sheet", async () => {
    for (const [row, column] of [[MAX_SHEET_ROWS + 1, 1], [1, MAX_SHEET_COLUMNS + 1]]) {
      const input = await workbook((sheet, book) => {
        sheet.addRow(headers)
        book.addWorksheet("说明").getRow(row).getCell(column).value = "超出范围"
      })
      await expect(readRoundMatrix(input)).rejects.toThrow("工作表过大")
    }
  })

  it("accounts for cells implied by merged areas before ExcelJS instantiates them", async () => {
    const zip = new JSZip()
    zip.file("xl/workbook.xml", "<workbook/>")
    zip.file("xl/worksheets/sheet1.xml", '<worksheet><mergeCells><mergeCell ref="A1:AZ5000"/></mergeCells></worksheet>')
    await expect(inspectRoundWorkbook(await zip.generateAsync({ type: "nodebuffer" }))).rejects.toThrow("工作表过大")
  })

  it("checks the materialized size of workbook-level named cell ranges", async () => {
    const zip = new JSZip()
    zip.file("xl/workbook.xml", '<workbook><definedNames><definedName name="answers">Data!$A$1:$AZ$5000</definedName></definedNames></workbook>')
    await expect(inspectRoundWorkbook(await zip.generateAsync({ type: "nodebuffer" }))).rejects.toThrow("工作表过大")
  })

  it.each([
    ["unterminated XML", "<workbook>"],
    ["custom XML document type", "<!DOCTYPE workbook><workbook/>"],
  ])("reports %s with a safe workbook error", async (_label, content) => {
    const zip = new JSZip()
    zip.file("xl/workbook.xml", content)
    await expect(inspectRoundWorkbook(await zip.generateAsync({ type: "nodebuffer" }))).rejects.toThrow("Excel 格式无效")
  })

  it("limits archive entries, including resources outside the first sheet", async () => {
    const zip = new JSZip()
    zip.file("xl/workbook.xml", "<workbook/>")
    for (let i = 0; i < 1024; i++) zip.file("file" + i, "")
    await expect(inspectRoundWorkbook(await zip.generateAsync({ type: "nodebuffer" }))).rejects.toThrow("工作表过大")
  })

  it("counts actual expanded bytes across entries, even for non-worksheet resources", async () => {
    const zip = new JSZip()
    zip.file("xl/workbook.xml", "<workbook/>")
    const resource = Buffer.alloc(1024 * 1024)
    for (let i = 0; i < 32; i++) zip.file("xl/media/image" + i, resource)
    const input = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 1 } })
    expect(input.length).toBeLessThan(2 * 1024 * 1024)
    await expect(inspectRoundWorkbook(input)).rejects.toThrow("工作表过大")
  }, 15_000)

  it("stops at an elapsed processing deadline without exposing internal decoder errors", async () => {
    const input = await workbook(sheet => { sheet.addRow(headers) })
    const clock = vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValue(10_001)
    try {
      await expect(inspectRoundWorkbook(input)).rejects.toThrow("解析超时")
    } finally { clock.mockRestore() }
  })
})
