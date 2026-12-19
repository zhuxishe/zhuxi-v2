import { test, expect } from "@playwright/test"
import { publicContactHandle } from "../src/lib/public-contact"

/** 跳过 IntroOverlay 动画 */
async function skipIntro(page: import("@playwright/test").Page) {
  try {
    const skipBtn = page.getByText(/跳过|スキップ/)
    await skipBtn.waitFor({ state: "visible", timeout: 5000 })
    await skipBtn.click()
    // 等待 overlay 消失
    await page.locator(".fixed.inset-0.z-50").waitFor({ state: "hidden", timeout: 3000 }).catch(() => {})
  } catch {
    // overlay 可能已经完成或被 reduced-motion 跳过
  }
  // 等页面内容稳定
  await page.waitForTimeout(500)
}

test.describe("着陆页", () => {
  test("首页加载成功", async ({ page }) => {
    await page.goto("/")
    await skipIntro(page)
    await expect(page).toHaveTitle(/竹溪社/)
  })

  test("IntroOverlay 可跳过", async ({ page }) => {
    await page.goto("/")
    const skipBtn = page.getByText(/跳过|スキップ/)
    if (await skipBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await skipBtn.click()
      // overlay div 应该消失
      await expect(page.locator(".fixed.inset-0.z-50")).not.toBeVisible({ timeout: 3000 })
    }
  })

  test("导航栏可见", async ({ page }) => {
    await page.goto("/")
    await skipIntro(page)
    await expect(page.getByRole("navigation").filter({ has: page.getByRole("button", { name: "Toggle menu" }) })).toBeVisible({ timeout: 5000 })
  })

  test("首页可进入组织介绍和常见问题", async ({ page }) => {
    await page.goto("/#top")
    const footer = page.getByRole("contentinfo")
    await footer.locator('a[href="/organization"]').click()
    await expect(page.getByRole("heading", { name: "我们的使命" })).toBeVisible()
    await footer.locator('a[href="/faq"]').click()
    await expect(page.locator("#faq")).toBeVisible()
  })

  test("首页、组织介绍和常见问题展示相同的公开联系方式", async ({ page }) => {
    await page.goto("/#top")
    await expect(page.getByRole("contentinfo")).toContainText(publicContactHandle)
    await page.goto("/organization")
    await expect(page.locator("main")).toContainText(publicContactHandle)
    await expect(page.getByRole("img", { name: "竹溪社小红书二维码" })).toBeVisible()
    await page.goto("/faq")
    await expect(page.locator("main")).toContainText(publicContactHandle)
  })

  test("移动端响应式", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto("/")
    await skipIntro(page)
    await expect(page.getByRole("navigation").filter({ has: page.getByRole("button", { name: "Toggle menu" }) })).toBeVisible({ timeout: 5000 })
  })
})
