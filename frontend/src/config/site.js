import React, { createContext, useContext, useEffect, useState } from 'react'

// Vercel build configuration intentionally limits the hosted review surface.
// Normal self-hosted GoGig keeps all existing routes and API functions.
export const REVIEW_PREVIEW = import.meta.env.VITE_GOGIG_REVIEW_PREVIEW === 'true'
export const PUBLIC_TEST = import.meta.env.VITE_GOGIG_PUBLIC_TEST === 'true'
export const PUBLIC_SHOWCASE = REVIEW_PREVIEW && import.meta.env.VITE_GOGIG_PUBLIC_SHOWCASE === 'true'
export const defaultPolicy = Object.freeze({
  version: 'draft-2026-12-29-2', status: 'draft', entityName: '', jurisdiction: '',
  address: '', registrationNumber: '', supportEmail: '', privacyEmail: '', paymentMode: 'demo', storageMode: 'local-json', emailVerificationRequested:false, emailVerificationAvailable:false
})
const SiteContext = createContext(defaultPolicy)
export function SiteProvider({ children }) {
  const [site, setSite] = useState(defaultPolicy)
  useEffect(() => {
    if (REVIEW_PREVIEW) return
    const controller = new AbortController()
    fetch('/api/site-policy', { signal: controller.signal })
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (data && !controller.signal.aborted) setSite({ ...defaultPolicy, ...data }) })
      .catch(() => {})
    return () => controller.abort()
  }, [])
  return React.createElement(SiteContext.Provider, { value: site }, children)
}
export const useSite = () => useContext(SiteContext)
