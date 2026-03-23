/**
 * SurnameCloudPage — 全屏沉浸式姓氏关联星云图
 * Canvas 2D 实现：贝塞尔曲线连线 + 径向发光节点 + 呼吸动效 + 力导向布局
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { SurnameRecord } from '../../types/surname'
import { fallbackSurnames } from '../../data/fallbackSurnames'

// ─── 类型 ──────────────────────────────────────────────────────────────────────
interface NetworkNode {
  id: number
  label: string
  pinyin: string
  isMain: boolean
  strength: number   // 0 – 1，决定尺寸/亮度
  x: number
  y: number
  tx: number         // target x（动画插值目标）
  ty: number
  radius: number
  glowR: number; glowG: number; glowB: number // 发光颜色 RGB
  edgeCount: number
  // 原始数据
  junwang: string[]; tanghao: string[]; origin_summary: string
  famous_people: Array<{name:string; dynasty?:string; description?:string}>
  population_rank: number | null; is_compound: boolean
  related_surnames: string[]
}
interface NetworkEdge {
  a: number; b: number; strength: number
  type: 'related'|'junwang'|'tanghao'|'radical'|'compound'
}
interface Particle { x:number; y:number; vx:number; vy:number; size:number; alpha:number; phase:number }
type Category = 'all'|'single'|'compound'|'top'
type Orientation = 'radial'|'horizontal'

// ─── 辅助：姓氏显示名 ─────────────────────────────────────────────────────────
const label = (item: SurnameRecord, script: 'simplified'|'traditional') =>
  script === 'traditional' ? (item.surname_traditional || item.surname_simplified) : item.surname_simplified

// ─── 节点颜色（按强度分段） ───────────────────────────────────────────────────
function nodeGlow(strength: number, isMain: boolean): [number,number,number] {
  if (isMain) return [255, 248, 230]         // 暖白
  if (strength >= 0.75) return [255, 110, 110]   // 珊瑚红
  if (strength >= 0.5)  return [255, 160, 200]   // 粉
  if (strength >= 0.3)  return [180, 130, 255]   // 浅紫
  return [100, 150, 255]                          // 蓝
}

// ─── 构建关系图 ───────────────────────────────────────────────────────────────
function buildNetwork(
  mainItem: SurnameRecord,
  allItems: SurnameRecord[],
  script: 'simplified'|'traditional',
  maxNodes = 24,
): { nodes: NetworkNode[]; edges: NetworkEdge[] } {
  const rest = allItems.filter(it => it.id !== mainItem.id)

  // 计算关联强度
  const scored = rest.map(it => {
    let score = 0
    const types: NetworkEdge['type'][] = []
    if (mainItem.related_surnames.includes(it.surname_simplified) ||
        it.related_surnames.includes(mainItem.surname_simplified)) {
      score += 1.0; types.push('related')
    }
    const sharedJw = mainItem.junwang.filter(j => it.junwang.includes(j))
    if (sharedJw.length) { score += sharedJw.length * 0.45; types.push('junwang') }
    const sharedTh = mainItem.tanghao.filter(t => it.tanghao.includes(t))
    if (sharedTh.length) { score += sharedTh.length * 0.3; types.push('tanghao') }
    if (mainItem.radical && it.radical === mainItem.radical) { score += 0.15; types.push('radical') }
    if (mainItem.is_compound === it.is_compound) { score += 0.08; types.push('compound') }
    return { item: it, score, primaryType: types[0] ?? 'compound' }
  })

  scored.sort((a,b) => b.score - a.score)
  const selected = scored.slice(0, maxNodes - 1)
  const maxScore = Math.max(1, selected[0]?.score ?? 1)

  const nodes: NetworkNode[] = []
  const edges: NetworkEdge[] = []

  // 主节点
  const mainGlow = nodeGlow(1, true)
  nodes.push({
    id: mainItem.id, label: label(mainItem, script), pinyin: mainItem.pinyin,
    isMain: true, strength: 1, x: 0, y: 0, tx: 0, ty: 0,
    radius: 38, glowR: mainGlow[0], glowG: mainGlow[1], glowB: mainGlow[2],
    edgeCount: selected.length,
    junwang: mainItem.junwang, tanghao: mainItem.tanghao, origin_summary: mainItem.origin_summary,
    famous_people: mainItem.famous_people, population_rank: mainItem.population_rank,
    is_compound: mainItem.is_compound, related_surnames: mainItem.related_surnames,
  })

  selected.forEach(({ item, score, primaryType }) => {
    const s = Math.min(1, score / maxScore)
    const r = 10 + s * 22
    const glow = nodeGlow(s, false)
    nodes.push({
      id: item.id, label: label(item, script), pinyin: item.pinyin,
      isMain: false, strength: s, x: 0, y: 0, tx: 0, ty: 0,
      radius: r, glowR: glow[0], glowG: glow[1], glowB: glow[2], edgeCount: 0,
      junwang: item.junwang, tanghao: item.tanghao, origin_summary: item.origin_summary,
      famous_people: item.famous_people, population_rank: item.population_rank,
      is_compound: item.is_compound, related_surnames: item.related_surnames,
    })
    edges.push({ a: mainItem.id, b: item.id, strength: s, type: primaryType })
  })

  return { nodes, edges }
}

// ─── 计算节点目标位置 ─────────────────────────────────────────────────────────
function layoutNodes(
  nodes: NetworkNode[],
  W: number, H: number,
  orientation: Orientation,
) {
  if (!nodes.length) return
  const main = nodes[0]
  const others = nodes.slice(1)
  const cx = orientation === 'horizontal' ? W * 0.32 : W * 0.5
  const cy = H * 0.5
  main.tx = cx; main.ty = cy

  const strong = others.filter(n => n.strength >= 0.7)
  const med    = others.filter(n => n.strength >= 0.35 && n.strength < 0.7)
  const weak   = others.filter(n => n.strength < 0.35)

  const baseR  = Math.min(W, H) * 0.22
  const midR   = Math.min(W, H) * 0.38
  const outerR = Math.min(W, H) * 0.50

  const placeRing = (ring: NetworkNode[], radius: number, startAngle = 0) => {
    ring.forEach((n, i) => {
      const angle = startAngle + (i / Math.max(ring.length, 1)) * Math.PI * 2 - Math.PI / 2
      n.tx = cx + Math.cos(angle) * radius
      n.ty = cy + Math.sin(angle) * radius
    })
  }

  if (orientation === 'horizontal') {
    // 向右侧扇形展开（0° ~ 330°，左侧留给主节点）
    const allOthers = [...strong, ...med, ...weak]
    const halfCount = Math.ceil(allOthers.length / 2)
    allOthers.forEach((n, i) => {
      const ring = i < strong.length ? baseR : i < strong.length + med.length ? midR : outerR
      const fraction = i / Math.max(allOthers.length - 1, 1)
      const angle = -Math.PI * 0.55 + fraction * Math.PI * 1.1
      n.tx = cx + Math.cos(angle) * ring
      n.ty = cy + Math.sin(angle) * ring
      void halfCount // suppress lint
    })
  } else {
    placeRing(strong, baseR)
    placeRing(med, midR, Math.PI * 0.1)
    placeRing(weak, outerR, Math.PI * 0.25)
  }
}

// ─── 贝塞尔渐变连线 ──────────────────────────────────────────────────────────
function drawGradientBezier(
  ctx: CanvasRenderingContext2D,
  ax: number, ay: number,
  bx: number, by: number,
  strength: number,
  alpha: number,
) {
  const dx = bx - ax; const dy = by - ay
  const len = Math.sqrt(dx*dx + dy*dy) || 1
  const curvature = len * 0.25
  // 控制点：垂直于连线方向偏移
  const cpx = (ax+bx)/2 - (dy/len)*curvature
  const cpy = (ay+by)/2 + (dx/len)*curvature

  const steps = 20
  for (let i = 0; i < steps; i++) {
    const t0 = i / steps, t1 = (i+1) / steps
    const mt0 = 1-t0, mt1 = 1-t1
    const x0 = mt0*mt0*ax + 2*mt0*t0*cpx + t0*t0*bx
    const y0 = mt0*mt0*ay + 2*mt0*t0*cpy + t0*t0*by
    const x1 = mt1*mt1*ax + 2*mt1*t1*cpx + t1*t1*bx
    const y1 = mt1*mt1*ay + 2*mt1*t1*cpy + t1*t1*by
    const t = (t0+t1)/2
    // 颜色插值：强 = 橙红→粉紫，弱 = 浅紫→蓝
    let cr: number, cg: number, cb: number
    if (strength >= 0.7) {
      cr = 255; cg = Math.round(80 + t*80); cb = Math.round(80 + t*160)
    } else if (strength >= 0.4) {
      cr = Math.round(200 + t*55); cg = Math.round(100 + t*60); cb = Math.round(180 + t*70)
    } else {
      cr = Math.round(120 + t*60); cg = Math.round(130 + t*70); cb = Math.round(220 + t*30)
    }
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.lineTo(x1, y1)
    ctx.strokeStyle = `rgba(${cr},${cg},${cb},${alpha})`
    ctx.lineWidth = Math.max(0.4, strength * 2.8)
    ctx.stroke()
  }
}

// ─── 节点径向发光圆 ───────────────────────────────────────────────────────────
function drawNode(
  ctx: CanvasRenderingContext2D,
  node: NetworkNode,
  breathScale: number,
  isHighlighted: boolean,
  isDimmed: boolean,
  isSelected: boolean,
) {
  const x = node.x; const y = node.y
  const baseScale = node.isMain ? 1 : (isSelected ? 1.35 : 1)
  const r = node.radius * breathScale * baseScale
  const dim = isDimmed ? 0.22 : 1
  const alpha = dim * (node.isMain ? 1 : 0.4 + node.strength * 0.6)

  // 外晕（大半径，极淡）
  const outerGrad = ctx.createRadialGradient(x, y, 0, x, y, r * (node.isMain ? 3.8 : 2.8))
  outerGrad.addColorStop(0, `rgba(${node.glowR},${node.glowG},${node.glowB},${0.18 * alpha})`)
  outerGrad.addColorStop(1, `rgba(0,0,0,0)`)
  ctx.beginPath()
  ctx.arc(x, y, r * (node.isMain ? 3.8 : 2.8), 0, Math.PI * 2)
  ctx.fillStyle = outerGrad
  ctx.fill()

  // 中晕
  if (!isDimmed) {
    const midGrad = ctx.createRadialGradient(x, y, 0, x, y, r * 1.8)
    midGrad.addColorStop(0, `rgba(${node.glowR},${node.glowG},${node.glowB},${0.35 * alpha})`)
    midGrad.addColorStop(1, `rgba(0,0,0,0)`)
    ctx.beginPath()
    ctx.arc(x, y, r * 1.8, 0, Math.PI * 2)
    ctx.fillStyle = midGrad
    ctx.fill()
  }

  // 主圆体
  const nodeGrad = ctx.createRadialGradient(x, y-r*0.25, r*0.1, x, y, r)
  nodeGrad.addColorStop(0, `rgba(255,255,255,${0.92 * alpha})`)
  nodeGrad.addColorStop(0.35, `rgba(${node.glowR},${node.glowG},${node.glowB},${0.88 * alpha})`)
  nodeGrad.addColorStop(1, `rgba(${Math.round(node.glowR*0.5)},${Math.round(node.glowG*0.5)},${Math.round(node.glowB*0.5)},${0.5 * alpha})`)
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fillStyle = nodeGrad
  ctx.fill()

  // 高亮选中圈
  if (isHighlighted && !isDimmed) {
    ctx.beginPath()
    ctx.arc(x, y, r + 4, 0, Math.PI * 2)
    ctx.strokeStyle = `rgba(255,255,220,${0.7 * alpha})`
    ctx.lineWidth = 1.5
    ctx.stroke()
  }

  // 文字
  const fontSize = node.isMain ? 18 : Math.max(10, 10 + node.strength * 8)
  const fontWeight = node.isMain ? '700' : node.strength > 0.5 ? '600' : '400'
  ctx.font = `${fontWeight} ${fontSize}px 'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  // 文字阴影/描边（可读性）
  ctx.strokeStyle = `rgba(8,8,12,${0.85 * alpha})`
  ctx.lineWidth = 3
  ctx.strokeText(node.label, x, y + r + fontSize * 0.7)
  ctx.fillStyle = `rgba(255,255,255,${(node.isMain ? 1 : 0.85) * alpha})`
  ctx.fillText(node.label, x, y + r + fontSize * 0.7)

  // 主节点拼音
  if (node.isMain) {
    ctx.font = '400 12px "PingFang SC", sans-serif'
    ctx.fillStyle = `rgba(255,240,180,${0.7 * alpha})`
    ctx.fillText(node.pinyin, x, y + r + 34)
  }
}

// ─── 主页面组件 ───────────────────────────────────────────────────────────────
export default function SurnameCloudPage() {
  const navigate = useNavigate()
  const canvasRef = useRef<HTMLCanvasElement>(null)

  // ── 状态
  const [allSurnames, setAllSurnames] = useState<SurnameRecord[]>(fallbackSurnames)
  const [mainId, setMainId] = useState<number>(fallbackSurnames[0].id)
  const [category, setCategory] = useState<Category>('all')
  const [orientation, setOrientation] = useState<Orientation>('radial')
  const [scriptMode, setScriptMode] = useState<'simplified'|'traditional'>('simplified')
  const [selectedNode, setSelectedNode] = useState<NetworkNode|null>(null)
  const [showInfo, setShowInfo] = useState(false)
  // 用于触发 topRelated 重算的快照（不存完整数据，只存关联状态）
  const [networkKey, setNetworkKey] = useState(0)

  // ── refs（不需要 re-render 的可变状态）
  const nodesRef = useRef<NetworkNode[]>([])
  const edgesRef = useRef<NetworkEdge[]>([])
  const particlesRef = useRef<Particle[]>([])
  const panRef = useRef({ x: 0, y: 0 })
  const velRef = useRef({ x: 0, y: 0 })
  const zoomRef = useRef(1)
  const dragRef = useRef({ active: false, lastX: 0, lastY: 0 })
  const pinchRef = useRef({ active: false, lastDist: 0 })
  const hoveredIdRef = useRef<number|null>(null)
  const highlightedIdRef = useRef<number|null>(null)
  const timeRef = useRef(0)
  const rafRef = useRef(0)
  const sizeRef = useRef({ W: window.innerWidth, H: window.innerHeight })

  // ── 加载姓氏数据
  useEffect(() => {
    ;(async () => {
      try {
        const res = await fetch('http://127.0.0.1:8000/api/surnames?page=1&page_size=60')
        if (res.ok) {
          const data = await res.json()
          setAllSurnames(data.items as SurnameRecord[])
        }
      } catch { /* 使用 fallback */ }
    })()
  }, [])

  // ── 过滤 + 主节点数据
  const filteredSurnames = useMemo(() => {
    let list = allSurnames
    if (category === 'single')   list = list.filter(it => !it.is_compound)
    if (category === 'compound') list = list.filter(it => it.is_compound)
    if (category === 'top')      list = [...list].sort((a,b) => (a.population_rank??999) - (b.population_rank??999)).slice(0, 30)
    return list
  }, [allSurnames, category])

  const mainItem = useMemo(() =>
    filteredSurnames.find(it => it.id === mainId) ?? filteredSurnames[0],
    [filteredSurnames, mainId],
  )

  // ── 重建网络 + 布局
  useEffect(() => {
    if (!mainItem) return
    const { nodes, edges } = buildNetwork(mainItem, filteredSurnames, scriptMode)
    // 确保尺寸已初始化（useLayoutEffect 先执行，这里 sizeRef 已更新）
    const W = sizeRef.current.W || window.innerWidth
    const H = sizeRef.current.H || window.innerHeight
    sizeRef.current = { W, H }
    layoutNodes(nodes, W, H, orientation)
    // 初始化节点位置（首次出现时从中心扩散）
    const main = nodes[0]
    if (main) nodes.forEach(n => { if (n.x === 0 && n.y === 0) { n.x = main.tx; n.y = main.ty } })
    nodesRef.current = nodes
    edgesRef.current = edges
    highlightedIdRef.current = null
    setSelectedNode(null)
    setShowInfo(false)
    setNetworkKey(k => k + 1)
  }, [mainItem, filteredSurnames, scriptMode, orientation])

  // ── 生成背景粒子
  useEffect(() => {
    const { W, H } = sizeRef.current
    particlesRef.current = Array.from({ length: 160 }, () => ({
      x: Math.random() * W, y: Math.random() * H,
      vx: (Math.random()-0.5)*0.12, vy: (Math.random()-0.5)*0.08,
      size: Math.random()*1.6+0.4,
      alpha: Math.random()*0.45+0.08,
      phase: Math.random()*Math.PI*2,
    }))
  }, [])

  // ── 初始化布局 on resize
  const handleResize = useCallback(() => {
    const W = window.innerWidth; const H = window.innerHeight
    sizeRef.current = { W, H }
    const canvas = canvasRef.current
    if (canvas) { canvas.width = W; canvas.height = H }
    // 只有节点已初始化才执行布局
    if (nodesRef.current.length > 0) {
      layoutNodes(nodesRef.current, W, H, orientation)
    }
  }, [orientation])

  // 立即设置 canvas 尺寸，保证渲染循环启动时 canvas 已有正确宽高
  useLayoutEffect(() => {
    const W = window.innerWidth; const H = window.innerHeight
    sizeRef.current = { W, H }
    if (canvasRef.current) { canvasRef.current.width = W; canvasRef.current.height = H }
  }, [])

  useLayoutEffect(() => {
    handleResize()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [handleResize])

  // ── 主渲染循环
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return
    const ctx = canvas.getContext('2d')!

    const render = () => {
      const { W, H } = sizeRef.current
      timeRef.current += 0.016
      const t = timeRef.current
      const breath = Math.sin(t * 0.5) * 0.045 + 1  // 呼吸缩放 0.955 ~ 1.045
      const lineBreath = 0.55 + Math.sin(t * 0.6) * 0.15

      // 应用惯性
      velRef.current.x *= 0.92; velRef.current.y *= 0.92
      panRef.current.x += velRef.current.x; panRef.current.y += velRef.current.y

      // ── 清屏
      ctx.clearRect(0, 0, W, H)
      ctx.fillStyle = '#08080C'
      ctx.fillRect(0, 0, W, H)

      // ── 背景粒子
      particlesRef.current.forEach(p => {
        p.x += p.vx; p.y += p.vy
        if (p.x < 0) p.x = W; if (p.x > W) p.x = 0
        if (p.y < 0) p.y = H; if (p.y > H) p.y = 0
        const a = p.alpha * (0.7 + Math.sin(t * 0.4 + p.phase) * 0.3)
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(200,210,255,${a})`
        ctx.fill()
      })

      // ── 变换（平移+缩放）
      ctx.save()
      ctx.translate(panRef.current.x, panRef.current.y)
      ctx.scale(zoomRef.current, zoomRef.current)

      // 节点平滑插值到目标位置
      nodesRef.current.forEach(n => {
        n.x += (n.tx - n.x) * 0.07
        n.y += (n.ty - n.y) * 0.07
      })

      const highlighted = highlightedIdRef.current
      const nodeMap = new Map<number, NetworkNode>(nodesRef.current.map(n => [n.id, n]))

      // ── 连线
      edgesRef.current.forEach(e => {
        const na = nodeMap.get(e.a); const nb = nodeMap.get(e.b)
        if (!na || !nb) return
        const isLit = !highlighted || highlighted === e.a || highlighted === e.b
        const a = isLit ? lineBreath * (0.4 + e.strength * 0.5) : 0.06
        drawGradientBezier(ctx, na.x, na.y, nb.x, nb.y, e.strength, a)
      })

      // ── 节点（按 strength 从弱到强，主节点最后绘制在最顶层）
      const sorted = [...nodesRef.current].sort((a, b) => a.strength - b.strength)
      sorted.forEach(n => {
        const isHighlighted = !highlighted || n.id === highlighted || n.isMain
        const isDimmed = Boolean(highlighted && n.id !== highlighted && !n.isMain)
        const isSelected = n.id === highlighted
        drawNode(ctx, n, breath, isHighlighted, isDimmed, isSelected)
      })

      ctx.restore()
      rafRef.current = requestAnimationFrame(render)
    }

    rafRef.current = requestAnimationFrame(render)
    return () => cancelAnimationFrame(rafRef.current)
  }, [])

  // ── 命中检测（canvas 坐标 → 世界坐标）
  const hitTest = useCallback((cx: number, cy: number): NetworkNode | null => {
    const wx = (cx - panRef.current.x) / zoomRef.current
    const wy = (cy - panRef.current.y) / zoomRef.current
    return nodesRef.current.find(n => {
      const dx = n.x - wx; const dy = n.y - wy
      return Math.sqrt(dx*dx+dy*dy) <= n.radius * 1.5 + 8
    }) ?? null
  }, [])

  // ── 鼠标/触摸事件
  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY }
    velRef.current = { x: 0, y: 0 }
  }, [])

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    const dx = e.clientX - dragRef.current.lastX
    const dy = e.clientY - dragRef.current.lastY
    if (dragRef.current.active && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) {
      panRef.current.x += dx; panRef.current.y += dy
      velRef.current = { x: dx * 0.3, y: dy * 0.3 }
      dragRef.current.lastX = e.clientX; dragRef.current.lastY = e.clientY
    }
    // hover
    const hit = hitTest(e.clientX, e.clientY)
    hoveredIdRef.current = hit?.id ?? null
    if (canvasRef.current) canvasRef.current.style.cursor = hit ? 'pointer' : 'default'
  }, [hitTest])

  const handlePointerUp = useCallback((e: React.PointerEvent) => {
    const dx = Math.abs(e.clientX - dragRef.current.lastX)
    const dy = Math.abs(e.clientY - dragRef.current.lastY)
    dragRef.current.active = false
    if (dx < 5 && dy < 5) {
      const hit = hitTest(e.clientX, e.clientY)
      if (hit) {
        if (hit.isMain) { setShowInfo(v => !v); setSelectedNode(hit) }
        else {
          highlightedIdRef.current = highlightedIdRef.current === hit.id ? null : hit.id
          setSelectedNode(hit)
          setShowInfo(true)
        }
      } else {
        highlightedIdRef.current = null; setShowInfo(false); setSelectedNode(null)
      }
    }
  }, [hitTest])

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault()
    const factor = e.deltaY > 0 ? 0.9 : 1.11
    zoomRef.current = Math.max(0.3, Math.min(4, zoomRef.current * factor))
  }, [])

  // 双指捏合缩放
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX
      const dy = e.touches[0].clientY - e.touches[1].clientY
      pinchRef.current = { active: true, lastDist: Math.sqrt(dx*dx+dy*dy) }
    }
  }, [])

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchRef.current.active) {
      const dx = e.touches[0].clientX - e.touches[1].clientX
      const dy = e.touches[0].clientY - e.touches[1].clientY
      const dist = Math.sqrt(dx*dx+dy*dy)
      const scale = dist / pinchRef.current.lastDist
      zoomRef.current = Math.max(0.3, Math.min(4, zoomRef.current * scale))
      pinchRef.current.lastDist = dist
    }
  }, [])

  const handleTouchEnd = useCallback(() => { pinchRef.current.active = false }, [])

  // ── 切换主节点（双击卫星节点）
  const switchMain = useCallback((node: NetworkNode) => {
    const found = filteredSurnames.find(it => it.id === node.id)
    if (found) { setMainId(found.id); setShowInfo(false) }
  }, [filteredSurnames])

  // ── 顶部统计最强关联（networkKey 变化时重算）
  const topRelated = useMemo(() => {
    const sorted = [...edgesRef.current].sort((a,b) => b.strength - a.strength)
    const top = sorted[0]
    if (!top) return null
    const nb = nodesRef.current.find(n => n.id === (top.a === mainId ? top.b : top.a))
    return nb ? { label: nb.label, score: (top.strength * 100).toFixed(0) } : null
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [networkKey, mainId])

  const catBtns: { key: Category; label: string }[] = [
    { key: 'all', label: '全部' }, { key: 'single', label: '单姓' },
    { key: 'compound', label: '复姓' }, { key: 'top', label: '大姓' },
  ]

  const btnBase = 'px-3 py-1.5 rounded-full text-sm font-medium transition-all duration-300 backdrop-blur-sm border'
  const btnActive = 'bg-amber-400/25 border-amber-300/70 text-amber-200'
  const btnInactive = 'bg-white/5 border-white/15 text-slate-400 hover:text-slate-200 hover:border-white/30'

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#08080C]">
      {/* 主 Canvas */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 touch-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => { dragRef.current.active = false }}
        onWheel={handleWheel}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      />

      {/* ── 顶部 UI ────────────────────────────────────────────────── */}
      <div className="absolute top-0 left-0 right-0 z-10 flex flex-col items-center pt-5 pb-3 px-4 gap-3"
        style={{ background: 'linear-gradient(to bottom, rgba(8,8,12,0.9) 0%, transparent 100%)' }}>
        {/* 标题行 */}
        <div className="flex items-center gap-4 w-full max-w-3xl justify-between">
          <button
            className="text-slate-500 hover:text-slate-200 text-sm transition-colors"
            onClick={() => navigate('/')}>← 返回</button>
          <div className="text-center">
            <h1 className="text-white text-xl font-bold tracking-widest">百家姓星云图</h1>
            <p className="text-slate-500 text-xs tracking-wider">姓氏关联关系可视化</p>
          </div>
          {/* 竖/横切换 */}
          <div className="flex gap-1.5">
            {(['radial','horizontal'] as Orientation[]).map(o => (
              <button key={o}
                className={`${btnBase} ${orientation === o ? btnActive : btnInactive} text-xs`}
                onClick={() => setOrientation(o)}>
                {o === 'radial' ? '⊙ 竖向' : '↔ 横向'}
              </button>
            ))}
          </div>
        </div>

        {/* 分类按钮 */}
        <div className="flex gap-2 flex-wrap justify-center">
          {catBtns.map(b => (
            <button key={b.key}
              className={`${btnBase} ${category === b.key ? btnActive : btnInactive}`}
              onClick={() => { setCategory(b.key) }}>
              {b.label}
            </button>
          ))}
          <div className="w-px h-6 bg-white/10 self-center mx-1" />
          {(['simplified','traditional'] as const).map(s => (
            <button key={s}
              className={`${btnBase} ${scriptMode === s ? btnActive : btnInactive} text-xs`}
              onClick={() => setScriptMode(s)}>
              {s === 'simplified' ? '简' : '繁'}
            </button>
          ))}
        </div>
      </div>

      {/* ── 左下角统计面板 ──────────────────────────────────────────── */}
      <div className="absolute bottom-6 left-4 z-10 rounded-2xl px-4 py-3 max-w-[220px]"
        style={{ background: 'rgba(10,10,20,0.72)', border: '1px solid rgba(255,255,255,0.08)', backdropFilter: 'blur(12px)' }}>
        <div className="flex items-center gap-2 mb-2">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-300 flex-shrink-0" />
          <span className="text-amber-200 font-bold text-base tracking-wider">{mainItem ? label(mainItem, scriptMode) : '—'}</span>
        </div>
        <div className="space-y-1 text-xs text-slate-400">
          <div className="flex justify-between">
            <span>关联姓氏</span>
            <span className="text-slate-200">{edgesRef.current.length} 个</span>
          </div>
          {topRelated && (
            <div className="flex justify-between">
              <span>关联度最高</span>
              <span className="text-sky-300">{topRelated.label} {topRelated.score}%</span>
            </div>
          )}
          {mainItem?.population_rank && (
            <div className="flex justify-between">
              <span>人口参考排名</span>
              <span className="text-slate-200">第 {mainItem.population_rank} 位</span>
            </div>
          )}
          {mainItem?.junwang.length ? (
            <div className="flex justify-between gap-2">
              <span className="flex-shrink-0">郡望</span>
              <span className="text-slate-300 text-right">{mainItem.junwang.slice(0,2).join('、')}</span>
            </div>
          ) : null}
        </div>
        {/* 图例 */}
        <div className="mt-3 pt-2 border-t border-white/8 space-y-1 text-xs">
          {[
            { color:'#FF6E6E', label:'同源姓氏' },
            { color:'#9B7FFF', label:'同郡望' },
            { color:'#60A5FA', label:'同部首/弱关联' },
          ].map(l => (
            <div key={l.label} className="flex items-center gap-2">
              <span className="w-5 h-0.5 rounded-full flex-shrink-0" style={{ background: l.color }} />
              <span className="text-slate-500">{l.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* ── 姓氏信息卡片（右侧浮层） ────────────────────────────────── */}
      <div
        className="absolute top-1/2 right-4 -translate-y-1/2 z-20 max-w-[240px] w-56 rounded-2xl overflow-hidden transition-all duration-300"
        style={{
          opacity: showInfo && selectedNode ? 1 : 0,
          pointerEvents: showInfo && selectedNode ? 'auto' : 'none',
          transform: `translateY(-50%) translateX(${showInfo && selectedNode ? '0' : '20px'})`,
          background: 'rgba(10,10,22,0.82)',
          border: '1px solid rgba(255,255,255,0.10)',
          backdropFilter: 'blur(16px)',
        }}>
        {selectedNode && (
          <div className="p-4 space-y-3">
            {/* 姓氏名 + 拼音 */}
            <div className="flex items-baseline justify-between">
              <span className="text-white text-2xl font-bold">{selectedNode.label}</span>
              <span className="text-slate-400 text-xs ml-2">{selectedNode.pinyin}</span>
            </div>
            {/* 类型标签 */}
            <div className="flex gap-1.5 flex-wrap">
              {selectedNode.is_compound
                ? <span className="rounded-full bg-purple-500/20 text-purple-300 text-xs px-2 py-0.5 border border-purple-400/30">复姓</span>
                : <span className="rounded-full bg-sky-500/20 text-sky-300 text-xs px-2 py-0.5 border border-sky-400/30">单姓</span>}
              {selectedNode.population_rank && selectedNode.population_rank <= 20 && (
                <span className="rounded-full bg-amber-500/20 text-amber-300 text-xs px-2 py-0.5 border border-amber-400/30">大姓</span>
              )}
            </div>
            {/* 起源 */}
            {selectedNode.origin_summary && (
              <p className="text-slate-300 text-xs leading-relaxed line-clamp-4">
                {selectedNode.origin_summary}
              </p>
            )}
            {/* 郡望 */}
            {selectedNode.junwang.length > 0 && (
              <div>
                <p className="text-slate-500 text-xs mb-1">郡望</p>
                <div className="flex flex-wrap gap-1">
                  {selectedNode.junwang.slice(0,3).map(j => (
                    <span key={j} className="text-xs bg-white/6 border border-white/10 rounded px-1.5 py-0.5 text-slate-300">{j}</span>
                  ))}
                </div>
              </div>
            )}
            {/* 堂号 */}
            {selectedNode.tanghao.length > 0 && (
              <div>
                <p className="text-slate-500 text-xs mb-1">堂号</p>
                <div className="flex flex-wrap gap-1">
                  {selectedNode.tanghao.slice(0,3).map(t => (
                    <span key={t} className="text-xs bg-amber-400/10 border border-amber-400/20 rounded px-1.5 py-0.5 text-amber-300">{t}</span>
                  ))}
                </div>
              </div>
            )}
            {/* 代表人物 */}
            {selectedNode.famous_people[0] && (
              <div>
                <p className="text-slate-500 text-xs mb-1">代表人物</p>
                <p className="text-slate-300 text-xs">
                  {selectedNode.famous_people[0].name}
                  {selectedNode.famous_people[0].dynasty ? ` · ${selectedNode.famous_people[0].dynasty}` : ''}
                </p>
              </div>
            )}
            {/* 操作按钮 */}
            <div className="flex gap-2 pt-1">
              {!selectedNode.isMain && (
                <button
                  className="flex-1 rounded-lg bg-amber-400/15 border border-amber-400/30 text-amber-300 text-xs py-1.5 hover:bg-amber-400/25 transition-colors"
                  onClick={() => switchMain(selectedNode)}>
                  设为核心
                </button>
              )}
              <button
                className="flex-1 rounded-lg bg-white/5 border border-white/10 text-slate-400 text-xs py-1.5 hover:bg-white/10 transition-colors"
                onClick={() => { setShowInfo(false) }}>
                关闭
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── 右下角提示 ──────────────────────────────────────────────── */}
      <div className="absolute bottom-6 right-4 z-10 text-xs text-slate-600 text-right leading-relaxed">
        <p>点击节点查看详情</p>
        <p>「设为核心」切换主姓氏</p>
        <p>拖拽 · 滚轮缩放</p>
      </div>
    </div>
  )
}
