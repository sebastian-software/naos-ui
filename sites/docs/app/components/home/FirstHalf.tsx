// The hero and stops I to V: from the component's source to a tag on somebody else's page.

import { Sign, Surface } from "kerameikos/ui"

import element from "../../data/home-element.json"
import widgetSize from "../../data/widget-size.json"
import { REPOSITORY, withBase } from "../../site"
import { Stand } from "./BuildingSite"
import { Also, AlsoItem, Block, kilobytes, Note, Photo, Stop, StopLabel, Tablet } from "./parts"
import { Recipes } from "./Recipes"
import { WithoutScript } from "./Workbench"

function weight(name: string): string {
  const row = widgetSize.rows.find((candidate) => candidate.name === name)
  if (!row) throw new Error(`widget-size.json has no row for ${name}.`)
  return kilobytes(row.gzip)
}

const measuredOn = new Date(widgetSize.measuredAt).toLocaleDateString("en-US", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
  year: "numeric",
})

export function Opening() {
  return (
    <section className="opening" aria-labelledby="opening-title">
      <div className="opening__text">
        <p className="label">React-style components for classic CMS pages</p>
        <h1 id="opening-title">
          Write TSX. <em>Place a tag.</em>
        </h1>
        <p className="lede">
          You think in components. The site runs on WordPress, TYPO3, Drupal, or Shopify, and it’s
          going to stay there. Naos compiles the TSX you write into native HTML elements. Editors
          place them like any other tag, and visitors download a few kilobytes, not a framework.
        </p>
        <p className="actions">
          <a className="btn" href={withBase("guide/getting-started/")}>
            Build your first element
          </a>
          <a className="btn btn--quiet" href="#written">
            Follow one block <span aria-hidden="true">↓</span>
          </a>
        </p>
        <p className="fineprint">
          Naos 2 is out. Open source under Apache-2.0. Runs in current Chrome, Edge, Firefox, and
          Safari.
        </p>
      </div>
      <figure className="opening__photo">
        <Photo
          eager
          name="fitting"
          widths={[1100, 2000]}
          height={733}
          sizes="(min-width: 960px) 56vw, 100vw"
          alt="A stonemason in a linen tunic checks a freshly cut limestone block with an iron square. Behind him stands the unfinished wall it is meant for."
        />
      </figure>
      <div className="slip">
        <p className="label">One tag, any page</p>
        <p className="slip__tag">
          <code>
            &lt;acme-wall-
            <wbr />
            calculator&gt;
          </code>
        </p>
        <ul>
          <li>
            <b>WordPress</b> in a Custom HTML block
          </li>
          <li>
            <b>TYPO3</b> in an HTML content element
          </li>
          <li>
            <b>Drupal</b> in a text format that allows it
          </li>
          <li>
            <b>Shopify</b> in a theme section
          </li>
          <li>
            <b>HTML</b> anywhere in the body
          </li>
        </ul>
      </div>
      <div className="turn opening__drop" aria-hidden="true">
        <span className="turn__cord" data-cord="turn" />
      </div>
    </section>
  )
}

const ROSETTA = [
  ["const [n, setN] = useState(0)", "const n = state(0)"],
  ["n, setN(5)", "n(), n.set(5)"],
  ["useMemo(() => n * 2, [n])", "computed(() => n() * 2)"],
  ["useEffect(() => { … }, [n])", "effect(() => { … })"],
  ["{open && <Panel />}", "<Show when={open()}><Panel /></Show>"],
  ["{children}", "<slot />"],
  ["onSelect(id)", 'const select = event<string>("select")'],
]

function Written() {
  return (
    <Stop
      id="written"
      number={1}
      name="Written"
      side="left"
      bridge="This page follows one small component, from your editor to a visitor on a site you didn’t build. Six stops."
      title="It starts as the component you’d write anyway."
      media={
        <>
          <Tablet caption="wall-calculator.wc.tsx, the whole component">{element.source}</Tablet>
          <Note title="What’s missing here" className="note--corner">
            <p>
              No dependency arrays. No <code>createRoot</code>, no container <code>div</code>, no
              code that reads <code>data-</code> attributes.
            </p>
          </Note>
        </>
      }
      below={
        <Also>
          <AlsoItem title="Props become attributes">
            <p>
              <code>price?: number</code> is a typed property in your code and{" "}
              <code>price="7.50"</code> in the page. Naos converts between the two.
            </p>
          </AlsoItem>
          <AlsoItem title="CSS stays CSS">
            <p>
              Styles sit in a file next to the component. All instances on a page share one
              stylesheet.
            </p>
            <Sign href={withBase("guide/styling-and-dsd/")}>Styling</Sign>
          </AlsoItem>
          <AlsoItem title="Different on purpose">
            <p>
              It’s a strict subset of TSX, not a React clone: no hooks, no fragments, and no React
              components inside.
            </p>
            <Sign href={withBase("reference/compiler-limitations/")}>
              What the compiler accepts
            </Sign>
          </AlsoItem>
        </Also>
      }
    >
      <p>
        A stone yard wants a calculator on its website: how long, how high, how many blocks. You
        write a typed function that returns JSX, with props, state, and an event handler or two.
      </p>
      <p>
        The one new habit is state. <code>state()</code> gives you a value you call to read and set
        to change. The function runs once, and after that only what depends on the value updates.
      </p>
      <Sign href={withBase("guide/authoring/")}>The authoring guide</Sign>
      <Block label="In your editor">WallCalculator()</Block>
      <div className="rosetta">
        <h3>You already know most of it</h3>
        <table>
          <thead>
            <tr>
              <th scope="col">In React</th>
              <th scope="col">In Naos</th>
            </tr>
          </thead>
          <tbody>
            {ROSETTA.map(([from, to]) => (
              <tr key={from}>
                <td>
                  <code>{from}</code>
                </td>
                <td>
                  <code>{to}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Stop>
  )
}

function Compiled() {
  return (
    <Stop
      id="compiled"
      number={2}
      name="Compiled"
      side="right"
      wall={2}
      bridge="So far it’s TypeScript, and no browser reads that. Something has to turn it into a thing a page can hold."
      title="The build turns it into an element the browser knows."
      media={
        <Photo
          name="tools"
          widths={[1100]}
          height={733}
          className="photo photo--bleed"
          alt="A rough limestone block, a chisel, a wooden mallet, and an iron square laid out on a stone slab, seen from above."
        />
      }
      below={
        <div className="pair">
          <Tablet caption="Compiler output, shortened: somebody moves the length slider">
            {element.lengthUpdate}
          </Tablet>
          <Tablet
            caption="And if you slip back into React, the build says so"
            className="tablet--prose"
          >
            {element.reactHabitError}
          </Tablet>
        </div>
      }
    >
      <p>
        Naos reads the component while you build and works out which value ends up in which place.
        What it writes is a plain custom element class that updates exactly those places.
      </p>
      <p>
        So there’s no virtual DOM to ship, nothing to diff, and no component function to run again.
        The parts all elements share, a small kernel, are tree-shaken to what you use.
      </p>
      <p>
        The compiler is written in Rust and installs as a prebuilt package. In your project it’s a
        Vite plugin and one line of config.
      </p>
      <Sign href={withBase("how-it-works/overview/")}>How Naos works, with pictures</Sign>
      <Block label="After the build">class extends HTMLElement</Block>
    </Stop>
  )
}

function Weighed() {
  const heaviest = Math.max(...widgetSize.rows.map((row) => row.gzip))
  return (
    <Surface
      as="section"
      tone="clay"
      className="weighed"
      id="weighed"
      aria-labelledby="weighed-title"
    >
      <div className="weighed__inner" data-cord="run">
        <div className="weighed__text">
          <StopLabel name="Weighed" number={3} tone="light" />
          <h2 id="weighed-title">
            {weight("Naos")}. <em>Everything included.</em>
          </h2>
          <p>
            React is worth its weight when it runs the whole app. On a page that’s otherwise
            finished HTML, it’s {weight("React")} for two sliders and a sum.
          </p>
          <p>
            We built the same calculator four times and weighed what a visitor downloads: component,
            styles, and whatever the tool needs to run it.
          </p>
        </div>
        <div className="scale">
          <table>
            <caption>One calculator, minified and gzipped. Shorter is better.</caption>
            <tbody>
              {widgetSize.rows.map((row) => (
                <tr key={row.name} data-us={row.name === "Naos" ? "" : undefined}>
                  <th scope="row">
                    {row.name} <small>{row.version}</small>
                  </th>
                  <td>
                    <span
                      className="scale__bar"
                      style={{ width: `${(row.gzip / heaviest) * 100}%` }}
                      aria-hidden="true"
                    />
                    <b>{kilobytes(row.gzip)}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="fineprint">
            Measured on {measuredOn}, Vite production build, one module per tool.{" "}
            <a href={`${REPOSITORY}/tree/main/benchmarks/widget`}>Source and script</a>
          </p>
        </div>
        <Also>
          <AlsoItem title="Read it fairly">
            <p>
              Preact and Lit are close. There the difference is how you write the component and what
              the compiler checks, not the download.
            </p>
          </AlsoItem>
          <AlsoItem title="The second one is cheaper">
            <p>
              The kernel comes along once. Bundle several elements together and each further one
              adds only its own code.
            </p>
          </AlsoItem>
          <AlsoItem title="And once it runs?">
            <p>
              In our benchmark suite Naos needs 1.23 times as long as hand-written JavaScript, React
              1.68 times.
            </p>
            <Sign href={withBase("how-it-works/measuring/")}>How we measure</Sign>
          </AlsoItem>
        </Also>
      </div>
    </Surface>
  )
}

function Placed() {
  return (
    <Stop
      id="placed"
      number={4}
      name="Placed"
      side="left"
      bridge="One file, a few kilobytes. Now it leaves your hands and goes to the people who fill the site."
      title="Your editors get a tag. They know what to do with tags."
      media={
        <div className="proof">
          <figure>
            <picture>
              <source type="image/avif" srcSet={withBase("home/photos/wordpress-editor.avif")} />
              <img
                src={withBase("home/photos/wordpress-editor.jpg")}
                width="930"
                height="380"
                loading="lazy"
                alt="The Custom HTML block in WordPress, containing the acme-wall-calculator tag with a heading and a price."
              />
            </picture>
            <figcaption>Pasted into a Custom HTML block …</figcaption>
          </figure>
          <figure>
            <picture>
              <source type="image/avif" srcSet={withBase("home/photos/wordpress-page.avif")} />
              <img
                src={withBase("home/photos/wordpress-page.jpg")}
                width="1400"
                height="850"
                loading="lazy"
                alt="The published WordPress page “Garden walls” with the running calculator: 24 blocks, 180 euros."
              />
            </picture>
            <figcaption>… and published. WordPress 7.2 with its default theme.</figcaption>
          </figure>
        </div>
      }
      below={<Recipes />}
    >
      <p>
        You load one script in the theme. From then on the calculator is part of the site’s
        vocabulary: an editor pastes the tag, sets a heading and a price, and publishes.
      </p>
      <p>
        There’s no mount script that has to find the right <code>div</code>. The browser itself
        starts every tag it meets, including the ones a page builder or an Ajax call adds later.
      </p>
      <Block label="In the CMS">{"<acme-wall-calculator>"}</Block>
    </Stop>
  )
}

function Standing() {
  return (
    <Stop
      id="standing"
      number={5}
      name="Standing"
      side="right"
      bridge="A published page loads in its own order, and scripts come last. What does a visitor see until then?"
      title="It can stand before the script arrives."
      media={<WithoutScript />}
      below={
        <Also>
          <AlsoItem title="Nothing jumps">
            <p>
              In the tests for our comparison demo, the script took over the finished markup without
              moving it: 0 pixels of shift, focus kept, in Chromium, Firefox, and WebKit.
            </p>
            <Sign
              href={`${REPOSITORY}/blob/main/docs/dsd-progressive-enhancement.md`}
              direction="out"
            >
              The measurements
            </Sign>
          </AlsoItem>
          <AlsoItem title="Plain HTML to your server">
            <p>
              A PHP template or a Liquid snippet can carry the prerendered markup. There’s no Node
              server in this picture.
            </p>
          </AlsoItem>
          <AlsoItem title="Where it ends">
            <p>
              Prerendering happens at build time, with the values you pass in. Computed values stay
              empty until the script runs.
            </p>
            <Sign href={withBase("guide/styling-and-dsd/")}>Declarative Shadow DOM</Sign>
          </AlsoItem>
        </Also>
      }
    >
      <p>
        Skip this stop if a short pause is fine; the tag works without it. For everything near the
        top of a page, <code>naos prerender</code> writes the element out as finished HTML, styles
        included.
      </p>
      <p>
        The browser draws it while it reads the page. Later the script takes over the same nodes
        instead of building new ones.
      </p>
      <Block label="In the page source">{'<template shadowrootmode="open">'}</Block>
    </Stop>
  )
}

export function FirstHalf() {
  return (
    <>
      <Written />
      <Compiled />
      <Stand courses={4} />
      <Weighed />
      <Placed />
      <Standing />
    </>
  )
}
