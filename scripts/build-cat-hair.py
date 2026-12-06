import bpy
import bmesh
import bisect
import math
import random
from mathutils import Matrix, Vector, kdtree

# 从 cabin-cat3.glb 生成带「毛发卡片」的 cabin-cat4.glb。
# 每张卡片是一条沿毛流弯曲的窄带，贴程序化 alpha 毛发纹理；
# 权重取自卡片根部所在三角面的插值，导出后仍随骨骼/Idle 动画一起动。

SRC = r"C:/Projects/my-website/glittery-manatee-38c659/public/models/cabin-cat3.glb"
DST = r"C:/Projects/my-website/glittery-manatee-38c659/public/models/cabin-cat4.glb"
RNG = random.Random(20261204)

# 按区域分配卡片数量：腿面积大但毛短，给少一点；胸/颈是重点
REGION_COUNT = {
    'body': 9000,
    'leg': 4200,
    'head': 3800,
    'neck': 3000,
    'chest': 3400,
    'tail': 3800,
}

# 各区域毛长上限（模型空间单位）。猫整只高 3.8849，教程里短毛约体高 3–5%，
# 也就是 0.12–0.19；卫毛可以更长，但不能长到把轮廓糊掉。
MAX_LEN = {
    'body': 0.24,
    'leg': 0.16,
    'head': 0.20,
    'neck': 0.28,
    'chest': 0.26,
    'tail': 0.38,
}

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
body = next(o for o in bpy.data.objects if o.type == 'MESH' and o.parent == arm)
arm.data.pose_position = 'REST'
bpy.context.view_layer.update()

# 先在绑定姿态里把猫头捏成波斯猫比例（压短口鼻、加宽脸颊、收耳、头略放大），
# 这样后面的毛发直接长在最终脸上，运行时不再做任何变形。
head_world = arm.matrix_world @ arm.data.bones['Head'].head_local
head_group = body.vertex_groups['Head'].index
HEAD_GROW = 1.0
HEAD_SINK = 0.08
mw_body = body.matrix_world
inv_body = mw_body.inverted()
for v in body.data.vertices:
    best = max(v.groups, key=lambda g: g.weight, default=None)
    if best is None or best.group != head_group:
        continue
    head_weight = best.weight
    p = mw_body @ v.co
    fwd, lateral, height = p.x, p.y, p.z
    if height < 3.512 and fwd > 1.25:
        # 波斯猫是扁脸：只留很小的口鼻前突，鼻梁几乎和眼睛在同一平面。
        fwd = 1.25 + (fwd - 1.25) * 0.5
    if 3.10 < height < 3.70 and abs(lateral) > 0.11:
        lateral *= 1.16
    # 口鼻再收窄一点，粉鼻头就不会占据半张脸。
    if fwd > 1.12 and 2.98 < height < 3.34 and abs(lateral) < 0.24:
        lateral *= 0.8
    if height > 3.72:
        # 参考图里的波斯猫耳朵小而圆、位置低而宽，只有耳尖从毛里露出来。
        lateral *= 0.7
        height = 3.72 + (height - 3.72) * 0.72
    grow = 1 + (HEAD_GROW - 1) * head_weight
    p = head_world + (Vector((fwd, lateral, height)) - head_world) * grow
    # 头沉进围脖：波斯猫几乎没有脖子，头和身体直接连成一团。
    p.z -= HEAD_SINK * head_weight
    v.co = inv_body @ p

# 短腿 + 圆身：拿破仑猫的招牌。下半身压得更短，躯干横向撑圆。
for v in body.data.vertices:
    p = mw_body @ v.co
    if p.z < 2.9:
        p.x = -0.3115 + (p.x + 0.3115) * 1.14
        p.y *= 1.14
    if p.z < 1.549:
        p.z = 1.549 - (1.549 - p.z) * 0.62
    # 深胸 + 收腹：前胸下沉、后腹上提，侧面才不是一块直上直下的毛砖。
    if p.x > 0.35 and 1.15 < p.z < 2.3:
        p.z -= 0.1 * min(1.0, (p.x - 0.35) / 0.9)
    if p.x < -0.5 and 1.2 < p.z < 2.2:
        p.z += 0.08 * min(1.0, (-0.5 - p.x) / 0.9)
    # 参考图里的拿破仑/波斯是长身子短腿：躯干再拉长一成，
    # 头不跟着动，胸腹和前后腿之间的距离自然拉开。
    if p.z < 3.0:
        p.x = -0.4 + (p.x + 0.4) * 1.1
    v.co = inv_body @ p
body.data.update()
bpy.context.view_layer.update()

# 换成波斯猫半身像后，旧猫头（Head 主导的顶点）要删掉：
# 一是毛发采样不能再往旧脸上长毛，二是避免旧五官从新头内部穿出来。
bm = bmesh.new()
bm.from_mesh(body.data)
dvert = bm.verts.layers.deform.active
doomed = [v for v in bm.verts if v[dvert].get(head_group, 0.0) > 0.1]
print('remove old head verts', len(doomed))
bmesh.ops.delete(bm, geom=doomed, context='VERTS')
bm.to_mesh(body.data)
bm.free()
body.data.update()
bpy.context.view_layer.update()

dg = bpy.context.evaluated_depsgraph_get()
body_eval = body.evaluated_get(dg)
body_mesh = body_eval.to_mesh()
mw = body_eval.matrix_world
positions = [mw @ v.co for v in body_mesh.vertices]
weights = []
for v in body.data.vertices:
    w = {}
    for g in v.groups:
        if g.weight > 0.001:
            w[body.vertex_groups[g.group].name] = g.weight
    weights.append(w)

normals = [Vector((0, 0, 0)) for _ in positions]
tris = []
body_mesh.calc_loop_triangles()
for lt in body_mesh.loop_triangles:
    a, b, c = lt.vertices
    pa, pb, pc = positions[a], positions[b], positions[c]
    n = (pb - pa).cross(pc - pa)
    area = n.length * 0.5
    if area <= 0:
        continue
    n.normalize()
    normals[a] += n * area
    normals[b] += n * area
    normals[c] += n * area
    tris.append((a, b, c, area, n))
for i, n in enumerate(normals):
    normals[i] = n.normalized() if n.length > 1e-9 else Vector((0, 0, 1))

# 头骨与眼睛参考
head = arm.matrix_world @ arm.data.bones['Head'].head_local
head_verts = [positions[i] for i, w in enumerate(weights) if w.get('Head', 0) > 0.5]
head_max_x = max((p.x for p in head_verts), default=head.x)
height_span = max(p.z for p in positions) - min(p.z for p in positions)
scale = 1.8 / max(height_span, 1e-3)
eye_z = head.z - HEAD_SINK + 0.25 * 1.08 / scale * HEAD_GROW
eye_span = 0.084 * 1.08 / scale * HEAD_GROW
eye_radius = 0.044 * 1.08 / scale * HEAD_GROW
eye_centers = []
for side in (-1, 1):
    ey = side * eye_span
    candidates = [p for p in head_verts if abs(p.y - ey) < 0.18 and abs(p.z - eye_z) < 0.18]
    surface_x = max((p.x for p in candidates), default=head_max_x)
    eye_centers.append(Vector((surface_x - 0.013, ey, eye_z)))
nose_center = Vector((head_max_x - 0.03 * HEAD_GROW, 0, eye_z - 0.14 * HEAD_GROW))
neck_point = arm.matrix_world @ arm.data.bones['Neck'].head_local

tail_dirs = {
    'tail1': Vector((-0.76, 0, 1.04)),
    'tail2': Vector((-0.6, 0, 1.2)),
    'tail3': Vector((-0.7, 0, 1.1)),
    'tail4': Vector((-0.5, 0, 1.3)),
}
tail_root = arm.matrix_world @ arm.data.bones['tail1'].head_local


def dominant(w):
    best_name = ''
    best = 0.0
    for name, value in w.items():
        if value > best:
            best = value
            best_name = name
    return best_name


def region_of(bone):
    if bone == 'Head':
        return 'head'
    if bone in tail_dirs:
        return 'tail'
    if bone == 'Neck':
        return 'neck'
    if bone == 'chest':
        return 'chest'
    if 'Leg' in bone or 'Foot' in bone:
        return 'leg'
    return 'body'


def mix_weights(a, b, c, wa, wb, wc):
    out = {}
    for w, f in ((a, wa), (b, wb), (c, wc)):
        for name, value in w.items():
            out[name] = out.get(name, 0.0) + value * f
    items = sorted(out.items(), key=lambda kv: -kv[1])[:4]
    total = sum(v for _, v in items) or 1.0
    return {name: value / total for name, value in items}


def cell_noise(p, size=0.2):
    x = math.floor(p.x / size)
    y = math.floor(p.y / size)
    z = math.floor(p.z / size)
    h = (x * 73856093) ^ (y * 19349663) ^ (z * 83492791)
    h = (h ^ (h >> 13)) * 1274126177 & 0xFFFFFFFF
    return (h % 10000) / 10000.0


# —— 银渐层配色 ——
# 参考 Doll face silver Persian（Wikimedia Commons）：白围脖 → 银灰身体 → 炭灰尾尖/耳尖。
# 顶点色是线性空间，先按 sRGB 十六进制转线性，避免三通道直接填 0.7 变成过曝的浅灰。
def clamp01(value):
    return min(1.0, max(0.0, value))


def srgb_linear(channel):
    value = channel / 255.0
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4


def hex_linear(code):
    code = code.lstrip('#')
    return Vector(tuple(srgb_linear(int(code[i:i + 2], 16)) for i in (0, 2, 4)))


PALE_FUR = hex_linear('#D9D3C6')      # 胸口、面部最亮层（刻意避开纯白）
SILVER_FUR = hex_linear('#7E7B74')    # 身体主体银灰
SILVER_DEEP = hex_linear('#5C5A55')   # 背部阴影
BELLY_FUR = hex_linear('#ABA598')     # 腹部、腿内侧
CHAR_FUR = hex_linear('#333130')      # 尾尖、耳尖
PINK_FUR = hex_linear('#B06A66')      # 鼻头
EAR_PINK = hex_linear('#B98F89')      # 耳内
MUZZLE_FUR = hex_linear('#E3DDD0')    # 口鼻/下巴的浅奶油色（不是纯白）

# 眼睛：位置和开口尺寸是在最终胸像上量出来的（闭眼眼睑是一枚细长的杏仁镜片）。
EYE_Y = 0.150
EYE_Z = 3.305
EYE_OPEN_W = 0.060
EYE_OPEN_H = 0.050


def tail_amount(p):
    """0 = 尾根，1 = 尾尖。"""
    return clamp01((p - tail_root).length / 1.75)


def card_fur_color(p, region, n):
    """身体毛卡的基色：用连续的位置权重混合，避免前后半身出现Color断层。"""
    color = SILVER_FUR.copy()
    # 胸前/面部高光区：沿 x、z 平滑过渡，取代按骨骼区域硬切。
    # 前胸到下巴是一整块奶油白：从胸口一直淡到腿根，而不是只有上胸一小段。
    front = clamp01((p.x + 0.3) / 1.2)
    chest = front * clamp01((p.z - 0.25) / 1.15)
    color = color.lerp(PALE_FUR, 0.9 * chest)
    # 腹部和腿内侧比背部浅一档，但同样避开纯白。
    belly = clamp01((2.05 - p.z) / 0.7)
    if region in ('body', 'leg'):
        color = color.lerp(BELLY_FUR, 0.55 * belly)
    # 背部和后半身压暗：上表面越靠后越深。
    back = clamp01(n.z) * clamp01((p.z - 1.6) / 1.2)
    rear = clamp01((0.3 - p.x) / 1.2) * clamp01((p.z - 1.7) / 1.0)
    color = color.lerp(SILVER_DEEP, 0.5 * back + 0.35 * rear)
    if region == 'tail':
        color = color.lerp(CHAR_FUR, 0.8 * tail_amount(p))
    return color


def ruff_fur_color(p):
    """围脖/胸前过渡毛：前胸偏奶油白，两侧和上缘逐渐转银灰。"""
    front = clamp01((p.x - 0.45) / 0.7)
    side = clamp01((abs(p.y) - 0.14) / 0.32)
    top = clamp01((p.z - 2.55) / 0.55)
    silver = 0.52 * side + 0.3 * top * (1.0 - 0.7 * front)
    color = PALE_FUR.copy().lerp(SILVER_FUR, clamp01(silver))
    color = color.lerp(BELLY_FUR, 0.18 * front * clamp01((2.9 - p.z) / 0.5))
    return color


def bust_fur_color(p, normal=None):
    """头模顶点色：脸和围脖最亮，头顶/后脑银，耳尖炭灰，鼻头一点粉。"""
    color = PALE_FUR.copy()
    crown = clamp01((p.z - 3.22) / 0.46)
    crown = crown * crown * (3.0 - 2.0 * crown)
    side = clamp01((abs(p.y) - 0.16) / 0.3)
    side = side * side * (3.0 - 2.0 * side)
    # 银渐层的灰主要从额头/头顶向下、从脸侧向中间过渡，口鼻保持浅色。
    color = color.lerp(SILVER_FUR, 0.6 * crown)
    color = color.lerp(SILVER_FUR, 0.32 * side * (0.35 + 0.65 * crown))
    # 额头/眉弓一条银灰带，银渐层的“面罩感”来自这里。
    brow = math.exp(-((p.z - 3.47) / 0.11) ** 2) * clamp01((p.x - 1.0) / 0.35)
    color = color.lerp(SILVER_DEEP, 0.36 * brow)
    # 脸侧和围脖外侧压一点银，扁脸才有转折。
    cheek = clamp01((abs(p.y) - 0.32) / 0.16) * clamp01((p.z - 2.95) / 0.2) * clamp01((3.45 - p.z) / 0.2)
    color = color.lerp(SILVER_FUR, 0.4 * cheek)
    ruff_side = clamp01((abs(p.y) - 0.35) / 0.25) * clamp01((2.95 - p.z) / 0.3)
    color = color.lerp(SILVER_FUR, 0.28 * ruff_side)
    # 口鼻和下巴保持全脸最浅，鼻子仍是一点暖粉。
    muzzle = clamp01((p.x - 1.35) / 0.14) * clamp01((3.28 - p.z) / 0.2) * clamp01((p.z - 2.95) / 0.2)
    color = color.lerp(MUZZLE_FUR, 0.55 * muzzle)
    # 耳内：只有朝前/朝内的耳廓面染暖粉，耳背仍然保持银灰。
    ear_inner = (
        clamp01((p.z - 3.48) / 0.12)
        * clamp01((abs(p.y) - 0.3) / 0.08)
        * clamp01((0.55 - abs(p.y)) / 0.12)
    )
    if normal is not None:
        # 只有耳廓正面（朝前/朝内）染粉，耳背保持银灰。
        ear_inner *= clamp01((normal.x - 0.1) / 0.5)
    color = color.lerp(EAR_PINK, 0.5 * ear_inner)
    ear = clamp01((p.z - 3.20) / 0.22) * clamp01((abs(p.y) - 0.24) / 0.12)
    color = color.lerp(CHAR_FUR, 0.9 * ear)
    nose = (p - Vector((1.53, 0.0, 3.19))).length
    color = color.lerp(PINK_FUR, 0.7 * clamp01((0.1 - nose) / 0.055))
    # 眼线：参考图里冰蓝虹膜外面有一道近黑的眼睑边，浅色脸上没有这圈，
    # 眼睛会像贴上去的贴纸。按同一个杏仁开口画一圈柔和的深色，边缘最重。
    if p.x > 1.15:
        d = min(
            math.sqrt(
                ((p.y - side * EYE_Y) / EYE_OPEN_W) ** 2
                + ((p.z - EYE_Z) / EYE_OPEN_H) ** 2
            )
            for side in (-1, 1)
        )
        if d < 1.5:
            liner = clamp01((1.22 - d) / 0.22)
            color = color.lerp(CHAR_FUR, 0.75 * liner * liner)
    return color


def body_fur_color(p):
    """皮毛底模：胸口随毛卡一起偏浅，背部和尾根保持银灰，缝隙不会显出一条灰带。"""
    color = SILVER_FUR.copy()
    if p.z < 1.95:
        color = color.lerp(BELLY_FUR, 0.6)
    front = clamp01((p.x + 0.3) / 1.2) * clamp01((p.z - 0.25) / 1.25)
    color = color.lerp(PALE_FUR, 0.6 * front)
    if p.x < -1.0:
        color = color.lerp(CHAR_FUR, 0.55 * clamp01((-1.0 - p.x) / 1.3))
    return color


# 按区域整理三角形，方便按数量采样
region_tris = {name: [] for name in REGION_COUNT}
for tri in tris:
    a, b, c = tri[0], tri[1], tri[2]
    bones = [dominant(weights[a]), dominant(weights[b]), dominant(weights[c])]
    reg = region_of(max(set(bones), key=bones.count))
    region_tris[reg].append(tri)


def sample_region(region):
    pool = region_tris[region]
    total = sum(t[3] for t in pool)
    r = RNG.random() * total
    acc = 0.0
    for tri in pool:
        acc += tri[3]
        if acc >= r:
            return tri
    return pool[-1]


def build_region_tri(region):
    a, b, c, area, fn = sample_region(region)
    r1 = RNG.random()
    r2 = RNG.random()
    s1 = math.sqrt(r1)
    wa = 1.0 - s1
    wb = s1 * (1.0 - r2)
    wc = s1 * r2
    p = positions[a] * wa + positions[b] * wb + positions[c] * wc
    n = (normals[a] * wa + normals[b] * wb + normals[c] * wc).normalized()
    w = mix_weights(weights[a], weights[b], weights[c], wa, wb, wc)
    return p, n, w


ATLAS_PATH = r"C:/Projects/my-website/glittery-manatee-38c659/scripts/assets/hair-cycles.png"


def make_hair_texture():
    """把 BlenderKit 的「Hair cycles」发丝图集和脸部软绒区合成一张贴图。

    发丝图集来自 BlenderKit 资源 Hair cycles（royalty_free），原图是黑底白发丝的
    竖条图集，材质里用亮度当 alpha。这里逐像素把亮度转成 alpha，再把图集竖着翻转
    （毛根在 UV 的 v=0），最后在画布底部留一条软绒带给脸部短线用。
    """
    import numpy as np

    src = bpy.data.images.load(ATLAS_PATH)
    W0, H0 = src.size
    buf = np.empty(W0 * H0 * 4, dtype=np.float32)
    src.pixels.foreach_get(buf)
    pixels = buf.reshape(H0, W0, 4)
    rgb = pixels[:, :, :3].copy()
    # Blender 读进来的是线性值，先转回感知亮度再定 alpha，发丝才不会太虚。
    lum = np.power(np.clip(rgb.mean(axis=2), 0.0, 1.0), 1.0 / 2.2)
    alpha = np.clip((lum - 0.05) / 0.8, 0.0, 1.0) ** 0.85
    # 发丝本身是白的，图集底色是黑的；直接保留黑底会让半透明边缘渗黑，
    # 但全填纯白又会把发丝细节抹平（远看像一块毡）。这里保留 20% 左右的
    # 发丝亮度差，同时把最暗处抬到 0.8，既有细节又没有黑边。
    shade = 0.9 + 0.1 * lum
    rgb = np.empty_like(rgb)
    rgb[:, :, 0] = shade
    rgb[:, :, 1] = shade * 0.985
    rgb[:, :, 2] = shade * 0.95

    # 找竖直发丝条：列平均 alpha 足够高的连续区间，太矮的碎条（右下角那撮短的）丢掉。
    column = alpha.mean(axis=0)
    mask = column > 0.02
    runs = []
    start = None
    for x in range(W0):
        if mask[x] and start is None:
            start = x
        elif not mask[x] and start is not None:
            runs.append((start, x))
            start = None
    if start is not None:
        runs.append((start, W0))
    strips = []
    for x0, x1 in runs:
        if x1 - x0 < W0 * 0.04:
            continue
        coverage = (alpha[:, x0:x1].max(axis=1) > 0.15).mean()
        if coverage < 0.6:
            continue
        strips.append((x0 / W0, x1 / W0))
    if len(strips) < 3:
        strips = [(0.05, 0.26), (0.29, 0.5), (0.53, 0.62), (0.65, 0.76)]
    print('hair strips', [(round(a, 3), round(b, 3)) for a, b in strips])

    # 毛根应在 v=0。Blender 的像素缓冲从图片底行开始，源图集本身也是毛根在下，
    # 所以这里不再翻转；之前多翻了一次，导致卡片把毛尖当毛根、毛根堆在卡尖上。
    root_grad = (0.94 + 0.06 * (np.arange(H0) / max(1, H0 - 1))).astype(np.float32)
    rgb *= root_grad[:, None, None]

    # 用 alpha 当高度场生成发丝法线贴图。毛卡本身是光滑薄片，有了这根根毛的
    # 起伏，侧光下才不是一块白纸。强度压低一点，避免出现塑料拉丝感。
    gy, gx = np.gradient(alpha.astype(np.float32))
    nx = -gx * 2.2
    ny = gy * 2.2
    nz = np.ones_like(alpha, dtype=np.float32)
    norm_len = np.sqrt(nx * nx + ny * ny + nz * nz)
    normal_px = np.empty((H0, W0, 4), dtype=np.float32)
    normal_px[:, :, 0] = nx / norm_len * 0.5 + 0.5
    normal_px[:, :, 1] = ny / norm_len * 0.5 + 0.5
    normal_px[:, :, 2] = nz / norm_len * 0.5 + 0.5
    normal_px[:, :, 3] = 1.0

    S = 1024
    canvas = np.zeros((S, S, 4), dtype=np.float32)
    aw = min(W0, S)
    ah = min(H0, S)
    canvas[:ah, :aw, :3] = rgb[:ah, :aw]
    canvas[:ah, :aw, 3] = alpha[:ah, :aw]

    normal_canvas = np.zeros((S, S, 4), dtype=np.float32)
    normal_canvas[:ah, :aw] = normal_px[:ah, :aw]

    # 底部一条脸部软绒：均匀绒毛，没有深色毛根，短卡贴脸不会发灰。
    fy0 = int(S * 0.852)
    yy = np.arange(fy0, S, dtype=np.float32)[:, None]
    xx = np.arange(S, dtype=np.float32)[None, :]
    grain = np.random.default_rng(20261204).random((S - fy0, S)).astype(np.float32)
    fuzz = 0.62 + 0.28 * grain + 0.06 * np.sin(xx * 0.05 + yy * 0.04)
    fuzz = np.clip(fuzz, 0.45, 0.98)
    shade = 0.95 + 0.0002 * (yy - fy0)
    canvas[fy0:S, :, 0] = 0.99 * shade
    canvas[fy0:S, :, 1] = 0.96 * shade
    canvas[fy0:S, :, 2] = 0.9 * shade
    canvas[fy0:S, :, 3] = fuzz

    # 脸部软绒带的法线保持中性，不要出现方向性拉丝。
    normal_canvas[fy0:S, :, 0] = 0.5
    normal_canvas[fy0:S, :, 1] = 0.5
    normal_canvas[fy0:S, :, 2] = 1.0
    normal_canvas[fy0:S, :, 3] = 1.0

    image = bpy.data.images.new('CatHairCard', width=S, height=S, alpha=True)
    image.colorspace_settings.name = 'sRGB'
    image.pixels.foreach_set(canvas.ravel())
    image.pack()

    normal_image = bpy.data.images.new('CatHairNormal', width=S, height=S, alpha=False)
    normal_image.colorspace_settings.name = 'Non-Color'
    normal_image.pixels.foreach_set(normal_canvas.ravel())
    normal_image.pack()
    return image, normal_image, strips, aw / S, ah / S


hair_image, hair_normal, HAIR_STRIPS, ATLAS_U, ATLAS_V = make_hair_texture()

out_verts = []
out_faces = []
out_uvs = []
out_normals = []
out_colors = []
out_weights = []
STRAND_SEGMENTS = 4
stats = {}

for region, count in REGION_COUNT.items():
    if not region_tris[region]:
        continue
    for _ in range(count):
        p, n, w = build_region_tri(region)
        bone = dominant(w)

        # 眼睛、鼻头/嘴、脚垫不长毛
        if bone == 'Head':
            if any((p - eye).length < eye_radius * 1.55 for eye in eye_centers):
                continue
            if (p - nose_center).length < 0.07:
                continue
        if ('Leg' in bone or 'Foot' in bone) and n.z < -0.65 and p.z < 0.45:
            continue

        # 同一束毛共用一个随机种子：长度、倾角、摆动一致，才会聚成一撮撮。
        clump = cell_noise(p, 0.22)
        clump_len = 0.7 + clump * 0.5  # 长短差拉大，毛尖不再齐平
        clump_lean = (clump - 0.5) * 0.75
        # 束间明暗差收窄。之前 0.94 的根色叠在背部朝下的面上，
        # 远看就是一撮撮灰毛结；现在只留很轻的层次。
        clump_shade = 0.94 + clump * 0.06
        base_shade = 0.94  # 毛根略暗、毛尖渐亮；脸部和腿单独提亮
        # 顶部稍亮、底部稍暗，模拟环境光从上往下，让整团毛有体积。
        height_shade = 0.985 + 0.015 * min(1.0, max(0.0, p.z / 3.0))

        if region == 'head':
            # 脸部的短绒不要有明显束间明暗差，否则白脸上会出现一块块米色斑。
            clump_shade = 0.99 + clump * 0.01
            local = p - head
            if p.z > head.z + 0.95 and abs(p.y) > 0.26:
                # 耳内/耳缘的簇毛：朝上、向两侧张开，做出波斯猫的耳饰毛。
                length = 0.07 + RNG.random() * 0.04
                flow = Vector((0.05, 0.45 if p.y > 0 else -0.45, 0.5))
                wide = 0.06
                normal_mix, root_off = 0.4, 0.01
                base_shade = 0.96
            elif local.z < 0.42 and local.x < 0.35:
                # 下颌/脸颊下缘稍长，垂进围脖，软化头颈接缝。
                length = 0.07 + RNG.random() * 0.035
                flow = Vector((-0.2, clump_lean, -0.95))
                wide = 0.07
                normal_mix, root_off = 0.4, 0.008
                base_shade = 1.0
            elif abs(local.y) > 0.3:
                # 脸颊两侧的毛向外炸开，是波斯猫“狮子鬃毛”的来源。
                length = 0.07 + RNG.random() * 0.04
                flow = Vector((-0.1, 0.6 if local.y > 0 else -0.6, -0.8))
                wide = 0.08
                normal_mix, root_off = 0.4, 0.006
                base_shade = 1.0
            elif local.x > 0.14:
                # 脸面：极短绒贴着皮肤，像天鹅绒一样铺一层，不形成颗粒。
                length = 0.02 + RNG.random() * 0.012
                flow = Vector((-0.3, clump_lean, -0.95))
                wide = 0.07
                normal_mix, root_off = 0.18, 0.002
                base_shade = 1.0
            else:
                # 头顶与后脑：毛流从额头向后脑勺梳，最后汇进脖子。
                length = 0.06 + RNG.random() * 0.035
                flow = Vector((-0.78, clump_lean * 0.5, -0.62))
                wide = 0.06
                normal_mix, root_off = 0.42, 0.01
                base_shade = 0.95
        elif region == 'tail':
            # 羽状尾：单束更长更宽，沿尾骨方向铺开，尖端再散开一点。
            length = 0.24 + RNG.random() * 0.14
            # 尾根和身体交接处先短后长，避免尾巴像插上去的一根毛棒。
            length *= 0.68 + 0.32 * min(1.0, (p - tail_root).length / 0.8)
            tail_dir = tail_dirs.get(bone, Vector((-0.6, 0, 1.1)))
            flow = tail_dir.normalized() * 0.95 + Vector((0, 0, -0.3))
            wide = 0.14
            normal_mix, root_off = 0.6, 0.018
        elif region == 'neck':
            # 围脖里掺一批短毛，长毛之间才有绒底，不会只剩几根长条。
            if RNG.random() < 0.3:
                length = 0.08 + RNG.random() * 0.04
                wide = 0.075
            else:
                length = (0.14 + RNG.random() * 0.08) * (0.85 + RNG.random() * 0.35)
                wide = 0.12
            flow = Vector((-0.2, clump_lean, -0.9))
            normal_mix, root_off = 0.62, 0.02
        elif region == 'chest':
            if RNG.random() < 0.35:
                # 胸口同样要有短绒打底；全是长毛会像挂了一块毛帘。
                length = 0.065 + RNG.random() * 0.04
                wide = 0.075
            else:
                # 单根长度差拉大，围脖下摆才不会齐成一条直线。
                length = (0.12 + RNG.random() * 0.07) * (0.8 + RNG.random() * 0.35)
                wide = 0.12
            # 胸口毛向外、向前下方披开，形成圆鼓鼓的围脖，而不是垂直毛帘。
            flow = Vector((0.45, clump_lean, -0.85))
            normal_mix, root_off = 0.62, 0.022
        elif region == 'leg':
            # 腿毛从脚掌到腿根逐渐变长，和身体下缘的毛自然接上，
            # 不然会在肚子下方切出一条笔直的“毛裙边”。
            thigh = max(0.0, min(1.0, (p.z - 0.65) / 0.85))
            length = (0.06 + RNG.random() * 0.03) * (0.9 + 1.5 * thigh)
            flow = Vector((-0.1, clump_lean * 0.4, -1))
            wide = 0.055 + 0.022 * thigh
            normal_mix, root_off = 0.42, 0.012
            # 腿毛短，深色毛根和束间明暗差会直接糊成脏斑，整体提亮。
            base_shade = 0.965
            clump_shade = 0.985 + clump * 0.015
        else:
            # 教程的双层做法：短绒底层 + 略长的卫毛，长毛只占少量。
            if RNG.random() < 0.55:
                # 短绒底层：贴身体铺满，负责遮住底层绒壳。
                length = 0.07 + RNG.random() * 0.028
                flow = Vector((-0.15, clump_lean, -1))
                wide = 0.07
                base_shade = 0.97
            elif n.z < -0.5 and p.z < 1.3:
                length = 0.09 + RNG.random() * 0.035
                flow = Vector((-0.15, clump_lean, -1))
                wide = 0.075
            elif n.z < -0.35:
                length = 0.1 + RNG.random() * 0.04
                flow = Vector((-0.15, clump_lean, -1))
                wide = 0.08
            else:
                # 背部与侧面的卫毛顺着脊线向后披，但保留更多朝外的分量，
                # 长毛猫的轮廓是一团炸开的云，而不是垂下来的毛帘。
                length = 0.11 + RNG.random() * 0.045
                wide = 0.08
                flow = Vector((-0.45, clump_lean, -0.7))
            # 靠近颈部的毛发从四面八方逐渐变长，围脖和身体之间不再有一圈“项圈线”。
            ruff = max(0.0, 1.0 - (p - neck_point).length / 1.8)
            length += ruff * ruff * 0.1
            # 前胸上半部也加长，围脖才会横向铺开，而不是中间挂一条“领带”。
            if p.x > 0.1 and p.z > 1.9:
                length *= 1.2
                wide *= 1.05
            # 少量更长的卫毛露在轮廓外，毛边才不是均匀的短绒墙。
            if RNG.random() < 0.15:
                length *= 1.35
                wide *= 0.8
            # 腹部下缘收短：长毛垂到地上会把短腿完全盖住，只剩一团毛球。
            if p.z < 1.9:
                length *= RNG.uniform(0.35, 0.8)
            normal_mix, root_off = 0.42, 0.014

        length *= clump_len
        # 软上限：超过上限的毛按 tanh 压回来，避免一长排毛全都截在同一个长度上，
        # 在胸口或腹部下缘形成一条整齐的“裙摆线”。压完再补一次随机抖动，
        # 否则被压到上限的那批毛又会齐成一条线。
        cap = MAX_LEN[region]
        length = cap * math.tanh(length / cap) * (0.85 + RNG.random() * 0.3)
        jitter = Vector((RNG.uniform(-1, 1), RNG.uniform(-1, 1), RNG.uniform(-1, 1))) * 0.06

        direction = (n * normal_mix + flow.normalized() + jitter).normalized()

        root = p + n * (root_off * RNG.uniform(0.15, 1.8))
        side = direction.cross(n)
        if side.length < 1e-4:
            side = direction.cross(Vector((0, 1, 0)))
        side.normalize()
        twist = RNG.uniform(-0.35, 0.35)
        side = (side * math.cos(twist) + direction.cross(side) * math.sin(twist)).normalized()
        # 毛根沿表面错开一点，打散按三角面采样造成的整排横纹。
        root = root + side * RNG.uniform(-0.02, 0.02)
        # 每束法线随机偏一点，打散整片毛共用一个高光角造成的“白板”反光。
        # 腿毛短、卡片小，法线差异会变成一格格的灰斑，这里只给很小的抖动。
        jitter_amp = 0.05 if region == 'leg' else 0.16
        shade_normal = (n + side * RNG.uniform(-jitter_amp, jitter_amp) + Vector((0, 0, 1)) * RNG.uniform(-jitter_amp * 0.6, jitter_amp * 0.6)).normalized()

        # —— 毛簇模式 ——
        # 每个采样点是一小撮毛：若干根沿同一方向生长的窄带，宽度略大于排布间距，
        # 彼此搭接成实心毛簇，只留出根根分明的毛尖。之前发丝太细、间距太大，
        # 远看像一层湿漉漉的细线，还会在毛尖处漏出深色背景。
        strand_count = max(3, int(round(wide / 0.02)))
        slot = wide * 0.84 / strand_count
        tint = (0.98 + RNG.random() * 0.02) * clump_shade
        fur = card_fur_color(p, region, n)
        for s in range(strand_count):
            s_off = ((s + 0.5) / strand_count) * 2.0 - 1.0 + RNG.uniform(-0.15, 0.15)
            s_root = root + side * (s_off * wide * 0.42)
            s_root = s_root + shade_normal * RNG.uniform(-0.003, 0.003)
            s_len = length * (0.85 + 0.15 * (1.0 - abs(s_off)) + RNG.uniform(-0.05, 0.05))
            s_dir = (direction + side * RNG.uniform(-0.12, 0.12)).normalized()
            s_width = slot * RNG.uniform(1.15, 1.45)
            s_phase = RNG.uniform(0.0, math.pi * 2.0)
            s_side = s_dir.cross(n)
            if s_side.length < 1e-4:
                s_side = side.copy()
            s_side.normalize()
            strand_base = len(out_verts)
            for segment in range(STRAND_SEGMENTS + 1):
                t = segment / STRAND_SEGMENTS
                if segment > 0:
                    # 沿毛发长度做一整段 S 形波动，长毛才会像参考图那样带丝缕感，
                    # 而不是一根根笔直的毛条。
                    sway = s_side * math.sin(t * math.pi * 2.0 + s_phase) * (0.012 + 0.026 * clump) * t
                    s_dir = (s_dir * (1 - 0.5 * t) + Vector((0, 0, -1)) * (0.45 * t) + sway).normalized()
                    s_root = s_root + s_dir * (s_len / STRAND_SEGMENTS)
                half = s_width * 0.5 * (1 - 0.9 * t)
                for col in (-1, 1):
                    point = s_root + s_side * (col * half)
                    out_verts.append(point)
                    out_uvs.append((0.5, t))
                    shade = (base_shade + (1.0 - base_shade) * t) * tint * height_shade
                    # 朝下的毛（腹部、胸下）压暗一点，模拟环境光到不了的暗部，
                    # 整团白毛才有体积，而不是一块均匀的白色橡皮泥。
                    if n.z < -0.25:
                        shade *= 0.92
                    # 银渐层的关键是根浅梢深：背部和尾巴的毛尖再压一档，
                    # 远看才有那层银灰色渐变，而不是整体刷成灰。
                    if region in ('body', 'tail') and n.z > 0.0:
                        shade *= 1.0 - 0.32 * t * clamp01(n.z * 1.5)
                    # 不再用毛尖半透明：细毛尖叠在深色背景上会漏出灰斑，
                    # 收尖交给宽度渐变，整撮毛始终保持实心。
                    out_colors.append((fur.x * shade, fur.y * shade, fur.z * shade, 1.0))
                    out_normals.append(shade_normal)
                    out_weights.append(w)
            for segment in range(STRAND_SEGMENTS):
                r0 = strand_base + segment * 2
                out_faces.append((r0, r0 + 1, r0 + 3, r0 + 2))
        stats[region] = stats.get(region, 0) + 1

print('card stats', stats)
print('verts', len(out_verts), 'faces', len(out_faces))

# 头顶出现过从旧头残留处伸出的长毛卡：统计尖端高过眼睛的卡根位置。
high_strands = []
for s in range(len(out_verts) // 10):
    tip = out_verts[s * 10 + 8]
    if tip.z > 3.2:
        high_strands.append((out_verts[s * 10].z, out_verts[s * 10].x, out_verts[s * 10].y, tip.z))
if high_strands:
    print('high hair strands', len(high_strands),
          'root z', round(min(h[0] for h in high_strands), 3), '..', round(max(h[0] for h in high_strands), 3),
          'tip z max', round(max(h[3] for h in high_strands), 3))
    over3 = [h for h in high_strands if h[0] > 2.95]
    print('roots above z2.95', len(over3))

mesh = bpy.data.meshes.new('CatHairMesh')
mesh.from_pydata([tuple(v) for v in out_verts], [], out_faces)
mesh.update()
# 卡片法线统一沿体表：让光顺着身体走，而不是每张卡各亮各的（条纹硬光）。
try:
    mesh.normals_split_custom_set([tuple(out_normals[loop.vertex_index]) for loop in mesh.loops])
except Exception as error:
    print('custom normals skipped', error)
uv_layer = mesh.uv_layers.new(name='UVMap')
for loop in mesh.loops:
    uv_layer.data[loop.index].uv = out_uvs[loop.vertex_index]
color_layer = mesh.color_attributes.new(name='Col', type='FLOAT_COLOR', domain='POINT')
for i, color in enumerate(out_colors):
    color_layer.data[i].color = color

hair = bpy.data.objects.new('CatHair', mesh)
bpy.context.collection.objects.link(hair)

groups = {}
for name in {n for w in out_weights for n in w}:
    groups[name] = hair.vertex_groups.new(name=name)
for i, w in enumerate(out_weights):
    for name, value in w.items():
        groups[name].add([i], value, 'REPLACE')

mod = hair.modifiers.new('Armature', 'ARMATURE')
mod.object = arm
hair.parent = arm
hair.matrix_parent_inverse = arm.matrix_world.inverted()

mat = bpy.data.materials.new('CatHair')
mat.use_nodes = True
mat.use_backface_culling = False
# 软边 alpha 混合：毛尖和束间用透明过渡，避免硬裁剪造成的“草裙/麦片”锯齿。
mat.blend_method = 'BLEND'
nodes = mat.node_tree.nodes
links = mat.node_tree.links
bsdf = nodes.get('Principled BSDF')
bsdf.inputs['Roughness'].default_value = 0.6
bsdf.inputs['Sheen Weight'].default_value = 0.75
bsdf.inputs['Sheen Roughness'].default_value = 0.45
bsdf.inputs['Sheen Tint'].default_value = (1.0, 0.93, 0.82, 1.0)
# 细发丝不再需要 alpha 贴图：颜色、毛根渐变和毛尖透明度全部来自顶点色。
bsdf.inputs['Base Color'].default_value = (0.98, 0.96, 0.92, 1.0)
bsdf.inputs['Alpha'].default_value = 1.0
# 顶点色（银渐层配色）直接驱动基础色，Blender 预览和 glTF 导出保持一致。
hair_vcol = nodes.new('ShaderNodeVertexColor')
hair_vcol.layer_name = 'Col'
links.new(hair_vcol.outputs['Color'], bsdf.inputs['Base Color'])
mesh.materials.append(mat)

# —— 波斯猫半身像头 ——
# 模型：Persian cat bust by Messy_Panda（MakerWorld，Standard Digital File License）。
# 上半身是雕刻好的闭眼扁脸和毛流，正好替掉旧低模猫头；只保留头顶以下，
# 去掉打印底座和左侧支撑鳍片后接进身体。
BUST = r"C:/Projects/my-website/glittery-manatee-38c659/scripts/assets/persian-cat-bust.stl"
BUST_SCALE = 1.2407 / 121.89  # 对齐旧猫头的宽度
BUST_FACE_X = 1.49            # 鼻尖落点：比旧猫略靠前，头才长在胸口前而不是背中央
BUST_EYE_MM = 143.6           # 胸像眼线高度（模型毫米，量自渲染图）
BUST_EYE_Z = 3.34             # 旧猫眼线高度；压低头位，让围脖和胸口毛连成一体

before = set(bpy.data.objects)
try:
    bpy.ops.wm.stl_import(filepath=BUST)
except Exception:
    bpy.ops.import_mesh.stl(filepath=BUST)
bust = next(o for o in bpy.data.objects if o not in before and o.type == 'MESH')
bme = bust.data

# 1) 切掉底座（z <= 41mm）
bm = bmesh.new()
bm.from_mesh(bme)
geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
bmesh.ops.bisect_plane(bm, geom=geom, plane_co=Vector((0, 0, 41)), plane_no=Vector((0, 0, 1)), clear_inner=True)
bm.to_mesh(bme)
bm.free()
bme.update()

# 2) 左侧支撑鳍片和脸颊连成一体，无法按区域切干净；
#    模型本身左右对称，所以保留干净的一半再镜像，鳍片自然消失。
for v in bme.vertices:
    v.co.x -= 60.945
bpy.ops.object.select_all(action='DESELECT')
bust.select_set(True)
bpy.context.view_layer.objects.active = bust
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.symmetrize(direction='POSITIVE_X', threshold=1.0e-4)
bpy.ops.object.mode_set(mode='OBJECT')

# 3) 转到猫的局部坐标系：脸朝 -Y → 朝 +X，再缩放到旧猫头的尺寸。
for v in bme.vertices:
    x, y, z = v.co.x + 60.945, v.co.y, v.co.z
    v.co = Vector((
        -(y - 57.245) * BUST_SCALE + (BUST_FACE_X - 57.245 * BUST_SCALE),
        (x - 60.945) * BUST_SCALE,
        z * BUST_SCALE + (BUST_EYE_Z - BUST_EYE_MM * BUST_SCALE),
    ))
bme.update()

# 3.5) 把胸像下缘收窄、往下塞进胸口：真实波斯猫的头和胸是一整团毛，
#      胸像如果直接平切，会像一块壳扣在脖子上。这里让底圈平滑收成一个
#      塞进身体里的“插头”，同时保留上面可见的围脖毛流。
TUCK_TOP = 2.70
TUCK_BOTTOM = 2.30
for v in bme.vertices:
    z = v.co.z
    if z >= TUCK_TOP:
        continue
    t = (TUCK_TOP - z) / (TUCK_TOP - TUCK_BOTTOM)
    t = min(1.0, max(0.0, t))
    t = t * t * (3.0 - 2.0 * t)
    v.co.y *= 1.0 - 0.24 * t
    v.co.x = 0.86 + (v.co.x - 0.86) * (1.0 - 0.20 * t)
    v.co.z -= 0.09 * t
bme.update()

# 3.6) 真猫的脖子是从肩前斜着伸出来的，不是一根直杆插在背中央。
#      让头随高度轻微前倾（剪切而不是旋转，脸仍然保持竖直），
#      胸口以下基本不动，越往头顶越向前探。
LEAN = 0.07
LEAN_BASE = 2.30
for v in bme.vertices:
    above = v.co.z - LEAN_BASE
    if above > 0.0:
        v.co.x += LEAN * above
bme.update()

# 4) 补平底面开口，免得低机位看到胸像内部。
bm = bmesh.new()
bm.from_mesh(bme)
boundary = [e for e in bm.edges if e.is_boundary]
if boundary:
    bmesh.ops.holes_fill(bm, edges=boundary, sides=0)
bm.to_mesh(bme)
bm.free()
bme.update()
bme.polygons.foreach_set('use_smooth', [True] * len(bme.polygons))
bme.update()
bpy.context.view_layer.update()

# 3.7) 睁眼：沿杏仁轮廓把闭眼镜片切掉，后面放球形眼球。
#      胸像是一层壳，切口下面直接是眼球，暗色角膜环会遮住切边的锯齿。
def bust_surface_x(y, z):
    inv = bust.matrix_world.inverted()
    origin = inv @ Vector((6.0, y, z))
    direction = (inv.to_3x3() @ Vector((-1.0, 0.0, 0.0))).normalized()
    ok, loc, _nrm, _idx = bust.ray_cast(origin, direction)
    return (bust.matrix_world @ loc).x if ok else 1.62


eye_lid_x = {side: bust_surface_x(side * EYE_Y, EYE_Z) for side in (-1, 1)}
print('eye lid x', {side: round(value, 4) for side, value in eye_lid_x.items()})

bm = bmesh.new()
bm.from_mesh(bme)
bm.faces.ensure_lookup_table()
doomed = []
for face in bm.faces:
    center = face.calc_center_median()
    if center.x < 1.15:
        continue
    for side in (-1, 1):
        dx = (center.y - side * EYE_Y) / EYE_OPEN_W
        dz = (center.z - EYE_Z) / EYE_OPEN_H
        if dx * dx + dz * dz < 1.0:
            doomed.append(face)
            break
print('eye opening faces cut', len(doomed))
bmesh.ops.delete(bm, geom=doomed, context='FACES')

# 按面中心删面会让切口留下台阶；沿孔洞边界做几轮拉普拉斯平滑，
# 杏仁形边缘干净了，眼睛才不像从纸上剪出来的。
eye_edges = set()
for edge in bm.edges:
    if not edge.is_boundary:
        continue
    for vert in edge.verts:
        for side in (-1, 1):
            dx = (vert.co.y - side * EYE_Y) / (EYE_OPEN_W * 1.4)
            dz = (vert.co.z - EYE_Z) / (EYE_OPEN_H * 1.4)
            if dx * dx + dz * dz < 1.0:
                eye_edges.add(edge)
                break
ring_verts = {v for edge in eye_edges for v in edge.verts}
for _ in range(4):
    moved = {}
    for vert in ring_verts:
        neighbours = [e.other_vert(vert) for e in vert.link_edges if e.other_vert(vert) in ring_verts]
        if len(neighbours) != 2:
            continue
        moved[vert] = vert.co.lerp((neighbours[0].co + neighbours[1].co) * 0.5, 0.5)
    for vert, co in moved.items():
        vert.co = co
print('eye boundary verts', len(ring_verts))

# 拉普拉斯只能让锯齿变圆，还是会抖；把边界顶点直接投影到理想椭圆上，
# 眼睛轮廓才是干净的弧线，后面那圈眼睑边也不会跟着抖。
for vert in ring_verts:
    p = bust.matrix_world @ vert.co
    best_side = -1 if p.y < 0.0 else 1
    dx = (p.y - best_side * EYE_Y) / EYE_OPEN_W
    dz = (p.z - EYE_Z) / EYE_OPEN_H
    d = math.hypot(dx, dz)
    if d < 1e-5:
        continue
    ny = best_side * EYE_Y + EYE_OPEN_W * (dx / d)
    nz = EYE_Z + EYE_OPEN_H * (dz / d)
    vert.co = bust.matrix_world.inverted() @ Vector((p.x, ny, nz))

# 把两条孔洞边界按角度排成环，后面沿它铺一圈深色眼睑边。
eye_rim_points = []
for side in (-1, 1):
    pts = []
    for vert in ring_verts:
        p = bust.matrix_world @ vert.co
        if abs(p.y - side * EYE_Y) > EYE_OPEN_W * 1.5:
            continue
        if abs(p.z - EYE_Z) > EYE_OPEN_H * 1.8:
            continue
        pts.append(p)
    pts.sort(key=lambda p: math.atan2((p.z - EYE_Z) / EYE_OPEN_H, (p.y - side * EYE_Y) / EYE_OPEN_W))
    print('rim points', side, len(pts))
    eye_rim_points.append(pts)

bm.to_mesh(bme)
bm.free()
bme.update()
bme.polygons.foreach_set('use_smooth', [True] * len(bme.polygons))
bme.update()

# 5) 权重：脸和头顶刚性跟 Head；围脖下缘按位置渐变到脖子/胸口，
#    取最近的身体顶点权重，转头时下缘仍贴着身体。
kd = kdtree.KDTree(len(body.data.vertices))
body_weights = []
mw_body_now = body.matrix_world
for i, v in enumerate(body.data.vertices):
    kd.insert(mw_body_now @ v.co, i)
    w = {}
    for g in v.groups:
        if g.weight > 0.001:
            w[body.vertex_groups[g.group].name] = g.weight
    body_weights.append(w)
kd.balance()


def smoothstep(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3.0 - 2.0 * t)


bust_weights = []
mw_bust = bust.matrix_world
for v in bme.vertices:
    p = mw_bust @ v.co
    head_w = smoothstep(2.55, 2.98, p.z)
    if head_w > 0.999:
        w = {'Head': 1.0}
    else:
        _, index, _ = kd.find(p)
        w = {name: value * (1.0 - head_w) for name, value in body_weights[index].items()}
        w['Head'] = w.get('Head', 0.0) + head_w
        items = sorted(w.items(), key=lambda kv: -kv[1])[:4]
        total = sum(value for _, value in items) or 1.0
        w = {name: value / total for name, value in items}
    # 耳区单独绑耳骨：耳根保留 Head，越到耳尖越听耳骨，甩耳朵时不会拉扯整张脸。
    ear_amount = (
        smoothstep(3.30, 3.56, p.z)
        * smoothstep(0.24, 0.36, abs(p.y))
        * smoothstep(1.35, 1.10, p.x)
    )
    if ear_amount > 0.002:
        ear_name = 'EarL' if p.y < 0 else 'EarR'
        keep = 1.0 - 0.9 * ear_amount
        w = {name: value * keep for name, value in w.items()}
        w[ear_name] = w.get(ear_name, 0.0) + 0.9 * ear_amount
        items = sorted(w.items(), key=lambda kv: -kv[1])[:4]
        total = sum(value for _, value in items) or 1.0
        w = {name: value / total for name, value in items}
    bust_weights.append(w)

bust_groups = {}
for name in {name for w in bust_weights for name in w}:
    bust_groups[name] = bust.vertex_groups.new(name=name)
for i, w in enumerate(bust_weights):
    for name, value in w.items():
        bust_groups[name].add([i], value, 'REPLACE')

bust_mat = bpy.data.materials.new('PersianBust')
bust_mat.use_nodes = True
bust_bsdf = bust_mat.node_tree.nodes.get('Principled BSDF')
bust_bsdf.inputs['Base Color'].default_value = (0.98, 0.955, 0.9, 1.0)
bust_bsdf.inputs['Roughness'].default_value = 0.88
bust_bsdf.inputs['Sheen Weight'].default_value = 0.35
bust_bsdf.inputs['Sheen Roughness'].default_value = 0.6
bust_bsdf.inputs['Sheen Tint'].default_value = (1.0, 0.94, 0.84, 1.0)
bust_vcol = bust_mat.node_tree.nodes.new('ShaderNodeVertexColor')
bust_vcol.layer_name = 'Col'
bust_mat.node_tree.links.new(bust_vcol.outputs['Color'], bust_bsdf.inputs['Base Color'])
bme.materials.clear()
bme.materials.append(bust_mat)

# 6) 胸像下半部原本坐在打印底座上，背面是一块没雕刻的平滑曲面；
#    去掉底座后会露在脖子后面。这里沿这块背面补一层朝后下方垂的毛卡，
#    让它和身体、围脖的毛连成一片。
bust_positions = [mw_bust @ v.co for v in bme.vertices]
bust_normals = [Vector((0, 0, 0)) for _ in bme.vertices]
bme.calc_loop_triangles()
bowl = []
face_pool = []
for lt in bme.loop_triangles:
    a, b, c = lt.vertices
    pa, pb, pc = bust_positions[a], bust_positions[b], bust_positions[c]
    fn = (pb - pa).cross(pc - pa)
    area = fn.length * 0.5
    if area <= 1e-9:
        continue
    fn.normalize()
    center = (pa + pb + pc) / 3.0
    # 围脖下半圈直接长毛：卡根落在可见的雕刻毛面上（而不是藏在底下的切边），
    # 毛顺着体表往下披，和身体毛连成一片；背面那块平滑曲面再向上多盖一段。
    if 2.42 < center.z < 3.1 or (center.z < 3.02 and fn.x < -0.15):
        bowl.append((a, b, c, area))
        bust_normals[a] += fn * area
        bust_normals[b] += fn * area
        bust_normals[c] += fn * area
    # 头顶、额头、脸颊和下颌：这些面目前完全是光头模，需要单独长一层脸毛。
    if 2.98 < center.z < 3.93:
        face_pool.append((a, b, c, area, fn))
for i, n in enumerate(bust_normals):
    bust_normals[i] = n.normalized() if n.length > 1e-9 else Vector((-1, 0, 0))
cum = []
acc = 0.0
for tri in bowl:
    acc += tri[3]
    cum.append(acc)
print('bust rim tris', len(bowl), 'area', round(acc, 3))

if bowl:
    bf_verts = []
    bf_faces = []
    bf_uvs = []
    bf_normals = []
    bf_colors = []
    bf_weights = []
    SEGMENTS = 4
    for _ in range(8000):
        r = RNG.random() * acc
        tri = bowl[min(bisect.bisect_left(cum, r), len(bowl) - 1)]
        a, b, c = tri[0], tri[1], tri[2]
        r1 = RNG.random()
        r2 = RNG.random()
        s1 = math.sqrt(r1)
        wa = 1.0 - s1
        wb = s1 * (1.0 - r2)
        wc = s1 * r2
        p = bust_positions[a] * wa + bust_positions[b] * wb + bust_positions[c] * wc
        # 上层不要一刀切的起点：越靠近 2.98 的卡越短、越稀，
        # 否则会在雕刻毛上看到一条整齐的“发际线”。
        edge = min(1.0, max(0.0, (3.1 - p.z) / 0.2))
        if edge <= 0.0 or RNG.random() > edge:
            continue
        n = (bust_normals[a] * wa + bust_normals[b] * wb + bust_normals[c] * wc).normalized()
        w = mix_weights(bust_weights[a], bust_weights[b], bust_weights[c], wa, wb, wc)
        clump = cell_noise(p, 0.16)
        length = (0.1 + RNG.random() * 0.1) * (0.72 + clump * 0.5) * (0.42 + 0.58 * edge)
        wide = 0.062 + RNG.random() * 0.02
        # 贴着体表往下披：取“重力在曲面上的切线”，只掺一点法线分量，
        # 毛就不会像一圈帘子那样从下缘支棱出来。
        down = Vector((0, 0, -1))
        tangent = down - n * down.dot(n)
        if tangent.length < 1e-4:
            tangent = Vector((-0.3, 0, -0.9))
        tangent.normalize()
        jitter = Vector((RNG.uniform(-1, 1), RNG.uniform(-1, 1), RNG.uniform(-1, 1))) * 0.04
        direction = (tangent * 0.95 + n * 0.16 + jitter).normalized()
        root = p + n * 0.006
        side = direction.cross(n)
        if side.length < 1e-4:
            side = direction.cross(Vector((0, 1, 0)))
        side.normalize()
        twist = RNG.uniform(-0.3, 0.3)
        side = (side * math.cos(twist) + direction.cross(side) * math.sin(twist)).normalized()
        shade_normal = (n + side * RNG.uniform(-0.12, 0.12) + Vector((0, 0, 1)) * RNG.uniform(-0.06, 0.06)).normalized()
        strands = 5
        slot = wide * 0.84 / strands
        tint = 0.965 + RNG.random() * 0.03
        for s in range(strands):
            s_off = ((s + 0.5) / strands) * 2.0 - 1.0 + RNG.uniform(-0.12, 0.12)
            s_root = root + side * (s_off * wide * 0.42)
            s_len = length * (0.88 + 0.12 * (1.0 - abs(s_off)))
            s_dir = (direction + side * RNG.uniform(-0.1, 0.1)).normalized()
            s_width = slot * RNG.uniform(1.2, 1.5)
            s_phase = RNG.uniform(0.0, math.pi * 2.0)
            s_side = s_dir.cross(n)
            if s_side.length < 1e-4:
                s_side = side.copy()
            s_side.normalize()
            base = len(bf_verts)
            for segment in range(SEGMENTS + 1):
                t = segment / SEGMENTS
                if segment > 0:
                    sway = s_side * math.sin(t * math.pi * 2.0 + s_phase) * (0.01 + 0.02 * clump) * t
                    s_dir = (s_dir * (1 - 0.5 * t) + Vector((0, 0, -1)) * (0.5 * t) + sway).normalized()
                    s_root = s_root + s_dir * (s_len / SEGMENTS)
                half = s_width * 0.5 * (1 - 0.9 * t)
                for col in (-1, 1):
                    point = s_root + s_side * (col * half)
                    bf_verts.append(point)
                    bf_uvs.append((0.5, t))
                    shade = (0.96 + 0.04 * t) * tint
                    fur = ruff_fur_color(p)
                    bf_colors.append((fur.x * shade, fur.y * shade, fur.z * shade, 1.0))
                    bf_normals.append(shade_normal)
                    bf_weights.append(w)
            for segment in range(SEGMENTS):
                r0 = base + segment * 2
                bf_faces.append((r0, r0 + 1, r0 + 3, r0 + 2))

    # —— 脸毛：沿胸像表面补一层从头顶到脸颊/下颌的短毛，柔化光头模和围脖的接缝 ——
    if face_pool:
        face_cum = []
        face_acc = 0.0
        for tri in face_pool:
            face_acc += tri[3]
            face_cum.append(face_acc)
        for _ in range(5200):
            r = RNG.random() * face_acc
            tri = face_pool[min(bisect.bisect_left(face_cum, r), len(face_pool) - 1)]
            a, b, c = tri[0], tri[1], tri[2]
            r1 = RNG.random()
            r2 = RNG.random()
            s1 = math.sqrt(r1)
            wa = 1.0 - s1
            wb = s1 * (1.0 - r2)
            wc = s1 * r2
            p = bust_positions[a] * wa + bust_positions[b] * wb + bust_positions[c] * wc
            n = tri[4]
            if min((p - eye).length for eye in eye_centers) < 0.105:
                continue
            if (p - nose_center).length < 0.085:
                continue
            # 口鼻正面保留雕刻本身的短毛质感，不再额外铺卡。
            if p.x > 1.30 and p.z < 3.27 and abs(p.y) < 0.22:
                continue
            w = mix_weights(bust_weights[a], bust_weights[b], bust_weights[c], wa, wb, wc)
            if p.z > 3.30 and abs(p.y) > 0.30:
                # 耳缘/耳饰毛：向外上方张开。
                length = 0.045 + RNG.random() * 0.04
                flow = Vector((0.02, 0.55 if p.y > 0 else -0.55, 0.42))
                wide = 0.05
                fur = bust_fur_color(p, n)
            elif p.z > 3.34:
                # 头顶/后脑：毛流向后下方梳。
                length = 0.045 + RNG.random() * 0.045
                flow = Vector((-0.62, 0, -0.55))
                wide = 0.05
                fur = bust_fur_color(p, n)
            elif abs(p.y) > 0.22 and p.z > 3.0:
                # 脸侧/脸颊：向外下方披，形成参考图里的狮子鬃毛。
                length = 0.075 + RNG.random() * 0.06
                flow = Vector((-0.05, 0.68 if p.y > 0 else -0.68, -0.55))
                wide = 0.06
                fur = PALE_FUR.copy().lerp(bust_fur_color(p, n), 0.35)
            elif p.z > 3.28:
                # 额头：极短绒，不往前盖住眼睛。
                length = 0.025 + RNG.random() * 0.02
                flow = Vector((-0.6, 0, -0.42))
                wide = 0.045
                fur = bust_fur_color(p, n)
            else:
                # 下巴/下颌：向下的软绒，垂进围脖。
                length = 0.055 + RNG.random() * 0.05
                flow = Vector((-0.08, 0, -0.92))
                wide = 0.055
                fur = ruff_fur_color(p)
            clump = cell_noise(p, 0.14)
            direction = (
                flow.normalized() * 0.72
                + n * 0.38
                + Vector((RNG.uniform(-1, 1), RNG.uniform(-1, 1), RNG.uniform(-1, 1))) * 0.03
            ).normalized()
            root = p + n * 0.004
            side = direction.cross(n)
            if side.length < 1e-4:
                side = direction.cross(Vector((0, 1, 0)))
            side.normalize()
            twist = RNG.uniform(-0.35, 0.35)
            side = (side * math.cos(twist) + direction.cross(side) * math.sin(twist)).normalized()
            shade_normal = (n + side * RNG.uniform(-0.14, 0.14)).normalized()
            strands = 4
            slot = wide * 0.84 / strands
            tint = 0.965 + RNG.random() * 0.03
            for s in range(strands):
                s_off = ((s + 0.5) / strands) * 2.0 - 1.0 + RNG.uniform(-0.12, 0.12)
                s_root = root + side * (s_off * wide * 0.42)
                s_len = length * (0.86 + 0.14 * (1.0 - abs(s_off)))
                s_dir = (direction + side * RNG.uniform(-0.12, 0.12)).normalized()
                s_width = slot * RNG.uniform(1.15, 1.45)
                s_phase = RNG.uniform(0.0, math.pi * 2.0)
                s_side = s_dir.cross(n)
                if s_side.length < 1e-4:
                    s_side = side.copy()
                s_side.normalize()
                base = len(bf_verts)
                for segment in range(SEGMENTS + 1):
                    t = segment / SEGMENTS
                    if segment > 0:
                        sway = s_side * math.sin(t * math.pi * 2.0 + s_phase) * (0.008 + 0.018 * clump) * t
                        s_dir = (s_dir * (1 - 0.5 * t) + Vector((0, 0, -1)) * (0.4 * t) + sway).normalized()
                        s_root = s_root + s_dir * (s_len / SEGMENTS)
                    half = s_width * 0.5 * (1 - 0.9 * t)
                    for col in (-1, 1):
                        point = s_root + s_side * (col * half)
                        bf_verts.append(point)
                        bf_uvs.append((0.5, t))
                        shade = (0.96 + 0.04 * t) * tint
                        bf_colors.append((fur.x * shade, fur.y * shade, fur.z * shade, 1.0))
                        bf_normals.append(shade_normal)
                        bf_weights.append(w)
                for segment in range(SEGMENTS):
                    r0 = base + segment * 2
                    bf_faces.append((r0, r0 + 1, r0 + 3, r0 + 2))
        print('face fur cards added')

    print('bust fur verts', len(bf_verts), 'faces', len(bf_faces))

    bf_mesh = bpy.data.meshes.new('BustFurMesh')
    bf_mesh.from_pydata([tuple(v) for v in bf_verts], [], bf_faces)
    bf_mesh.update()
    try:
        bf_mesh.normals_split_custom_set([tuple(bf_normals[loop.vertex_index]) for loop in bf_mesh.loops])
    except Exception as error:
        print('bust fur normals skipped', error)
    bf_uv = bf_mesh.uv_layers.new(name='UVMap')
    for loop in bf_mesh.loops:
        bf_uv.data[loop.index].uv = bf_uvs[loop.vertex_index]
    bf_col = bf_mesh.color_attributes.new(name='Col', type='FLOAT_COLOR', domain='POINT')
    for i, color in enumerate(bf_colors):
        bf_col.data[i].color = color
    bf_obj = bpy.data.objects.new('BustFur', bf_mesh)
    bpy.context.collection.objects.link(bf_obj)
    bf_groups = {}
    for name in {n for w in bf_weights for n in w}:
        bf_groups[name] = bf_obj.vertex_groups.new(name=name)
    for i, w in enumerate(bf_weights):
        for name, value in w.items():
            bf_groups[name].add([i], value, 'REPLACE')
    bf_mod = bf_obj.modifiers.new('Armature', 'ARMATURE')
    bf_mod.object = arm
    bf_obj.parent = arm
    bf_obj.matrix_parent_inverse = arm.matrix_world.inverted()
    bf_mesh.materials.append(mat)
    bpy.ops.object.select_all(action='DESELECT')
    bf_obj.select_set(True)
    hair.select_set(True)
    bpy.context.view_layer.objects.active = hair
    bpy.ops.object.join()
    print('bust fur joined into CatHair')

# 头模和皮毛底模都写入同名顶点色，join 时合并成一套 COLOR_0，
# 运行时银渐层配色就完全由顶点色驱动，原始雕刻纹理/贴图不动。
bust_col = bme.color_attributes.get('Col')
if bust_col is None:
    bust_col = bme.color_attributes.new(name='Col', type='FLOAT_COLOR', domain='POINT')
bust_normal_matrix = mw_bust.to_3x3().inverted().transposed()
for i, v in enumerate(bme.vertices):
    p = mw_bust @ v.co
    nrm = bust_normal_matrix @ v.normal
    nrm = nrm.normalized() if nrm.length > 1e-6 else Vector((1.0, 0.0, 0.0))
    c = bust_fur_color(p, nrm)
    bust_col.data[i].color = (c.x, c.y, c.z, 1.0)
bme.color_attributes.active_color = bust_col

body_col = body.data.color_attributes.get('Col')
if body_col is None:
    body_col = body.data.color_attributes.new(name='Col', type='FLOAT_COLOR', domain='POINT')
for i, v in enumerate(body.data.vertices):
    p = mw_body @ v.co
    c = body_fur_color(p)
    body_col.data[i].color = (c.x, c.y, c.z, 1.0)
body.data.color_attributes.active_color = body_col

bpy.ops.object.select_all(action='DESELECT')
bust.select_set(True)
body.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
print('bust joined, body verts', len(body.data.vertices))
if body.data.color_attributes.get('Col'):
    body.data.color_attributes.active_color = body.data.color_attributes['Col']

for o in list(bpy.data.objects):
    if o.type == 'MESH' and o.name not in (body.name, 'CatHair'):
        bpy.data.objects.remove(o, do_unlink=True)

# 3.8) 眼球与冰蓝虹膜。
# 参考 Tiny Eye 的层次：深海军蓝角膜环、放射状冰丝、冰裂纹、竖瞳和一颗高光。
# Tiny Eye 本身是 Blender 着色器资产，进 GLB 必须烘焙；这里直接把这些层次画成贴图。
def make_iris_texture():
    import numpy as np

    S = 1024
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    u = (xx + 0.5) / S * 2.0 - 1.0
    v = (yy + 0.5) / S * 2.0 - 1.0
    r = np.sqrt(u * u + v * v)
    a = np.arctan2(v, u)
    rr = np.clip(r, 0.0, 1.0)

    def smooth(e0, e1, x):
        t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
        return t * t * (3.0 - 2.0 * t)

    deep = np.array([0.050, 0.15, 0.28], dtype=np.float32)
    mid = np.array([0.13, 0.40, 0.63], dtype=np.float32)
    ice = np.array([0.48, 0.78, 0.92], dtype=np.float32)
    t = rr[..., None]
    color = deep * (1.0 - t) ** 2 + mid * 2.0 * t * (1.0 - t) + ice * t ** 2

    # 放射状纤维：两组不同频率的细条纹，让虹膜像冰川里的冰丝。
    warp = 1.4 * np.sin(rr * 17.0 + 1.3)
    fib1 = (np.sin(a * 151.0 + 2.2 * np.sin(a * 17.0 + 0.4) + warp) * 0.5 + 0.5) ** 4
    fib2 = (np.sin(a * 383.0 + 1.7 * np.sin(a * 31.0) - warp * 0.7) * 0.5 + 0.5) ** 7
    streak = 0.55 * fib1 + 0.45 * fib2
    streak *= smooth(0.04, 0.30, rr) * (1.0 - smooth(0.72, 0.94, rr))
    color = color * (0.88 + 0.24 * streak[..., None]) + ice * (0.09 * streak[..., None])

    # 冰裂纹：不规则的亮色短丝，集中在虹膜中段。
    spike = (np.sin(a * 47.0 + rr * 8.0 + 2.0 * np.sin(a * 7.0)) * 0.5 + 0.5) ** 8
    ice_layer = spike * smooth(0.12, 0.34, rr) * (1.0 - smooth(0.55, 0.88, rr))
    color = color * (1.0 - 0.18 * ice_layer[..., None]) + np.array(
        [0.78, 0.94, 1.0], dtype=np.float32
    ) * (0.18 * ice_layer[..., None])

    # 低频冰川暗纹，让蓝不是一整片平色。
    vein = np.sin(rr * 9.0 + a * 3.1) * np.sin(a * 5.0 - rr * 4.0) * 0.5 + 0.5
    vein *= 1.0 - smooth(0.35, 0.85, rr)
    color += np.array([0.10, 0.13, 0.16], dtype=np.float32) * (0.22 * vein[..., None])
    # 上眼睑投下的阴影，和真实眼睛的明暗关系一致。
    color *= 1.0 - 0.14 * smooth(0.15, 0.85, v)[..., None]

    # 角膜环：虹膜外缘一圈近黑的深蓝，眼睛的边界全靠它。
    ring = smooth(0.72, 0.90, rr)
    color = color * (1.0 - 0.88 * ring[..., None]) + np.array(
        [0.018, 0.045, 0.085], dtype=np.float32
    ) * (0.88 * ring[..., None])

    # 竖瞳：上下略微圆角，不是一条生硬的直线。
    px = u / 0.155
    py = v / 0.55
    pr = np.sqrt(px * px + py * py)
    pupil = 1.0 - smooth(0.82, 1.02, pr)
    color = color * (1.0 - pupil[..., None]) + np.array(
        [0.012, 0.015, 0.020], dtype=np.float32
    ) * pupil[..., None]

    # 一颗柔光主高光 + 一个小反光点，和小尺寸模型下的观感更稳。
    h1 = np.exp(-(((u + 0.30) / 0.058) ** 2 + ((v - 0.33) / 0.072) ** 2))
    h2 = np.exp(-(((u - 0.21) / 0.026) ** 2 + ((v + 0.23) / 0.03) ** 2))
    spec = np.clip(h1 * 0.52 + h2 * 0.20, 0.0, 1.0)
    color = color * (1.0 - 0.80 * spec[..., None]) + np.array(
        [0.94, 0.98, 1.0], dtype=np.float32
    ) * (0.80 * spec[..., None])

    color = np.clip(color, 0.0, 1.0)
    pixels = np.ones((S, S, 4), dtype=np.float32)
    pixels[:, :, :3] = color
    image = bpy.data.images.new('CatIris', width=S, height=S, alpha=False)
    image.colorspace_settings.name = 'sRGB'
    image.pixels.foreach_set(pixels.ravel())
    image.pack()
    return image


iris_image = make_iris_texture()
EYE_BALL_R = 0.100
EYE_PROUD = 0.005
EYE_IRIS_R = 0.066
EYE_GAZE = math.radians(2.0)


def eye_center(side):
    return Vector((eye_lid_x[side] + EYE_PROUD - EYE_BALL_R, side * EYE_Y, EYE_Z))


# 眼球：深蓝黑，只在虹膜盖不到的边角露出一点，当作眼窝阴影。
ball_bm = bmesh.new()
for side in (-1, 1):
    bmesh.ops.create_uvsphere(
        ball_bm,
        u_segments=48,
        v_segments=32,
        radius=EYE_BALL_R,
        matrix=Matrix.Translation(eye_center(side)) @ Matrix.Rotation(math.pi / 2.0, 4, 'Y'),
        calc_uvs=False,
    )
ball_mesh = bpy.data.meshes.new('CatEyeBallMesh')
ball_bm.to_mesh(ball_mesh)
ball_bm.free()
ball_obj = bpy.data.objects.new('CatEyeBall', ball_mesh)
bpy.context.collection.objects.link(ball_obj)
ball_mat = bpy.data.materials.new('CatEyeBall')
ball_mat.use_nodes = True
ball_bsdf = ball_mat.node_tree.nodes.get('Principled BSDF')
ball_bsdf.inputs['Base Color'].default_value = (0.012, 0.018, 0.032, 1.0)
ball_bsdf.inputs['Roughness'].default_value = 0.35
ball_bsdf.inputs['Coat Weight'].default_value = 0.4
ball_bsdf.inputs['Coat Roughness'].default_value = 0.1
ball_mesh.materials.append(ball_mat)

# 虹膜：贴在眼球表面的球冠，平面圆盘 UV，圆形不会被拉成椭圆。
def iris_surface(side, radius, phi):
    theta = math.asin(min(1.0, radius / EYE_BALL_R))
    local = Vector((
        EYE_BALL_R * math.cos(theta) + 0.0015,
        radius * math.cos(phi),
        radius * math.sin(phi),
    ))
    rot = Matrix.Rotation(side * EYE_GAZE, 3, 'Z')
    return eye_center(side) + rot @ local


iris_verts = []
iris_faces = []
iris_uvs = []
RING_COUNT = 14
SEGMENTS = 96
for side in (-1, 1):
    base = len(iris_verts)
    rot = Matrix.Rotation(side * EYE_GAZE, 3, 'Z')
    iris_verts.append(eye_center(side) + rot @ Vector((EYE_BALL_R + 0.0015, 0.0, 0.0)))
    iris_uvs.append((0.5, 0.5))
    for ring in range(1, RING_COUNT + 1):
        radius = EYE_IRIS_R * ring / RING_COUNT
        for seg in range(SEGMENTS):
            phi = 2.0 * math.pi * seg / SEGMENTS
            iris_verts.append(iris_surface(side, radius, phi))
            iris_uvs.append((
                0.5 + 0.5 * (radius / EYE_IRIS_R) * math.cos(phi),
                0.5 + 0.5 * (radius / EYE_IRIS_R) * math.sin(phi),
            ))
    for seg in range(SEGMENTS):
        nxt = (seg + 1) % SEGMENTS
        iris_faces.append((base, base + 1 + seg, base + 1 + nxt))
    for ring in range(RING_COUNT - 1):
        ring_start = base + 1 + ring * SEGMENTS
        next_start = ring_start + SEGMENTS
        for seg in range(SEGMENTS):
            nxt = (seg + 1) % SEGMENTS
            iris_faces.append((
                ring_start + seg,
                next_start + seg,
                next_start + nxt,
                ring_start + nxt,
            ))

iris_mesh = bpy.data.meshes.new('CatIrisMesh')
iris_mesh.from_pydata([tuple(v) for v in iris_verts], [], iris_faces)
iris_mesh.update()
iris_uv_layer = iris_mesh.uv_layers.new(name='UVMap')
for loop in iris_mesh.loops:
    iris_uv_layer.data[loop.index].uv = iris_uvs[loop.vertex_index]
iris_obj = bpy.data.objects.new('CatIris', iris_mesh)
bpy.context.collection.objects.link(iris_obj)
iris_mat = bpy.data.materials.new('CatEyeIris')
iris_mat.use_nodes = True
iris_nodes = iris_mat.node_tree.nodes
iris_links = iris_mat.node_tree.links
iris_bsdf = iris_nodes.get('Principled BSDF')
iris_tex = iris_nodes.new('ShaderNodeTexImage')
iris_tex.image = iris_image
iris_links.new(iris_tex.outputs['Color'], iris_bsdf.inputs['Base Color'])
iris_bsdf.inputs['Roughness'].default_value = 0.12
iris_bsdf.inputs['Coat Weight'].default_value = 0.55
iris_bsdf.inputs['Coat Roughness'].default_value = 0.06
iris_mesh.materials.append(iris_mat)

# 眼睑边：沿切口环铺一根很细的深色管，盖住删面留下的台阶，
# 同时给冰蓝虹膜压出一道参考图里的深色眼线。
rim_verts = []
rim_faces = []
RIM_R = 0.0018
RIM_SIDES = 6
for pts in eye_rim_points:
    if len(pts) < 12:
        continue
    count = len(pts)
    base = len(rim_verts)
    for i, p in enumerate(pts):
        tangent = (pts[(i + 1) % count] - pts[(i - 1) % count]).normalized()
        side_vec = tangent.cross(Vector((-1.0, 0.0, 0.0)))
        if side_vec.length < 1e-5:
            side_vec = tangent.cross(Vector((0.0, 1.0, 0.0)))
        side_vec.normalize()
        normal = tangent.cross(side_vec).normalized()
        if normal.x < 0.0:
            normal.negate()
            side_vec.negate()
        center = p + normal * 0.0012
        for k in range(RIM_SIDES):
            ang = 2.0 * math.pi * k / RIM_SIDES
            rim_verts.append(
                center + side_vec * (math.cos(ang) * RIM_R) + normal * (math.sin(ang) * RIM_R)
            )
    for i in range(count):
        nxt = (i + 1) % count
        for k in range(RIM_SIDES):
            k2 = (k + 1) % RIM_SIDES
            rim_faces.append((
                base + i * RIM_SIDES + k,
                base + i * RIM_SIDES + k2,
                base + nxt * RIM_SIDES + k2,
                base + nxt * RIM_SIDES + k,
            ))

rim_mesh = bpy.data.meshes.new('CatEyeRimMesh')
rim_mesh.from_pydata([tuple(v) for v in rim_verts], [], rim_faces)
rim_mesh.update()
rim_bm = bmesh.new()
rim_bm.from_mesh(rim_mesh)
bmesh.ops.recalc_face_normals(rim_bm, faces=rim_bm.faces)
rim_bm.to_mesh(rim_mesh)
rim_bm.free()
rim_obj = bpy.data.objects.new('CatEyeRim', rim_mesh)
bpy.context.collection.objects.link(rim_obj)
rim_mat = bpy.data.materials.new('CatEyeRim')
rim_mat.use_nodes = True
rim_bsdf = rim_mat.node_tree.nodes.get('Principled BSDF')
rim_bsdf.inputs['Base Color'].default_value = (0.022, 0.017, 0.015, 1.0)
rim_bsdf.inputs['Roughness'].default_value = 0.58
rim_bsdf.inputs['Sheen Weight'].default_value = 0.15
rim_mesh.materials.append(rim_mat)

# —— 眨眼用的上下眼睑 ——
# 贴合眼球的球冠，用 4 根骨骼开合：上睑承担主要闭合，下睑只轻微上抬。
# 眼睑外表面用脸部浅毛色，最外圈染深色作为睑缘/睫毛线，闭眼时不会变成一个洞。
EYELID_R = EYE_BALL_R + 0.003
EYELID_SEGMENTS = 32
EYELID_RINGS = 9

lid_mat = bpy.data.materials.new('CatEyelid')
lid_mat.use_nodes = True
lid_mat.use_backface_culling = False
lid_nodes = lid_mat.node_tree.nodes
lid_links = lid_mat.node_tree.links
lid_bsdf = lid_nodes.get('Principled BSDF')
lid_bsdf.inputs['Roughness'].default_value = 0.86
lid_bsdf.inputs['Sheen Weight'].default_value = 0.4
lid_bsdf.inputs['Sheen Roughness'].default_value = 0.55
lid_vcol = lid_nodes.new('ShaderNodeVertexColor')
lid_vcol.layer_name = 'Col'
lid_links.new(lid_vcol.outputs['Color'], lid_bsdf.inputs['Base Color'])


def add_eyelid_bone(name, center):
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    bone = arm.data.edit_bones.new(name)
    bone.head = arm.matrix_world.inverted() @ center
    bone.tail = arm.matrix_world.inverted() @ (center + Vector((0, 0.06, 0)))
    bone.parent = arm.data.edit_bones['Head']
    bone.use_connect = False
    bpy.ops.object.mode_set(mode='OBJECT')


def make_eyelid(side, upper):
    suffix = 'L' if side < 0 else 'R'
    name = ('EyelidUpper' if upper else 'EyelidLower') + suffix
    center = eye_center(side)
    theta_max = math.radians(76.0 if upper else 54.0)
    z_sign = 1.0 if upper else -1.0
    verts = [center + Vector((0, 0, EYELID_R * z_sign))]
    faces = []
    colors = [tuple(PALE_FUR.lerp(MUZZLE_FUR, 0.35)) + (1.0,)]
    for ring in range(1, EYELID_RINGS + 1):
        theta = theta_max * ring / EYELID_RINGS
        st, ct = math.sin(theta), math.cos(theta)
        for seg in range(EYELID_SEGMENTS):
            phi = 2.0 * math.pi * seg / EYELID_SEGMENTS
            verts.append(center + Vector((
                EYELID_R * st * math.cos(phi),
                EYELID_R * st * math.sin(phi),
                EYELID_R * ct * z_sign,
            )))
            if ring == EYELID_RINGS:
                c = CHAR_FUR
            else:
                c = PALE_FUR.lerp(MUZZLE_FUR, 0.35).lerp(SILVER_FUR, 0.1)
            colors.append((c.x, c.y, c.z, 1.0))
    for seg in range(EYELID_SEGMENTS):
        faces.append((0, 1 + seg, 1 + (seg + 1) % EYELID_SEGMENTS))
    for ring in range(1, EYELID_RINGS):
        r0 = 1 + (ring - 1) * EYELID_SEGMENTS
        r1 = 1 + ring * EYELID_SEGMENTS
        for seg in range(EYELID_SEGMENTS):
            nxt = (seg + 1) % EYELID_SEGMENTS
            faces.append((r0 + seg, r1 + seg, r1 + nxt, r0 + nxt))

    mesh = bpy.data.meshes.new(name + 'Mesh')
    mesh.from_pydata([tuple(v) for v in verts], [], faces)
    mesh.update()
    col = mesh.color_attributes.new(name='Col', type='FLOAT_COLOR', domain='POINT')
    for i, color in enumerate(colors):
        col.data[i].color = color
    mesh.materials.append(lid_mat)
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    add_eyelid_bone(name, center)
    group = obj.vertex_groups.new(name=name)
    group.add(list(range(len(mesh.vertices))), 1.0, 'REPLACE')
    obj.parent = arm
    obj.matrix_parent_inverse = arm.matrix_world.inverted()
    mod = obj.modifiers.new('Armature', 'ARMATURE')
    mod.object = arm
    return obj


eyelid_objects = [
    make_eyelid(-1, True),
    make_eyelid(1, True),
    make_eyelid(-1, False),
    make_eyelid(1, False),
]
print('eyelids', [obj.name for obj in eyelid_objects])


def add_ear_bone(side):
    pts = []
    # 胸像已经并进 Cat 网格，用 body 的顶点重新找耳根/耳尖。
    for v in body.data.vertices:
        p = body.matrix_world @ v.co
        if p.y * side > 0.24 and p.z > 3.30 and p.x < 1.35:
            pts.append(p)
    if len(pts) < 4:
        print('ear bone skipped', side)
        return
    pts.sort(key=lambda q: q.z)
    span = max(1, len(pts) // 5)
    base = sum(pts[:span], Vector()) / span
    tip = sum(pts[-span:], Vector()) / span
    name = 'EarL' if side < 0 else 'EarR'
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    bone = arm.data.edit_bones.new(name)
    bone.head = arm.matrix_world.inverted() @ base
    bone.tail = arm.matrix_world.inverted() @ tip
    bone.parent = arm.data.edit_bones['Head']
    bone.use_connect = False
    bpy.ops.object.mode_set(mode='OBJECT')
    print('ear bone', name, tuple(round(c, 3) for c in base), tuple(round(c, 3) for c in tip))


add_ear_bone(-1)
add_ear_bone(1)

# 眼睛和眼睑边都并入 Cat 网格。单独建物体时，glTF 的蒙皮绑定会给它们换一套空间，
# 导入后眼睛比脸低一截；并进同一个网格后和胸像共享完全相同的绑定。
for obj in (ball_obj, iris_obj, rim_obj):
    for poly in obj.data.polygons:
        poly.use_smooth = True
    group = obj.vertex_groups.new(name='Head')
    group.add(list(range(len(obj.data.vertices))), 1.0, 'REPLACE')
# 眼睑只绑自己的眼睑骨，不能再叠一层 Head 100%，否则开合幅度会被平均掉一半。
for obj in eyelid_objects:
    for poly in obj.data.polygons:
        poly.use_smooth = True

bpy.ops.object.select_all(action='DESELECT')
ball_obj.select_set(True)
iris_obj.select_set(True)
rim_obj.select_set(True)
for obj in eyelid_objects:
    obj.select_set(True)
body.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
print('eyes joined, body verts', len(body.data.vertices))

# 尾尖多一节：在 tail4 末端新增 TailTip 骨，把 tail4 末端权重分给它，
# 尾巴末端能多一个弯，同时不改变原有 4 节骨骼的长度和静置姿态。
tail4 = arm.data.bones.get('tail4')
tail4_group = body.vertex_groups.get('tail4')
if tail4 and tail4_group:
    tail_head = arm.matrix_world @ tail4.head_local
    tail_tip = arm.matrix_world @ tail4.tail_local
    tail_dir = tail_tip - tail_head
    tail_len = tail_dir.length
    if tail_len > 1e-6:
        tail_dir.normalize()
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode='EDIT')
        tip_bone = arm.data.edit_bones.new('TailTip')
        tip_bone.head = arm.matrix_world.inverted() @ tail_tip
        tip_bone.tail = arm.matrix_world.inverted() @ (tail_tip + tail_dir * 0.25)
        tip_bone.parent = arm.data.edit_bones['tail4']
        tip_bone.use_connect = True
        tip_bone.use_deform = True
        bpy.ops.object.mode_set(mode='OBJECT')
        end_group = body.vertex_groups.new(name='TailTip')
        moved = 0
        for v in body.data.vertices:
            w4 = 0.0
            for g in v.groups:
                if g.group == tail4_group.index:
                    w4 = g.weight
                    break
            if w4 <= 0.01:
                continue
            p = body.matrix_world @ v.co
            t = max(0.0, min(1.0, (p - tail_head).dot(tail_dir) / tail_len))
            tip = max(0.0, min(1.0, (t - 0.55) / 0.45))
            transfer = 0.85 * tip * w4
            if transfer > 0.001:
                tail4_group.add([v.index], w4 - transfer, 'REPLACE')
                end_group.add([v.index], transfer, 'REPLACE')
                moved += 1
        print('tail tip verts', moved)

# 导出前回到姿态模式，让 IdleCat 动作被采样进动画；绑定的静置姿态仍是 REST。
arm.data.pose_position = 'POSE'
if arm.animation_data and arm.animation_data.action:
    bpy.context.scene.frame_set(1)
bpy.context.view_layer.update()

bpy.ops.export_scene.gltf(
    filepath=DST,
    export_format='GLB',
    export_apply=False,
    export_animations=True,
    export_yup=True,
    export_vertex_color='ACTIVE',
    export_materials='EXPORT',
)
print('exported', DST)
