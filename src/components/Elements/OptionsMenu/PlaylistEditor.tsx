import { Ionicons } from '@expo/vector-icons'
import { useState } from 'react'
import {
  Keyboard,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import type { PlaylistDetails } from '@/lib/musicDb/models'
import {
  pickPlaylistArtwork,
  playlistArtwork,
  removePlaylistArtwork,
  savePlaylistArtwork,
} from '@/lib/playlistArtwork'
import { MenuAction, MenuDivider } from './OptionsMenu'

export function PlaylistEditor({
  initial,
  onSave,
  onBack,
}: {
  initial?: PlaylistDetails
  onSave: (details: PlaylistDetails) => void
  onBack?: () => void
}) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [artworkUri, setArtworkUri] = useState(initial?.artworkUri)
  const [draftUri, setDraftUri] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { height } = useWindowDimensions()
  const artwork = draftUri
    ? {
        uri: draftUri,
      }
    : playlistArtwork(artworkUri)
  async function pickArtwork() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const uri = await pickPlaylistArtwork()
      if (uri) setDraftUri(uri)
    } catch {
      setError('No se pudo abrir la galería.')
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (busy || !title.trim()) return
    setBusy(true)
    setError('')
    let newArtwork: string | undefined
    try {
      if (draftUri) newArtwork = await savePlaylistArtwork(draftUri)
      const nextArtwork = newArtwork ?? artworkUri
      onSave({
        title: title.trim(),
        description: description.trim() || undefined,
        artworkUri: nextArtwork,
      })
      if (nextArtwork !== initial?.artworkUri) {
        try {
          removePlaylistArtwork(initial?.artworkUri)
        } catch {
          // The new cover has already been saved.
        }
      }
    } catch (cause) {
      if (newArtwork) {
        try {
          removePlaylistArtwork(newArtwork)
        } catch {
          // Leave the stored playlist intact if cleanup fails.
        }
      }
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar la playlist.')
      return
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScrollView
      style={{
        maxHeight: height * 0.65,
      }}
      keyboardShouldPersistTaps='handled'
      automaticallyAdjustKeyboardInsets
      keyboardDismissMode='on-drag'
    >
      {onBack ? (
        <MenuAction
          icon='chevron-back'
          label={initial ? 'Editar playlist' : 'Nueva playlist'}
          onPress={onBack}
          disabled={busy}
        />
      ) : (
        <Text className='px-[12px] pt-[12px] pb-[8px] font-inter-semibold text-[17px] text-primary'>
          {initial ? 'Editar playlist' : 'Nueva playlist'}
        </Text>
      )}
      <MenuDivider />
      <View className='items-center py-[12px] gap-[6px]'>
        <Pressable
          accessibilityRole='button'
          accessibilityLabel='Cambiar portada'
          disabled={busy}
          onPress={() => void pickArtwork()}
          className='w-[96px] h-[96px] rounded-[10px] bg-selected overflow-hidden items-center justify-center'
        >
          {artwork ? (
            <Artwork source={artwork} size={96} className='w-full h-full' />
          ) : (
            <Ionicons name='image-outline' size={34} color={Colors.muted} />
          )}
        </Pressable>
        <Pressable onPress={() => void pickArtwork()} disabled={busy} accessibilityRole='button'>
          <Text className='font-inter-medium text-[13px] text-primary'>Cambiar portada</Text>
        </Pressable>
        {artwork && (
          <Pressable
            accessibilityRole='button'
            disabled={busy}
            onPress={() => {
              setDraftUri(undefined)
              setArtworkUri(undefined)
            }}
          >
            <Text className='font-inter-regular text-[12px] text-muted'>Quitar portada</Text>
          </Pressable>
        )}
      </View>
      <TextInput
        accessibilityLabel='Nombre de la playlist'
        className='mx-[12px] my-[6px] rounded-[10px] border border-border px-[10px] py-[8px] font-inter-regular text-[14px] text-primary'
        value={title}
        onChangeText={setTitle}
        placeholder='Nombre de la playlist'
        placeholderTextColor={Colors.muted}
        maxLength={100}
        returnKeyType='done'
        onSubmitEditing={Keyboard.dismiss}
        editable={!busy}
      />
      <TextInput
        accessibilityLabel='Descripción de la playlist'
        className='mx-[12px] my-[6px] min-h-[64px] rounded-[10px] border border-border px-[10px] py-[8px] font-inter-regular text-[14px] text-primary'
        value={description}
        onChangeText={setDescription}
        placeholder='Descripción (opcional)'
        placeholderTextColor={Colors.muted}
        multiline
        textAlignVertical='top'
        maxLength={500}
        editable={!busy}
      />
      {error && (
        <Text className='px-[12px] py-[6px] text-[13px] text-primary' accessibilityRole='alert'>
          {error}
        </Text>
      )}
      <MenuAction
        icon='checkmark'
        label={busy ? 'Guardando…' : 'Guardar'}
        disabled={busy || !title.trim()}
        onPress={() => void save()}
      />
    </ScrollView>
  )
}
