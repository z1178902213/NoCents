"""Use the current book's taxonomy and evidence local to a receipt."""
from __future__ import annotations

import re
import sqlite3
import unicodedata
from collections import Counter, defaultdict
from typing import Any


def _category_key(value: str) -> str:
    text = unicodedata.normalize("NFKC", value).casefold()
    return re.sub(r"\s+", "", text).replace(">", "/").replace("→", "/")


def prompt_catalog(taxonomy: list[dict]) -> tuple[dict, dict[str, str]]:
    """Name keys keep large catalogs compact. Disambiguate duplicate names with their IDs."""
    names = Counter(c["name"] for c in taxonomy)
    ids = {c["id"] for c in taxonomy}
    keys = {c["id"]: c["id"] for c in taxonomy}
    labels = {}
    for c in taxonomy:
        name, ident = c["name"], c["id"]
        label = name if names[name] == 1 and name not in ids else f'{name}({ident})'
        while label in keys and keys[label] != ident:
            label += "#"
        keys[label] = ident
        labels[ident] = label
    groups = defaultdict(list)
    by_id = {item["id"]: item for item in taxonomy}
    aliases = defaultdict(set)
    for c in taxonomy:
        groups[labels.get(c.get("parent_id"), "")].append(labels[c["id"]])
        # Some models return breadcrumb paths, full-width brackets or omit
        # spaces. Build aliases locally, never collapse ambiguous names.
        current = c
        seen = set()
        path = []
        while current and current["id"] not in seen:
            seen.add(current["id"])
            path.insert(0, current["name"])
            current = by_id.get(current.get("parent_id"))
        for alias in (c["name"], labels[c["id"]], "/".join(path)):
            aliases[_category_key(alias)].add(c["id"])
    for name, matches in aliases.items():
        if len(matches) == 1:
            keys.setdefault(name, next(iter(matches)))
    return dict(groups), keys


def decode_category_keys(row: dict, keys: dict[str, str]) -> None:
    def resolve(value):
        if not isinstance(value, str):
            return value
        return keys.get(value.strip(), keys.get(_category_key(value), value))

    row["category_id"] = resolve(row.get("category_id"))
    if isinstance(row.get("additional_category_ids"), list):
        row["additional_category_ids"] = [resolve(key) for key in row["additional_category_ids"]]
    if isinstance(row.get("items"), list):
        for item in row["items"]:
            if isinstance(item, dict):
                item["category_id"] = resolve(item.get("category_id"))


# Product evidence, never a bank name or generic payment channel. Matching by
# category name lets the same rules work when a book supplies its own IDs.
_RULES = (
    ("AI 订阅", r"(?:CHATGPT|GPT|CLAUDE|GEMINI|COPILOT)(?:PLUS|PRO|会员|订阅|月卡|年卡|代充|续费)|AI订阅"),
    ("云服务", r"腾讯云|阿里云|华为云|云服务器|云主机|域名续费|云服务费"),
    ("手机话费", r"手机充值|话费充值|充值话费|手机话费"),
    ("流量套餐", r"流量包|流量套餐"),
    ("宽带网络", r"宽带费|宽带续费"),
    ("通信话费", r"通信费"),
    ("红包礼金", r"^(?:微信|支付宝)?红包$|随礼|婚礼礼金"),
    ("数码配件", r"杜邦线|数据线|电源适配器|充电头|充电器|理线器|拓展坞|扩展坞|读卡器|固态硬盘|内存条|鼠标|键盘"),
    ("商超便利", r"超市|便利店|生鲜商店|买菜"),
    ("家用电器", r"烘鞋器|电饭煲|电热水壶|电风扇|空气炸锅|电磁炉"),
    ("收纳整理", r"理线器|收纳盒|收纳箱|收纳袋"),
    ("网约车", r"滴滴出行|滴滴快车|网约车|网约打车|打车费"),
    ("出租车", r"出租车费|出租汽车"),
    ("地铁轻轨", r"地铁乘车|地铁票|轨道交通|地铁出行|地铁扣款|地铁车费"),
    ("公交巴士", r"公交乘车|公交车费|公交集团|公共汽车"),
    ("共享单车", r"共享单车|美团单车|哈啰单车|青桔单车"),
    ("火车高铁", r"高铁票|高铁车票|动车票|火车票|铁路12306|铁路客票"),
    ("机票", r"飞机票|航空客票|机票款|航班机票"),
    ("酒店民宿", r"酒店住宿|住宿费|酒店房费|民宿预订"),
    ("停车费", r"停车费|停车缴费|路边停车"),
    ("加油", r"汽油|柴油|加油站|加油费"),
    ("高速过路费", r"高速通行费|高速公路费|ETC扣款"),
    ("充电换电", r"充电桩|换电费|汽车充电"),
    ("电费", r"电费缴纳|电费充值|国家电网|南方电网|^电费$"),
    ("水费", r"自来水费|供水公司|水费缴纳|^水费$"),
    ("燃气费", r"天然气费|燃气缴费|燃气费"),
    ("房租", r"房租|住房租金"),
    ("物业费", r"物业费|物业管理费"),
    ("快递邮寄", r"快递费|寄件费|顺丰速运|邮寄费"),
    ("药品购置", r"大药房|药店购药|药品费"),
    ("宠物食品", r"猫粮|狗粮|猫罐头|宠物食品"),
    ("宠物医疗", r"宠物医院|宠物诊疗|猫咪疫苗|犬猫疫苗"),
    ("电影", r"电影票|电影院|影城购票"),
    ("健身会籍", r"健身卡|健身会籍"),
    ("理发造型", r"理发店|洗剪吹|剪发费"),
    ("图书报刊", r"图书购置|购书款|书店购书"),
    ("在线课程", r"在线课程|网课费"),
    ("影视会员", r"腾讯视频会员|爱奇艺会员|优酷会员|哔哩哔哩大会员"),
    ("音乐会员", r"网易云音乐会员|QQ音乐会员|音乐绿钻"),
    ("网盘存储", r"百度网盘|夸克网盘|ICLOUD\+"),
    ("游戏充值", r"游戏充值|游戏点券|游戏内购"),
    ("蔬菜水果", r"生鲜水果|水果店|蔬菜配送|果蔬店"),
    ("烘焙甜点", r"面包店|蛋糕|蛋挞|甜甜圈|可颂"),
    ("早餐", r"早餐|早点铺|早餐店"),
    ("火锅", r"火锅|海底捞"),
    ("面饭粉粥", r"牛肉面|螺蛳粉|炒饭|拌面|米线|猪脚饭|拉面"),
    ("零食", r"零食|薯片|巧克力|糖果|坚果礼盒"),
    ("咖啡茶饮", r"咖啡|奶茶|拿铁|美式冰饮|茶饮|星巴克|喜茶|蜜雪冰城"),
    ("自助餐", r"自助餐|自助料理|自助火锅|自助烤肉"),
    ("快餐简餐", r"汉堡|炸鸡|快餐|简餐|肯德基|麦当劳|猪脚饭|兰州拉面|盖浇饭|便当"),
    ("外卖会员", r"外卖会员"),
    ("外卖", r"外卖(?!会员)|饿了么"),
)

_CATEGORY_TAGS = {
    "餐饮": ["日常"], "生鲜食材": ["生鲜"], "交通": ["交通"], "用车": ["用车"],
    "数字服务": ["数字消费"], "通信话费": ["日常"], "居家": ["日常"], "服饰": ["服饰"],
    "医疗": ["健康"], "养宠": ["宠物"], "母婴育儿": ["育儿"], "学习教育": ["教育"],
    "运动健身": ["运动"], "娱乐": ["文娱"], "酒店民宿": ["住宿"],
    "咖啡茶饮": ["饮品"], "水与饮料": ["饮品"], "外卖": ["外卖"], "早餐": ["早餐"],
    "夜宵": ["夜宵"], "零食": ["零食"], "AI 订阅": ["订阅"], "手机话费": ["充值"],
    "数码配件": ["数码"], "电脑硬件": ["数码"], "手机平板": ["数码"], "日用百货": ["日用品"],
    "电费": ["水电燃气"], "水费": ["水电燃气"], "燃气费": ["水电燃气"],
    "车辆保养": ["保养"], "车辆维修": ["维修"], "车险": ["保险"], "商业保险": ["保险"],
}
_SCENES = (
    ("网购", r"淘宝订单|天猫订单|京东商城|拼多多订单|网购"),
    ("订阅", r"订阅|月度续费|年度续费|连续包月|连续包年"),
    ("自动续费", r"自动续费扣款|连续包月|连续包年"), ("会员", r"会员费|会员续费|会员订阅"),
    ("充值", r"充值|充话费"), ("优惠券", r"优惠券抵扣|使用优惠券"),
    ("自提", r"到店自提|门店自提"), ("堂食", r"堂食订单|门店堂食"),
    ("午餐", r"午餐|午饭"), ("晚餐", r"晚餐|晚饭"),
)


def suggested_tags(taxonomy: list[dict], allowed: set[str], ids: list[str | None],
                   title: str, merchant: str, note: str = "") -> list[str]:
    """Combine product labels and explicit receipt evidence without inferring intent."""
    by_id = {c["id"]: c for c in taxonomy}
    choices: list[str] = []
    visited = set()
    for key in ids:
        while key in by_id and key not in visited:
            visited.add(key)
            category = by_id[key]
            choices.extend(_CATEGORY_TAGS.get(category["name"], []))
            key = category.get("parent_id")
    text = " ".join((title or "", merchant or "", note or ""))
    choices.extend(tag for tag, pattern in _SCENES if re.search(pattern, text))
    return list(dict.fromkeys(tag for tag in choices if tag in allowed))


def product_categories(title: str, merchant: str, note: str = "") -> list[str]:
    """Return likely category names in priority order, without creating any."""
    def normalize(value: str) -> str:
        return re.sub(r"\s+", "", unicodedata.normalize("NFKC", value)).upper()

    # A supermarket can sell any product. Use the merchant only when the
    # actual title does not supply a product match.
    names = []
    for text in (normalize(title), normalize(merchant)):
        names = [name for name, pattern in _RULES if re.search(pattern, text)]
        if names:
            break
    if "外卖" not in names and re.search(r"外卖订单|外卖配送|(?:美团|淘宝|平台)外卖", note):
        names.append("外卖")
    return names


def _previous_category(connection: sqlite3.Connection, book_id: str, title: str, merchant: str) -> str | None:
    # Keep private history local. A merchant alone may sell unrelated products.
    if not title or not merchant or title in {"付款", "订单", "消费", "商品", "待补充", "扫码支付"}:
        return None
    matches = connection.execute(
        "SELECT DISTINCT category_id FROM records WHERE book_id=? AND type='expense' AND title=? "
        "AND merchant=? AND category_id IS NOT NULL AND category_id!='other' AND items_json='[]' LIMIT 2",
        (book_id, title, merchant),
    ).fetchall()
    return matches[0][0] if len(matches) == 1 else None


def receipt_categories(connection: sqlite3.Connection, book_id: str, taxonomy: list[dict[str, Any]],
                       raw: dict[str, Any], kind: str) -> tuple[str | None, list[str], bool]:
    parents = {item["id"]: item.get("parent_id") for item in taxonomy}

    def ancestors(key: str | None) -> set[str]:
        seen = set()
        while key and (key := parents.get(key)) and key not in seen:
            seen.add(key)
        return seen

    def allowed(key: Any) -> bool:
        return isinstance(key, str) and key in parents and (
            kind != "expense" or (key != "income" and "income" not in ancestors(key)))

    primary = raw.get("category_id") or None
    invalid = bool(primary and not allowed(primary))
    if invalid:
        primary = None
    extra = raw.get("additional_category_ids")
    extra = extra if isinstance(extra, list) else []
    ids = list(dict.fromkeys(key for key in extra if allowed(key) and key != "other"))
    if kind == "expense":
        title = str(raw.get("title") or "").strip()
        merchant = str(raw.get("merchant") or "").strip()
        learned = _previous_category(connection, book_id, title, merchant) if primary in (None, "other") else None
        if allowed(learned):
            primary = learned
        labels = product_categories(title, merchant, str(raw.get("note") or ""))
        by_name = defaultdict(list)
        for item in taxonomy:
            by_name[item["name"]].append(item["id"])
        # A single consistently classified item also helps when the title is
        # only an order label and the model omitted the record-level category.
        items = raw.get("items")
        if isinstance(items, list) and items and all(isinstance(item, dict) and allowed(item.get("category_id")) for item in items):
            item_ids = {item["category_id"] for item in items}
            if len(item_ids) == 1 and "other" not in item_ids:
                labels.insert(0, next(item["name"] for item in taxonomy if item["id"] in item_ids))
        inferred = []
        for label in [title, *labels]:
            matches = by_name[label]
            if len(matches) == 1 and matches[0] != "other" and allowed(matches[0]):
                inferred.append(matches[0])
        # Promote a specific product over a generic ancestor. Do not replace
        # another explicit category merely because a keyword also matched.
        for key in inferred:
            if primary in (None, "other") or primary in ancestors(key):
                primary = key
        ids = list(dict.fromkeys([*ids, *inferred]))
        broader = set().union(*(ancestors(key) for key in [primary, *ids]))
        ids = [key for key in ids if key not in broader]
    if primary in (None, "other") and ids:
        primary = ids.pop(0)
    additional = [key for key in ids if key != primary]
    return primary, additional, invalid and not primary
