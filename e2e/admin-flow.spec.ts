import { test, expect } from "@playwright/test"
import { adminLogin } from "./helpers/auth"

test.describe("管理后台", () => {
  test.beforeEach(async ({ page }) => {
    await adminLogin(page)
  })

  test("仪表盘加载", async ({ page }) => {
    await page.goto("/admin")
    const metrics = page.getByRole("region", { name: "成员申请统计" })
    await expect(metrics.getByRole("link", { name: /正常注册账号.*[0-9]/ })).toBeVisible()
    await expect(metrics.getByRole("link", { name: /待处理申请/ })).toHaveAttribute("href", "/admin/members/pending")
    await metrics.getByRole("link", { name: /已忽略/ }).click()
    await expect(page.getByRole("combobox", { name: "申请状态" })).toHaveValue("ignored")
    await expect(page.getByRole("heading", { name: /用户与成员目录.*个账号/ })).toBeVisible()
  })

  test("成员列表加载", async ({ page }) => {
    await page.goto("/admin/members")
    await expect(page.getByRole("heading", { name: /用户与成员目录.*个账号/ })).toBeVisible({ timeout: 5000 })
  })

  test("剧本列表加载", async ({ page }) => {
    await page.goto("/admin/scripts")
    await expect(page.getByRole("heading", { name: /剧本/ })).toBeVisible({ timeout: 5000 })
  })
})
