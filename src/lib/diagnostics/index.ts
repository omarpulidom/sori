import { requireOptionalNativeModule } from 'expo'
import Constants from 'expo-constants'
import { Directory, File, Paths } from 'expo-file-system'
import { AppState, Platform } from 'react-native'
import { storageMMKV } from '@/lib/mmkv/stores'
import {
  type DiagnosticEvent,
  type DiagnosticFields,
  type DiagnosticLevel,
  diagnosticError,
  sanitizeDiagnosticFields,
} from './events'
import type { JournalReport } from './uploadRecords'

type Summary = {
  eventCount: number
  errorCount: number
  bytes: number
  recentErrors: DiagnosticEvent[]
  deviceModel?: string
}

type NativeDiagnostics = {
  configureDiagnostics: (directory: string, sessionId: string, enabled: boolean) => Promise<void>
  recordDiagnostics: (component: string, event: string, level: string, json: string) => void
  diagnosticsSummary: () => Promise<
    Omit<Summary, 'recentErrors'> & {
      recentErrors: (DiagnosticEvent | string)[]
    }
  >
  exportDiagnostics: (uri: string) => Promise<void>
  clearDiagnostics: () => Promise<void>
}

const native = requireOptionalNativeModule<NativeDiagnostics>('SoriStreaming')
export const diagnosticsAvailable = typeof native?.configureDiagnostics === 'function'
const directory = new Directory(Paths.document, 'sori-diagnostics')
const exportDirectory = new Directory(Paths.cache, 'sori-diagnostics-export')
const sessionId = `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
const preference = 'diagnostics-enabled'
let enabled = storageMMKV.getBoolean(preference) ?? true
let initialized = false
let clearsInProgress = 0
const captureListeners = new Set<() => void>()
let configuration: Promise<void> | undefined
const pending: {
  component: string
  event: string
  level: DiagnosticLevel
  json: string
}[] = []

export function diagnosticsEnabled() {
  return enabled
}

export function diagnosticsCanUpload() {
  return diagnosticsAvailable && enabled && clearsInProgress === 0
}

export function subscribeToDiagnosticsCapture(listener: () => void) {
  captureListeners.add(listener)
  return () => captureListeners.delete(listener)
}

function notifyCaptureChanged() {
  for (const listener of captureListeners) listener()
}

export async function readDiagnosticJournal(): Promise<JournalReport | undefined> {
  await initializeDiagnostics()
  if (!native || !diagnosticsCanUpload()) return

  exportDirectory.create({
    idempotent: true,
    intermediates: true,
  })
  const file = new File(exportDirectory, 'sori-sync-snapshot.tmp')
  try {
    await native.exportDiagnostics(file.uri)
    return diagnosticsCanUpload() ? (JSON.parse(await file.text()) as JournalReport) : undefined
  } finally {
    if (file.exists) file.delete()
  }
}

function write(component: string, event: string, level: DiagnosticLevel, json: string) {
  try {
    native?.recordDiagnostics(component, event, level, json)
  } catch {
    // A diagnostic failure must never interrupt the operation being observed.
  }
}

export function diagnostic(
  component: string,
  event: string,
  fields: DiagnosticFields = {},
  level: DiagnosticLevel = 'info',
) {
  if (!enabled || !diagnosticsAvailable) return
  const json = JSON.stringify(sanitizeDiagnosticFields(fields))
  if (initialized) write(component, event, level, json)
  else if (pending.length < 128)
    pending.push({
      component,
      event,
      level,
      json,
    })
}

export function diagnosticFailure(
  component: string,
  event: string,
  error: unknown,
  fields: DiagnosticFields = {},
  level: DiagnosticLevel = 'error',
) {
  diagnostic(
    component,
    event,
    {
      ...fields,
      ...diagnosticError(error),
    },
    level,
  )
}

function configure() {
  if (!native || !diagnosticsAvailable) return Promise.resolve()
  const requested = enabled
  initialized = false
  const operation = (configuration ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      await native.configureDiagnostics(directory.uri, sessionId, requested)
      initialized = true
      const events = pending.splice(0)
      if (requested && enabled)
        for (const entry of events) write(entry.component, entry.event, entry.level, entry.json)
    })
  const result = operation.catch((error) => {
    if (configuration === result) {
      configuration = undefined
      initialized = false
    }
    throw error
  })
  configuration = result
  return result
}

export function initializeDiagnostics() {
  if (configuration) return configuration
  const result = configure()
  diagnostic('app', 'session_start', {
    platform: Platform.OS,
    osVersion: String(Platform.Version),
    model:
      'Model' in Platform.constants
        ? String(Platform.constants.Model)
        : 'interfaceIdiom' in Platform.constants
          ? String(Platform.constants.interfaceIdiom)
          : undefined,
    appVersion: Constants.expoConfig?.version,
    buildVersion:
      Platform.OS === 'ios'
        ? Constants.platform?.ios?.buildNumber
        : String(Constants.expoConfig?.android?.versionCode ?? ''),
    appState: AppState.currentState,
    freeDiskBytes: (() => {
      try {
        return Paths.availableDiskSpace
      } catch {
        return undefined
      }
    })(),
    development: __DEV__,
  })
  return result
}

export async function setDiagnosticsEnabled(value: boolean) {
  const previous = enabled
  enabled = value
  if (!value) pending.length = 0
  notifyCaptureChanged()
  try {
    await configure()
    storageMMKV.set(preference, value)
  } catch (error) {
    enabled = previous
    notifyCaptureChanged()
    await configure().catch(() => undefined)
    throw error
  }
  if (value)
    diagnostic('app', 'capture_enabled', {
      appState: AppState.currentState,
    })
}

export async function getDiagnosticsSummary(): Promise<Summary> {
  await initializeDiagnostics()
  if (!diagnosticsAvailable || !native)
    return {
      eventCount: 0,
      errorCount: 0,
      bytes: 0,
      recentErrors: [],
    }
  const summary = await native.diagnosticsSummary()
  return {
    ...summary,
    recentErrors: summary.recentErrors.map((event) =>
      typeof event === 'string' ? (JSON.parse(event) as DiagnosticEvent) : event,
    ),
  }
}

export async function exportDiagnostics() {
  await initializeDiagnostics()
  if (!diagnosticsAvailable || !native) throw new Error('Se necesita actualizar la aplicación')
  exportDirectory.create({
    idempotent: true,
    intermediates: true,
  })
  // Keep the latest report in cache until the next export, including when the
  // receiving application reads its shared file after the share sheet closes.
  for (const entry of exportDirectory.list()) {
    if (entry instanceof File && entry.name.startsWith('sori-diagnostics-')) {
      try {
        entry.delete()
      } catch {
        /* Cache cleanup is best effort. */
      }
    }
  }
  const file = new File(exportDirectory, `sori-diagnostics-${Date.now()}.json`)
  await native.exportDiagnostics(file.uri)
  diagnostic('app', 'diagnostics_exported', {
    bytes: file.size,
  })
  return file.uri
}

export async function clearDiagnostics() {
  clearsInProgress += 1
  notifyCaptureChanged()
  try {
    await initializeDiagnostics()
    await native?.clearDiagnostics()
  } finally {
    clearsInProgress -= 1
    notifyCaptureChanged()
  }
}
