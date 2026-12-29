import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'
import { hostedAppEnabled } from '../hosted-app'
import { getCurrentSession } from '../services/auth'
import {
  LOCALE_PREFERENCE_KEY,
  WEB_LOCALES,
  isSupportedWebLocale,
  readLocalePreference,
  resolvePreferredWebLocale,
  webLocaleDirection
} from '../services/locale'
import { encodeAuthRedirect, safeRedirectPath } from './redirect'
import { getOAuthSessionFailure, preloadGithubLoginConfig, takeGithubSessionFailure, waitForGithubSession } from '../services/oauth-auth'

const localePattern = WEB_LOCALES.map(locale => locale.tag).join('|')

function localizedDashboardRedirect(
  pathSuffix: string,
  query: import('vue-router').LocationQueryRaw,
  hash: string
) {
  const preferredLocale = resolvePreferredWebLocale(readLocalePreference(), navigator.languages)
  return {
    path: `/${preferredLocale}${pathSuffix}`,
    query,
    hash,
    replace: true
  }
}

export function createAppRouter(history: RouterHistory = createWebHistory(import.meta.env.BASE_URL)) {
  const localePath = `/:locale(${localePattern})`
  const dashboardView = () => import('../views/DashboardView.vue')
  const notFoundView = () => import('../views/NotFoundView.vue')
  const appRouter = createRouter({
    history,
    routes: [
      {
        path: '/',
        name: 'home',
        component: () => import('../views/HomeView.vue')
      },
      {
        path: '/viewer',
        name: 'viewer',
        component: () => import('../views/ViewerRouteView.vue')
      },
      {
        path: '/scan',
        name: 'local-scan',
        component: () => import('../views/LocalScanView.vue')
      },
      {
        path: '/pricing',
        name: 'pricing',
        component: () => import('../views/PricingView.vue')
      },
      {
        path: '/dashboard',
        redirect: to =>
          localizedDashboardRedirect('/w/pending', to.query, to.hash ?? '')
      },
      {
        // Account linking callbacks return here without a locale or workspace.
        path: '/dashboard/settings',
        redirect: to =>
          localizedDashboardRedirect('/w/pending/settings', to.query, to.hash ?? '')
      },
      {
        path: '/w/:workspace/:rest(.*)*',
        redirect: to =>
          localizedDashboardRedirect(to.path, to.query, to.hash ?? '')
      },
      {
        path: '/shared/:token',
        name: 'shared-scan',
        component: () => import('../views/SharedScanView.vue'),
        meta: { public: true }
      },
      {
        path: '/auth/:view?',
        name: 'auth',
        component: () => import('../views/AuthView.vue'),
        meta: { guestOnly: true }
      },
      {
        path: localePath,
        name: 'localized-home',
        component: () => import('../views/HomeView.vue')
      },
      {
        path: `${localePath}/viewer`,
        name: 'localized-viewer',
        component: () => import('../views/ViewerRouteView.vue')
      },
      {
        path: `${localePath}/scan`,
        name: 'localized-local-scan',
        component: () => import('../views/LocalScanView.vue')
      },
      {
        path: `${localePath}/shared/:token`,
        name: 'localized-shared-scan',
        component: () => import('../views/SharedScanView.vue'),
        meta: { public: true }
      },
      {
        path: `${localePath}/pricing`,
        name: 'localized-pricing',
        component: () => import('../views/PricingView.vue')
      },
      {
        path: `${localePath}/dashboard`,
        redirect: to => ({
          path: `/${String(to.params.locale)}/w/pending`,
          query: to.query,
          hash: to.hash,
          replace: true
        })
      },
      {
        path: `${localePath}/dashboard/settings`,
        redirect: to => ({
          path: `/${String(to.params.locale)}/w/pending/settings`,
          query: to.query,
          hash: to.hash,
          replace: true
        })
      },
      {
        path: `${localePath}/w/:workspace`,
        component: () => import('../views/dashboard/DashboardLayout.vue'),
        meta: { requiresAuth: true },
        children: [
          {
            path: '',
            name: 'workspace-projects',
            component: dashboardView,
            meta: { dashboardSection: 'projects' }
          },
          {
            path: 'new',
            name: 'open-project',
            component: dashboardView,
            meta: { dashboardSection: 'open-project' }
          },
          {
            path: 'scans',
            name: 'workspace-scans',
            component: dashboardView,
            meta: { dashboardSection: 'workspace-scans' }
          },
          {
            path: 'rules',
            name: 'workspace-rules',
            component: dashboardView,
            meta: { dashboardSection: 'rules' }
          },
          {
            path: 'settings',
            name: 'workspace-settings',
            component: dashboardView,
            meta: { dashboardSection: 'settings' },
            // Legacy "Plan & billing" links pointed at settings#billing: send them to the dedicated page.
            beforeEnter: to =>
              to.hash === '#billing'
                ? { name: 'workspace-billing', params: to.params, query: to.query, hash: '' }
                : true
          },
          {
            path: 'billing',
            name: 'workspace-billing',
            component: dashboardView,
            meta: { dashboardSection: 'billing' }
          },
          {
            path: 'members',
            name: 'workspace-members',
            component: dashboardView,
            meta: { dashboardSection: 'members' }
          },
          {
            path: 'activity',
            name: 'workspace-activity',
            component: dashboardView,
            meta: { dashboardSection: 'activity' }
          },
          {
            path: 'projects/:projectId',
            name: 'workspace-project',
            redirect: to => ({
              name: 'project-graph',
              params: {
                locale: to.params.locale,
                workspace: to.params.workspace,
                projectId: to.params.projectId
              },
              query: to.query,
              hash: to.hash
            })
          },
          {
            path: 'projects/:projectId/access',
            name: 'project-access',
            component: dashboardView,
            meta: { dashboardSection: 'project-access' }
          },
          {
            path: 'projects/:projectId/scans',
            name: 'project-scans',
            component: dashboardView,
            meta: { dashboardSection: 'scans' }
          },
          {
            path: 'projects/:projectId/graph',
            name: 'project-graph',
            component: () => import('../views/dashboard/ProjectWorkspaceView.vue'),
            meta: { dashboardSection: 'project-graph' },
            props: route => ({
              workspaceId: String(route.params.workspace),
              projectId: String(route.params.projectId),
              scanId: null
            })
          },
          {
            path: 'projects/:projectId/scans/:scanId/compare',
            name: 'scan-compare',
            component: dashboardView,
            meta: { dashboardSection: 'scan-compare' }
          },
          {
            path: 'projects/:projectId/scans/:scanId/:tab?',
            name: 'scan-report',
            component: dashboardView,
            meta: { dashboardSection: 'scan-report' }
          }
        ]
      },
      {
        path: `${localePath}/auth/:view?`,
        name: 'localized-auth',
        component: () => import('../views/AuthView.vue'),
        meta: { guestOnly: true }
      },
      {
        path: `${localePath}/:pathMatch(.*)*`,
        name: 'not-found',
        component: notFoundView
      },
      {
        path: '/:pathMatch(.*)*',
        name: 'unlocalized-not-found',
        component: notFoundView
      }
    ]
  })

  appRouter.beforeEach(async () => {
    if (waitForGithubSession() && await takeGithubSessionFailure()) {
      return { path: '/auth', query: { error: getOAuthSessionFailure() }, replace: true }
    }
    return true
  })

  appRouter.beforeEach((to) => {
    const routeLocale = typeof to.params.locale === 'string' ? to.params.locale : null
    if (!routeLocale) {
      const preferredLocale = resolvePreferredWebLocale(
        readLocalePreference(),
        navigator.languages
      )
      return {
        path: to.path === '/' ? `/${preferredLocale}` : `/${preferredLocale}${to.path}`,
        query: to.query,
        hash: to.hash,
        replace: true
      }
    }

    if (!isSupportedWebLocale(routeLocale)) return { path: '/en', replace: true }
    localStorage.setItem(LOCALE_PREFERENCE_KEY, routeLocale)
    document.documentElement.lang = routeLocale
    document.documentElement.dir = webLocaleDirection(routeLocale)

    if (!hostedAppEnabled && (to.meta.requiresAuth || to.meta.guestOnly)) {
      return { path: `/${routeLocale}`, replace: true }
    }

    const session = getCurrentSession()
    if (to.meta.requiresAuth && !session) {
      const redirect = encodeAuthRedirect(to.fullPath)
      const nextQuery: Record<string, string> = {}
      if (typeof to.query.invitation === 'string' && to.query.invitation) {
        nextQuery.invitation = to.query.invitation
      }
      if (redirect) {
        nextQuery.redirect = redirect
      }
      return { path: `/${routeLocale}/auth`, query: nextQuery, replace: true }
    }

    if (hostedAppEnabled && !session && to.meta.guestOnly) {
      // Loading the config before rendering avoids a layout jump when the GitHub button appears.
      const view = to.params.view
      if (view === undefined || view === '' || view === 'login' || view === 'signup') {
        return preloadGithubLoginConfig().then(() => true as const)
      }
    }

    if (hostedAppEnabled && session && to.meta.guestOnly) {
      const safeTarget = safeRedirectPath(to.query.redirect)
      if (safeTarget) {
        const resolved = appRouter.resolve(safeTarget)
        return {
          path: resolved.path,
          query: resolved.query,
          hash: resolved.hash,
          replace: true
        }
      }
      return { path: `/${routeLocale}/w/pending`, replace: true }
    }

    if (hostedAppEnabled && session && to.name === 'localized-home') {
      return { path: `/${routeLocale}/w/pending`, replace: true }
    }

    return true
  })

  appRouter.afterEach((to) => {
    const routeLocale = typeof to.params.locale === 'string' ? to.params.locale : 'en'
    const locale = isSupportedWebLocale(routeLocale) ? routeLocale : 'en'
    document.documentElement.lang = locale
    document.documentElement.dir = webLocaleDirection(locale)
  })

  return appRouter
}

const router = createAppRouter()

export default router
