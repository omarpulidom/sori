import { expect, test } from 'bun:test'
import { createSabrPoll } from '../src/lib/audio/sabrPoll'

test('only the matching native transfer wakes a pending snapshot poll', async () => {
  const controller = new AbortController()
  const poll = createSabrPoll(controller.signal, 'active')
  let resumed = false
  const pending = poll.wait().then(() => {
    resumed = true
  })
  poll.notify({
    jobId: 'previous',
  })
  await Bun.sleep(1)
  expect(resumed).toBe(false)
  poll.notify({
    jobId: 'active',
  })
  await Bun.sleep(1)
  expect(resumed).toBe(true)
  await pending
})

test('a buffer published during a read wakes the next wait exactly once', async () => {
  const controller = new AbortController()
  const poll = createSabrPoll(controller.signal, 'active')
  poll.notify({
    jobId: 'active',
  })
  poll.notify({
    jobId: 'active',
  })
  await poll.wait()
  const pending = poll.wait()
  controller.abort()
  await expect(pending).rejects.toThrow()
}, 150)

test('polling continues without an event and stops after cancellation', async () => {
  const controller = new AbortController()
  const poll = createSabrPoll(controller.signal, 'active')
  await poll.wait()
  controller.abort()
  poll.notify({
    jobId: 'active',
  })
  await expect(poll.wait()).rejects.toThrow()
})
