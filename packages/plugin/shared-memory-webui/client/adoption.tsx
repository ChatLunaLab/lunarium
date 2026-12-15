import * as React from 'react'
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Field,
  FieldLabel,
  Input
} from '@chatluna/ui-kit'
import { apiErrorMessage, callAction, toast, useTranslate } from '@chatluna/ui-client/client'
import type { MemoryMigrationStrategy } from '@chatluna/memory'
import type { AdoptionPreview, SharingTargetKind } from 'chatluna-plugin-shared-memory'
import type { SharedMemorySnapshot } from '../src/types'

export function AdoptionTab({ snapshot }: { snapshot: SharedMemorySnapshot }) {
  const t = useTranslate('shared-memory')
  const [groupId, setGroupId] = React.useState(snapshot.groups[0]?.id ?? '')
  const [kind, setKind] = React.useState<SharingTargetKind>('guild')
  const [platform, setPlatform] = React.useState('onebot')
  const [targetId, setTargetId] = React.useState('')
  const [presetId, setPresetId] = React.useState('')
  const [preview, setPreview] = React.useState<AdoptionPreview>()
  const [sourceBot, setSourceBot] = React.useState('')
  const [strategy, setStrategy] = React.useState<MemoryMigrationStrategy>('merge-keep-target')
  const [removeSource, setRemoveSource] = React.useState(false)
  const [busy, setBusy] = React.useState(false)

  const runPreview = async () => {
    setBusy(true)
    try {
      const data = await callAction('shared-memory.adoption.preview', {
        groupId,
        target: { kind, platform: platform.trim(), id: targetId.trim() },
        presetId: presetId.trim() || undefined
      })
      setPreview(data)
      if (!sourceBot && data.members[0]) setSourceBot(data.members[0].bot)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const runApply = async () => {
    if (!preview || !sourceBot) return
    setBusy(true)
    try {
      const result = await callAction('shared-memory.adoption.apply', {
        groupId: preview.groupId,
        target: preview.target,
        sourceBot,
        presetId: preview.presetId,
        strategy,
        removeSource
      })
      toast.success(
        t('adoption.done', {
          created: result.memory?.created ?? 0,
          overwritten: result.memory?.overwritten ?? 0,
          skipped: result.memory?.skipped ?? 0,
          chatState: t(result.characterChat?.migrated ? 'adoption.chatMigrated' : 'adoption.chatUnchanged')
        })
      )
      await runPreview()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('adoption.title')}</CardTitle>
          <CardDescription>{t('adoption.desc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field>
              <FieldLabel>{t('adoption.group')}</FieldLabel>
              <select
                className="h-9 rounded-md border bg-background px-2.5 text-sm"
                value={groupId}
                onChange={(e) => {
                  setGroupId(e.target.value)
                  setPreview(undefined)
                }}
              >
                {snapshot.groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name || group.id}
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel>{t('adoption.kind')}</FieldLabel>
              <select
                className="h-9 rounded-md border bg-background px-2.5 text-sm"
                value={kind}
                onChange={(e) => setKind(e.target.value === 'direct' ? 'direct' : 'guild')}
              >
                <option value="guild">{t('adoption.guild')}</option>
                <option value="direct">{t('adoption.direct')}</option>
              </select>
            </Field>
            <Field>
              <FieldLabel>{t('adoption.platform')}</FieldLabel>
              <Input value={platform} onChange={(e) => setPlatform(e.target.value)} placeholder="onebot" />
            </Field>
            <Field>
              <FieldLabel>{t('adoption.targetId')}</FieldLabel>
              <Input value={targetId} onChange={(e) => setTargetId(e.target.value)} placeholder="123456" />
            </Field>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <Field className="min-w-56 flex-1">
              <FieldLabel>{t('adoption.preset')}</FieldLabel>
              <Input value={presetId} onChange={(e) => setPresetId(e.target.value)} placeholder="*" />
            </Field>
            <Button
              disabled={busy || !groupId || platform.trim() === '' || targetId.trim() === ''}
              onClick={() => void runPreview()}
            >
              {t('adoption.preview')}
            </Button>
          </div>
        </CardContent>
      </Card>

      {preview && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <span>{preview.groupName}</span>
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{preview.sharedConversationKey}</code>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Alert variant={preview.hasConflicts ? 'destructive' : 'default'}>
              <AlertDescription>{t(preview.hasConflicts ? 'adoption.conflictWarn' : 'adoption.noConflict')}</AlertDescription>
            </Alert>

            <div className="divide-y rounded-md border">
              {preview.members.map((member) => (
                <div key={member.bot} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                  <div className="space-y-0.5">
                    <div className="font-mono font-medium">{member.bot}</div>
                    {member.characterChatPlan?.sourcePreview && (
                      <p className="text-xs text-muted-foreground">{member.characterChatPlan.sourcePreview}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {member.memoryPlan && (
                      <Badge variant="secondary">
                        memory: {member.memoryPlan.sourceCount} → {member.memoryPlan.targetCount} (conflicts:{' '}
                        {member.memoryPlan.conflicts.length})
                      </Badge>
                    )}
                    {member.characterChatPlan && (
                      <Badge variant={member.characterChatPlan.conflict ? 'destructive' : 'outline'}>
                        chat: {member.characterChatPlan.hasSource ? 'yes' : 'empty'}
                      </Badge>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {snapshot.canManage && preview.members.length > 0 && (
              <div className="space-y-3 border-t pt-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel>{t('adoption.sourceBot')}</FieldLabel>
                    <select
                      className="h-9 rounded-md border bg-background px-2.5 text-sm font-mono"
                      value={sourceBot}
                      onChange={(e) => setSourceBot(e.target.value)}
                    >
                      {preview.members.map((member) => (
                        <option key={member.bot} value={member.bot}>
                          {member.bot}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field>
                    <FieldLabel>{t('adoption.strategy')}</FieldLabel>
                    <select
                      className="h-9 rounded-md border bg-background px-2.5 text-sm"
                      value={strategy}
                      onChange={(e) => {
                        const val = e.target.value
                        if (val === 'merge-keep-target' || val === 'merge-keep-source' || val === 'replace') {
                          setStrategy(val)
                        }
                      }}
                    >
                      <option value="merge-keep-target">{t('adoption.keepTarget')}</option>
                      <option value="merge-keep-source">{t('adoption.keepSource')}</option>
                      <option value="replace">{t('adoption.replace')}</option>
                    </select>
                  </Field>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox checked={removeSource} onCheckedChange={(v) => setRemoveSource(v === true)} />
                  <span>{t('adoption.removeSource')}</span>
                </label>

                <div className="flex justify-end">
                  <Button disabled={busy || !sourceBot} onClick={() => void runApply()}>
                    {t('adoption.apply')}
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
