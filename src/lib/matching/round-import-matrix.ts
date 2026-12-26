import ExcelJS from "exceljs"
import { inspectRoundWorkbook, MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "./round-import-archive"

function normalizeCellValue(value: ExcelJS.CellValue | undefined): unknown {
  if (value == null) return ""
  if (value instanceof Date) return value
  if (typeof value !== "object") return value
  if ("result" in value) return value.result ?? ""
  if ("text" in value) return value.text ?? ""
  if ("richText" in value) return value.richText.map((part) => part.text).join("")
  if ("hyperlink" in value) {
    const hyperlinkValue = value as { text?: string; hyperlink?: string }
    return hyperlinkValue.text ?? hyperlinkValue.hyperlink ?? ""
  }
  return ""
}

export async function readRoundMatrix(buffer: Buffer) {
  const checkTime = await inspectRoundWorkbook(buffer)
  checkTime()
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(Uint8Array.from(buffer).buffer, {
    ignoreNodes: ["dataValidations", "conditionalFormatting", "drawing", "picture"],
  })
  checkTime()
  const sheet = workbook.worksheets[0]
  if (!sheet) throw new Error("Excel 文件为空")
  if (sheet.rowCount > MAX_SHEET_ROWS || sheet.columnCount > MAX_SHEET_COLUMNS) {
    throw new Error("Excel 工作表过大，请拆分表格后分别预览并追加导入")
  }

  // Preserve the original row numbers, including gaps, without creating a
  // new ExcelJS cell for every coordinate of a potentially sparse rectangle.
  const matrix: unknown[][] = Array.from({ length: sheet.rowCount }, () => [])
  sheet.eachRow((row, rowNumber) => {
    checkTime()
    row.eachCell((cell, column) => {
      matrix[rowNumber - 1][column - 1] = normalizeCellValue(cell.value)
    })
  })
  return { matrix, checkTime }
}
