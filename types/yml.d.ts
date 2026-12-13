/** A package's `locales/zh.yml`: WebUI text for its tools, functions, elements and actions, keyed by name. */
declare module '*.yml' {
  interface LocaleText {
    readonly description?: string
    readonly args?: Readonly<Record<string, string>>
    readonly attrs?: Readonly<Record<string, string>>
  }
  interface LocaleMessages {
    readonly [key: string]: string | LocaleMessages
  }
  const locale: {
    readonly _config: Readonly<Record<string, unknown>>
    readonly _settings: Readonly<Record<string, Readonly<Record<string, unknown>>>>
    readonly _tabs: Readonly<Record<string, string>>
    readonly messages: Readonly<Record<string, string>>
    readonly commands: LocaleMessages
    readonly tools: Readonly<Record<string, LocaleText>>
    readonly elements: Readonly<Record<string, LocaleText>>
  }
  export default locale
}
