import type { ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { NextIntlClientProvider } from "next-intl"
import zh from "@/messages/zh.json"
import ja from "@/messages/ja.json"

export function renderWithIntl(children: ReactNode, locale: "zh" | "ja") {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === "ja" ? ja : zh} timeZone="Asia/Tokyo">
      {children}
    </NextIntlClientProvider>,
  )
}
