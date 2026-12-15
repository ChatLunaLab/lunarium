type Awaitable<T> = T | Promise<T>

export type PlatformRequestKind = 'friend' | 'guild-invite' | 'guild-member'

export type PlatformRequestAction = 'agent' | 'approve' | 'reject' | 'ignore'

export interface PlatformRequest {
  readonly id: string
  readonly kind: PlatformRequestKind
  readonly platform: string
  readonly selfId: string
  /** Adapter-opaque request handle (Satori `session.messageId`), never sent to the model. */
  readonly handle: string
  readonly userId: string
  readonly username: string
  readonly operatorId: string
  readonly guildId: string
  readonly channelId: string
  readonly comment: string
}

/** Optional short-circuit decision returned by `platform-requests/before-handle` listeners. */
export type PlatformRequestDecision =
  | { readonly action: 'approve' | 'reject'; readonly comment?: string | undefined }
  | { readonly action: 'ignore' }
  | { readonly action: 'agent'; readonly destination?: string | undefined }

declare module 'cordis' {
  interface Events<C = any> {
    /**
     * Serial veto before built-in rules evaluate a platform request. Return a decision to handle or redirect the
     * request immediately; return undefined to fall through to configured rules.
     */
    'platform-requests/before-handle'(request: PlatformRequest): Awaitable<PlatformRequestDecision | void>
    /**
     * Fired once an adapter accepts `handle*Request`. Adapters whose APIs take remarks on a separate call (e.g.
     * SnowLuma `set_friend_remark`) listen here.
     */
    'platform-requests/settled'(request: PlatformRequest, approve: boolean, comment: string): Awaitable<void>
  }
}
