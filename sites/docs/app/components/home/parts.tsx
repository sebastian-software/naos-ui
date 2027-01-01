// The pieces the home page's story is set from: photos, stops on the cord, code tablets, slips.

import { useEffect, useRef, useState, type ReactNode } from "ardo/react"
import { StationLabel } from "kerameikos/ui"

import { withBase } from "../../site"
import { Wall } from "./BuildingSite"
import { FRONT } from "./masonry/site"

type PhotoProps = {
  alt: string
  className?: string
  eager?: boolean
  height: number
  /** The file's name in public/home/photos, without width and extension. */
  name: string
  sizes?: string
  /** The widths the photo is stored in; the first is also there as a JPEG. */
  widths: number[]
}

export function Photo({ alt, className, eager, height, name, sizes, widths }: PhotoProps) {
  const file = (width: number, type: string) => withBase(`home/photos/${name}-${width}.${type}`)
  return (
    <picture className={className}>
      <source
        type="image/avif"
        sizes={sizes}
        srcSet={widths.map((width) => `${file(width, "avif")} ${width}w`).join(", ")}
      />
      <img
        src={file(widths[0], "jpg")}
        alt={alt}
        width={widths[0]}
        height={height}
        decoding="async"
        fetchPriority={eager ? "high" : undefined}
        loading={eager ? undefined : "lazy"}
      />
    </picture>
  )
}

type StopProps = {
  bridge?: ReactNode
  /** Content below the two columns. */
  below?: ReactNode
  children: ReactNode
  id: string
  media: ReactNode
  name: string
  number: number
  /** Where the text stands. The cord follows it and always comes back to the left. */
  side: "left" | "right"
  title: ReactNode
  /** The courses of the wall the cord crosses on its way to this stop. */
  wall?: number
}

const NUMERALS = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"]

/** The label of a stop. It fills when the reader arrives; without script it is always filled. */
export function StopLabel({
  name,
  number,
  tone,
}: {
  name: string
  number: number
  tone?: "clay" | "light"
}) {
  const label = useRef<HTMLDivElement>(null)
  const [reached, setReached] = useState(true)

  useEffect(() => {
    const element = label.current
    if (!element || matchMedia("(prefers-reduced-motion: reduce)").matches) return
    if (element.getBoundingClientRect().top < innerHeight * FRONT) return
    setReached(false)
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        setReached(true)
        observer.disconnect()
      },
      // Where the plumb bob hangs.
      { rootMargin: `0px 0px ${(FRONT - 1) * 100}% 0px` },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={label} className="stop__label" data-reached={reached ? "" : undefined}>
      <StationLabel
        numeral={NUMERALS[number]}
        name={name}
        spoken={`Stop ${number}: `}
        dock="calc(-1 * var(--cord-gap))"
        tone={tone}
        reached={reached}
      />
    </div>
  )
}

/** The cord changes sides: down, across, down, held by a pin at each corner. */
function Turn({ to, wall }: { to: "left" | "right"; wall?: number }) {
  return (
    <div className={`turn turn--${to} ${wall ? "turn--walled" : ""}`} aria-hidden="true">
      {wall ? <Wall courses={wall} /> : null}
      <span className="turn__cord" data-cord="turn" />
    </div>
  )
}

export function Stop({
  below,
  bridge,
  children,
  id,
  media,
  name,
  number,
  side,
  title,
  wall,
}: StopProps) {
  return (
    <section className={`stop stop--${side}`} id={id} aria-labelledby={`${id}-title`}>
      {side === "right" ? <Turn to="right" wall={wall} /> : null}
      <div className="stop__columns" data-cord="run">
        <div className="stop__text">
          {bridge ? <p className="bridge">{bridge}</p> : null}
          <StopLabel name={name} number={number} />
          <h2 id={`${id}-title`}>{title}</h2>
          {children}
        </div>
        <div className="stop__media">{media}</div>
      </div>
      {side === "right" ? <Turn to="left" /> : null}
      {below ? (
        <div className="stop__below" data-cord="run">
          {below}
        </div>
      ) : null}
    </section>
  )
}

/** What the component is at this stop, as a cut block that sits on the cord. */
export function Block({ children, label }: { children: ReactNode; label: string }) {
  return (
    <p className="block">
      <span className="block__label">{label}</span>
      <code>{children}</code>
    </p>
  )
}

const TOKENS =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("[^"\n]*"|'[^'\n]*'|`[^`]*`)|(<\/?[a-z][\w-]*)|\b(import|export|from|function|const|return|class|extends|new|static|this|if|satisfies|type|as)\b/g

/** Colors comments, strings, tags and keywords. The code itself stays as it was written. */
function highlight(code: string): ReactNode[] {
  const parts: ReactNode[] = []
  let end = 0
  for (const match of code.matchAll(TOKENS)) {
    if (match.index > end) parts.push(code.slice(end, match.index))
    const kind = match[1] ? "c" : match[2] ? "s" : match[3] ? "t" : "k"
    parts.push(
      <span key={match.index} className={`tk-${kind}`}>
        {match[0]}
      </span>,
    )
    end = match.index + match[0].length
  }
  parts.push(code.slice(end))
  return parts
}

type TabletProps = { caption: ReactNode; children: string; className?: string; label?: string }

/** Code on a wax tablet in its wooden frame. */
export function Tablet({ caption, children, className = "", label }: TabletProps) {
  return (
    <figure className={`tablet ${className}`}>
      <figcaption>{caption}</figcaption>
      <pre tabIndex={0} aria-label={label}>
        <code>{highlight(children)}</code>
      </pre>
    </figure>
  )
}

export function Note({
  children,
  className = "",
  title,
}: {
  children: ReactNode
  className?: string
  title: string
}) {
  return (
    <aside className={`note ${className}`}>
      <p className="note__title">{title}</p>
      {children}
    </aside>
  )
}

export function Also({ children }: { children: ReactNode }) {
  return <div className="also">{children}</div>
}

export function AlsoItem({ children, title }: { children: ReactNode; title: string }) {
  return (
    <div className="also__item">
      <h3>{title}</h3>
      {children}
    </div>
  )
}

export function kilobytes(bytes: number): string {
  return `${(bytes / 1000).toFixed(1)} kB`
}
