import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { TerrainParcel, TerrainSurface } from '../terrain/terrainData'

/** 生产空间视图使用中性地形底，不读取原型样例底图。 */
const WORLD_H = 100
const WORLD_W = 100
const SEGMENTS = 80
/** 未渲染态线框山体分段（低分段轮廓） */
const WIRE_SEGMENTS = 28
/** DEM 高程归一化后的显示夸张系数，保留真实高程相对起伏。 */
const TERRAIN_EXAG = 18
/** 小班描边抬升，防 z-fighting */
const LINE_LIFT = 0.35
/** 小班红框生长动画时长（从地面升起 + 发光，只播一次） */
const GROW_MS = 1500

const COLOR_NORMAL = '#ff5a4d'
const COLOR_HOVER = '#ff8a76'
const COLOR_SELECTED = '#ffd54d'
const COLOR_WIRE = '#3a5f4e'
const COLOR_GRID = '#1d3a2e'

export interface TerrainSceneProps {
  selectedId: number | null
  onSelect?: (id: number) => void
  /** 服务端返回的真实小班几何，页面只负责把它映射到场景。 */
  terrainParcels?: TerrainParcel[]
  /** 服务端 DEM 裁切后的高程网格，用于真实地形起伏。 */
  terrainSurface?: TerrainSurface
  /** 有值时相机飞到该小班上方俯视 */
  focusId?: number | null
  /** 递增触发重复 focus 同一小班 */
  focusTick?: number
  className?: string
  /** 未渲染态（S0/S1）：深色底 + 透视网格地面 + 低分段线框山体，无纹理地形与小班 */
  unrendered?: boolean
  /** 首次进入渲染态时播放小班红框生长动画（从地面升起 + 发光，~1.5s 缓动，只播一次） */
  growParcels?: boolean
  onGrowDone?: () => void
}

interface ParcelVisual {
  data: TerrainParcel
  centroid: THREE.Vector3
  fill: THREE.Mesh
  core: THREE.Line
  glow: THREE.Line
  label: THREE.Sprite
  /** 生长动画：各顶点最终世界高度（动画中从地面 y≈0 升起） */
  finalY: Float32Array
}

function flatSurface() {
  return () => 0
}

function surfaceSampler(surface?: TerrainSurface) {
  if (!surface || surface.status !== 'READY' || surface.width < 2 || surface.height < 2 || surface.values.length < surface.width * surface.height) return flatSurface()
  const span = Math.max(0.001, surface.max - surface.min)
  return (u: number, v: number) => {
    const x = Math.max(0, Math.min(surface.width - 1, u * (surface.width - 1)))
    const y = Math.max(0, Math.min(surface.height - 1, v * (surface.height - 1)))
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    const x1 = Math.min(surface.width - 1, x0 + 1)
    const y1 = Math.min(surface.height - 1, y0 + 1)
    const tx = x - x0
    const ty = y - y0
    const value = (row: number, column: number) => surface.values[row * surface.width + column] ?? surface.min
    const top = value(y0, x0) * (1 - tx) + value(y0, x1) * tx
    const bottom = value(y1, x0) * (1 - tx) + value(y1, x1) * tx
    return Math.max(0, Math.min(1, ((top * (1 - ty) + bottom * ty) - surface.min) / span))
  }
}

function pointInPolygon(u: number, v: number, poly: [number, number][]) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0]
    const yi = poly[i][1]
    const xj = poly[j][0]
    const yj = poly[j][1]
    if (yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) {
      inside = !inside
    }
  }
  return inside
}

function makeLabelSprite(text: string) {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 128
  const ctx = c.getContext('2d')!
  ctx.beginPath()
  ctx.arc(64, 64, 46, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(10,18,24,0.78)'
  ctx.fill()
  ctx.lineWidth = 6
  ctx.strokeStyle = COLOR_NORMAL
  ctx.stroke()
  ctx.fillStyle = '#ffffff'
  ctx.font = `bold ${text.length > 4 ? 32 : text.length > 2 ? 42 : 56}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, 64, 68)
  const tex = new THREE.CanvasTexture(c)
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true })
  const sprite = new THREE.Sprite(mat)
  sprite.scale.set(4.4, 4.4, 1)
  return sprite
}

export function TerrainScene({
  selectedId,
  onSelect,
  terrainParcels = [],
  terrainSurface,
  focusId,
  focusTick,
  className,
  unrendered = false,
  growParcels = false,
  onGrowDone,
}: TerrainSceneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const stateRef = useRef<{
    hover: number | null
    selected: number | null
    visuals: ParcelVisual[]
    refresh: () => void
    focusOn: (id: number) => void
    ready: boolean
  }>({
    hover: null,
    selected: selectedId,
    visuals: [],
    refresh: () => {},
    focusOn: () => {},
    ready: false,
  })
  const pendingFocusRef = useRef<number | null>(null)
  const unrenderedRef = useRef(unrendered || terrainParcels.length === 0)
  const growRef = useRef(growParcels)
  const onGrowDoneRef = useRef(onGrowDone)
  const applyModeRef = useRef<((u: boolean) => void) | null>(null)
  const onSelectRef = useRef(onSelect)
  useEffect(() => {
    onSelectRef.current = onSelect
  }, [onSelect])
  useEffect(() => {
    onGrowDoneRef.current = onGrowDone
  }, [onGrowDone])
  useEffect(() => {
    growRef.current = growParcels
  }, [growParcels])
  useEffect(() => {
    const nextUnrendered = unrendered || terrainParcels.length === 0
    unrenderedRef.current = nextUnrendered
    applyModeRef.current?.(nextUnrendered)
  }, [terrainParcels.length, unrendered])

  // 挂载：建场景（一次性）
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let disposed = false
    let raf = 0

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#0a1218')
    scene.fog = new THREE.Fog('#0a1218', WORLD_H * 1.1, WORLD_H * 2.8)

    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000)
    camera.position.set(0, WORLD_H * 0.72, WORLD_H * 0.92)

    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.domElement.style.display = 'block'
    container.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.maxPolarAngle = Math.PI / 2 - 0.18
    controls.minDistance = WORLD_H * 0.25
    controls.maxDistance = WORLD_H * 2.2
    controls.autoRotate = true
    controls.autoRotateSpeed = 0.5
    controls.target.set(0, 0, 0)

    scene.add(new THREE.AmbientLight('#bcd3e8', 0.6))
    const dir = new THREE.DirectionalLight('#fff2d9', 1.5)
    dir.position.set(WORLD_H * 0.6, WORLD_H * 0.9, WORLD_H * 0.35)
    scene.add(dir)
    scene.add(new THREE.HemisphereLight('#3a5a78', '#16211a', 0.5))

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let terrainMesh: THREE.Mesh | null = null
    let parcelData: TerrainParcel[] = []
    let contentGroup: THREE.Group | null = null
    let currentMode: 'none' | 'unrendered' | 'rendered' = 'none'
    let growth: { start: number } | null = null
    let focusAnim: {
      t: number
      fromPos: THREE.Vector3
      toPos: THREE.Vector3
      fromTarget: THREE.Vector3
      toTarget: THREE.Vector3
    } | null = null

    const S = stateRef.current

    const setVisualY = (v: ParcelVisual, k: number) => {
      const attr = v.core.geometry.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < v.finalY.length; i++) {
        attr.setY(i, v.finalY[i] * k)
      }
      attr.needsUpdate = true
    }

    const disposeContent = () => {
      if (!contentGroup) return
      contentGroup.traverse((obj) => {
        const anyObj = obj as THREE.Mesh
        if (anyObj.geometry) anyObj.geometry.dispose()
        const mat = anyObj.material as THREE.Material | THREE.Material[] | undefined
        const materials = Array.isArray(mat) ? mat : mat ? [mat] : []
        materials.forEach((material) => {
          if (material instanceof THREE.SpriteMaterial) material.map?.dispose()
          material.dispose()
        })
      })
      scene.remove(contentGroup)
      contentGroup = null
      terrainMesh = null
      S.visuals = []
      S.ready = false
    }

    /** 未渲染态：透视网格地面 + 低分段线框山体轮廓（S0/S1） */
    const buildUnrendered = (sample: (u: number, v: number) => number) => {
      disposeContent()
      growth = null
      const group = new THREE.Group()

      const grid = new THREE.GridHelper(WORLD_H * 2.6, 42, COLOR_GRID, COLOR_GRID)
      const gridMat = grid.material as THREE.Material
      gridMat.transparent = true
      gridMat.opacity = 0.5
      group.add(grid)

      const geo = new THREE.PlaneGeometry(WORLD_W, WORLD_H, WIRE_SEGMENTS, WIRE_SEGMENTS)
      geo.rotateX(-Math.PI / 2)
      const pos = geo.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < pos.count; i++) {
        const u = pos.getX(i) / WORLD_W + 0.5
        const v = pos.getZ(i) / WORLD_H + 0.5
        pos.setY(i, sample(u, v))
      }
      const wire = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({
          color: COLOR_WIRE,
          wireframe: true,
          transparent: true,
          opacity: 0.45,
        }),
      )
      group.add(wire)

      scene.add(group)
      contentGroup = group
      currentMode = 'unrendered'
    }

    /** 渲染态：中性地形底 + 服务端小班红框（playGrowth 时播生长动画） */
    const buildRendered = (
      sample: (u: number, v: number) => number,
      parcels: TerrainParcel[],
      playGrowth: boolean,
    ) => {
      disposeContent()
      const group = new THREE.Group()

      const geo = new THREE.PlaneGeometry(WORLD_W, WORLD_H, SEGMENTS, SEGMENTS)
      geo.rotateX(-Math.PI / 2)
      const pos = geo.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < pos.count; i++) {
        const u = pos.getX(i) / WORLD_W + 0.5
        const v = pos.getZ(i) / WORLD_H + 0.5
        pos.setY(i, sample(u, v))
      }
      geo.computeVertexNormals()
      const mat = new THREE.MeshStandardMaterial({
        color: '#182a22',
        roughness: 0.95,
        metalness: 0.05,
        transparent: playGrowth,
        opacity: playGrowth ? 0 : 1,
      })
      terrainMesh = new THREE.Mesh(geo, mat)
      group.add(terrainMesh)

      for (const p of parcels) {
        const shape = new THREE.Shape()
        p.polygon.forEach(([u, v], index) => {
          const x = (u - 0.5) * WORLD_W
          const z = (v - 0.5) * WORLD_H
          if (index === 0) shape.moveTo(x, -z)
          else shape.lineTo(x, -z)
        })
        shape.closePath()
        const fillGeo = new THREE.ShapeGeometry(shape)
        fillGeo.rotateX(-Math.PI / 2)
        const fill = new THREE.Mesh(fillGeo, new THREE.MeshBasicMaterial({
          color: '#3d8664',
          transparent: true,
          opacity: playGrowth ? 0 : 0.38,
          depthWrite: false,
          side: THREE.DoubleSide,
        }))
        fill.position.y = 0.17
        group.add(fill)
        const pts: THREE.Vector3[] = p.polygon.map(([u, v]) => {
          const x = (u - 0.5) * WORLD_W
          const z = (v - 0.5) * WORLD_H
          return new THREE.Vector3(x, sample(u, v) + LINE_LIFT, z)
        })
        if (pts.length > 0) pts.push(pts[0].clone())
        const lineGeo = new THREE.BufferGeometry().setFromPoints(pts)
        const finalY = new Float32Array(pts.map((pt) => pt.y))
        const glow = new THREE.Line(
          lineGeo,
          new THREE.LineBasicMaterial({
            color: COLOR_NORMAL,
            transparent: true,
            opacity: 0.32,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        )
        const core = new THREE.Line(
          lineGeo,
          new THREE.LineBasicMaterial({
            color: COLOR_NORMAL,
            transparent: true,
            opacity: 0.95,
          }),
        )
        core.position.y = 0.1
        glow.position.y = 0.02
        group.add(glow)
        group.add(core)

        let cu = 0
        let cv = 0
        for (const [u, v] of p.polygon) {
          cu += u
          cv += v
        }
        cu /= p.polygon.length
        cv /= p.polygon.length
        const centroid = new THREE.Vector3(
          (cu - 0.5) * WORLD_W,
          sample(cu, cv) + 3.4,
          (cv - 0.5) * WORLD_H,
        )
        const label = makeLabelSprite(p.plotId || String(p.id))
        label.position.copy(centroid)
        group.add(label)

        S.visuals.push({ data: p, centroid, fill, core, glow, label, finalY })
      }
      scene.add(group)
      contentGroup = group
      currentMode = 'rendered'

      S.ready = true
      S.refresh()
      if (pendingFocusRef.current != null) {
        S.focusOn(pendingFocusRef.current)
        pendingFocusRef.current = null
      }

      if (playGrowth) {
        // 生长动画起始：小班红框贴地（y≈0）、标签隐去，随地形淡入逐帧升起
        growth = { start: performance.now() }
        for (const v of S.visuals) {
          setVisualY(v, 0)
          ;(v.label.material as THREE.SpriteMaterial).opacity = 0
        }
      }
    }

    S.refresh = () => {
      for (const v of S.visuals) {
        const isSel = v.data.id === S.selected
        const isHover = v.data.id === S.hover
        const coreColor = isSel ? COLOR_SELECTED : isHover ? COLOR_HOVER : COLOR_NORMAL
        ;(v.core.material as THREE.LineBasicMaterial).color.set(coreColor)
        const fillMat = v.fill.material as THREE.MeshBasicMaterial
        fillMat.color.set(isSel ? '#d6a72d' : isHover ? '#4fbd8e' : '#3d8664')
        if (!growth) fillMat.opacity = isSel ? 0.64 : isHover ? 0.52 : 0.38
        if (!growth) {
          ;(v.glow.material as THREE.LineBasicMaterial).opacity = isSel
            ? 0.75
            : isHover
              ? 0.6
              : 0.32
        }
        const s = isSel || isHover ? 5.4 : 4.4
        v.label.scale.set(s, s, 1)
      }
    }

    S.focusOn = (id: number) => {
      const v = S.visuals.find((x) => x.data.id === id)
      if (!v) return
      const target = v.centroid.clone()
      const toPos = target
        .clone()
        .add(new THREE.Vector3(0, WORLD_H * 0.34, WORLD_H * 0.3))
      focusAnim = {
        t: 0,
        fromPos: camera.position.clone(),
        toPos,
        fromTarget: controls.target.clone(),
        toTarget: target,
      }
    }

    const onPointerMove = (e: PointerEvent) => {
      if (!terrainMesh) return
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const hit = raycaster.intersectObject(terrainMesh)[0]
      let found: number | null = null
      if (hit && hit.uv) {
        const u = hit.uv.x
        const v = 1 - hit.uv.y
        for (const p of parcelData) {
          if (pointInPolygon(u, v, p.polygon)) {
            found = p.id
            break
          }
        }
      }
      if (found !== S.hover) {
        S.hover = found
        renderer.domElement.style.cursor = found != null ? 'pointer' : 'grab'
        S.refresh()
      }
    }

    let downX = 0
    let downY = 0
    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX
      downY = e.clientY
    }
    const onPointerUp = (e: PointerEvent) => {
      const dx = e.clientX - downX
      const dy = e.clientY - downY
      if (dx * dx + dy * dy < 36 && S.hover != null) {
        onSelectRef.current?.(S.hover)
      }
    }
    renderer.domElement.addEventListener('pointermove', onPointerMove)
    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('pointerup', onPointerUp)

    Promise.resolve(terrainParcels)
      .then((parcels) => {
        if (disposed) return
        const baseSample = surfaceSampler(terrainSurface)
        const terrainHeight = terrainSurface?.status === 'READY' ? TERRAIN_EXAG : 0
        const sample = (u: number, v: number) => baseSample(u, v) * terrainHeight
        parcelData = parcels

        if (unrenderedRef.current) {
          buildUnrendered(sample)
        } else {
          buildRendered(sample, parcels, growRef.current)
        }

        // 模式切换（未渲染 ↔ 渲染）：重建场景内容
        applyModeRef.current = (u: boolean) => {
          if (disposed) return
          const next = u ? 'unrendered' : 'rendered'
          if (next === currentMode) return
          if (u) {
            buildUnrendered(sample)
          } else {
            buildRendered(sample, parcels, growRef.current)
          }
        }
      })

    const ro = new ResizeObserver(() => {
      const w = container.clientWidth
      const h = container.clientHeight
      if (w === 0 || h === 0) return
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    })
    ro.observe(container)

    const loop = () => {
      if (disposed) return
      raf = requestAnimationFrame(loop)
      if (focusAnim) {
        focusAnim.t = Math.min(1, focusAnim.t + 0.025)
        const k = 1 - Math.pow(1 - focusAnim.t, 3)
        camera.position.lerpVectors(focusAnim.fromPos, focusAnim.toPos, k)
        controls.target.lerpVectors(focusAnim.fromTarget, focusAnim.toTarget, k)
        if (focusAnim.t >= 1) focusAnim = null
      }
      if (growth && terrainMesh) {
        const t = Math.min(1, (performance.now() - growth.start) / GROW_MS)
        const ease = 1 - Math.pow(1 - t, 3)
        // 地形淡入（前 40% 完成）
        const terrainMat = terrainMesh.material as THREE.MeshStandardMaterial
        terrainMat.opacity = Math.min(1, t / 0.4)
        for (const v of S.visuals) {
          setVisualY(v, ease)
          ;(v.fill.material as THREE.MeshBasicMaterial).opacity = (v.data.id === S.selected ? 0.64 : 0.38) * ease
          // 发光：动画期间高亮，随进度回落到常态
          ;(v.glow.material as THREE.LineBasicMaterial).opacity = 0.32 + 0.68 * (1 - t)
          ;(v.label.material as THREE.SpriteMaterial).opacity = Math.max(0, (t - 0.5) * 2)
        }
        if (t >= 1) {
          growth = null
          terrainMat.transparent = false
          terrainMat.opacity = 1
          S.refresh()
          onGrowDoneRef.current?.()
        }
      }
      controls.update()
      // 小屏幕和缩放后的标签按屏幕位置避让，选中项始终优先显示。
      if (S.ready) {
        const width = renderer.domElement.clientWidth
        const height = renderer.domElement.clientHeight
        const placed: Array<[number, number]> = []
        const ordered = [...S.visuals].sort((a, b) =>
          Number(b.data.id === S.selected) - Number(a.data.id === S.selected)
          || Number(b.data.id === S.hover) - Number(a.data.id === S.hover),
        )
        for (const visual of ordered) {
          const point = visual.centroid.clone().project(camera)
          const x = (point.x + 1) * width / 2
          const y = (1 - point.y) * height / 2
          const inside = point.z < 1 && x >= 12 && x <= width - 12 && y >= 12 && y <= height - 12
          const overlaps = placed.some(([px, py]) => Math.abs(px - x) < 30 && Math.abs(py - y) < 30)
          visual.label.visible = inside && (!overlaps || visual.data.id === S.selected)
          if (visual.label.visible) placed.push([x, y])
        }
      }
      renderer.render(scene, camera)
    }
    loop()

    return () => {
      disposed = true
      applyModeRef.current = null
      cancelAnimationFrame(raf)
      ro.disconnect()
      renderer.domElement.removeEventListener('pointermove', onPointerMove)
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      controls.dispose()
      renderer.dispose()
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement)
      }
      disposeContent()
      S.ready = false
    }
  }, [terrainParcels, terrainSurface])

  // 选中态同步
  useEffect(() => {
    stateRef.current.selected = selectedId
    stateRef.current.refresh()
  }, [selectedId])

  // 相机聚焦
  useEffect(() => {
    if (focusId == null) return
    if (stateRef.current.ready) {
      stateRef.current.focusOn(focusId)
    } else {
      pendingFocusRef.current = focusId
    }
  }, [focusId, focusTick])

  return <div ref={containerRef} className={className} style={{ width: '100%', height: '100%' }} />
}
