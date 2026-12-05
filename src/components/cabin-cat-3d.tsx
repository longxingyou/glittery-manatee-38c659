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
// WIP 的 cabin-cat4.glb 有 56 MiB，超过 Cloudflare 单资源 25 MiB 上限，
// 已通过 public/.assetsignore 排除上传；压缩到 25 MiB 以下后改回 cat4 即可。
const MODEL_URL = '/models/cabin-cat2.glb'
type ThreeModule = typeof import('three')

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
      // 彩色区域（粉鼻、耳内、眼睛）只轻微提亮。
      data[index] = Math.min(255, r * 1.05)
      data[index + 1] = Math.min(255, g * 1.03)
      data[index + 2] = Math.min(255, b * 1.03)
    } else {
      // 原始贴图的脸部 UV 落在深灰底色上，直接提亮会留下脏斑。
      // 这里把灰色区域压平成奶油白，只留一点低频起伏和颗粒。
      const mottle = Math.sin(x * 0.035) * Math.cos(y * 0.03) * 2
      const grain = (Math.random() - 0.5) * 3
      data[index] = Math.min(255, Math.max(0, 246 + mottle + grain))
      data[index + 1] = Math.min(255, Math.max(0, 239 + mottle + grain))
      data[index + 2] = Math.min(255, Math.max(0, 227 + mottle + grain))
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
        camera.position.set(0, 1.2, 3.35)
        camera.lookAt(0, 0.95, 0)

        const pmrem = new T.PMREMGenerator(renderer)
        const environment = new RoomEnvironment()
        const environmentTarget = pmrem.fromScene(environment, 0.04)
        scene.environment = environmentTarget.texture
        scene.environmentIntensity = 0.4

        scene.add(new T.HemisphereLight(0x9fd8ff, 0x4a4238, 0.85))
        const key = new T.DirectionalLight(0xffe6c8, 2.2)
        key.position.set(1.8, 3.6, 3.2)
        scene.add(key)
        const fill = new T.DirectionalLight(0xaec6de, 0.75)
        fill.position.set(-2.2, 2.2, 3)
        scene.add(fill)
        // 地面方向的补光：猫腿朝下、朝侧的面在只靠顶光时会发灰，
        // 像脏斑一样一块块跳出来；这里把下半身整体提亮。
        const lowFill = new T.DirectionalLight(0xffe7cf, 0.5)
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
        const gltf = await loader.loadAsync(MODEL_URL)
        if (!alive) return
        const model = gltf.scene

        const box = new T.Box3().setFromObject(model)
        const size = box.getSize(new T.Vector3())
        const scale = 1.8 / Math.max(size.y, 0.0001)
        console.log('[cat-debug] bbox', size.x.toFixed(3), size.y.toFixed(3), size.z.toFixed(3), 'scale', scale.toFixed(5), 'boxmin', box.min.y.toFixed(3))
        model.scale.setScalar(scale)
        box.setFromObject(model)
        console.log('[cat-debug] after scale', box.min.y.toFixed(3), box.max.y.toFixed(3))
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
        const hairMesh = model.getObjectByName('CatHair') as THREE.SkinnedMesh | undefined
        // 模型在 Blender 里已经捏好脸，这里只重新贴地。
        model.updateMatrixWorld(true)
        const shapedBox = new T.Box3().setFromObject(model)
        model.position.y -= shapedBox.min.y
        model.updateMatrixWorld(true)

        model.traverse((object) => {
          const mesh = object as THREE.Mesh
          if (!mesh.isMesh || mesh.name === 'CatHair') return
          mesh.geometry?.computeVertexNormals()
          if (mesh.geometry) smoothNormals(mesh.geometry)
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
          for (const material of materials) {
            const standard = material as THREE.MeshStandardMaterial
            standard.color.setRGB(1, 0.99, 0.97)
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
            physical.color.setRGB(0.98, 0.945, 0.875)
            physical.envMapIntensity = 0.5
            physical.roughness = 0.72
            // 毛卡是大片朝外的薄面，高 sheen / 镜面会把整束毛刷成一块白，
            // 这里压低 specular 和 sheen，让明暗主要来自顶点色和纹理。
            physical.sheen = 0.3
            physical.sheenRoughness = 0.75
            physical.specularIntensity = 0.45
            physical.clearcoat = 0
            // 毛发卡片：开深度写入 + 轻微 alpha 裁切。整块毛是一个网格，
            // 半透明且不写深度时，腿背面的深色毛会透到正面，形成灰白花斑。
            physical.transparent = true
            physical.depthWrite = true
            physical.alphaTest = 0.22
            // 毛尖原本半透明，叠在深色背景上会透出蓝边；这里整体抬高一点不透明度。
            physical.onBeforeCompile = (shader) => {
              shader.fragmentShader = shader.fragmentShader.replace(
                '#include <map_fragment>',
                '#include <map_fragment>\ndiffuseColor.a = clamp(diffuseColor.a * 1.05, 0.0, 1.0);',
              )
            }
            physical.customProgramCacheKey = () => 'cat-fur-alpha-boost'
            physical.needsUpdate = true
          }
          hairMesh.frustumCulled = false
        }
        // 旧模型没有毛发网格时，用壳层毛发兜底。
        if (!hairMesh) addFurShells(T, model)

        const mixer = new T.AnimationMixer(model)
        const idleClip = gltf.animations.find((clip) => /idle/i.test(clip.name))
        if (idleClip) mixer.clipAction(idleClip).play()
        mixer.update(0)
        model.updateMatrixWorld(true)

        const headBone = model.getObjectByName('Head') as THREE.Bone | undefined
        const headBaseQ = headBone ? headBone.quaternion.clone() : null
        const tailBone = (model.getObjectByName('tail1') ?? model.getObjectByName('tail')) as THREE.Bone | undefined
        const tailBaseQ = tailBone ? tailBone.quaternion.clone() : null

        // 眼睛/胡须：先在世界坐标里按真实的头部表面定位，再刚性挂到 Head 骨骼上。
        // 这样 Idle 动画、扭头、身体朝向都会带着五官一起走，不会在旋转时漂到脸外。
        const eyeRig = new T.Group()
        const eyeGroups: THREE.Group[] = []
        if (headBone) {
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

          const headGrow = 1.08
          const eyeY = headWorld.y + 0.25 * headGrow
          const eyeSpan = 0.084 * headGrow
          const eyeRadius = 0.044 * headGrow
          eyeRig.position.set(faceCenterX, eyeY, headWorld.z)
          eyeRig.quaternion.identity()
          scene.add(eyeRig)

          const scleraMaterial = new T.MeshPhysicalMaterial({ color: 0xf5f0e5, roughness: 0.26, metalness: 0, clearcoat: 0.9, clearcoatRoughness: 0.15 })
          const irisMaterial = new T.MeshPhysicalMaterial({ color: 0xd2b45f, roughness: 0.18, metalness: 0, clearcoat: 1 })
          const pupilMaterial = new T.MeshBasicMaterial({ color: 0x090b0d })
          const shineMaterial = new T.MeshBasicMaterial({ color: 0xffffff })
          for (const side of [-1, 1]) {
            const eyeX = faceCenterX + side * eyeSpan
            const eyeZ = surfaceZ(eyeX, eyeY, 0.07) - 0.006
            const eye = new T.Group()
            eye.position.set(eyeX - eyeRig.position.x, 0, eyeZ - eyeRig.position.z)
            // 眼白压扁成杏仁形，像嵌在眼窝里，而不是贴了两个球。
            const sclera = new T.Mesh(new T.SphereGeometry(eyeRadius, 24, 20), scleraMaterial)
            sclera.scale.set(1.02, 0.84, 0.68)
            eye.add(sclera)
            const iris = new T.Mesh(new T.SphereGeometry(eyeRadius * 0.76, 20, 16), irisMaterial)
            iris.position.z = eyeRadius * 0.3
            iris.scale.z = 0.65
            eye.add(iris)
            const pupil = new T.Mesh(new T.SphereGeometry(eyeRadius * 0.4, 16, 12), pupilMaterial)
            pupil.position.z = eyeRadius * 0.44
            pupil.scale.set(0.5, 1.18, 0.5)
            eye.add(pupil)
            const shine = new T.Mesh(new T.SphereGeometry(eyeRadius * 0.1, 12, 10), shineMaterial)
            shine.position.set(eyeRadius * 0.18, eyeRadius * 0.22, eyeRadius * 0.58)
            eye.add(shine)
            eyeRig.add(eye)
            eyeGroups.push(eye)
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

          // 刚性绑定：attach 会保留世界位置，把眼睛坐标系换算到 Head 骨骼的局部空间。
          headBone.attach(eyeRig)
        }
        eyeRig.visible = Boolean(headBone)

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
        let headYawVel = 0
        let headPitchVel = 0
        let lookUntil = 0
        let saccadeYaw = 0
        let saccadePitch = 0
        let saccadeHold = 0
        let nextSaccade = 2
        let dragging = false
        let dragStartX = 0
        let lastX = 0
        let dragStartYaw = 0
        let dragDistance = 0
        let lastInteract = performance.now()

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
          lastInteract = performance.now()
          lookUntil = performance.now() + 900
          if (dragging) {
            dragDistance += Math.abs(event.clientX - lastX)
            lastX = event.clientX
            const target = dragStartYaw + (event.clientX - dragStartX) * 0.012
            bodyYawTarget = Math.max(-1.1, Math.min(1.1, target))
          }
        }
        const onPointerUp = (event: PointerEvent) => {
          if (dragging && dragDistance < 8) {
            hop = 0
            headPitchVel += 1.6
            spawnHeart()
            petRef.current()
          }
          dragging = false
          lastInteract = performance.now()
          host.releasePointerCapture?.(event.pointerId)
        }
        const onLeave = () => {
          if (dragging) return
          pointerX = 0
          pointerY = 0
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
        let lastMood = moodRef.current
        let squash = 0
        let hop = 1
        let zTimer = 0
        let nextBlink = 2.4 + Math.random() * 3
        let blinkPhase = -1
        let raf = 0
        const animate = () => {
          const dt = Math.min(clock.getDelta(), 0.05)
          const elapsed = clock.getElapsedTime()
          const current = moodRef.current
          const now = performance.now()

          if (current !== lastMood) {
            if (current === 'poke') {
              hop = 0
              for (let index = 0; index < 3; index += 1) spawnHeart()
            } else if (current === 'purr') {
              squash = 1
              spawnHeart()
            } else if (current === 'owo') {
              hop = 0
            }
            lastMood = current
          }
          squash *= 0.9
          if (hop < 1) hop = Math.min(1, hop + dt * 2.4)
          const hopY = Math.sin(hop * Math.PI) * 0.12

          if (!dragging && now - lastInteract > 6000) bodyYawTarget *= 0.98

          let yawTarget = 0
          let pitchTarget = 0
          if (current === 'sleep') {
            pitchTarget = 0.18
          } else if (now < lookUntil) {
            yawTarget = pointerX * 0.55
            pitchTarget = pointerY * 0.2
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
          }
          yawTarget = Math.max(-0.6, Math.min(0.6, yawTarget))
          pitchTarget = Math.max(-0.22, Math.min(0.22, pitchTarget))

          headYawVel += (yawTarget - headYaw) * 80 * dt
          headYawVel *= Math.exp(-13 * dt)
          headYaw += headYawVel * dt
          headPitchVel += (pitchTarget - headPitch) * 80 * dt
          headPitchVel *= Math.exp(-13 * dt)
          headPitch += headPitchVel * dt

          bodyYaw += (bodyYawTarget + headYaw * 0.18 - bodyYaw) * 0.07

          mixer.timeScale = current === 'sleep' ? 0.35 : current === 'cry' || current === 'sad' ? 0.6 : 1
          mixer.update(dt)
          model.updateMatrixWorld(true)

          // 真实 Head 骨骼：在动画姿态上叠加世界空间的偏航/俯仰。
          if (headBone) {
            // 每帧先复位，避免叠加旋转越转越多（IdleCat 不一定有 Head 轨道）。
            if (headBaseQ) headBone.quaternion.copy(headBaseQ)
            const parent = headBone.parent
            if (parent) {
              parent.getWorldQuaternion(parentQ).invert()
              headBone.getWorldQuaternion(tmpQ)
              tmpEuler.set(headPitch, headYaw, 0, 'YXZ')
              worldDeltaQ.setFromEuler(tmpEuler)
              tmpQ.premultiply(worldDeltaQ)
              headBone.quaternion.copy(parentQ.multiply(tmpQ))
              headBone.updateMatrixWorld(true)
            }
          }

          // 眨眼：随机间隔压扁眼球，睡觉时保持闭眼。
          nextBlink -= dt
          if (blinkPhase < 0 && nextBlink <= 0) {
            blinkPhase = 0
            nextBlink = 2.8 + Math.random() * 3.6
          }
          if (current === 'sleep') {
            for (const eye of eyeGroups) eye.scale.y = 0.08
          } else if (blinkPhase >= 0) {
            blinkPhase += dt
            const phase = blinkPhase / 0.16
            const open = phase < 0.45 ? 1 - phase / 0.45 : Math.min(1, (phase - 0.45) / 0.35)
            const lid = 0.08 + 0.92 * Math.max(0, Math.min(1, open))
            for (const eye of eyeGroups) eye.scale.y = lid
            if (phase >= 1) {
              blinkPhase = -1
              for (const eye of eyeGroups) eye.scale.y = 1
            }
          } else {
            for (const eye of eyeGroups) eye.scale.y += (1 - eye.scale.y) * Math.min(1, dt * 12)
          }

          if (tailBone && tailBaseQ) {
            // 从基准姿态偏移，避免每帧累加把尾巴拧成麻花。
            tailBone.quaternion.copy(tailBaseQ)
            if (current === 'purr') tailBone.rotateZ(Math.sin(elapsed * 6) * 0.12)
          }

          const breath = current === 'sleep' ? 0.006 : 0.01
          const stretchXZ = 1 + squash * 0.04
          model.scale.set(
            scale * stretchXZ,
            scale * (1 + Math.sin(elapsed * 1.6) * breath - squash * 0.05),
            scale * stretchXZ,
          )
          model.position.y = catBaseY + hopY - (current === 'sleep' ? 0.02 : 0)
          model.rotation.y = baseYaw + bodyYaw
          model.rotation.z =
            headYaw * 0.03 + (current === 'purr' ? Math.sin(elapsed * 16) * 0.01 : Math.sin(elapsed * 0.8) * 0.006)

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
