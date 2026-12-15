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
  Input
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconEdit, IconPlus, IconTrash } from '@tabler/icons-react'
import type {
  DestinationOption,
  PlatformRequestAction,
  PlatformRequestKind,
  SavedRequestRule
} from 'chatluna-plugin-platform-requests'
import type { PlatformRequestsSnapshot } from '../src/types'

const ALL_KINDS: readonly PlatformRequestKind[] = ['friend', 'guild-invite', 'guild-member']
const ALL_ACTIONS: readonly PlatformRequestAction[] = ['agent', 'approve', 'reject', 'ignore']

export function RulesTab({ snapshot }: { snapshot: PlatformRequestsSnapshot }) {
  const t = useTranslate('platform-requests')
  const [editing, setEditing] = React.useState<{ rule?: SavedRequestRule | undefined }>()
  const editable = snapshot.canManage && snapshot.hasDatabase

  const remove = async (rule: SavedRequestRule) => {
    if (!window.confirm(t('rules.deleteConfirm'))) return
    try {
      await callAction('platform-requests.rule.delete', { id: rule.id })
      toast.success(t('common.deleted'))
    } catch (error) {
      toast.error(apiErrorMessage(error))
    }
  }

  return (
    <div className="space-y-3">
      {editable && (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setEditing({})}>
            <IconPlus className="size-4" />
            {t('rules.add')}
          </Button>
        </div>
      )}

      {snapshot.rules.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">{t('rules.empty')}</CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {snapshot.rules.map((rule) => {
            const botInfo = snapshot.bots.find((b) => b.key === rule.bot)
            const botTitle =
              rule.bot === '*' || rule.bot === ''
                ? t('common.anyBot')
                : botInfo
                  ? `${botInfo.name} (${rule.bot})`
                  : rule.bot
            return (
              <Card key={rule.id}>
                <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <CardTitle className="text-base">{botTitle}</CardTitle>
                    <Badge variant="secondary">{t(`actions.${rule.action}`)}</Badge>
                    <Badge variant="outline">
                      {t(rule.source === 'database' ? 'common.dbSource' : 'common.configSource')}
                    </Badge>
                  </div>
                  {editable && rule.source === 'database' && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => setEditing({ rule })}>
                        <IconEdit className="size-3.5" />
                        {t('common.edit')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void remove(rule)}>
                        <IconTrash className="size-3.5" />
                      </Button>
                    </div>
                  )}
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {rule.kinds.map((kind) => (
                      <Badge key={kind} variant="outline">
                        {t(`kinds.${kind}`)}
                      </Badge>
                    ))}
                  </div>
                  {rule.action === 'agent' && (
                    <div className="text-xs text-muted-foreground">
                      {t('rules.destination')}:{' '}
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono">
                        {rule.destination === 'owner' ? t('common.ownerDest') : rule.destination}
                      </code>
                    </div>
                  )}
                  {(rule.action === 'approve' || rule.action === 'reject') && rule.comment && (
                    <div className="text-xs text-muted-foreground">
                      {t('rules.comment')}: {rule.comment}
                    </div>
                  )}
                  {rule.matchComment && (
                    <div className="text-xs text-muted-foreground">
                      {t('rules.matchComment')}: <code className="font-mono">{rule.matchComment}</code>
                    </div>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {editing && <RuleDialog initial={editing.rule} snapshot={snapshot} onClose={() => setEditing(undefined)} />}
    </div>
  )
}

function RuleDialog({
  initial,
  snapshot,
  onClose
}: {
  initial?: SavedRequestRule | undefined
  snapshot: PlatformRequestsSnapshot
  onClose(): void
}) {
  const t = useTranslate('platform-requests')
  const [bot, setBot] = React.useState(initial?.bot ?? '*')
  const [kinds, setKinds] = React.useState<PlatformRequestKind[]>(initial ? [...initial.kinds] : [...ALL_KINDS])
  const [action, setAction] = React.useState<PlatformRequestAction>(initial?.action ?? 'agent')
  const [destination, setDestination] = React.useState(initial?.destination ?? 'owner')
  const [comment, setComment] = React.useState(initial?.comment ?? '')
  const [matchComment, setMatchComment] = React.useState(initial?.matchComment ?? '')
  const [destOptions, setDestOptions] = React.useState<readonly DestinationOption[]>([])
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => {
    let active = true
    void callAction('platform-requests.destinations', { bot: bot === '*' ? undefined : bot })
      .then((res) => {
        if (active) setDestOptions(res.options)
      })
      .catch(() => {
        if (active) setDestOptions([])
      })
    return () => {
      active = false
    }
  }, [bot])

  const toggleKind = (kind: PlatformRequestKind) => {
    setKinds((prev) => (prev.includes(kind) ? prev.filter((item) => item !== kind) : [...prev, kind]))
  }

  const save = async () => {
    setSaving(true)
    try {
      await callAction('platform-requests.rule.save', {
        id: initial?.id,
        bot,
        kinds,
        action,
        destination,
        comment,
        matchComment
      })
      toast.success(t('common.saved'))
      onClose()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const knownValues = new Set(destOptions.map((item) => item.value))
  const selectValue = knownValues.has(destination) ? destination : '__custom__'

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(initial ? 'rules.dialogEdit' : 'rules.dialogCreate')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Field>
            <FieldLabel>{t('rules.bot')}</FieldLabel>
            <select
              className="h-9 rounded-md border bg-background px-2.5 text-sm"
              value={bot}
              onChange={(e) => setBot(e.target.value)}
            >
              <option value="*">{t('common.anyBot')}</option>
              {snapshot.bots.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.name} ({item.key} · {t(item.online ? 'common.online' : 'common.offline')})
                </option>
              ))}
            </select>
          </Field>

          <Field>
            <FieldLabel>{t('rules.kinds')}</FieldLabel>
            <div className="flex flex-wrap gap-4 pt-1 text-sm">
              {ALL_KINDS.map((kind) => (
                <label key={kind} className="inline-flex cursor-pointer items-center gap-2">
                  <Checkbox checked={kinds.includes(kind)} onCheckedChange={() => toggleKind(kind)} />
                  <span>{t(`kinds.${kind}`)}</span>
                </label>
              ))}
            </div>
          </Field>

          <Field>
            <FieldLabel>{t('rules.action')}</FieldLabel>
            <select
              className="h-9 rounded-md border bg-background px-2.5 text-sm"
              value={action}
              onChange={(e) => {
                const next = e.target.value
                if (next === 'agent' || next === 'approve' || next === 'reject' || next === 'ignore') setAction(next)
              }}
            >
              {ALL_ACTIONS.map((item) => (
                <option key={item} value={item}>
                  {t(`actions.${item}`)}
                </option>
              ))}
            </select>
          </Field>

          {action === 'agent' && (
            <Field>
              <FieldLabel>{t('rules.destination')}</FieldLabel>
              <select
                className="h-9 rounded-md border bg-background px-2.5 text-sm"
                value={selectValue}
                onChange={(e) => {
                  if (e.target.value !== '__custom__') setDestination(e.target.value)
                }}
              >
                {destOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
                <option value="__custom__">{t('rules.destinationManual')}</option>
              </select>
              <Input
                className="mt-1.5 font-mono text-xs"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="owner / satori:onebot:botId:user::ownerId"
              />
            </Field>
          )}

          {(action === 'approve' || action === 'reject') && (
            <Field>
              <FieldLabel>{t('rules.comment')}</FieldLabel>
              <Input value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
          )}

          <Field>
            <FieldLabel>{t('rules.matchComment')}</FieldLabel>
            <Input
              value={matchComment}
              onChange={(e) => setMatchComment(e.target.value)}
              placeholder="keyword or /regex/"
            />
          </Field>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="button" disabled={saving || kinds.length === 0} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
