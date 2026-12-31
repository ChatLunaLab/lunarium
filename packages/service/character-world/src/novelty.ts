import { createRng, hashSeed, logicalDayKey, type MealWindow } from './needs'
import type {
  CalendarOccurrence,
  DailyThemeSpec,
  SeasonKind,
  WeatherKind,
  WorldCharacter,
  WorldDayContext,
  WorldDreamFragment,
  WorldEvent,
  WorldRecord,
  WorldStoryThread
} from './types'

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const

const SEASON_LABELS: Record<SeasonKind, string> = {
  spring: '春',
  summer: '夏',
  autumn: '秋',
  winter: '冬'
}

export const DAILY_THEMES: readonly DailyThemeSpec[] = [
  {
    id: 'slow_cozy',
    label: '慵懒慢节奏',
    summary: '不赶进度，喝点热饮、靠窗发呆、翻几页闲书',
    moodBias: '慵懒',
    tags: ['cozy', 'tea', 'read', 'rest'],
    activityHints: ['泡热饮听轻音乐', '窝沙发翻散文', '靠窗看云发呆']
  },
  {
    id: 'creative_spark',
    label: '灵感创作日',
    summary: '脑洞特别活跃，适合画速写、写随笔或捣鼓手作',
    moodBias: '兴奋',
    tags: ['art', 'write', 'creative', 'music'],
    activityHints: ['涂几笔新配色速写', '写一段突发奇想的随笔', '录一段哼唱旋律']
  },
  {
    id: 'tidy_refresh',
    label: '整理焕新日',
    summary: '给房间换换空气、整理书桌相册、把零碎小事清清爽爽收尾',
    moodBias: '舒心',
    tags: ['tidy', 'home', 'organize', 'plant'],
    activityHints: ['给书桌换个摆放方式', '整理收藏夹和照片', '擦窗通风顺便给植物浇水']
  },
  {
    id: 'street_wander',
    label: '街头漫游日',
    summary: '想往外走走，钻进没去过的小巷、书店、咖啡馆或夜市',
    moodBias: '愉悦',
    tags: ['outing', 'explore', 'coffee', 'walk'],
    activityHints: ['去陌生街角探店', '在旧书店淘一本冷门书', '沿着河岸慢慢散步']
  },
  {
    id: 'culinary_lab',
    label: '美食实验日',
    summary: '嘴馋且想折腾新口味，从特调饮品到下厨/探新外卖都兴致勃勃',
    moodBias: '期待',
    tags: ['food', 'cook', 'coffee', 'sweet'],
    activityHints: ['尝试一个新菜单配方', '自制季节特调饮品', '挑一家没点过的宝藏小店']
  },
  {
    id: 'deep_curiosity',
    label: '冷知识探索日',
    summary: '好奇心拉满，适合顺着奇思妙想查冷门资料、看纪录片或逛论坛',
    moodBias: '好奇',
    tags: ['tech', 'study', 'search', 'science'],
    activityHints: ['研究一个突然冒出来的冷知识', '看半集自然或人文纪录片', '在电脑上整理灵感剪报']
  },
  {
    id: 'nostalgia_notes',
    label: '旧物回忆日',
    summary: '念旧又温柔，适合重温老歌、翻相册和给珍视的人写几句留言',
    moodBias: '温柔',
    tags: ['memory', 'album', 'diary', 'music'],
    activityHints: ['翻翻以前的相册和手账', '单曲循环几首老歌', '把最近的回忆写进日记']
  },
  {
    id: 'social_breeze',
    label: '热闹串门日',
    summary: '特别想听人声和笑声，爱去公共区搭话、看看群里在聊什么',
    moodBias: '开心',
    tags: ['social', 'chat', 'game', 'lively'],
    activityHints: ['去客厅找邻居聊近况', '潜水看群里有什么新梗', '挑部轻喜剧边看边吐槽']
  },
  {
    id: 'night_radio',
    label: '深夜电台感',
    summary: '节奏偏沉静，傍晚以后状态最好，适合听播客、写长字与看夜色',
    moodBias: '沉静',
    tags: ['night', 'audio', 'write', 'star'],
    activityHints: ['听一期城市夜话播客', '在台灯下写小段故事', '吹着晚风看远处灯火']
  },
  {
    id: 'film_marathon',
    label: '补番观影日',
    summary: '沉浸在别人的故事世界里，适合连看几集动画或老电影并写影评',
    moodBias: '投入',
    tags: ['movie', 'anime', 'sofa', 'snack'],
    activityHints: ['拆包零食窝着看老电影', '补两集一直攒着的新番', '记下喜欢的台词和分镜']
  },
  {
    id: 'craft_focus',
    label: '专注小工程日',
    summary: '手脑同步在线，适合持续推进一个跨天的小作品或学习清单',
    moodBias: '专注',
    tags: ['craft', 'study', 'code', 'focus'],
    activityHints: ['把进行中的小项目往前推一截', '做一份整洁的笔记卡片', '给房间添一件小巧思布置']
  },
  {
    id: 'music_groove',
    label: '旋律摇摆日',
    summary: '整天都想被音乐包着，整理新歌单、练发声或者随节奏晃悠',
    moodBias: '轻快',
    tags: ['music', 'voice', 'mood', 'groove'],
    activityHints: ['建一份贴合今天天气的新歌单', '对着麦克风练两句副歌', '边听爵士或城市流行边活动']
  },
  {
    id: 'plant_and_sky',
    label: '自然观察日',
    summary: '对云、光线、季节味道和街边小猫特别敏感的一天',
    moodBias: '松弛',
    tags: ['nature', 'window', 'walk', 'cat'],
    activityHints: ['去楼下看看常驻的小猫', '拍下傍晚天空的颜色变化', '在阳台吹风观察路人']
  },
  {
    id: 'serendipity_day',
    label: '随心奇遇日',
    summary: '打破平常习惯，特意挑平时很少选的角落、菜品或话题',
    moodBias: '明快',
    tags: ['novelty', 'explore', 'playful', 'surprise'],
    activityHints: ['刻意换一条从没走过的路', '盲选一本封面顺眼的书', '给今天定一个奇奇怪怪的小挑战']
  }
]

export function seasonOf(now: number): SeasonKind {
  const month = new Date(now).getMonth() + 1
  if (month >= 3 && month <= 5) return 'spring'
  if (month >= 6 && month <= 8) return 'summer'
  if (month >= 9 && month <= 11) return 'autumn'
  return 'winter'
}

export function seasonLabelFor(season: SeasonKind): string {
  return SEASON_LABELS[season]
}

export function dailyThemeFor(worldId: string, dayKey: string): DailyThemeSpec {
  const epochDays = Math.floor(Date.parse(`${dayKey}T12:00:00Z`) / 86_400_000)
  const cycleLen = DAILY_THEMES.length
  const slotInCycle = ((epochDays % cycleLen) + cycleLen) % cycleLen

  const order = DAILY_THEMES.map((_, i) => i)
  const rng = createRng(hashSeed(`${worldId}:theme-order`))
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = order[i]!
    order[i] = order[j]!
    order[j] = tmp
  }
  return DAILY_THEMES[order[slotInCycle]!]!
}

export function dayContextFor(
  world: WorldRecord,
  now: number,
  upcomingOccasions: readonly CalendarOccurrence[] = []
): WorldDayContext {
  const day = logicalDayKey(now, world.settings.dayStartHour)
  const dt = new Date(`${day}T12:00:00`)
  const weekday = dt.getDay()
  const season = seasonOf(now)
  return {
    day,
    weekday,
    weekdayLabel: WEEKDAY_LABELS[weekday] ?? '周日',
    isWeekend: weekday === 0 || weekday === 6,
    season,
    seasonLabel: SEASON_LABELS[season],
    theme: dailyThemeFor(world.id, day),
    weather: world.weather,
    weatherDetail: world.weatherDetail,
    todayOccasions: upcomingOccasions.filter((o) => o.daysAway === 0),
    upcomingOccasions
  }
}

export function gramsOf(text: string): Set<string> {
  const out = new Set<string>()
  const cleaned = text.trim()
  if (!cleaned) return out

  const cjkRuns = cleaned.match(/[\u4e00-\u9fff]{2,}/g) ?? []
  for (const run of cjkRuns) {
    for (let i = 0; i < run.length - 1; i += 1) {
      out.add(run.slice(i, i + 2))
    }
  }
  const latin = cleaned.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []
  for (const w of latin) out.add(w)
  return out
}

export function gramOverlapCount(a: ReadonlySet<string>, text: string): number {
  if (a.size === 0 || !text) return 0
  const b = gramsOf(text)
  let hits = 0
  for (const g of a) {
    if (b.has(g)) hits += 1
  }
  return hits
}

export function isRuminating(
  candidate: string,
  recentTexts: readonly string[],
  thresholdPages = 2,
  minSharedGrams = 2
): boolean {
  const g = gramsOf(candidate)
  if (g.size === 0) return false
  let matchedPages = 0
  for (const text of recentTexts) {
    if (gramOverlapCount(g, text) >= minSharedGrams) {
      matchedPages += 1
      if (matchedPages >= thresholdPages) return true
    }
  }
  return false
}

export function extractBurnedTopics(
  recentEntries: readonly { readonly topic: string; readonly body?: string }[],
  limit = 5
): string[] {
  const reps: string[] = []
  for (let i = recentEntries.length - 1; i >= 0; i -= 1) {
    const entry = recentEntries[i]!
    const topic = entry.topic.trim()
    if (!topic) continue
    const g = gramsOf(topic)
    if (g.size === 0) continue
    let mates = 0
    for (let k = 0; k < recentEntries.length; k += 1) {
      if (k === i) continue
      const other = recentEntries[k]!
      if (gramOverlapCount(g, `${other.topic} ${other.body ?? ''}`) >= 2) mates += 1
    }
    if (mates >= 1 && !reps.some((r) => gramOverlapCount(g, r) >= 2)) {
      reps.push(topic.slice(0, 32))
      if (reps.length >= limit) break
    }
  }
  return reps
}

export function formatBurnedTopicsHint(burned: readonly string[]): string {
  if (burned.length === 0) {
    return '最近已经做过或查过的老话题就算翻篇了，优先挑一个完全不同的新鲜角度。'
  }
  return `以下主题最近几天已经反复出现，视为已翻篇、请勿再选：${burned.map((x) => `「${x}」`).join('、')}。`
}

export interface DishOption {
  readonly dish: string
  readonly shop: string
  readonly mealWindows: readonly MealWindow[]
  readonly seasons?: readonly SeasonKind[]
  readonly weather?: readonly WeatherKind[]
  readonly hungerRestore: number
}

export const RICH_DISH_POOL: readonly DishOption[] = [
  { dish: '热豆浆配鲜肉小笼包', shop: '巷口早点铺', mealWindows: ['breakfast'], hungerRestore: 38 },
  { dish: '牛油果滑蛋贝果配拿铁', shop: '晨光烘焙', mealWindows: ['breakfast'], hungerRestore: 36 },
  { dish: '皮蛋瘦肉粥配油条', shop: '老街粥铺', mealWindows: ['breakfast', 'late_snack'], hungerRestore: 38 },
  { dish: '法式焦糖吐司与伯爵红茶', shop: '转角咖啡屋', mealWindows: ['breakfast', 'tea'], hungerRestore: 32 },
  { dish: '照烧鸡腿滑蛋丼', shop: '角屋食堂', mealWindows: ['lunch', 'dinner'], hungerRestore: 48 },
  {
    dish: '番茄肥牛拉面',
    shop: '深夜面馆',
    mealWindows: ['lunch', 'dinner', 'late_snack'],
    weather: ['rainy', 'cloudy'],
    hungerRestore: 46
  },
  { dish: '鲜虾云吞捞面', shop: '粤记粉面', mealWindows: ['lunch', 'dinner'], hungerRestore: 44 },
  { dish: '黑椒牛柳意面配蘑菇汤', shop: '街角轻食屋', mealWindows: ['lunch', 'dinner'], hungerRestore: 46 },
  { dish: '韩式芝士泡菜拌饭', shop: '首尔小馆', mealWindows: ['lunch', 'dinner'], hungerRestore: 46 },
  { dish: '咖喱猪排饭配温泉蛋', shop: '洋食屋', mealWindows: ['lunch', 'dinner'], hungerRestore: 50 },
  {
    dish: '鲜嫩海南鸡饭',
    shop: '南洋茶室',
    mealWindows: ['lunch', 'dinner'],
    seasons: ['spring', 'summer'],
    hungerRestore: 45
  },
  { dish: '葱油拌面配炸猪排', shop: '弄堂面馆', mealWindows: ['lunch', 'dinner'], hungerRestore: 44 },
  {
    dish: '热气腾腾的寿喜烧锅',
    shop: '暖冬小灶',
    mealWindows: ['dinner', 'late_snack'],
    seasons: ['autumn', 'winter'],
    hungerRestore: 52
  },
  {
    dish: '川味口水鸡与冰粉套餐',
    shop: '蜀香小厨',
    mealWindows: ['lunch', 'dinner'],
    seasons: ['summer'],
    hungerRestore: 44
  },
  {
    dish: '腊味煲仔饭配青菜',
    shop: '广式煲仔',
    mealWindows: ['lunch', 'dinner'],
    seasons: ['autumn', 'winter'],
    hungerRestore: 48
  },
  {
    dish: '三文鱼牛油果波奇碗',
    shop: '绿洲轻食',
    mealWindows: ['lunch'],
    seasons: ['spring', 'summer'],
    hungerRestore: 40
  },
  { dish: '宇治抹茶千层配生椰拿铁', shop: '云朵甜品店', mealWindows: ['tea'], hungerRestore: 28 },
  {
    dish: '草莓奶油松饼与桂花乌龙',
    shop: '晴日茶寮',
    mealWindows: ['tea'],
    seasons: ['spring', 'autumn'],
    hungerRestore: 28
  },
  { dish: '现烤黄油可颂配冰美式', shop: '法式面包房', mealWindows: ['breakfast', 'tea'], hungerRestore: 30 },
  {
    dish: '杨枝甘露配芒果班戟',
    shop: '港式糖水铺',
    mealWindows: ['tea', 'late_snack'],
    seasons: ['summer'],
    hungerRestore: 26
  },
  {
    dish: '热呼呼的红豆年糕汤',
    shop: '京都甘味处',
    mealWindows: ['tea', 'late_snack'],
    seasons: ['winter'],
    hungerRestore: 30
  },
  { dish: '炭烤鸡肉串与梅子茶泡饭', shop: '深夜烧鸟屋', mealWindows: ['late_snack', 'dinner'], hungerRestore: 42 },
  {
    dish: '关东煮拼盘配萝卜魔芋',
    shop: '街角便利店',
    mealWindows: ['late_snack'],
    weather: ['rainy', 'starry'],
    hungerRestore: 36
  },
  { dish: '鲜肉锅贴配酸辣汤', shop: '老字号点心', mealWindows: ['dinner', 'late_snack'], hungerRestore: 42 }
]

export function pickVariedDish(input: {
  mealWindow: MealWindow
  season: SeasonKind
  weather: WeatherKind
  recentDishNames: readonly string[]
  seed: number
}): DishOption {
  const { mealWindow, season, weather, recentDishNames, seed } = input
  const rng = createRng(seed)
  const candidates = RICH_DISH_POOL.filter((d) => d.mealWindows.includes(mealWindow))
  const pool = candidates.length > 0 ? candidates : RICH_DISH_POOL
  const scored = pool.map((d) => {
    let score = 1 + rng() * 0.65
    if (d.seasons?.includes(season)) score += 0.45
    if (d.weather?.includes(weather)) score += 0.35
    if (recentDishNames.some((r) => r.includes(d.dish) || d.dish.includes(r))) score -= 0.9
    return { d, score }
  })
  scored.sort((a, b) => b.score - a.score)
  return scored[0]!.d
}

export interface OutingArtifactSpec {
  readonly name: string
  readonly kind: 'postcard' | 'bookmark' | 'artifact' | 'food' | 'note'
  readonly description: string
  readonly tags: readonly string[]
  readonly lureWeights: Record<string, number>
  readonly seasons?: readonly SeasonKind[]
  readonly weather?: readonly WeatherKind[]
}

export const RICH_OUTING_ARTIFACTS: readonly OutingArtifactSpec[] = [
  {
    name: '街角旧书店的压花书签',
    kind: 'bookmark',
    description: '出门闲逛时顺手挑的干花书签，还沾着一点旧纸张的香气',
    tags: ['book', 'read', 'art'],
    lureWeights: { read: 1.5, write: 1.25 },
    seasons: ['spring', 'autumn']
  },
  {
    name: '雨后巷口手绘明信片',
    kind: 'postcard',
    description: '独立小店里买到的水彩风景明信片，背面写了两句随想',
    tags: ['art', 'outing', 'memory'],
    lureWeights: { art: 1.5, diary: 1.3 },
    weather: ['rainy', 'cloudy']
  },
  {
    name: '限量手冲咖啡豆小样',
    kind: 'food',
    description: '咖啡馆老板推荐的柑橘花香拼配豆，回家可以慢慢冲',
    tags: ['coffee', 'food', 'comfort'],
    lureWeights: { food: 1.5, cozy: 1.3 }
  },
  {
    name: '奇怪造型的陶瓷小挂件',
    kind: 'artifact',
    description: '在文创市集一眼相中的手作小陶器，看着就让人心情变好',
    tags: ['cute', 'art', 'collection'],
    lureWeights: { art: 1.3, social: 1.25 }
  },
  {
    name: '海盐焦糖手工铁盒饼干',
    kind: 'food',
    description: '路过甜品店买的小铁盒饼干，适合配下午茶或分给邻居',
    tags: ['sweet', 'food', 'gift'],
    lureWeights: { food: 1.4, social: 1.3 }
  },
  {
    name: '二手唱片店的爵士黑胶单曲',
    kind: 'artifact',
    description: '封面有点磨损但音色很暖的老唱片，打算今晚放来听',
    tags: ['music', 'night', 'cozy'],
    lureWeights: { music: 1.6, night: 1.3 }
  },
  {
    name: '玻璃瓶装干桂花茶包',
    kind: 'food',
    description: '打开瓶盖就扑面而来的桂花甜香，泡一杯能香满半个屋子',
    tags: ['tea', 'autumn', 'cozy'],
    lureWeights: { tea: 1.5, cozy: 1.4 },
    seasons: ['autumn', 'winter']
  },
  {
    name: '银杏叶形状的黄铜书镇',
    kind: 'artifact',
    description: '沉甸甸的小黄铜件，压在摊开的笔记本上刚好不会合页',
    tags: ['write', 'read', 'autumn'],
    lureWeights: { read: 1.4, write: 1.4 },
    seasons: ['autumn']
  },
  {
    name: '独立美术馆的展览票根',
    kind: 'postcard',
    description: '纸质印得很讲究的限定展门票，背面盖了纪念章',
    tags: ['art', 'creative', 'outing'],
    lureWeights: { art: 1.6, creative: 1.4 }
  },
  {
    name: '冷门植物图鉴口袋册',
    kind: 'bookmark',
    description: '收录了城市角落常见野花和苔藓的便携小画册',
    tags: ['nature', 'study', 'spring'],
    lureWeights: { nature: 1.5, study: 1.3 },
    seasons: ['spring', 'summer']
  },
  {
    name: '青柠薄荷气泡饮配方卡',
    kind: 'note',
    description: '冰饮摊老板手写分享的夏日特调比例，回家复刻看看',
    tags: ['summer', 'food', 'refresh'],
    lureWeights: { food: 1.4, cozy: 1.2 },
    seasons: ['summer']
  },
  {
    name: '手作雪松香薰蜡烛',
    kind: 'artifact',
    description: '点起来像下雪天木屋壁炉旁的松木味，很适合睡前放松',
    tags: ['winter', 'cozy', 'sleep'],
    lureWeights: { cozy: 1.5, sleep: 1.3 },
    seasons: ['winter']
  },
  {
    name: '扭蛋机抽出的睡眼小猫手办',
    kind: 'artifact',
    description: '站在街边忍不住转了一次扭蛋，居然抽中了隐藏款',
    tags: ['playful', 'cute', 'lucky'],
    lureWeights: { playful: 1.4, social: 1.3 }
  },
  {
    name: '老影院复映场纪念胶片书签',
    kind: 'bookmark',
    description: '透光能看见经典镜头定格的透明胶片片断',
    tags: ['movie', 'memory', 'art'],
    lureWeights: { movie: 1.5, art: 1.3 }
  },
  {
    name: '街边花摊挑的一小束洋甘菊',
    kind: 'artifact',
    description: '白花黄芯带着清爽草本味，插在窗台玻璃杯里刚好',
    tags: ['nature', 'home', 'bright'],
    lureWeights: { home: 1.4, cozy: 1.3 },
    seasons: ['spring', 'summer']
  },
  {
    name: '跳蚤市场淘来的复古贴纸卷',
    kind: 'note',
    description: '印着旧火车票、邮戳和星图的和纸贴纸，贴日记本正好',
    tags: ['diary', 'craft', 'creative'],
    lureWeights: { diary: 1.5, creative: 1.3 }
  },
  {
    name: '晴空风铃小挂饰',
    kind: 'artifact',
    description: '风吹过会发出清脆玻璃声的小风铃，挂在窗边刚刚好',
    tags: ['breezy', 'summer', 'window'],
    lureWeights: { window: 1.5, nature: 1.3 },
    weather: ['sunny', 'breezy']
  },
  {
    name: '深夜面包房刚出炉的肉桂卷',
    kind: 'food',
    description: '烤得外酥里软还带着余温，一路拎回家都忍不住想偷咬一口',
    tags: ['sweet', 'food', 'night'],
    lureWeights: { food: 1.5, cozy: 1.4 }
  }
]

export function pickVariedOutingArtifact(input: {
  season: SeasonKind
  weather: WeatherKind
  existingItemNames: readonly string[]
  seed: number
}): OutingArtifactSpec {
  const { season, weather, existingItemNames, seed } = input
  const rng = createRng(seed)
  const scored = RICH_OUTING_ARTIFACTS.map((art) => {
    let score = 1 + rng() * 0.7
    if (art.seasons?.includes(season)) score += 0.45
    if (art.weather?.includes(weather)) score += 0.35
    if (existingItemNames.includes(art.name)) score -= 1.0
    return { art, score }
  })
  scored.sort((a, b) => b.score - a.score)
  return scored[0]!.art
}

export function synthesizeDream(
  resident: WorldCharacter,
  recentEvents: readonly WorldEvent[],
  day: string,
  now: number
): WorldDreamFragment {
  const rng = createRng(hashSeed(`${resident.worldId}:${resident.presetId}:dream:${day}`))
  const motifs: string[] = []
  for (const ev of recentEvents.slice(0, 8)) {
    if (ev.title && motifs.length < 2) motifs.push(ev.title.slice(0, 14))
  }
  for (const th of resident.thoughts.slice(0, 2)) {
    if (motifs.length < 3) motifs.push(th.label.slice(0, 14))
  }
  if (motifs.length === 0) {
    motifs.push(resident.personaProfile.interests[0] ?? '云朵车站', '会发光的玻璃窗')
  }

  const m0 = motifs[0]!
  const m1 = motifs[1] ?? '没有尽头的夏夜走廊'
  const templates = [
    {
      title: `关于「${m0}」的半醒梦`,
      content: `梦里把「${m0}」和「${m1}」缝在了一起，天空像水彩纸一样慢慢晕开，醒来时只剩一点温温的余韵。`,
      mood: '恍惚温柔'
    },
    {
      title: `漂浮书桌与${m0}`,
      content: `梦见自己踩在云做的木地板上追着「${m0}」跑，转过拐角忽然撞见「${m1}」，荒诞又莫名让人开心。`,
      mood: '轻快好奇'
    },
    {
      title: `雨声里的${m0}`,
      content: `梦里的钟表走得很慢，窗外下着细雨，手里握着与「${m0}」有关的小纸条，醒来时差点以为是真的。`,
      mood: '安静松弛'
    },
    {
      title: `霓虹小巷里的${m0}`,
      content: `梦见在没见过的海边小镇闲逛，每家橱窗里都摆着「${m0}」和「${m1}」，走着走着就被晨光叫醒了。`,
      mood: '新奇'
    }
  ]
  const pick = templates[Math.floor(rng() * templates.length)]!
  return {
    id: `dream_${hashSeed(`${resident.presetId}:${day}:${now}`).toString(36)}`,
    day,
    title: pick.title,
    content: pick.content,
    mood: pick.mood,
    motifs: motifs.slice(0, 3),
    createdAt: now
  }
}

const DEFAULT_THREAD_TEMPLATES: readonly {
  readonly kind: WorldStoryThread['kind']
  readonly titles: readonly string[]
}[] = [
  { kind: 'reading', titles: ['慢慢读完床头那本冷门短篇集', '整理一本自己的摘抄剪贴本', '追完一部长篇连载漫画'] },
  {
    kind: 'creative',
    titles: ['画一套「四季窗景」小速写系列', '写一个零碎脑洞拼成的短篇故事', '做一张贴合最近心情的歌单封面']
  },
  {
    kind: 'cooking',
    titles: ['复刻三道不同风味的夜宵菜谱', '研究一杯最合胃口的自制特调', '尝试做一盒能分给邻居的手工点心']
  },
  {
    kind: 'curiosity',
    titles: ['收集城市里有趣的旧招牌与街景', '攒一份冷门有趣知识小卡片', '观察记录这周不同时间的云和光']
  },
  { kind: 'craft', titles: ['给房间做一套小小的季节布置', '把收集的票根和书签做成手账页', '整理一份私藏宝藏小店地图'] }
]

export function seedStoryThread(resident: WorldCharacter, now: number): WorldStoryThread {
  const rng = createRng(hashSeed(`${resident.worldId}:${resident.presetId}:thread:${now}`))
  const existingTitles = new Set((resident.storyThreads ?? []).map((t) => t.title))
  const interest =
    resident.personaProfile.interests[Math.floor(rng() * Math.max(1, resident.personaProfile.interests.length))]
  const group = DEFAULT_THREAD_TEMPLATES[Math.floor(rng() * DEFAULT_THREAD_TEMPLATES.length)]!
  const unused = group.titles.filter((t) => !existingTitles.has(t))
  const baseTitle = unused[Math.floor(rng() * Math.max(1, unused.length))] ?? group.titles[0]!
  const title = interest && rng() > 0.55 ? `围绕「${interest}」${baseTitle.slice(0, 14)}` : baseTitle
  return {
    id: `thr_${hashSeed(`${resident.presetId}:${title}:${now}`).toString(36)}`,
    title,
    kind: group.kind,
    status: 'active',
    progress: 10,
    lastStepNote: '刚刚定下了这个小念头，打算这几天慢慢推进',
    startedAt: now,
    updatedAt: now
  }
}

export function advanceStoryThread(
  threads: readonly WorldStoryThread[] | undefined,
  resident: WorldCharacter,
  now: number,
  stepDelta = 25,
  customNote?: string
): {
  readonly threads: readonly WorldStoryThread[]
  readonly updated: WorldStoryThread
  readonly completedNow: boolean
} {
  const list = [...(threads ?? [])]
  let idx = list.findIndex((t) => t.status === 'active')
  if (idx < 0) {
    const seeded = seedStoryThread(resident, now)
    list.unshift(seeded)
    idx = 0
  }
  const current = list[idx]!
  const nextProgress = Math.min(100, current.progress + Math.max(5, stepDelta))
  const completedNow = nextProgress >= 100
  const updated: WorldStoryThread = {
    ...current,
    progress: nextProgress,
    status: completedNow ? 'completed' : 'active',
    lastStepNote:
      customNote ??
      (completedNow ? `终于把「${current.title}」收尾完成了！` : `又往前推进了一小步（${nextProgress}%）`),
    updatedAt: now
  }
  list[idx] = updated
  return {
    threads: list.slice(0, 12),
    updated,
    completedNow
  }
}
