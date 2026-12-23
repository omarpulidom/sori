import { expect, test } from 'bun:test'
import {
  attestationExpiresAt,
  rememberAttestation,
  SourceResolution,
} from '../src/lib/audio/sourceResolution'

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
