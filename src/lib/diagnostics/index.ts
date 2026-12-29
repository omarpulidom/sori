import { requireOptionalNativeModule } from 'expo'
import { Directory, File, FileMode, Paths } from 'expo-file-system'
import { AppState, Platform } from 'react-native'
import { appVersion, buildVersion } from '@/lib/appVersion'
import {
  type DiagnosticEvent,
  type DiagnosticFields,
  type DiagnosticLevel,
  diagnosticError,
  sanitizeDiagnosticFields,
} from './events'
import { connectStartup, startupOnce } from './startup'
import type { JournalReport } from './uploadRecords'

type Summary = {
  eventCount: number
  errorCount: number
  bytes: number
  recentErrors: DiagnosticEvent[]
  deviceModel?: string
}

type NativeDiagnostics = {
  startupPulse?: () => number
  diagnosticsBuildVersion?: () => string | null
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
const installedBuild = native?.diagnosticsBuildVersion?.() ?? buildVersion
const versionDirectory = `version-${encodeURIComponent(appVersion ?? 'unknown')}+${encodeURIComponent(installedBuild ?? 'unknown')}`
const journalRoot = new Directory(Paths.document, 'sori-diagnostics')
const exportRoot = new Directory(Paths.cache, 'sori-diagnostics-export')
const directory = new Directory(journalRoot, versionDirectory)
const exportDirectory = new Directory(exportRoot, versionDirectory)
const sessionId = `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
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

export function diagnosticsCanUpload() {
  return diagnosticsAvailable && clearsInProgress === 0
}

export function subscribeToDiagnosticsCapture(listener: () => void) {
  captureListeners.add(listener)
  return () => captureListeners.delete(listener)
}

function notifyCaptureChanged() {
  for (const listener of captureListeners) listener()
}

export async function journalFiles() {
  await initializeDiagnostics()
  if (!diagnosticsCanUpload() || !directory.exists) return []
  return directory
    .list()
    .filter(
      (entry): entry is File => entry instanceof File && /^journal-.*\.jsonl$/.test(entry.name),
    )
    .map((file) => ({
      name: file.name,
      size: file.size,
      async read(offset: number, length: number) {
        const handle = file.open(FileMode.ReadOnly)
        try {
          handle.offset = offset
          return await handle.readBytes(length)
        } finally {
          handle.close()
        }
      },
    }))
}

export async function readDiagnosticJournal(metrics: {
  exportMs: number
  parseMs: number
}): Promise<JournalReport | undefined> {
  await initializeDiagnostics()
  if (!native || !diagnosticsCanUpload()) return

  exportDirectory.create({
    idempotent: true,
    intermediates: true,
  })
  const file = new File(exportDirectory, 'sori-sync-snapshot.tmp')
  try {
    const start = performance.now()
    await native.exportDiagnostics(file.uri)
    const text = await file.text()
    metrics.exportMs += performance.now() - start
    if (!diagnosticsCanUpload()) return
    const parse = performance.now()
    const result = JSON.parse(text) as JournalReport
    metrics.parseMs += performance.now() - parse
    return result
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
  if (!diagnosticsAvailable) return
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

if (diagnosticsAvailable) connectStartup(diagnostic, native?.startupPulse?.bind(native))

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

function removeOldDiagnostics(root: Directory, active: Directory, legacyFile: RegExp) {
  try {
    if (!root.exists) return
    for (const entry of root.list()) {
      const obsolete =
        entry instanceof Directory
          ? entry.name.startsWith('version-') && entry.name !== active.name
          : legacyFile.test(entry.name)
      if (obsolete) {
        try {
          entry.delete()
        } catch {
          // A cleanup failure must never interrupt capture in the new directory.
        }
      }
    }
  } catch {
    // Retry cleanup the next time diagnostics initialize.
  }
}

export function initializeDiagnostics() {
  if (!native || !diagnosticsAvailable) return Promise.resolve()
  if (configuration) return configuration
  startupOnce('journal_begin')
  configuration = native
    .configureDiagnostics(directory.uri, sessionId, true)
    .then(() => {
      startupOnce('journal_configured')
      removeOldDiagnostics(journalRoot, directory, /^journal-.*\.jsonl$/)
      removeOldDiagnostics(
        exportRoot,
        exportDirectory,
        /^(sori-diagnostics-.*\.json|sori-sync-snapshot\.tmp)$/,
      )
      startupOnce('journal_pruned')
      initialized = true
      for (const entry of pending.splice(0))
        write(entry.component, entry.event, entry.level, entry.json)
    })
    .catch((error) => {
      configuration = undefined
      throw error
    })
  diagnostic('app', 'session_start', {
    platform: Platform.OS,
    osVersion: String(Platform.Version),
    model:
      'Model' in Platform.constants
        ? String(Platform.constants.Model)
        : 'interfaceIdiom' in Platform.constants
          ? String(Platform.constants.interfaceIdiom)
          : undefined,
    appVersion,
    buildVersion: installedBuild,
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
  return configuration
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
