import type { Tone } from './companionAdvice';
import gentle from './lines/gentle';
import strict from './lines/strict';
import tease from './lines/tease';
import sly from './lines/sly';
import bright from './lines/bright';
import cool from './lines/cool';

export const openings = { gentle, strict, tease, sly, bright, cool } satisfies Record<Tone, readonly string[]>;

// A successful save needs a receipt, not a new conversation starter.
const saved = {
  gentle: [
    '这笔记好啦，慢慢来。', '记下来了，辛苦你了。', '好啦，还想记点什么吗？', '这一笔，咱们记下了。', '记好啦，去忙你的吧。',
    '好啦，这笔不用再惦记了。', '还有小票要一起记吗？', '记完了，要看看明细吗？', '这笔已经存好了。', '已经记下啦，歇一小会儿吧。',
  ],
  strict: [
    '记好了。下一笔也别拖。', '这笔记完了，记得留好凭证。', '还有哪笔没记吗？', '记下了，做得好。', '这笔没落下，继续保持。',
    '记好了。要再核对一下账户吗？', '这笔可以划掉了。', '记好了。有退款也别漏记。', '记完了，再看一眼日期吧。', '好了，抽空看眼预算。',
  ],
  tease: [
    '记好了，夸我一句呗。', '哼，记得还挺快嘛。', '记完啦，别忘了休息啊。', '又记一笔。行吧，夸你一下。', '记得这么认真，给你满分。',
    '好吧，你记账比我想的认真。', '还挺自觉的嘛。', '这笔记好了，满意了吧？', '还要记吗？我又没说要走。', '正想提醒你呢，手挺快呀。',
  ],
  sly: [
    '记好了，要不要猜猜这个月花了多少？', '好啦，月底可别说忘了。', '存好了，还想看看哪笔？', '这下不用靠记性了吧？', '记完啦，比你想的快吧？',
    '还有吗？趁我在，一起记了吧。', '已经记好啦，没漏掉什么吧？', '记好了。想不想顺便看看预算？', '这笔记下了，下回一查就知道。', '记好了，要不要再核对一遍？',
  ],
  bright: [
    '好啦！这笔记完了！', '记好啦，碰个拳！', '搞定！还有下一笔吗？', '又记好一笔，真棒！', '好耶！这笔也记下啦！',
    '收到，击个掌吧！', '记好啦，咱们继续？', '又记一笔，开心！', '好快呀，这就记完了！', '搞定！给自己点个赞！',
  ],
  cool: [
    '记下了。', '嗯，已入账。', '这笔搞定了。', '收到。干得好。', '有记录了，放心。',
    '好了，回头见。', '记完了。挺快。', '这笔妥了。', '存好了。去忙吧。', '嗯，下一笔呢？',
  ],
} satisfies Record<Tone, readonly string[]>;

type Rotation = { order: number[]; cursor: number };
const rotations = new Map<string, Rotation>();

function shuffle(ids: number[]) {
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return ids;
}

// Each set of four openings covers interaction, money, daily life and encouragement.
function newOrder(size: number, previous: number[]) {
  const ids = Array.from({ length: size }, (_, i) => i);
  if (size !== 100) {
    shuffle(ids);
    if (ids[0] === previous.at(-1)) ids.push(ids.shift()!);
    return ids;
  }
  const groups = [0, 1, 2, 3].map(i => {
    const group = shuffle(ids.slice(i * 25, i * 25 + 25));
    const recent = previous.slice(-12);
    return [...group.filter(id => !recent.includes(id)), ...group.filter(id => recent.includes(id))];
  });
  const order: number[] = [];
  for (let i = 0; i < 25; i++) {
    const topics = shuffle([0, 1, 2, 3]);
    if (topics[0] === Math.floor((order.at(-1) ?? previous.at(-1) ?? -1) / 25)) topics.reverse();
    for (const topic of topics) order.push(groups[topic][i]);
  }
  return order;
}

function restore(key: string, size: number): Rotation {
  try {
    const state = JSON.parse(localStorage.getItem(key) || 'null');
    if (state && Number.isInteger(state.cursor) && state.cursor >= 0 && state.cursor <= size
        && Array.isArray(state.order) && state.order.length === size && new Set(state.order).size === size
        && state.order.every((id: number) => Number.isInteger(id) && id >= 0 && id < size)) return state;
  } catch { /* Storage can be disabled. Keep rotating in memory. */ }
  return { order: [], cursor: 0 };
}

export function partnerLine(event: 'hello' | 'saved' | 'unfold', tone: Tone): string {
  const pool = event === 'saved' ? saved[tone] : openings[tone];
  const key = 'zz:lines:v1:' + tone + (event === 'saved' ? ':saved' : '');
  const state = rotations.get(key) ?? restore(key, pool.length);
  if (state.cursor === state.order.length) {
    state.order = newOrder(pool.length, state.order);
    state.cursor = 0;
  }
  const line = pool[state.order[state.cursor++]];
  rotations.set(key, state);
  try { localStorage.setItem(key, JSON.stringify(state)); } catch { /* In-memory state is sufficient. */ }
  return line;
}
