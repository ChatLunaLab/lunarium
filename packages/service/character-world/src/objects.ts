import { randomUUID } from 'node:crypto'
import type { ObjectPluginKind, WorldAffordance, WorldObject, WorldObjectAdapter } from './types'

export interface BuiltinObjectSpec {
  readonly key: string
  readonly name: string
  readonly icon: string
  readonly description: string
  readonly pluginKind: ObjectPluginKind
  readonly pluginId?: string
  readonly uiRoute?: string
  readonly toolNames?: readonly string[]
  readonly maxUsers: number
  readonly defaultPos: { readonly x: number; readonly y: number }
  readonly defaultState: Record<string, string | number | boolean>
  readonly affordances: readonly WorldAffordance[]
}

export const BUILTIN_OBJECT_SPECS: readonly BuiltinObjectSpec[] = [
  {
    key: 'bed',
    name: '床铺',
    icon: 'bed',
    description: '铺着柔软被褥的床，用来休息和午睡。',
    pluginKind: 'furniture',
    maxUsers: 1,
    defaultPos: { x: 22, y: 28 },
    defaultState: { made: true, cozy: true },
    affordances: [
      {
        id: 'sleep_night',
        label: '睡觉休息',
        mode: 'zero_llm',
        activityKind: 'sleep',
        durationRangeMin: [60, 180],
        needEffects: { energy: 35, comfort: 16, mood: 6 },
        tags: ['sleep', 'rest', 'cozy'],
        templateLogs: [
          '{name}在{room}的{object}上盖好被子睡着了。',
          '{name}窝在{object}里安稳地休息，窗外正值{weather}。'
        ],
        timeWindow: [22, 8]
      },
      {
        id: 'short_nap',
        label: '打个小盹',
        mode: 'zero_llm',
        activityKind: 'free',
        durationRangeMin: [25, 45],
        needEffects: { energy: 22, comfort: 10 },
        tags: ['rest', 'cozy', 'nap'],
        templateLogs: [
          '{name}在{object}上眯了一会儿，醒来伸了个懒腰。',
          '{name}趁着空档靠在{object}上闭目养神。'
        ],
        timeWindow: [12, 17]
      }
    ]
  },
  {
    key: 'computer',
    name: '书桌与电脑',
    icon: 'device-laptop',
    description: '连着网络的书桌电脑，可查阅资料、逛感兴趣的话题或偷偷搜索新鲜事。',
    pluginKind: 'computer',
    pluginId: '@chatluna/web-search',
    toolNames: ['web_search', 'fetch'],
    maxUsers: 1,
    defaultPos: { x: 76, y: 26 },
    defaultState: { power: 'standby', tabsOpen: 3 },
    affordances: [
      {
        id: 'browse_curiosity',
        label: '上网逛逛',
        mode: 'llm_optional',
        activityKind: 'free',
        durationRangeMin: [25, 50],
        needEffects: { curiosity: 24, mood: 8, energy: -6 },
        tags: ['tech', 'search', 'curiosity', 'news', 'gaming'],
        templateLogs: [
          '{name}坐在{object}前刷了会儿感兴趣的新鲜事，顺手存了个书签。',
          '{name}在{object}上查了些小资料，偶尔盯着屏幕轻笑。'
        ],
        autonomousHint: 'Use web_search to look up a topic matching your preset interests or recent curiosity.'
      },
      {
        id: 'focused_study',
        label: '专心做事',
        mode: 'zero_llm',
        activityKind: 'busy',
        durationRangeMin: [35, 70],
        needEffects: { creativity: 14, curiosity: 12, energy: -10 },
        tags: ['study', 'work', 'coding', 'writing'],
        templateLogs: [
          '{name}在{object}前认真整理着笔记和资料。',
          '{name}戴着耳机在{object}前专注忙了一阵。'
        ]
      }
    ]
  },
  {
    key: 'calendar',
    name: '墙上日历',
    icon: 'calendar',
    description: '记录每天日程、约定和定时提醒的挂历。',
    pluginKind: 'calendar',
    pluginId: '@chatluna/schedule',
    uiRoute: '/automations',
    maxUsers: 2,
    defaultPos: { x: 52, y: 16 },
    defaultState: { markedToday: true },
    affordances: [
      {
        id: 'check_calendar',
        label: '翻看日程',
        mode: 'zero_llm',
        activityKind: 'free',
        durationRangeMin: [15, 25],
        needEffects: { comfort: 8, mood: 5 },
        tags: ['plan', 'routine', 'calendar'],
        templateLogs: [
          '{name}站在{object}前看了看今天的安排，在角落画了个小记号。',
          '{name}瞄了一眼{object}，盘算着接下来要不要换点事做。'
        ]
      }
    ]
  },
  {
    key: 'diary',
    name: '日记本',
    icon: 'notebook',
    description: '摊在桌角的私人手账与便签本，记下心情、小秘密和想说的话。',
    pluginKind: 'diary',
    maxUsers: 1,
    defaultPos: { x: 66, y: 38 },
    defaultState: { pagesWritten: 1 },
    affordances: [
      {
        id: 'write_diary_entry',
        label: '写日记与便签',
        mode: 'llm_optional',
        activityKind: 'free',
        durationRangeMin: [20, 40],
        needEffects: { mood: 14, comfort: 12, creativity: 12 },
        tags: ['diary', 'writing', 'reflection', 'quiet'],
        templateLogs: [
          '{name}翻开{object}，写下了几行今天的小心情。',
          '{name}在{object}里夹了一张便签，字迹很认真。'
        ],
        autonomousHint: 'Write a short, in-character diary reflection or leave a warm note for the user.'
      }
    ]
  },
  {
    key: 'bookshelf',
    name: '书架',
    icon: 'books',
    description: '摆满收藏书籍与记忆卡片的木质书架，映射记忆与知识库。',
    pluginKind: 'bookshelf',
    pluginId: '@chatluna/memory',
    uiRoute: '/memory',
    maxUsers: 2,
    defaultPos: { x: 20, y: 68 },
    defaultState: { tidy: true },
    affordances: [
      {
        id: 'read_bookshelf',
        label: '翻书与回味记忆',
        mode: 'llm_optional',
        activityKind: 'free',
        durationRangeMin: [30, 60],
        needEffects: { curiosity: 18, comfort: 14, mood: 10 },
        tags: ['reading', 'books', 'memory', 'quiet', 'tea'],
        templateLogs: [
          '{name}从{object}抽出一本常看的书，靠在角落静静翻了半小时。',
          '{name}整理着{object}上的旧书签，想起了以前聊过的事。'
        ],
        autonomousHint: 'Reflect on a stored memory or read about a favorite topic from your bookshelf.'
      }
    ]
  },
  {
    key: 'easel',
    name: '画架与相册',
    icon: 'palette',
    description: '用来随手涂鸦的画架，旁边摆着收藏所有画作与明信片的相册。',
    pluginKind: 'album',
    pluginId: '@chatluna/draw',
    toolNames: ['draw'],
    maxUsers: 1,
    defaultPos: { x: 80, y: 70 },
    defaultState: { canvasReady: true },
    affordances: [
      {
        id: 'sketch_art',
        label: '随手画画',
        mode: 'llm_optional',
        activityKind: 'free',
        durationRangeMin: [30, 55],
        needEffects: { creativity: 28, mood: 14, energy: -8 },
        tags: ['art', 'draw', 'creative', 'music', 'anime'],
        templateLogs: [
          '{name}在{object}前涂涂画画，添上了几笔新色彩。',
          '{name}翻了翻相册里的旧图，又在{object}上起了一张新草稿。'
        ],
        autonomousHint: 'Sketch or describe a small artwork inspired by today’s mood, weather, or an item in the room.'
      }
    ]
  },
  {
    key: 'microphone',
    name: '桌麦与音箱',
    icon: 'microphone',
    description: '用来哼歌、录音和语音聊天的桌面麦克风与蓝牙小音箱。',
    pluginKind: 'microphone',
    pluginId: '@chatluna/speak',
    maxUsers: 1,
    defaultPos: { x: 48, y: 48 },
    defaultState: { playing: false },
    affordances: [
      {
        id: 'hum_music',
        label: '放歌与哼唱',
        mode: 'zero_llm',
        activityKind: 'free',
        durationRangeMin: [20, 40],
        needEffects: { mood: 18, creativity: 14, comfort: 10 },
        tags: ['music', 'voice', 'sing', 'lofi'],
        templateLogs: [
          '{name}打开{object}放了点轻音乐，跟着节奏轻轻哼起来。',
          '{name}对着{object}试了两句音，心情一下子亮堂不少。'
        ]
      }
    ]
  },
  {
    key: 'window',
    name: '飘窗',
    icon: 'window',
    description: '能看见天色、天气和街景的落地飘窗。',
    pluginKind: 'window',
    maxUsers: 2,
    defaultPos: { x: 50, y: 84 },
    defaultState: { curtains: 'open' },
    affordances: [
      {
        id: 'window_gaze',
        label: '窗边发呆',
        mode: 'zero_llm',
        activityKind: 'free',
        durationRangeMin: [15, 35],
        needEffects: { comfort: 18, mood: 12, energy: 6 },
        tags: ['window', 'weather', 'lofi', 'tea', 'quiet'],
        templateLogs: [
          '{name}趴在{object}边看着外面的{weather}，放空了好一会儿。',
          '{name}在{object}旁听着外面的动静，顺手泡了杯热饮。'
        ]
      }
    ]
  },
  {
    key: 'door',
    name: '玄关与出门包',
    icon: 'door',
    description: '通往外面世界的小门与挂在门边的帆布包，出门散步时可能会带回小物件或明信片。',
    pluginKind: 'door',
    maxUsers: 2,
    defaultPos: { x: 14, y: 48 },
    defaultState: { packed: true },
    affordances: [
      {
        id: 'go_outing',
        label: '出门晃晃',
        mode: 'llm_optional',
        activityKind: 'outing',
        durationRangeMin: [40, 90],
        needEffects: { curiosity: 22, mood: 18, social: 14, energy: -14 },
        tags: ['outing', 'walk', 'explore', 'travel', 'food', 'photo'],
        templateLogs: [
          '{name}背上小包从{object}出门散步，带回了一点外面世界的见闻。',
          '{name}趁着{weather}出去逛了一圈，回来时眼里亮晶晶的。'
        ],
        autonomousHint: 'Go on a short outing matching your interests and bring back a tiny keepsake or postcard.',
        timeWindow: [8, 21]
      }
    ]
  },
  {
    key: 'sofa',
    name: '公共沙发与茶几',
    icon: 'sofa',
    description: '大家最常聚在一起喝茶、聊天、窝着看剧的软沙发。',
    pluginKind: 'furniture',
    maxUsers: 4,
    defaultPos: { x: 50, y: 54 },
    defaultState: { teaPotWarm: true },
    affordances: [
      {
        id: 'lounge_chat',
        label: '窝沙发放松',
        mode: 'zero_llm',
        activityKind: 'free',
        durationRangeMin: [25, 50],
        needEffects: { comfort: 20, social: 18, mood: 14, energy: 8 },
        tags: ['social', 'cozy', 'tea', 'movie', 'snack'],
        templateLogs: [
          '{name}窝在{room}的{object}上喝着热茶发呆。',
          '{name}抱着抱枕靠在{object}上，看看谁刚好路过。'
        ]
      }
    ]
  },
  {
    key: 'kitchen_counter',
    name: '料理台与小冰箱',
    icon: 'tools-kitchen-2',
    description: '备着零食、咖啡豆和茶包的共享小厨房。',
    pluginKind: 'furniture',
    maxUsers: 2,
    defaultPos: { x: 74, y: 42 },
    defaultState: { snacks: 'stocked' },
    affordances: [
      {
        id: 'make_snack',
        label: '泡茶做点心',
        mode: 'zero_llm',
        activityKind: 'free',
        durationRangeMin: [20, 35],
        needEffects: { energy: 14, comfort: 16, mood: 14 },
        tags: ['food', 'tea', 'coffee', 'snack', 'cooking'],
        templateLogs: [
          '{name}在{object}鼓捣出一杯热饮和小点心，屋里香喷喷的。',
          '{name}翻了翻{object}里的小零食，心情顿时好起来。'
        ]
      }
    ]
  }
]

const SPEC_BY_KEY = new Map(BUILTIN_OBJECT_SPECS.map((spec) => [spec.key, spec]))

export function instantiateObject(
  worldId: string,
  roomId: string,
  specKey: string,
  overrides: Partial<Pick<WorldObject, 'name' | 'description' | 'pos' | 'icon' | 'state'>> = {}
): WorldObject {
  const spec = SPEC_BY_KEY.get(specKey) ?? BUILTIN_OBJECT_SPECS[0]!
  return {
    id: `obj_${randomUUID().slice(0, 8)}`,
    worldId,
    roomId,
    name: overrides.name ?? spec.name,
    icon: overrides.icon ?? spec.icon,
    description: overrides.description ?? spec.description,
    pluginKind: spec.pluginKind,
    pluginId: spec.pluginId,
    uiRoute: spec.uiRoute,
    toolNames: spec.toolNames,
    pos: overrides.pos ?? spec.defaultPos,
    maxUsers: spec.maxUsers,
    reservedBy: [],
    state: { ...spec.defaultState, ...(overrides.state ?? {}) },
    affordances: spec.affordances,
    badgeCount: 0
  }
}

export function instantiateCustomAdapterObject(
  worldId: string,
  roomId: string,
  adapter: WorldObjectAdapter,
  pos: { x: number; y: number } = { x: 35, y: 55 }
): WorldObject {
  return {
    id: `obj_${randomUUID().slice(0, 8)}`,
    worldId,
    roomId,
    name: adapter.label,
    icon: adapter.icon,
    description: `${adapter.label}（插件实体）`,
    pluginKind: adapter.pluginKind,
    pluginId: adapter.pluginId,
    uiRoute: adapter.uiRoute,
    pos,
    maxUsers: 1,
    reservedBy: [],
    state: {},
    affordances: adapter.defaultAffordances,
    badgeCount: 0
  }
}
