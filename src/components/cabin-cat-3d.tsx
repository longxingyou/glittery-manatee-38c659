import * as React from 'react'
import type * as THREE from 'three'

/**
 * 阅读小屋的 Three.js 桌宠：带骨骼的猫。
 *
 * 模型：Cat by J-Toastie（Poly Pizza）
 * - 有 Neck / Head / tail / 四肢骨骼与 IdleCat 动画，头、身体、尾巴分开动
 * - 这里补上了眼睛、毛发凹凸与 sheen，并用真实 Head 骨骼做扭头
 * - 交互：指针移动时扭头看过去，停下后自动放松；拖动转身；点击摸猫
 * - 加载失败时退回单行颜文字
 */

const FACE = '(=^･ω･^=)'
// 原始 cabin-cat4.glb 约 193 MiB，远超 Workers 单静态资源 25 MiB 上限，
// 因此部署时用 scripts/split-cat-model.mjs 切成 gzip 分片放进 public/，
// 浏览器端并行拉取、解压、拼回整块 ArrayBuffer 再交给 GLTFLoader。
// 重新切分后用脚本打印的新哈希更新 MODEL_PACK；本地 dev 直接读原文件。
const MODEL_URL = '/models/cabin-cat4.glb'
const MODEL_PACK = '/models/cabin-cat4-parts/49c4e5908e1f'
// 跳跃 clip 单独导出，只含骨骼和一条 Jump 动画；加载失败时退回现有程序化 hop。
// v 是手动版本号：重新烘焙 clip 后必须递增，避免浏览器缓存旧动画。
const JUMP_URL = '/models/cabin-cat-jump.glb?v=8'
type ThreeModule = typeof import('three')

/**
 * glTF 里一个多 primitive 网格会被包进与节点同名的 Group；
 * 贴地、底绒和毛发材质需要的都是 Group 下的 SkinnedMesh，不能直接对 Group 操作。
 */
function findSkinnedMeshes(root: THREE.Object3D | undefined, name: string): THREE.SkinnedMesh[] {
  const node = root?.getObjectByName(name)
  if (!node) return []
  const result: THREE.SkinnedMesh[] = []
  node.traverse((object) => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) result.push(object as THREE.SkinnedMesh)
  })
  return result
}

function isEyeMesh(mesh: THREE.Mesh): boolean {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
  return materials.some((material) => material.name.startsWith('CatEye') || material.name === 'CatIris')
}

/**
 * 把按面拆开的顶点按位置合并，平均法线。
 * 低模猫原本全是硬边，平均后身体和四肢会圆润很多。
 */
function smoothNormals(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  if (!position || !normal) return
  const sums = new Map<string, [number, number, number]>()
  const keys: string[] = new Array(position.count)
  for (let index = 0; index < position.count; index += 1) {
    const key = `${position.getX(index).toFixed(4)}|${position.getY(index).toFixed(4)}|${position.getZ(index).toFixed(4)}`
    keys[index] = key
    const sum = sums.get(key) ?? [0, 0, 0]
    sum[0] += normal.getX(index)
    sum[1] += normal.getY(index)
    sum[2] += normal.getZ(index)
    sums.set(key, sum)
  }
  for (let index = 0; index < position.count; index += 1) {
    const sum = sums.get(keys[index])
    if (!sum) continue
    const length = Math.hypot(sum[0], sum[1], sum[2]) || 1
    normal.setXYZ(index, sum[0] / length, sum[1] / length, sum[2] / length)
  }
  normal.needsUpdate = true
}

/**
 * 把原本偏灰的贴图重绘成奶油色长毛质感，同时保留粉鼻头和耳内的粉色。
 * 逐像素做暖色提升，并加一点颗粒噪点，让毛面不至于像塑料。
 */
function restyleFurTexture(T: ThreeModule, material: THREE.MeshStandardMaterial) {
  const source = material.map
  const image = source?.image as (CanvasImageSource & { width?: number; height?: number }) | undefined
  const width = image?.width ?? 0
  const height = image?.height ?? 0
  if (!source || !image || !width || !height) return

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return
  context.drawImage(image, 0, 0, width, height)

  const imageData = context.getImageData(0, 0, width, height)
  const data = imageData.data
  for (let index = 0; index < data.length; index += 4) {
    const texel = index / 4
    const x = texel % width
    const y = Math.floor(texel / width)
    const r = data[index]
    const g = data[index + 1]
    const b = data[index + 2]
    const maxChannel = Math.max(r, g, b)
    const saturation = maxChannel ? (maxChannel - Math.min(r, g, b)) / maxChannel : 0
    // 只保留粉鼻、耳内这类粉/紫色；原贴图里的米色、棕色花纹和偏蓝灰块
    // （爪子、四肢的脏斑）都压成奶油白。
    const pinkOrPurple = r > g + 8 && b > g + 8
    const pink = maxChannel === r && b >= g * 0.95
    if (saturation > 0.12 && (pinkOrPurple || pink)) {
      // 粉鼻和耳内直接归一成同一种柔粉色，只保留一点明暗。
      // 原贴图的粉色是碎块状的，放大后像耳朵里蹭了颜料。
      const shade = Math.min(1, (maxChannel / 255) * 1.05)
      data[index] = Math.min(255, 246 * shade)
      data[index + 1] = Math.min(255, 199 * shade)
      data[index + 2] = Math.min(255, 212 * shade)
    } else {
      // 原始贴图的脸部 UV 落在深灰底色上，直接提亮会留下脏斑。
      // 这里把灰色区域压平成奶油白，只留一点低频起伏和颗粒。
      const mottle = Math.sin(x * 0.035) * Math.cos(y * 0.03) * 1
      const grain = (Math.random() - 0.5) * 2
      data[index] = Math.min(255, Math.max(0, 250 + mottle + grain))
      data[index + 1] = Math.min(255, Math.max(0, 247 + mottle + grain))
      data[index + 2] = Math.min(255, Math.max(0, 241 + mottle + grain))
    }
  }
  context.putImageData(imageData, 0, 0)

  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  texture.wrapS = source.wrapS
  texture.wrapT = source.wrapT
  texture.flipY = source.flipY
  texture.repeat.copy(source.repeat)
  texture.offset.copy(source.offset)
  texture.needsUpdate = true
  material.map = texture
  source.dispose()
}

/**
 * 底层绒毛的细密凹凸：短绒壳本身很光滑，用一张竖向纤维噪声当 bump，
 * 侧光下才不会像塑料壳。纹理是程序化生成的，不额外增加下载体积。
 */
function makeFurBump(T: ThreeModule) {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) return null
  const image = context.createImageData(size, size)
  const data = image.data
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = (y * size + x) * 4
      const strand = Math.sin(x * 1.7 + Math.sin(y * 0.07) * 1.5) * 18
      const grain = (((x * 73856093) ^ (y * 19349663)) >>> 0) % 23 - 11
      const value = 150 + strand + grain
      data[index] = value
      data[index + 1] = value
      data[index + 2] = value
      data[index + 3] = 255
    }
  }
  context.putImageData(image, 0, 0)
  const texture = new T.CanvasTexture(canvas)
  texture.wrapS = T.RepeatWrapping
  texture.wrapT = T.RepeatWrapping
  texture.repeat.set(10, 10)
  texture.needsUpdate = true
  return texture
}

/**
 * 程序化长毛：多层蒙皮外壳 + 片元着色器裁切。
 * 每层沿法线外扩，用同一套「束状噪声」决定是否保留，
 * 越外层保留越少，形成从毛根到毛尖的绒感；不依赖 UV 贴图，避免贴图接缝成块。
 */
function addFurShells(T: ThreeModule, model: THREE.Object3D) {
  const skinned = model.getObjectByName('Cat') as THREE.SkinnedMesh | undefined
  const parent = skinned?.parent
  if (!skinned?.isSkinnedMesh || !parent) return
  const basePosition = skinned.geometry.getAttribute('position')
  const baseNormal = skinned.geometry.getAttribute('normal')
  if (!basePosition || !baseNormal) return

  const worldScale = new T.Vector3().setFromMatrixScale(skinned.matrixWorld).x || 1
  const shellCount = 12
  const maxLength = 0.09 / worldScale
  const sourceMaterial = (Array.isArray(skinned.material) ? skinned.material[0] : skinned.material) as THREE.MeshStandardMaterial
  const furMap = sourceMaterial.map

  // 逐顶点毛量：鼻子附近完全不长毛；颈部/胸口加长做围脖，脸颊留一圈绒毛。
  const vertex = new T.Vector3()
  const furMask = new Float32Array(basePosition.count)
  // 梳毛方向：新模型绑定空间里 +x 朝前、+y 向上；毛顺着重力往下垂，背部再往后。
  const down = new T.Vector3(0, -1, 0)
  const backward = new T.Vector3(-1, 0, 0)
  const comb = new T.Vector3()
  const normalVec = new T.Vector3()
  const tangent = new T.Vector3()
  const directions: THREE.Vector3[] = []
  for (let index = 0; index < basePosition.count; index += 1) {
    vertex.fromBufferAttribute(basePosition, index)
    if (vertex.x > 1.2 && vertex.y < 3.35) {
      furMask[index] = 0
    } else {
      const amount = vertex.y > 2.0 && vertex.y < 3.05 ? 1.55 : vertex.y >= 3.05 ? 1.28 : 1.12
      // 低频起伏：让毛一束束地长短交错，而不是均匀的绒毛。
      const lock = 0.78 + 0.3 * (0.5 + 0.5 * Math.sin(vertex.x * 16 + Math.sin(vertex.y * 10) * 1.8 + vertex.z * 12))
      furMask[index] = amount * lock
    }

    normalVec.fromBufferAttribute(baseNormal, index).normalize()
    comb.copy(down).addScaledVector(backward, 0.25)
    tangent.copy(comb).addScaledVector(normalVec, -normalVec.dot(comb))
    if (tangent.lengthSq() < 1e-4) {
      tangent.copy(backward).addScaledVector(normalVec, -normalVec.dot(backward))
    }
    if (tangent.lengthSq() < 1e-6) tangent.copy(normalVec)
    else tangent.normalize()
    // 胸口围脖让毛多向外撑一点，其余部位贴着身体下垂。
    const puff = vertex.y > 2.0 && vertex.y < 3.05 ? 0.5 : 0.22
    directions.push(normalVec.clone().multiplyScalar(puff).addScaledVector(tangent, 1 - puff).normalize())
  }

  for (let shellIndex = 1; shellIndex <= shellCount; shellIndex += 1) {
    const layer = 0.28 + (shellIndex / shellCount) * 0.66
    const geometry = skinned.geometry.clone()
    const position = geometry.getAttribute('position') as THREE.BufferAttribute
    const offset = (shellIndex / shellCount) * maxLength
    for (let index = 0; index < position.count; index += 1) {
      const grow = offset * furMask[index]
      const direction = directions[index]
      position.setXYZ(
        index,
        basePosition.getX(index) + direction.x * grow,
        basePosition.getY(index) + direction.y * grow,
        basePosition.getZ(index) + direction.z * grow,
      )
    }
    position.needsUpdate = true
    geometry.setAttribute('furPos', basePosition.clone())
    geometry.setAttribute('furMask', new T.BufferAttribute(furMask, 1))

    const material = new T.MeshPhysicalMaterial({
      map: furMap,
      color: 0xfffdf6,
      roughness: 0.55,
      metalness: 0,
      // 绒面高光：让毛面有一点猫毛的柔顺光泽。
      sheen: 1,
      sheenRoughness: 0.35,
      sheenColor: new T.Color(0xfff4e0),
      transparent: true,
      depthWrite: false,
    })
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uFurLayer = { value: layer }
      shader.uniforms.uStrand = { value: 0.02 }
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute vec3 furPos;\nattribute float furMask;\nvarying vec3 vFurPos;\nvarying vec3 vFurNormal;\nvarying float vFurMask;',
        )
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvFurPos = furPos;\nvFurNormal = normal;\nvFurMask = furMask;',
        )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vFurPos;
varying vec3 vFurNormal;
varying float vFurMask;
uniform float uFurLayer;
uniform float uStrand;
float plushHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
// 每格一根抖动过的毛：返回 (该像素的覆盖率, 毛的高度)。
vec2 plushStrand(vec3 q, float t, vec3 n, float px) {
  vec3 c = floor(q);
  vec3 f = fract(q) - 0.5;
  f -= (vec3(plushHash(c + 1.7), plushHash(c + 4.3), plushHash(c + 7.9)) - 0.5) * 0.45;
  f -= n * dot(f, n);
  float h = 0.35 + 0.65 * plushHash(c);
  if (t > h) return vec2(0.0);
  float r = 0.62 * (1.0 - 0.85 * t / h);
  return vec2(clamp((r - length(f)) / px + 0.5, 0.0, 1.0), h);
}`,
        )
        .replace(
          '#include <alphatest_fragment>',
          `{
  vec3 q = vec3(vFurPos.x / uStrand, vFurPos.y / uStrand, vFurPos.z / (uStrand * 3.2));
  float px = max(max(length(dFdx(q)), length(dFdy(q))), 1e-4);
  // 毛太细、接近像素级时退化成平均覆盖，避免移动时闪烁。
  float fine = smoothstep(0.45, 1.1, px);
  vec3 n = normalize(vFurNormal);
  vec2 a = plushStrand(q, uFurLayer, n, px);
  vec2 b = plushStrand(q + vec3(0.5, 0.31, 0.77), uFurLayer, n, px);
  vec2 s = a.x > b.x ? a : b;
  diffuseColor.a *= mix(s.x, exp(-pow(uFurLayer / 0.48, 2.1)), fine) * vFurMask;
  // 毛根略深、毛尖略亮。
  diffuseColor.rgb *= 0.9 + 0.2 * mix(s.y, 0.74 + 0.24 * uFurLayer * uFurLayer, fine);
}
#include <alphatest_fragment>`,
        )
    }
    const shell = new T.SkinnedMesh(geometry, material)
    shell.position.copy(skinned.position)
    shell.rotation.copy(skinned.rotation)
    shell.scale.copy(skinned.scale)
    shell.bind(skinned.skeleton, skinned.bindMatrix)
    shell.renderOrder = shellIndex
    parent.add(shell)
  }
}

export function CabinCat3D({ mood, bubble, onPet }: { mood: string; bubble?: string; onPet: () => void }) {
  const hostRef = React.useRef<HTMLDivElement | null>(null)
  const moodRef = React.useRef(mood)
  moodRef.current = mood
  const petRef = React.useRef(onPet)
  petRef.current = onPet
  const [ready, setReady] = React.useState(false)
  const [failed, setFailed] = React.useState(false)

  React.useEffect(() => {
    let alive = true
    let cleanup: (() => void) | undefined

    void (async () => {
      try {
        const T = await import('three')
        const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
        const { RoomEnvironment } = await import('three/examples/jsm/environments/RoomEnvironment.js')
        if (!alive || !hostRef.current) return
        const host = hostRef.current

        const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
        renderer.outputColorSpace = T.SRGBColorSpace
        renderer.toneMapping = T.ACESFilmicToneMapping
        renderer.toneMappingExposure = 1.05
        host.appendChild(renderer.domElement)

        const scene = new T.Scene()
        const camera = new T.PerspectiveCamera(34, 1, 0.1, 30)
        camera.position.set(0, 1.5, 4.25)
        camera.lookAt(0, 0.84, 0)

        const pmrem = new T.PMREMGenerator(renderer)
        const environment = new RoomEnvironment()
        const environmentTarget = pmrem.fromScene(environment, 0.04)
        scene.environment = environmentTarget.texture
        scene.environmentIntensity = 0.6

        scene.add(new T.HemisphereLight(0xbfe4ff, 0x8f8a80, 0.95))
        const key = new T.DirectionalLight(0xfff4ea, 2.1)
        key.position.set(1.8, 3.6, 3.2)
        scene.add(key)
        const fill = new T.DirectionalLight(0xaec6de, 0.75)
        fill.position.set(-2.2, 2.2, 3)
        scene.add(fill)
        // 地面方向的补光：猫腿朝下、朝侧的面在只靠顶光时会发灰，
        // 像脏斑一样一块块跳出来；这里把下半身整体提亮。
        const lowFill = new T.DirectionalLight(0xfff4ea, 0.5)
        lowFill.position.set(0, -0.8, 2.4)
        scene.add(lowFill)
        const rim = new T.PointLight(0x6fd6df, 3.2, 9)
        rim.position.set(-2.2, 2.6, -2)
        scene.add(rim)
        const rimRight = new T.PointLight(0x7fd0ff, 2, 8)
        rimRight.position.set(2.2, 2, -1.8)
        scene.add(rimRight)

        // 程序化毛发起伏：竖向软条纹比纯噪点更像毛流，
        // 小尺寸噪点在 mipmap 下会糊成灰斑，反而让爪子看起来脏。
        const furCanvas = document.createElement('canvas')
        furCanvas.width = 128
        furCanvas.height = 128
        const furCtx = furCanvas.getContext('2d')
        if (furCtx) {
          const image = furCtx.createImageData(128, 128)
          for (let y = 0; y < 128; y += 1) {
            for (let x = 0; x < 128; x += 1) {
              const index = (y * 128 + x) * 4
              const strand = Math.sin(x * 0.9 + Math.sin(y * 0.05) * 1.6) * 34 + Math.sin(x * 0.23) * 22
              const value = 128 + strand + (Math.random() - 0.5) * 26
              image.data[index] = value
              image.data[index + 1] = value
              image.data[index + 2] = value
              image.data[index + 3] = 255
            }
          }
          furCtx.putImageData(image, 0, 0)
        }
        const furBump = new T.CanvasTexture(furCanvas)
        furBump.wrapS = T.RepeatWrapping
        furBump.wrapT = T.RepeatWrapping
        furBump.repeat.set(4, 4)

        const loader = new GLTFLoader()
        if (import.meta.env.DEV) console.info('[cabin-cat] jump build v8（蓄力后坐 + 踮脚蹬地）')
        // 生产环境走 gzip 分片；dev 默认读原始 glb，加 ?catpack=1 可验证分片链路。
        const packMode = !import.meta.env.DEV || new URLSearchParams(window.location.search).has('catpack')
        const loadModel = async () => {
          if (!packMode) return loader.loadAsync(MODEL_URL)
          const manifestRes = await fetch(`${MODEL_PACK}/manifest.json`)
          if (!manifestRes.ok) throw new Error(`[cabin-cat] manifest ${manifestRes.status}`)
          const manifest = (await manifestRes.json()) as { parts: { file: string }[] }
          const chunks = await Promise.all(
            manifest.parts.map(async ({ file }) => {
              const res = await fetch(`${MODEL_PACK}/${file}`)
              if (!res.ok || !res.body) throw new Error(`[cabin-cat] ${file} ${res.status}`)
              const stream = res.body.pipeThrough(new DecompressionStream('gzip'))
              return new Response(stream).arrayBuffer()
            }),
          )
          const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
          const merged = new Uint8Array(total)
          let offset = 0
          for (const chunk of chunks) {
            merged.set(new Uint8Array(chunk), offset)
            offset += chunk.byteLength
          }
          return loader.parseAsync(merged.buffer, '')
        }
        const [gltf, jumpGltf] = await Promise.all([
          loadModel(),
          // 跳跃动画是可选增强，缺失或损坏时不应该让整只猫加载失败。
          loader.loadAsync(JUMP_URL).catch(() => null),
        ])
        if (!alive) return
        const model = gltf.scene

        const box = new T.Box3().setFromObject(model)
        const size = box.getSize(new T.Vector3())
        const scale = 1.8 / Math.max(size.y, 0.0001)
        model.scale.setScalar(scale)
        box.setFromObject(model)
        model.position.set(
          -(box.min.x + box.max.x) / 2,
          -box.min.y,
          -(box.min.z + box.max.z) / 2,
        )
        const baseYaw = -Math.PI / 2
        model.rotation.y = baseYaw
        scene.add(model)
        model.updateMatrixWorld(true)
        // 新模型自带发丝网格；旧模型没有时仍用壳层毛发兜底。
        const hairMesh = findSkinnedMeshes(model, 'CatHair')[0]
        const bodyMeshes = findSkinnedMeshes(model, 'Cat').filter((mesh) => !isEyeMesh(mesh))
        // 多 primitive 的 Cat 里，脚/腿是最低的那块身体网格；按包围盒选，别依赖子节点顺序。
        let bodyMesh = bodyMeshes[0]
        let bodyMin = Infinity
        for (const mesh of bodyMeshes) {
          mesh.geometry.computeBoundingBox()
          const min = mesh.geometry.boundingBox?.min.y ?? Infinity
          if (min < bodyMin) {
            bodyMin = min
            bodyMesh = mesh
          }
        }
        // 模型在 Blender 里已经捏好脸，这里只重新贴地。
        model.updateMatrixWorld(true)
        const shapedBox = new T.Box3().setFromObject(model)
        model.position.y -= shapedBox.min.y
        model.updateMatrixWorld(true)

        model.traverse((object) => {
          const mesh = object as THREE.Mesh
          // 眼睛是带虹膜贴图的独立网格，不能被毛发的顶点色重绘覆盖。
          if (!mesh.isMesh || mesh === hairMesh || mesh.name.startsWith('CatEye')) return
          mesh.geometry?.computeVertexNormals()
          if (mesh.geometry) smoothNormals(mesh.geometry)
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
          for (const material of materials) {
            // 眼睛已经并进 Cat 网格，但虹膜贴图和眼球材质不能被毛发的顶点色重绘覆盖。
            if (material.name.startsWith('CatEye') || material.name === 'CatIris') continue
            const standard = material as THREE.MeshStandardMaterial
            // 银渐层配色已经烘进顶点色，材质本身保持中性白，避免二次染色。
            standard.color.setRGB(1, 1, 1)
            standard.roughness = 0.9
            standard.metalness = 0
            standard.bumpMap = furBump
            standard.bumpScale = 0.008
            standard.envMapIntensity = 0.5
            restyleFurTexture(T, standard)
          }
        })
        if (hairMesh) {
          for (const material of (Array.isArray(hairMesh.material) ? hairMesh.material : [hairMesh.material])) {
            const physical = material as THREE.MeshPhysicalMaterial
            // 颜色全部来自毛卡顶点色；材质只保留中性的高光/绒毛参数。
            physical.color.setRGB(1, 1, 1)
            physical.envMapIntensity = 0.5
            physical.roughness = 0.72
            // 毛卡是大片朝外的薄面，高 sheen / 镜面会把整束毛刷成一块白，
            // 这里压低 specular 和 sheen，让明暗主要来自顶点色和纹理。
            physical.sheen = 0.22
            physical.sheenRoughness = 0.75
            physical.specularIntensity = 0.45
            physical.clearcoat = 0
            // 毛发现在是不透明实心毛簇（顶点 alpha 全为 1），按不透明网格绘制：
            // 深度写入让前后毛正常遮挡，也避免半透明排序在背部糊出一片灰膜。
            physical.transparent = false
            physical.depthWrite = true
            physical.alphaTest = 0
            // 毛片是双面薄片，背面被翻转法线后会整片发暗，在身体上留下灰斑。
            // 双面统一使用朝外的插值法线，只靠顶点色压暗毛根。
            physical.onBeforeCompile = (shader) => {
              shader.fragmentShader = shader.fragmentShader
                .replace(
                  '#include <normal_fragment_begin>',
                  '#include <normal_fragment_begin>\nnormal = normalize( vNormal );',
                )
            }
            physical.customProgramCacheKey = () => 'cat-fur-flat-normal-v3'
            physical.needsUpdate = true
          }
          hairMesh.frustumCulled = false
        }
        // 底层绒毛壳：细发丝之间会露出光滑身体，这里把身体沿法线外扩一点，
        // 用身体贴图盖住缝隙，发丝只负责轮廓和细节。头部不外扩，避免糊住鼻子/眼睛。
        if (bodyMesh?.isSkinnedMesh) {
          const underGeometry = bodyMesh.geometry.clone()
          const underPosition = underGeometry.getAttribute('position') as THREE.BufferAttribute
          const underNormal = underGeometry.getAttribute('normal') as THREE.BufferAttribute
          const worldScale = new T.Vector3().setFromMatrixScale(bodyMesh.matrixWorld).x || 1
          const grow = 0.012 / worldScale
          const point = new T.Vector3()
          const normalVec = new T.Vector3()
          const worldPoint = new T.Vector3()
          for (let index = 0; index < underPosition.count; index += 1) {
            point.fromBufferAttribute(underPosition, index)
            worldPoint.copy(point).applyMatrix4(bodyMesh.matrixWorld)
            // 头部有自己的一层短绒和底模，把这里的绒壳压深一点藏进去，
            // 否则偏暗的底绒会从脸部短毛的缝隙里透出来，像脏斑。
            const amount = worldPoint.y > 1.22 ? -0.03 / worldScale : grow
            normalVec.fromBufferAttribute(underNormal, index).normalize()
            underPosition.setXYZ(
              index,
              point.x + normalVec.x * amount,
              point.y + normalVec.y * amount,
              point.z + normalVec.z * amount,
            )
          }
          underPosition.needsUpdate = true
          const bodyMaterial = (Array.isArray(bodyMesh.material) ? bodyMesh.material[0] : bodyMesh.material) as THREE.MeshStandardMaterial
          const underMaterial = new T.MeshStandardMaterial({
            map: bodyMaterial.map,
            // 底层绒壳不要用纯白：长毛之间的缝隙需要看到一层偏暗的底绒，
            // 整块白毛才有“一缕一缕”的层次，而不是一块白色橡皮。
            // 底绒跟局部顶点色走：胸口浅、背部银灰，缝隙里才不会透出一条灰带。
            color: 0xc9c3b8,
            vertexColors: true,
            roughness: 0.95,
            metalness: 0,
            bumpMap: makeFurBump(T) ?? undefined,
            bumpScale: 0.02,
          })
          const underMesh = new T.SkinnedMesh(underGeometry, underMaterial)
          underMesh.position.copy(bodyMesh.position)
          underMesh.rotation.copy(bodyMesh.rotation)
          underMesh.scale.copy(bodyMesh.scale)
          underMesh.bind(bodyMesh.skeleton, bodyMesh.bindMatrix)
          underMesh.name = 'CatUnder'
          underMesh.renderOrder = -1
          bodyMesh.parent?.add(underMesh)
        }
        // 旧模型没有毛发网格时，用壳层毛发兜底。
        if (!hairMesh) addFurShells(T, model)

        const mixer = new T.AnimationMixer(model)
        const idleClip = gltf.animations.find((clip) => /idle/i.test(clip.name))
        const idleAction = idleClip ? mixer.clipAction(idleClip) : undefined
        if (idleAction) idleAction.play()
        // 跳跃：单独导出的一条骨骼动画，和 IdleCat 交叉淡入淡出。
        const jumpClip = jumpGltf?.animations.find((clip) => /jump/i.test(clip.name))
        let jumpAction: THREE.AnimationAction | undefined
        if (jumpClip) {
          jumpAction = mixer.clipAction(jumpClip)
          jumpAction.setLoop(T.LoopOnce, 1)
          jumpAction.clampWhenFinished = true
        }
        // 连续点击时排队：这一跳完整落地前不重置，否则空中会被拉回直腿并重复起跳。
        let jumpQueued = false
        let jumpClipActive = false
        const canStartJump = () => hop > 0.999 && (!jumpAction || !jumpAction.isRunning())
        const startJump = () => {
          hop = 0
          jumpQueued = false
          if (!jumpAction) return
          jumpAction.reset()
          jumpAction.setEffectiveTimeScale(1)
          jumpAction.setEffectiveWeight(1)
          jumpAction.play()
          // 只有 Idle 还在贡献姿势时才交叉淡入；重复点击时它已经是 0，
          // 再调 crossFadeTo 会把直腿的 Idle 闪回空中（录屏里的“鬼畜”）。
          if (idleAction && idleAction.getEffectiveWeight() > 0.01) {
            idleAction.crossFadeTo(jumpAction, 0.08, false)
          }
          jumpClipActive = true
        }
        const requestJump = () => {
          if (canStartJump()) startJump()
          else jumpQueued = true
        }
        const onMixerFinished = (event: { action: THREE.AnimationAction }) => {
          if (!jumpAction || event.action !== jumpAction) return
          jumpClipActive = false
          // 排队中的下一跳直接接上：结束帧和起始帧都是静止姿态，不会有跳变。
          if (jumpQueued) {
            startJump()
            return
          }
          if (idleAction) {
            jumpAction.fadeOut(0.2)
            idleAction.reset().fadeIn(0.2).play()
          }
        }
        mixer.addEventListener('finished', onMixerFinished)
        mixer.update(0)
        model.updateMatrixWorld(true)

        // 贴地不能只看 IdleCat 的第一帧：呼吸/挤压会让模型绕原点缩放，
        // 动画其它相位也会把脚往下带。这里对整段 IdleCat 采样，取全局最低点，
        // 再留 2mm 余量，保证任何一帧爪子都不会陷进地面。
        const footMesh = bodyMesh
        if (footMesh?.isSkinnedMesh) {
          const posAttr = footMesh.geometry.attributes.position
          const skinWeight = footMesh.geometry.attributes.skinWeight
          const candidates: number[] = []
          for (let index = 0; index < posAttr.count; index += 1) {
            // 只检查脚和小腿；胸像在 y > 2.2，不需要逐点蒙皮。
            if (posAttr.getY(index) > 1.25) continue
            const total = skinWeight.getX(index) + skinWeight.getY(index) + skinWeight.getZ(index) + skinWeight.getW(index)
            if (total > 0) candidates.push(index)
          }
          const point = new T.Vector3()
          let lowest = Infinity
          const duration = idleClip?.duration ?? 0
          const sampleCount = duration > 0 ? 33 : 1
          const denom = Math.max(1, sampleCount - 1)
          for (let sample = 0; sample < sampleCount; sample += 1) {
            if (duration > 0) mixer.setTime((sample / denom) * duration)
            model.updateMatrixWorld(true)
            footMesh.skeleton.update()
            for (const index of candidates) {
              point.fromBufferAttribute(posAttr, index)
              footMesh.applyBoneTransform(index, point)
              point.applyMatrix4(footMesh.matrixWorld)
              if (point.y < lowest) lowest = point.y
            }
          }
          if (duration > 0) mixer.setTime(0)
          model.updateMatrixWorld(true)
          footMesh.skeleton.update()
          // 以实心脚垫贴地，脚毛可以自然垂到台面以下被地板挡住；
          // 若改为按毛尖贴地，实心脚掌会整只悬空。
          if (Number.isFinite(lowest)) model.position.y -= lowest - 0.002
          model.updateMatrixWorld(true)
        }

        // ---- 腿部两骨 IK：拖动转身时把脚掌留在原地 ----
        // 四条腿是独立的 FK 链；记下上/下段的世界长度，拖动时用解析 IK
        // 把脚踝拉回捕获位置，膝盖按固定 pole 弯曲，而不是整条腿跟着身体转。
        type LegIk = {
          upper: THREE.Bone
          lower: THREE.Bone
          foot: THREE.Bone
          pole: THREE.Vector3
          l1: number
          l2: number
          target: THREE.Vector3
          footQ: THREE.Quaternion
        }
        const legIk: LegIk[] = []
        {
          const specs: Array<[string, string, string, THREE.Vector3]> = [
            // 模型局部 X 朝前、Y 朝上；前腿肘向后，后腿膝向前。
            ['L_Leg_Upper', 'L_Leg_Lower', 'L_Foot', new T.Vector3(-1, 0.2, 0)],
            ['R_Leg_Upper', 'R_Leg_Lower', 'R_Foot', new T.Vector3(-1, 0.2, 0)],
            ['L_BLeg_Upper', 'L_BLeg_Lower', 'L_BFoot', new T.Vector3(1, 0.2, 0)],
            ['R_BLeg_Upper', 'R_BLeg_Lower', 'R_BFoot', new T.Vector3(1, 0.2, 0)],
          ]
          const upPos = new T.Vector3()
          const lowPos = new T.Vector3()
          const footPos = new T.Vector3()
          for (const [upperName, lowerName, footName, pole] of specs) {
            const upper = model.getObjectByName(upperName) as THREE.Bone | undefined
            const lower = model.getObjectByName(lowerName) as THREE.Bone | undefined
            const foot = model.getObjectByName(footName) as THREE.Bone | undefined
            if (!upper || !lower || !foot) continue
            upper.getWorldPosition(upPos)
            lower.getWorldPosition(lowPos)
            foot.getWorldPosition(footPos)
            // 换回模型局部长度，动画里呼吸缩放时再乘当前缩放。
            legIk.push({
              upper,
              lower,
              foot,
              pole,
              l1: upPos.distanceTo(lowPos) / scale,
              l2: lowPos.distanceTo(footPos) / scale,
              target: new T.Vector3(),
              footQ: new T.Quaternion(),
            })
          }
        }

        const headBone = model.getObjectByName('Head') as THREE.Bone | undefined
        const headBaseQ = headBone ? headBone.quaternion.clone() : null
        // 脖子参与转头：叠加世界空间增量，但必须先回到基准朝向。
        // 不能依赖 IdleCat 每帧写 Neck——跳跃片段或淡出期间它可能不再驱动，
        // 那样增量会逐帧累积，头就会一直朝一个方向转。
        const neckBone = model.getObjectByName('Neck') as THREE.Bone | undefined
        const neckBaseQ = neckBone ? neckBone.quaternion.clone() : null
        // 尾巴是 4 节骨骼；从根到梢做行波，并让末端延迟跟随身体转向。
        const tailBones = ['tail1', 'tail2', 'tail3', 'tail4', 'TailTip'].map(
          (name) => model.getObjectByName(name) as THREE.Bone | undefined,
        )
        const tailBaseQs = tailBones.map((bone) => (bone ? bone.quaternion.clone() : null))
        const tailAxisZ = new T.Vector3(0, 0, 1)
        const tailAxisX = new T.Vector3(1, 0, 0)
        const tailQ = new T.Quaternion()
        // 眼睑骨：上睑为主、下睑轻微辅助；找不到时自动退化为不眨眼。
        const lidUpperBones = ['EyelidUpperL', 'EyelidUpperR'].map(
          (name) => model.getObjectByName(name) as THREE.Bone | undefined,
        )
        const lidLowerBones = ['EyelidLowerL', 'EyelidLowerR'].map(
          (name) => model.getObjectByName(name) as THREE.Bone | undefined,
        )
        const lidUpperBase = lidUpperBones.map((bone) => (bone ? bone.quaternion.clone() : null))
        const lidLowerBase = lidLowerBones.map((bone) => (bone ? bone.quaternion.clone() : null))
        const lidAxis = new T.Vector3(0, 1, 0)
        const lidQuat = new T.Quaternion()

        // 耳朵：情绪基础姿态 + 单耳快速抖动。
        const earBones = ['EarL', 'EarR'].map((name) => model.getObjectByName(name) as THREE.Bone | undefined)
        const earBaseQ = earBones.map((bone) => (bone ? bone.quaternion.clone() : null))
        const earAxisX = new T.Vector3(1, 0, 0)
        const earAxisZ = new T.Vector3(0, 0, 1)
        const earQuat = new T.Quaternion()
        let nextEarFlick = 2.5 + Math.random() * 4
        let earFlickStart = -1
        let earFlickSide = 0
        let earFlickStrength = 0

        // 胡须：运行时细管，挂在 Head 下；根在鼻子两侧。
        const whiskerPivots: THREE.Group[] = []
        const whiskerBaseQ: THREE.Quaternion[] = []
        const whiskerAxis = new T.Vector3(0, 0, 1)
        const whiskerQuat = new T.Quaternion()
        let nextWhisker = 3 + Math.random() * 4
        let whiskerTwitchStart = -1
        let whiskerTwitchIndex = -1
        if (headBone) {
          model.updateMatrixWorld(true)
          const modelScale = new T.Vector3()
          model.getWorldScale(modelScale)
          const muzzle = model.localToWorld(new T.Vector3(1.52, 3.19, 0))
          const rig = new T.Group()
          rig.position.copy(muzzle)
          scene.add(rig)
          headBone.attach(rig)
          const whiskerMaterial = new T.MeshStandardMaterial({
            color: 0xcfc8ba,
            roughness: 0.7,
            metalness: 0,
          })
          for (let side = -1; side <= 1; side += 2) {
            for (let index = 0; index < 3; index += 1) {
              const length = 0.24 + index * 0.03
              const pivot = new T.Group()
              const offsetLocal = new T.Vector3(0, (index - 1) * 0.012, side * (0.05 + index * 0.025))
              pivot.position.copy(offsetLocal.applyQuaternion(model.quaternion).multiply(modelScale))
              const dirLocal = new T.Vector3(0.55, 0.12 - index * 0.12, side).normalize()
              const dir = dirLocal.applyQuaternion(model.quaternion).normalize()
              pivot.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir)
              const whisker = new T.Mesh(new T.CylinderGeometry(0.0012, 0.0005, length, 4), whiskerMaterial)
              whisker.position.y = length / 2
              pivot.add(whisker)
              rig.add(pivot)
              whiskerPivots.push(pivot)
              whiskerBaseQ.push(pivot.quaternion.clone())
            }
          }
        }

        // 眼睛/胡须：先在世界坐标里按真实的头部表面定位，再刚性挂到 Head 骨骼上。
        // 这样 Idle 动画、扭头、身体朝向都会带着五官一起走，不会在旋转时漂到脸外。
        // 新头模（波斯猫半身像）自带闭眼和嘴线，程序化五官先关掉，
        // 等眼睛教程做好后再单独接回，避免和新脸冲突。
        const SHOW_PROSTHETIC_FACE = false
        const eyeRig = new T.Group()
        const eyeGroups: THREE.Group[] = []
        if (headBone && SHOW_PROSTHETIC_FACE) {
          const headWorld = new T.Vector3()
          headBone.getWorldPosition(headWorld)

          // 收集 Head 骨骼主导的顶点，用来估计脸宽和脸部表面。
          const headVerts: THREE.Vector3[] = []
          const skinned = model.getObjectByName('Cat') as THREE.SkinnedMesh | undefined
          if (skinned?.isSkinnedMesh) {
            skinned.skeleton.update()
            const headIdx = skinned.skeleton.bones.indexOf(headBone)
            const posAttr = skinned.geometry.attributes.position
            const skinIndex = skinned.geometry.attributes.skinIndex
            const skinWeight = skinned.geometry.attributes.skinWeight
            const vertex = new T.Vector3()
            for (let i = 0; i < posAttr.count; i += 1) {
              let bestWeight = 0
              let bestBone = -1
              for (let k = 0; k < 4; k += 1) {
                const weight = skinWeight.getComponent(i, k)
                if (weight > bestWeight) {
                  bestWeight = weight
                  bestBone = skinIndex.getComponent(i, k)
                }
              }
              if (bestBone !== headIdx) continue
              vertex.fromBufferAttribute(posAttr, i)
              skinned.applyBoneTransform(i, vertex)
              vertex.applyMatrix4(skinned.matrixWorld)
              headVerts.push(vertex.clone())
            }
          }

          const headBox = new T.Box3()
          for (const point of headVerts) headBox.expandByPoint(point)
          const faceCenterX = headVerts.length ? (headBox.min.x + headBox.max.x) / 2 : headWorld.x
          // 在 (x, y) 附近找头部表面的最高点，让五官贴着真实的脸放。
          const surfaceZ = (x: number, y: number, radius: number) => {
            let best = -Infinity
            for (const point of headVerts) {
              if (Math.abs(point.x - x) < radius && Math.abs(point.y - y) < radius) best = Math.max(best, point.z)
            }
            return Number.isFinite(best) ? best : headWorld.z + 0.2
          }

          const headGrow = 1.0
          const eyeY = headWorld.y + 0.27 * headGrow
          const eyeSpan = 0.1 * headGrow
          const eyeRadius = 0.052 * headGrow
          eyeRig.position.set(faceCenterX, eyeY, headWorld.z)
          eyeRig.quaternion.identity()
          scene.add(eyeRig)

          const scleraMaterial = new T.MeshPhysicalMaterial({ color: 0xf5f0e5, roughness: 0.26, metalness: 0, clearcoat: 0.9, clearcoatRoughness: 0.15 })
          const irisMaterial = new T.MeshPhysicalMaterial({ color: 0xd2b45f, roughness: 0.18, metalness: 0, clearcoat: 1 })
          const pupilMaterial = new T.MeshBasicMaterial({ color: 0x090b0d })
          const shineMaterial = new T.MeshBasicMaterial({ color: 0xffffff })
          // 上眼睑和嘴线：白毛脸少了这两笔，五官就只剩两个圆眼睛，
          // 很容易被看成没有表情的羊毛玩偶。
          const faceLineMaterial = new T.MeshBasicMaterial({ color: 0x4a3527, transparent: true, opacity: 0.42 })
          for (const side of [-1, 1]) {
            const eyeX = faceCenterX + side * eyeSpan
            const eyeZ = surfaceZ(eyeX, eyeY, 0.085) - eyeRadius * 0.55
            const eye = new T.Group()
            eye.position.set(eyeX - eyeRig.position.x, 0, eyeZ - eyeRig.position.z)
            // 眼白压扁成杏仁形，像嵌在眼窝里，而不是贴了两个球。
            const sclera = new T.Mesh(new T.SphereGeometry(eyeRadius, 24, 20), scleraMaterial)
            sclera.scale.set(1.06, 0.9, 0.5)
            eye.add(sclera)
            // 虹膜贴在压扁的眼球表面，瞳孔再往前一点，避免虹膜把瞳孔整个盖住。
            const iris = new T.Mesh(new T.SphereGeometry(eyeRadius * 0.92, 20, 16), irisMaterial)
            iris.position.z = eyeRadius * 0.22
            iris.scale.set(1.03, 0.9, 0.4)
            eye.add(iris)
            const pupil = new T.Mesh(new T.SphereGeometry(eyeRadius * 0.55, 16, 12), pupilMaterial)
            pupil.position.z = eyeRadius * 0.45
            pupil.scale.set(0.5, 1.0, 0.4)
            eye.add(pupil)
            const shine = new T.Mesh(new T.SphereGeometry(eyeRadius * 0.08, 12, 10), shineMaterial)
            shine.position.set(eyeRadius * 0.16, eyeRadius * 0.18, eyeRadius * 0.62)
            eye.add(shine)
            // 上眼睑：贴在眼球前上缘的深色弧线，把圆眼压成猫的杏仁眼。
            const lidCurve = new T.CatmullRomCurve3([
              new T.Vector3(-eyeRadius * 0.8, eyeRadius * 0.36, eyeRadius * 0.42),
              new T.Vector3(0, eyeRadius * 0.68, eyeRadius * 0.5),
              new T.Vector3(eyeRadius * 0.8, eyeRadius * 0.36, eyeRadius * 0.42),
            ])
            eye.add(new T.Mesh(new T.TubeGeometry(lidCurve, 6, 0.0018, 4, false), faceLineMaterial))
            eyeRig.add(eye)
            eyeGroups.push(eye)
          }

          // 嘴：鼻下人中 + 两段微微下凹再上翘的嘴缝。猫脸没有这条线，
          // 就只剩一个粉色三角鼻子，辨识度会掉一半。
          const noseY = eyeY - 0.085 * headGrow
          const noseZ = surfaceZ(faceCenterX, noseY, 0.05) + 0.012
          const philtrum = new T.CatmullRomCurve3([
            new T.Vector3(faceCenterX, noseY - 0.012 * headGrow, noseZ),
            new T.Vector3(faceCenterX, noseY - 0.04 * headGrow, noseZ - 0.004),
          ])
          const philtrumMesh = new T.Mesh(new T.TubeGeometry(philtrum, 4, 0.0018, 4, false), faceLineMaterial)
          philtrumMesh.position.copy(eyeRig.position).negate()
          eyeRig.add(philtrumMesh)
          for (const side of [-1, 1]) {
            const mouthCurve = new T.CatmullRomCurve3([
              new T.Vector3(faceCenterX, noseY - 0.04 * headGrow, noseZ - 0.004),
              new T.Vector3(faceCenterX + side * 0.026 * headGrow, noseY - 0.052 * headGrow, noseZ - 0.006),
              new T.Vector3(faceCenterX + side * 0.058 * headGrow, noseY - 0.04 * headGrow, noseZ - 0.014),
            ])
            const mouth = new T.Mesh(new T.TubeGeometry(mouthCurve, 6, 0.0018, 4, false), faceLineMaterial)
            mouth.position.copy(eyeRig.position).negate()
            eyeRig.add(mouth)
          }

          // 胡须：从口鼻两侧长出来，略微下垂、向后收，比直线自然。
          const whiskerMaterial = new T.MeshBasicMaterial({ color: 0xe4e9ee, transparent: true, opacity: 0.62 })
          for (const side of [-1, 1]) {
            for (let index = 0; index < 3; index += 1) {
              const rootX = faceCenterX + side * 0.055 * headGrow
              const rootY = eyeY - 0.075 * headGrow - index * 0.018
              const rootZ = surfaceZ(rootX, rootY, 0.09) + 0.01
              const curve = new T.CatmullRomCurve3([
                new T.Vector3(rootX, rootY, rootZ),
                new T.Vector3(faceCenterX + side * 0.16 * headGrow, rootY - 0.008 + index * 0.004, rootZ - 0.01),
                new T.Vector3(faceCenterX + side * 0.3 * headGrow, rootY - 0.03 - index * 0.012, rootZ - 0.045),
              ])
              const whisker = new T.Mesh(new T.TubeGeometry(curve, 6, 0.0024, 4, false), whiskerMaterial)
              whisker.position.copy(eyeRig.position).negate()
              eyeRig.add(whisker)
            }
          }

          // 眉须：眼睛外上方两撮短须，向上后方翘，波斯猫的眉弓就靠它提神。
          for (const side of [-1, 1]) {
            for (let index = 0; index < 2; index += 1) {
              const rootX = faceCenterX + side * 0.075 * headGrow
              const rootY = eyeY + (0.04 + index * 0.012) * headGrow
              const rootZ = surfaceZ(rootX, rootY, 0.06) + 0.006
              const curve = new T.CatmullRomCurve3([
                new T.Vector3(rootX, rootY, rootZ),
                new T.Vector3(faceCenterX + side * 0.14 * headGrow, rootY + 0.03 * headGrow, rootZ + 0.01),
                new T.Vector3(faceCenterX + side * 0.21 * headGrow, rootY + 0.055 * headGrow + index * 0.01, rootZ + 0.014),
              ])
              const brow = new T.Mesh(new T.TubeGeometry(curve, 5, 0.0018, 4, false), whiskerMaterial)
              brow.position.copy(eyeRig.position).negate()
              eyeRig.add(brow)
            }
          }

          // 刚性绑定：attach 会保留世界位置，把眼睛坐标系换算到 Head 骨骼的局部空间。
          headBone.attach(eyeRig)
        }
        eyeRig.visible = SHOW_PROSTHETIC_FACE && Boolean(headBone)

        const floor = new T.Mesh(
          new T.CircleGeometry(2.4, 64),
          new T.MeshStandardMaterial({ color: 0x0b1119, roughness: 0.95 }),
        )
        floor.rotation.x = -Math.PI / 2
        scene.add(floor)

        const grid = new T.GridHelper(5, 22, 0x2b3b4f, 0x17212c)
        grid.position.y = 0.002
        const gridMaterial = grid.material as THREE.Material
        gridMaterial.transparent = true
        gridMaterial.opacity = 0.32
        scene.add(grid)

        const shadowCanvas = document.createElement('canvas')
        shadowCanvas.width = 128
        shadowCanvas.height = 128
        const shadowCtx = shadowCanvas.getContext('2d')
        if (shadowCtx) {
          const gradient = shadowCtx.createRadialGradient(64, 64, 4, 64, 64, 62)
          gradient.addColorStop(0, 'rgba(0,0,0,0.6)')
          gradient.addColorStop(0.55, 'rgba(0,0,0,0.24)')
          gradient.addColorStop(1, 'rgba(0,0,0,0)')
          shadowCtx.fillStyle = gradient
          shadowCtx.fillRect(0, 0, 128, 128)
          const shadow = new T.Mesh(
            new T.PlaneGeometry(1.8, 1.2),
            new T.MeshBasicMaterial({ map: new T.CanvasTexture(shadowCanvas), transparent: true, depthWrite: false }),
          )
          shadow.rotation.x = -Math.PI / 2
          shadow.position.y = 0.012
          scene.add(shadow)
        }

        // ---- 爱心 / Zzz ----
        const catBaseY = model.position.y
        const heartLobeGeo = new T.SphereGeometry(0.045, 12, 10)
        const heartTipGeo = new T.ConeGeometry(0.06, 0.09, 10)
        type Floater = {
          object: THREE.Object3D
          material: THREE.Material & { opacity: number }
          life: number
          vy: number
          grows: boolean
        }
        const floaters: Floater[] = []
        const spawnHeart = () => {
          const material = new T.MeshBasicMaterial({ color: 0xff7fa8, transparent: true, opacity: 0.95, depthWrite: false })
          const group = new T.Group()
          for (const side of [-1, 1]) {
            const lobe = new T.Mesh(heartLobeGeo, material)
            lobe.position.set(side * 0.034, 0.025, 0)
            group.add(lobe)
          }
          const tip = new T.Mesh(heartTipGeo, material)
          tip.rotation.x = Math.PI
          tip.position.y = -0.04
          group.add(tip)
          group.position.set((Math.random() - 0.5) * 0.5, 1.2, 0.3)
          group.scale.setScalar(0.7)
          scene.add(group)
          floaters.push({ object: group, material, life: 1, vy: 0.55 + Math.random() * 0.2, grows: true })
        }

        const zCanvas = document.createElement('canvas')
        zCanvas.width = 64
        zCanvas.height = 64
        const zCtx = zCanvas.getContext('2d')
        if (zCtx) {
          zCtx.fillStyle = '#9fe8e8'
          zCtx.font = 'bold 46px ui-monospace, monospace'
          zCtx.textAlign = 'center'
          zCtx.textBaseline = 'middle'
          zCtx.fillText('z', 32, 34)
        }
        const zTexture = new T.CanvasTexture(zCanvas)
        const spawnZzz = () => {
          const material = new T.SpriteMaterial({ map: zTexture, transparent: true, opacity: 0.8, depthWrite: false, color: 0x9fe8e8 })
          const sprite = new T.Sprite(material)
          sprite.scale.set(0.16, 0.16, 1)
          sprite.position.set(0.25 + Math.random() * 0.2, 1.25, 0.3)
          scene.add(sprite)
          floaters.push({ object: sprite, material, life: 1, vy: 0.32, grows: false })
        }

        // ---- 指针 / 拖动 ----
        let pointerX = 0
        let pointerY = 0
        let bodyYaw = 0
        let bodyYawTarget = 0
        let headYaw = 0
        let headPitch = 0
        let headRoll = 0
        let tailLag = 0
        let tailSettle = 0
        let headYawVel = 0
        let headPitchVel = 0
        let headRollVel = 0
        let lookUntil = 0
        let saccadeYaw = 0
        let saccadePitch = 0
        let saccadeHold = 0
        let nextSaccade = 2
        // 脖子比头慢半拍，形成两节转动而不是整颗头硬掰。
        let neckYawLag = 0
        let neckPitchLag = 0
        let neckRollLag = 0
        // 指针突然跳变 / 被摸时的一次性小反应，指数衰减。
        let notice = 0
        let petPulse = 0
        let tailFlick = 0
        let prevPointerX = 0
        let prevPointerY = 0
        let pointerInside = false
        let earFlickRequested = false
        // 长时间盯着指针时来一次慢眨眼。
        let gazeTime = 0
        let nextGazeBlink = 0
        let forceSlowBlink = false
        let dragging = false
        let dragStartX = 0
        let lastX = 0
        let dragStartYaw = 0
        let dragDistance = 0
        let lastInteract = performance.now()
        // 脚掌 IK：拖动开始时记录身体朝向和四只脚的落点，松手后 0.25s 内淡出。
        let legIkActive = false
        let legIkWeight = 0
        let legIkYaw = 0
        const captureLegTargets = () => {
          legIkYaw = bodyYaw
          for (const leg of legIk) {
            leg.foot.getWorldPosition(leg.target)
            leg.foot.getWorldQuaternion(leg.footQ)
          }
        }

        const onPointerDown = (event: PointerEvent) => {
          dragging = true
          lastInteract = performance.now()
          dragStartX = event.clientX
          lastX = event.clientX
          dragStartYaw = bodyYawTarget
          dragDistance = 0
          host.setPointerCapture?.(event.pointerId)
        }
        const onMove = (event: PointerEvent) => {
          const rect = host.getBoundingClientRect()
          pointerX = ((event.clientX - rect.left) / rect.width) * 2 - 1
          pointerY = ((event.clientY - rect.top) / rect.height) * 2 - 1
          const dx = pointerX - prevPointerX
          const dy = pointerY - prevPointerY
          prevPointerX = pointerX
          prevPointerY = pointerY
          pointerInside = true
          lastInteract = performance.now()
          lookUntil = performance.now() + 900
          // 光标突然大幅移动时，猫会先“注意到”：给头一点初速度、耳朵抖一下、尾尖跟一下。
          const jump = Math.hypot(dx, dy)
          if (jump > 0.22) {
            notice = Math.min(1, notice + jump * 1.2)
            headYawVel += dx * 2.6
            headPitchVel += dy * 1.8
            tailFlick = Math.min(1, tailFlick + jump)
            earFlickRequested = true
          }
          if (dragging) {
            dragDistance += Math.abs(event.clientX - lastX)
            lastX = event.clientX
            const target = dragStartYaw + (event.clientX - dragStartX) * 0.012
            bodyYawTarget = Math.max(-1.1, Math.min(1.1, target))
          }
        }
        const onPointerUp = (event: PointerEvent) => {
          if (dragging && dragDistance < 8) {
            // 连续点击时排队到这一跳结束；不会再空中重置 hop 或动画。
            requestJump()
            headPitchVel += 1.6
            // 被摸：低头靠向手、眯眼、耳朵放松、尾尖轻甩，由 petPulse 平滑衰减。
            petPulse = 1
            tailFlick = 1
            spawnHeart()
            petRef.current()
          } else if (dragging) {
            // 转完身落定时尾巴跟一下。
            tailFlick = Math.max(tailFlick, 0.55)
          }
          dragging = false
          legIkActive = false
          lastInteract = performance.now()
          host.releasePointerCapture?.(event.pointerId)
        }
        const onLeave = () => {
          if (dragging) return
          pointerX = 0
          pointerY = 0
          pointerInside = false
        }
        host.addEventListener('pointerdown', onPointerDown)
        host.addEventListener('pointermove', onMove)
        host.addEventListener('pointerup', onPointerUp)
        host.addEventListener('pointerleave', onLeave)

        const resize = () => {
          const rect = host.getBoundingClientRect()
          if (!rect.width || !rect.height) return
          renderer.setSize(rect.width, rect.height, false)
          camera.aspect = rect.width / rect.height
          camera.updateProjectionMatrix()
        }
        resize()
        const observer = new ResizeObserver(resize)
        observer.observe(host)

        const clock = new T.Clock()
        const tmpQ = new T.Quaternion()
        const parentQ = new T.Quaternion()
        const worldDeltaQ = new T.Quaternion()
        const tmpEuler = new T.Euler()
        // 腿部 IK 的临时量：每帧复用，避免在 RAF 里反复分配。
        const legIkQuat = new T.Quaternion()
        const legIkFootTarget = new T.Quaternion()
        const legIkFootQ = new T.Quaternion()
        const legIkParentQ = new T.Quaternion()
        const legIkWorldQ = new T.Quaternion()
        const legIkDeltaQ = new T.Quaternion()
        const legIkModelQ = new T.Quaternion()
        const legIkAxis = new T.Vector3(0, 1, 0)
        const legIkY = new T.Vector3(0, 1, 0)
        const legIkHip = new T.Vector3()
        const legIkHead = new T.Vector3()
        const legIkAnkle = new T.Vector3()
        const legIkTarget = new T.Vector3()
        const legIkDir = new T.Vector3()
        const legIkPole = new T.Vector3()
        const legIkKnee = new T.Vector3()
        // 只把骨头自身的 Y 轴旋到目标方向，保留原有 roll，扭转最小。
        const aimBone = (bone: THREE.Bone, target: THREE.Vector3) => {
          const parent = bone.parent
          if (!parent) return
          bone.getWorldPosition(legIkHead)
          legIkDir.subVectors(target, legIkHead)
          if (legIkDir.lengthSq() < 1e-10) return
          legIkDir.normalize()
          bone.getWorldQuaternion(legIkWorldQ)
          legIkY.set(0, 1, 0).applyQuaternion(legIkWorldQ)
          legIkDeltaQ.setFromUnitVectors(legIkY, legIkDir)
          legIkWorldQ.premultiply(legIkDeltaQ)
          parent.getWorldQuaternion(legIkParentQ).invert()
          bone.quaternion.copy(legIkParentQ.multiply(legIkWorldQ))
          bone.updateMatrixWorld(true)
        }
        let lastMood = moodRef.current
        let squash = 0
        let landSquash = 0
        let wasAirborne = false
        let hop = 1
        let zTimer = 0
        let nextBlink = 2.0 + Math.random() * 2.5
        let blinkStart = -1
        let blinkDuration = 0.26
        let blinkSlow = false
        let blinkWink = 0
        let raf = 0
        const animate = () => {
          const dt = Math.min(clock.getDelta(), 0.05)
          const elapsed = clock.getElapsedTime()
          const current = moodRef.current
          const now = performance.now()

          if (current !== lastMood) {
            if (current === 'poke') {
              if (hop > 0.999) hop = 0
              for (let index = 0; index < 3; index += 1) spawnHeart()
            } else if (current === 'purr') {
              squash = 1
              spawnHeart()
            } else if (current === 'owo') {
              if (hop > 0.999) hop = 0
            }
            lastMood = current
          }
          squash *= Math.exp(-10 * dt)
          // 跳跃 clip 期间放慢到 1.5/s（整跳 0.667s），给 0.28s 的深蹲留出可见时间。
          if (hop < 1) hop = Math.min(1, hop + dt * (jumpClipActive ? 1.5 : 2.4))
          // 只在真正触地的那一帧触发一次落地压缩；不要等 mood 切到 purr 再压。
          const airborne = hop < 0.999
          if (wasAirborne && !airborne) {
            // 跳跃 clip 已经不带落地屈腿，这里交给整体挤压做落地反馈。
            landSquash = 1
            tailSettle = 1
          }
          wasAirborne = airborne
          landSquash *= Math.exp(-dt * 12)
          // 跳跃 clip 播放时前 0.175s 留在地面完成蹲下和蹬地，然后才起跳；
          // 普通 mood hop 保持原来的即时弧线。
          const hopArc = jumpClipActive ? Math.max(0, Math.min(1, (hop - 0.42) / 0.58)) : hop
          const hopY = Math.sin(hopArc * Math.PI) * 0.12
          // 没有 clip 时的排队跳跃：等这一跳落地再起跳。
          if (jumpQueued && canStartJump()) startJump()

          // 一次性反应衰减：notice 是“注意到指针”的耳朵/尾尖反应，petPulse 是被摸后的靠头与眯眼。
          notice *= Math.exp(-dt * 3.2)
          petPulse *= Math.exp(-dt * 2.2)
          tailFlick *= Math.exp(-dt * 5.0)

          if (!dragging && now - lastInteract > 6000) bodyYawTarget *= 0.98

          const looking = now < lookUntil && current !== 'sleep'
          let yawTarget = 0
          let pitchTarget = 0
          let curiosityRoll = 0
          if (current === 'sleep') {
            pitchTarget = 0.18
          } else if (looking) {
            yawTarget = pointerX * 0.62
            pitchTarget = pointerY * 0.22
            // 好奇时头往看的方向轻歪；指针偏下时略收下巴。
            curiosityRoll = -pointerX * 0.1 - pointerY * 0.02
          } else {
            nextSaccade -= dt
            if (nextSaccade <= 0) {
              saccadeYaw = (Math.random() - 0.5) * 0.4
              saccadePitch = (Math.random() - 0.5) * 0.12
              saccadeHold = now + 500 + Math.random() * 700
              nextSaccade = 1.6 + Math.random() * 2.2
            }
            if (now > saccadeHold) {
              saccadeYaw *= 0.92
              saccadePitch *= 0.92
            }
            yawTarget = saccadeYaw
            pitchTarget = saccadePitch
            curiosityRoll = -saccadeYaw * 0.22
          }
          // 情绪基础姿态：困倦时低头、被摸时轻轻歪头；再叠一点呼吸起伏。
          pitchTarget += current === 'sleep' ? 0.1 : current === 'purr' ? 0.02 : 0
          // 被摸时头往手的一侧靠、略微低头，像把脑袋顶进手心。
          yawTarget += petPulse * pointerX * 0.1
          pitchTarget += petPulse * 0.055
          curiosityRoll += petPulse * pointerX * 0.05
          yawTarget = Math.max(-0.6, Math.min(0.6, yawTarget))
          pitchTarget = Math.max(-0.22, Math.min(0.22, pitchTarget))
          curiosityRoll = Math.max(-0.14, Math.min(0.14, curiosityRoll))

          // 光标停在猫身上一段时间后慢慢眨一次眼，是猫的“示好”信号；眨完有冷却，不会连眨。
          if (pointerInside && current !== 'sleep') {
            gazeTime += dt
            if (gazeTime > 2.2 && now > nextGazeBlink && blinkStart < 0) {
              nextBlink = 0.0001
              forceSlowBlink = true
              nextGazeBlink = now + 7000
              gazeTime = 0
            }
          } else {
            gazeTime = 0
          }

          headYawVel += (yawTarget - headYaw) * 92 * dt
          headYawVel *= Math.exp(-12.5 * dt)
          headYaw += headYawVel * dt
          headPitchVel += (pitchTarget - headPitch) * 92 * dt
          headPitchVel *= Math.exp(-12.5 * dt)
          headPitch += headPitchVel * dt
          const moodRoll = current === 'sleep' ? 0.09 : current === 'purr' ? -0.06 : 0
          const breathRoll = Math.sin(elapsed * 1.3) * 0.006
          const rollTarget = Math.max(-0.14, Math.min(0.14, moodRoll + breathRoll + squash * 0.08 + curiosityRoll))
          headRollVel += (rollTarget - headRoll) * 12 * dt
          headRollVel *= Math.exp(-10 * dt)
          headRoll += headRollVel * dt
          headPitch += Math.sin(elapsed * 1.7) * 0.003

          bodyYaw += (bodyYawTarget + headYaw * 0.18 - bodyYaw) * 0.07

          const breath = current === 'sleep' ? 0.006 : 0.01
          // 落地压缩只持续很短的一下；purr 的挤压不再作用到身体，避免落地后又被压一下。
          const stretchXZ = 1 + landSquash * 0.025
          // 呼吸/落地压缩是绕模型原点缩放；按同一比例抬高原点，爪子才始终踩在地面上。
          const breathScale = 1 + Math.sin(elapsed * 1.6) * breath - landSquash * 0.035
          // 脚掌要钉住，身体就得留一点屈膝余量：转身时轻微下蹲，角度越大蹲得越明显。
          // 只有拖动超过阈值、且不在跳跃中才接管四只脚；单击保持原来的 FK hop。
          if (dragging && !legIkActive && hop > 0.999 && dragDistance > 6) {
            legIkActive = true
            captureLegTargets()
          }
          // 起跳后快速放手，避免脚掌把 hop 按在地上；普通松手则慢一点淡出。
          const legIkWanted = legIkActive && hop > 0.999 ? 1 : 0
          legIkWeight += (legIkWanted - legIkWeight) * Math.min(1, dt * (legIkWanted ? 16 : hop < 0.999 ? 30 : 5))
          if (legIkWeight < 0.001) legIkWeight = 0
          const legIkYawDelta = bodyYaw - legIkYaw
          // 小角度时脚掌固定；大角度时脚掌按比例跟着身体转，像原地倒脚而不是滑过去。
          const legIkFollow = Math.min(1, Math.abs(legIkYawDelta) / 0.55)
          const legIkCrouch = legIkWeight * 0.06 * Math.min(1, Math.abs(legIkYawDelta) / 0.35)

          // 先把模型变换落到节点上，IK 才能拿到本帧真实的髋位置。
          model.scale.set(
            scale * stretchXZ,
            scale * breathScale,
            scale * stretchXZ,
          )
          model.position.y = catBaseY * breathScale + hopY - legIkCrouch
          model.rotation.y = baseYaw + bodyYaw
          model.rotation.z =
            headYaw * 0.03 + (current === 'purr' ? Math.sin(elapsed * 16) * 0.01 : Math.sin(elapsed * 0.8) * 0.006)

          // 跳跃必须和 hop 的升降同速；睡觉/低沉时也不要把整段跳跃放慢。
          mixer.timeScale = jumpClipActive
            ? 1
            : current === 'sleep' ? 0.35 : current === 'cry' || current === 'sad' ? 0.6 : 1
          mixer.update(dt)
          model.updateMatrixWorld(true)

          // 解析两骨 IK：脚踝目标 = 捕获落点绕模型竖轴跟一部分转身，
          // 再和当前动画脚位按权重混合；膝盖由 pole 决定朝前/朝后弯。
          if (legIkWeight > 0 && legIk.length) {
            const yawAngle = legIkYawDelta * legIkFollow
            const cosYaw = Math.cos(yawAngle)
            const sinYaw = Math.sin(yawAngle)
            legIkQuat.setFromAxisAngle(legIkAxis, yawAngle)
            model.getWorldQuaternion(legIkModelQ)
            const pivotX = model.position.x
            const pivotZ = model.position.z
            for (const leg of legIk) {
              const dx = leg.target.x - pivotX
              const dz = leg.target.z - pivotZ
              legIkTarget.set(
                pivotX + dx * cosYaw + dz * sinYaw,
                leg.target.y,
                pivotZ - dx * sinYaw + dz * cosYaw,
              )
              leg.foot.getWorldPosition(legIkAnkle)
              legIkTarget.lerpVectors(legIkAnkle, legIkTarget, legIkWeight)
              legIkFootTarget.copy(leg.footQ).premultiply(legIkQuat)
              leg.foot.getWorldQuaternion(legIkFootQ)
              legIkFootQ.slerp(legIkFootTarget, legIkWeight)

              leg.upper.getWorldPosition(legIkHip)
              legIkDir.subVectors(legIkTarget, legIkHip)
              let dist = legIkDir.length()
              if (dist < 1e-5) continue
              const l1 = leg.l1 * model.scale.y
              const l2 = leg.l2 * model.scale.y
              const maxDist = (l1 + l2) * 0.999
              const minDist = Math.abs(l1 - l2) + 0.002
              legIkDir.divideScalar(dist)
              if (dist > maxDist || dist < minDist) {
                dist = Math.max(minDist, Math.min(maxDist, dist))
                legIkTarget.copy(legIkHip).addScaledVector(legIkDir, dist)
              }
              legIkPole.copy(leg.pole).applyQuaternion(legIkModelQ)
              legIkPole.addScaledVector(legIkDir, -legIkPole.dot(legIkDir))
              if (legIkPole.lengthSq() < 1e-6) {
                legIkPole.set(0, 1, 0).addScaledVector(legIkDir, -legIkDir.y)
              }
              legIkPole.normalize()
              const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist)
              const bend = Math.sqrt(Math.max(0, l1 * l1 - along * along))
              legIkKnee.copy(legIkHip).addScaledVector(legIkDir, along).addScaledVector(legIkPole, bend)

              aimBone(leg.upper, legIkKnee)
              aimBone(leg.lower, legIkTarget)
              const footParent = leg.foot.parent
              if (footParent) {
                footParent.getWorldQuaternion(legIkParentQ).invert()
                leg.foot.quaternion.copy(legIkParentQ.multiply(legIkFootQ))
                leg.foot.updateMatrixWorld(true)
              }
            }
          }

          // 脖子先转一部分、头再补足剩余角度：头快、脖子慢半拍，转头时整段脖子跟着走，
          // 不再像只有一颗头在硬拧。每帧先回到基准朝向，跳跃/淡出期间也不会累积。
          const neckFollow = Math.min(1, dt * 11)
          neckYawLag += (headYaw - neckYawLag) * neckFollow
          neckPitchLag += (headPitch - neckPitchLag) * neckFollow
          neckRollLag += (headRoll - neckRollLag) * neckFollow
          const neckYawShare = neckYawLag * 0.34
          const neckPitchShare = neckPitchLag * 0.24
          const neckRollShare = neckRollLag * 0.3
          if (neckBone) {
            if (neckBaseQ) neckBone.quaternion.copy(neckBaseQ)
            const parent = neckBone.parent
            if (parent) {
              parent.getWorldQuaternion(parentQ).invert()
              neckBone.getWorldQuaternion(tmpQ)
              tmpEuler.set(neckPitchShare, neckYawShare, neckRollShare, 'YXZ')
              worldDeltaQ.setFromEuler(tmpEuler)
              tmpQ.premultiply(worldDeltaQ)
              neckBone.quaternion.copy(parentQ.multiply(tmpQ))
              neckBone.updateMatrixWorld(true)
            }
          }

          // 真实 Head 骨骼：在动画姿态上叠加世界空间的偏航/俯仰。
          if (headBone) {
            // 每帧先复位，避免叠加旋转越转越多（IdleCat 不一定有 Head 轨道）。
            if (headBaseQ) headBone.quaternion.copy(headBaseQ)
            const parent = headBone.parent
            if (parent) {
              parent.getWorldQuaternion(parentQ).invert()
              headBone.getWorldQuaternion(tmpQ)
              tmpEuler.set(headPitch - neckPitchShare, headYaw - neckYawShare, headRoll - neckRollShare, 'YXZ')
              worldDeltaQ.setFromEuler(tmpEuler)
              tmpQ.premultiply(worldDeltaQ)
              headBone.quaternion.copy(parentQ.multiply(tmpQ))
              headBone.updateMatrixWorld(true)
            }
          }

          // 眼睑骨眨眼：上睑完成主要闭合，下睑轻微上抬；左右眼有几十毫秒相位差。
          // 快眨 0.26s，慢眨 1.05s；睡觉/被摸时保留基础半眯，眨眼叠加在上面。
          if (blinkStart < 0) {
            nextBlink -= dt
            if (nextBlink <= 0) {
              blinkStart = elapsed
              blinkSlow = forceSlowBlink || current === 'sleep' || current === 'purr' || Math.random() < 0.16
              forceSlowBlink = false
              blinkDuration = blinkSlow ? 1.05 : 0.26
              blinkWink = Math.random() < 0.1 ? (Math.random() < 0.5 ? -1 : 1) : 0
              nextBlink = blinkSlow ? 6 + Math.random() * 6 : 2.8 + Math.random() * 3.8
            }
          }
          const smooth01 = (value: number) => {
            const t = Math.max(0, Math.min(1, value))
            return t * t * (3 - 2 * t)
          }
          const blinkForEye = (offset: number) => {
            if (blinkStart < 0) return 0
            const t = (elapsed - blinkStart - offset) / blinkDuration
            if (t <= 0 || t >= 1) return 0
            return Math.min(smooth01(t / 0.3), smooth01((1 - t) / 0.42))
          }
          // 被摸的一瞬间先眯起来，不等 React 把 mood 切到 purr。
          const baseSquint = Math.min(
            0.8,
            (current === 'sleep' ? 0.82 : current === 'purr' ? 0.26 : 0) + petPulse * 0.45,
          )
          for (let index = 0; index < 2; index += 1) {
            const side = index === 0 ? -1 : 1
            const isWinkEye = blinkWink === side
            const amount = Math.max(baseSquint, isWinkEye ? 0 : blinkForEye(index === 0 ? 0 : 0.022))
            const upper = lidUpperBones[index]
            const lower = lidLowerBones[index]
            if (upper && lidUpperBase[index]) {
              lidQuat.setFromAxisAngle(lidAxis, amount * 1.45)
              upper.quaternion.copy(lidUpperBase[index]!).multiply(lidQuat)
            }
            if (lower && lidLowerBase[index]) {
              lidQuat.setFromAxisAngle(lidAxis, -amount * 0.28)
              lower.quaternion.copy(lidLowerBase[index]!).multiply(lidQuat)
            }
          }
          if (blinkStart >= 0 && elapsed - blinkStart > blinkDuration + 0.05) blinkStart = -1

          // 耳朵：困倦时向后压，被摸时放松；每秒几次里偶尔单耳快速抖一下。
          // 指针大幅移动时优先抖朝指针那一侧的耳朵。
          if (earFlickRequested) {
            earFlickRequested = false
            if (earFlickStart < 0) {
              earFlickStart = elapsed
              earFlickSide = pointerX < 0 ? 0 : 1
              earFlickStrength = 0.1 + notice * 0.1
            }
          }
          if (earFlickStart < 0) {
            nextEarFlick -= dt
            if (nextEarFlick <= 0) {
              earFlickStart = elapsed
              earFlickSide = Math.random() < 0.5 ? 0 : 1
              earFlickStrength = 0.16 + Math.random() * 0.2
              nextEarFlick = 3.5 + Math.random() * 5
            }
          }
          let earFlick = 0
          if (earFlickStart >= 0) {
            const t = (elapsed - earFlickStart) / 0.24
            if (t >= 1) {
              earFlickStart = -1
            } else {
              earFlick = Math.sin(t * Math.PI) * earFlickStrength
            }
          }
          // 看着指针时耳朵略向前立，并跟着头往同侧转一点点。
          const earMood =
            (current === 'sleep' ? -0.2 : current === 'purr' ? 0.04 : 0)
            + (looking ? 0.035 : 0)
            + petPulse * 0.05
          const earTrack = Math.max(-0.1, Math.min(0.1, headYaw * 0.12))
          for (let index = 0; index < 2; index += 1) {
            const bone = earBones[index]
            if (!bone || !earBaseQ[index]) continue
            earQuat.setFromAxisAngle(earAxisX, earMood)
            bone.quaternion.copy(earBaseQ[index]!).multiply(earQuat)
            // 两耳的局部轴是镜像的，乘 side 才能朝同一侧转。
            const track = earTrack * (index === 0 ? 1 : -1)
            const flick = current !== 'sleep' && earFlickStart >= 0 && earFlickSide === index
              ? earFlick * (index === 0 ? 1 : -1)
              : 0
            if (track || flick) {
              earQuat.setFromAxisAngle(earAxisZ, track + flick)
              bone.quaternion.multiply(earQuat)
            }
          }

          // 胡须：随机轻抖，被摸时向前张开，困倦时下垂。
          if (whiskerPivots.length) {
            if (whiskerTwitchStart < 0) {
              nextWhisker -= dt
              if (nextWhisker <= 0) {
                whiskerTwitchStart = elapsed
                whiskerTwitchIndex = Math.floor(Math.random() * whiskerPivots.length)
                nextWhisker = 3 + Math.random() * 4
              }
            }
            let twitch = 0
            if (whiskerTwitchStart >= 0) {
              const t = (elapsed - whiskerTwitchStart) / 0.18
              if (t >= 1) {
                whiskerTwitchStart = -1
              } else {
                twitch = Math.sin(t * Math.PI) * 0.18
              }
            }
            const whiskerMood = current === 'purr' ? 0.1 : current === 'sleep' ? -0.06 : 0
            for (let index = 0; index < whiskerPivots.length; index += 1) {
              whiskerQuat.setFromAxisAngle(whiskerAxis, whiskerMood + (index === whiskerTwitchIndex ? twitch : 0))
              whiskerPivots[index].quaternion.copy(whiskerBaseQ[index]).multiply(whiskerQuat)
            }
          }

          // 尾巴：基准姿态上叠行波；根部稳、梢部延迟，再跟随身体转向和情绪。
          // 落地后短暂收敛，避免跳完还连续摆很多下。
          tailSettle *= Math.exp(-dt * 2.2)
          tailLag += (bodyYaw - tailLag) * Math.min(1, dt * 3.5)
          const tailLagDelta = bodyYaw - tailLag
          const tailSpeed = current === 'purr' ? 5.2 : current === 'sleep' ? 1.0 : 1.9
          const tailAmp =
            (current === 'purr' ? 0.2 : current === 'sleep' ? 0.05 : 0.13) * (1 - 0.7 * tailSettle)
            + petPulse * 0.03
          const tailCurl = current === 'sleep' ? 0.06 : current === 'cry' || current === 'sad' ? -0.04 : 0
          const tailLift =
            (current === 'purr' ? 0.03 : current === 'cry' || current === 'sad' ? -0.04 : 0)
            + petPulse * 0.03
          // 注意力跟着视线走：看哪边，尾巴中后段就微微偏向哪边。
          const tailAttention = Math.max(-0.12, Math.min(0.12, headYaw * 0.14))
          for (let index = 0; index < tailBones.length; index += 1) {
            const bone = tailBones[index]
            const base = tailBaseQs[index]
            if (!bone || !base) continue
            bone.quaternion.copy(base)
            const phase = elapsed * tailSpeed - index * 0.55
            const weight = 0.6 + index * 0.25
            const sway = Math.sin(phase) * tailAmp * weight + tailAttention * (index / 4)
            const lift = Math.sin(phase * 0.7 + 1.2) * tailAmp * 0.4 * weight
            // 尾尖的跟腱式甩动：中段反向、末节同向，像被注意力“拽”了一下。
            const flick = index === 3 ? -tailFlick * 0.1 : index === 4 ? tailFlick * 0.16 : tailFlick * 0.02
            tailQ.setFromAxisAngle(
              tailAxisZ,
              sway - tailLagDelta * (0.35 + index * 0.16) + tailCurl + flick,
            )
            bone.quaternion.multiply(tailQ)
            tailQ.setFromAxisAngle(tailAxisX, lift + tailLift + landSquash * 0.02)
            bone.quaternion.multiply(tailQ)
          }

          if (current === 'sleep') {
            zTimer -= dt
            if (zTimer <= 0) {
              spawnZzz()
              zTimer = 1.2
            }
          }

          for (let index = floaters.length - 1; index >= 0; index -= 1) {
            const floater = floaters[index]
            floater.life -= dt * 0.7
            floater.object.position.y += floater.vy * dt
            floater.material.opacity = Math.max(floater.life, 0) * 0.9
            if (floater.grows) floater.object.scale.setScalar(0.7 + (1 - floater.life) * 0.5)
            if (floater.life <= 0) {
              scene.remove(floater.object)
              floater.material.dispose()
              floaters.splice(index, 1)
            }
          }

          renderer.render(scene, camera)
          raf = requestAnimationFrame(animate)
        }
        animate()
        setReady(true)

        cleanup = () => {
          cancelAnimationFrame(raf)
          observer.disconnect()
          host.removeEventListener('pointerdown', onPointerDown)
          host.removeEventListener('pointermove', onMove)
          host.removeEventListener('pointerup', onPointerUp)
          host.removeEventListener('pointerleave', onLeave)
          zTexture.dispose()
          furBump.dispose()
          mixer.removeEventListener('finished', onMixerFinished)
          mixer.stopAllAction()
          scene.traverse((object) => {
            const mesh = object as THREE.Mesh
            mesh.geometry?.dispose()
            const material = mesh.material
            const list = Array.isArray(material) ? material : material ? [material] : []
            for (const item of list) {
              const standard = item as THREE.MeshStandardMaterial
              standard.map?.dispose()
              item.dispose()
            }
          })
          environmentTarget.dispose()
          environment.dispose()
          pmrem.dispose()
          renderer.dispose()
          renderer.forceContextLoss()
          renderer.domElement.remove()
        }
      } catch (error) {
        console.warn('[cabin-cat] model failed', error)
        if (alive) setFailed(true)
      }
    })()

    return () => {
      alive = false
      cleanup?.()
    }
  }, [])

  return (
    <div ref={hostRef} className="cabin-cat3d" role="img" aria-label="miso">
      {!ready && !failed && (
        <span className="cabin-cat3d-fallback is-loading">
          <span className="cabin-cat3d-spinner" aria-hidden="true" />
          {FACE} loading 3D…
        </span>
      )}
      {failed && <span className="cabin-cat3d-fallback">(=；ω；=) 3D 不可用</span>}
      {bubble && <span className="cabin-cat3d-bubble" aria-live="polite">{bubble}</span>}
      <span className="cabin-cat3d-hint">drag · click to pet</span>
    </div>
  )
}
