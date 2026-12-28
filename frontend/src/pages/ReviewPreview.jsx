import React from 'react'
import { Link } from 'react-router-dom'
import { legalLinks } from './Legal'
export default function ReviewPreview() {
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
