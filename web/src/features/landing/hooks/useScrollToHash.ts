import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * Scroll to the element named by the URL hash. React Router does not do this
 * for client-side navigation, so header links like `/#pricing` need it. Keyed
 * on `location.key` so clicking the same link twice scrolls again.
 */
export function useScrollToHash() {
  const { hash, key } = useLocation()

  useEffect(() => {
    if (!hash) {
      return
    }

    const target = document.getElementById(decodeURIComponent(hash.slice(1)))
    if (!target) {
      return
    }

    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' })
  }, [hash, key])
}
