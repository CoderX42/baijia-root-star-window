/**
 * CosmicCloud3D — 姓氏力导向三维关系网络
 * 核心逻辑：
 *  1. 从 junwang / tanghao / related_surnames / radical 四个维度构建关系边
 *  2. 自定义 Barnes-Hut 近似的 3D 力模拟：斥力 + 弹簧 + 中心引力
 *  3. 模拟前先预热 60 步取得初始平衡，再在 useFrame 中持续低强度迭代
 *  4. Bloom 后处理让节点和连线产生真实发光感
 */

import { Canvas, useFrame, type ThreeEvent } from '@react-three/fiber'
import { Html, OrbitControls } from '@react-three/drei'
import { EffectComposer, Bloom } from '@react-three/postprocessing'
import { Suspense, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { SurnameRecord } from '../types/surname'

// ─── 节点颜色：按关系密度与类型分配 ─────────────────────────────────────────
const CLUSTER_COLORS = [
  { base: '#60a5fa', emissive: '#1d4ed8' }, // 蓝
  { base: '#f472b6', emissive: '#be185d' }, // 粉
  { base: '#34d399', emissive: '#065f46' }, // 绿
  { base: '#fbbf24', emissive: '#92400e' }, // 金
  { base: '#a78bfa', emissive: '#5b21b6' }, // 紫
  { base: '#fb923c', emissive: '#9a3412' }, // 橙
] as const

type EdgeRecord = { a: number; b: number; weight: number }

// ─── 1. 构建关系边 ────────────────────────────────────────────────────────────
function buildEdges(items: SurnameRecord[]): EdgeRecord[] {
  const seen = new Set<string>()
  const edges: EdgeRecord[] = []

  const push = (a: number, b: number, weight: number) => {
    if (a === b) return
    const key = `${Math.min(a, b)}-${Math.max(a, b)}`
    if (seen.has(key)) return
    seen.add(key)
    edges.push({ a, b, weight })
  }

  // 同源姓氏（显式声明，最强）
  for (const src of items) {
    for (const relName of src.related_surnames) {
      const target = items.find((it) => it.surname_simplified === relName)
      if (target) push(src.id, target.id, 5)
    }
  }

  // 共同郡望
  const junwangBucket = new Map<string, number[]>()
  for (const it of items) {
    for (const jw of it.junwang) {
      const bucket = junwangBucket.get(jw) ?? []
      bucket.push(it.id)
      junwangBucket.set(jw, bucket)
    }
  }
  for (const ids of junwangBucket.values()) {
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) push(ids[i], ids[j], 3)
  }

  // 共同堂号
  const tanghaoBucket = new Map<string, number[]>()
  for (const it of items) {
    for (const th of it.tanghao) {
      const bucket = tanghaoBucket.get(th) ?? []
      bucket.push(it.id)
      tanghaoBucket.set(th, bucket)
    }
  }
  for (const ids of tanghaoBucket.values()) {
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) push(ids[i], ids[j], 2)
  }

  // 共同部首（弱连接）
  const radicalBucket = new Map<string, number[]>()
  for (const it of items) {
    if (!it.radical) continue
    const bucket = radicalBucket.get(it.radical) ?? []
    bucket.push(it.id)
    radicalBucket.set(it.radical, bucket)
  }
  for (const ids of radicalBucket.values()) {
    if (ids.length > 6) continue // 部首太常见则跳过（避免过度连接）
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) push(ids[i], ids[j], 1)
  }

  // 同为复姓（兜底连接）
  const compounds = items.filter((it) => it.is_compound).map((it) => it.id)
  for (let i = 0; i < compounds.length; i++)
    for (let j = i + 1; j < compounds.length; j++) push(compounds[i], compounds[j], 1.5)

  return edges
}

// ─── 2. 确定节点颜色簇（贪心着色，相邻节点颜色不同） ─────────────────────────
function assignColors(items: SurnameRecord[], edges: EdgeRecord[]): Map<number, number> {
  const adj = new Map<number, Set<number>>(items.map((it) => [it.id, new Set()]))
  for (const e of edges) {
    adj.get(e.a)?.add(e.b)
    adj.get(e.b)?.add(e.a)
  }
  const colorMap = new Map<number, number>()
  for (const it of items) {
    const neighborColors = new Set<number>()
    adj.get(it.id)?.forEach((nb) => {
      const c = colorMap.get(nb)
      if (c !== undefined) neighborColors.add(c)
    })
    let c = 0
    while (neighborColors.has(c)) c++
    colorMap.set(it.id, c % CLUSTER_COLORS.length)
  }
  return colorMap
}

// ─── 3. 力模拟（一步） ────────────────────────────────────────────────────────
function simStep(
  pos: Map<number, THREE.Vector3>,
  vel: Map<number, THREE.Vector3>,
  items: SurnameRecord[],
  edges: EdgeRecord[],
  alpha: number,
) {
  const REPULSION = 14 * alpha
  const SPRING = 0.07 * alpha
  const CENTER = 0.006 * alpha
  const DAMP = 0.86
  const DT = 0.016
  const MAX_V = 0.28

  const force = new Map<number, THREE.Vector3>(items.map((it) => [it.id, new THREE.Vector3()]))

  // 斥力（O(n²)，36 节点完全可接受）
  const ids = items.map((it) => it.id)
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const pa = pos.get(ids[i])!
      const pb = pos.get(ids[j])!
      const diff = new THREE.Vector3().subVectors(pa, pb)
      const dist = Math.max(diff.length(), 0.4)
      const mag = REPULSION / (dist * dist)
      const dir = diff.normalize().multiplyScalar(mag)
      force.get(ids[i])!.add(dir)
      force.get(ids[j])!.sub(dir)
    }
  }

  // 弹簧引力（按边权重决定静止长度）
  for (const e of edges) {
    const pa = pos.get(e.a)!
    const pb = pos.get(e.b)!
    if (!pa || !pb) continue
    const diff = new THREE.Vector3().subVectors(pb, pa)
    const dist = diff.length()
    const restLen = Math.max(0.8, 3.8 - e.weight * 0.55)
    const stretch = dist - restLen
    const mag = SPRING * e.weight * stretch
    const dir = diff.normalize().multiplyScalar(mag)
    force.get(e.a)!.add(dir)
    force.get(e.b)!.sub(dir)
  }

  // 中心引力（防止节点漂离）
  for (const it of items) {
    const p = pos.get(it.id)!
    force.get(it.id)!.addScaledVector(p, -CENTER)
  }

  // 积分速度与位置
  for (const it of items) {
    const v = vel.get(it.id)!
    v.addScaledVector(force.get(it.id)!, DT).multiplyScalar(DAMP)
    if (v.length() > MAX_V) v.normalize().multiplyScalar(MAX_V)
    pos.get(it.id)!.addScaledVector(v, DT)
  }
}

// ─── 4. 背景粒子（深空星尘） ──────────────────────────────────────────────────
function SpaceDust() {
  const geo = useMemo(() => {
    const count = 3000
    const pos = new Float32Array(count * 3)
    const col = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      const r = 18 + (i % 100) * 0.22
      const theta = (i * 2.399963) % (Math.PI * 2)
      const phi = Math.acos(1 - 2 * ((i * 0.618034) % 1))
      pos[i * 3] = Math.sin(phi) * Math.cos(theta) * r
      pos[i * 3 + 1] = Math.cos(phi) * r
      pos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r
      const bright = 0.45 + (i % 7) * 0.08
      const warm = i % 5 === 0
      col[i * 3] = warm ? bright : bright * 0.72
      col[i * 3 + 1] = warm ? bright * 0.9 : bright * 0.82
      col[i * 3 + 2] = warm ? bright * 0.7 : bright
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    return g
  }, [])

  const mat = useMemo(
    () =>
      new THREE.PointsMaterial({
        size: 0.036,
        sizeAttenuation: true,
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  )
  return <points geometry={geo} material={mat} />
}

// ─── 5. 连接线（单次 draw call，每帧更新） ────────────────────────────────────
function EdgeLines({
  edges,
  nodePositions,
}: {
  edges: EdgeRecord[]
  nodePositions: React.MutableRefObject<Map<number, THREE.Vector3>>
}) {
  const segRef = useRef<THREE.LineSegments>(null)

  const { geo, mat } = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const pos = new Float32Array(edges.length * 6)
    const col = new Float32Array(edges.length * 6)
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage))
    const m = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    return { geo: g, mat: m }
  }, [edges.length])

  useFrame(() => {
    if (!segRef.current) return
    const posAttr = geo.attributes.position as THREE.BufferAttribute
    const colAttr = geo.attributes.color as THREE.BufferAttribute
    edges.forEach((e, i) => {
      const pa = nodePositions.current.get(e.a)
      const pb = nodePositions.current.get(e.b)
      if (!pa || !pb) return
      posAttr.setXYZ(i * 2, pa.x, pa.y, pa.z)
      posAttr.setXYZ(i * 2 + 1, pb.x, pb.y, pb.z)
      // 颜色：强关系金色，中等关系蓝色，弱关系暗青
      const strong = e.weight >= 4
      const med = e.weight >= 2
      const alpha = 0.3 + e.weight * 0.08
      if (strong) {
        colAttr.setXYZ(i * 2, alpha, alpha * 0.78, alpha * 0.0)
        colAttr.setXYZ(i * 2 + 1, alpha, alpha * 0.78, alpha * 0.0)
      } else if (med) {
        colAttr.setXYZ(i * 2, alpha * 0.4, alpha * 0.7, alpha)
        colAttr.setXYZ(i * 2 + 1, alpha * 0.4, alpha * 0.7, alpha)
      } else {
        colAttr.setXYZ(i * 2, alpha * 0.3, alpha * 0.55, alpha * 0.65)
        colAttr.setXYZ(i * 2 + 1, alpha * 0.3, alpha * 0.55, alpha * 0.65)
      }
    })
    posAttr.needsUpdate = true
    colAttr.needsUpdate = true
  })

  return <lineSegments ref={segRef} geometry={geo} material={mat} />
}

// ─── 6. 单个姓氏节点 ─────────────────────────────────────────────────────────
function SurnameNode({
  item,
  colorIdx,
  degree,
  scriptMode,
  onSelect,
}: {
  item: SurnameRecord
  colorIdx: number
  degree: number
  scriptMode: 'simplified' | 'traditional'
  onSelect: (item: SurnameRecord) => void
}) {
  const meshRef = useRef<THREE.Mesh>(null)
  const glowRef = useRef<THREE.Mesh>(null)
  const [hovered, setHovered] = useState(false)
  const palette = CLUSTER_COLORS[colorIdx % CLUSTER_COLORS.length]
  // 节点大小：根据连接度 + 人口排名
  const r = Math.max(0.12, Math.min(0.42, 0.12 + degree * 0.038 + (item.population_rank ? Math.max(0, 10 - item.population_rank) * 0.008 : 0)))
  const label = scriptMode === 'traditional' ? item.surname_traditional : item.surname_simplified

  const baseColor = useMemo(() => new THREE.Color(palette.base), [palette.base])
  const emissiveColor = useMemo(() => new THREE.Color(palette.emissive), [palette.emissive])

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime()
    const pulse = 1 + Math.sin(t * 0.9 + item.id * 0.7) * 0.09
    const scale = hovered ? 1.7 : pulse
    if (meshRef.current) {
      meshRef.current.scale.setScalar(scale)
      ;(meshRef.current.material as THREE.MeshStandardMaterial).emissiveIntensity =
        hovered ? 4.5 : 1.6 + Math.sin(t * 1.1 + item.id) * 0.4
    }
    if (glowRef.current) {
      glowRef.current.scale.setScalar(scale * 2.2)
      ;(glowRef.current.material as THREE.MeshStandardMaterial).opacity = hovered ? 0.28 : 0.14
    }
  })

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    onSelect(item)
  }
  const onOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    setHovered(true)
    document.body.style.cursor = 'pointer'
  }
  const onOut = () => {
    setHovered(false)
    document.body.style.cursor = 'auto'
  }

  return (
    <group>
      {/* 发光外壳 */}
      <mesh ref={glowRef}>
        <sphereGeometry args={[r, 10, 10]} />
        <meshStandardMaterial
          color={baseColor}
          transparent
          opacity={0.14}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          side={THREE.BackSide}
        />
      </mesh>
      {/* 主体球 */}
      <mesh ref={meshRef} onClick={onClick} onPointerOver={onOver} onPointerOut={onOut}>
        <sphereGeometry args={[r, 28, 28]} />
        <meshStandardMaterial
          color={baseColor}
          emissive={emissiveColor}
          emissiveIntensity={1.8}
          roughness={0.18}
          metalness={0.72}
        />
      </mesh>
      {/* 文字标签 */}
      <Html
        center
        position={[0, r + (hovered ? 0.22 : 0.15), 0]}
        distanceFactor={hovered ? 6 : 9}
        zIndexRange={[0, 20]}
      >
        <div
          onClick={() => onSelect(item)}
          style={{
            color: hovered ? palette.base : 'rgba(230,240,255,0.92)',
            fontSize: item.is_compound ? '11px' : '14px',
            fontFamily: "'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif",
            fontWeight: hovered ? 700 : 400,
            letterSpacing: item.is_compound ? '0.04em' : '0.14em',
            textShadow: hovered
              ? `0 0 14px ${palette.base}, 0 0 28px ${palette.base}`
              : `0 0 6px ${palette.base}99`,
            whiteSpace: 'nowrap',
            userSelect: 'none',
            cursor: 'pointer',
            transition: 'all 0.15s ease',
          }}
        >
          {label}
        </div>
      </Html>
    </group>
  )
}

// ─── 7. 力导向场景（物理核心） ───────────────────────────────────────────────
function ForceNetworkScene({
  items,
  scriptMode,
  onSelect,
}: {
  items: SurnameRecord[]
  scriptMode: 'simplified' | 'traditional'
  onSelect: (item: SurnameRecord) => void
}) {
  const edges = useMemo(() => buildEdges(items), [items])
  const colorMap = useMemo(() => assignColors(items, edges), [items, edges])

  // 节点度数（连接数）
  const degreeMap = useMemo(() => {
    const dm = new Map<number, number>(items.map((it) => [it.id, 0]))
    for (const e of edges) {
      dm.set(e.a, (dm.get(e.a) ?? 0) + 1)
      dm.set(e.b, (dm.get(e.b) ?? 0) + 1)
    }
    return dm
  }, [items, edges])

  // 初始化位置（黄金角球面分布 + 预热模拟）
  const nodePositions = useRef<Map<number, THREE.Vector3>>(new Map())
  const velocities = useRef<Map<number, THREE.Vector3>>(new Map())
  const nodeGroupRefs = useRef<Map<number, THREE.Group>>(new Map())
  const sceneGroupRef = useRef<THREE.Group>(null)
  const alphaRef = useRef(1.0)
  const initialized = useRef(false)

  useMemo(() => {
    if (items.length === 0) return
    // 黄金角球面均匀分布初始位置
    const pos = new Map<number, THREE.Vector3>()
    const vel = new Map<number, THREE.Vector3>()
    items.forEach((it, i) => {
      const phi = (i * 2.399963) % (Math.PI * 2)
      const theta = Math.acos(1 - 2 * (i + 0.5) / items.length)
      const r = 4.5
      pos.set(
        it.id,
        new THREE.Vector3(
          Math.sin(theta) * Math.cos(phi) * r,
          Math.cos(theta) * r,
          Math.sin(theta) * Math.sin(phi) * r,
        ),
      )
      vel.set(it.id, new THREE.Vector3())
    })
    // 预热 65 步快速取得近似平衡
    for (let step = 0; step < 65; step++) {
      const a = Math.max(0.05, 1.0 - step / 65)
      simStep(pos, vel, items, edges, a)
    }
    nodePositions.current = pos
    velocities.current = vel
    alphaRef.current = 0.35 // 预热后以低 alpha 继续缓慢收敛
    initialized.current = false
  }, [items, edges])

  useFrame(({ clock }) => {
    if (items.length === 0) return

    // 持续低强度力模拟（让网络微微"呼吸"）
    alphaRef.current = Math.max(0.004, alphaRef.current * 0.992)
    simStep(nodePositions.current, velocities.current, items, edges, alphaRef.current)

    // 把模拟位置同步到 Three.js Group
    for (const it of items) {
      const group = nodeGroupRefs.current.get(it.id)
      const p = nodePositions.current.get(it.id)
      if (group && p) group.position.copy(p)
    }

    // 整体网络缓慢旋转
    if (sceneGroupRef.current) {
      sceneGroupRef.current.rotation.y = clock.getElapsedTime() * 0.06
    }
  })

  return (
    <>
      <ambientLight intensity={0.12} color="#0a0f25" />
      <pointLight position={[0, 0, 0]} intensity={2.5} color="#ffffff" distance={12} decay={2} />
      <pointLight position={[8, 6, 8]} intensity={1.0} color="#60a5fa" distance={18} decay={2} />
      <pointLight position={[-8, -4, -6]} intensity={0.8} color="#f472b6" distance={18} decay={2} />

      <SpaceDust />

      {/* 整体缓慢旋转的关系网 */}
      <group ref={sceneGroupRef}>
        {/* 连接线（单次 draw call） */}
        <EdgeLines edges={edges} nodePositions={nodePositions} />

        {/* 姓氏节点 */}
        {items.map((item) => (
          <group
            key={item.id}
            ref={(el) => {
              if (el) nodeGroupRefs.current.set(item.id, el)
            }}
          >
            <SurnameNode
              item={item}
              colorIdx={colorMap.get(item.id) ?? 0}
              degree={degreeMap.get(item.id) ?? 0}
              scriptMode={scriptMode}
              onSelect={onSelect}
            />
          </group>
        ))}
      </group>

      <OrbitControls
        autoRotate={false}
        enableZoom
        minDistance={3}
        maxDistance={24}
        enablePan={false}
        makeDefault
      />

      <EffectComposer>
        <Bloom luminanceThreshold={0.22} luminanceSmoothing={0.9} intensity={2.2} mipmapBlur />
      </EffectComposer>
    </>
  )
}

// ─── 8. 主导出组件 ────────────────────────────────────────────────────────────
export function CosmicCloud3D({
  items,
  scriptMode,
  onSelect,
}: {
  items: SurnameRecord[]
  scriptMode: 'simplified' | 'traditional'
  onSelect: (item: SurnameRecord) => void
}) {
  return (
    <div
      style={{
        height: 520,
        borderRadius: 24,
        overflow: 'hidden',
        background: 'radial-gradient(ellipse at center, #050a18 0%, #00000a 80%)',
        border: '1px solid rgba(96,165,250,0.12)',
      }}
    >
      <Canvas
        camera={{ position: [2, 4, 14], fov: 50 }}
        dpr={[1, 2]}
        gl={{
          antialias: true,
          alpha: false,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.15,
        }}
        onPointerMissed={() => {}}
      >
        <color attach="background" args={['#00000a']} />
        <fog attach="fog" args={['#00000a', 16, 36]} />
        <Suspense fallback={null}>
          <ForceNetworkScene items={items} scriptMode={scriptMode} onSelect={onSelect} />
        </Suspense>
      </Canvas>
    </div>
  )
}
