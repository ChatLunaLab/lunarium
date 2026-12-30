import { useId, useMemo } from 'react'
import { Schema } from '@chatluna/schema'
import { formatModelAddress, parseModelAddress } from '@chatluna/utils/model-address'
import { ModelPicker } from '@chatluna/ui-schema-model/client/model-picker'

function normalizeModelValue(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '') return undefined
    if (trimmed.startsWith('@')) return trimmed
  }
  const address = parseModelAddress(value)
  return address === undefined ? undefined : formatModelAddress(address)
}

export interface WorldModelFieldProps {
  readonly value: string | undefined
  readonly onChange: (next: string | undefined) => void
  readonly placeholder?: string
  readonly offerRoles?: boolean
  readonly required?: boolean
}

/** Native ChatLuna ModelPicker wrapper matching preset-webui & schema-form ergonomics. */
export function WorldModelField({
  value,
  onChange,
  placeholder = '@chat',
  offerRoles = true,
  required = false
}: WorldModelFieldProps) {
  const id = useId()
  const schema = useMemo(() => {
    const base = required ? Schema.string().role('model').required() : Schema.string().role('model')
    base.meta.placeholder = placeholder
    return base
  }, [placeholder, required])

  return (
    <ModelPicker
      modality="chat"
      offerRoles={offerRoles}
      props={{
        schema,
        value,
        onChange: (next) => onChange(normalizeModelValue(next)),
        path: id,
        embedded: true,
        render: () => null
      }}
    />
  )
}
