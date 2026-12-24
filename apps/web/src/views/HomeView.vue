<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import LandingBelowHero from '../components/landing/LandingBelowHero.vue'
import LandingFooter from '../components/landing/LandingFooter.vue'
import LandingHero from '../components/landing/LandingHero.vue'
import LandingNav from '../components/landing/LandingNav.vue'
import { useLandingCopy } from '../composables/useLandingCopy'
import { useToast } from '../composables/useToast'
import '../styles/landing.css'

const toast = useToast()
const copy = useLandingCopy()

let previousTitle = ''
let metaDescription: HTMLMetaElement | null = null
let createdMeta = false
let previousDescription: string | null = null
let sampleToastTimer: ReturnType<typeof setTimeout> | undefined
let sampleToastId: string | undefined

onMounted(() => {
  previousTitle = document.title
  document.title = copy.documentTitle
  metaDescription = document.querySelector<HTMLMetaElement>('meta[name="description"]')
  if (!metaDescription) {
    metaDescription = document.createElement('meta')
    metaDescription.name = 'description'
    document.head.appendChild(metaDescription)
    createdMeta = true
  }
  previousDescription = metaDescription.getAttribute('content')
  metaDescription.setAttribute('content', copy.metaDescription)

  const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  watch(() => [copy.documentTitle, copy.metaDescription] as const, ([title, description]) => {
    document.title = title
    metaDescription?.setAttribute('content', description)
  })

  sampleToastTimer = setTimeout(() => {
    sampleToastId = toast.success(copy.toasts.sampleLoaded)
  }, reduced ? 200 : 1600)
})

onBeforeUnmount(() => {
  document.title = previousTitle
  if (metaDescription) {
    if (createdMeta) metaDescription.remove()
    else if (previousDescription !== null) metaDescription.setAttribute('content', previousDescription)
  }
  if (sampleToastTimer !== undefined) clearTimeout(sampleToastTimer)
  if (sampleToastId) toast.dismiss(sampleToastId)
})
</script>

<template>
  <div class="landing-page">
    <a class="landing-skip" href="#main">{{ copy.skipLink }}</a>
    <LandingNav />
    <main id="main">
      <LandingHero />
      <LandingBelowHero />
    </main>
    <LandingFooter />
  </div>
</template>
