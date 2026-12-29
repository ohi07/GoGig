import React from 'react'
import ResponsiveImage from './ResponsiveImage'
import { Link } from 'react-router-dom'

export default function GigCard({ gig }) {
  const imageSrc = gig.image ? (/^https?:\/\//.test(gig.image) ? gig.image : window.location.origin + gig.image) : null
  const symbols = { BDT: '৳', USD: '$', EUR: '€' }
  const budget = gig.currency === 'Discuss' || gig.budget == null ? 'Upon discussion' : `${symbols[gig.currency] || gig.currency || '৳'}${gig.budget}`

  return <article className='card listing-card'>
    <div className='flex items-start gap-3'>
      {imageSrc && <ResponsiveImage width={80} height={80} thumbnail src={imageSrc} alt={gig.imageAlt || ''} className='w-20 h-20 rounded-lg object-cover shrink-0' />}
      <div className='flex-1 min-w-0'>
        <h3 className='text-lg font-semibold'>{gig.title}</h3>
        <p className='listing-summary text-sm mt-1'>{gig.description}</p>
      </div>
    </div>
    <div className='listing-meta'>
      <strong>{budget}</strong>
      <Link to={'/gigs/' + gig.id} className='home-text-link text-sm'>View job <span className='sr-only'>{gig.title}</span></Link>
    </div>
  </article>
}
