import type { DiagnosticFields } from '@/lib/diagnostics/events'
import { queueOrder, queuePosition, type usePlayerStore } from '@/store/player'

type QueueState = ReturnType<typeof usePlayerStore.getState>

export function describeQueue(
  state: Pick<
    QueueState,
    'queue' | 'queueOccurrenceIds' | 'shuffleOrder' | 'repeatMode' | 'trackIndex'
  >,
): DiagnosticFields {
  const order = queueOrder(state)
  const index = queuePosition(state)
  const [first, second, third] = index < 0 ? [] : order.slice(index + 1, index + 4)
  return {
    occurrenceId: state.queueOccurrenceIds[state.trackIndex],
    mediaTitle: state.queue[state.trackIndex]?.title,
    queueCount: order.length,
    queueIndex: index,
    pendingCount: index < 0 ? 0 : order.length - index - 1,
    shuffle: state.shuffleOrder !== null,
    repeatMode: state.repeatMode,
    nextOccurrenceId: state.queueOccurrenceIds[first],
    secondOccurrenceId: state.queueOccurrenceIds[second],
    thirdOccurrenceId: state.queueOccurrenceIds[third],
    mediaTitle1: state.queue[first]?.title,
    mediaTitle2: state.queue[second]?.title,
    mediaTitle3: state.queue[third]?.title,
  }
}

let displayedQueue: DiagnosticFields | undefined

export function setDisplayedQueue(fields: DiagnosticFields) {
  displayedQueue = fields
  return () => {
    if (displayedQueue === fields) displayedQueue = undefined
  }
}

export function getDisplayedQueue() {
  return displayedQueue
}
