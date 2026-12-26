import { View, Text } from '@tarojs/components'
import { useDidShow } from '@tarojs/taro'
import { useState } from 'react'
import { supabaseQuery } from '../../lib/supabase'
import { getMemberId } from '../../lib/member'
import { requireAuth } from '../../lib/auth'
import { loadParticipatedActivities, type MiniProfileActivities } from '../profile/load-profile-activities'
import { ParticipationHistory } from './ParticipationHistory'
import './index.scss'

interface Activity {
  id: string
  title: string
  activity_date: string | null
  activity_type: string | null
  location: string | null
  participant_count: number | null
  duration_minutes: number | null
}

export default function Activities() {
  const [activities, setActivities] = useState<Activity[] | null>([])
  const [recent, setRecent] = useState<MiniProfileActivities | null | 'error'>(null)
  const [loading, setLoading] = useState(true)

  useDidShow(() => {
    if (!requireAuth()) return
    loadActivities()
  })

  const loadActivities = async () => {
    setLoading(true)
    setRecent(null)
    try {
      const memberId = await getMemberId()
      setRecent(await loadParticipatedActivities(memberId).catch(() => 'error' as const))
      const data = await supabaseQuery<Activity[]>('activity_records', {
        select: 'id,title,activity_date,activity_type,location,participant_count,duration_minutes',
        participant_ids: `cs.{${memberId}}`,
        order: 'activity_date.desc',
      })
      setActivities(data || [])
    } catch (err) {
      setActivities(null)
      console.error('加载活动失败:', err)
    } finally { setLoading(false) }
  }

  if (loading) return <View className="activities-page"><Text className="loading">加载中...</Text></View>

  return (
    <View className="activities-page">
      {recent === 'error' ? <Text className="empty-text">暂时无法读取最近活动，请稍后重试。</Text>
        : recent && <ParticipationHistory recent={recent} />}
      {recent && (activities === null || activities.length > 0) && (
        <View className="history-title">
          <Text className="activity-title">历史出席记录</Text>
          <Text className="history-note">以下为原有出席明细，不另计入活动次数。</Text>
        </View>
      )}
      {activities === null ? (
        <Text className="empty-text">暂时无法读取历史出席记录，请稍后重试。</Text>
      ) : activities.length === 0 && !recent ? (
        <View className="empty">
          <Text className="empty-text">暂无活动记录</Text>
          <Text className="empty-hint">参加活动后，记录会显示在这里</Text>
        </View>
      ) : (
        activities.map(a => (
          <View key={a.id} className="activity-card">
            <Text className="activity-title">{a.title}</Text>
            <View className="activity-meta">
              {a.activity_date && <Text className="meta-item">{new Date(a.activity_date).toLocaleDateString('zh-CN')}</Text>}
              {a.activity_type && <Text className="meta-tag">{a.activity_type}</Text>}
              {a.location && <Text className="meta-item">{a.location}</Text>}
            </View>
            <View className="activity-stats">
              {a.participant_count && <Text className="stat">{a.participant_count} 人参加</Text>}
              {a.duration_minutes && <Text className="stat">{a.duration_minutes} 分钟</Text>}
            </View>
          </View>
        ))
      )}
    </View>
  )
}
