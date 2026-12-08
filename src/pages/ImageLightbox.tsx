// A full-size view of an image over the gallery. Esc or a click outside the image closes it;
// the arrow keys step through the other images in the gallery.
import { useEffect, useRef } from 'react'
import { downloadName } from '../api.ts'

export type LightboxImage = { id: number; url: string; mime: string; name: string | null }
type Props = { images: LightboxImage[]; index: number; onIndex: (index: number) => void; onClose: () => void }

export function ImageLightbox({ images, index, onIndex, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const image = images[index]
  const hasPrevious = index > 0
  const hasNext = index < images.length - 1

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  if (!image) return null
  return (
    <dialog className="lightbox" ref={dialog} aria-label={image.name ? `Image @${image.name}` : 'Image'}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget || (event.target as Element).classList.contains('lightbox-stage')) onClose() }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' && hasPrevious) { event.preventDefault(); onIndex(index - 1) }
        if (event.key === 'ArrowRight' && hasNext) { event.preventDefault(); onIndex(index + 1) }
      }}>
      <div className="lightbox-bar">
        <span className="small faint num">{index + 1} / {images.length}{image.name ? ` · @${image.name}` : ''}</span>
        <div className="spacer" />
        <a className="btn sm secondary" href={image.url} download={downloadName(image)}>Download</a>
        <button className="btn sm secondary" onClick={onClose} title="Close (Esc)" autoFocus>✕ Close</button>
      </div>
      <div className="lightbox-stage">
        <button className="lightbox-nav prev" aria-label="Previous image (←)" disabled={!hasPrevious} onClick={() => onIndex(index - 1)}>‹</button>
        <img key={image.url} src={image.url} alt={image.name ?? ''} draggable={false} />
        <button className="lightbox-nav next" aria-label="Next image (→)" disabled={!hasNext} onClick={() => onIndex(index + 1)}>›</button>
      </div>
    </dialog>
  )
}
