import { Link, Stack } from 'expo-router'

import { Text } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useTranslation } from '@/lib/i18n'

export default function NotFoundScreen() {
  const t = useTranslation()
  return (
    <SafeAreaView className={styles.container}>
      <Stack.Screen
        options={{
          title: 'Sori',
        }}
      />
      <Text className={styles.title}>{t('No pudimos encontrar esta pantalla.')}</Text>
      <Link href='/' className={styles.link}>
        <Text className={styles.linkText}>{t('Ir a Inicio')}</Text>
      </Link>
    </SafeAreaView>
  )
}

const styles = {
  container: `flex flex-1 bg-background`,
  title: `text-xl font-inter-bold text-primary`,
  link: `mt-4 pt-4`,
  linkText: `text-primary font-inter-medium`,
}
