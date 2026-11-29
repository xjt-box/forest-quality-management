import { useCallback, useEffect, useRef, useState } from 'react'
import { Modal } from 'antd'

const CANVAS_W = 520
const CANVAS_H = 220

export interface SignaturePadProps {
  open: boolean
  onCancel: () => void
  onConfirm: (dataUrl: string) => void
}

/** 电子签名弹窗：canvas 鼠标手写（中点二次贝塞尔平滑）、点击出点、清除重签、确认导出 dataURL */
export function SignaturePad({ open, onCancel, onConfirm }: SignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawingRef = useRef(false)
  const lastRef = useRef<{ x: number; y: number } | null>(null)
  const midRef = useRef<{ x: number; y: number } | null>(null)
  const [hasStroke, setHasStroke] = useState(false)

  const clear = useCallback(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    setHasStroke(false)
  }, [])

  // 打开时初始化白板
  useEffect(() => {
    if (!open) return
    const t = window.setTimeout(clear, 0)
    return () => window.clearTimeout(t)
  }, [open, clear])

  const posOf = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    const w = rect.width || canvas.width
    const h = rect.height || canvas.height
    return {
      x: ((e.clientX - rect.left) / w) * canvas.width,
      y: ((e.clientY - rect.top) / h) * canvas.height,
    }
  }, [])

  const startStroke = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')
      if (!canvas || !ctx) return
      e.preventDefault()
      try {
        canvas.setPointerCapture(e.pointerId)
      } catch {
        /* 忽略不支持的情况 */
      }
      drawingRef.current = true
      lastRef.current = posOf(e)
      midRef.current = posOf(e)
      // 单击即出点：短暂按住也有墨迹
      ctx.fillStyle = '#1a1a1a'
      ctx.beginPath()
      ctx.arc(lastRef.current.x, lastRef.current.y, 1.3, 0, Math.PI * 2)
      ctx.fill()
      setHasStroke(true)
    },
    [posOf],
  )

  const moveStroke = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!drawingRef.current) return
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')
      if (!canvas || !ctx) return
      const cur = posOf(e)
      const prev = lastRef.current
      const prevMid = midRef.current
      if (!prev || !prevMid) return
      const mid = { x: (prev.x + cur.x) / 2, y: (prev.y + cur.y) / 2 }
      ctx.strokeStyle = '#1a1a1a'
      ctx.lineWidth = 2.6
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      ctx.moveTo(prevMid.x, prevMid.y)
      ctx.quadraticCurveTo(prev.x, prev.y, mid.x, mid.y)
      ctx.stroke()
      lastRef.current = cur
      midRef.current = mid
    },
    [posOf],
  )

  const endStroke = useCallback(() => {
    drawingRef.current = false
    lastRef.current = null
    midRef.current = null
  }, [])

  return (
    <Modal
      title="持证人电子签名"
      open={open}
      onCancel={onCancel}
      footer={null}
      width={CANVAS_W + 48}
      destroyOnHidden
    >
      <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--text-dim)' }}>
        请在下方白板内手写签名（鼠标按住拖拽）。签名即代表对设计说明书 v1.0 负责。
      </p>
      <div className="sign-canvas-wrap">
        <canvas
          ref={canvasRef}
          width={CANVAS_W}
          height={CANVAS_H}
          onPointerDown={startStroke}
          onPointerMove={moveStroke}
          onPointerUp={endStroke}
          onPointerLeave={endStroke}
          onPointerCancel={endStroke}
        />
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
        <button type="button" className="wb-btn btn-press" onClick={clear} disabled={!hasStroke}>
          清除重签
        </button>
        <button
          type="button"
          className="wb-btn primary btn-press"
          disabled={!hasStroke}
          onClick={() => {
            const canvas = canvasRef.current
            if (canvas) onConfirm(canvas.toDataURL('image/png'))
          }}
        >
          确认签名
        </button>
      </div>
    </Modal>
  )
}
