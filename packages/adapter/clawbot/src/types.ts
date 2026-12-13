/**
 * The iLink wire shapes. The API is undocumented; paths, headers and field names were read off
 * shipping clients, so this file is the only place that names them.
 */

export const ItemType = {
  Text: 1,
  Image: 2,
  Voice: 3,
  File: 4,
  Video: 5
} as const

/** `getuploadurl` numbers media types on its own scale, which does not match `ItemType`. */
export const MediaType = {
  Image: 1,
  Video: 2,
  File: 3,
  Voice: 4
} as const

export const MessageKind = {
  None: 0,
  User: 1,
  Bot: 2
} as const

export const MessageState = {
  New: 0,
  /** Still being generated; reading it now would give half a message. */
  Generating: 1,
  Finish: 2
} as const

export const Errcode = {
  Ok: 0,
  /** The bot token is dead and retrying cannot help: the phone must scan again. */
  SessionExpired: -14
} as const

export interface BaseInfo {
  channel_version: string
  bot_agent: string
}

/** A media reference: a complete URL, or a param for the CDN plus the key it was sealed with. */
export interface CDNMedia {
  encrypt_query_param?: string
  aes_key?: string
  encrypt_type?: number
  full_url?: string
}

export interface TextItem {
  text?: string
}

export interface ImageItem {
  media?: CDNMedia
  thumb_media?: CDNMedia
  /** 32 hex characters; this copy wins over the one inside `media`. */
  aeskey?: string
  mid_size?: number
}

export interface VoiceItem {
  media?: CDNMedia
  encode_type?: number
  /** ClawBot's own transcript, which is what a text model can use. */
  text?: string
}

export interface FileItem {
  media?: CDNMedia
  file_name?: string
  md5?: string
  /** Plaintext length, as a decimal string. */
  len?: string
}

export interface VideoItem {
  media?: CDNMedia
  video_size?: number
  thumb_media?: CDNMedia
}

export interface RefMessage {
  svr_id?: string
  /** The quoted message's summary. */
  title?: string
  message_item?: MessageItem
}

export interface MessageItem {
  type?: number
  msg_id?: string
  create_time_ms?: number
  text_item?: TextItem
  image_item?: ImageItem
  voice_item?: VoiceItem
  file_item?: FileItem
  video_item?: VideoItem
  ref_msg?: RefMessage
}

export interface ClawBotMessage {
  seq?: number
  /**
   * A uint64 sent as a JSON number, which `JSON.parse` rounds. Ids come from the fields that
   * survive instead: see `idOf`.
   */
  message_id?: number
  from_user_id?: string
  to_user_id?: string
  client_id?: string
  create_time_ms?: number
  group_id?: string
  message_type?: number
  message_state?: number
  item_list?: MessageItem[]
  /** The channel accepts a reply only while it carries the newest one of these. */
  context_token?: string
}

/** Every response carries a code, and both `ret` and `errcode` appear in the wild. */
export interface Response {
  ret?: number
  errcode?: number
  errmsg?: string
  err_msg?: string
}

export interface UpdatesResponse extends Response {
  msgs?: ClawBotMessage[]
  get_updates_buf?: string
  longpolling_timeout_ms?: number
}

/** One `sendmessage` takes exactly one item. */
export interface OutboundMessage {
  from_user_id: string
  to_user_id: string
  client_id: string
  message_type: number
  message_state: number
  context_token: string
  item_list: MessageItem[]
}

export interface UploadUrlResponse extends Response {
  upload_param?: string
  upload_full_url?: string
}
