import type { ComponentProps } from 'react'
import { View } from 'react-native'
import { HomeSectionHeading } from './HomeSectionHeading'
import { LibraryEmptyState } from './TabDock/LibraryEmptyState'

export function HomeSectionEmptyState({
  title,
  icon,
  message,
  railHeight,
}: Pick<ComponentProps<typeof LibraryEmptyState>, 'icon' | 'message'> & {
  title: string
  railHeight: number
}) {
  return (
    <View className='gap-[12px]'>
      <HomeSectionHeading title={title} />
      <View
        className='justify-center'
        style={{
          minHeight: railHeight,
        }}
      >
        <LibraryEmptyState icon={icon} message={message} compact />
      </View>
    </View>
  )
}
