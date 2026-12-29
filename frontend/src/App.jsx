import React, { lazy, Suspense } from 'react'
import Skeleton from './components/Skeleton'
import { Routes, Route, useLocation } from 'react-router-dom'
import Home from './pages/Home'
import Navbar from './components/Navbar'
import Footer from './components/Footer'
import Legal from './pages/Legal'
import ReviewPreview from './pages/ReviewPreview'
import { PUBLIC_SHOWCASE, REVIEW_PREVIEW, PUBLIC_TEST, SiteProvider, useSite } from './config/site'
import { StaffHeader, StaffGate, StaffRedirect } from './pages/Staff'
import { Link } from 'react-router-dom'

const Services = lazy(() => import('./pages/Services'))
const ServiceRequests = lazy(() => import('./pages/Services').then(m=>({default:m.ServiceRequests})))
const StaffServices = lazy(() => import('./pages/Services').then(m=>({default:m.StaffServices})))
const StaffForum = lazy(() => import('./pages/StaffForum'))
const AccountSettings = lazy(() => import('./pages/AccountSettings'))
const Login = lazy(() => import('./pages/Login'))
const Signup = lazy(() => import('./pages/Signup'))
const Explore = lazy(() => import('./pages/Explore'))
const PostDetail = lazy(() => import('./pages/PostDetail'))
const Inbox = lazy(() => import('./pages/Inbox'))
const Dm = lazy(() => import('./pages/Dm'))
const GigDetail = lazy(() => import('./pages/GigDetail'))
const CreateGig = lazy(() => import('./pages/CreateGig'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Chat = lazy(() => import('./pages/Chat'))
const Profile = lazy(() => import('./pages/Profile'))
const Admin = lazy(() => import('./pages/Admin'))
const Notifications = lazy(() => import('./pages/Notifications'))
const Tickets = lazy(() => import('./pages/Tickets'))
const Orders = lazy(() => import('./pages/Orders'))

function TestBanner(){const site=useSite();return PUBLIC_TEST?<div className='public-test-banner' role='note'>Public non-commercial test · {site.emailVerificationAvailable?'Verified sign-in email; fictional content only':'Fictional data only'} · Demo payments only</div>:null}
export default function App(){
  const staffPath = useLocation().pathname.startsWith('/staff/')
  return (
    <SiteProvider>
    <div className='min-h-screen flex flex-col'>
      <a className='skip-link' href='#main-content'>Skip to main content</a>
      {REVIEW_PREVIEW ? <header className='header-glass'><div className='container py-4 flex flex-wrap gap-5 items-center'><Link className='text-2xl font-bold' to='/'>GoGig</Link><span>{PUBLIC_SHOWCASE ? 'Public project showcase' : 'Read-only legal review preview'}</span>{PUBLIC_SHOWCASE && <nav aria-label="Main navigation" className="flex flex-wrap gap-4"><Link className="underline" to="/explore">Explore examples</Link><Link className="underline" to="/contact">About</Link></nav>}</div></header> : staffPath ? <StaffHeader /> : <Navbar />}
      <TestBanner />
      <main id='main-content' tabIndex={-1} className='flex-grow container py-8'>
        <Suspense fallback={<Skeleton label='Loading page' />}>
        <Routes>
          <Route path='/privacy-policy' element={<Legal kind='privacy' />} />
          <Route path='/terms-and-conditions' element={<Legal kind='terms' />} />
          <Route path='/cookie-policy' element={<Legal kind='cookies' />} />
          <Route path='/refund-policy' element={<Legal kind='refunds' />} />
          <Route path='/contact' element={<Legal kind='contact' />} />
          {REVIEW_PREVIEW ? <Route path='*' element={<ReviewPreview />} /> : <>
          <Route path='/' element={<Home />} />
          <Route path='/login' element={<Login />} />
          <Route path='/signup' element={<Signup />} />
          {/* Explore shows posts and jobs */}
          <Route path='/explore' element={<Explore />} />
          <Route path='/jobs' element={<Explore mode='jobs' />} />
          <Route path='/community' element={<Explore mode='community' />} />
          <Route path='/forum' element={<Explore mode='community' />} />
          <Route path='/account/settings' element={<AccountSettings />} />
          <Route path='/services' element={<Services />} />
          <Route path='/service-requests' element={<ServiceRequests />} />
          {/* Legacy gigs path still directs to explore for backward compatibility */}
          <Route path='/gigs' element={<Explore />} />
          <Route path='/gigs/create' element={<CreateGig />} />
          <Route path='/gigs/:id' element={<GigDetail />} />
          <Route path='/dashboard' element={<Dashboard />} />
          <Route path='/chat/:jobId' element={<Chat />} />
          {/* Direct message page */}
          <Route path='/dm/:otherId' element={<Dm />} />
          <Route path='/profile/:id' element={<Profile />} />
          {/* Post detail page */}
          <Route path='/posts/:id' element={<PostDetail />} />
          <Route path='/admin' element={<StaffRedirect />} />
          <Route path='/staff/admin' element={<StaffGate admin><Admin /></StaffGate>} />
          <Route path='/staff/moderation' element={<StaffGate><Admin moderationOnly /></StaffGate>} />
          <Route path='/staff/forum' element={<StaffGate><StaffForum /></StaffGate>} />
          <Route path='/staff/services' element={<StaffGate><StaffServices /></StaffGate>} />
          <Route path='/staff/tickets' element={<StaffGate><Tickets staffMode /></StaffGate>} />
          <Route path='/staff/tickets/:id' element={<StaffGate><Tickets staffMode /></StaffGate>} />
        <Route path='/inbox' element={<Inbox />} />
        <Route path='/notifications' element={<Notifications />} />
          <Route path='/orders' element={<Orders />} />
          <Route path='/orders/:id' element={<Orders />} />
        <Route path='/tickets' element={<Tickets />} />
        <Route path='/tickets/:id' element={<Tickets />} />
        </>}
        </Routes>
        </Suspense>
      </main>
      <Footer />
    </div>
    </SiteProvider>
  )
}
