import { changedKeys } from "@/lib/member-master/review-history"
import type { MemberCenterRecord } from "@/types"
import { formatMemberValue, memberFieldLabel } from "./member-center-utils"

function valueLabel(record: MemberCenterRecord | null, field: string) {
  if (!record || !Object.hasOwn(record, field)) return "无记录"
  const value = formatMemberValue(record[field], field)
  return value.length > 90 ? value.slice(0, 90) + "…" : value
}

export function AuditChanges({ before, after }: { before: MemberCenterRecord | null; after: MemberCenterRecord | null }) {
  const fields = changedKeys(before, after)
  if (!fields.length) return <p className="mt-2 text-xs text-muted-foreground">无可比较的字段</p>
  return (
    <dl className="mt-3 divide-y divide-border rounded-lg bg-muted/40 px-3 text-sm">
      {fields.slice(0, 4).map((field) => (
        <div key={field} className="grid gap-1 py-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <dt className="break-words text-muted-foreground">{memberFieldLabel(field)}</dt>
          <dd className="min-w-0 whitespace-pre-wrap break-words">
            <span className="sr-only">修改前</span>{valueLabel(before, field)}
            <span className="mx-2 text-muted-foreground" aria-hidden="true">→</span>
            <span className="sr-only">修改后</span>{valueLabel(after, field)}
          </dd>
        </div>
      ))}
      {fields.length > 4 && <div className="py-2 text-xs text-muted-foreground"><dt className="sr-only">其他变更</dt><dd>另有 {fields.length - 4} 项，展开下方完整记录查看。</dd></div>}
    </dl>
  )
}
