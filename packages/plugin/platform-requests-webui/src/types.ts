import type {
  DestinationOption,
  PlatformRequest,
  RequestRule,
  SavedRequestRule,
  SettleResult
} from 'chatluna-plugin-platform-requests'

export interface RequestBotOptionView {
  readonly key: string
  readonly platform: string
  readonly selfId: string
  readonly name: string
  readonly avatar?: string | undefined
  readonly online: boolean
}

export interface PlatformRequestsSnapshot {
  readonly canView: boolean
  readonly canManage: boolean
  readonly hasDatabase: boolean
  readonly pending: readonly PlatformRequest[]
  readonly rules: readonly SavedRequestRule[]
  readonly bots: readonly RequestBotOptionView[]
}

declare module '@chatluna/ui-client/client' {
  interface States {
    'platform-requests.state': PlatformRequestsSnapshot
  }

  interface Actions {
    'platform-requests.handle'(input: {
      requestId: string
      approve: boolean
      comment?: string | undefined
    }): SettleResult
    'platform-requests.rule.save'(input: RequestRule & { id?: string | undefined }): SavedRequestRule
    'platform-requests.rule.delete'(input: { id: string }): { ok: boolean }
    'platform-requests.destinations'(input: { bot?: string | undefined }): { options: readonly DestinationOption[] }
  }
}
