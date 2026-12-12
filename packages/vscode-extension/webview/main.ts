import { createApp } from 'vue'
import '../../../apps/web/src/style.css'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '../../../apps/web/src/viewer/viewer-base.css'
import './vscode-theme.css'
import { shellThemeFromClasses } from '../src/theme-kind'
import ExtensionApp from './ExtensionApp.vue'

document.documentElement.lang = 'en'
document.documentElement.dataset.theme = shellThemeFromClasses(document.body.classList)

createApp(ExtensionApp).mount('#app')
