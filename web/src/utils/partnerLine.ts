import type { Tone } from './companionAdvice';

const speech = {
  gentle: ['回来啦，今天过得怎么样？', '记好啦，慢慢来就好。', '我在呢，想聊点什么？'],
  strict: ['来，先把今天的账理一理。', '这笔记好了，保持住。', '到！今天的账核对了吗？'],
  tease: ['哟，今天没忘了我呀。', '哟，手挺快，给你盖个章！', '被你发现了，我可没偷看。'],
  warm: ['你来啦，今天也陪你记账。', '记好啦，今天也辛苦了。', '嗯？喊我啦？我在呢。'],
};
const alternatives = {
  gentle: ['今天有想记下的小事吗？', '又记一笔，真细心。', '好呀，一起看看账本。'],
  strict: ['账本就位，开始吧。', '收到，下一笔别落下。', '我来帮你把关。'],
  tease: ['账本都翻好了，就等你了。', '这手速，账本都没反应过来。', '怎么，又想我啦？'],
  warm: ['今天也想听你说说日常。', '这一笔，咱们收好啦。', '来啦，陪你一会儿。'],
};
export function partnerLine(event: 'hello' | 'saved' | 'unfold', tone: Tone, variant = Math.random()) {
  return (variant < .5 ? speech : alternatives)[tone][{ hello: 0, saved: 1, unfold: 2 }[event]];
}
