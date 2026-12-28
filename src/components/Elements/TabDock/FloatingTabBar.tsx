import { Ionicons } from '@expo/vector-icons'
import { type Href, router, useRootNavigationState, useRoute } from 'expo-router'
import type { BottomTabBarProps } from 'expo-router/js-tabs'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import Animated, {
  Easing,
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { type EdgeInsets, useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { Colors } from '@/components/colors'
import { Pressable } from '@/components/Elements/Pressable'
import { GlossyStyles, useAppAccent } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'
import { usePlayerStore } from '@/store/player'
import {
  DOCK_GAP,
  DOCK_HEIGHT,
  getDockBottomOffset,
  PLAYER_HEIGHT,
  TAB_HEIGHT,
  useTabDock,
} from './DockContext'
import { MiniPlayer } from './MiniPlayer'

const TABS = [
  {
    name: 'index',
    href: '/',
    label: 'Inicio',
    icon: 'home-outline',
  },
  {
    name: 'library',
    href: '/(tabs)/library',
    label: 'Biblioteca',
    icon: 'albums-outline',
  },
  {
    name: 'search',
    href: '/(tabs)/search',
    label: 'Buscar',
    icon: 'search-outline',
  },
] as const

type TabName = (typeof TABS)[number]['name']

const CIRCLE_SIZE = 58

type DockRegistration = {
  activeName?: string
  onSelectTab: (name: TabName) => boolean | undefined
  motion: ReturnType<typeof useTabDock>
}

const DockRegistrationContext = createContext<
  ((key: string, registration: DockRegistration | undefined) => void) | null
>(null)

function useDockStack() {
  const state = useRootNavigationState()
  return state?.routes.find((route) => route.name === '__root')?.state ?? state
}

export function FloatingDockHost({ children }: { children: ReactNode }) {
  const stack = useDockStack()
  const insets = useSafeAreaInsets()
  const [registrations, setRegistrations] = useState<Record<string, DockRegistration>>({})
  const register = useCallback((key: string, registration: DockRegistration | undefined) => {
    setRegistrations((previous) => {
      if (registration)
        return {
          ...previous,
          [key]: registration,
        }
      if (!previous[key]) return previous
      const next = {
        ...previous,
      }
      delete next[key]
      return next
    })
  }, [])

  // Native swipe-back updates the stack when the dismissal completes. The dock
  // stays on the current route while both native scenes move underneath it.
  const route = stack?.routes[stack.index ?? stack.routes.length - 1]
  const dock = route?.key ? registrations[route.key] : undefined
  return (
    <DockRegistrationContext.Provider value={register}>
      {children}
      {dock && <FloatingDock {...dock} insets={insets} />}
    </DockRegistrationContext.Provider>
  )
}

function useRegisterDock(
  routeKey: string,
  activeName: string | undefined,
  selectTab: DockRegistration['onSelectTab'],
) {
  const register = useContext(DockRegistrationContext)
  const motion = useTabDock()
  const selectTabRef = useRef(selectTab)
  useLayoutEffect(() => {
    selectTabRef.current = selectTab
  }, [
    selectTab,
  ])
  const registration = useMemo<DockRegistration>(
    () => ({
      activeName,
      motion,
      onSelectTab: (name) => selectTabRef.current(name),
    }),
    [
      activeName,
      motion,
    ],
  )
  useLayoutEffect(() => {
    register?.(routeKey, registration)
  }, [
    register,
    routeKey,
    registration,
  ])
  useLayoutEffect(
    () => () => register?.(routeKey, undefined),
    [
      register,
      routeKey,
    ],
  )
}

export function FloatingTabBar({
  state,
  emitter,
  navigateToTab,
  routeKey,
}: BottomTabBarProps & {
  routeKey: string
}) {
  function selectTab(name: TabName) {
    const route = state.routes.find((route) => route.name === name)
    if (!route?.key) return
    const event = emitter.emit({
      type: 'tabPress',
      target: route.key,
      canPreventDefault: true,
    })
    if (!event.defaultPrevented) {
      navigateToTab(route.key)
      return true
    }
    return false
  }

  useRegisterDock(routeKey, state.routes[state.index]?.name, selectTab)
  return null
}

export function CollectionDock({ onNavigate }: { onNavigate?: (href: Href) => void }) {
  const { key } = useRoute()
  const stack = useDockStack()
  const routeIndex = stack?.routes.findIndex((route) => route.key === key) ?? -1
  const tabs =
    routeIndex >= 0
      ? stack?.routes.slice(0, routeIndex).findLast((route) => route.name === '(tabs)')?.state
      : undefined
  const activeName = tabs?.routes[tabs.index ?? 0]?.name

  function selectTab(name: TabName) {
    const tab = TABS.find((item) => item.name === name)
    if (!tab) return false
    if (onNavigate) onNavigate(tab.href)
    else router.dismissTo(tab.href)
    return true
  }

  useRegisterDock(key, activeName, selectTab)
  return null
}

function FloatingDock({
  activeName,
  onSelectTab,
  motion,
  insets,
}: DockRegistration & {
  insets: EdgeInsets
}) {
  const t = useTranslation()
  const accent = useAppAccent()

  const { width } = useWindowDimensions()
  const availableWidth = width - insets.left - insets.right
  const dockWidth = Math.min(availableWidth - 28, 530)
  const compactPlayerWidth = dockWidth - (CIRCLE_SIZE + DOCK_GAP) * 2
  const { compact, progress } = motion
  const hasPlayer = usePlayerStore((state) => !!state.queue[state.trackIndex])
  const [isCompact, setIsCompact] = useState(false)
  const activeTab = TABS.find((tab) => tab.name === activeName) ?? TABS[0]
  const compactTab = activeTab.name === 'search' ? TABS[0] : activeTab
  const searchSelected = activeTab.name === 'search'
  const activeIndex = TABS.indexOf(activeTab)
  const tabWidth = useSharedValue((dockWidth - 11) / TABS.length)
  const selectedPosition = useDerivedValue(() =>
    withTiming(activeIndex, {
      duration: 220,
      easing: Easing.out(Easing.cubic),
    }),
  )
  const selectionStyle = useAnimatedStyle(() => ({
    width: tabWidth.value,
    transform: [
      {
        translateX: selectedPosition.value * tabWidth.value,
      },
    ],
  }))

  useAnimatedReaction(
    () => progress.value >= 0.5,
    (value, previous) => {
      if (value !== previous) scheduleOnRN(setIsCompact, value)
    },
  )

  const expandedPlayerStyle = useAnimatedStyle(() => ({
    opacity: 1 - progress.value,
    transform: [
      {
        translateY: (TAB_HEIGHT + DOCK_GAP) * progress.value,
      },
      {
        translateX: (CIRCLE_SIZE + DOCK_GAP) * progress.value,
      },
    ],
  }))

  const compactPlayerStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      {
        translateY: -(TAB_HEIGHT + DOCK_GAP) * (1 - progress.value),
      },
      {
        translateX: -(CIRCLE_SIZE + DOCK_GAP) * (1 - progress.value),
      },
    ],
  }))

  const expandedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      progress.value,
      [
        0,
        0.45,
        1,
      ],
      [
        1,
        0,
        0,
      ],
    ),
    transform: [
      {
        translateY: interpolate(
          progress.value,
          [
            0,
            1,
          ],
          [
            0,
            12,
          ],
        ),
      },
      {
        scale: interpolate(
          progress.value,
          [
            0,
            1,
          ],
          [
            1,
            0.94,
          ],
        ),
      },
    ],
  }))

  const compactStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      progress.value,
      [
        0,
        0.45,
        1,
      ],
      [
        0,
        0,
        1,
      ],
    ),
    transform: [
      {
        scale: interpolate(
          progress.value,
          [
            0,
            1,
          ],
          [
            0.85,
            1,
          ],
        ),
      },
    ],
  }))

  function selectTab(name: TabName) {
    if (onSelectTab(name)) compact.value = 0
  }

  return (
    <View
      pointerEvents='box-none'
      className='absolute self-center z-[100]'
      style={{
        width: dockWidth,
        height: DOCK_HEIGHT,
        bottom: getDockBottomOffset(insets.bottom),
      }}
    >
      <Animated.View
        style={[
          {
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            height: TAB_HEIGHT,
          },
          expandedStyle,
        ]}
        pointerEvents={isCompact ? 'none' : 'auto'}
        accessibilityElementsHidden={isCompact}
        importantForAccessibility={isCompact ? 'no-hide-descendants' : 'auto'}
      >
        <View className='flex-1 rounded-full p-[4px]' style={GlossyStyles.surface}>
          <View
            className='flex-1 flex-row relative'
            onLayout={(event) => {
              tabWidth.value = event.nativeEvent.layout.width / TABS.length
            }}
          >
            <Animated.View
              pointerEvents='none'
              className='absolute top-0 bottom-0 left-0 rounded-full'
              style={[
                accent.styles.selectedFilter,
                selectionStyle,
              ]}
            />
            {TABS.map((tab) => {
              const selected = activeTab.name === tab.name
              return (
                <Pressable
                  key={tab.name}
                  accessibilityRole='tab'
                  accessibilityState={{
                    selected,
                  }}
                  onPress={() => selectTab(tab.name)}
                  className='flex-1 rounded-full items-center justify-center gap-[3px]'
                >
                  <Ionicons name={tab.icon} size={23} color={selected ? '#fff' : Colors.muted} />
                  <Text
                    className={
                      selected
                        ? 'font-inter-semibold text-[10px] text-white'
                        : 'font-inter-medium text-[10px] text-muted'
                    }
                  >
                    {t(tab.label)}
                  </Text>
                </Pressable>
              )
            })}
          </View>
        </View>
      </Animated.View>

      <Animated.View
        style={[
          {
            position: 'absolute',
            left: 0,
            bottom: 0,
            width: CIRCLE_SIZE,
            height: CIRCLE_SIZE,
            zIndex: 1,
          },
          compactStyle,
        ]}
        pointerEvents={isCompact ? 'auto' : 'none'}
        accessibilityElementsHidden={!isCompact}
        importantForAccessibility={isCompact ? 'auto' : 'no-hide-descendants'}
      >
        <Pressable
          className='flex-1 items-center justify-center rounded-full'
          style={styles.compactButton}
          accessibilityRole='button'
          accessibilityLabel={t('Mostrar pestañas')}
          onPress={() => {
            compact.value = 0
          }}
        >
          <View
            pointerEvents='none'
            className='absolute inset-0 rounded-full'
            style={searchSelected ? undefined : accent.styles.selectedFilter}
          />
          <View pointerEvents='none' className='z-10'>
            <Ionicons
              name={compactTab.icon}
              size={26}
              color={searchSelected ? Colors.primary : '#fff'}
            />
          </View>
        </Pressable>
      </Animated.View>
      <Animated.View
        style={[
          {
            position: 'absolute',
            right: 0,
            bottom: 0,
            width: CIRCLE_SIZE,
            height: CIRCLE_SIZE,
          },
          compactStyle,
        ]}
        pointerEvents={isCompact ? 'auto' : 'none'}
        accessibilityElementsHidden={!isCompact}
        importantForAccessibility={isCompact ? 'auto' : 'no-hide-descendants'}
      >
        <Pressable
          className='flex-1 items-center justify-center rounded-full'
          style={styles.compactButton}
          accessibilityRole='button'
          accessibilityLabel={t('Buscar')}
          onPress={() => selectTab('search')}
        >
          {searchSelected && (
            <View
              pointerEvents='none'
              className='absolute inset-0 rounded-full'
              style={accent.styles.selectedFilter}
            />
          )}
          <Ionicons
            name='search-outline'
            size={27}
            color={searchSelected ? '#fff' : Colors.muted}
          />
        </Pressable>
      </Animated.View>

      {hasPlayer && (
        <>
          <Animated.View
            style={[
              {
                position: 'absolute',
                bottom: TAB_HEIGHT + DOCK_GAP,
                left: 0,
                width: dockWidth,
                height: PLAYER_HEIGHT,
              },
              expandedPlayerStyle,
            ]}
            pointerEvents={isCompact ? 'none' : 'auto'}
            accessibilityElementsHidden={isCompact}
            importantForAccessibility={isCompact ? 'no-hide-descendants' : 'auto'}
          >
            <MiniPlayer />
          </Animated.View>
          <Animated.View
            style={[
              {
                position: 'absolute',
                bottom: 0,
                left: CIRCLE_SIZE + DOCK_GAP,
                width: compactPlayerWidth,
                height: PLAYER_HEIGHT,
              },
              compactPlayerStyle,
            ]}
            pointerEvents={isCompact ? 'auto' : 'none'}
            accessibilityElementsHidden={!isCompact}
            importantForAccessibility={isCompact ? 'auto' : 'no-hide-descendants'}
          >
            <MiniPlayer nextHidden />
          </Animated.View>
        </>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  compactButton: {
    ...GlossyStyles.surface,
    borderWidth: 0,
    boxShadow: '0px 5px 14px rgba(41, 55, 81, 0.10), inset 0px -1px 2px rgba(202, 214, 230, 0.24)',
  },
})
