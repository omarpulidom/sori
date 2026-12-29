import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Colors } from '@/components/colors'
import { GlossyStyles } from '@/components/glossyStyles'
import { appVersion } from '@/lib/appVersion'
import {
  clearDiagnostics,
  diagnostic,
  diagnosticsAvailable,
  exportDiagnostics,
  getDiagnosticsSummary,
} from '@/lib/diagnostics'
import { diagnosticsSyncConfigured, getDiagnosticsInstallationId } from '@/lib/diagnostics/sync'
import { type Message, type Translator, useLanguage, useTranslation } from '@/lib/i18n'
import { usePlayerStore } from '@/store/player'

const emptySummary = {
  eventCount: 0,
  errorCount: 0,
  bytes: 0,
  recentErrors: [],
}
type Summary = Awaited<ReturnType<typeof getDiagnosticsSummary>>

function incidentLabel(t: Translator, event: Summary['recentErrors'][number]) {
  if (event.event === 'uncaught_js_error') return t('Error de JavaScript')
  if (event.event === 'startup_slow') return t('Arranque lento del audio')
  if (event.event === 'source_preparation_failed' || event.event === 'native_supply_failed')
    return t('Error al preparar el audio')
  if (event.component === 'catalog') {
    const status = event.fields.status ?? event.fields.httpStatus
    return typeof status === 'number'
      ? t('Respuesta HTTP {status} del catálogo', {
          status,
        })
      : t('Incidencia del catálogo')
  }
  if (event.component === 'artwork')
    return t(
      event.event === 'cache_failed' ? 'Error al guardar una portada' : 'Incidencia de portadas',
    )
  if (/^(?:audio|playback|queue|sabr|hls|webpo|evaluator)/.test(event.component))
    return t('Incidencia de reproducción')
  return t('Incidencia de la aplicación')
}

function Action({
  label,
  icon,
  onPress,
  disabled,
  destructive,
}: {
  label: string
  icon: keyof typeof Ionicons.glyphMap
  onPress: () => void
  disabled?: boolean
  destructive?: boolean
}) {
  const color = destructive ? '#b42318' : Colors.primary
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityState={{
        disabled,
      }}
      disabled={disabled}
      onPress={onPress}
      style={GlossyStyles.button}
      className='flex-row items-center gap-3 rounded-full min-h-[48px] px-4 disabled:opacity-40'
    >
      <Ionicons name={icon} size={20} color={color} />
      <Text
        className='flex-1 font-inter-semibold text-[14px]'
        style={{
          color,
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}

export default function ObservabilityScreen() {
  const t = useTranslation()
  const language = useLanguage()
  const [summary, setSummary] = useState<Summary>(emptySummary)
  const [reading, setReading] = useState(true)
  const [received, setReceived] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Message | ''>('')
  const [installationId, setInstallationId] = useState(getDiagnosticsInstallationId)

  const refresh = useCallback(async () => {
    setReading(true)
    try {
      setSummary(await getDiagnosticsSummary())
      setInstallationId(getDiagnosticsInstallationId())
      setReceived(true)
      setNotice((previous) =>
        previous === 'No se pudieron consultar los registros.' ? '' : previous,
      )
    } catch {
      setNotice('No se pudieron consultar los registros.')
    } finally {
      setReading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [
    refresh,
  ])

  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setNotice('')
    try {
      await action()
      await refresh()
    } catch {
      setNotice('No se pudo completar la operación. Inténtalo de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <SafeAreaView
      className='flex-1 bg-background'
      edges={[
        'top',
        'left',
        'right',
        'bottom',
      ]}
    >
      <View className='flex-row items-center gap-3 px-[22px] pt-3 pb-5'>
        <Pressable
          accessibilityRole='button'
          accessibilityLabel={t('Volver')}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          style={GlossyStyles.button}
          className='w-[44px] h-[44px] rounded-full items-center justify-center'
        >
          <Ionicons name='chevron-back' size={22} color={Colors.primary} />
        </Pressable>
        <Text className='flex-1 text-3xl font-inter-extrabold tracking-[-0.8px] text-primary'>
          {t('Diagnósticos')}
        </Text>
        <Pressable
          accessibilityRole='button'
          accessibilityLabel={t('Actualizar registros')}
          disabled={reading || busy}
          onPress={() => void refresh()}
          className='w-[44px] h-[44px] items-center justify-center'
        >
          <Ionicons name='refresh' size={22} color={Colors.primary} />
        </Pressable>
      </View>

      <ScrollView contentContainerClassName='px-[22px] pb-8 gap-6'>
        {!diagnosticsAvailable && (
          <Text className='font-inter-medium text-muted text-[13px]'>
            {t('Actualiza Sori para utilizar los diagnósticos nativos.')}
          </Text>
        )}
        <View className='gap-3 rounded-[18px] bg-surface p-4'>
          <View className='gap-1'>
            <Text className='font-inter-semibold text-primary text-[16px]'>
              {t('Registro de diagnóstico')}
            </Text>
            <Text className='font-inter-regular text-muted text-[12px]'>
              {t(
                'Sori guarda hasta siete días o 12 MB de registros y los elimina al actualizar la app.',
              )}
            </Text>
          </View>
          <Text className='font-inter-regular text-muted text-[12px]'>
            Sori {appVersion ?? '—'} · {Platform.OS === 'ios' ? 'iOS' : 'Android'}{' '}
            {Platform.Version}
            {summary.deviceModel ? ` · ${summary.deviceModel}` : ''}
          </Text>
          {!!installationId && (
            <Text selectable className='font-inter-regular text-muted text-[12px]'>
              {t('ID de instalación · {installationId}', {
                installationId,
              })}
            </Text>
          )}
          <View className='flex-row border-t-hairline border-border pt-3'>
            {[
              {
                label: t('Eventos'),
                value: summary.eventCount.toLocaleString(language),
              },
              {
                label: t('Incidencias'),
                value: summary.errorCount.toLocaleString(language),
              },
              {
                label: t('Espacio'),
                value: `${(summary.bytes / (1024 * 1024)).toLocaleString(language, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })} MB`,
              },
            ].map(({ label, value }) => (
              <View key={label} className='flex-1 gap-1'>
                <Text className='font-inter-bold text-primary text-[18px]'>
                  {received ? value : '—'}
                </Text>
                <Text className='font-inter-regular text-muted text-[12px]'>{label}</Text>
              </View>
            ))}
          </View>
        </View>

        <View className='gap-3'>
          <Action
            label={t('Marcar problema')}
            icon='flag-outline'
            disabled={reading || busy || !diagnosticsAvailable}
            onPress={() =>
              void run(async () => {
                const state = usePlayerStore.getState()
                diagnostic(
                  'app',
                  'problem_marked',
                  {
                    playbackId: state.playbackId,
                    trackId: state.queue[state.trackIndex]?.id,
                    positionMs: state.positionMs,
                    durationMs: state.durationMs,
                    playRequested: state.playRequested,
                    playing: state.isPlaying,
                  },
                  'warn',
                )
                setNotice('Problema marcado en los registros.')
              })
            }
          />
          <Action
            label={t('Compartir diagnóstico')}
            icon='share-outline'
            disabled={reading || busy || !diagnosticsAvailable}
            onPress={() =>
              void run(async () => {
                const Sharing = await import('expo-sharing')
                if (!(await Sharing.isAvailableAsync())) {
                  setNotice('La función de compartir no está disponible.')
                  return
                }
                const uri = await exportDiagnostics()
                await Sharing.shareAsync(uri, {
                  mimeType: 'application/json',
                  UTI: 'public.json',
                  dialogTitle: t('Compartir diagnóstico de Sori'),
                })
              })
            }
          />
          <Text className='font-inter-regular text-muted text-[12px] leading-5 px-1'>
            {t(
              'El informe puede incluir títulos de canciones, términos de búsqueda y el contexto técnico de las incidencias.',
            )}{' '}
            {diagnosticsSyncConfigured()
              ? t(
                  'El diario completo, las incidencias y los resúmenes se envían automáticamente cuando Sori está abierta. Se conservan hasta 14 días.',
                )
              : t('Se guarda en este dispositivo hasta que decidas compartirlo.')}
          </Text>
        </View>

        {reading && (
          <Text accessibilityLiveRegion='polite' className='text-muted font-inter-regular'>
            {t('Consultando registros…')}
          </Text>
        )}
        {busy && <ActivityIndicator color={Colors.muted} />}
        {!!notice && (
          <Text
            accessibilityLiveRegion='polite'
            className='font-inter-medium text-muted text-[13px]'
          >
            {t(notice)}
          </Text>
        )}

        <View className='gap-3'>
          <Text className='font-inter-bold text-primary text-[18px]'>
            {t('Incidencias recientes')}
          </Text>
          {!received ? null : summary.recentErrors.length === 0 ? (
            <Text className='font-inter-regular text-muted text-[13px]'>
              {t('Sin incidencias registradas')}
            </Text>
          ) : (
            summary.recentErrors.map((event) => (
              <View
                key={`${event.sessionId}-${event.sequence}`}
                className='gap-1 border-b-hairline border-border pb-3'
              >
                <Text className='font-inter-medium text-primary text-[13px]' numberOfLines={2}>
                  {incidentLabel(t, event)}
                </Text>
                <Text className='font-inter-regular text-muted text-[12px]'>
                  {new Date(event.timestampMs).toLocaleString(language)}
                </Text>
              </View>
            ))
          )}
          <Action
            label={t('Eliminar registros')}
            icon='trash-outline'
            disabled={reading || busy || !diagnosticsAvailable}
            destructive
            onPress={() =>
              Alert.alert(
                t('¿Eliminar los registros?'),
                diagnosticsSyncConfigured()
                  ? t(
                      'Se borrarán los registros locales. Los que ya se enviaron se conservan hasta 14 días.',
                    )
                  : t('Los diagnósticos guardados se eliminarán de este dispositivo.'),
                [
                  {
                    text: t('Cancelar'),
                    style: 'cancel',
                  },
                  {
                    text: t('Eliminar'),
                    style: 'destructive',
                    onPress: () => void run(clearDiagnostics),
                  },
                ],
              )
            }
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}
