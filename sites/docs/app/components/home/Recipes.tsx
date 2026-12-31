import { Sign } from "kerameikos/ui"

import { withBase } from "../../site"

const TAG = `<acme-wall-calculator price="7.50"></acme-wall-calculator>`

const RECIPES = [
  {
    editor: "Add a Custom HTML block and paste the tag.",
    name: "WordPress",
    note: "Checked in WordPress 7.2. Admins and editors can place the tag right away; for authors, allow it with one filter.",
    script: `add_action( 'wp_enqueue_scripts', function () {
  wp_enqueue_script_module(
    'acme-wall-calculator',
    get_theme_file_uri( 'elements/wall-calculator.js' )
  );
} );`,
    where: "functions.php",
  },
  {
    editor: "Add a content element of type HTML and paste the tag.",
    name: "TYPO3",
    script: `<f:asset.script
  identifier="acme-wall-calculator"
  type="module"
  src="EXT:acme_site/Resources/Public/wall-calculator.js" />`,
    where: "Your Fluid layout",
  },
  {
    editor: "Paste the tag in a text format whose “Allowed HTML tags” include it.",
    name: "Drupal",
    script: `wall-calculator:
  js:
    js/wall-calculator.js: { attributes: { type: module } }`,
    where: "acme.libraries.yml",
  },
  {
    editor: "Place the section. Its settings can fill in the attributes.",
    name: "Shopify",
    script: `<script type="module" src="{{ 'wall-calculator.js' | asset_url }}"></script>
<acme-wall-calculator price="{{ section.settings.price }}"></acme-wall-calculator>`,
    where: "sections/wall-calculator.liquid",
  },
  {
    editor: "Write the tag where the calculator should appear.",
    name: "Plain HTML",
    script: `<script type="module" src="/elements/wall-calculator.js"></script>
${TAG}`,
    where: "Any page",
  },
]

export function Recipes() {
  return (
    <div className="recipes">
      <h3 className="recipes__title">You add the script once. Editors place the tag.</h3>
      {RECIPES.map(({ editor, name, note, script, where }, index) => (
        <details key={name} name="cms" open={index === 0}>
          <summary>{name}</summary>
          <div className="recipes__body">
            <div>
              <p className="label">Once, by you: {where}</p>
              <pre tabIndex={0} aria-label={`Loading the script in ${name}`}>
                <code>{script}</code>
              </pre>
            </div>
            <div>
              <p className="label">As often as they like: the editor</p>
              <p>{editor}</p>
              {note ? <p className="recipes__note">{note}</p> : null}
            </div>
          </div>
        </details>
      ))}
      <p>
        <Sign href={withBase("guide/cms/")}>The CMS guide, with permissions and caching</Sign>
      </p>
    </div>
  )
}
