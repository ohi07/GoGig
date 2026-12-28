import React, { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { legalLinks } from './Legal'
import { PUBLIC_SHOWCASE } from '../config/site'

// These are illustrative project briefs, not user listings or offers of paid work.
const examples = [
  { title: 'Design an accessible portfolio', category: 'Design', description: 'Plan a responsive personal site with readable typography and keyboard-friendly navigation.' },
  { title: 'Build a dashboard prototype', category: 'Development', description: 'Create a small interface for organizing project information with clear loading and empty states.' },
  { title: 'Write a product onboarding guide', category: 'Writing', description: 'Explain the first steps in a new app using plain language and practical examples.' },
]

function Showcase() {
  const { pathname } = useLocation()
  const [query, setQuery] = useState('')
  const matches = examples.filter(item => `${item.title} ${item.category} ${item.description}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <div className='space-y-10 max-w-5xl mx-auto'>
    <section className='card space-y-5'>
      <p className='text-sm font-semibold text-gray-600'>Non-commercial software demonstration</p>
      <h1 className='text-4xl sm:text-5xl font-bold'>Good work starts with a gig.</h1>
      <p className='max-w-2xl'>Explore how GoGig helps clients and independent talent connect. This showcase uses fictional examples only. Real accounts, job applications, payments and messaging are not available here.</p>
      {pathname !== '/' && !['/explore','/gigs'].includes(pathname) && <p className='font-semibold' role='status'>This feature is available only in the protected test environment.</p>}
      <a className='btn-indigo inline-block' href='#example-jobs'>Explore example jobs</a>
      <div className='flex flex-wrap gap-3'><Link className='underline' to='/privacy-policy'>Privacy information</Link><Link className='underline' to='/contact'>About this project</Link></div>
    </section>
    <section id='example-jobs' className='space-y-4' aria-labelledby='example-heading'>
      <h2 id='example-heading' className='text-2xl font-semibold'>Example project briefs</h2>
      <p>Illustrative content, not live listings or hiring offers.</p>
      <label className='form-label max-w-lg' htmlFor='example-search'>Filter examples</label>
      <input id='example-search' className='w-full max-w-lg border rounded-lg p-3' type='search' value={query} onChange={event => setQuery(event.target.value)} placeholder='Design, writing, development…' autoComplete='off' />
      <p role='status' className='text-sm text-gray-600'>{matches.length} {matches.length === 1 ? 'example' : 'examples'}</p>
      {matches.length ? <ul className='grid sm:grid-cols-2 lg:grid-cols-3 gap-4 list-none p-0'>{matches.map(item => <li key={item.title} className='card space-y-3'><p className='text-sm font-medium text-gray-600'>{item.category} · Fictional example</p><h3 className='font-semibold text-lg'>{item.title}</h3><p>{item.description}</p></li>)}</ul> : <div className='card space-y-3'><p>No example matches your search.</p><button className='btn-indigo' type='button' onClick={() => setQuery('')}>Clear search</button></div>}
    </section>
    <section className='card space-y-4'><h2 className='text-2xl font-semibold'>How GoGig works</h2><ol className='list-decimal pl-6 space-y-3'><li>Clients describe a project.</li><li>Freelancers submit proposals for suitable projects.</li><li>Both parties coordinate the work through the marketplace workflow.</li></ol><p>These workflows are being tested privately; no real transaction is offered by this public demo.</p></section>
  </div>
}

export default function ReviewPreview() {
  if (PUBLIC_SHOWCASE) return <Showcase />
  return <section className='max-w-3xl mx-auto space-y-6'>
    <div className='card space-y-4'>
      <h1 className='text-3xl sm:text-4xl font-bold'>GoGig marketplace preview</h1>
      <p>Review the proposed legal disclosures and accessible interface before launch. This hosted preview is read-only: registration, job posting, messaging, orders and payments are not connected. Please do not enter personal or payment information.</p>
      <Link className='btn-indigo inline-block' to='/privacy-policy'>Review privacy notice</Link>
    </div>
    <nav className='card space-y-4' aria-label='Review documents'>
      {legalLinks.map(([path,label]) => <Link key={path} to={path} className='block underline font-semibold'>{label}</Link>)}
    </nav>
  </section>
}
