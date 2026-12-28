// Array response shape stays compatible with older GoGig servers.
export async function fetchPage(path, options = {}, { limit = 25, cursor } = {}) {
  const url = new URL(path, window.location.origin)
  url.searchParams.set('limit', String(limit))
  if (cursor) url.searchParams.set('cursor', cursor)
  const response = await fetch(url.pathname + url.search, options)
  const items = await response.json()
  if (!response.ok) throw new Error(items.error || 'Unable to load list')
  return { items, next: response.headers.get('X-Next-Cursor') }
}

// Existing workflows that need complete collections (e.g. bid status and
// message history) traverse bounded server pages without dropping records.
export async function fetchList(path, options = {}) {
  let cursor
  const items = []
  const seen = new Set()
  do {
    const result = await fetchPage(path, options, { limit: 100, cursor })
    for (const item of result.items) {
      const key = item.id ?? item.otherId
      if (!seen.has(key)) { seen.add(key); items.push(item) }
    }
    if (cursor && cursor === result.next) throw new Error('List cursor did not advance')
    cursor = result.next
  } while (cursor)
  return { ok: true, json: async () => items }
}

export async function fetchProfiles(ids, token, signal) {
  const unique = [...new Set(ids.filter(Boolean))]
  const profiles = Object.create(null)
  for (let i = 0; i < unique.length; i += 100) {
    const params = new URLSearchParams()
    unique.slice(i, i + 100).forEach(id => params.append('id', id))
    const res = await fetch('/api/user-profiles?' + params, {
      headers: token ? { Authorization: 'Bearer ' + token } : {}, signal
    })
    if (!res.ok) throw new Error('Unable to load profiles')
    for (const profile of await res.json()) profiles[profile.id] = profile
  }
  return profiles
}
