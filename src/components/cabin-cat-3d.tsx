import * as React from 'react'
import type * as THREE from 'three'

/**
 * 阅读小屋的 Three.js 桌宠：一只趴着的黑白猫模型。
 *
 * 模型：Dingus the cat by alwayshasbean（Poly Pizza，CC-BY）
 * https://poly.pizza/m/4dXgbKLHD9
 *
 * 使用 glTF 静态模型 + 程序化呼吸/挤压，配合环境反射、
 * 青绿轮廓光与接触阴影。固定机位；指针移动带动身体轻转，点击摸猫。
 * 加载失败时退回单行颜文字，不影响 TUI。
 */

const FACE = '(=^･ω･^=)'
const MODEL_URL = '/models/cabin-cat2.glb'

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
        renderer.toneMappingExposure = 1.18
        host.appendChild(renderer.domElement)

        const scene = new T.Scene()
        const camera = new T.PerspectiveCamera(30, 1, 0.1, 30)
        camera.position.set(0, 0.95, 3.5)
        camera.lookAt(0, 0.5, 0)

        const pmrem = new T.PMREMGenerator(renderer)
        const environment = new RoomEnvironment()
        const environmentTarget = pmrem.fromScene(environment, 0.04)
        scene.environment = environmentTarget.texture
        scene.environmentIntensity = 0.4

        scene.add(new T.HemisphereLight(0x9fd8ff, 0x05070a, 0.7))
        const key = new T.DirectionalLight(0xffe6c8, 2.7)
        key.position.set(1.8, 3.6, 3.2)
        scene.add(key)
        const fill = new T.DirectionalLight(0xaec6de, 1)
        fill.position.set(-2.2, 2.2, 3)
        scene.add(fill)
        const rim = new T.PointLight(0x56d4dd, 5, 9)
        rim.position.set(-2.2, 2.6, -2)
        scene.add(rim)
        const rimRight = new T.PointLight(0x7fd0ff, 3, 8)
        rimRight.position.set(2.2, 2, -1.8)
        scene.add(rimRight)
        const glow = new T.PointLight(0xff7fb8, 1.2, 9)
        glow.position.set(-1.6, 0.8, -2.6)
        scene.add(glow)

        const loader = new GLTFLoader()
        const gltf = await loader.loadAsync(MODEL_URL)
        if (!alive) return
        const model = gltf.scene

        // 归一化尺寸并让脚底贴地。
        const box = new T.Box3().setFromObject(model)
        const size = box.getSize(new T.Vector3())
        const scale = 1.85 / Math.max(size.x, size.z, 0.0001)
        model.scale.setScalar(scale)
        box.setFromObject(model)
        model.position.set(
          -(box.min.x + box.max.x) / 2,
          -box.min.y,
          -(box.min.z + box.max.z) / 2,
        )
        scene.add(model)

        model.traverse((object) => {
          const mesh = object as THREE.Mesh
          if (!mesh.isMesh) return
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
          for (const material of materials) {
            const standard = material as THREE.MeshStandardMaterial
            if ('roughness' in standard) standard.roughness = Math.max(standard.roughness ?? 0.8, 0.82)
            if ('metalness' in standard) standard.metalness = 0
            standard.envMapIntensity = 0.7
          }
        })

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

        // 接触阴影：让猫稳稳趴在终端地面上。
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
            new T.PlaneGeometry(2, 1.2),
            new T.MeshBasicMaterial({ map: new T.CanvasTexture(shadowCanvas), transparent: true, depthWrite: false }),
          )
          shadow.rotation.x = -Math.PI / 2
          shadow.position.y = 0.012
          scene.add(shadow)
        }

        // ---- 互动：拖动转圈、点击摸猫、爱心与 Zzz ----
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
          group.position.set((Math.random() - 0.5) * 0.5, 0.85, 0.3)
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
          sprite.position.set(0.18 + Math.random() * 0.2, 0.8, 0.3)
          scene.add(sprite)
          floaters.push({ object: sprite, material, life: 1, vy: 0.32, grows: false })
        }

        let pointerX = 0
        let pointerY = 0
        let yaw = 0
        let yawTarget = 0
        let idleYaw = 0
        let nextLook = 3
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
          dragStartYaw = yawTarget
          dragDistance = 0
          idleYaw = 0
          host.setPointerCapture?.(event.pointerId)
        }
        const onMove = (event: PointerEvent) => {
          const rect = host.getBoundingClientRect()
          pointerX = ((event.clientX - rect.left) / rect.width) * 2 - 1
          pointerY = ((event.clientY - rect.top) / rect.height) * 2 - 1
          lastInteract = performance.now()
          if (dragging) {
            dragDistance += Math.abs(event.clientX - lastX)
            lastX = event.clientX
            const target = dragStartYaw + (event.clientX - dragStartX) * 0.012
            yawTarget = Math.max(-1.1, Math.min(1.1, target))
            idleYaw = 0
          }
        }
        const onPointerUp = (event: PointerEvent) => {
          if (dragging && dragDistance < 8) {
            hop = 0
            spawnHeart()
            petRef.current()
          }
          dragging = false
          lastInteract = performance.now()
          host.releasePointerCapture?.(event.pointerId)
          nextLook = 4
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
        let lastMood = moodRef.current
        let squash = 0
        let hop = 1
        let zTimer = 0
        let raf = 0
        const animate = () => {
          const dt = Math.min(clock.getDelta(), 0.05)
          const elapsed = clock.getElapsedTime()
          const current = moodRef.current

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
          const hopY = Math.sin(hop * Math.PI) * 0.13

          // 空闲时偶尔左右张望；拖动后暂停一会儿，随后慢慢转回正面。
          if (!dragging) {
            if (performance.now() - lastInteract > 6000) yawTarget *= 0.98
            nextLook -= dt
            if (nextLook <= 0) {
              idleYaw = (Math.random() - 0.5) * 0.9
              nextLook = 4 + Math.random() * 3
            }
            idleYaw *= 0.985
          }
          const lookTarget = Math.max(-1.2, Math.min(1.2, yawTarget + idleYaw + pointerX * 0.14))
          yaw += (lookTarget - yaw) * 0.08

          const breath = current === 'sleep' ? 0.008 : 0.012
          model.scale.set(
            scale * (1 + squash * 0.05),
            scale * (1 + Math.sin(elapsed * 1.6) * breath - squash * 0.07),
            scale * (1 + squash * 0.05),
          )
          model.position.y = catBaseY + hopY - (current === 'sleep' ? 0.02 : 0)
          model.rotation.y = yaw
          model.rotation.x = -pointerY * 0.04 + (current === 'sleep' ? 0.04 : 0)
          model.rotation.z = current === 'purr' ? Math.sin(elapsed * 16) * 0.012 : Math.sin(elapsed * 0.8) * 0.008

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
      {!ready && <span className="cabin-cat3d-fallback">{FACE}</span>}
      {failed && <span className="cabin-cat3d-fallback">(=；ω；=)</span>}
      {bubble && <span className="cabin-cat3d-bubble" aria-live="polite">{bubble}</span>}
      <span className="cabin-cat3d-hint">drag · click to pet</span>
    </div>
  )
}
