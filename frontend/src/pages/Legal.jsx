import React, { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { PUBLIC_SHOWCASE, REVIEW_PREVIEW, PUBLIC_TEST, useSite } from '../config/site'

export const legalLinks = [
  ['/privacy-policy', 'Privacy Policy'], ['/terms-and-conditions', 'Terms & Conditions'],
  ['/cookie-policy', 'Cookie Policy'], ['/refund-policy', 'Refund Policy'], ['/contact', 'Contact & business details'],
]

export function BusinessDetails() {
  const site = useSite()
  return <dl className='space-y-3'>
    <div><dt className='font-semibold'>Service name</dt><dd>GoGig</dd></div>
    <div><dt className='font-semibold'>Legal operator</dt><dd>{site.entityName || 'Not yet confirmed by the operator.'}</dd></div>
    <div><dt className='font-semibold'>Business address</dt><dd>{site.address || 'Not yet provided.'}</dd></div>
    <div><dt className='font-semibold'>Registration details</dt><dd>{site.registrationNumber || 'Not yet provided; applicability must be confirmed.'}</dd></div>
    <div><dt className='font-semibold'>Jurisdiction</dt><dd>{site.jurisdiction || 'Not yet confirmed; no governing jurisdiction is asserted.'}</dd></div>
    <div><dt className='font-semibold'>Support</dt><dd>{site.supportEmail ? <a className='underline' href={'mailto:' + site.supportEmail}>{site.supportEmail}</a> : 'Public support email not yet configured.'}</dd></div>
    <div><dt className='font-semibold'>Privacy contact</dt><dd>{site.privacyEmail ? <a className='underline' href={'mailto:' + site.privacyEmail}>{site.privacyEmail}</a> : 'Dedicated privacy contact not yet configured.'}</dd></div>
    {!REVIEW_PREVIEW && <div><dt className='font-semibold'>In-app support</dt><dd><Link className='underline' to='/tickets'>Create a support ticket (account required)</Link></dd></div>}
  </dl>
}

function Section({ title, children }) {
  return <section className='space-y-2'><h2 className='text-xl font-semibold'>{title}</h2>{children}</section>
}

function Privacy() {
  const site = useSite()
  return <>
    {PUBLIC_SHOWCASE && <Section title='This public showcase'><p>This read-only site shows fictional project examples. It has no registration, account, checkout, uploads or messaging, and the search filter runs in your browser only. No application database is connected. The hosting provider may process network and request metadata; its actual retention and applicable disclosures still require operator review.</p><p>The information below describes the separate test application and proposed future service, not information collected through this showcase.</p></Section>}
    {PUBLIC_TEST && <Section title='Public test only'><p>{site.emailVerificationAvailable?'Use an email you control for verification, and fictional display names and marketplace content. Do not include other real personal details or sensitive documents.':'Use fictional test identities and content. Do not include real personal details or upload sensitive documents.'} This is a non-commercial test, not a live hiring or payment service.</p></Section>}
    <Section title='Information the marketplace processes'>
      <ul className='list-disc pl-6 space-y-1'>
        <li>Account name, email, selected role, a salted password hash and session-token hashes for authentication and account administration. Where email verification is enabled, registration temporarily stores a keyed code hash, expiry, attempt count, and the proposed account fields; successful verification records the time.</li>
        <li>Optional public profile information, including skills, education, company, about text and profile image. Older accounts may have stored age; it is no longer requested at signup or shown publicly.</li>
        <li>Job listings, service gigs, bids, reviews, community posts, comments, reactions, and public images; private service requests, order details, messages, and categorized support ticket conversations.</li>
        <li>Order amounts, currencies, payment status and test-payment reference data. Stripe test checkout is optional; card details are entered at Stripe, not stored by GoGig.</li>
        <li>Policy acknowledgment version and time if supplied at registration. Hosting and network providers may process request metadata; actual hosting logs and retention must be confirmed.</li>
      </ul>
    </Section>
    <Section title='Purposes and visibility'>
      <p>Information supports account access, public marketplace listings, proposals, order workflows, communication, moderation, support and security. Public profile content, job posts, published service gigs, community content and reviews may be viewed by others. Service request instructions are shared with the participants. Order participants and authorized administrators can access relevant order information; support staff can review support conversations. Do not upload confidential documents, identity documents or personal information about other people to public areas.</p>
      <p>Processing grounds, including any applicable contract, legal obligation or legitimate interest, require operator and legal review. A privacy-notice acknowledgment is not a blanket consent to unrelated processing.</p>
    </Section>
    <Section title='Storage, retention and security'>
      <p>The current application uses {site.storageMode === 'postgresql' ? 'PostgreSQL for application data and uploaded images' : 'a local JSON database and uploaded-image files'}. Sessions expire after seven days; expired token records are pruned when new sessions are issued. Logout removes the current token record. No automated comprehensive record-deletion or backup-retention schedule is implemented. The operator must set retention periods, backup procedures and an account/deletion-request process before a public service launch.</p>
      <p>Verification codes expire in 10 minutes, with a five-attempt limit. Expired pending registrations and keyed rate-limit identifiers are pruned on later verification requests or successful database writes; rate-limit identifiers are retained for up to 24 hours before becoming eligible for pruning. Backup retention and scheduled deletion still need operator review.</p>
      <p>Passwords are hashed; protected API responses use access checks. Browser authentication currently uses local storage. Do not treat these controls as a guarantee of security.</p>
    </Section>
    <Section title='Processors and transfers'>
      <p>When email verification is enabled, Resend processes recipient email addresses and the transactional verification message to deliver the code. It is not used for marketing. The operator must review the provider’s retention and processing terms before enabling delivery. Stripe receives test-checkout information only when the optional Stripe test flow is configured and selected. Redis, if enabled by the operator, holds short-lived anonymous public-job results. When configured, Neon hosts PostgreSQL and Vercel hosts the test application or read-only legal preview. Hosting, log retention, processor contracts, data locations and international transfer safeguards for a live service remain to be confirmed.</p>
    </Section>
    <Section title='Privacy rights and requests'>
      <p>Depending on applicable law, individuals may have rights to access, correct, delete, restrict or object to processing, receive a copy of data, or complain to a regulator. A self-service complete export or deletion facility is not currently implemented; requests need human review and verification. Editable profile fields can be corrected in the account.</p>
      {site.privacyEmail ? <p><a className='underline' href={'mailto:' + site.privacyEmail}>Contact the configured privacy channel.</a></p> : <p>The dedicated privacy contact is pending confirmation.</p>}
      {!REVIEW_PREVIEW && <p><Link className='underline' to='/tickets?topic=privacy'>Submit a privacy-request ticket</Link> if you have an account. Do not include passwords or card details.</p>}
      <p><Link className='underline' to='/contact'>Business and contact details</Link>.</p>
    </Section>
  </>
}

function Terms() {
  const site=useSite()
  return <>
    <Section title='Scope and accounts'><p>GoGig is a freelance-marketplace prototype where clients can post jobs and freelancers can submit proposals and publish service gigs. {PUBLIC_TEST ? (site.emailVerificationAvailable?'Use your own verified email and fictional marketplace content. Do not submit any other real personal information or passwords used elsewhere.':'Use fictional identities and non-commercial test content only. Do not submit real personal information or password credentials used elsewhere.') : 'Use accurate account information, protect credentials and do not impersonate others.'} Minimum age, contractual capacity, eligibility and prohibited regions must be determined before live operation.</p></Section>
    <Section title='Acceptable use'><p>Do not use the service for unlawful tasks, deception, harassment, spam, unauthorized access, infringement, or disclosure of another person's private information without authorization. Users should have permission to publish the content and images they upload. Marketplace and moderation procedures require final operator approval.</p></Section>
    <Section title='Jobs, orders and payments'><p>Participants agree their scope, price and deliverables. This build supports demonstration payments and optional Stripe test checkout; neither is a real-money marketplace settlement. Payouts, genuine charges, refunds, cancellation and dispute handling are not implemented for commercial operation. See the <Link className='underline' to='/refund-policy'>Refund Policy</Link>.</p></Section>
    <Section title='Availability, disclaimers and liability'><p>Services and listings may be incomplete or unavailable. Email verification, when enabled, establishes access to an email inbox only. The prototype does not verify identity or professional qualifications, guarantee work quality, delivery or earnings, or hold funds in escrow. Proposed warranty exclusions, limitation of liability, indemnities and remedies require qualified legal review. No mandatory consumer rights are purportedly waived by this draft.</p></Section>
    <Section title='Governing terms and contact'><p>The operator, applicable governing law, venue, dispute resolution, amendments and notice process have not been confirmed. Do not interpret this draft as final binding service terms. <Link className='underline' to='/contact'>Review contact details.</Link></p></Section>
  </>
}
function Cookies() {
  const resetTheme = () => { try { localStorage.removeItem('theme') } catch {} window.location.reload() }
  return <>
    <Section title='Cookies and browser storage'>
      <p>No application-set HTTP cookies, advertising pixels, third-party analytics SDKs or optional tracking scripts were found in this codebase. Hosting infrastructure may set its own protection cookies; those must be checked in the actual deployment.</p>
      <div className='overflow-x-auto'><table className='w-full text-left border-collapse'><caption className='sr-only'>Application browser storage inventory</caption><thead><tr><th scope='col'>Key</th><th scope='col'>Purpose</th><th scope='col'>Duration</th></tr></thead><tbody>
        <tr><th scope='row'><code>token</code></th><td>Sign-in/session authentication</td><td>Until logout or removal; server session valid for up to seven days</td></tr>
        <tr><th scope='row'><code>theme</code></th><td>Remember a theme chosen by the visitor</td><td>Until reset or local storage is cleared</td></tr>
      </tbody></table></div>
      <p>The read-only review preview does not offer sign-in or create authentication tokens.</p>
    </Section>
    <Section title='Choices and consent'>
      <p>Only account-session storage and a user-selected display preference are used by the application. No non-essential tracker is enabled, so there is no marketing/analytics consent banner or tracking toggle for nonexistent processing. If optional trackers or embeds are added, the operator must assess applicable law, provide separate opt-in where required, and block them until a valid choice. Browser settings can clear stored data; removing the session token signs you out locally.</p>
      <button type='button' className='btn-indigo' onClick={resetTheme}>Reset saved theme preference</button>
    </Section>
  </>
}
function Refund() {
  return <>
    <Section title='Current payment mode'><p>GoGig currently supports simulated demo payments and, if configured, Stripe test-mode checkout. The application does not accept live-mode charges, transfer seller funds, or implement real refunds. A demo payment records a workflow status only and is not proof of actual settlement.</p></Section>
    <Section title='Cancellation and refund requests'><p>There is no automated cancellation/refund workflow or physical-product return service in the current build. For a test order or dispute, contact the operator through support and include the order reference, not payment credentials. No refund approval, deadline, fee or guaranteed processing time is promised by this draft.</p></Section>
    <Section title='Before commercial launch'><p>The operator and counsel must define cancellation eligibility, digital-service withdrawal rights, refund timelines and methods, chargebacks, platform responsibilities and applicable mandatory consumer protections. Any lawful rights that apply are not excluded by this draft.</p>
      {!REVIEW_PREVIEW && <p><Link className='underline' to='/tickets'>Contact order support</Link></p>}
      <p><Link className='underline' to='/contact'>Business contact information</Link>.</p>
    </Section>
  </>
}
const views = { privacy: ['Privacy Policy', Privacy], terms: ['Terms & Conditions', Terms], cookies: ['Cookie Policy', Cookies], refunds: ['Refund Policy', Refund], contact: ['Contact & business details', BusinessDetails] }
export default function Legal({ kind }) {
  const site = useSite()
  const [title, Content] = views[kind]
  useEffect(() => { const previous = document.title; document.title = title + ' | GoGig'; return () => { document.title = previous } }, [title])
  return <article className='max-w-3xl mx-auto card legal-document space-y-7'>
    <header><p className='font-semibold text-sm'>Draft for operator and legal review · {site.version}</p>
      <h1 className='text-3xl sm:text-4xl font-bold mt-2'>{title}</h1>
      <p className='mt-3'>This is a review draft, not an approved legal policy. No legal entity, effective date, jurisdiction or guarantee is assumed. Qualified legal counsel and the operator must approve the final text before commercial launch.</p>
      {REVIEW_PREVIEW && <p className='mt-2 font-semibold'>Read-only preview: accounts, listings, payments and support submissions are not connected.</p>}
    </header>
    <Content />
    <nav aria-label='Related policies' className='flex flex-wrap gap-x-4 gap-y-2 pt-4 border-t'>
      {legalLinks.map(([path, label]) => <Link key={path} className='underline' to={path}>{label}</Link>)}
    </nav>
  </article>
}
