import { View, Text } from '@tarojs/components'
import type { MiniProfileActivities } from '../profile/load-profile-activities'

export function ParticipationHistory({ recent }: { recent: MiniProfileActivities }) {
  return (
    <View>
      <Text className="activity-title">最近参与的活动</Text>
      <Text className="history-note">共参与 {recent.count} 次，最多显示最近 50 场。</Text>
      {recent.rows === null ? (
        <Text className="empty-text">暂时无法读取最近活动，请稍后重试。</Text>
      ) : recent.rows.length === 0 ? (
        <Text className="empty-text">暂无已结束的参与活动</Text>
      ) : recent.rows.map(activity => (
        <View key={activity.id} className="activity-card">
          <Text className="activity-title">{activity.title}</Text>
          {activity.activityDate && <Text className="meta-item">{activity.activityDate}</Text>}
        </View>
      ))}
    </View>
  )
}
