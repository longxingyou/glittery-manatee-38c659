/**
 * 预生成判定表：高频/经典对子直接给出确定结论，不调用模型。
 *
 * 作用：
 * - 新手第一回合 0 延迟、0 成本（配合首屏示例 chips）；
 * - 经典对子跨玩家结论一致，避免同一组词时而赢时而输；
 * - 模型不可用时仍有一层可玩的兜底。
 *
 * 约束：只收录「常识上几乎没有争议」的对子；拿不准的一律留给模型。
 */

import { normalizeItem, type Lang } from './beats-rules'

export interface PreVerdict {
  verdict: 'win' | 'lose'
  reason: string
  emoji: string
  spice: number
}

/** 首屏示例答案：点击填入输入框，不自动提交 */
export const STARTER_ANSWERS: Record<Lang, string[]> = {
  zh: ['纸', '水', '锤子'],
  en: ['paper', 'water', 'a hammer'],
  ru: ['бумага', 'вода', 'молоток'],
}

type Row = [prev: string, next: string, verdict: 'win' | 'lose', reason: string, emoji: string, spice: number]

const ROWS: Record<Lang, Row[]> = {
  zh: [
    ['石头', '纸', 'win', '纸一裹，石头当场失去存在感。', '📄', 18],
    ['石头', '水', 'win', '水滴石穿，石头只是嘴硬。', '💧', 22],
    ['石头', '锤子', 'win', '锤子一落，石头连遗言都没留。', '🔨', 16],
    ['石头', '炸药', 'win', '石头：我裂开了，字面意思。', '🧨', 34],
    ['石头', '时间', 'win', '时间不用动手，石头自己就老了。', '⏳', 40],
    ['石头', '黑洞', 'win', '黑洞：光都跑不掉，你一块石头？', '🕳️', 62],
    ['石头', '火', 'lose', '火烤石头，石头只会更硬。', '🔥', 26],
    ['石头', '剪刀', 'lose', '剪刀上去就崩刃，石头都没眨眼。', '✂️', 20],
    ['纸', '剪刀', 'win', '剪刀：专业对口，纸别挣扎。', '✂️', 12],
    ['纸', '火', 'win', '纸遇到火，连遗言都来不及写。', '🔥', 14],
    ['纸', '水', 'lose', '纸泡水只会更惨，先烂的是它。', '💧', 18],
    ['水', '火', 'win', '水一泼，火只剩一缕烟。', '💧', 10],
    ['火', '水', 'lose', '火想烧水，结果自己先熄了。', '💧', 12],
    ['剪刀', '石头', 'lose', '剪刀碰石头，刃口先投降。', '🪨', 15],
    ['老鼠', '猫', 'win', '猫：这不是打架，这是点外卖。', '🐱', 24],
    ['鸡蛋', '鸡', 'win', '鸡生蛋，蛋没法反驳。', '🐔', 48],
    ['鸡蛋', '锤子', 'win', '锤子一敲，蛋壳直接开天窗。', '🔨', 22],
    ['树', '斧头', 'win', '斧头：树兄，得罪了。', '🪓', 18],
    ['蚂蚁', '食蚁兽', 'win', '食蚁兽：这不是吃饭，是清场。', '🐜', 20],
    ['影子', '手电筒', 'win', '灯一开，影子当场失业。', '🔦', 26],
    ['风', '墙', 'win', '墙：你吹任你吹，我自岿然不动。', '🧱', 24],
    ['铁钉', '锤子', 'win', '锤子：钉子，咱俩是合作关系，但你输了。', '🔨', 30],
    ['面包', '嘴', 'win', '嘴：面包的终点站，到了。', '👄', 32],
    ['玻璃', '石头', 'win', '石头一碰，玻璃直接碎成星星。', '🪨', 18],
    ['水', '海绵', 'win', '海绵：我全喝了，你随意。', '🧽', 28],
    ['猫', '老鼠', 'win', '猫：别跑了，这是命运的安排。', '🐱', 14],
  ],
  en: [
    ['rock', 'paper', 'win', 'Paper wraps it up. Rock never saw it coming.', '📄', 18],
    ['rock', 'water', 'win', 'Water wins by waiting. Rock just gets older.', '💧', 22],
    ['rock', 'hammer', 'win', 'Hammer lands once. Rock forgets its own name.', '🔨', 16],
    ['rock', 'dynamite', 'win', 'Rock: I have cracked. Literally.', '🧨', 34],
    ['rock', 'time', 'win', 'Time does not even try. Rock ages out.', '⏳', 40],
    ['rock', 'black hole', 'win', 'Black hole: light cannot escape. You are a rock.', '🕳️', 62],
    ['rock', 'fire', 'lose', 'Fire just makes the rock harder. Awkward.', '🔥', 26],
    ['rock', 'scissors', 'lose', 'Scissors chip a tooth. Rock does not blink.', '✂️', 20],
    ['paper', 'scissors', 'win', 'Scissors: right tool, wrong day for paper.', '✂️', 12],
    ['paper', 'fire', 'win', 'Paper meets fire. No last words.', '🔥', 14],
    ['paper', 'water', 'lose', 'Paper in water is not a fight, it is a rescue.', '💧', 18],
    ['water', 'fire', 'win', 'One splash. Fire is now a rumor.', '💧', 10],
    ['fire', 'water', 'lose', 'Fire tries to boil water and drowns itself.', '💧', 12],
    ['scissors', 'rock', 'lose', 'Scissors hit rock. The blade resigns.', '🪨', 15],
    ['mouse', 'cat', 'win', 'Cat: this is not a duel, it is delivery.', '🐱', 24],
    ['egg', 'chicken', 'win', 'Chicken makes eggs. Egg has no comeback.', '🐔', 48],
    ['egg', 'hammer', 'win', 'Hammer opens a skylight in the shell.', '🔨', 22],
    ['tree', 'axe', 'win', 'Axe: sorry, tree. Business is business.', '🪓', 18],
    ['ant', 'anteater', 'win', 'Anteater: this is not dinner, it is cleanup.', '🐜', 20],
    ['shadow', 'flashlight', 'win', 'Light on. Shadow is unemployed.', '🔦', 26],
    ['wind', 'wall', 'win', 'Wall: blow all you want. I am booked solid.', '🧱', 24],
    ['nail', 'hammer', 'win', 'Hammer: we are a team, nail. You still lose.', '🔨', 30],
    ['bread', 'mouth', 'win', 'Mouth: bread, your stop is here.', '👄', 32],
    ['glass', 'stone', 'win', 'Stone taps once. Glass becomes confetti.', '🪨', 18],
    ['water', 'sponge', 'win', 'Sponge: I will take all of it. You keep pouring.', '🧽', 28],
    ['cat', 'mouse', 'win', 'Cat: stop running. This is destiny.', '🐱', 14],
  ],
  ru: [
    ['камень', 'бумага', 'win', 'Бумага заворачивает. Камень даже не понял.', '📄', 18],
    ['камень', 'вода', 'win', 'Вода побеждает терпением. Камень просто стареет.', '💧', 22],
    ['камень', 'молоток', 'win', 'Один удар — и камень забыл, как его зовут.', '🔨', 16],
    ['камень', 'динамит', 'win', 'Камень: я треснул. В прямом смысле.', '🧨', 34],
    ['камень', 'время', 'win', 'Время не старается. Камень сам сдаёт позиции.', '⏳', 40],
    ['камень', 'чёрная дыра', 'win', 'Чёрная дыра: свет не выходит. А ты — камень.', '🕳️', 62],
    ['камень', 'черная дыра', 'win', 'Чёрная дыра: свет не выходит. А ты — камень.', '🕳️', 62],
    ['камень', 'огонь', 'lose', 'Огонь делает камень только твёрже. Неловко.', '🔥', 26],
    ['камень', 'ножницы', 'lose', 'Ножницы тупятся. Камень даже не моргнул.', '✂️', 20],
    ['бумага', 'ножницы', 'win', 'Ножницы: профиль подходящий. Бумага, не спорь.', '✂️', 12],
    ['бумага', 'огонь', 'win', 'Бумага встретила огонь. Последних слов не было.', '🔥', 14],
    ['бумага', 'вода', 'lose', 'Бумага в воде — это не бой, а спасение.', '💧', 18],
    ['вода', 'огонь', 'win', 'Один всплеск — и огонь уже легенда.', '💧', 10],
    ['огонь', 'вода', 'lose', 'Огонь пытался вскипятить воду и утонул.', '💧', 12],
    ['ножницы', 'камень', 'lose', 'Ножницы бьют камень. Лезвие уходит в отставку.', '🪨', 15],
    ['мышь', 'кот', 'win', 'Кот: это не дуэль, это доставка.', '🐱', 24],
    ['яйцо', 'курица', 'win', 'Курица делает яйца. Яйцу нечего ответить.', '🐔', 48],
    ['яйцо', 'молоток', 'win', 'Молоток открыл в скорлупе окно.', '🔨', 22],
    ['дерево', 'топор', 'win', 'Топор: извини, дерево. Это работа.', '🪓', 18],
    ['муравей', 'муравьед', 'win', 'Муравьед: это не ужин, это генеральная уборка.', '🐜', 20],
    ['тень', 'фонарик', 'win', 'Свет включили. Тень уволена.', '🔦', 26],
    ['ветер', 'стена', 'win', 'Стена: дуй сколько хочешь. У меня всё занято.', '🧱', 24],
    ['гвоздь', 'молоток', 'win', 'Молоток: мы команда, гвоздь. Но ты проиграл.', '🔨', 30],
    ['хлеб', 'рот', 'win', 'Рот: хлеб, твоя остановка.', '👄', 32],
    ['стекло', 'камень', 'win', 'Камень стукнул один раз. Стекло стало конфетти.', '🪨', 18],
    ['вода', 'губка', 'win', 'Губка: я всё впитаю. Ты просто лей.', '🧽', 28],
    ['кот', 'мышь', 'win', 'Кот: не беги. Это судьба.', '🐱', 14],
  ],
}

function keyOf(prev: string, next: string): string {
  const norm = (s: string) =>
    normalizeItem(s)
      .replace(/^(?:a|an|the)\s+/, '')
      .replace(/ё/g, 'е')
  return `${norm(prev)}|${norm(next)}`
}

const MAPS: Record<Lang, Map<string, PreVerdict>> = {
  zh: new Map(),
  en: new Map(),
  ru: new Map(),
}

for (const lang of ['zh', 'en', 'ru'] as const) {
  for (const [prev, next, verdict, reason, emoji, spice] of ROWS[lang]) {
    MAPS[lang].set(keyOf(prev, next), { verdict, reason, emoji, spice })
  }
}

/** 命中预生成表则返回确定结论；未命中返回 null，交给模型 */
export function preJudge(lang: Lang, prev: string, next: string): PreVerdict | null {
  return MAPS[lang].get(keyOf(prev, next)) ?? null
}
