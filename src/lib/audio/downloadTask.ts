import { AppState, Platform } from 'react-native'
import type {
  ContinuedTask,
  ContinuedTaskManager,
  ListenerSubscription,
} from 'react-native-continued-task'
import { NitroModules } from 'react-native-nitro-modules'
import { diagnostic } from '@/lib/diagnostics'
import { translateNow } from '@/lib/i18n'
import type { DownloadRecord } from '@/lib/musicDb/models'

const prefix = 'com.pm.sori.downloads'

function loadManager(): ContinuedTaskManager | undefined {
  if (Platform.OS !== 'ios' || Number.parseInt(String(Platform.Version), 10) < 26) return
  try {
    // Older development clients can still run the foreground queue.
    if (!NitroModules.hasHybridObject('ContinuedTaskManager')) {
      diagnostic('downloads', 'continued_task_missing')
      return
    }
    const { ContinuedTasks } =
      require('react-native-continued-task') as typeof import('react-native-continued-task')
    if (ContinuedTasks.isSupported) {
      diagnostic('downloads', 'continued_task_registered')
      return ContinuedTasks
    }
  } catch {
    diagnostic('downloads', 'continued_task_unavailable')
  }
}

type Snapshot = {
  records: DownloadRecord[]
  progress: Record<string, number | undefined>
  offline?: boolean
}

type Recovery = {
  activity?: (
    state: {
      title: string
      subtitle: string
      ready: number
      total: number
      progress: number
      waiting: boolean
      finished: boolean
    } | null,
  ) => void
  load: () => string[]
  save: (ids: string[]) => void
}

export function createDownloadTask(
  read: () => Snapshot,
  interrupt: () => void,
  manager = loadManager(),
  recovery?: Recovery,
) {
  let ids = new Set<string>()
  let session:
    | {
        task?: ContinuedTask
        stop?: ListenerSubscription
        start?: ListenerSubscription
        units: number
        subtitle: string
      }
    | undefined
  let recovering = false
  let activityKey = ''
  let activityProgress = 0

  function dismissActivity() {
    if (recovering) recovery?.activity?.(null)
    recovering = false
    activityKey = ''
    activityProgress = 0
  }

  const forget = (keys: string[]) => {
    if (keys.length) void manager?.forgetTasks(keys).catch(() => {})
  }
  void manager
    ?.getKnownTasks()
    .then((tasks) => {
      for (const task of tasks) {
        if (task.identifierPrefix !== prefix) continue
        if (
          task.state === 'finished' ||
          task.state === 'stopped' ||
          task.stopReason === 'app-terminated'
        ) {
          diagnostic('downloads', 'continued_task_reconciled', {
            reason: task.stopReason ?? task.state,
          })
          forget([
            task.id,
          ])
        }
      }
    })
    .catch(() => {})

  function close(success: boolean, stopped = false) {
    const previous = session
    session = undefined
    previous?.stop?.remove()
    previous?.start?.remove()
    const task = previous?.task
    if (!task) return
    try {
      if (!stopped) {
        if (task.state === 'pending') task.cancel()
        else task.complete(success)
        diagnostic('downloads', 'continued_task_closed', {
          success,
          count: ids.size,
        })
      }
      forget([
        task.id,
      ])
    } catch {
      diagnostic('downloads', 'continued_task_close_failed')
    }
  }

  function update() {
    if (!ids.size) return
    const { records, progress, offline } = read()
    let remaining = 0
    let ready = 0
    let active = 0
    let fraction = 0
    for (const record of records) {
      if (!ids.has(record.trackId)) continue
      remaining++
      if (record.status === 'ready') ready++
      else if (record.status !== 'failed') {
        active++
        fraction += progress[record.trackId] ?? 0
      }
    }
    const removed = remaining < ids.size
    if (removed) {
      const existing = new Set(records.map((record) => record.trackId))
      for (const id of ids) if (!existing.has(id)) ids.delete(id)
      if (active) recovery?.save(Array.from(ids))
      // Progress from a removed track no longer counts toward this batch.
      activityProgress = 0
      if (session) session.units = 0
    }
    const total = ids.size
    const task = session?.task
    if (total && ((session && task) || recovering) && (active || ready === total)) {
      const units = Math.floor((ready + fraction) * 100)
      const subtitle =
        offline && active
          ? translateNow('Esperando conexión')
          : total === 1
            ? translateNow('{count} canción', {
                count: 1,
              })
            : translateNow('{count} de {total} canciones', {
                count: ready,
                total,
              })
      const title = translateNow(ready === total ? 'Descarga completa' : 'Descargando')
      if (recovering && !task) {
        // Throttle updates to five percent steps per track. Preserve progress
        // when the transfer clears its byte count just before the SQLite commit.
        activityProgress = Math.max(activityProgress, Math.floor(units / 5) * 5)
        const key = `${ready}:${total}:${activityProgress}:${subtitle}`
        if (activityKey !== key) {
          activityKey = key
          recovery?.activity?.({
            title,
            subtitle,
            ready,
            total,
            progress: activityProgress / (total * 100),
            waiting: !!offline && active > 0,
            finished: ready === total,
          })
        }
        if (ready === total) recovering = false
      }
      if (session && task) {
        try {
          if (ready === total || session.subtitle !== subtitle) {
            task.updateTitle(title, subtitle)
            diagnostic('downloads', 'continued_task_progress', {
              ready,
              total,
              offline,
            })
          }
          if (removed || units > session.units || session.subtitle !== subtitle)
            task.setProgress(Math.max(units, session.units), total * 100)
          session.units = Math.max(units, session.units)
          session.subtitle = subtitle
        } catch {
          diagnostic('downloads', 'continued_task_progress_failed')
        }
      }
    }
    if (!active) {
      dismissActivity()
      close(total > 0 && ready === total)
      ids.clear()
      recovery?.save([])
    }
  }

  // A restored queue may run in the foreground. Only a new user action can
  // submit a replacement BGContinuedProcessingTask after iOS ended the old one.
  if (manager && recovery) {
    const records = read().records
    const existing = new Set(records.map((record) => record.trackId))
    ids = new Set(recovery.load().filter((id) => existing.has(id)))
    for (const record of records)
      if (record.status !== 'ready' && record.status !== 'failed') ids.add(record.trackId)
    if (ids.size) {
      recovering = records.some((record) => record.status !== 'ready' && record.status !== 'failed')
      if (recovering) recovery.save(Array.from(ids))
      diagnostic('downloads', 'continued_batch_restored', {
        count: ids.size,
      })
      update()
    }
    if (!recovering) recovery.activity?.(null)
  }

  async function request(requested: string[]) {
    if (!manager || AppState.currentState !== 'active' || !requested.length) return
    for (const id of requested) ids.add(id)
    recovery?.save(Array.from(ids))
    if (session) {
      update()
      return
    }
    const current = {
      units: 0,
      subtitle: '',
    }
    session = current
    try {
      const task = await manager.submit({
        identifierPrefix: prefix,
        title: translateNow('Descargando'),
        subtitle: read().offline
          ? translateNow('Esperando conexión')
          : translateNow(ids.size === 1 ? '{count} canción' : '{count} canciones', {
              count: ids.size,
            }),
        totalUnitCount: ids.size * 100,
        ios: {
          submissionStrategy: 'fail',
        },
      })
      if (session !== current) {
        task.cancel()
        forget([
          task.id,
        ])
        return
      }
      dismissActivity()
      session.task = task
      diagnostic('downloads', 'continued_task_submitted', {
        count: ids.size,
      })
      const stop = (reason: string) => {
        if (session !== current) return
        close(false, true)
        diagnostic('downloads', 'continued_task_interrupted', {
          reason,
          offline: read().offline,
        })
        interrupt()
        update()
      }
      session.stop = task.addOnStopListener((event) => stop(event?.reason ?? 'unknown'))
      session.start = task.addOnStartListener?.(() => {
        if (session === current)
          diagnostic('downloads', 'continued_task_started', {
            count: ids.size,
          })
      })
      if (task.state === 'stopped') stop('stopped')
      else update()
    } catch (error) {
      if (session !== current) return
      close(false)
      const reason =
        error instanceof Error ? /continued-task\/([a-z-]+):/.exec(error.message)?.[1] : undefined
      diagnostic('downloads', 'continued_task_unavailable', {
        reason: reason ?? 'unknown',
      })
      update()
    }
  }

  return {
    request,
    update,
    stopRecovery: () => {
      if (!recovering || session?.task) return
      dismissActivity()
      interrupt()
    },
    foreground: () => {
      if (recovering) {
        activityKey = ''
        update()
      }
    },
    dispose: () => {
      dismissActivity()
      close(false)
    },
  }
}
