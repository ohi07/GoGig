import React from 'react'
import { Link } from 'react-router-dom'
import { legalLinks } from '../pages/Legal'
import { PUBLIC_SHOWCASE, useSite } from '../config/site'
export default function Footer(){
  const site = useSite()
  return <footer className='border-t mt-8' style={{ backgroundColor: 'var(--card-bg)', color: 'var(--text)' }}>
    <div className='container py-6 space-y-3 text-sm'>
      <nav aria-label='Legal and business information' className='flex flex-wrap gap-x-5 gap-y-3'>
        {legalLinks.map(([path,label]) => <Link key={path} className='underline' to={path}>{label}</Link>)}
      </nav>
      <p>GoGig · {site.entityName || 'Legal operator pending confirmation'} · {PUBLIC_SHOWCASE ? 'Non-commercial public showcase' : 'Prototype / test mode'}</p>
      {site.supportEmail && <p>Support: <a className='underline' href={'mailto:' + site.supportEmail}>{site.supportEmail}</a></p>}
      <p>Policies are drafts pending operator and legal review.</p>
    </div>
  </footer>
}
