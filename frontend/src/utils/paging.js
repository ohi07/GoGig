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

// Embedded arrays (e.g. job proposals and post comments) have independent
// cursor headers. Retain the first detail object while traversing its lists.
export async function fetchNested(path, options = {}, fields) {
  const url = new URL(path, window.location.origin)
  for (const field of fields) url.searchParams.set(field + '_limit', '100')
  const response = await fetch(url.pathname + url.search, options)
  const data = await response.json()
  if (!response.ok) return { ok: false, status: response.status, json: async () => data }
  for (const field of fields) {
    let cursor = response.headers.get('X-Next-Cursor-' + field)
    if (!cursor || !Array.isArray(data[field])) continue
    const seen = new Set(data[field].map(item => item.id))
    while (cursor) {
      const nextUrl = new URL(url)
      for (const other of fields) if (other !== field) nextUrl.searchParams.set(other + '_limit', '1')
      nextUrl.searchParams.set(field + '_cursor', cursor)
      const next = await fetch(nextUrl.pathname + nextUrl.search, options)
      const part = await next.json()
      if (!next.ok) throw new Error(part.error || 'Unable to load detail list')
      for (const item of part[field]) if (!seen.has(item.id)) { seen.add(item.id); data[field].push(item) }
      const nextCursor = next.headers.get('X-Next-Cursor-' + field)
      if (nextCursor === cursor) throw new Error('Detail cursor did not advance')
      cursor = nextCursor
    }
  }
  return { ok: true, status: response.status, json: async () => data }
}
