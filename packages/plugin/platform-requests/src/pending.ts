import { randomBytes } from 'node:crypto'
import type { PlatformRequest } from './types'

/** An adapter's handle dies with its process, so a pending request is only worth keeping while the process lives. */
const MAX_PENDING = 256

/** Pending requests by id; the oldest is dropped once the table is full. */
export class PendingRequests {
  private readonly requests = new Map<string, PlatformRequest>()

  add(request: Omit<PlatformRequest, 'id'>): PlatformRequest {
    const stored: PlatformRequest = { ...request, id: randomBytes(6).toString('base64url') }
    if (this.requests.size >= MAX_PENDING) this.requests.delete(this.requests.keys().next().value!)
    this.requests.set(stored.id, stored)
    return stored
  }

  get(id: string): PlatformRequest | undefined {
    return this.requests.get(id)
  }

  list(): readonly PlatformRequest[] {
    return [...this.requests.values()].reverse()
  }

  /** Claiming takes the request out, so whoever claims it owns it and a later claim finds nothing. */
  claim(id: string): void {
    this.requests.delete(id)
  }

  clear(): void {
    this.requests.clear()
  }
}
