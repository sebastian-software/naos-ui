// Stop VI, the visitor, and what a team asks before it builds on this: stops VII to XII.

import { Card, Cards, Sign, Surface } from "kerameikos/ui"

import { REPOSITORY, withBase } from "../../site"
import { Gate } from "./BuildingSite"
import { Also, AlsoItem, Block, Note, Photo, Stop, StopLabel, Tablet } from "./parts"
import { Workbench } from "./Workbench"

function Entered() {
  return (
    <Surface
      as="section"
      tone="forest"
      className="entered"
      id="entered"
      aria-labelledby="entered-title"
    >
      <div className="entered__inner" data-cord="run">
        <div className="entered__text">
          <StopLabel name="Entered" number={6} tone="light" />
          <h2 id="entered-title">
            And then a visitor walks in. <em>All they see is a calculator.</em>
          </h2>
          <p>
            This is the real element, loaded here the way a CMS loads it: one script, one tag. Move
            a slider as the visitor. Then change the fields as the editor and watch the tag follow.
          </p>
        </div>
        <Workbench />
      </div>
    </Surface>
  )
}

/** The finished wall with its door. The reader goes through it into the photo. */
function Doorway() {
  return (
    <Gate>
      <Photo
        name="doorway"
        widths={[1100, 2000]}
        height={733}
        sizes="max(100vw, 150vh)"
        className="gate__photo"
        alt="A woman steps through the doorway into the finished stone room, seen from inside. Sunlight falls across the floor."
      />
    </Gate>
  )
}

function Hinge() {
  return (
    <section className="hinge" aria-label="The harder half">
      <p>
        The component was the easy part. <em>The hard part is everyone else’s page.</em>
      </p>
    </section>
  )
}

function Sheltered() {
  return (
    <Stop
      id="sheltered"
      number={7}
      name="Sheltered"
      side="left"
      bridge="A theme from 2016, two plugins, and a stylesheet nobody dares to touch. Your component has to live there."
      title="The theme’s CSS stays outside. You decide what comes in."
      media={
        <Tablet caption="In the theme’s stylesheet, if you allow it">{`/* A value you offered */
acme-wall-calculator {
  --acme-accent: #4c5a2c;
}

/* A part you named */
acme-wall-calculator::part(total) {
  font-size: 1.25rem;
}`}</Tablet>
      }
      below={
        <Also>
          <AlsoItem title="Out: selectors">
            <p>
              <code>label {"{ float: left }"}</code> somewhere in the theme doesn’t reach your
              labels, and your styles don’t leak into the page.
            </p>
          </AlsoItem>
          <AlsoItem title="In: what you name">
            <p>
              Custom properties for colors and spacing, <code>part</code> for the places a theme may
              restyle.
            </p>
          </AlsoItem>
          <AlsoItem title="Untouched: their content">
            <p>
              Text and images an editor puts between the tags show up in a <code>&lt;slot&gt;</code>
              . They stay part of the page, for search engines and for the theme.
            </p>
            <Sign href={withBase("guide/authoring/")}>Slots</Sign>
          </AlsoItem>
        </Also>
      }
    >
      <p>
        Every element renders into its own Shadow DOM. That’s a browser feature, not a naming
        convention: selectors on the page stop at its edge.
      </p>
      <p>
        If you tried the loud theme one stop earlier, you’ve seen it. The headline and the button of
        the page gave in. The calculator didn’t.
      </p>
      <Block label="On a crowded page">#shadow-root</Block>
    </Stop>
  )
}

function Connected() {
  return (
    <Stop
      id="connected"
      number={8}
      name="Connected"
      side="right"
      bridge="Sheltered doesn’t mean sealed. The page still wants to know what happened in there."
      title="It speaks the page’s language: events, attributes, forms."
      media={
        <Photo
          name="cord"
          widths={[1100]}
          height={733}
          className="photo photo--bleed"
          alt="Two masons stretch a cord along the top of a wall. One sights along it, the other gives directions."
        />
      }
      below={
        <div className="pair">
          <Tablet caption="Any script on the page can listen">{`document.addEventListener("blocks-change", (event) => {
  dataLayer.push({ event: "wall", blocks: event.detail })
})`}</Tablet>
          <Tablet caption="A React 19 app uses the same tag">{`<acme-wall-calculator
  heading="Your garden wall"
  price={7.5}
/>`}</Tablet>
        </div>
      }
    >
      <p>
        Your <code>event()</code> arrives as a normal DOM event. The tag manager, the theme’s
        jQuery, and the script from last year’s campaign can all listen without knowing what Naos
        is.
      </p>
      <p>
        Your own fields can take part in an ordinary <code>&lt;form&gt;</code>: submitted, reset,
        and validated with the rest, so the CMS’s form handler gets the value.
      </p>
      <Sign href={withBase("showcase/?app=launchpad")}>A form built this way, live</Sign>
      <Block label="On the page">{'addEventListener("blocks-change", …)'}</Block>
    </Stop>
  )
}

function Reused() {
  return (
    <Stop
      id="reused"
      number={9}
      name="Reused"
      side="left"
      bridge="Then comes the relaunch. New CMS, new theme, maybe a customer portal in React next to it."
      title="The site changes. The component doesn’t have to."
      media={
        <Photo
          name="courses"
          widths={[1100, 2000]}
          height={733}
          sizes="(min-width: 960px) 50vw, 100vw"
          className="photo photo--bleed-right"
          alt="Two even courses of limestone blocks outline a room among olive trees. More blocks wait inside."
        />
      }
      below={
        <Also>
          <AlsoItem title="Another CMS">
            <p>Move the script file, paste the tag. There’s no plugin to port.</p>
          </AlsoItem>
          <AlsoItem title="A React, Vue, or Angular app">
            <p>
              They render the tag like a <code>div</code>. React has fully supported custom elements
              since version 19.
            </p>
            <Sign href={withBase("comparisons/react/")}>Naos and React</Sign>
          </AlsoItem>
          <AlsoItem title="A design system">
            <p>
              One button, one dialog, one set of tokens for the website and the app. Published as an
              ordinary npm package.
            </p>
          </AlsoItem>
        </Also>
      }
    >
      <p>
        A React component lives as long as the React around it. A custom element needs a browser,
        and that’s the one thing every site you’ll move to has in common.
      </p>
      <Block label="On the next site">{"<acme-wall-calculator>"}</Block>
    </Stop>
  )
}

const YARD = [
  {
    href: "reference/components/",
    stage: "Experimental",
    text: "Dialog, popover, dropdown, menu, context menu, hover card, tooltip, and toast. Unstyled, with keyboard handling built in.",
    title: "Overlays",
  },
  {
    href: "guide/actions/",
    stage: "Preview",
    text: "Submit a native form and show pending, success, and error states without wiring them by hand.",
    title: "Form actions",
  },
  {
    href: "guide/data/",
    stage: "Experimental",
    text: "Fetch, paginate, and subscribe, with state that components on the page can share.",
    title: "Data",
  },
  {
    href: "guide/virtualization/",
    stage: "Experimental",
    text: "Lists with 100,000 rows from one <For virtual>, with the right positions for assistive technology.",
    title: "Long lists",
  },
  {
    href: "guide/router/",
    stage: "Preview",
    text: "For the corner of the site that grows into an app: a booking flow, a dealer search.",
    title: "Router",
  },
  {
    href: "guide/testing/",
    stage: "Preview",
    text: "Mount a compiled element in your unit tests, press its buttons, and check what it did.",
    title: "Testing",
  },
  {
    href: "reference/packages/",
    stage: "Preview",
    text: "Rows that glide to their new place when a list is sorted, and stay put for people who asked for less motion.",
    title: "Motion",
  },
  {
    href: "guide/oxc-tools/",
    stage: "Preview",
    text: "Publish your elements as a typed library with tsdown, or bundle them with Rolldown. No Vite needed.",
    title: "Libraries",
  },
]

function Extended() {
  return (
    <section className="yard" data-cord="run" id="extended" aria-labelledby="extended-title">
      <div className="yard__text">
        <p className="bridge">One calculator is rarely the end of it.</p>
        <StopLabel name="Extended" number={10} />
        <h2 id="extended-title">When the next block is bigger, it’s already cut.</h2>
        <p>
          Everything here is optional and comes in packages of its own. What you don’t import
          doesn’t ship.
        </p>
      </div>
      <Cards>
        {YARD.map(({ href, stage, text, title }) => (
          <Card
            key={title}
            title={title}
            href={withBase(href)}
            marker={{ href: withBase("reference/packages/"), label: stage }}
          >
            {text}
          </Card>
        ))}
      </Cards>
    </section>
  )
}

function Checked() {
  return (
    <Stop
      id="checked"
      number={11}
      name="Checked"
      side="right"
      bridge="A site like this has to run for years, often without you. So look at the foundation first."
      title="What you can check before you build on it."
      media={
        <Photo
          name="finished"
          widths={[1100, 2000]}
          height={733}
          sizes="(min-width: 960px) 50vw, 100vw"
          className="photo photo--bleed"
          alt="The finished building: a small limestone chamber with a tiled roof between old olive trees."
        />
      }
    >
      <dl className="checks">
        <div>
          <dt>Three browser engines</dt>
          <dd>Every pull request runs browser tests in Chromium, Firefox, and WebKit.</dd>
        </div>
        <div>
          <dt>A stable core</dt>
          <dd>
            Compiler, runtime, and authoring API follow semantic versioning. Packages that may still
            change say so. <a href={withBase("reference/packages/")}>Stability per package</a>
          </dd>
        </div>
        <div>
          <dt>Written-down decisions</dt>
          <dd>
            27 records explain why Naos works the way it does, including what we decided against.{" "}
            <a href={`${REPOSITORY}/tree/main/docs/adrs`}>Decision records</a>
          </dd>
        </div>
        <div>
          <dt>Text stays text</dt>
          <dd>
            Values land in text nodes, so markup in a prop isn’t executed.{" "}
            <a href={withBase("reference/security/")}>What that covers, and what it doesn’t</a>
          </dd>
        </div>
        <div>
          <dt>Yours to keep</dt>
          <dd>
            Apache-2.0, no account, no hosted service. The built file runs without us.{" "}
            <a href={REPOSITORY}>The source</a>
          </dd>
        </div>
      </dl>
    </Stop>
  )
}

const NEIGHBORS = [
  {
    href: "comparisons/react/",
    name: "React",
    pick: "you’re building the whole application, or you need its ecosystem.",
    stay: "the page belongs to a CMS and you’re adding interactive parts to it.",
  },
  {
    href: "comparisons/lit/",
    name: "Lit",
    pick: "you’d rather have no compiler and like templates in JavaScript strings.",
    stay: "you want to keep writing TSX and have the build check it.",
  },
  {
    href: "comparisons/stencil/",
    name: "Stencil",
    pick: "you need its long track record and generated framework wrappers.",
    stay: "you prefer functions and signals to classes and decorators.",
  },
  {
    href: "comparisons/solid/",
    name: "Solid",
    pick: "you want signals for a complete app in one framework.",
    stay: "the result should be a tag that works without that framework.",
  },
]

function Compared() {
  return (
    <section className="compared" data-cord="run" id="compared" aria-labelledby="compared-title">
      <div className="compared__text">
        <p className="bridge">Not every stone fits every wall. Ours neither.</p>
        <StopLabel name="Compared" number={12} />
        <h2 id="compared-title">When something else is the better pick.</h2>
      </div>
      <div className="compared__grid">
        {NEIGHBORS.map(({ href, name, pick, stay }) => (
          <article key={name}>
            <h3>{name}</h3>
            <p>
              <b>Take {name}</b> if {pick}
            </p>
            <p>
              <b>Take Naos</b> if {stay}
            </p>
            <Sign href={withBase(href)}>Naos and {name}</Sign>
          </article>
        ))}
      </div>
      <Note title="And if the page only needs a toggle" className="note--wide">
        <p>
          write the ten lines of JavaScript. A <code>&lt;details&gt;</code> element needs none at
          all.
        </p>
      </Note>
    </section>
  )
}

const QUESTIONS = [
  {
    answer: (
      <p>
        No, and that’s deliberate. Naos looks like React but isn’t compatible with it: hooks and npm
        packages made for React won’t run inside a Naos component. A small component is usually
        quick to translate, because the JSX barely changes. The other direction works: a React 19
        app can use Naos elements.
      </p>
    ),
    question: "Can I bring my existing React components along?",
  },
  {
    answer: (
      <p>
        Only you do. The build runs on your machine or in your CI and produces a JavaScript file.
        The web server with the CMS serves that file like an image. It needs Node as little as it
        needs Rust.
      </p>
    ),
    question: "Does the server need Node?",
  },
  {
    answer: (
      <p>
        Content between the tags stays in the page’s HTML and is indexed like the rest. What the
        component renders itself is in the HTML too, if you prerender it. Without that, a crawler
        has to run the script to see it, so keep the text that matters outside or in a slot.
      </p>
    ),
    question: "What about search engines?",
  },
  {
    answer: (
      <p>
        That depends on their rights. In WordPress, administrators and editors on a single site can
        paste any tag. For authors WordPress removes unknown tags on saving, until you allow yours
        with a filter. Drupal and TYPO3 have settings of their own.{" "}
        <a href={withBase("guide/cms/")}>The CMS guide has the snippets.</a>
      </p>
    ),
    question: "Will the CMS strip my tag?",
  },
  {
    answer: (
      <p>
        The overlays bring keyboard handling, focus management, and ARIA. In your own components
        that’s your job, as it is in React. We don’t test with screen readers in CI yet, and{" "}
        <a href={withBase("guide/accessibility/")}>the accessibility page lists the known gaps</a>.
      </p>
    ),
    question: "Is it accessible?",
  },
  {
    answer: (
      <p>
        No. For a whole application with server rendering per request, take Next.js, Remix, or
        whatever your team knows. Naos is at its best where HTML already exists and some of it
        should come alive.
      </p>
    ),
    question: "Should I build my next web app with it?",
  },
]

function Questions() {
  return (
    <section className="questions" aria-labelledby="questions-title">
      <h2 id="questions-title">
        Questions teams ask first. <em>Some answers are no.</em>
      </h2>
      <div>
        {QUESTIONS.map(({ answer, question }) => (
          <details key={question}>
            <summary>{question}</summary>
            {answer}
          </details>
        ))}
      </div>
    </section>
  )
}

export function SecondHalf() {
  return (
    <>
      <Doorway />
      <Entered />
      <Hinge />
      <Sheltered />
      <Connected />
      <Reused />
      <Extended />
      <Checked />
      <Compared />
      <Questions />
    </>
  )
}
