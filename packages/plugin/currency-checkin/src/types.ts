export interface CheckinRecord {
  account: string
  scope: string
  lastDate: string
  streak: number
  total: number
  updatedAt: Date
}

export interface CheckinResult {
  ok: boolean
  alreadyCheckedIn: boolean
  date: string
  base: number
  bonus: number
  reward: number
  streak: number
  total: number
  balance: number
  currency: string
}

declare module '@cordisjs/plugin-database' {
  interface Tables {
    chatluna_currency_checkin: CheckinRecord
  }
}
