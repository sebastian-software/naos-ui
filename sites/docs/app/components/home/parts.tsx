// The pieces the home page's story is set from: photos, stops, code tablets, slips.

import type { ReactNode } from "ardo/react"
import { StationLabel } from "kerameikos/ui"

import { withBase } from "../../site"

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
  /** Where the text stands on a wide page. */
  side: "left" | "right"
  title: ReactNode
}

const NUMERALS = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"]

/** The label of a stop, docked to the left of its text. */
export function StopLabel({
  name,
  number,
  tone,
}: {
  name: string
  number: number
  tone?: "clay" | "light"
}) {
  return (
    <div className="stop__label">
      <StationLabel
        numeral={NUMERALS[number]}
        name={name}
        spoken={`Stop ${number}: `}
        dock="calc(-1 * var(--hang))"
        tone={tone}
      />
    </div>
  )
}

export function Stop({ below, bridge, children, id, media, name, number, side, title }: StopProps) {
  return (
    <section className={`stop stop--${side}`} id={id} aria-labelledby={`${id}-title`}>
      <div className="stop__columns">
        <div className="stop__text">
          {bridge ? <p className="bridge">{bridge}</p> : null}
          <StopLabel name={name} number={number} />
          <h2 id={`${id}-title`}>{title}</h2>
          {children}
        </div>
        <div className="stop__media">{media}</div>
      </div>
      {below ? <div className="stop__below">{below}</div> : null}
    </section>
  )
}

/** What the component is at this stop, as a cut block. */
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
