import { expect, mock, test } from 'bun:test'

const registered = mock(() => false)
mock.module('react-native-nitro-modules', () => ({
  NitroModules: {
    hasHybridObject: registered,
  },
}))
const loadContinuedTask = mock(() => ({}))
mock.module('react-native-continued-task', loadContinuedTask)
const app = {
  currentState: 'active',
}
mock.module('react-native', () => ({
  AppState: app,
  Alert: {
    alert: mock(),
  },
  Platform: {
    OS: 'ios',
    Version: '26.0',
  },
}))
mock.module('../src/lib/diagnostics', () => ({
  diagnostic: () => {},
  diagnosticFailure: () => {},
  diagnosticsAvailable: false,
}))
mock.module('../src/lib/i18n', () => ({
  knownMessage: (_, fallback) => fallback,
  translateNow: (text, args) => (args ? JSON.stringify(args) : text),
}))
const { createDownloadTask } = await import('../src/lib/audio/downloadTask')

function setup() {
  const snapshot = {
    records: [
      {
        trackId: 'a',
        status: 'queued',
      },
      {
        trackId: 'b',
        status: 'queued',
      },
    ],
    progress: {},
  }
  let stop
  const task = {
    id: 'new',
    state: 'running',
    updateTitle: mock(),
    setProgress: mock(),
    cancel: mock(),
    complete: mock(),
    addOnStopListener: (fn) => {
      stop = fn
      return {
        remove: mock(),
      }
    },
  }
  const manager = {
    submit: mock(async () => task),
    getKnownTasks: async () => [
      {
        id: 'old',
        identifierPrefix: 'com.pm.sori.downloads',
        state: 'stopped',
      },
      {
        id: 'other',
        identifierPrefix: 'other',
        state: 'finished',
      },
    ],
    forgetTasks: mock(async () => {}),
  }
  const interrupt = mock()
  const controller = createDownloadTask(() => snapshot, interrupt, manager)
  return {
    snapshot,
    task,
    manager,
    controller,
    interrupt,
    stop: () => stop(),
  }
}

test('a single explicit task covers repeated songs and added requests until SQLite confirms completion', async () => {
  const { snapshot, task, manager, controller } = setup()
  await controller.request([
    'a',
    'a',
  ])
  await controller.request([
    'b',
  ])
  expect(manager.submit).toHaveBeenCalledTimes(1)
  expect(manager.forgetTasks).toHaveBeenCalledWith([
    'old',
  ])
  snapshot.records[0].status = 'ready'
  snapshot.progress.b = 0.25
  controller.update()
  expect(task.setProgress).toHaveBeenLastCalledWith(125, 200)
  snapshot.records[1].status = 'waiting'
  controller.update()
  expect(task.complete).not.toHaveBeenCalled()
  snapshot.records[1].status = 'ready'
  controller.update()
  expect(task.updateTitle.mock.calls.at(-1)[0]).toBe('Descarga completa')
  expect(task.complete).toHaveBeenCalledWith(true)
  expect(manager.forgetTasks).toHaveBeenCalledWith([
    'new',
  ])
})

test('expiration interrupts once and late notifications cannot abort a new batch', async () => {
  const { controller, stop, task, interrupt } = setup()
  await controller.request([
    'a',
  ])
  stop()
  stop()
  controller.update()
  expect(interrupt).toHaveBeenCalledTimes(1)
  expect(task.complete).not.toHaveBeenCalled()
})

test('background recovery never submits a new system request and withdrawal cancels a pending request', async () => {
  const { controller, snapshot, manager, task } = setup()
  app.currentState = 'background'
  await controller.request([
    'a',
  ])
  app.currentState = 'active'
  expect(manager.submit).not.toHaveBeenCalled()
  task.state = 'pending'
  await controller.request([
    'a',
  ])
  snapshot.records.shift()
  controller.update()
  expect(task.cancel).toHaveBeenCalledTimes(1)
})

test('refused submission leaves foreground work intact and supports a later retry', async () => {
  const { controller, manager, interrupt, task, snapshot } = setup()
  manager.submit.mockRejectedValueOnce(new Error('unavailable'))
  await controller.request([
    'a',
  ])
  expect(interrupt).not.toHaveBeenCalled()
  await controller.request([
    'a',
  ])
  snapshot.records[0].status = 'failed'
  controller.update()
  expect(task.complete).toHaveBeenCalledWith(false)
})

test('old iOS binaries never evaluate the continued task module before registration', async () => {
  const controller = createDownloadTask(
    () => ({
      records: [],
      progress: {},
    }),
    mock(),
  )
  await controller.request([
    'a',
  ])
  expect(registered).toHaveBeenCalledWith('ContinuedTaskManager')
  expect(loadContinuedTask).not.toHaveBeenCalled()
  controller.dispose()
})

test('offline queue keeps the same activity and resumes progress on reconnect', async () => {
  const { controller, snapshot, task, manager } = setup()
  await controller.request([
    'a',
    'b',
  ])
  snapshot.records[0].status = 'ready'
  snapshot.records[1].status = 'waiting'
  snapshot.offline = true
  controller.update()
  expect(task.updateTitle).toHaveBeenLastCalledWith('Descargando', 'Esperando conexión')
  expect(task.complete).not.toHaveBeenCalled()
  snapshot.offline = false
  snapshot.records[1].status = 'downloading'
  snapshot.progress.b = 0.35
  controller.update()
  expect(task.setProgress).toHaveBeenLastCalledWith(135, 200)
  expect(manager.submit).toHaveBeenCalledTimes(1)
  controller.dispose()
})

test('restored batches retain completed songs and require an explicit action to replace an expired task', async () => {
  const { snapshot, manager, task, interrupt, stop } = setup()
  snapshot.records[0].status = 'ready'
  const recovery = {
    load: () => [
      'a',
      'b',
      'removed',
    ],
    save: mock(),
  }
  const controller = createDownloadTask(() => snapshot, interrupt, manager, recovery)
  expect(recovery.save).toHaveBeenCalledWith([
    'a',
    'b',
  ])
  expect(manager.submit).not.toHaveBeenCalled()
  await controller.request([
    'b',
  ])
  expect(manager.submit.mock.calls[0][0].totalUnitCount).toBe(200)
  expect(task.setProgress).toHaveBeenLastCalledWith(100, 200)
  stop()
  expect(interrupt).toHaveBeenCalledTimes(1)
  expect(recovery.save).toHaveBeenLastCalledWith([
    'a',
    'b',
  ])
  await controller.request([
    'b',
  ])
  expect(manager.submit).toHaveBeenCalledTimes(2)
  snapshot.records[1].status = 'ready'
  controller.update()
  expect(task.complete).toHaveBeenCalledWith(true)
  expect(recovery.save).toHaveBeenLastCalledWith([])
})

test('a single song changes the title even when the subtitle stays the same', async () => {
  const { controller, snapshot, task } = setup()
  await controller.request([
    'a',
  ])
  const subtitle = task.updateTitle.mock.calls.at(-1)[1]
  expect(task.updateTitle).toHaveBeenLastCalledWith('Descargando', subtitle)
  snapshot.records[0].status = 'ready'
  controller.update()
  expect(task.updateTitle).toHaveBeenLastCalledWith('Descarga completa', subtitle)
  expect(task.complete).toHaveBeenCalledWith(true)
})

test('reopening restores external progress without submitting background work and ends at 100%', () => {
  const { snapshot, manager, interrupt } = setup()
  snapshot.records[0].status = 'ready'
  const activity = mock()
  const recovery = {
    load: () => [
      'a',
      'b',
    ],
    save: mock(),
    activity,
  }
  const controller = createDownloadTask(() => snapshot, interrupt, manager, recovery)
  expect(manager.submit).not.toHaveBeenCalled()
  expect(activity.mock.calls[0][0]).toMatchObject({
    ready: 1,
    total: 2,
    progress: 0.5,
    finished: false,
  })
  snapshot.offline = true
  controller.update()
  expect(activity.mock.calls.at(-1)[0].subtitle).toBe('Esperando conexión')
  snapshot.offline = false
  snapshot.progress.b = 0.52
  controller.update()
  expect(activity.mock.calls.at(-1)[0].progress).toBe(0.75)
  snapshot.progress.b = undefined
  controller.update()
  expect(activity.mock.calls.at(-1)[0].progress).toBe(0.75)
  snapshot.records[1].status = 'ready'
  controller.update()
  expect(activity.mock.calls.at(-1)[0]).toMatchObject({
    title: 'Descarga completa',
    progress: 1,
    finished: true,
  })
})

test('a replacement system task takes over the restored indicator only after acceptance', async () => {
  const { snapshot, manager, interrupt } = setup()
  const activity = mock()
  const controller = createDownloadTask(() => snapshot, interrupt, manager, {
    load: () => [
      'a',
      'b',
    ],
    save: mock(),
    activity,
  })
  manager.submit.mockRejectedValueOnce(new Error('unavailable'))
  await controller.request([
    'a',
    'b',
  ])
  expect(activity.mock.calls.at(-1)[0]).not.toBeNull()
  await controller.request([
    'a',
    'b',
  ])
  expect(activity).toHaveBeenLastCalledWith(null)
  controller.dispose()
})

test('stopping a restored indicator interrupts once and leaves the queue intact', () => {
  const { snapshot, manager, interrupt } = setup()
  const activity = mock()
  const controller = createDownloadTask(() => snapshot, interrupt, manager, {
    load: () => [
      'a',
      'b',
    ],
    save: mock(),
    activity,
  })
  controller.stopRecovery()
  controller.stopRecovery()
  controller.update()
  expect(interrupt).toHaveBeenCalledTimes(1)
  expect(activity).toHaveBeenLastCalledWith(null)
  expect(snapshot.records).toHaveLength(2)
})

test('removing queued songs updates the system total even while offline', async () => {
  const { controller, snapshot, task } = setup()
  snapshot.offline = true
  await controller.request([
    'a',
    'b',
  ])
  snapshot.records.pop()
  controller.update()
  expect(task.setProgress).toHaveBeenLastCalledWith(0, 100)
  snapshot.offline = false
  controller.update()
  expect(task.updateTitle).toHaveBeenLastCalledWith(
    'Descargando',
    JSON.stringify({
      count: 1,
    }),
  )
  snapshot.records[0].status = 'ready'
  controller.update()
  expect(task.complete).toHaveBeenCalledWith(true)
})

test('restored activity drops removed progress and dismisses when the queue is emptied', () => {
  const { snapshot, manager, interrupt } = setup()
  snapshot.records[0].status = 'downloading'
  snapshot.progress.a = 0.8
  const activity = mock()
  const save = mock()
  const controller = createDownloadTask(() => snapshot, interrupt, manager, {
    load: () => [
      'a',
      'b',
    ],
    save,
    activity,
  })
  snapshot.records.shift()
  controller.update()
  expect(save).toHaveBeenLastCalledWith([
    'b',
  ])
  expect(activity.mock.calls.at(-1)[0]).toMatchObject({
    total: 1,
    progress: 0,
    finished: false,
  })
  snapshot.records.pop()
  controller.update()
  expect(activity).toHaveBeenLastCalledWith(null)
  expect(save).toHaveBeenLastCalledWith([])
})
