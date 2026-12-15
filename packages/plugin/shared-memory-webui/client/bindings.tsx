import * as React from 'react'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldLabel,
  Input,
  Textarea
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconEdit, IconPlus, IconTrash } from '@tabler/icons-react'
import type { LinkedAccount, UserIdentityBinding } from 'chatluna-plugin-shared-memory'
import type { SharedMemorySnapshot } from '../src/types'

function formatAccounts(accounts: readonly LinkedAccount[]): string {
  return accounts
    .map((item) => (item.selfId ? `${item.platform}:${item.selfId}:${item.userId}` : `${item.platform}:${item.userId}`))
    .join('\n')
}

function parseAccounts(raw: string): LinkedAccount[] {
  const result: LinkedAccount[] = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const parts = trimmed.split(':')
    if (parts.length === 2 && parts[0] && parts[1]) {
      result.push({ platform: parts[0].trim(), userId: parts[1].trim() })
    } else if (parts.length >= 3 && parts[0] && parts[1]) {
      const userId = parts.slice(2).join(':').trim()
      if (userId) result.push({ platform: parts[0].trim(), selfId: parts[1].trim(), userId })
    }
  }
  return result
}

export function BindingsTab({ snapshot }: { snapshot: SharedMemorySnapshot }) {
  const t = useTranslate('shared-memory')
  const [editing, setEditing] = React.useState<{ binding: UserIdentityBinding; isNew: boolean }>()
  const editable = snapshot.canManage && snapshot.hasDatabase

  const emptyBinding = (): UserIdentityBinding => ({
    id: '',
    label: '',
    canonicalPlatform: 'shared',
    canonicalUserId: '',
    accounts: []
  })

  const remove = async (binding: UserIdentityBinding) => {
    try {
      await callAction('shared-memory.binding.delete', { id: binding.id })
      toast.success(t('common.deleted'))
    } catch (error) {
      toast.error(apiErrorMessage(error))
    }
  }

  return (
    <div className="space-y-3">
      {editable && (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setEditing({ binding: emptyBinding(), isNew: true })}>
            <IconPlus className="size-4" />
            {t('bindings.add')}
          </Button>
        </div>
      )}

      {snapshot.userBindings.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">{t('bindings.empty')}</CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {snapshot.userBindings.map((binding) => (
            <Card key={binding.id}>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <CardTitle className="text-base">{binding.label || binding.id}</CardTitle>
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                    {binding.canonicalPlatform}:{binding.canonicalUserId}
                  </code>
                  <Badge variant="outline">
                    {t(binding.source === 'database' ? 'common.dbSource' : 'common.configSource')}
                  </Badge>
                </div>
                {editable && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => setEditing({ binding, isNew: false })}>
                      <IconEdit className="size-3.5" />
                      {t('common.edit')}
                    </Button>
                    {binding.source === 'database' && (
                      <Button size="sm" variant="ghost" onClick={() => void remove(binding)}>
                        <IconTrash className="size-3.5" />
                      </Button>
                    )}
                  </div>
                )}
              </CardHeader>
              <CardContent className="flex flex-wrap gap-1.5">
                {binding.accounts.map((account) => {
                  const key = account.selfId
                    ? `${account.platform}:${account.selfId}:${account.userId}`
                    : `${account.platform}:${account.userId}`
                  return (
                    <Badge key={key} variant="secondary" className="font-mono text-xs">
                      {key}
                    </Badge>
                  )
                })}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {editing && (
        <BindingDialog initial={editing.binding} isNew={editing.isNew} onClose={() => setEditing(undefined)} />
      )}
    </div>
  )
}

function BindingDialog({
  initial,
  isNew,
  onClose
}: {
  initial: UserIdentityBinding
  isNew: boolean
  onClose(): void
}) {
  const t = useTranslate('shared-memory')
  const [id, setId] = React.useState(initial.id)
  const [label, setLabel] = React.useState(initial.label ?? '')
  const [canonicalPlatform, setCanonicalPlatform] = React.useState(initial.canonicalPlatform)
  const [canonicalUserId, setCanonicalUserId] = React.useState(initial.canonicalUserId)
  const [accountsText, setAccountsText] = React.useState(formatAccounts(initial.accounts))
  const [saving, setSaving] = React.useState(false)

  const save = async () => {
    setSaving(true)
    try {
      await callAction('shared-memory.binding.save', {
        id: id.trim(),
        label: label.trim() || undefined,
        canonicalPlatform: canonicalPlatform.trim(),
        canonicalUserId: canonicalUserId.trim(),
        accounts: parseAccounts(accountsText)
      })
      toast.success(t('common.saved'))
      onClose()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(isNew ? 'bindings.dialogCreate' : 'bindings.dialogEdit')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>{t('bindings.id')}</FieldLabel>
              <Input value={id} disabled={!isNew} onChange={(e) => setId(e.target.value)} placeholder="user-alice" />
            </Field>
            <Field>
              <FieldLabel>{t('bindings.label')}</FieldLabel>
              <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Alice" />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>{t('bindings.canonicalPlatform')}</FieldLabel>
              <Input value={canonicalPlatform} onChange={(e) => setCanonicalPlatform(e.target.value)} placeholder="qq" />
            </Field>
            <Field>
              <FieldLabel>{t('bindings.canonicalUserId')}</FieldLabel>
              <Input value={canonicalUserId} onChange={(e) => setCanonicalUserId(e.target.value)} placeholder="alice" />
            </Field>
          </div>
          <Field>
            <FieldLabel>{t('bindings.accounts')}</FieldLabel>
            <Textarea
              rows={4}
              value={accountsText}
              onChange={(e) => setAccountsText(e.target.value)}
              placeholder={'qq:botA:openid_1\nqq:botB:openid_2'}
              className="font-mono text-xs"
            />
          </Field>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            disabled={saving || id.trim() === '' || canonicalPlatform.trim() === '' || canonicalUserId.trim() === ''}
            onClick={() => void save()}
          >
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
