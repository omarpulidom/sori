// Keep the source indices only for the synchronous store → SQLite write.
// Track IDs alone cannot distinguish moving or deleting one of two copies.
const edits = new WeakMap<
  string[],
  {
    from: number
    to?: number
  }
>()

export function editTrackOrder(ids: string[], from: number, to?: number) {
  const result = ids.slice()
  const [id] = result.splice(from, 1)
  if (to !== undefined) result.splice(to, 0, id)
  edits.set(result, {
    from,
    to,
  })
  return result
}

export function occurrenceOrder(ids: string[], previousLength: number) {
  const edit = edits.get(ids)
  if (!edit) return
  const order = Array.from(
    {
      length: previousLength,
    },
    (_, index) => index,
  )
  const [index] = order.splice(edit.from, 1)
  if (edit.to !== undefined) order.splice(edit.to, 0, index)
  return order
}
