import { randomUUID } from 'node:crypto'
import type { ObjectPluginKind, WorldAffordance, WorldObject, WorldObjectAdapter, WorldObjectBinding } from './types'
import { type LayoutHint, layoutRoom } from './layout'

export interface BuiltinObjectSpec {
  readonly key: string
  readonly name: string
  readonly icon: string
  readonly description: string
  readonly pluginKind: ObjectPluginKind
  readonly pluginId?: string
  readonly uiRoute?: string
  readonly toolNames?: readonly string[]
  readonly defaultBinding?: WorldObjectBinding
  readonly maxUsers: number
  readonly layout: LayoutHint
  readonly defaultState: Record<string, string | number | boolean>
  readonly affordances: readonly WorldAffordance[]
}

export const BUILTIN_OBJECT_SPECS: readonly BuiltinObjectSpec[] = [
  {
    key: 'bed',
    name: '床铺',
    icon: 'bed',
    description: '铺着柔软被褥的床，用来安心睡觉和午间小憩。',
    pluginKind: 'furniture',
    defaultBinding: { mode: 'rule' },
    maxUsers: 1,
    layout: { mount: 'floor', w: 2, d: 3, zone: 'corner' },
    defaultState: { made: true, cozy: true },
    affordances: [
      {
        id: 'sleep_night',
        label: '睡觉休息',
        mode: 'zero_llm',
        activityKind: 'sleep',
        durationRangeMin: [180, 480],
        needEffects: { energy: 18, comfort: 12, mood: 4 },
        tags: ['sleep', 'rest', 'cozy'],
        templateLogs: [
          '{name}在{room}的{object}上盖好被子睡着了，窗外正值{weather}。',
          '{name}关掉灯窝进{object}里安稳休息。'
        ]
      },
      {
        id: 'short_nap',
        label: '午间小憩',
        mode: 'zero_llm',
        activityKind: 'free',
        durationRangeMin: [25, 45],
        needEffects: { energy: 16, comfort: 10 },
        tags: ['rest', 'cozy', 'nap'],
        templateLogs: [
          '{name}在{object}上眯了一会儿，醒来伸了个懒腰。',
          '{name}趁着午后空档靠在{object}上闭目养神。'
        ],
        timeWindow: [12, 16]
      }
    ]
  },
  {
    key: 'computer',
    name: '书桌与电脑',
    icon: 'device-laptop',
    description: '连着网络的书桌电脑；可绑定真实设备/工具，或由世界模拟模型实时维护屏幕状态与浏览内容。',
    pluginKind: 'computer',
    pluginId: '@chatluna/web-search',
    toolNames: ['web_search', 'fetch'],
    defaultBinding: { mode: 'simulator', fallbackMode: 'rule' },
    maxUsers: 1,
    layout: { mount: 'floor', w: 2, d: 1, zone: 'wall' },
    defaultState: {
      power: 'standby',
      activeApp: '待机锁屏',
      screenSummary: '屏幕暗着，桌面贴着几张便签和常看的收藏夹'
    },
    affordances: [
      {
        id: 'browse_curiosity',
        label: '用电脑查点新鲜事',
        mode: 'llm_optional',
        activityKind: 'free',
        durationRangeMin: [30, 55],
        needEffects: { curiosity: 22, mood: 8, energy: -5 },
        tags: ['tech', 'search', 'curiosity', 'news', 'gaming'],
        templateLogs: [
          '{name}打开{object}刷了会儿感兴趣的新鲜事，顺手存了个书签。',
          '{name}在{object}上翻看常逛的站点和收藏夹。'
        ],
        autonomousHint: 'Use the computer to look up something matching your preset interests or recent curiosity.'
      },
      {
        id: 'focused_study',
        label: '在电脑前专心做事',
        mode: 'llm_optional',
        activityKind: 'busy',
        durationRangeMin: [40, 75],
        needEffects: { creativity: 14, curiosity: 10, energy: -8 },
        tags: ['study', 'work', 'coding', 'writing'],
        templateLogs: [
          '{name}在{object}前认真整理着笔记和资料。',
          '{name}戴着耳机在{object}前专注忙了一阵。'
        ]
      }
    ]
  },
  {
    key: 'phone',
    name: '手机',
    icon: 'device-mobile',
    description: '随身带着的手机，可以用来刷群聊、看动态、点外卖或回消息。',
    pluginKind: 'phone',
    defaultBinding: { mode: 'simulator', fallbackMode: 'rule' },
    maxUsers: 1,
    layout: { mount: 'floor', w: 1, d: 1, zone: 'near:bed' },
    defaultState: {
      battery: 86,
      screenSummary: '锁屏上有几条未读群消息和外卖收藏夹'
    },
    affordances: [
      {
        id: 'scroll_phone',
        label: '窝着刷手机',
        mode: 'llm_optional',
        activityKind: 'free',
        durationRangeMin: [20, 40],
        needEffects: { social: 14, curiosity: 12, mood: 8, energy: -3 },
        tags: ['phone', 'chat', 'social', 'group', 'casual'],
        templateLogs: [
          '{name}捧着{object}刷了一会儿消息和动态。',
          '{name}滑着{object}看看群里有没有新乐子。'
        ],
        autonomousHint: 'Browse chat groups or social feeds quietly on your phone.'
      },
      {
        id: 'order_takeout',
        label: '手机点外卖',
        mode: 'llm_optional',
        activityKind: 'free',
        durationRangeMin: [15, 25],
        needEffects: { mood: 10, comfort: 6 },
        tags: ['food', 'meal', 'delivery', 'takeout', 'hungry'],
        templateLogs: [
          '{name}在{object}上挑了半天外卖店，满意地下了一单。',
          '{name}嘴馋了，拿着{object}点了一份想吃的外卖。'
        ],
        timeWindow: [7, 23]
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
    defaultBinding: { mode: 'rule' },
    maxUsers: 2,
    layout: { mount: 'wall', side: 'north', w: 1 },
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
    defaultBinding: { mode: 'simulator', fallbackMode: 'rule' },
    maxUsers: 1,
    layout: { mount: 'floor', w: 1, d: 1, zone: 'near:computer' },
    defaultState: { pagesWritten: 1, lastEntry: '刚安顿好房间' },
    affordances: [
      {
        id: 'write_diary_entry',
        label: '写日记与便签',
        mode: 'llm_optional',
        activityKind: 'free',
        durationRangeMin: [25, 45],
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
    defaultBinding: { mode: 'simulator', fallbackMode: 'rule' },
    maxUsers: 2,
    layout: { mount: 'floor', w: 2, d: 1, zone: 'wall' },
    defaultState: { tidy: true, currentBook: '常看的小说与随笔' },
    affordances: [
      {
        id: 'read_bookshelf',
        label: '翻书与回味记忆',
        mode: 'llm_optional',
        activityKind: 'free',
        durationRangeMin: [35, 65],
        needEffects: { curiosity: 16, comfort: 14, mood: 10 },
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
    defaultBinding: { mode: 'simulator', fallbackMode: 'rule' },
    maxUsers: 1,
    layout: { mount: 'floor', w: 1, d: 1, zone: 'corner' },
    defaultState: { canvasReady: true, currentCanvas: '空白速写纸' },
    affordances: [
      {
        id: 'sketch_art',
        label: '随手画画',
        mode: 'llm_optional',
        activityKind: 'free',
        durationRangeMin: [35, 60],
        needEffects: { creativity: 24, mood: 14, energy: -6 },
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
    defaultBinding: { mode: 'rule' },
    maxUsers: 1,
    layout: { mount: 'floor', w: 1, d: 1 },
    defaultState: { playing: false, nowPlaying: '未播放' },
    affordances: [
      {
        id: 'hum_music',
        label: '放歌与哼唱',
        mode: 'zero_llm',
        activityKind: 'free',
        durationRangeMin: [25, 45],
        needEffects: { mood: 16, creativity: 12, comfort: 10 },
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
    defaultBinding: { mode: 'rule' },
    maxUsers: 2,
    layout: { mount: 'wall', side: 'north', w: 2 },
    defaultState: { curtains: 'open' },
    affordances: [
      {
        id: 'window_gaze',
        label: '窗边发呆',
        mode: 'zero_llm',
        activityKind: 'free',
        durationRangeMin: [20, 40],
        needEffects: { comfort: 16, mood: 12, energy: 5 },
        tags: ['window', 'weather', 'lofi', 'tea', 'quiet'],
        templateLogs: [
          '{name}趴在{object}边看着外面的{weather}，放空了好一会儿。',
          '{name}在{object}旁听着外面的动静，顺手喝了口热饮。'
        ]
      }
    ]
  },
  {
    key: 'door',
    name: '玄关与大门',
    icon: 'door',
    description: '通往外面世界的小门与挂在门边的帆布包；外卖送达也会先放在这里。',
    pluginKind: 'door',
    defaultBinding: { mode: 'simulator', fallbackMode: 'rule' },
    maxUsers: 2,
    layout: { mount: 'wall', side: 'west', w: 1 },
    defaultState: { packed: true, deliveryWaiting: false },
    affordances: [
      {
        id: 'go_outing',
        label: '出门晃晃',
        mode: 'llm_optional',
        activityKind: 'outing',
        durationRangeMin: [45, 90],
        needEffects: { curiosity: 20, mood: 16, social: 14, energy: -12 },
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
    defaultBinding: { mode: 'rule' },
    maxUsers: 4,
    layout: { mount: 'floor', w: 3, d: 1, zone: 'center' },
    defaultState: { teaPotWarm: true },
    affordances: [
      {
        id: 'lounge_chat',
        label: '窝沙发放松',
        mode: 'zero_llm',
        activityKind: 'free',
        durationRangeMin: [30, 55],
        needEffects: { comfort: 18, social: 16, mood: 12, energy: 8 },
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
    description: '备着零食、食材、咖啡豆和茶包的小厨房，可以自己做饭或找点吃的。',
    pluginKind: 'furniture',
    defaultBinding: { mode: 'simulator', fallbackMode: 'rule' },
    maxUsers: 2,
    layout: { mount: 'floor', w: 3, d: 1, zone: 'wall' },
    defaultState: { snacks: 'stocked', fridgeSummary: '牛奶、鸡蛋、布丁、吐司和几袋茶包' },
    affordances: [
      {
        id: 'cook_meal',
        label: '做顿简餐吃',
        mode: 'llm_optional',
        activityKind: 'free',
        durationRangeMin: [25, 45],
        needEffects: { hunger: 45, comfort: 14, mood: 12, energy: 8 },
        tags: ['food', 'meal', 'cooking', 'hungry'],
        templateLogs: [
          '{name}在{object}忙活了一阵，端出热腾腾的一顿饭吃得心满意足。',
          '{name}翻了翻冰箱里的食材，给自己做了顿简单又暖胃的饭。'
        ],
        timeWindow: [7, 22]
      },
      {
        id: 'make_snack',
        label: '泡饮吃小点心',
        mode: 'zero_llm',
        activityKind: 'free',
        durationRangeMin: [15, 25],
        needEffects: { hunger: 22, energy: 8, comfort: 12, mood: 10 },
        tags: ['food', 'tea', 'coffee', 'snack', 'hungry'],
        templateLogs: [
          '{name}在{object}鼓捣出一杯热饮和小点心，屋里香喷喷的。',
          '{name}翻了翻{object}里的小零食，心情顿时好起来。'
        ],
        timeWindow: [7, 24]
      }
    ]
  }
]

const SPEC_BY_KEY = new Map(BUILTIN_OBJECT_SPECS.map((spec) => [spec.key, spec]))

export function instantiateObject(
  worldId: string,
  roomId: string,
  specKey: string,
  overrides: Partial<Pick<WorldObject, 'name' | 'description' | 'pos' | 'icon' | 'state' | 'binding'>> = {}
): WorldObject {
  const spec = SPEC_BY_KEY.get(specKey)
  if (!spec) throw new Error(`Unknown object spec: ${specKey}`)
  return {
    id: `obj_${randomUUID().slice(0, 8)}`,
    worldId,
    roomId,
    specKey: spec.key,
    name: overrides.name ?? spec.name,
    icon: overrides.icon ?? spec.icon,
    description: overrides.description ?? spec.description,
    pluginKind: spec.pluginKind,
    pluginId: spec.pluginId,
    uiRoute: spec.uiRoute,
    toolNames: spec.toolNames,
    binding: overrides.binding ?? spec.defaultBinding,
    pos: overrides.pos ?? { x: 50, y: 50 },
    maxUsers: spec.maxUsers,
    reservedBy: [],
    state: { ...spec.defaultState, ...overrides.state },
    affordances: spec.affordances,
    badgeCount: 0
  }
}

const FALLBACK_LAYOUT: LayoutHint = { mount: 'floor', w: 1, d: 1 }

/** Re-places every object of one room with the layout solver; the same seed yields the same arrangement. */
export function arrangeObjects(seed: string, objects: readonly WorldObject[]): WorldObject[] {
  const layout = layoutRoom(
    seed,
    objects.map((obj) => {
      const spec = obj.specKey ? SPEC_BY_KEY.get(obj.specKey) : undefined
      return { id: obj.id, key: spec?.key ?? obj.pluginKind, ...(spec?.layout ?? FALLBACK_LAYOUT) }
    })
  )
  return objects.map((obj) => ({ ...obj, pos: layout.get(obj.id) ?? obj.pos }))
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
    description: `${adapter.label}（由插件扩展）`,
    pluginKind: adapter.pluginKind,
    pluginId: adapter.pluginId,
    uiRoute: adapter.uiRoute,
    binding: { mode: 'rule' },
    pos,
    maxUsers: 1,
    reservedBy: [],
    state: {},
    affordances: adapter.defaultAffordances,
    badgeCount: 0
  }
}
