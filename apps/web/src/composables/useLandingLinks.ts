import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { hostedAppEnabled } from '../hosted-app'
import { LANDING_LINKS } from '../landing-links'
import { getCurrentSession } from '../services/auth'
import {
  isSupportedWebLocale,
  localizedPath,
  readLocalePreference,
  resolvePreferredWebLocale
} from '../services/locale'
import { landingPageCopyFor } from '../services/landing-page-copy'

/**
 * Resolved landing link targets for the current locale (see landing-links.ts for the config).
 * `app` is the product action: "Scan a project" for visitors, "Go to your projects" when signed in
 * (existing-screens-usability.md §2 #6). It is null when the hosted app is switched off.
 */
function isLandingHome(name: unknown): boolean {
  return name === undefined || name === null || name === 'home' || name === 'localized-home'
}

export function useLandingLinks() {
  const route = useRoute()
  const locale = computed(() => {
    const routeLocale = route.params.locale
    if (typeof routeLocale === 'string' && isSupportedWebLocale(routeLocale)) return routeLocale
    return resolvePreferredWebLocale(readLocalePreference(), navigator.languages)
  })
  const signedIn = computed(() => Boolean(route.fullPath) && getCurrentSession() !== null)
  const app = computed(() => {
    if (!hostedAppEnabled) return null
    return signedIn.value
      ? { to: localizedPath(locale.value, LANDING_LINKS.projectsPath), label: landingPageCopyFor(locale.value).cta.projects }
      : { to: localizedPath(locale.value, LANDING_LINKS.scanPath), label: landingPageCopyFor(locale.value).cta.scan }
  })
  return {
    locale,
    signedIn,
    app,
    home: computed(() => localizedPath(locale.value, '/')),
    viewer: computed(() => localizedPath(locale.value, LANDING_LINKS.viewerPath)),
    localScan: computed(() => localizedPath(locale.value, LANDING_LINKS.localScanPath)),
    pricing: computed(() => localizedPath(locale.value, LANDING_LINKS.pricingPath)),
    /** In-page anchors (#how) work on the landing page; other pages link back to it. */
    section: (hash: string) => (isLandingHome(route.name) ? hash : localizedPath(locale.value, '/') + hash),
    docs: LANDING_LINKS.docsUrl,
    selfHostDocs: LANDING_LINKS.selfHostDocsUrl,
    repo: LANDING_LINKS.repoUrl
  }
}
