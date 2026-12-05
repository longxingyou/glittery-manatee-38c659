import bpy
import math
import random
from mathutils import Vector

# 从 cabin-cat3.glb 生成带「毛发卡片」的 cabin-cat4.glb。
# 每张卡片是一条沿毛流弯曲的窄带，贴程序化 alpha 毛发纹理；
# 权重取自卡片根部所在三角面的插值，导出后仍随骨骼/Idle 动画一起动。

SRC = r"C:/Projects/my-website/glittery-manatee-38c659/public/models/cabin-cat3.glb"
DST = r"C:/Projects/my-website/glittery-manatee-38c659/public/models/cabin-cat4.glb"
RNG = random.Random(20261204)

# 按区域分配卡片数量：腿面积大但毛短，给少一点；胸/颈是重点
REGION_COUNT = {
    'body': 10000,
    'leg': 4000,
    'head': 4200,
    'neck': 1800,
    'chest': 3000,
    'tail': 2200,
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
        fwd = 1.25 + (fwd - 1.25) * 0.55
    if 3.152 < height < 3.645 and abs(lateral) > 0.11:
        lateral *= 1.1
    if height > 3.734:
        lateral *= 0.84
        height = 3.734 + (height - 3.734) * 0.9
    grow = 1 + 0.08 * head_weight
    p = head_world + (Vector((fwd, lateral, height)) - head_world) * grow
    v.co = inv_body @ p

# 短腿 + 圆身：拿破仑猫的招牌。下半身压短，躯干横向撑圆。
for v in body.data.vertices:
    p = mw_body @ v.co
    if p.z < 2.843:
        p.x = -0.3115 + (p.x + 0.3115) * 1.06
        p.y *= 1.06
    if p.z < 1.549:
        p.z = 1.549 - (1.549 - p.z) * 0.7
    v.co = inv_body @ p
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
head_max_x = max(p.x for p in head_verts)
scale = 1.8 / 3.8849
eye_z = head.z + 0.25 * 1.08 / scale
eye_span = 0.084 * 1.08 / scale
eye_radius = 0.044 * 1.08 / scale
eye_centers = []
for side in (-1, 1):
    ey = side * eye_span
    candidates = [p for p in head_verts if abs(p.y - ey) < 0.18 and abs(p.z - eye_z) < 0.18]
    surface_x = max((p.x for p in candidates), default=head_max_x)
    eye_centers.append(Vector((surface_x - 0.013, ey, eye_z)))
nose_center = Vector((head_max_x - 0.03, 0, eye_z - 0.14))
neck_point = arm.matrix_world @ arm.data.bones['Neck'].head_local

tail_dirs = {
    'tail1': Vector((-0.76, 0, 1.04)),
    'tail2': Vector((-0.6, 0, 1.2)),
    'tail3': Vector((-0.7, 0, 1.1)),
    'tail4': Vector((-0.5, 0, 1.3)),
}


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

    # 毛根应在 v=0，翻转发丝图集；同时把颜色从毛根的暗压到毛尖的亮，
    # 保留旧纹理的体积感，否则整张图集太亮会糊成白板。
    alpha = np.flipud(alpha)
    rgb = np.flipud(rgb)
    root_grad = (0.68 + 0.32 * (np.arange(H0) / max(1, H0 - 1))).astype(np.float32)
    rgb *= root_grad[:, None, None]

    S = 1024
    canvas = np.zeros((S, S, 4), dtype=np.float32)
    aw = min(W0, S)
    ah = min(H0, S)
    canvas[:ah, :aw, :3] = rgb[:ah, :aw]
    canvas[:ah, :aw, 3] = alpha[:ah, :aw]

    # 底部一条脸部软绒：均匀绒毛，没有深色毛根，短卡贴脸不会发灰。
    fy0 = int(S * 0.852)
    yy = np.arange(fy0, S, dtype=np.float32)[:, None]
    xx = np.arange(S, dtype=np.float32)[None, :]
    grain = np.random.default_rng(20261204).random((S - fy0, S)).astype(np.float32)
    fuzz = 0.46 + 0.3 * grain + 0.08 * np.sin(xx * 0.05 + yy * 0.04)
    fuzz = np.clip(fuzz, 0.3, 0.9)
    shade = 0.95 + 0.0002 * (yy - fy0)
    canvas[fy0:S, :, 0] = 0.99 * shade
    canvas[fy0:S, :, 1] = 0.96 * shade
    canvas[fy0:S, :, 2] = 0.9 * shade
    canvas[fy0:S, :, 3] = fuzz

    image = bpy.data.images.new('CatHairCard', width=S, height=S, alpha=True)
    image.colorspace_settings.name = 'sRGB'
    image.pixels.foreach_set(canvas.ravel())
    image.pack()
    return image, strips, aw / S, ah / S


hair_image, HAIR_STRIPS, ATLAS_U, ATLAS_V = make_hair_texture()

out_verts = []
out_faces = []
out_uvs = []
out_normals = []
out_colors = []
out_weights = []
SEGMENTS = 6
COLS = 3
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
            if (p - nose_center).length < 0.09:
                continue
        if ('Leg' in bone or 'Foot' in bone) and n.z < -0.65 and p.z < 0.45:
            continue

        # 同一束毛共用一个随机种子：长度、倾角、摆动一致，才会聚成一撮撮。
        clump = cell_noise(p, 0.22)
        clump_phase = clump * math.pi * 2
        clump_len = 0.78 + clump * 0.32  # 长短差拉大，毛尖不再齐平
        clump_lean = (clump - 0.5) * 0.4
        # 相邻毛束一亮一暗，毛片之间才有层叠的层次，不会糊成一块白。
        clump_shade = 0.88 + clump * 0.12
        base_shade = 0.82  # 毛根暗到毛尖亮的底色；脸部短绒例外，避免发灰
        # 纹理底部 0-0.25 是脸部软绒区；身体卡片从 0.3 起采样，
        # 否则宽卡片横跨 UV 时会扫到那块实心亮区，在背上留下白色方块。
        v_start = 0.3
        # 顶部稍亮、底部稍暗，模拟环境光从上往下，让整团毛有体积。
        height_shade = 0.94 + 0.06 * min(1.0, max(0.0, p.z / 3.0))

        if region == 'head':
            local = p - head
            if p.z > head.z + 0.95 and abs(p.y) > 0.45:
                length = 0.03 + RNG.random() * 0.02  # 耳尖小簇
                flow = Vector((0.05, 0.28 if p.y > 0 else -0.28, 0.5))
                wide = 0.06
                normal_mix, root_off = 0.4, 0.01
                base_shade = 0.95
                v_start = 0.3
            elif local.z < 0.42 and local.x < 0.35:
                # 下颌/脸颊下缘稍长，垂进围脖，软化头颈接缝。
                length = 0.08 + RNG.random() * 0.04
                flow = Vector((-0.2, clump_lean, -0.95))
                wide = 0.095
                normal_mix, root_off = 0.4, 0.008
                base_shade = 1.0
                v_start = 0.35
            elif abs(local.y) > 0.3:
                # 脸颊两侧留一圈稍长的毛，向两边张开，撑出波斯猫的宽脸。
                length = 0.08 + RNG.random() * 0.04
                flow = Vector((-0.1, 0.45 if local.y > 0 else -0.45, -0.9))
                wide = 0.1
                normal_mix, root_off = 0.35, 0.006
                base_shade = 1.0
                v_start = 0.4
            elif local.x > 0.14:
                # 脸面：极短绒贴着皮肤，像天鹅绒一样铺一层，不形成颗粒。
                length = 0.02 + RNG.random() * 0.014
                flow = Vector((-0.3, clump_lean, -0.95))
                wide = 0.12
                normal_mix, root_off = 0.18, 0.002
                base_shade = 1.0
            else:
                length = 0.08 + RNG.random() * 0.035  # 头顶与后脑
                flow = Vector((-0.7, clump_lean * 0.5, -0.7))
                wide = 0.08
                normal_mix, root_off = 0.42, 0.01
                base_shade = 0.94
                v_start = 0.3
        elif region == 'tail':
            length = 0.26 + RNG.random() * 0.1
            tail_dir = tail_dirs.get(bone, Vector((-0.6, 0, 1.1)))
            flow = tail_dir.normalized() * 0.9 + Vector((0, 0, -0.35))
            wide = 0.15
            normal_mix, root_off = 0.5, 0.018
        elif region == 'neck':
            length = (0.2 + RNG.random() * 0.1) * (0.75 + RNG.random() * 0.5)  # 围脖
            flow = Vector((-0.25, clump_lean, -0.95))
            wide = 0.12
            normal_mix, root_off = 0.6, 0.022
        elif region == 'chest':
            # 单根卡片长度差拉大，围脖下摆才不会齐成一条直线。
            length = (0.2 + RNG.random() * 0.1) * (0.7 + RNG.random() * 0.6)
            flow = Vector((0.3, clump_lean, -0.95))
            wide = 0.12
            normal_mix, root_off = 0.66, 0.024
        elif region == 'leg':
            length = 0.08 + RNG.random() * 0.06  # 短腿毛
            flow = Vector((-0.1, clump_lean * 0.4, -1))
            wide = 0.07
            normal_mix, root_off = 0.45, 0.012
            # 腿毛短，深色毛根和束间明暗差会直接糊成脏斑，整体提亮。
            base_shade = 0.92
            v_start = 0.45
            clump_shade = 0.97 + clump * 0.03
        else:
            # 身体：贴体短毛，露出腿脚；长毛只留给颈胸围脖和尾巴。
            if n.z < -0.5 and p.z < 1.3:
                length = 0.07 + RNG.random() * 0.05
                flow = Vector((-0.15, clump_lean, -1))
                wide = 0.085
            elif n.z < -0.35:
                length = 0.1 + RNG.random() * 0.06
                flow = Vector((-0.15, clump_lean, -1))
                wide = 0.1
            else:
                if RNG.random() < 0.6:
                    length = 0.08 + RNG.random() * 0.04
                    wide = 0.085
                else:
                    length = 0.12 + RNG.random() * 0.06
                    wide = 0.11
                flow = Vector((-0.5, clump_lean, -0.85))
            # 靠近颈部的胸前毛发逐渐变长，和围脖无缝接上。
            if n.x > 0.05:
                ruff = max(0.0, 1.0 - (p - neck_point).length / 1.3)
                length += ruff * ruff * 0.1
            normal_mix, root_off = 0.4, 0.014

        length *= clump_len * (0.85 + RNG.random() * 0.3)
        jitter = Vector((RNG.uniform(-1, 1), RNG.uniform(-1, 1), RNG.uniform(-1, 1))) * 0.06

        direction = (n * normal_mix + flow.normalized() + jitter).normalized()

        root = p + n * root_off
        side = direction.cross(n)
        if side.length < 1e-4:
            side = direction.cross(Vector((0, 1, 0)))
        side.normalize()
        twist = RNG.uniform(-0.35, 0.35)
        side = (side * math.cos(twist) + direction.cross(side) * math.sin(twist)).normalized()
        # 每束法线随机偏一点，打散整片毛共用一个高光角造成的“白板”反光。
        # 腿毛短、卡片小，法线差异会变成一格格的灰斑，这里只给很小的抖动。
        jitter_amp = 0.05 if region == 'leg' else 0.16
        shade_normal = (n + side * RNG.uniform(-jitter_amp, jitter_amp) + Vector((0, 0, 1)) * RNG.uniform(-jitter_amp * 0.6, jitter_amp * 0.6)).normalized()

        base = len(out_verts)
        # 正脸短绒直接采样画布底部的软绒带，避免深色毛根把脸弄脏。
        face_fuzz = region == 'head' and abs(local.y) <= 0.3 and local.x > 0.14
        # 同一束毛固定用发丝图集里的一条，并且只取其中很窄的一列。
        # 整条图集太密，整条铺到卡片上会变成不透光的白板；窄条才是一撮毛。
        full_u0, full_u1 = HAIR_STRIPS[int(clump * len(HAIR_STRIPS)) % len(HAIR_STRIPS)]
        slice_w = 0.18 + 0.22 * clump
        slice_s = (0.5 + 0.5 * math.sin(clump_phase * 3.1)) * (1.0 - slice_w)
        span_u = full_u1 - full_u0
        strip_u0 = full_u0 + span_u * slice_s
        strip_u1 = strip_u0 + span_u * slice_w
        tint = (0.97 + RNG.random() * 0.03) * clump_shade
        # 同一束毛朝同一侧弯，形成波浪；不同束方向不同。
        sway_amp = 0.01 + clump * 0.025
        sway_side = side if clump > 0.5 else -side
        for segment in range(SEGMENTS + 1):
            t = segment / SEGMENTS
            if segment > 0:
                sway = sway_side * math.sin(t * math.pi * 1.4 + clump_phase) * sway_amp * t
                direction = (direction * (1 - 0.45 * t) + Vector((0, 0, -1)) * (0.5 * t) + sway).normalized()
                root = root + direction * (length / SEGMENTS)
            half = wide * 0.5 * (1 - 0.5 * t)
            # 横截面拱起成浅圆弧：同一张卡上也有从亮到暗的过渡，像一束圆毛而不是平板。
            for col in range(COLS):
                off = col / (COLS - 1) * 2.0 - 1.0
                point = root + side * (off * half) + shade_normal * (wide * 0.14 * (1.0 - off * off))
                out_verts.append(point)
                if face_fuzz:
                    out_uvs.append((0.03 + 0.94 * (col / (COLS - 1)), 0.858 + 0.135 * t))
                else:
                    u_in = 0.03 + 0.94 * (col / (COLS - 1))
                    out_uvs.append((strip_u0 * ATLAS_U + (strip_u1 - strip_u0) * ATLAS_U * u_in, 0.02 + (ATLAS_V - 0.04) * t))
                # 毛根深、中段暖、毛尖亮；边缘略暗，强化圆润感。
                shade = (base_shade + (1.0 - base_shade) * t) * tint * height_shade * (0.93 + 0.07 * (1.0 - abs(off)))
                out_colors.append((shade, shade * 0.975, shade * 0.93, 1.0))
                out_normals.append((shade_normal + side * (off * 0.45)).normalized())
                out_weights.append(w)
        for segment in range(SEGMENTS):
            r0 = base + segment * COLS
            r1 = r0 + COLS
            for col in range(COLS - 1):
                out_faces.append((r0 + col, r0 + col + 1, r1 + col + 1, r1 + col))
        stats[region] = stats.get(region, 0) + 1

print('card stats', stats)
print('verts', len(out_verts), 'faces', len(out_faces))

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
bsdf.inputs['Roughness'].default_value = 0.55
bsdf.inputs['Sheen Weight'].default_value = 0.9
bsdf.inputs['Sheen Roughness'].default_value = 0.4
bsdf.inputs['Sheen Tint'].default_value = (1.0, 0.93, 0.82, 1.0)
tex = nodes.new('ShaderNodeTexImage')
tex.image = hair_image
tex.extension = 'REPEAT'
links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
links.new(tex.outputs['Alpha'], bsdf.inputs['Alpha'])
mesh.materials.append(mat)

for o in list(bpy.data.objects):
    if o.type == 'MESH' and o.name not in (body.name, 'CatHair'):
        bpy.data.objects.remove(o, do_unlink=True)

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
