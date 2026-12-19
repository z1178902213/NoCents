"""Book templates. Existing taxonomies are extended only on explicit request."""
from __future__ import annotations

import unicodedata
import uuid

from .preset_catalog import DETAILS, EXTRA_TAGS


# Stable keys are independent of order. Existing books may use different IDs.
_GROUPS = [
    ("food", "餐饮", "#F59E0B", """
        breakfast:早餐 quick_meal:快餐简餐 restaurant:正餐聚餐 buffet:自助餐 hotpot:火锅 barbecue:烧烤烤肉
        noodles:面饭粉粥 canteen:食堂 late_meal:夜宵 takeout:外卖 snacks:零食 drinks:咖啡茶饮
        bakery:烘焙甜点 beverage:水与饮料 liquor:酒水 tobacco:烟草
    """),
    ("grocery", "生鲜食材", "#78A651", """
        produce:蔬菜水果 meat:肉禽蛋类 fish:水产海鲜 dairy:乳品豆制品 staples:米面粮油
        spice:调料干货 frozen:冷冻速食 prepared:熟食卤味
    """),
    ("transport", "交通", "#3B82F6", """
        bus:公交巴士 metro:地铁轻轨 ride:网约车 taxi:出租车 bike:共享单车 scooter:共享电动车
        train:火车高铁 flight:机票 coach:长途客车 ferry:轮船渡轮 carpool:顺风车 rental:租车
        transit_card:交通卡充值 designated_driver:代驾
    """),
    ("auto", "用车", "#5084B4", """
        fuel:加油 ev:充电换电 parking:停车费 toll:高速过路费 wash:洗车美容 maintenance:车辆保养
        repair_car:车辆维修 parts_car:汽车配件 auto_cover:车险 inspection:年检车税 violation:交通罚款
        buy_car:购车 buy_bike:自行车与电动车 driving:驾照培训
    """),
    ("shopping", "购物", "#8B5CF6", """
        market:商超便利 daily_goods:日用百货 devices:数码配件 phone:手机平板 laptop:电脑硬件
        camera:摄影器材 audio:影音设备 smart:智能穿戴 secondhand:二手物品 toys:玩具模型
        stationery:文具办公 jewelry:珠宝首饰 flowers:鲜花绿植
    """),
    ("clothing", "服饰", "#9569BC", """
        shirts:上衣 outerwear:外套 jackets:羽绒保暖 trousers:裤装 skirts:裙装 shoes:鞋靴
        underwear:内衣袜子 activewear:运动服饰 bags:箱包 hats:帽子配饰 tailoring:洗衣改衣
    """),
    ("home", "居家", "#10B981", """
        rent:房租 property:物业费 water:水费 electricity:电费 gas:燃气费 heating:供暖费
        furniture:家具家装 renovation:装修建材 appliance:家用电器 kitchen:厨具餐具 bedding:床品家纺
        storage:收纳整理 cleaner:清洁用品 housekeeping:家政保洁 repairs:家电维修 lock:开锁换锁
        moving:搬家搬运 estate:购房费用
    """),
    ("care", "个护美容", "#C77AA1", """
        hygiene:洗护用品 skincare:护肤保养 beauty:彩妆香水 haircut:理发造型 nails:美甲美睫
        salon:美容护理 spa:按摩足浴 glasses:眼镜隐形 menstrual:生理用品
    """),
    ("medical", "医疗", "#EF4444", """
        clinic:门诊挂号 hospital:住院手术 pharmacy:药品购置 tests:检查化验 physical:健康体检
        dental:口腔牙科 vaccine:疫苗接种 therapy:康复理疗 mental:心理咨询 medical_gear:医疗器械
        supplements:营养保健
    """),
    ("fitness", "运动健身", "#368F86", """
        gym:健身会籍 trainer:私教课程 sport_venue:运动场馆 swim:游泳 outdoor:户外露营
        sporting_goods:运动器材 events:赛事报名 skiing:滑雪滑冰
    """),
    ("entertainment", "娱乐", "#EC4899", """
        cinema:电影 theater:演出音乐节 karaoke:唱歌聚会 games:游戏充值 arcade:电玩桌游
        theme_park:游乐园 exhibits:展览活动 crafts:手作兴趣 instrument:乐器音乐 collectibles:收藏潮玩
        stream:直播打赏 lottery:彩票
    """),
    ("tourism", "旅行住宿", "#5384C4", """
        hotel:酒店民宿 attractions:景点门票 tours:跟团游 visa:签证证件 luggage:行李寄存
        souvenirs:旅行纪念品 guides:导游讲解 travel_gear:旅行用品
    """),
    ("digital", "数字服务", "#576CAE", """
        ai_subscription:AI_订阅 cloud:云服务 software:软件应用 storage_cloud:网盘存储
        video:影视会员 music:音乐会员 ebook:数字阅读 game_sub:游戏会员 shopping_sub:购物会员
        food_sub:外卖会员 domains:域名网站 developer:开发者服务 digital_goods:虚拟商品
    """),
    ("telecom", "通信话费", "#377A96", """
        mobile:手机话费 internet:宽带网络 data_pack:流量套餐 roaming:国际漫游 landline:固话电视
    """),
    ("education", "学习教育", "#4D88AC", """
        books:图书报刊 online_course:在线课程 training:培训辅导 tuition:学费学杂 exams:考试报名
        certs:证书办理 learning_tools:学习用品 languages:语言学习
    """),
    ("office", "工作经营", "#8572AE", """
        supplies:办公耗材 print:打印复印 office_rent:办公场地 material:原料进货 advertising:广告推广
        consulting:咨询服务 labor:劳务外包 meetings:会务展位 licenses:工商财税
    """),
    ("family", "母婴育儿", "#CD8790", """
        maternity:孕产检查 milk:奶粉辅食 diapers:尿裤湿巾 baby:母婴用品 kids_wear:童装童鞋
        childcare:托育幼儿园 parent_child:亲子活动 child_courses:少儿培训
    """),
    ("pets", "养宠", "#C39355", """
        pet_food:宠物食品 litter:猫砂清洁 pet_supplies:宠物用品 vet:宠物医疗 grooming:宠物美容
        boarding:宠物寄养
    """),
    ("social", "人情往来", "#CA6151", """
        gift_money:红包礼金 presents:礼物赠送 parents:孝敬长辈 support:家庭补贴 wedding:婚庆宴席
        parties:聚会活动 charity:公益捐款 funeral:丧葬祭扫
    """),
    ("services", "生活服务", "#70844B", """
        express:快递邮寄 courier:同城跑腿 freight:货运物流 laundry:干洗护理 photo:摄影冲印
        gov:政务办证 recycling:回收处理 tools:工具租赁
    """),
    ("finance", "费用与保障", "#627394", """
        bank_fees:银行手续费 annual_fee:银行卡年费 interest_cost:利息支出 installment_fee:分期手续费
        insurance:商业保险 social_security:社保医保 tax:税费 legal:法律服务
    """),
    ("income", "收入", "#22C55E", """
        salary:工资薪金 bonus:奖金提成 parttime:兼职劳务 profit:经营收入 dividend:利息分红
        allowance:补贴津贴 resale:闲置转卖 gifts_in:礼金收入 rent_in:租金收入
    """),
    ("other", "其他", "#6B7280", ""),
]

_TAGS = """
日常 运动 旅行 工作 礼品 通勤 出差 学习 家庭 育儿 宠物 健康 社交 聚餐 约会 亲子 孝亲 节日 生日 婚礼
早餐 午餐 晚餐 夜宵 饮品 零食 生鲜 堂食 外卖 自提 到店 配送 网购 线下 二手 海淘 团购 免税
订阅 自动续费 会员 充值 数字消费 优惠 优惠券 满减 折扣 积分抵扣 预售 分期
交通 用车 住宿 水电燃气 日用品 服饰 数码 维修 保养 保险 办公 教育 文娱 户外
自用 共同消费 AA制 可报销 已报销 固定支出 临时支出 大件 消耗品 耐用品
""".split()


def extend_presets(categories: list[dict], tags: list[str]) -> tuple[list[dict], list[str]]:
    def key(name: str) -> str:
        return "".join(unicodedata.normalize("NFKC", name).split()).casefold()

    result = list(categories)
    names = {key(c["name"]): c["id"] for c in result}
    used = {c["id"] for c in result}

    def add(ident: str, name: str, parent: str | None, color: str) -> str:
        if key(name) in names:
            return names[key(name)]
        while ident in used:
            ident = "preset_" + ident
        result.append({"id": ident, "name": name, "parent_id": parent, "color": color, "icon": "tag"})
        names[key(name)] = ident
        used.add(ident)
        return ident

    for group, label, color, children in _GROUPS:
        parent = add(group, label, None, color)
        for item in children.split():
            ident, name = item.split(":")
            add(ident, name.replace("_", " "), parent, color)
    colors = {label: color for _, label, color, _ in _GROUPS}
    for branch, leaves in DETAILS.items():
        group, section = branch.split("/")
        color = colors.get(group, "#548776")
        parent = None
        for part in (group, section):
            ident = uuid.uuid5(uuid.NAMESPACE_URL, "jianzhang/category/" + part).hex[:14]
            parent = add(ident, part, parent, color)
        for name in leaves.split():
            ident = uuid.uuid5(uuid.NAMESPACE_URL, "jianzhang/category/" + name).hex[:14]
            add(ident, name, parent, color)
    existing_tags = {key(t) for t in tags}
    combined = list(tags)
    for tag in [*_TAGS, *EXTRA_TAGS]:
        if key(tag) not in existing_tags:
            combined.append(tag)
            existing_tags.add(key(tag))
    return result, combined
