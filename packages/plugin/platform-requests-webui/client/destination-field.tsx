import {
  controlTextClass,
  controlWidthClass,
  extensionProps,
  type SchemaRendererProps,
  useFieldInvalid
} from '@chatluna/ui-schema-form/client'
import type { DestinationOption } from 'chatluna-plugin-platform-requests'
import { type DestinationChoice, DestinationPicker } from './destination-picker'

/** What the server attaches to each destination option in `meta.extra` (`buildDestinationSchema`). */
interface DestinationExtra {
  group?: DestinationOption['kind']
  title?: string
  detail?: string
  avatar?: string
}

/** The 审核会话 field: the server's per-bot destination union, shown as a grouped, searchable picker. */
export function DestinationField(props: SchemaRendererProps) {
  const invalid = useFieldInvalid(props.schema, props.value)
  const choices = (props.schema.list ?? []).flatMap(choiceOf)
  const current = typeof props.value === 'string' && props.value !== '' ? props.value : undefined
  return extensionProps(
    props,
    <DestinationPicker
      id={props.path}
      choices={choices}
      value={current}
      invalid={invalid}
      onChange={(next) => props.onChange(next)}
      triggerClassName={`${controlWidthClass} ${controlTextClass}`}
    />
  )
}

/** A known destination as a picker choice; the manual-entry `string` branch is replaced by the picker's custom item. */
function choiceOf(option: NonNullable<SchemaRendererProps['schema']['list']>[number]): DestinationChoice[] {
  if (option.type !== 'const' || typeof option.value !== 'string') return []
  const extra: DestinationExtra = option.meta?.extra ?? {}
  return [
    {
      value: option.value,
      group: extra.group ?? (option.value === 'owner' ? 'owner' : 'guild'),
      title: extra.title || option.value,
      detail: extra.detail || undefined,
      avatar: extra.avatar || undefined
    }
  ]
}
