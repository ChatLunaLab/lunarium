import type { Context } from 'cordis'
import type {} from 'koishi'
import type SharedMemoryService from './service'

interface PreviewOptions {
  preset?: string
}

interface AdoptOptions {
  preset?: string
  strategy?: string
  remove?: boolean
}

/** Optional Koishi commands for inspecting sharing groups, previewing conflicts, and adopting existing data. */
export function registerSharedMemoryCommands(ctx: Context, service: SharedMemoryService): void {
  ctx.inject(['koishi'], (scoped) => {
    const cmd = scoped.command('shared-memory', '管理多机器人共享记忆与人物印象', { authority: 5 })

    cmd.subcommand('.list', '列出所有共享组与跨账号用户映射', { authority: 5 }).action(() => {
      const groups = service.listGroups()
      const bindings = service.listUserBindings()
      const lines: string[] = []
      if (groups.length === 0) {
        lines.push('暂无共享组。')
      } else {
        lines.push('【共享组】')
        for (const group of groups) {
          const flags = [
            group.shares.memory ? '记忆' : '',
            group.shares.characterMemory ? '角色记忆' : '',
            group.shares.impression ? '印象' : ''
          ]
            .filter(Boolean)
            .join('/')
          lines.push(
            `- ${group.id}${group.name ? ` (${group.name})` : ''} [${group.enabled ? '启用' : '停用'}] bots=[${group.bots.join(', ')}] 共享=${flags || '无'} 范围=${group.scopeMode}`
          )
        }
      }
      if (bindings.length > 0) {
        lines.push('', '【跨账号用户映射】')
        for (const binding of bindings) {
          const accounts = binding.accounts
            .map((a) => (a.selfId ? `${a.platform}:${a.selfId}:${a.userId}` : `${a.platform}:${a.userId}`))
            .join(', ')
          lines.push(
            `- ${binding.id}${binding.label ? ` (${binding.label})` : ''} → ${binding.canonicalPlatform}:${binding.canonicalUserId} ← [${accounts}]`
          )
        }
      }
      return lines.join('\n')
    })

    cmd
      .subcommand(
        '.preview <groupId:string> <kind:string> <platform:string> <targetId:string>',
        '预览存量数据冲突（不写入）',
        { authority: 5 }
      )
      .option('preset', '-p <preset:string> 指定预设 ID')
      .action(
        async (
          { options }: { options?: PreviewOptions },
          groupId?: string,
          kind?: string,
          platform?: string,
          targetId?: string
        ) => {
          if (!groupId || !platform || !targetId) return '参数不完整。'
          if (kind !== 'guild' && kind !== 'direct') return 'kind 必须是 guild 或 direct。'
          const preview = await service.previewAdoption(groupId, { kind, platform, id: targetId }, options?.preset)
          const lines = [
            `共享组：${preview.groupName} (${preview.groupId})`,
            `共享键：${preview.sharedConversationKey}`,
            `预设：${preview.presetId}`,
            `冲突检测：${preview.hasConflicts ? '存在冲突，请谨慎选择策略' : '无冲突'}`
          ]
          for (const member of preview.members) {
            const memCount = member.memoryPlan?.sourceCount ?? 0
            const memTarget = member.memoryPlan?.targetCount ?? 0
            const memConflicts = member.memoryPlan?.conflicts.length ?? 0
            const chatState = member.characterChatPlan?.hasSource ? '有角色记忆' : '无角色记忆'
            lines.push(
              `- ${member.bot}: 记忆 ${memCount} 条（目标已有 ${memTarget}，冲突 ${memConflicts}），${chatState}`
            )
          }
          return lines.join('\n')
        }
      )

    cmd
      .subcommand(
        '.adopt <groupId:string> <kind:string> <platform:string> <targetId:string> <sourceBot:string>',
        '将指定机器人的存量记忆接入共享组',
        { authority: 5 }
      )
      .option('preset', '-p <preset:string> 指定预设 ID')
      .option('strategy', '-s <strategy:string> 策略：merge-keep-target | merge-keep-source | replace', {
        fallback: 'merge-keep-target'
      })
      .option('remove', '-r 迁移后删除源范围条目', { fallback: false })
      .action(
        async (
          { options }: { options?: AdoptOptions },
          groupId?: string,
          kind?: string,
          platform?: string,
          targetId?: string,
          sourceBot?: string
        ) => {
          if (!groupId || !platform || !targetId || !sourceBot) return '参数不完整。'
          if (kind !== 'guild' && kind !== 'direct') return 'kind 必须是 guild 或 direct。'
          const strategy = options?.strategy
          if (strategy !== 'merge-keep-target' && strategy !== 'merge-keep-source' && strategy !== 'replace') {
            return 'strategy 必须是 merge-keep-target、merge-keep-source 或 replace。'
          }
          const result = await service.adoptChatData({
            groupId,
            target: { kind, platform, id: targetId },
            sourceBot,
            presetId: options?.preset,
            strategy,
            removeSource: options?.remove === true
          })
          return [
            `已将 ${result.sourceBot} 的存量数据接入 ${result.sharedConversationKey}`,
            result.memory
              ? `长期记忆：新增 ${result.memory.created}，覆盖 ${result.memory.overwritten}，跳过 ${result.memory.skipped}，移除源 ${result.memory.removed}`
              : '长期记忆：未启用',
            result.characterChat
              ? `角色聊天记忆：${result.characterChat.migrated ? '已迁移' : '未变更'}${result.characterChat.overwritten ? '（覆盖目标）' : ''}`
              : '角色聊天记忆：未启用'
          ].join('\n')
        }
      )
  })
}
