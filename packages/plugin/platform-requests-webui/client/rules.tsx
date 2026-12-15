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
  Badge,
  Button,
  Checkbox,
  cn,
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
  FieldTitle,
  FilterChips,
  Input,
  matchesQuery,
  SearchBox,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ToggleGroup,
  ToggleGroupItem
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import { IconPlus, IconRobot, IconTrash } from '@tabler/icons-react'
import type {
  DestinationOption,
  PlatformRequestAction,
  PlatformRequestKind,
  SavedRequestRule
} from 'chatluna-plugin-platform-requests'
import type { PlatformRequestsSnapshot } from '../src/types'
import {
  ACTION_BADGE,
  ACTION_ICON,
  ACTION_TONE,
  ALL_ACTIONS,
  ALL_KINDS,
  BotAvatar,
  stickyToolbarClass
} from './common'

type ActionFilter = 'all' | PlatformRequestAction

export function RulesTab({ snapshot }: { snapshot: PlatformRequestsSnapshot }) {
  const t = useTranslate('platform-requests')
  const [query, setQuery] = React.useState('')
  const [actionFilter, setActionFilter] = React.useState<ActionFilter>('all')
  const [editing, setEditing] = React.useState<{ rule?: SavedRequestRule | undefined }>()
  const editable = snapshot.canManage && snapshot.hasDatabase

  const botTitleOf = (botKey: string) => {
    if (botKey === '*' || botKey === '') return t('common.anyBot')
    const bot = snapshot.bots.find((item) => item.key === botKey)
    return bot?.name || botKey
  }

  const searched = snapshot.rules.filter((rule) =>
    matchesQuery(
      query,
      botTitleOf(rule.bot),
      rule.bot,
      rule.destination,
      rule.comment,
      rule.matchComment,
      ...rule.kinds.map((kind) => t(`kinds.${kind}`))
    )
  )
  const visible = searched.filter((rule) => actionFilter === 'all' || rule.action === actionFilter)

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
          placeholder={t('rules.search')}
          clearLabel={t('common.clear')}
        />
        <FilterChips<ActionFilter>
          label={t('rules.filter')}
          value={actionFilter}
          options={(['all', ...ALL_ACTIONS] satisfies ActionFilter[]).map((value) => ({
            value,
            label: value === 'all' ? t('common.all') : t(`actions.${value}`),
            count: value === 'all' ? searched.length : searched.filter((rule) => rule.action === value).length
          }))}
          onChange={setActionFilter}
        />
        {editable && (
          <Button size="sm" className="ml-auto" onClick={() => setEditing({})}>
            <IconPlus />
            {t('rules.add')}
          </Button>
        )}
      </div>

      {snapshot.rules.length === 0 ? (
        <EmptyState
          title={t('rules.emptyTitle')}
          hint={t('rules.emptyHint')}
          actions={
            editable ? (
              <Button size="sm" onClick={() => setEditing({})}>
                <IconPlus />
                {t('rules.add')}
              </Button>
            ) : undefined
          }
        />
      ) : visible.length === 0 ? (
        <EmptyState art="search" title={t('common.noMatch')} />
      ) : (
        <div className="divide-y overflow-hidden rounded-lg border">
          {visible.map((rule) => {
            const Icon = ACTION_ICON[rule.action]
            const badge = ACTION_BADGE[rule.action]
            const bot = rule.bot === '*' || rule.bot === '' ? undefined : snapshot.bots.find((b) => b.key === rule.bot)
            const title = botTitleOf(rule.bot)
            const kindsText =
              rule.kinds.length === ALL_KINDS.length
                ? t('rules.allKinds')
                : rule.kinds.map((kind) => t(`kinds.${kind}`)).join('、')
            const detailParts = [kindsText]
            if (rule.action === 'agent') {
              detailParts.push(
                t('rules.routeTo', {
                  dest: rule.destination === 'owner' ? t('common.ownerDest') : rule.destination
                })
              )
            } else if ((rule.action === 'approve' || rule.action === 'reject') && rule.comment) {
              detailParts.push(rule.comment)
            }
            if (rule.matchComment) {
              detailParts.push(t('rules.matchTag', { pattern: rule.matchComment }))
            }
            return (
              <button
                key={rule.id}
                type="button"
                onClick={() => setEditing({ rule })}
                className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors outline-none hover:bg-muted/45 focus-visible:bg-muted/50"
              >
                <span
                  className={cn(
                    'flex size-7 shrink-0 items-center justify-center rounded-md',
                    ACTION_TONE[rule.action]
                  )}
                >
                  <Icon className="size-3.5" />
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {rule.bot !== '*' && rule.bot !== '' && <BotAvatar bot={bot} size={16} />}
                    <span className="truncate text-[13px] font-medium text-foreground">{title}</span>
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{detailParts.join(' · ')}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2.5">
                  {rule.source === 'config' && (
                    <span className="hidden text-xs text-muted-foreground sm:inline">{t('common.configSource')}</span>
                  )}
                  <Badge variant={badge.variant} className={badge.className}>
                    <Icon />
                    {t(`actions.${rule.action}`)}
                  </Badge>
                </div>
              </button>
            )
          })}
        </div>
      )}

      {editing && (
        <RuleDialog
          initial={editing.rule}
          readOnly={!editable || editing.rule?.source === 'config'}
          snapshot={snapshot}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  )
}

const CUSTOM_DEST = '__custom__'

function RuleDialog({
  initial,
  readOnly,
  snapshot,
  onClose
}: {
  initial?: SavedRequestRule | undefined
  readOnly: boolean
  snapshot: PlatformRequestsSnapshot
  onClose(): void
}) {
  const t = useTranslate('platform-requests')
  const actionId = React.useId()
  const [bot, setBot] = React.useState(initial?.bot || '*')
  const [kinds, setKinds] = React.useState<PlatformRequestKind[]>(initial ? [...initial.kinds] : [...ALL_KINDS])
  const [action, setAction] = React.useState<PlatformRequestAction>(initial?.action ?? 'agent')
  const [destination, setDestination] = React.useState(initial?.destination ?? 'owner')
  const [customDest, setCustomDest] = React.useState(false)
  const [comment, setComment] = React.useState(initial?.comment ?? '')
  const [matchComment, setMatchComment] = React.useState(initial?.matchComment ?? '')
  const [destOptions, setDestOptions] = React.useState<readonly DestinationOption[]>([])
  const [saving, setSaving] = React.useState(false)
  const [confirmDelete, setConfirmDelete] = React.useState(false)

  React.useEffect(() => {
    let active = true
    void callAction('platform-requests.destinations', { bot: bot === '*' ? undefined : bot })
      .then((res) => {
        if (!active) return
        setDestOptions(res.options)
        if (destination !== 'owner' && !res.options.some((opt) => opt.value === destination)) {
          setCustomDest(true)
        }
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
        destination: destination.trim() || 'owner',
        comment: comment.trim(),
        matchComment: matchComment.trim()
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
    if (!initial) return
    setSaving(true)
    try {
      await callAction('platform-requests.rule.delete', { id: initial.id })
      toast.success(t('common.deleted'))
      setConfirmDelete(false)
      onClose()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const selectedBot = snapshot.bots.find((item) => item.key === bot)
  const selectedDest = destOptions.find((item) => item.value === destination)
  const selectDestValue = customDest || !selectedDest ? CUSTOM_DEST : destination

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
              {readOnly ? t('rules.dialogView') : t(initial ? 'rules.dialogEdit' : 'rules.dialogCreate')}
            </DialogTitle>
            {readOnly && <DialogDescription>{t('rules.readOnlyHint')}</DialogDescription>}
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <Field className="gap-1.5">
              <FieldLabel>{t('rules.bot')}</FieldLabel>
              <Select value={bot} disabled={readOnly} onValueChange={(value) => value !== null && setBot(value)}>
                <SelectTrigger size="sm" className="w-full">
                  <SelectValue>
                    {bot === '*' ? (
                      <span className="inline-flex items-center gap-2">
                        <IconRobot className="size-3.5 text-muted-foreground" />
                        {t('common.anyBot')}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-2">
                        <BotAvatar bot={selectedBot} size={16} />
                        {selectedBot ? selectedBot.name : bot}
                      </span>
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="*">{t('common.anyBot')}</SelectItem>
                    {snapshot.bots.map((item) => (
                      <SelectItem key={item.key} value={item.key}>
                        <span className="inline-flex items-center gap-2">
                          <BotAvatar bot={item} size={16} />
                          <span>{item.name}</span>
                          <span className="text-xs text-muted-foreground">
                            {item.online ? t('common.online') : t('common.offline')}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <Field className="gap-1.5">
              <FieldLabel>{t('rules.kinds')}</FieldLabel>
              <div className="flex flex-wrap gap-2">
                {ALL_KINDS.map((kind) => {
                  const checked = kinds.includes(kind)
                  return (
                    <label
                      key={kind}
                      className={cn(
                        'inline-flex h-(--control-height-sm) cursor-pointer items-center gap-2 rounded-md border px-2.5 text-[12.5px] transition-colors',
                        checked ? 'border-primary/40 bg-primary/5 text-foreground' : 'text-muted-foreground hover:bg-muted/50',
                        readOnly && 'pointer-events-none opacity-60'
                      )}
                    >
                      <Checkbox checked={checked} disabled={readOnly} onCheckedChange={() => toggleKind(kind)} />
                      <span>{t(`kinds.${kind}`)}</span>
                    </label>
                  )
                })}
              </div>
            </Field>

            <Field className="gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FieldTitle id={actionId}>{t('rules.action')}</FieldTitle>
                <ToggleGroup
                  variant="outline"
                  size="sm"
                  spacing={0}
                  aria-labelledby={actionId}
                  disabled={readOnly}
                  value={[action]}
                  onValueChange={(next) => {
                    const picked = ALL_ACTIONS.find((item) => next.includes(item) && item !== action)
                    if (picked !== undefined) setAction(picked)
                  }}
                >
                  {ALL_ACTIONS.map((item) => {
                    const Icon = ACTION_ICON[item]
                    return (
                      <ToggleGroupItem key={item} value={item} className="gap-1.5 px-2.5">
                        <Icon className="size-3.5" />
                        {t(`actions.${item}`)}
                      </ToggleGroupItem>
                    )
                  })}
                </ToggleGroup>
              </div>
              <FieldDescription>{t(`actions.${action}Hint`)}</FieldDescription>
            </Field>

            {action === 'agent' && (
              <Field className="gap-1.5">
                <FieldLabel>{t('rules.destination')}</FieldLabel>
                <Select
                  value={selectDestValue}
                  disabled={readOnly}
                  onValueChange={(value) => {
                    if (value === null) return
                    if (value === CUSTOM_DEST) {
                      setCustomDest(true)
                      if (destination === 'owner') setDestination('')
                    } else {
                      setCustomDest(false)
                      setDestination(value)
                    }
                  }}
                >
                  <SelectTrigger size="sm" className="w-full">
                    <SelectValue>
                      {selectDestValue === CUSTOM_DEST
                        ? t('rules.destinationCustom')
                        : selectedDest?.label ?? t('common.ownerDest')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {destOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                      <SelectItem value={CUSTOM_DEST}>{t('rules.destinationCustom')}</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {selectDestValue === CUSTOM_DEST && (
                  <Input
                    className="h-(--control-height-sm) rounded-md font-mono text-xs"
                    disabled={readOnly}
                    value={destination}
                    onChange={(event) => setDestination(event.target.value)}
                    placeholder="satori:onebot:botId:user::ownerId"
                  />
                )}
              </Field>
            )}

            {(action === 'approve' || action === 'reject') && (
              <Field className="gap-1.5">
                <FieldLabel>{t(action === 'approve' ? 'rules.approveComment' : 'rules.rejectComment')}</FieldLabel>
                <Input
                  className="h-(--control-height-sm) rounded-md"
                  disabled={readOnly}
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                  placeholder={t('common.optional')}
                />
              </Field>
            )}

            <Field className="gap-1.5">
              <FieldLabel>{t('rules.matchComment')}</FieldLabel>
              <Input
                className="h-(--control-height-sm) rounded-md"
                disabled={readOnly}
                value={matchComment}
                onChange={(event) => setMatchComment(event.target.value)}
                placeholder={t('rules.matchCommentPlaceholder')}
              />
              <FieldDescription>{t('rules.matchCommentHint')}</FieldDescription>
            </Field>
          </div>

          <DialogFooter className="border-t px-5 py-3 sm:justify-between">
            <div>
              {!readOnly && initial && (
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
                <Button type="button" size="sm" disabled={saving || kinds.length === 0} onClick={() => void save()}>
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
            <AlertDialogTitle>{t('rules.deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('rules.deleteBody')}</AlertDialogDescription>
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
