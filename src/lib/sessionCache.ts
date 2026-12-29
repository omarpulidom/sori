// LRU for replaceable references only. Expiration never removes files.
export class SessionCache<T> {
  private entries = new Map<
    string,
    {
      value: T
      expires: number
    }
  >()
  constructor(
    private capacity: number,
    private ttlMs: number,
    private now = Date.now,
  ) {}
  get(key: string) {
    const entry = this.entries.get(key)
    if (!entry) return
    this.entries.delete(key)
    if (entry.expires <= this.now()) return
    this.entries.set(key, entry)
    return entry.value
  }
  set(key: string, value: T) {
    this.entries.delete(key)
    this.entries.set(key, {
      value,
      expires: this.now() + this.ttlMs,
    })
    if (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next()
      if (!oldest.done) this.entries.delete(oldest.value)
    }
  }
  delete(key: string) {
    this.entries.delete(key)
  }
}
