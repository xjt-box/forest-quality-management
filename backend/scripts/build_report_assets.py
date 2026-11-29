#!/usr/bin/env python3
"""Generate small, print-friendly report figures from the production report data."""

from __future__ import annotations

import json
import math
import sys
from collections import defaultdict
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from satellite_map import make_satellite_map
from report_appendix_maps import build_appendix_maps


ROOT = Path(sys.argv[1]).resolve()
PAYLOAD_PATH = Path(sys.argv[2]).resolve()
OUTPUT = Path(sys.argv[3]).resolve()
OUTPUT.mkdir(parents=True, exist_ok=True)

try:
    payload = json.loads(PAYLOAD_PATH.read_text(encoding="utf-8"))
except Exception as exc:  # pragma: no cover - surfaced to the caller
    raise SystemExit(f"report asset input is invalid: {exc}")


COLORS = {
    "ink": "#000000",
    "muted": "#444444",
    "grid": "#D9D9D9",
    "border": "#777777",
    "green": "#555555",
    "green_dark": "#222222",
    "green_light": "#E6E6E6",
    "gold": "#777777",
    "gold_light": "#EEEEEE",
    "blue": "#999999",
    "purple": "#BBBBBB",
    "white": "#FFFFFF",
    "paper": "#FFFFFF",
}


def font(size: int, bold: bool = False):
    # 中文字体候选：Windows / macOS / Linux 依次尝试。
    # 缺少中文字体时 PIL 只能退化为位图字体，图内中文会变成方块，因此 Windows 必须显式列出。
    windows = [
        "C:/Windows/Fonts/msyhbd.ttc" if bold else "C:/Windows/Fonts/msyh.ttc",
        "C:/Windows/Fonts/simhei.ttf",
        "C:/Windows/Fonts/simsun.ttc",
        "C:/Windows/Fonts/Deng.ttf",
        "C:/Windows/Fonts/msyh.ttc",
    ]
    macOS = [
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Light.ttc",
        "/System/Library/Fonts/Supplemental/Songti.ttc",
    ]
    linux = [
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc" if bold else "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for candidate in windows + macOS + linux:
        if Path(candidate).exists():
            try:
                return ImageFont.truetype(candidate, size)
            except OSError:
                pass
    return ImageFont.load_default()


def text(value, fallback="—"):
    value = "" if value is None else str(value).strip()
    return value or fallback


def number(value, default=0.0):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def fmt(value, digits=2):
    return f"{number(value):,.{digits}f}"


def rounded_box(draw, box, fill, outline=COLORS["border"], radius=18, width=2):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def title_block(draw, title, subtitle, width):
    draw.text((70, 42), title, font=font(42, True), fill=COLORS["ink"])
    draw.text((70, 98), subtitle, font=font(21), fill=COLORS["muted"])
    draw.line((70, 140, width - 70, 140), fill=COLORS["grid"], width=2)


def plan_species(plan):
    return text(plan.get("dominantSpecies") or plan.get("speciesComposition"), "未分类")


def plan_age(plan):
    value = number(plan.get("ageGroup"), -1)
    return {1: "幼龄林", 2: "中龄林", 3: "近熟林", 4: "成熟林", 5: "过熟林"}.get(int(value), "未分组")


def species_color(name, index=0):
    if "杉" in name:
        return COLORS["green"]
    if "木荷" in name:
        return COLORS["gold"]
    if "松" in name:
        return COLORS["blue"]
    return [COLORS["purple"], COLORS["green"], COLORS["gold"], COLORS["blue"]][index % 4]


def geojson_features(path):
    if not path or not Path(path).exists():
        return []
    try:
        value = json.loads(Path(path).read_text(encoding="utf-8"))
    except Exception:
        return []
    if value.get("type") == "Feature":
        return [value]
    return value.get("features", []) if value.get("type") == "FeatureCollection" else []


def geometry_rings(geometry):
    if not geometry:
        return []
    kind = geometry.get("type")
    coordinates = geometry.get("coordinates", [])
    if kind == "Polygon":
        return [coordinates[0]] if coordinates else []
    if kind == "MultiPolygon":
        return [polygon[0] for polygon in coordinates if polygon]
    return []


def property_value(properties, keys):
    for key in keys:
        if properties.get(key) not in (None, ""):
            return properties.get(key)
    return ""


def polygon_center(points):
    """Return an interior-friendly center for a projected polygon ring."""
    if not points:
        return 0.0, 0.0
    signed_area = 0.0
    center_x = 0.0
    center_y = 0.0
    for first, second in zip(points, points[1:] + points[:1]):
        cross = first[0] * second[1] - second[0] * first[1]
        signed_area += cross
        center_x += (first[0] + second[0]) * cross
        center_y += (first[1] + second[1]) * cross
    if abs(signed_area) < 1e-9:
        return sum(point[0] for point in points) / len(points), sum(point[1] for point in points) / len(points)
    factor = 1 / (3 * signed_area)
    return center_x * factor, center_y * factor


def point_inside(point, ring):
    x, y = point
    hit = False
    for first, second in zip(ring, ring[1:] + ring[:1]):
        x1, y1 = first
        x2, y2 = second
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1 or 1e-12) + x1:
            hit = not hit
    return hit


def interior_label_point(ring):
    """Choose a representative point inside even a concave small-class polygon."""
    candidates = [polygon_center(ring)]
    xs = [point[0] for point in ring]
    ys = [point[1] for point in ring]
    for row in range(1, 10):
        for column in range(1, 10):
            candidates.append((min(xs) + (max(xs) - min(xs)) * column / 10,
                               min(ys) + (max(ys) - min(ys)) * row / 10))
    valid = [candidate for candidate in candidates if point_inside(candidate, ring)]
    return max(valid, key=lambda candidate: min(abs(candidate[0] - p[0]) + abs(candidate[1] - p[1]) for p in ring)) if valid else candidates[0]


def draw_map():
    plans = payload.get("plans", [])
    features = geojson_features(payload.get("geojsonPath"))
    try:
        if make_satellite_map(features, OUTPUT / 'report-map.png', ROOT / 'local-data' / 'map-tile-cache', font,
                              text(payload.get('project', {}).get('name'))):
            return
    except Exception as exc:
        print(f'Satellite imagery unavailable; using vector map: {exc}', file=sys.stderr)
    width, height = 2600, 1550
    image = Image.new("RGB", (width, height), COLORS["paper"])
    draw = ImageDraw.Draw(image)
    name = text(payload.get("project", {}).get("name"), "森林质量提升项目")
    title_block(draw, "小班空间分布图", f"{name} · 真实矢量边界 · 卫星影像暂不可用 · 原始小班号", width)

    feature_rows = []
    for feature in features:
        candidate_rings = [ring for ring in geometry_rings(feature.get("geometry")) if len(ring) >= 3]
        if not candidate_rings:
            continue
        ring = max(candidate_rings, key=len)
        props = feature.get("properties", {})
        plot_id = text(property_value(props, ["XIAO_BAN", "小班号", "OBJECTID"]), str(len(feature_rows) + 1))
        species = text(property_value(props, ["YOU_SHI_SZ", "优势树种", "dominantSpecies"]), "未分类")
        feature_rows.append({"ring": ring, "props": props, "plot_id": plot_id, "species": species})
    points = [point for row in feature_rows for point in row["ring"] if len(point) >= 2]
    map_left, map_top, map_right, map_bottom = 90, 195, 1810, 1280
    if points:
        min_x = min(point[0] for point in points)
        max_x = max(point[0] for point in points)
        min_y = min(point[1] for point in points)
        max_y = max(point[1] for point in points)
        dx = max(max_x - min_x, 1e-9)
        dy = max(max_y - min_y, 1e-9)
        min_x -= dx * 0.03
        max_x += dx * 0.03
        min_y -= dy * 0.03
        max_y += dy * 0.03
        sx = (map_right - map_left) / max(max_x - min_x, 1e-9)
        sy = (map_bottom - map_top) / max(max_y - min_y, 1e-9)
        scale = min(sx, sy)
        cx = (min_x + max_x) / 2
        cy = (min_y + max_y) / 2
        mx = (map_left + map_right) / 2
        my = (map_top + map_bottom) / 2

        def project(point):
            return (int(mx + (point[0] - cx) * scale), int(my - (point[1] - cy) * scale))

        draw.rounded_rectangle((map_left, map_top, map_right, map_bottom), radius=14, fill="#FFFFFF", outline=COLORS["border"], width=2)
        _map_label_boxes = []
        for index, row in enumerate(feature_rows):
            polygon = [project(point) for point in row["ring"]]
            color = species_color(row["species"], index)
            draw.polygon(polygon, fill=color)
            draw.line(polygon + polygon[:1], fill="#FF2020", width=3)
            anchor_x, anchor_y = interior_label_point(polygon)
            marker = row["plot_id"]
            marker_font = font(19 if len(marker) <= 5 else 16, True)
            text_box = draw.textbbox((0, 0), marker, font=marker_font)
            marker_w = text_box[2] - text_box[0] + 20
            marker_h = text_box[3] - text_box[1] + 12
            label_x, label_y = anchor_x, anchor_y
            for dx, dy in [(0, 0), (0, -34), (0, 34), (42, 0), (-42, 0), (0, -68), (0, 68)]:
                candidate = (anchor_x + dx - marker_w / 2, anchor_y + dy - marker_h / 2,
                             anchor_x + dx + marker_w / 2, anchor_y + dy + marker_h / 2)
                if not any(candidate[0] < old[2] + 4 and candidate[2] > old[0] - 4 and candidate[1] < old[3] + 4 and candidate[3] > old[1] - 4 for old in _map_label_boxes):
                    label_x, label_y = anchor_x + dx, anchor_y + dy
                    break
            if (label_x, label_y) != (anchor_x, anchor_y):
                draw.line((anchor_x, anchor_y, label_x, label_y), fill="#FF2020", width=3)
            box = (label_x - marker_w / 2, label_y - marker_h / 2, label_x + marker_w / 2, label_y + marker_h / 2)
            draw.rounded_rectangle(box, radius=5, fill="#17231C", outline="#FFFFFF", width=2)
            draw.text((label_x, label_y), marker, font=marker_font, fill="#FFFFFF", anchor="mm")
            _map_label_boxes.append(box)
    else:
        # Keep the report useful when a project has no exported GeoJSON yet.
        draw.rounded_rectangle((map_left, map_top, map_right, map_bottom), radius=14, fill="#FFFFFF", outline=COLORS["border"], width=2)
        cols = 4
        cell_w, cell_h = 390, 170
        start_x, start_y = 170, 330
        for index, plan in enumerate(plans):
            x = start_x + (index % cols) * cell_w
            y = start_y + (index // cols) * cell_h
            rounded_box(draw, (x, y, x + 320, y + 105), COLORS["green_light"], COLORS["green"])
            draw.text((x + 20, y + 18), f"{index + 1:02d}  小班 {text(plan.get('smallClassId'), str(index + 1))}", font=font(24, True), fill=COLORS["ink"])
            draw.text((x + 20, y + 60), plan_species(plan), font=font(19), fill=COLORS["muted"])
        draw.text((map_left + 35, map_top + 35), "当前项目未提供可绘制的 GeoJSON，图中展示设计小班清单。", font=font(21), fill=COLORS["muted"])

    # North arrow
    arrow_x, arrow_y = 165, 300
    draw.text((arrow_x - 8, arrow_y - 55), "N", font=font(26, True), fill=COLORS["ink"])
    draw.polygon([(arrow_x, arrow_y), (arrow_x - 18, arrow_y + 65), (arrow_x, arrow_y + 50), (arrow_x + 18, arrow_y + 65)], fill=COLORS["ink"])
    draw.line((arrow_x, arrow_y, arrow_x, arrow_y + 90), fill=COLORS["ink"], width=3)

    # A separate index keeps every small-class name legible even when several
    # polygons are close together. The numbered markers on the map point here.
    panel_left, panel_top, panel_right, panel_bottom = 1880, 195, 2510, 1280
    rounded_box(draw, (panel_left, panel_top, panel_right, panel_bottom), COLORS["white"], COLORS["grid"], radius=16, width=2)
    draw.text((panel_left + 32, panel_top + 28), "小班编号索引", font=font(29, True), fill=COLORS["green_dark"])
    draw.text((panel_left + 32, panel_top + 78), "图内直接标注原始小班号", font=font(18), fill=COLORS["muted"])
    index_rows = feature_rows or [{"plot_id": text(plan.get("smallClassId"), str(index + 1)), "species": plan_species(plan)} for index, plan in enumerate(plans)]
    for index, row in enumerate(index_rows):
        column = index // 10
        row_index = index % 10
        x = panel_left + 32 + column * 292
        y = panel_top + 145 + row_index * 88
        marker = f"{index + 1:02d}"
        draw.ellipse((x, y, x + 42, y + 42), fill=COLORS["green_dark"], outline=COLORS["green_dark"])
        draw.text((x + 21, y + 21), marker, font=font(17, True), fill=COLORS["white"], anchor="mm")
        draw.text((x + 58, y + 4), text(row.get("plot_id")), font=font(22, True), fill=COLORS["ink"])
        draw.text((x + 58, y + 34), text(row.get("species"), "未分类"), font=font(16), fill=COLORS["muted"])

    # Legend and map summary
    legend = []
    for plan in plans:
        species = plan_species(plan)
        if species not in legend:
            legend.append(species)
    if not legend:
        legend = ["未分类"]
    lx, ly = 140, 1390
    draw.text((lx, ly), "优势树种", font=font(20, True), fill=COLORS["muted"])
    for index, species in enumerate(legend[:5]):
        x = lx + 150 + index * 300
        color = species_color(species, index)
        draw.rectangle((x, ly + 2, x + 24, ly + 26), fill=color, outline=COLORS["green_dark"])
        draw.text((x + 36, ly), species, font=font(18), fill=COLORS["ink"])
    area = sum(number(plan.get("areaMu")) for plan in plans)
    draw.text((1880, ly), f"小班数 {len(plans)} · 设计面积 {fmt(area)} 亩", font=font(19), fill=COLORS["muted"])
    image.save(OUTPUT / "report-map.png", optimize=True)


def horizontal_bars(draw, x, y, width, values, colors, title):
    draw.text((x, y), title, font=font(25, True), fill=COLORS["green_dark"])
    values = [(text(label, "未分组"), number(value)) for label, value in values]
    max_value = max([value for _, value in values] or [1]) or 1
    for index, (label, value) in enumerate(values):
        row_y = y + 65 + index * 62
        draw.text((x, row_y + 8), label[:12], font=font(19), fill=COLORS["ink"])
        bar_x = x + 235
        bar_width = max(8, int((value / max_value) * (width - 350)))
        draw.rounded_rectangle((bar_x, row_y, bar_x + bar_width, row_y + 38), radius=8, fill=colors[index % len(colors)])
        draw.text((bar_x + bar_width + 14, row_y + 8), f"{fmt(value)} 亩", font=font(18), fill=COLORS["muted"])


def draw_structure_panel(filename, title, subtitle, values, colors, footnote):
    width, height = 2200, 900
    image = Image.new("RGB", (width, height), COLORS["white"])
    draw = ImageDraw.Draw(image)
    title_block(draw, title, subtitle, width)
    rounded_box(draw, (70, 185, 2130, 770), "#FFFFFF", COLORS["grid"])
    horizontal_bars(draw, 125, 235, 1950, sorted(values, key=lambda item: item[1], reverse=True), colors, title)
    draw.text((125, 805), footnote, font=font(18), fill=COLORS["muted"])
    image.save(OUTPUT / filename, optimize=True)


def draw_structure():
    plans = payload.get("plans", [])
    name = text(payload.get("project", {}).get("name"), "森林质量提升项目")
    species = defaultdict(float)
    ages = defaultdict(float)
    for plan in plans:
        species[plan_species(plan)] += number(plan.get("areaMu"))
        ages[plan_age(plan)] += number(plan.get("areaMu"))
    draw_structure_panel("report-structure-species.png", "优势树种面积结构", f"{name} · 按设计范围面积汇总", list(species.items()), [COLORS["green"], COLORS["gold"], COLORS["blue"], COLORS["purple"]], "面积单位：亩 · 由小班面积字段统一换算")
    draw_structure_panel("report-structure-age.png", "龄组面积结构", f"{name} · 按小班龄组代码转换汇总", list(ages.items()), ["#222222", "#555555", "#777777", "#999999", "#BBBBBB"], "龄组名称按小班属性代码转换，最终以调查成果和现场核定为准")


def draw_budget():
    width, height = 2200, 1050
    image = Image.new("RGB", (width, height), COLORS["paper"])
    draw = ImageDraw.Draw(image)
    name = text(payload.get("project", {}).get("name"), "森林质量提升项目")
    budget = payload.get("budget", {}) or {}
    manual = budget.get("pricingMode") == "MANUAL_MU"
    title_block(draw, "投资概算构成", f"{name} · {'亩均综合费用（含全部费用）' if manual else '六项费用拆分与概算总额'}", width)
    breakdown = budget.get("costBreakdown", {}) or {}
    labels = [("人工费", breakdown.get("labor")), ("材料费", breakdown.get("material")), ("机械费", breakdown.get("machine")), ("管理费", breakdown.get("management")), ("利润", breakdown.get("profit")), ("税金", breakdown.get("tax"))]
    values = [(label, number(value)) for label, value in labels]
    if manual:
        values = [("亩均综合费用", number(budget.get("total")))]
    total = number(budget.get("total"))
    max_value = max([value for _, value in values] or [1]) or 1
    rounded_box(draw, (100, 205, 2100, 900), COLORS["white"], COLORS["grid"])
    bar_x, bar_y, bar_w = 520, 295, 1320
    colors = ["#222222", "#444444", "#666666", "#888888", "#AAAAAA", "#CCCCCC"]
    for index, ((label, value), color) in enumerate(zip(values, colors)):
        y = bar_y + index * 82
        draw.text((170, y + 13), label, font=font(22, True), fill=COLORS["ink"])
        draw.rounded_rectangle((bar_x, y, bar_x + bar_w, y + 48), radius=10, fill="#EEEEEE")
        current_w = int((value / max_value) * bar_w) if max_value else 0
        if current_w:
            draw.rounded_rectangle((bar_x, y, bar_x + current_w, y + 48), radius=10, fill=color)
        draw.text((bar_x + bar_w + 24, y + 12), f"{fmt(value)} 元", font=font(21), fill=COLORS["ink"])
    draw.line((170, 820, 2030, 820), fill=COLORS["grid"], width=2)
    draw.text((170, 842), "概算总额", font=font(25, True), fill=COLORS["green_dark"])
    draw.text((520, 838), f"{fmt(total)} 元", font=font(30, True), fill=COLORS["green_dark"])
    draw.text((1550, 848), "实际亩数 × 综合单价" if manual else "工程量 × 单价 × 坡度系数", font=font(19), fill=COLORS["muted"])
    image.save(OUTPUT / "report-budget.png", optimize=True)


def draw_process():
    width, height = 2200, 650
    image = Image.new("RGB", (width, height), COLORS["white"])
    draw = ImageDraw.Draw(image)
    name = text(payload.get("project", {}).get("name"), "森林质量提升项目")
    title_block(draw, "成果生成流程", f"{name} · 数据、规则和成果文件的回溯关系", width)
    steps = [("01", "资料接入", "任务书 / 小班矢量"), ("02", "小班诊断", "现状参数与设计边界"), ("03", "方案与概算", "作业量和投资构成"), ("04", "成果交付", "报告 / 图件 / 附表")]
    start_x, box_w, gap = 120, 425, 110
    for index, (number_text, title, detail) in enumerate(steps):
        x = start_x + index * (box_w + gap)
        fill = COLORS["green_light"] if index in (0, 3) else COLORS["gold_light"]
        rounded_box(draw, (x, 240, x + box_w, 450), fill, COLORS["green"] if index in (0, 3) else COLORS["gold"])
        draw.text((x + 28, 268), number_text, font=font(22, True), fill=COLORS["green_dark"])
        draw.text((x + 28, 315), title, font=font(29, True), fill=COLORS["ink"])
        draw.text((x + 28, 374), detail, font=font(20), fill=COLORS["muted"])
        if index < len(steps) - 1:
            arrow_x = x + box_w + 20
            draw.line((arrow_x, 345, arrow_x + 62, 345), fill=COLORS["green"], width=5)
            draw.polygon([(arrow_x + 62, 345), (arrow_x + 42, 332), (arrow_x + 42, 358)], fill=COLORS["green"])
    image.save(OUTPUT / "report-process.png", optimize=True)


draw_map()
draw_structure()
draw_budget()
draw_process()
build_appendix_maps(ROOT, payload, OUTPUT, geojson_features(payload.get('geojsonPath')), font)
