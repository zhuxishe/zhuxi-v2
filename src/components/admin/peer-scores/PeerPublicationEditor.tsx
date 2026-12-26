"use client"

import { useState, useTransition, type FormEvent } from "react"
import { savePeerPublication } from "@/app/admin/peer-scores/actions"
import { publicationLabel, validatePublicationChange } from "@/lib/member-master/peer-publication"
import type { AdminPeerPublication, PeerPublicationChange, PeerPublicationMode } from "@/types/admin-peer-publication"

const BUTTON = "min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
const PRIMARY = "min-h-11 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
const FIELD = "mt-1.5 block min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm"
const ACTION = { manual: "手动调整", paused: "暂停公开", auto: "恢复自动发布" }

function preview(change: PeerPublicationChange, publication: AdminPeerPublication) {
  if (change.mode === "manual") return change.score?.toFixed(1) + " 分（手动指定）"
  if (change.mode === "paused") return "累积中（暂停公开）"
  return publication.auto_score == null ? publicationLabel(publication) + "（自动发布）" : publication.auto_score.toFixed(1) + " 分（自动发布）"
}

export function PeerPublicationEditor({ publication }: { publication: AdminPeerPublication }) {
  const [draft, setDraft] = useState<{ mode: PeerPublicationMode; version: number } | null>(null)
  const [pending, start] = useTransition()
  const [error, setError] = useState("")
  const [saved, setSaved] = useState(false)
  const [change, setChange] = useState<PeerPublicationChange | null>(null)
  const { member_id, version, state } = publication
  const mode = draft?.version === version ? draft.mode : null

  function select(next: PeerPublicationMode | null) {
    setError("")
    setSaved(false)
    setChange(null)
    setDraft(next ? { mode: next, version } : null)
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!mode || pending || change) return
    const values = new FormData(event.currentTarget)
    const input = {
      mode, version, memberId: member_id,
      score: mode === "manual" ? Number(values.get("score")) : null,
      reason: String(values.get("reason") ?? "").trim(),
      note: String(values.get("note") ?? "").trim(),
    }
    const problem = validatePublicationChange(input)
    if (problem) return setError(problem)
    setError("")
    setChange(input)
  }

  function confirm(input: PeerPublicationChange) {
    start(async () => {
      try {
        const result = await savePeerPublication(input)
        if (!result.success) {
          setError(result.error)
          setChange(null)
          return
        }
        select(null)
        setSaved(true)
      } catch {
        setError("未能确认保存结果，请刷新并核对当前分数。")
        setChange(null)
      }
    })
  }

  return <div className="mt-4">
    {!mode ? <div className="flex flex-wrap gap-2">
      {state === "published" && <>
        <button type="button" onClick={() => select("manual")} className={PRIMARY}>{ACTION.manual}</button>
        <button type="button" onClick={() => select("paused")} className={BUTTON}>{ACTION.paused}</button>
      </>}
      {publication.mode !== "auto" && <button type="button" onClick={() => select("auto")} className={BUTTON}>{ACTION.auto}</button>}
    </div> : <form className="space-y-4 rounded-lg border border-border p-3 sm:p-4" onSubmit={prepare}>
      <div>
        <h4 className="text-sm font-semibold">{ACTION[mode]}</h4>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {mode === "manual" && "保存后立即展示指定分数，自动更新不会覆盖手动分。"}
          {mode === "paused" && "暂停期间，玩家端显示「累积中」。"}
          {mode === "paused" && publication.mode === "manual" && "本次暂停将取消手动分，恢复时使用自动分。"}
          {mode === "auto" && "恢复后按最近一期自动分和公开条件展示。"}
          操作原因与内部备注仅供后台查阅。
        </p>
      </div>
      <fieldset className="grid gap-3 text-sm" disabled={Boolean(change) || pending}>
        {mode === "manual" && <label>指定合拍分（1.0–5.0）
          <input className={FIELD + " max-w-48"} type="number" name="score" inputMode="decimal" min={1} max={5} step={0.1} required defaultValue={publication.score?.toFixed(1)} />
        </label>}
        <label>操作原因（必填）
          <textarea className={FIELD} name="reason" rows={2} required maxLength={500} placeholder="请用 4 至 500 个字符说明调整原因" />
        </label>
        <label>内部备注（选填）
          <textarea className={FIELD} name="note" rows={2} maxLength={2000} placeholder="记录核对依据，最多 2000 个字符" />
        </label>
      </fieldset>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      {change ? <>
        <p className="rounded-lg bg-primary/5 p-3 text-sm leading-6" role="status">玩家端将从「{publicationLabel(publication)}」变为「{preview(change, publication)}」。请确认后保存。</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={PRIMARY} onClick={() => confirm(change)} disabled={pending}>{pending ? "保存中…" : "确认保存"}</button>
          <button type="button" className={BUTTON} onClick={() => setChange(null)} disabled={pending}>返回修改</button>
        </div>
      </> : <div className="flex flex-wrap gap-2">
        <button type="submit" className={PRIMARY}>预览调整</button>
        <button type="button" className={BUTTON} onClick={() => select(null)}>取消</button>
      </div>}
    </form>}
    {saved && <p role="status" className="mt-2 text-sm text-primary">已保存，调整记录已更新。</p>}
  </div>
}
