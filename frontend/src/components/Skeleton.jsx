import React from 'react'

export default function Skeleton({ count = 3, label = 'Loading', grid = false }) {
  return <div role='status' aria-live='polite' aria-label={label} className={grid ? 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3' : 'space-y-3'}>
    <span className='sr-only'>{label}</span>
    {Array.from({ length: count }, (_, i) => <div key={i} aria-hidden='true' className='card skeleton-card'>
      <div className='skeleton-avatar' />
      <div className='flex-1 min-w-0 space-y-3'><div className='skeleton-line w-2/3' /><div className='skeleton-line w-full' /><div className='skeleton-line w-1/3' /></div>
    </div>)}
  </div>
}
