import { Paths } from 'expo-file-system'
import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { Colors } from '@/components/colors'
import {
  PreferenceGroup,
  PreferenceRow,
  PreferenceScreen,
} from '@/components/Elements/Preferences/PreferenceControls'
import { useTrackDownloads } from '@/store/trackDownloads'

export default function DownloadPreferences() {
  const records = useTrackDownloads((state) => state.records)
  const ready = useTrackDownloads((state) => state.readyRecords)
  const [capacity, setCapacity] = useState(0)
  const files = new Map<string, number>()
  const unknownFiles = new Set<string>()
  let missingFileNames = false
  for (const { fileName, byteSize } of ready) {
    if (!fileName) missingFileNames = true
    else if (!byteSize) unknownFiles.add(fileName)
    else files.set(fileName, byteSize)
  }
  const partial = missingFileNames || Array.from(unknownFiles).some((name) => !files.has(name))
  const bytes = Array.from(files.values()).reduce((total, size) => total + size, 0)
  const count = ready.length
  const active = records.filter(({ status }) => status === 'downloading').length
  const pending = records.filter(({ status }) => status === 'queued' || status === 'waiting').length
  const failed = records.filter(({ status }) => status === 'failed').length
  const gigabytes = bytes >= 1e9
  const amount = Math.round((bytes / (gigabytes ? 1e9 : 1e6)) * 10) / 10
  const size = `${amount.toLocaleString('es')} ${gigabytes ? 'GB' : 'MB'}`

  useEffect(() => {
    try {
      setCapacity(Paths.totalDiskSpace)
    } catch {
      // The file totals remain available when the device does not report capacity.
    }
  }, [])

  return (
    <PreferenceScreen title={'Descargas y almacenamiento'}>
      <View className='gap-2 rounded-[18px] border border-border bg-elevated p-4'>
        <Text className='font-inter-semibold text-[15px] text-primary'>{'Audio descargado'}</Text>
        <Text className='font-inter-bold text-[24px] text-primary'>
          {count === 0
            ? 'Sin descargas'
            : partial
              ? bytes > 0
                ? `${size} · total parcial`
                : 'Calculando espacio'
              : size}
        </Text>
        {count > 0 && (
          <Text className='font-inter-regular text-[13px] text-muted'>
            {count === 1 ? '1 canción sin conexión' : `${count} canciones sin conexión`}
          </Text>
        )}
        {capacity > 0 && bytes > 0 && (
          <>
            <View
              className='h-2 overflow-hidden rounded-full bg-selected'
              importantForAccessibility='no'
            >
              <View
                className='h-2 min-w-[2px] rounded-full'
                style={{
                  backgroundColor: Colors.primary,
                  width: `${Math.min(100, (bytes * 100) / capacity)}%`,
                }}
              />
            </View>
            <Text className='font-inter-regular text-[12px] text-muted'>
              {'Proporción de la capacidad del dispositivo'}
            </Text>
          </>
        )}
      </View>
      <PreferenceGroup>
        {active > 0 && (
          <PreferenceRow label={'En curso'} value={active.toLocaleString('es')} divider />
        )}
        {pending > 0 && (
          <PreferenceRow label={'Pendientes'} value={pending.toLocaleString('es')} divider />
        )}
        {failed > 0 && (
          <PreferenceRow label={'Para reintentar'} value={failed.toLocaleString('es')} divider />
        )}
        <PreferenceRow
          label={'Ver descargas'}
          icon='download-outline'
          onPress={() =>
            router.dismissTo({
              pathname: '/library',
              params: {
                section: 'downloads',
              },
            })
          }
        />
      </PreferenceGroup>
    </PreferenceScreen>
  )
}
