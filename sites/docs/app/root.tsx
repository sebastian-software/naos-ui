import "kerameikos/theme.css"
import "./app.css"
import "./explainers.css"

import type { ReactNode } from "ardo/react"
import {
  ArdoErrorBoundary,
  ArdoFooter,
  ArdoHeader,
  ArdoHeaderActions,
  ArdoNav,
  ArdoNavLink,
  ArdoRoot,
  ArdoRootLayout,
  ArdoSocialLink,
} from "ardo/ui"
import { KERAMEIKOS_ARDO_THEME } from "kerameikos/ardo"
import markSmallUrl from "kerameikos/marks/naos/mark-small.svg"
import config from "virtual:ardo/config"

const REPOSITORY = "https://github.com/sebastian-software/naos-ui"

function withBase(path: string): string {
  const base = config.base?.replace(/\/?$/, "/") ?? "/"
  return `${base}${path.replace(/^\//, "")}`
}

// favicon.ico, icon.svg and apple-touch-icon.png come from public/, which
// scripts/brand-assets.mjs fills from the Kerameikos Naos mark before each build.
export function Layout({ children }: { children: ReactNode }) {
  return (
    <ArdoRootLayout colorScheme="auto" iconBasePath={config.base}>
      {children}
    </ArdoRootLayout>
  )
}

// One mark file for both schemes: .naos-mark paints the paper disc in dark mode,
// so the header doesn't download a second, hidden variant.
const headerLogo = (
  <img src={markSmallUrl} alt="" width={32} height={32} className="naos-header-logo naos-mark" />
)

export default function Root() {
  return (
    <ArdoRoot theme={KERAMEIKOS_ARDO_THEME} logo={headerLogo}>
      <ArdoHeader title="Naos" themeToggle={true}>
        <ArdoNav>
          <ArdoNavLink to="/guide/getting-started">Guide</ArdoNavLink>
          <ArdoNavLink href={withBase("showcase/")}>Showcase</ArdoNavLink>
          <ArdoNavLink href={withBase("playground/")}>Playground</ArdoNavLink>
          <ArdoNavLink to="/reference/components/">Components</ArdoNavLink>
        </ArdoNav>
        <ArdoHeaderActions>
          <ArdoNavLink href="https://kerameikos.design/">Kerameikos</ArdoNavLink>
          <ArdoSocialLink href={REPOSITORY} icon="github" />
        </ArdoHeaderActions>
      </ArdoHeader>

      <ArdoFooter
        sponsor={{ text: "Sebastian Software", link: "https://www.sebastian-software.com/" }}
        message={
          <>
            Part of the <a href="https://kerameikos.design/">Kerameikos</a> product family.{" "}
            <a href="https://sebastian-software.com/imprint">Imprint</a> ·{" "}
            <a href="https://sebastian-software.com/privacy-policy">Privacy</a>
          </>
        }
        copyright={`© ${new Date().getFullYear()} Sebastian Software GmbH, Mainz`}
      />
    </ArdoRoot>
  )
}

export const ErrorBoundary = ArdoErrorBoundary
