import * as React from 'react'
import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  FieldDescription,
  FieldLabel,
  Input,
  matchesQuery,
  SearchBox
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconLink, IconPlus, IconTrash, IconX } from '@tabler/icons-react'
import type { LinkedAccount, UserIdentityBinding } from 'chatluna-plugin-shared-memory'
import type { SharedMemorySnapshot } from '../src/types'
import { slugifyId, stickyToolbarClass } from './common'

function formatAccount(account: LinkedAccount): string {
  return account.selfId
    ? `${account.platform}:${account.selfId}:${account.userId}`
    : `${account.platform}:${account.userId}`
}

export function BindingsTab({ snapshot }: { snapshot: SharedMemorySnapshot }) {
  const t = useTranslate('shared-memory')
  const [query, setQuery] = React.useState('')
  const [editing, setEditing] = React.useState<{ binding: UserIdentityBinding; isNew: boolean }>()
  const editable = snapshot.canManage && snapshot.hasDatabase

  const emptyBinding = (): UserIdentityBinding => ({
    id: '',
    label: '',
    canonicalPlatform: snapshot.bots[0]?.platform ?? '',
    canonicalUserId: '',
    accounts: []
  })

  const visible = snapshot.userBindings.filter((binding) =>
    matchesQuery(
      query,
      binding.label,
      binding.id,
      binding.canonicalPlatform,
      binding.canonicalUserId,
      ...binding.accounts.map(formatAccount)
    )
  )

  return (
    <div className="space-y-3">
      {!snapshot.hasDatabase && (
        <Alert className="mt-4">
          <AlertDescription>{t('common.noDatabase')}</AlertDescription>
        </Alert>
      )}

      <div className={stickyToolbarClass}>
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder={t('bindings.search')}
          clearLabel={t('common.clear')}
        />
        {editable && (
          <Button size="sm" className="ml-auto" onClick={() => setEditing({ binding: emptyBinding(), isNew: true })}>
            <IconPlus />
            {t('bindings.add')}
          </Button>
        )}
      </div>

      {snapshot.userBindings.length === 0 ? (
        <EmptyState
          title={t('bindings.emptyTitle')}
          hint={t('bindings.emptyHint')}
          actions={
            editable ? (
              <Button size="sm" onClick={() => setEditing({ binding: emptyBinding(), isNew: true })}>
                <IconPlus />
                {t('bindings.add')}
              </Button>
            ) : undefined
          }
        />
      ) : visible.length === 0 ? (
        <EmptyState art="search" title={t('common.noMatch')} />
      ) : (
        <div className="divide-y overflow-hidden rounded-lg border">
          {visible.map((binding) => (
            <button
              key={binding.id}
              type="button"
              onClick={() => setEditing({ binding, isNew: false })}
              className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors outline-none hover:bg-muted/45 focus-visible:bg-muted/50"
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                <IconLink className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-[13px] font-medium text-foreground">
                    {binding.label || binding.id}
                  </span>
                  <span className="truncate font-mono text-xs text-muted-foreground">
                    {binding.canonicalPlatform}:{binding.canonicalUserId}
                  </span>
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {t('bindings.accountSummary', {
                    count: binding.accounts.length,
                    list: binding.accounts.map(formatAccount).join('、')
                  })}
                </p>
              </div>
              {binding.source === 'config' && (
                <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
                  {t('common.configSource')}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {editing && (
        <BindingDialog
          initial={editing.binding}
          isNew={editing.isNew}
          readOnly={!editable || (!editing.isNew && editing.binding.source === 'config')}
          defaultPlatform={snapshot.bots[0]?.platform ?? ''}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  )
}

function BindingDialog({
  initial,
  isNew,
  readOnly,
  defaultPlatform,
  onClose
}: {
  initial: UserIdentityBinding
  isNew: boolean
  readOnly: boolean
  defaultPlatform: string
  onClose(): void
}) {
  const t = useTranslate('shared-memory')
  const [label, setLabel] = React.useState(initial.label ?? '')
  const [id, setId] = React.useState(initial.id)
  const [canonicalPlatform, setCanonicalPlatform] = React.useState(initial.canonicalPlatform)
  const [canonicalUserId, setCanonicalUserId] = React.useState(initial.canonicalUserId)
  const [accounts, setAccounts] = React.useState<LinkedAccount[]>([...initial.accounts])
  const [accPlatform, setAccPlatform] = React.useState(defaultPlatform)
  const [accUserId, setAccUserId] = React.useState('')
  const [accSelfId, setAccSelfId] = React.useState('')
  const [saving, setSaving] = React.useState(false)
  const [confirmDelete, setConfirmDelete] = React.useState(false)

  const addAccount = () => {
    const platform = accPlatform.trim()
    const userId = accUserId.trim()
    const selfId = accSelfId.trim() || undefined
    if (!platform || !userId) return
    const exists = accounts.some(
      (item) => item.platform === platform && item.userId === userId && item.selfId === selfId
    )
    if (!exists) setAccounts((prev) => [...prev, { platform, userId, ...(selfId ? { selfId } : {}) }])
    setAccUserId('')
    setAccSelfId('')
  }

  const removeAccount = (index: number) => {
    setAccounts((prev) => prev.filter((_, idx) => idx !== index))
  }

  const save = async () => {
    const finalId = id.trim() || slugifyId(label || canonicalUserId, 'user')
    setSaving(true)
    try {
      await callAction('shared-memory.binding.save', {
        id: finalId,
        label: label.trim() || undefined,
        canonicalPlatform: canonicalPlatform.trim(),
        canonicalUserId: canonicalUserId.trim(),
        accounts
      })
      toast.success(t('common.saved'))
      onClose()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    setSaving(true)
    try {
      await callAction('shared-memory.binding.delete', { id: initial.id })
      toast.success(t('common.deleted'))
      setConfirmDelete(false)
      onClose()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose()
        }}
      >
        <DialogContent className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogHeader className="border-b px-5 py-3.5 pr-12">
            <DialogTitle>
              {readOnly ? t('bindings.dialogView') : t(isNew ? 'bindings.dialogCreate' : 'bindings.dialogEdit')}
            </DialogTitle>
            {readOnly && <DialogDescription>{t('common.readOnlyHint')}</DialogDescription>}
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field className="gap-1.5">
                <FieldLabel>{t('bindings.label')}</FieldLabel>
                <Input
                  className="h-(--control-height-sm) rounded-md"
                  disabled={readOnly}
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  placeholder={t('bindings.labelPlaceholder')}
                />
              </Field>
              <Field className="gap-1.5">
                <FieldLabel>{t('bindings.id')}</FieldLabel>
                <Input
                  disabled={!isNew || readOnly}
                  value={id}
                  onChange={(event) => setId(event.target.value)}
                  placeholder={t('groups.idPlaceholder')}
                  className="h-(--control-height-sm) rounded-md font-mono text-xs"
                />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field className="gap-1.5">
                <FieldLabel>{t('bindings.canonicalPlatform')}</FieldLabel>
                <Input
                  disabled={readOnly}
                  value={canonicalPlatform}
                  onChange={(event) => setCanonicalPlatform(event.target.value)}
                  placeholder="qq"
                  className="h-(--control-height-sm) rounded-md font-mono text-xs"
                />
              </Field>
              <Field className="gap-1.5">
                <FieldLabel>{t('bindings.canonicalUserId')}</FieldLabel>
                <Input
                  disabled={readOnly}
                  value={canonicalUserId}
                  onChange={(event) => setCanonicalUserId(event.target.value)}
                  placeholder="10001"
                  className="h-(--control-height-sm) rounded-md font-mono text-xs"
                />
              </Field>
            </div>

            <Field className="gap-1.5">
              <FieldLabel>{t('bindings.accounts')}</FieldLabel>
              {accounts.length > 0 && (
                <div className="divide-y overflow-hidden rounded-lg border">
                  {accounts.map((account, index) => (
                    <div
                      key={formatAccount(account)}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                    >
                      <span className="truncate font-mono">{formatAccount(account)}</span>
                      {!readOnly && (
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          aria-label={t('common.remove')}
                          onClick={() => removeAccount(index)}
                        >
                          <IconX className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {!readOnly && (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="h-(--control-height-sm) w-20 rounded-md font-mono text-xs"
                    value={accPlatform}
                    onChange={(event) => setAccPlatform(event.target.value)}
                    placeholder={t('common.platform')}
                  />
                  <Input
                    className="h-(--control-height-sm) min-w-32 flex-1 rounded-md font-mono text-xs"
                    value={accUserId}
                    onChange={(event) => setAccUserId(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        addAccount()
                      }
                    }}
                    placeholder={t('bindings.accountUserPlaceholder')}
                  />
                  <Input
                    className="h-(--control-height-sm) w-28 rounded-md font-mono text-xs"
                    value={accSelfId}
                    onChange={(event) => setAccSelfId(event.target.value)}
                    placeholder={t('bindings.accountBotPlaceholder')}
                  />
                  <Button type="button" size="sm" variant="outline" onClick={addAccount}>
                    {t('common.add')}
                  </Button>
                </div>
              )}
              <FieldDescription>{t('bindings.accountsHint')}</FieldDescription>
            </Field>
          </div>

          <DialogFooter className="border-t px-5 py-3 sm:justify-between">
            <div>
              {!readOnly && !isNew && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  disabled={saving}
                  onClick={() => setConfirmDelete(true)}
                >
                  <IconTrash />
                  {t('common.delete')}
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={onClose}>
                {t(readOnly ? 'common.close' : 'common.cancel')}
              </Button>
              {!readOnly && (
                <Button
                  type="button"
                  size="sm"
                  disabled={saving || canonicalPlatform.trim() === '' || canonicalUserId.trim() === ''}
                  onClick={() => void save()}
                >
                  {t('common.save')}
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('bindings.deleteTitle', { name: initial.label || initial.id })}</AlertDialogTitle>
            <AlertDialogDescription>{t('bindings.deleteBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void remove()}>
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
