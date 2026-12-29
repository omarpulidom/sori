import { Ionicons } from '@expo/vector-icons'
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetTextInput,
  useBottomSheetScrollableCreator,
} from '@gorhom/bottom-sheet'
import { LegendList } from '@legendapp/list/react-native'
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler, Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { CatalogHooks } from '@/api/Catalog/Catalog.Hooks'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { appendSearchResults } from '@/api/Catalog/Catalog.VideoFallback'
import { reviewCandidates } from '@/api/PlaylistImport/PlaylistImport.Progress'
import type { ImportedTrack } from '@/api/PlaylistImport/PlaylistImport.Schemas'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { CatalogStatus } from '@/components/Elements/Catalog/CatalogStatus'
import { VideoSearchToggle } from '@/components/Elements/Catalog/VideoSearchToggle'
import { AppFontNames } from '@/components/fonts/font-names'
import { GlossyStyles, useAppAccent } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'
import { catalogTrack } from '@/lib/musicData'
import { ActionButton } from './ImportControls'

function duration(ms?: number) {
  if (!ms) return ''
  const seconds = Math.round(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function PlaylistMatchReview({
  track,
  onClose,
  onSelect,
}: {
  track: ImportedTrack
  onClose: () => void
  onSelect: (match?: CatalogItem) => void
}) {
  const t = useTranslation()
  const accent = useAppAccent()
  const sheet = useRef<BottomSheetModal>(null)
  const scrollComponent = useBottomSheetScrollableCreator()
  const insets = useSafeAreaInsets()
  useEffect(() => {
    sheet.current?.present()
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      sheet.current?.dismiss()
      return true
    })
    return () => back.remove()
  }, [])

  const [selectedId, setSelectedId] = useState(track.match?.id)
  const [reviewedTrack, setReviewedTrack] = useState(track)
  const initialQuery = [
    track?.title,
    track?.artist,
  ]
    .filter(Boolean)
    .join(' ')
  const [query, setQuery] = useState(initialQuery)
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [videoSearchEnabled, setVideoSearchEnabled] = useState(false)

  if (reviewedTrack !== track) {
    setReviewedTrack(track)
    setSelectedId(track.match?.id)
    setQuery(initialQuery)
    setSubmittedQuery(videoSearchEnabled ? initialQuery : '')
  }

  const deferredVideoSearch = useDeferredValue(videoSearchEnabled)
  const edited = !!query.trim() && query.trim() !== (submittedQuery || initialQuery.trim())
  const term = track && !edited ? submittedQuery : ''
  const {
    results,
    incoming,
    videosPending,
    searchFailed,
    canLoadMore,
    canLoadMoreVideos,
    fetchingMore,
    retrySearch,
    loadMore,
  } = CatalogHooks.useSearchWithVideos(term, 'song', deferredVideoSearch)
  const searching =
    !!term && (results.isPending || results.isFetching || videosPending || fetchingMore)
  const suggestions = useMemo(
    () => reviewCandidates(track),
    [
      track,
    ],
  )
  const [ordered, setOrdered] = useState(() => ({
    track,
    term,
    incoming,
    items: appendSearchResults([], incoming),
  }))
  if (ordered.track !== track || ordered.term !== term || ordered.incoming !== incoming) {
    setOrdered({
      track,
      term,
      incoming,
      items: appendSearchResults(
        ordered.track === track && ordered.term === term ? ordered.items : [],
        incoming,
      ),
    })
  }
  const candidates = edited ? [] : term ? ordered.items : suggestions

  const selected = candidates.find((item) => item.id === selectedId)

  function search() {
    const next = query.trim()
    if (!next) return
    if (next === term && searchFailed) retrySearch()
    setSubmittedQuery(next)
  }

  return (
    <BottomSheetModal
      ref={sheet}
      snapPoints={[
        '84%',
      ]}
      enableDynamicSizing={false}
      topInset={insets.top + 8}
      enablePanDownToClose
      enableBlurKeyboardOnGesture
      keyboardBehavior='extend'
      keyboardBlurBehavior='restore'
      android_keyboardInputMode='adjustResize'
      onDismiss={onClose}
      backgroundStyle={{
        ...GlossyStyles.surface,
        borderWidth: 0,
        boxShadow: '0px 5px 14px rgba(41, 55, 81, 0.10)',
      }}
      backdropComponent={(props) => (
        <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} opacity={0.32} />
      )}
    >
      <View className='px-[22px] gap-[12px] pb-[10px]'>
        <View className='flex-row items-center gap-[12px]'>
          <View className='flex-1 min-w-0'>
            <Text className='font-inter-bold text-[20px] text-primary' numberOfLines={2}>
              {track.title}
            </Text>
            <Text className='font-inter-regular text-[13px] text-muted' numberOfLines={1}>
              {[
                track.artist,
                duration(track.durationMs),
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
          <Pressable
            accessibilityRole='button'
            accessibilityLabel={t('Cerrar')}
            onPress={() => sheet.current?.dismiss()}
            className='w-[44px] h-[44px] rounded-full items-center justify-center'
            style={GlossyStyles.button}
          >
            <Ionicons name='close' size={23} color={Colors.primary} />
          </Pressable>
        </View>
        <View
          className='flex-row items-center rounded-full pl-[14px] pr-[4px]'
          style={GlossyStyles.button}
        >
          <BottomSheetTextInput
            style={{
              flex: 1,
              minWidth: 0,
              height: 48,
              color: Colors.primary,
              fontSize: 14,
              fontFamily: AppFontNames.Inter_400Regular,
            }}
            autoCorrect={false}
            value={query}
            onChangeText={(text) => {
              setSelectedId(undefined)
              setQuery(text)
              if (!text.trim()) setSubmittedQuery('')
            }}
            onSubmitEditing={search}
            returnKeyType='search'
            accessibilityLabel={t('Buscar canción')}
          />
          <VideoSearchToggle
            enabled={videoSearchEnabled}
            onPress={() => {
              setVideoSearchEnabled((enabled) => !enabled)
              setSubmittedQuery(query.trim())
            }}
          />
          <Pressable
            className='w-[44px] h-[44px] items-center justify-center'
            accessibilityRole='button'
            accessibilityLabel={t('Buscar')}
            onPress={search}
          >
            {searching ? (
              <ActivityIndicator color={Colors.primary} />
            ) : (
              <Ionicons name='search-outline' size={22} color={Colors.primary} />
            )}
          </Pressable>
        </View>
      </View>
      <LegendList
        key={initialQuery + term}
        style={{
          flex: 1,
        }}
        renderScrollComponent={scrollComponent}
        contentContainerStyle={{
          paddingHorizontal: 22,
        }}
        ListHeaderComponent={
          <Text className='font-inter-semibold text-[15px] text-primary py-2'>
            {edited
              ? t('Pulsa Buscar para actualizar las coincidencias')
              : term
                ? t('Resultados para «{query}»', {
                    query: term,
                  })
                : t('Coincidencias sugeridas')}
          </Text>
        }
        keyboardShouldPersistTaps='handled'
        data={candidates}
        extraData={selectedId}
        keyExtractor={(item) => item.id}
        estimatedItemSize={59}
        maintainVisibleContentPosition={false}
        renderItem={({ item }) => (
          <Pressable
            className='flex-row items-center gap-[10px] min-h-[62px] py-[8px] border-b-hairline border-border'
            accessibilityRole='radio'
            accessibilityState={{
              checked: item.id === selectedId,
            }}
            disabled={edited}
            onPress={() => {
              if (!edited) setSelectedId(item.id)
            }}
          >
            <Artwork
              source={catalogTrack(item).artwork}
              size={36}
              className='w-[36px] h-[36px] rounded-[6px]'
            />
            <View className='flex-1 min-w-0'>
              <Text className='font-inter-medium text-[14px] text-primary' numberOfLines={1}>
                {item.title}
              </Text>
              <Text className='font-inter-regular text-[12px] text-muted' numberOfLines={2}>
                {[
                  item.subtitle,
                  duration(item.durationMs),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
            <Ionicons
              name={item.id === selectedId ? 'checkmark-circle' : 'ellipse-outline'}
              size={22}
              color={item.id === selectedId ? accent.color : Colors.muted}
            />
          </Pressable>
        )}
        ListFooterComponent={
          <>
            {!!term && !searching && searchFailed ? (
              <CatalogStatus
                message='No se pudieron cargar algunos resultados'
                onRetry={retrySearch}
              />
            ) : !!term && searching && !candidates.length ? (
              <CatalogStatus message={'Buscando…'} />
            ) : !!term && !candidates.length ? (
              <CatalogStatus message={'Sin resultados'} />
            ) : null}
            {!!term && !searching && (canLoadMore || canLoadMoreVideos) && (
              <Pressable
                className='self-center rounded-full px-[14px] py-[8px] my-[10px]'
                style={GlossyStyles.button}
                accessibilityRole='button'
                onPress={loadMore}
              >
                <Text className='font-inter-medium text-[13px] text-primary'>
                  {t('Cargar más resultados')}
                </Text>
              </Pressable>
            )}
          </>
        }
      />
      <View
        className='px-[22px] pt-2 gap-2'
        style={{
          paddingBottom: Math.max(12, insets.bottom),
        }}
      >
        <ActionButton
          label={t('Confirmar selección')}
          disabled={!selected}
          onPress={() => {
            if (selected) onSelect(selected)
          }}
        />
        <Pressable
          className='rounded-full h-[48px] items-center justify-center'
          style={GlossyStyles.button}
          accessibilityRole='button'
          onPress={() => onSelect()}
        >
          <Text className='font-inter-semibold text-[14px] text-primary'>
            {t('Omitir canción')}
          </Text>
        </Pressable>
      </View>
    </BottomSheetModal>
  )
}
