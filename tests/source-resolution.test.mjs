import { expect, test } from 'bun:test'
import {
  attestationExpiresAt,
  isPrefetchRequest,
  onSourcePriorityChanged,
  rememberAttestation,
  SourceResolution,
} from '../src/lib/audio/sourceResolution'
import { takeNextWebPoJob } from '../src/lib/audio/webPoQueue'

test('source descriptor work is shared, cancellable independently, and expires', async () => {
  const coordinator = new SourceResolution()
  const first = new AbortController()
  const second = new AbortController()
  let complete
  let count = 0
  let underlying
  const create = (signal) => {
    underlying = signal
    count++
    return new Promise((resolve) => {
      complete = resolve
    })
  }
  const a = coordinator.get('provider', first.signal, create)
  const b = coordinator.get('provider', second.signal, create)
  await Promise.resolve()
  expect(count).toBe(1)
  first.abort()
  await expect(a).rejects.toThrow('cancelada')
  expect(underlying.aborted).toBe(false)
  complete({
    value: 7,
    expiresAt: Date.now() + 1000,
  })
  expect(await b).toBe(7)
  expect(await coordinator.get('provider', second.signal, create)).toBe(7)
  expect(count).toBe(1)
  coordinator.invalidate('provider')
  const fresh = coordinator.get('provider', second.signal, async () => ({
    value: 8,
    expiresAt: Date.now() - 1,
  }))
  expect(await fresh).toBe(8)
  expect(
    await coordinator.get('provider', second.signal, async () => ({
      value: 9,
      expiresAt: 0,
    })),
  ).toBe(9)
})

test('last consumer or generation invalidation cancels pending source work', async () => {
  const coordinator = new SourceResolution()
  const consumer = new AbortController()
  let jobSignal
  const pending = (signal) => {
    jobSignal = signal
    return new Promise(() => {})
  }
  const a = coordinator.get('a', consumer.signal, pending)
  await Promise.resolve()
  consumer.abort()
  await expect(a).rejects.toThrow('cancelada')
  expect(jobSignal.aborted).toBe(true)
  const b = coordinator.get('b', new AbortController().signal, pending)
  await Promise.resolve()
  coordinator.invalidate()
  await expect(b).rejects.toThrow('cancelada')
  expect(jobSignal.aborted).toBe(true)
})

test('Play and Download pass queued prefetches and can take the active prefetch slot', () => {
  const active = {
    id: 'active prefetch',
    isPrefetch: () => true,
  }
  const prefetch = {
    id: 'queued prefetch',
    isPrefetch: () => true,
  }
  const play = {
    id: 'play',
    isPrefetch: () => false,
  }
  const download = {
    id: 'download',
    isPrefetch: () => false,
  }
  const pending = [
    prefetch,
    download,
    play,
  ]
  expect(takeNextWebPoJob(pending, active)).toBe(download)
  expect(takeNextWebPoJob(pending, download)).toBeUndefined()
  expect(takeNextWebPoJob(pending)).toBe(play)
  expect(takeNextWebPoJob(pending, active)).toBeUndefined()
  expect(takeNextWebPoJob(pending)).toBe(prefetch)
})

test('an explicit consumer raises shared prefetch priority through descriptor and WebPO work', async () => {
  const descriptors = new SourceResolution()
  const credentials = new SourceResolution()
  const consumer = new AbortController()
  const changes = []
  let calls = 0
  let credentialSignal
  let complete
  const resolveDescriptor = async (descriptorSignal) => {
    const value = await credentials.get(
      'provider',
      descriptorSignal,
      (signal) => {
        calls++
        credentialSignal = signal
        onSourcePriorityChanged(signal, () => changes.push(isPrefetchRequest(signal)))
        return new Promise((resolve) => {
          complete = resolve
        })
      },
      undefined,
      'prefetch',
    )
    return {
      value,
      expiresAt: Date.now() + 1000,
    }
  }
  const prefetch = descriptors.get(
    'track',
    new AbortController().signal,
    resolveDescriptor,
    undefined,
    'prefetch',
  )
  await Promise.resolve()
  await Promise.resolve()
  const active = {
    isPrefetch: () => isPrefetchRequest(credentialSignal),
  }
  const queued = {
    isPrefetch: () => false,
  }
  const download = descriptors.get(
    'track',
    consumer.signal,
    resolveDescriptor,
    undefined,
    'download',
  )
  expect(calls).toBe(1)
  expect(changes).toEqual([
    false,
  ])
  expect(
    takeNextWebPoJob(
      [
        queued,
      ],
      active,
    ),
  ).toBeUndefined()
  consumer.abort()
  await expect(download).rejects.toThrow('cancelada')
  expect(changes).toEqual([
    false,
    true,
  ])
  expect(
    takeNextWebPoJob(
      [
        queued,
      ],
      active,
    ),
  ).toBe(queued)
  expect(credentialSignal.aborted).toBe(false)
  complete({
    value: 7,
    expiresAt: Date.now() + 1000,
  })
  expect(await prefetch).toBe(7)
})

test('attestation validity is bound to the issued token and renews conservatively', () => {
  const now = Date.now()
  const token = Uint8Array.of(1, 2)
  const other = Uint8Array.of(1, 2)
  const expiry = rememberAttestation(token, 60)
  expect(expiry).toBeGreaterThanOrEqual(now + 30_000)
  expect(attestationExpiresAt(token)).toBe(expiry)
  expect(attestationExpiresAt(other)).toBeUndefined()
  expect(rememberAttestation(other, 6000)).toBeLessThanOrEqual(Date.now() + 300_000)
  expect(rememberAttestation(other, undefined)).toBeLessThanOrEqual(Date.now())
})
