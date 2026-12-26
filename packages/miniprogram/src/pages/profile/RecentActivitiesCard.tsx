import { View, Text } from '@tarojs/components'
import type { MiniProfileActivities } from './load-profile-activities'
import './RecentActivitiesCard.scss'

interface Props {
  activities: MiniProfileActivities['rows']
  basis: MiniProfileActivities['basis']
}

export function RecentActivitiesCard({ activities, basis }: Props) {
  return (
    <View className="card">
      <Text className="card-title">最近活动</Text>
      {activities === null ? (
        <Text className="recent-activities-empty">暂时无法读取最近活动，请稍后重试。</Text>
      ) : activities.length === 0 ? (
        <Text className="recent-activities-empty">{basis === 'participated' ? '暂无已结束的参与活动' : basis === 'rated' ? '还没有收到有效评价的活动' : '还没有活动记录'}</Text>
      ) : (
        <View className="recent-activities-list">
          {activities.map((activity) => (
            <View key={activity.id} className="recent-activity-item">
              <View className="recent-activity-main">
                <Text className="recent-activity-title">{activity.title}</Text>
                {activity.location && <Text className="recent-activity-location">{activity.location}</Text>}
              </View>
              {activity.activityDate && <Text className="recent-activity-date">{activity.activityDate}</Text>}
            </View>
          ))}
        </View>
      )}
    </View>
  )
}
