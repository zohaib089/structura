import './github-auth-bootstrap'
import consola from 'consola'
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { waitForGithubSession } from './services/github-auth'
import './style.css'

const app = createApp(App)

function mountApp() {
  app.use(createPinia())
  app.use(router)

  app.mount('#app')

  consola.success('Atlasmith Frontend started')
}

// Dashboard views read the stored user when they are created.
const githubSession = waitForGithubSession()
if (githubSession) {
  void githubSession.then(mountApp)
} else {
  mountApp()
}