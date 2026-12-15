import * as React from 'react'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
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
import type { SharingGroup, SharingTarget } from 'chatluna-plugin-shared-memory'
import type { SharedMemorySnapshot } from '../src/types'

function formatTargets(targets: readonly SharingTarget[]): string {
  return targets.map((item) => `${item.kind}:${item.platform}:${item.id}`).join('\n')
}

function parseTargets(raw: string): SharingTarget[] {
  const result: SharingTarget[] = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const [kind, platform, ...rest] = trimmed.split(':')
    const id = rest.join(':').trim()
    if ((kind === 'guild' || kind === 'direct') && platform && id) {
      result.push({ kind, platform: platform.trim(), id })
    }
  }
  return result
}

export function GroupsTab({ snapshot }: { snapshot: SharedMemorySnapshot }) {
  const t = useTranslate('shared-memory')
  const [editing, setEditing] = React.useState<{ group: SharingGroup; isNew: boolean }>()
  const editable = snapshot.canManage && snapshot.hasDatabase

  const emptyGroup = (): SharingGroup => ({
    id: '',
    name: '',
    enabled: true,
    bots: [],
    preset: '',
    scopeMode: 'explicit',
    targets: [],
    shares: { memory: true, characterMemory: true, impression: true },
    failoverDelivery: false
  })

  const remove = async (group: SharingGroup) => {
    if (!window.confirm(t('groups.deleteConfirm', { name: group.name || group.id }))) return
    try {
      await callAction('shared-memory.group.delete', { id: group.id })
      toast.success(t('common.deleted'))
    } catch (error) {
      toast.error(apiErrorMessage(error))
    }
  }

  return (
    <div className="space-y-3">
      {editable && (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setEditing({ group: emptyGroup(), isNew: true })}>
            <IconPlus className="size-4" />
            {t('groups.add')}
          </Button>
        </div>
      )}

      {snapshot.groups.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">{t('groups.empty')}</CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {snapshot.groups.map((group) => (
            <Card key={group.id}>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <CardTitle className="text-base">{group.name || group.id}</CardTitle>
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{group.id}</code>
                  <Badge variant={group.enabled ? 'secondary' : 'outline'}>
                    {t(group.enabled ? 'common.enabled' : 'common.disabled')}
                  </Badge>
                  <Badge variant="outline">
                    {t(group.source === 'database' ? 'common.dbSource' : 'common.configSource')}
                  </Badge>
                </div>
                {editable && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => setEditing({ group, isNew: false })}>
                      <IconEdit className="size-3.5" />
                      {t('common.edit')}
                    </Button>
                    {group.source === 'database' && (
                      <Button size="sm" variant="ghost" onClick={() => void remove(group)}>
                        <IconTrash className="size-3.5" />
                      </Button>
                    )}
                  </div>
                )}
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <div className="flex flex-wrap items-center gap-1.5">
                  {group.bots.map((botKey) => {
                    const info = snapshot.bots.find((b) => b.key === botKey)
                    return (
                      <Badge key={botKey} variant="secondary" className="font-mono text-xs">
                        {info ? `${info.name} (${botKey})` : botKey}
                        {info ? ` · ${t(info.online ? 'common.online' : 'common.offline')}` : ''}
                      </Badge>
                    )
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>{t(group.scopeMode === 'explicit' ? 'groups.explicit' : 'groups.allMatched')}</span>
                  {group.preset && <span>· preset: {group.preset}</span>}
                  {group.shares.memory && <Badge variant="outline">{t('groups.shareMemory')}</Badge>}
                  {group.shares.characterMemory && <Badge variant="outline">{t('groups.shareCharacterMemory')}</Badge>}
                  {group.shares.impression && <Badge variant="outline">{t('groups.shareImpression')}</Badge>}
                </div>
                {group.scopeMode === 'explicit' && group.targets.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {group.targets.map((target) => (
                      <code
                        key={`${target.kind}:${target.platform}:${target.id}`}
                        className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs"
                      >
                        {target.kind}:{target.platform}:{target.id}
                      </code>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {editing && (
        <GroupDialog
          initial={editing.group}
          isNew={editing.isNew}
          snapshot={snapshot}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  )
}

function GroupDialog({
  initial,
  isNew,
  snapshot,
  onClose
}: {
  initial: SharingGroup
  isNew: boolean
  snapshot: SharedMemorySnapshot
  onClose(): void
}) {
  const t = useTranslate('shared-memory')
  const [id, setId] = React.useState(initial.id)
  const [name, setName] = React.useState(initial.name)
  const [enabled, setEnabled] = React.useState(initial.enabled)
  const [bots, setBots] = React.useState<string[]>([...initial.bots])
  const [customBot, setCustomBot] = React.useState('')
  const [preset, setPreset] = React.useState(initial.preset ?? '')
  const [scopeMode, setScopeMode] = React.useState<'explicit' | 'all-matched'>(initial.scopeMode)
  const [targetsText, setTargetsText] = React.useState(formatTargets(initial.targets))
  const [memory, setMemory] = React.useState(initial.shares.memory)
  const [characterMemory, setCharacterMemory] = React.useState(initial.shares.characterMemory)
  const [impression, setImpression] = React.useState(initial.shares.impression)
  const [failoverDelivery, setFailoverDelivery] = React.useState(initial.failoverDelivery === true)
  const [saving, setSaving] = React.useState(false)

  const toggleBot = (key: string) => {
    setBots((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]))
  }

  const addCustomBot = () => {
    const trimmed = customBot.trim()
    if (!trimmed) return
    if (!bots.includes(trimmed)) setBots((prev) => [...prev, trimmed])
    setCustomBot('')
  }

  const save = async () => {
    setSaving(true)
    try {
      await callAction('shared-memory.group.save', {
        id: id.trim(),
        name: name.trim(),
        enabled,
        bots,
        preset: preset.trim() || undefined,
        scopeMode,
        targets: parseTargets(targetsText),
        shares: { memory, characterMemory, impression },
        failoverDelivery
      })
      toast.success(t('common.saved'))
      onClose()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const allBotKeys = [...new Set([...snapshot.bots.map((item) => item.key), ...bots])]

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t(isNew ? 'groups.dialogCreate' : 'groups.dialogEdit')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>{t('groups.id')}</FieldLabel>
              <Input value={id} disabled={!isNew} onChange={(e) => setId(e.target.value)} placeholder="main-failover" />
            </Field>
            <Field>
              <FieldLabel>{t('groups.name')}</FieldLabel>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Main + Backup" />
            </Field>
          </div>

          <Field>
            <FieldLabel>{t('groups.bots')}</FieldLabel>
            <div className="flex flex-wrap gap-2 rounded-md border p-2.5">
              {allBotKeys.map((key) => {
                const info = snapshot.bots.find((b) => b.key === key)
                return (
                  <label key={key} className="inline-flex cursor-pointer items-center gap-1.5 text-xs">
                    <Checkbox checked={bots.includes(key)} onCheckedChange={() => toggleBot(key)} />
                    <span className="font-mono">{info ? `${info.name} (${key})` : key}</span>
                  </label>
                )
              })}
            </div>
            <div className="mt-1.5 flex gap-2">
              <Input
                value={customBot}
                onChange={(e) => setCustomBot(e.target.value)}
                placeholder="platform:selfId"
                className="font-mono text-xs"
              />
              <Button type="button" size="sm" variant="outline" onClick={addCustomBot}>
                {t('common.create')}
              </Button>
            </div>
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>{t('groups.preset')}</FieldLabel>
              <Input value={preset} onChange={(e) => setPreset(e.target.value)} placeholder="optional preset id" />
            </Field>
            <Field>
              <FieldLabel>{t('groups.scopeMode')}</FieldLabel>
              <div className="flex gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant={scopeMode === 'explicit' ? 'default' : 'outline'}
                  onClick={() => setScopeMode('explicit')}
                >
                  {t('groups.explicit')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={scopeMode === 'all-matched' ? 'default' : 'outline'}
                  onClick={() => setScopeMode('all-matched')}
                >
                  {t('groups.allMatched')}
                </Button>
              </div>
            </Field>
          </div>

          {scopeMode === 'explicit' && (
            <Field>
              <FieldLabel>{t('groups.targets')}</FieldLabel>
              <Textarea
                rows={3}
                value={targetsText}
                onChange={(e) => setTargetsText(e.target.value)}
                placeholder={'guild:onebot:123456\ndirect:onebot:999999'}
                className="font-mono text-xs"
              />
            </Field>
          )}

          <Field>
            <FieldLabel>{t('groups.shares')}</FieldLabel>
            <div className="flex flex-wrap gap-4 pt-1 text-sm">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <Checkbox checked={enabled} onCheckedChange={(v) => setEnabled(v === true)} />
                <span>{t('common.enabled')}</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <Checkbox checked={memory} onCheckedChange={(v) => setMemory(v === true)} />
                <span>{t('groups.shareMemory')}</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <Checkbox checked={characterMemory} onCheckedChange={(v) => setCharacterMemory(v === true)} />
                <span>{t('groups.shareCharacterMemory')}</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <Checkbox checked={impression} onCheckedChange={(v) => setImpression(v === true)} />
                <span>{t('groups.shareImpression')}</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <Checkbox checked={failoverDelivery} onCheckedChange={(v) => setFailoverDelivery(v === true)} />
                <span>{t('groups.failoverDelivery')}</span>
              </label>
            </div>
          </Field>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="button" disabled={saving || id.trim() === ''} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
