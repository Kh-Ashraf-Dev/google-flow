import { useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'

// The crop box, in fractions of the image's width and height.
type Box = { x: number; y: number; width: number; height: number }
type Corner = 'nw' | 'ne' | 'sw' | 'se'
type Props = { url: string; onSave: (file: Blob) => Promise<void>; onClose: () => void }

const INITIAL: Box = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }
// A ratio is whole numbers, so the saved crop can be exactly that ratio in pixels.
const RATIOS: { label: string; w: number; h: number }[] = [
  { label: 'Free', w: 0, h: 0 },
  { label: 'Square', w: 1, h: 1 },
  { label: '16:9', w: 16, h: 9 },
  { label: '9:16', w: 9, h: 16 },
]
const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se']
// The smallest box, as a fraction of the image.
const MIN = 0.05
const clamp = (n: number, max: number) => Math.min(Math.max(n, 0), Math.max(max, 0))
const between = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max)

function encode(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((file) => file ? resolve(file) : reject(new Error('Could not create the cropped image.')), type, quality)
  })
}

export function CropImage({ url, onSave, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointerId: number; x: number; y: number; box: Box; corner?: Corner } | null>(null)
  const [box, setBox] = useState<Box>(INITIAL)
  const [ratioIndex, setRatioIndex] = useState(0)
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const ratio = RATIOS[ratioIndex]
  const locked = ratio.w > 0

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  // Width ÷ height of the box in fractions, for the locked ratio on this image.
  function boxRatio() {
    const source = image.current
    return source && locked ? (ratio.w / ratio.h) * source.naturalHeight / source.naturalWidth : 0
  }
  // The biggest box width the locked ratio allows on this image.
  const maxWidth = (k: number) => Math.min(1, k)

  function chooseRatio(index: number) {
    const source = image.current
    if (!source || !ready) return
    setRatioIndex(index)
    const next = RATIOS[index]
    if (!next.w) return
    const k = (next.w / next.h) * source.naturalHeight / source.naturalWidth
    // Start at 80% of the biggest box, so it's plain that the box can be moved and resized.
    const width = maxWidth(k) * 0.8
    const height = width / k
    setBox({ x: (1 - width) / 2, y: (1 - height) / 2, width, height })
  }

  // Free ratio: one side at a time, from the sliders.
  function resize(axis: 'width' | 'height', fraction: number) {
    setBox((previous) => {
      const width = axis === 'width' ? fraction : previous.width
      const height = axis === 'height' ? fraction : previous.height
      return {
        x: clamp(previous.x + (previous.width - width) / 2, 1 - width),
        y: clamp(previous.y + (previous.height - height) / 2, 1 - height),
        width, height,
      }
    })
  }

  // Locked ratio: the size slider scales the box around its center.
  function scale(fraction: number) {
    const k = boxRatio()
    if (!k) return
    setBox((previous) => {
      const width = Math.max(MIN, maxWidth(k) * fraction)
      const height = width / k
      return {
        x: clamp(previous.x + (previous.width - width) / 2, 1 - width),
        y: clamp(previous.y + (previous.height - height) / 2, 1 - height),
        width, height,
      }
    })
  }

  function startDrag(event: PointerEvent<HTMLDivElement>, corner?: Corner) {
    if (saving || event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, box, corner }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current
    const bounds = preview.current?.getBoundingClientRect()
    if (!start || !bounds || start.pointerId !== event.pointerId || !bounds.width || !bounds.height) return
    if (!start.corner) {
      setBox({
        ...start.box,
        x: clamp(start.box.x + (event.clientX - start.x) / bounds.width, 1 - start.box.width),
        y: clamp(start.box.y + (event.clientY - start.y) / bounds.height, 1 - start.box.height),
      })
      return
    }
    // A corner moves; the opposite corner stays put.
    const { corner, box: b } = start
    const sx = corner.includes('e') ? 1 : -1
    const sy = corner.includes('s') ? 1 : -1
    const ax = sx > 0 ? b.x : b.x + b.width
    const ay = sy > 0 ? b.y : b.y + b.height
    const px = between((event.clientX - bounds.left) / bounds.width, 0, 1)
    const py = between((event.clientY - bounds.top) / bounds.height, 0, 1)
    const roomX = sx > 0 ? 1 - ax : ax
    const roomY = sy > 0 ? 1 - ay : ay
    let width = between(sx * (px - ax), MIN, roomX)
    let height = between(sy * (py - ay), MIN, roomY)
    const k = boxRatio()
    if (k) {
      // Follow whichever way the pointer went further, and keep the ratio inside the image.
      width = between(Math.max(width, height * k), MIN, Math.min(roomX, roomY * k))
      height = width / k
    }
    setBox({ x: sx > 0 ? ax : ax - width, y: sy > 0 ? ay : ay - height, width, height })
  }

  async function save() {
    const source = image.current
    if (!source || !ready || saving) return
    setSaving(true)
    setError('')
    try {
      const W = source.naturalWidth
      const H = source.naturalHeight
      const x = Math.min(W - 1, Math.round(box.x * W))
      const y = Math.min(H - 1, Math.round(box.y * H))
      let width = Math.max(1, Math.min(W - x, Math.round(box.width * W)))
      let height = Math.max(1, Math.min(H - y, Math.round(box.height * H)))
      if (locked) {
        // Whole steps of the ratio (16×9 pixels for 16:9), so the file is exactly that ratio.
        const steps = Math.max(1, Math.min(Math.floor(width / ratio.w), Math.floor(height / ratio.h)))
        width = steps * ratio.w
        height = steps * ratio.h
      }
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Could not open the crop canvas.')
      context.drawImage(source, x, y, width, height, 0, 0, width, height)
      const maxBytes = 20 * 1024 * 1024
      let file = await encode(canvas, 'image/png')
      if (file.size > maxBytes) file = await encode(canvas, 'image/webp', 0.9)
      if (file.size > maxBytes) throw new Error('The crop is larger than 20 MB. Select a smaller area.')
      await onSave(file)
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  const source = image.current
  const pixels = source && ready ? (() => {
    const width = Math.round(box.width * source.naturalWidth)
    const height = Math.round(box.height * source.naturalHeight)
    if (!locked) return `${width} × ${height}`
    const steps = Math.max(1, Math.min(Math.floor(width / ratio.w), Math.floor(height / ratio.h)))
    return `${steps * ratio.w} × ${steps * ratio.h}`
  })() : ''
  const k = ready ? boxRatio() : 0

  return (
    <dialog className="crop-dialog" ref={dialog} aria-labelledby="crop-title" onCancel={(event) => {
      event.preventDefault()
      if (!saving) onClose()
    }}>
      <h2 id="crop-title">Crop image</h2>
      <div className="seg" aria-label="Crop aspect ratio">
        {RATIOS.map((option, index) => (
          <button type="button" key={option.label} disabled={!ready || saving}
            className={ratioIndex === index ? 'on' : ''} aria-pressed={ratioIndex === index}
            onClick={() => chooseRatio(index)}>{option.label}</button>
        ))}
      </div>
      <div className="crop-stage">
        <div className="crop-preview" ref={preview}>
          <img ref={image} src={url} alt="Image to crop" draggable={false} onLoad={() => setReady(true)}
            onError={() => setError('The image could not be loaded.')} />
          {ready && <div className="crop-selection" aria-hidden="true"
            style={{ left: box.x * 100 + '%', top: box.y * 100 + '%', width: box.width * 100 + '%', height: box.height * 100 + '%' }}
            onPointerDown={(event) => startDrag(event)}
            onPointerMove={move}
            onLostPointerCapture={() => { drag.current = null }}>
            {CORNERS.map((corner) => (
              <div key={corner} className={`crop-handle ${corner}`}
                onPointerDown={(event) => startDrag(event, corner)}
                onPointerMove={move}
                onLostPointerCapture={() => { drag.current = null }} />
            ))}
          </div>}
        </div>
      </div>
      <div className="crop-controls">
        {locked ? (
          <label>Size<input type="range" min="10" max="100" step="1" value={k ? Math.round(box.width / maxWidth(k) * 100) : 100}
            disabled={!ready || saving} onChange={(event) => scale(Number(event.target.value) / 100)} /></label>
        ) : <>
          <label>Width<input type="range" min="10" max="100" step="1" value={Math.round(box.width * 100)}
            disabled={!ready || saving} onChange={(event) => resize('width', Number(event.target.value) / 100)} /></label>
          <label>Height<input type="range" min="10" max="100" step="1" value={Math.round(box.height * 100)}
            disabled={!ready || saving} onChange={(event) => resize('height', Number(event.target.value) / 100)} /></label>
        </>}
        <label>Horizontal position<input type="range" min="0" max="100"
          value={box.width < 1 ? Math.round(box.x / (1 - box.width) * 100) : 0}
          disabled={!ready || saving || box.width >= 0.999}
          onChange={(event) => setBox({ ...box, x: Number(event.target.value) / 100 * (1 - box.width) })} /></label>
        <label>Vertical position<input type="range" min="0" max="100"
          value={box.height < 1 ? Math.round(box.y / (1 - box.height) * 100) : 0}
          disabled={!ready || saving || box.height >= 0.999}
          onChange={(event) => setBox({ ...box, y: Number(event.target.value) / 100 * (1 - box.height) })} /></label>
      </div>
      {pixels && <div className="faint small num crop-size">Drag the box to move it, or a corner to resize · {pixels} px</div>}
      {error && <div className="error-text" role="alert">{error}</div>}
      <div className="row">
        <button className="btn sm secondary" disabled={saving} onClick={() => { setRatioIndex(0); setBox({ x: 0, y: 0, width: 1, height: 1 }) }}>Reset</button>
        <div className="spacer" />
        <button className="btn sm secondary" disabled={saving} onClick={onClose}>Cancel</button>
        <button className="btn sm" disabled={!ready || saving} onClick={save}>{saving ? 'Saving…' : 'Save crop'}</button>
      </div>
    </dialog>
  )
}
