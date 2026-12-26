import { execFileSync } from "node:child_process"
import type { NextConfig } from "next"
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants"
import createNextIntlPlugin from "next-intl/plugin"

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts")

const nextConfig: NextConfig = {
  // ExcelJS runs on Node. Keep unzipper's optional, unused S3 adapter lazy.
  serverExternalPackages: ["exceljs"],
  // Excel upload and its signed confirmation plan are separate bounded requests.
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
  // Auth Server Actions receive passwords; never print their arguments in dev logs.
  logging: { serverFunctions: false },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "api.zhuxishe.com", pathname: "/storage/v1/object/public/**" },
      { protocol: "https", hostname: "wjjhprflldvclulistcx.supabase.co", pathname: "/storage/v1/object/public/**" },
      { protocol: "https", hostname: "images.unsplash.com" },
    ],
  },
}

export default function config(phase: string) {
  if (phase === PHASE_DEVELOPMENT_SERVER || phase === PHASE_PRODUCTION_BUILD) {
    execFileSync(process.execPath, ["scripts/sync-pdfjs-assets.mjs"], { stdio: "inherit" })
  }
  return withNextIntl(nextConfig)
}
