import { Ionicons } from '@expo/vector-icons'
import Constants from 'expo-constants'
import { router } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Colors } from '@/components/colors'
import { GlossyStyles } from '@/components/glossyStyles'
import {
  clearDiagnostics,
  diagnostic,
  diagnosticsAvailable,
  diagnosticsEnabled,
  exportDiagnostics,
  getDiagnosticsSummary,
  setDiagnosticsEnabled,
} from '@/lib/diagnostics'
import { diagnosticsSyncConfigured, getDiagnosticsInstallationId } from '@/lib/diagnostics/sync'
import { usePlayerStore } from '@/store/player'

const emptySummary = {
  eventCount: 0,
  errorCount: 0,
  bytes: 0,
  recentErrors: [],
}
type Summary = Awaited<ReturnType<typeof getDiagnosticsSummary>>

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
  const [enabled, setEnabled] = useState(diagnosticsEnabled)
  const [summary, setSummary] = useState<Summary>(emptySummary)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [installationId, setInstallationId] = useState(getDiagnosticsInstallationId)

  const refresh = useCallback(async () => {
    try {
      setSummary(await getDiagnosticsSummary())
      setInstallationId(getDiagnosticsInstallationId())
    } catch {
      setNotice('No se pudieron consultar los registros.')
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
          accessibilityLabel='Volver'
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          style={GlossyStyles.button}
          className='w-[44px] h-[44px] rounded-full items-center justify-center'
        >
          <Ionicons name='chevron-back' size={22} color={Colors.primary} />
        </Pressable>
        <Text className='flex-1 text-3xl font-inter-extrabold tracking-[-0.8px] text-primary'>
          Diagnósticos
        </Text>
        <Pressable
          accessibilityRole='button'
          accessibilityLabel='Actualizar registros'
          disabled={busy}
          onPress={() => void refresh()}
          className='w-[44px] h-[44px] items-center justify-center'
        >
          <Ionicons name='refresh' size={22} color={Colors.primary} />
        </Pressable>
      </View>

      <ScrollView contentContainerClassName='px-[22px] pb-8 gap-6'>
        {!diagnosticsAvailable && (
          <Text className='font-inter-medium text-muted text-[13px]'>
            Actualiza Sori para utilizar los diagnósticos nativos.
          </Text>
        )}
        <View className='gap-3 rounded-[18px] bg-surface p-4'>
          <View className='flex-row items-center gap-4'>
            <View className='flex-1 gap-1'>
              <Text className='font-inter-semibold text-primary text-[16px]'>
                Registro de diagnóstico
              </Text>
              <Text className='font-inter-regular text-muted text-[12px]'>
                Se conserva en este dispositivo hasta siete días o 12 MB.
              </Text>
            </View>
            <Switch
              accessibilityLabel='Registro de diagnóstico'
              disabled={busy || !diagnosticsAvailable}
              value={enabled}
              trackColor={{
                true: Colors.primary,
                false: Colors.border,
              }}
              onValueChange={(value) =>
                void run(async () => {
                  await setDiagnosticsEnabled(value)
                  setEnabled(value)
                })
              }
            />
          </View>
          <Text className='font-inter-regular text-muted text-[12px]'>
            Sori {Constants.expoConfig?.version ?? '—'} ·{' '}
            {Platform.OS === 'ios' ? 'iOS' : 'Android'} {Platform.Version}
            {summary.deviceModel ? ` · ${summary.deviceModel}` : ''}
          </Text>
          {!!installationId && (
            <Text selectable className='font-inter-regular text-muted text-[12px]'>
              ID de instalación · {installationId}
            </Text>
          )}
          <View className='flex-row border-t-hairline border-border pt-3'>
            {[
              {
                label: 'Eventos',
                value: summary.eventCount.toLocaleString('es-MX'),
              },
              {
                label: 'Incidencias',
                value: summary.errorCount.toLocaleString('es-MX'),
              },
              {
                label: 'Espacio',
                value: `${(summary.bytes / (1024 * 1024)).toFixed(2)} MB`,
              },
            ].map(({ label, value }) => (
              <View key={label} className='flex-1 gap-1'>
                <Text className='font-inter-bold text-primary text-[18px]'>{value}</Text>
                <Text className='font-inter-regular text-muted text-[12px]'>{label}</Text>
              </View>
            ))}
          </View>
        </View>

        <View className='gap-3'>
          <Action
            label='Marcar problema'
            icon='flag-outline'
            disabled={busy || !enabled || !diagnosticsAvailable}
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
            label='Compartir diagnóstico'
            icon='share-outline'
            disabled={busy || !diagnosticsAvailable}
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
                  dialogTitle: 'Compartir diagnóstico de Sori',
                })
              })
            }
          />
          <Text className='font-inter-regular text-muted text-[12px] leading-5 px-1'>
            El informe puede incluir títulos de canciones, términos de búsqueda y el contexto
            técnico de las incidencias.{' '}
            {diagnosticsSyncConfigured()
              ? 'El diario completo, las incidencias y los resúmenes se envían automáticamente cuando Sori está abierta y el registro está activo. Se conservan hasta 14 días.'
              : 'Se guarda en este dispositivo hasta que decidas compartirlo.'}
          </Text>
        </View>

        {busy && <ActivityIndicator color={Colors.muted} />}
        {!!notice && (
          <Text
            accessibilityLiveRegion='polite'
            className='font-inter-medium text-muted text-[13px]'
          >
            {notice}
          </Text>
        )}

        <View className='gap-3'>
          <Text className='font-inter-bold text-primary text-[18px]'>Incidencias recientes</Text>
          {summary.recentErrors.length === 0 ? (
            <Text className='font-inter-regular text-muted text-[13px]'>
              Sin incidencias registradas
            </Text>
          ) : (
            summary.recentErrors.map((event) => (
              <View
                key={`${event.sessionId}-${event.sequence}`}
                className='gap-1 border-b-hairline border-border pb-3'
              >
                <Text className='font-inter-medium text-primary text-[13px]' numberOfLines={2}>
                  {event.component} · {event.event}
                </Text>
                <Text className='font-inter-regular text-muted text-[12px]'>
                  {new Date(event.timestampMs).toLocaleString('es-MX')}
                </Text>
              </View>
            ))
          )}
          <Action
            label='Eliminar registros'
            icon='trash-outline'
            disabled={busy || !diagnosticsAvailable}
            destructive
            onPress={() =>
              Alert.alert(
                '¿Eliminar los registros?',
                'Los diagnósticos guardados se eliminarán de este dispositivo.',
                [
                  {
                    text: 'Cancelar',
                    style: 'cancel',
                  },
                  {
                    text: 'Eliminar',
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
