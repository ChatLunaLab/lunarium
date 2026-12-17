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
  FieldLabel,
  Input,
  matchesQuery,
  SearchBox
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconLink, IconPlus, IconTrash, IconUser } from '@tabler/icons-react'
import type { LinkedAccount, UserIdentityBinding } from 'chatluna-plugin-shared-memory'
import type { BotOptionView, SharedMemorySnapshot } from '../src/types'
import { slugifyId, stickyToolbarClass } from './common'
import { useDirectoryProfile } from './directory'
import { DirectoryPickerDialog, EntityAvatar, EntityChip, type PickedEntity } from './picker'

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
    canonicalPlatform: '',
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
            <BindingRow
              key={binding.id}
              binding={binding}
              bots={snapshot.bots}
              onOpen={() => setEditing({ binding, isNew: false })}
            />
          ))}
        </div>
      )}

      {editing && (
        <BindingDialog
          initial={editing.binding}
          isNew={editing.isNew}
          readOnly={!editable || (!editing.isNew && (editing.binding.source === 'config' || editing.binding.source === 'identity'))}
          bots={snapshot.bots}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  )
}

function BindingRow({
  binding,
  bots,
  onOpen
}: {
  binding: UserIdentityBinding
  bots: readonly BotOptionView[]
  onOpen(): void
}) {
  const t = useTranslate('shared-memory')
  const profile = useDirectoryProfile('user', binding.canonicalPlatform, binding.canonicalUserId, bots)
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors outline-none hover:bg-muted/45 focus-visible:bg-muted/50"
    >
      {profile?.avatar ? (
        <EntityAvatar kind="user" avatar={profile.avatar} name={binding.label || profile.name} size={28} />
      ) : (
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <IconLink className="size-3.5" />
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[13px] font-medium text-foreground">
            {binding.label || profile?.name || binding.id}
          </span>
          <span className="truncate font-mono text-xs text-muted-foreground">
            {binding.canonicalPlatform}:{binding.canonicalUserId}
          </span>
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {t('bindings.accountCount', { count: binding.accounts.length })}
        </p>
      </div>
      {(binding.source === 'config' || binding.source === 'identity') && (
        <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
          {t(binding.source === 'identity' ? 'common.identitySource' : 'common.configSource')}
        </span>
      )}
    </button>
  )
}

function BindingDialog({
  initial,
  isNew,
  readOnly,
  bots,
  onClose
}: {
  initial: UserIdentityBinding
  isNew: boolean
  readOnly: boolean
  bots: readonly BotOptionView[]
  onClose(): void
}) {
  const t = useTranslate('shared-memory')
  const [label, setLabel] = React.useState(initial.label ?? '')
  const [canonicalPlatform, setCanonicalPlatform] = React.useState(initial.canonicalPlatform)
  const [canonicalUserId, setCanonicalUserId] = React.useState(initial.canonicalUserId)
  const [accounts, setAccounts] = React.useState<LinkedAccount[]>([...initial.accounts])
  const [picking, setPicking] = React.useState<'primary' | 'accounts'>()
  const [saving, setSaving] = React.useState(false)
  const [confirmDelete, setConfirmDelete] = React.useState(false)

  const handlePrimaryPicked = (picked: PickedEntity[]) => {
    const first = picked[0]
    if (first) {
      setCanonicalPlatform(first.platform)
      setCanonicalUserId(first.id)
      if (!label.trim() && first.name) setLabel(first.name)
    }
    setPicking(undefined)
  }

  const handleAccountsPicked = (picked: PickedEntity[]) => {
    setAccounts(
      picked.map((item) => ({
        platform: item.platform,
        userId: item.id,
        ...(item.selfId ? { selfId: item.selfId } : {})
      }))
    )
    setPicking(undefined)
  }

  const removeAccount = (index: number) => {
    setAccounts((prev) => prev.filter((_, idx) => idx !== index))
  }

  const save = async () => {
    const finalId = isNew ? slugifyId(label || canonicalUserId, 'user') : initial.id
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
            {readOnly && (
              <DialogDescription>
                {t(initial.source === 'identity' ? 'common.identityReadOnlyHint' : 'common.readOnlyHint')}
              </DialogDescription>
            )}
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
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
              <div className="flex items-center justify-between gap-2">
                <FieldLabel>{t('bindings.primary')}</FieldLabel>
                {!readOnly && (
                  <Button type="button" size="xs" variant="outline" onClick={() => setPicking('primary')}>
                    <IconUser className="size-3.5" />
                    {t(canonicalUserId ? 'picker.changeUser' : 'picker.pickUser')}
                  </Button>
                )}
              </div>
              {canonicalPlatform && canonicalUserId ? (
                <div className="flex flex-wrap gap-1.5 rounded-lg border p-2.5">
                  <EntityChip
                    kind="user"
                    platform={canonicalPlatform}
                    id={canonicalUserId}
                    bots={bots}
                    onRemove={
                      readOnly
                        ? undefined
                        : () => {
                            setCanonicalPlatform('')
                            setCanonicalUserId('')
                          }
                    }
                  />
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t('bindings.primaryEmpty')}</p>
              )}
            </Field>

            <Field className="gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <FieldLabel>{t('bindings.accounts')}</FieldLabel>
                {!readOnly && (
                  <Button type="button" size="xs" variant="outline" onClick={() => setPicking('accounts')}>
                    <IconUser className="size-3.5" />
                    {t('picker.pickUsers')}
                  </Button>
                )}
              </div>
              {accounts.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 rounded-lg border p-2.5">
                  {accounts.map((account, index) => (
                    <EntityChip
                      key={formatAccount(account)}
                      kind="user"
                      platform={account.platform}
                      id={account.userId}
                      selfId={account.selfId}
                      bots={bots}
                      showBot
                      onRemove={readOnly ? undefined : () => removeAccount(index)}
                    />
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t('bindings.accountsEmpty')}</p>
              )}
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

      {picking === 'primary' && (
        <DirectoryPickerDialog
          kind="user"
          mode="single"
          title={t('picker.pickPrimary')}
          bots={bots}
          initial={
            canonicalPlatform && canonicalUserId
              ? [{ kind: 'user', platform: canonicalPlatform, id: canonicalUserId }]
              : []
          }
          onConfirm={handlePrimaryPicked}
          onClose={() => setPicking(undefined)}
        />
      )}

      {picking === 'accounts' && (
        <DirectoryPickerDialog
          kind="user"
          mode="multiple"
          title={t('picker.pickUsers')}
          bots={bots}
          includeSelfId
          initial={accounts.map((item) => ({
            kind: 'user',
            platform: item.platform,
            id: item.userId,
            ...(item.selfId ? { selfId: item.selfId } : {})
          }))}
          onConfirm={handleAccountsPicked}
          onClose={() => setPicking(undefined)}
        />
      )}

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
