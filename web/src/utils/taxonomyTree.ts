// Groups affect browsing only. A tag's original text is always its saved value.
const topics: Record<string, string> = {
  '日常生活': '日常 居家 独居 同住 自用 线下 维修 保养 日用品 水电燃气 清洁 收纳 园艺 搬家 装修 新居 自有 硬装 软装 季节更替',
  '餐饮与食材': '早餐 午餐 晚餐 夜宵 饮品 零食 生鲜 堂食 外卖 早午餐 下午茶 宵夜 加餐 饮食 食材 自炊 代餐 素食 烘焙 聚餐',
  '交通与旅行': '交通 用车 通勤 出差 旅行 差旅 住宿 出游 探亲 返乡 自驾 公共交通 打车 航空 铁路 跨境 国际移居 城乡往返 跨城出行 境内旅行 境外旅行 周边度假',
  '家人和朋友': '家庭 育儿 社交 约会 亲子 孝亲 伴侣 父母 孩子 朋友 同事 客户 团体 家庭共用 家庭共享 母婴 孕产育儿 成长发育 宠物 猫 狗 水族',
  '购物与渠道': '网购 二手 海淘 团购 免税 网约 门店 商超 市集 自动售货 社区团购 直播购物 代购 小程序 官网 平台订单 即时零售 预售 首购 复购 加购 限量发售 以旧换新',
  '商品与护理': '服饰 数码 大件 消耗品 耐用品 洗护 护肤 美妆 礼盒装 装备升级 配件更换 整机购置 进口设备',
  '支付与分摊': '共同消费 AA制 个人承担 公司承担 待分摊 已分摊 可报销 已报销 待报销 部分报销 代人支付 订金 尾款 预付 到付 货到付款 分期 线上缴费 海外支付 日常缴费 学校代收',
  '订阅与周期': '订阅 自动续费 会员 充值 数字消费 固定支出 临时支出 月付 季付 年付 按次 按量 一次性 周期性 续费 补缴 升级 租用 试用 计量计费 一次买断',
  '优惠与费用': '优惠 优惠券 满减 折扣 积分抵扣 折扣季 清仓 特价 促销 礼品卡 代金券 平台补贴 免邮 早鸟票 教育优惠 运费 服务费 手续费 税费 小费 附加费 赔偿',
  '配送与服务': '自提 到店 配送 预订 上门 寄送 快递 同城 紧急 维修更换 夜间加急 代办委托 线下办理 应急维修 加急办理 自助终端 安装调试 定制改装 跨省运输',
  '医疗与照护': '健康 医药 保健 养老 康复 就医诊疗 身心康复 辅具配置 女性健康 居家养老 残障支持 临终事务 保险 风险保障',
  '工作与经营': '工作 办公 加班 创业 兼职 商务 团建 招待 农业 商用授权 团队协作 开发测试 内容创作 设备租赁 企业采购 自由接单 工作室运营 财税合规 生产经营 争议维权',
  '学习与教育': '学习 教育 求学 留学 备考 培训 科研 线上学习 线下培训 考试周期 学术用途 继续教育',
  '运动与文娱': '运动 文娱 户外 手工 阅读 摄影 音乐 游戏 影视 收藏 露营 徒步 跑步 游泳 骑行 现场观演 粉丝应援 限定收藏 单次体验 线上购票',
  '日期与节日': '周末 工作日 节假日 节日 生日 春节 元宵 清明 端午 中秋 国庆 元旦 圣诞 情人节 母亲节 父亲节 儿童节 纪念日',
  '礼俗与公益': '礼品 婚礼 毕业 满月 乔迁 探病 婚嫁 人情 丧葬 宗教 习俗 公益 涉外',
};

const tagTopics = new Map(Object.entries(topics).flatMap(([group, tags]) =>
  tags.split(' ').map(tag => [tag, group] as const)));

export type BranchPart = { key: string; title: string; color?: string };
export type TreeOption = { value: string; label: string; trail?: BranchPart[]; disabled?: boolean };
export type Branch = BranchPart & { children: Branch[]; option?: TreeOption };

export function tagChoices(tags: string[]): TreeOption[] {
  return tags.map(tag => {
    const group = tagTopics.get(tag) ?? '自定义标签';
    return { value: tag, label: tag, trail: [
      { key: 'group:' + group, title: group }, { key: 'tag:' + tag, title: tag },
    ] };
  });
}

export function buildBranches(options: TreeOption[]) {
  const roots: Branch[] = [];
  const nodes = new Map<string, Branch>();
  for (const option of options) {
    let siblings = roots;
    let node: Branch | undefined;
    for (const item of option.trail ?? [{ key: 'option:' + option.value, title: option.label }]) {
      node = nodes.get(item.key);
      if (!node) {
        node = { ...item, children: [] };
        nodes.set(item.key, node);
        siblings.push(node);
      }
      siblings = node.children;
    }
    if (node) node.option = option;
  }
  return roots;
}

export function visibleBranches(tree: Branch[], expanded: Set<string>) {
  const rows: { node: Branch; depth: number }[] = [];
  const visit = (nodes: Branch[], depth: number) => {
    for (const node of nodes) {
      rows.push({ node, depth });
      if (expanded.has(node.key)) visit(node.children, depth + 1);
    }
  };
  visit(tree, 0);
  return rows;
}

export function toggleBranch(expanded: Set<string>, node: Branch) {
  const next = new Set(expanded);
  if (next.delete(node.key)) {
    const nested = [...node.children];
    while (nested.length) {
      const child = nested.pop()!;
      if (next.delete(child.key)) nested.push(...child.children);
    }
  } else next.add(node.key);
  return next;
}
