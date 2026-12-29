import React, { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import GigCard from '../components/GigCard'
import Skeleton from '../components/Skeleton'
import ResponsiveImage from '../components/ResponsiveImage'
import { fetchPage, fetchProfiles } from '../utils/paging'

/**
 * Explore page.  Shows a feed of gig posts (similar to short social
 * updates) alongside open job listings.  Users can create their own
 * posts with optional images and comment on posts via the post detail
 * page.  Jobs are fetched from the backend and filtered based on
 * the current user; open and unflagged jobs are shown for
 * visitors and freelancers.  Posts hide flagged content for
 * non‑admin/moderator users.
 */
const forumCategories = ['General', 'Introductions', 'Freelancing', 'Hiring & projects', 'Career & skills', 'Feedback']

export default function Explore({ mode = "all" }) {
  const { user } = useAuth()
  const [posts, setPosts] = useState([])
  const [topicTitle,setTopicTitle]=useState('')
  const [topicCategory,setTopicCategory]=useState('General')
  const [forumQuery,setForumQuery]=useState('')
  const [forumCategory,setForumCategory]=useState('')
  const [forumSort,setForumSort]=useState('newest')
  const [composing,setComposing]=useState(false)
  const [publishing,setPublishing]=useState(false)
  const [forumNotice,setForumNotice]=useState('')
  const forumPath=mode==='community'?'/api/posts?'+new URLSearchParams({q:forumQuery,category:forumCategory,sort:forumSort}):'/api/posts'

  const [gigs, setGigs] = useState([])
  const [params] = useSearchParams()
  const search = params.get('q') || ''
  const [query, setQuery] = useState(search)
  useEffect(() => setQuery(search), [search])
  const [loading, setLoading] = useState(true)
  const [content, setContent] = useState('')
  const [imageBase64, setImageBase64] = useState(null)
  const [imageAlt, setImageAlt] = useState('')
  const [error, setError] = useState('')
  const [userMap, setUserMap] = useState({})

  const [jobsLoading, setJobsLoading] = useState(true)
  const [jobsError, setJobsError] = useState('')
  const [jobCursor, setJobCursor] = useState(null)
  const [postCursor, setPostCursor] = useState(null)
  const [morePosts, setMorePosts] = useState(false)
  const [moreJobs, setMoreJobs] = useState(false)
  const searchRequest = useRef(null)
  const postPageRequest = useRef(null)
  const reactionLocks = useRef(new Set())
  const [reactionPending, setReactionPending] = useState({})
  const [reactionError, setReactionError] = useState('')
  const token = localStorage.getItem('token')
  const headers = token ? { Authorization: 'Bearer ' + token } : {}

  useEffect(() => {
    if(mode==='jobs')return
    const controller = new AbortController()
    postPageRequest.current?.abort()
    setMorePosts(false)
    setLoading(true)
    setPosts([])
    setError('')
    setPostCursor(null)
    const timer=setTimeout(()=>fetchPage(forumPath, { headers, signal: controller.signal })
      .then(async ({ items, next }) => {
        const profiles = await fetchProfiles(items.map(post => post.userId), token, controller.signal).catch(() => ({}))
        if (controller.signal.aborted) return
        setUserMap(profiles)
        setPosts(items)
        setPostCursor(next)
      })
      .catch(() => { if (!controller.signal.aborted) setError('Failed to load posts. Refresh to retry.') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) }),mode==='community'?300:0)
    return () => { clearTimeout(timer);controller.abort(); postPageRequest.current?.abort() }
  }, [token,mode,forumPath])

  async function loadJobs(cursor, controller) {
    const { items, next } = await fetchPage('/api/jobs?q=' + encodeURIComponent(query), { signal: controller.signal }, { cursor })
    if (controller.signal.aborted) return
    setGigs(previous => cursor ? [...previous, ...items.filter(item => !previous.some(job => job.id === item.id))] : items)
    setJobCursor(next)
  }

  useEffect(() => {
    if(mode==='community')return
    const controller = new AbortController()
    searchRequest.current?.abort()
    searchRequest.current = controller
    setJobsLoading(true)
    setMoreJobs(false)
    setJobCursor(null)
    setJobsError('')
    const timer = setTimeout(() => {
      loadJobs(null, controller)
        .catch(() => { if (!controller.signal.aborted) setJobsError('Unable to load jobs. Try changing your search.') })
        .finally(() => { if (!controller.signal.aborted) setJobsLoading(false) })
    }, 300)
    return () => { clearTimeout(timer); controller.abort(); searchRequest.current?.abort() }
  }, [query,mode])

  async function loadMoreJobs() {
    if (!jobCursor || moreJobs) return
    const controller = new AbortController()
    searchRequest.current = controller
    setMoreJobs(true)
    try { await loadJobs(jobCursor, controller) }
    catch { if (!controller.signal.aborted) setJobsError('Unable to load more jobs. Refresh to retry.') }
    finally { if (!controller.signal.aborted) setMoreJobs(false) }
  }

  async function loadMorePosts() {
    if (!postCursor || morePosts) return
    const controller = new AbortController()
    postPageRequest.current = controller
    setMorePosts(true)
    try {
      const { items, next } = await fetchPage(forumPath, { headers, signal: controller.signal }, { cursor: postCursor })
      const profiles = await fetchProfiles(items.map(post => post.userId), token, controller.signal).catch(() => ({}))
      if (controller.signal.aborted) return
      setUserMap(previous => ({ ...previous, ...profiles }))
      setPosts(previous => [...previous, ...items.filter(item => !previous.some(post => post.id === item.id))])
      setPostCursor(next)
    } catch { if (!controller.signal.aborted) setError('Unable to load more posts. Refresh to retry.') }
    finally { if (!controller.signal.aborted) setMorePosts(false) }
  }

  // One in-flight toggle per post; restore only the changed post on failure.
  async function togglePostReaction(postId) {
    const post = posts.find(item => item.id === postId)
    if (!token || !user || !post || reactionLocks.current.has(postId)) return
    reactionLocks.current.add(postId)
    setReactionPending(previous => ({ ...previous, [postId]: true }))
    setReactionError('')
    const before = post.reactions || {}
    const optimistic = { ...before }
    if (optimistic[user.id]) delete optimistic[user.id]
    else optimistic[user.id] = true
    const update = reactions => setPosts(previous => previous.map(item => item.id === postId ? { ...item, reactions } : item))
    update(optimistic)
    try {
      const res = await fetch('/api/posts/' + postId + '/react', { method: 'POST', headers })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Unable to react')
      update(data.reactions)
    } catch {
      update(before)
      setReactionError('Reaction could not be saved. Refresh before retrying.')
    } finally {
      reactionLocks.current.delete(postId)
      setReactionPending(previous => ({ ...previous, [postId]: false }))
    }
  }

  // Delete a post (owner or admin/mod)
  async function deletePost(postId) {
    const token = localStorage.getItem('token')
    if (!token) return
    const reason = window.prompt('Reason for deleting this post?', '') || ''
    try {
      const res = await fetch(`/api/posts/${postId}?reason=${encodeURIComponent(reason)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      if (res.ok) {
        setPosts((prev) => prev.filter((p) => p.id !== postId))
      }
    } catch (err) {
      // ignore
    }
  }

  // Report (flag) a post
  async function reportPost(postId) {
    const token = localStorage.getItem('token')
    if (!token) return
    try {
      const res = await fetch(`/api/posts/${postId}/report`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
      if (res.ok) {
        window.alert('Post has been reported to moderators.')
      }
    } catch (err) {
      // ignore
    }
  }

  async function handlePostSubmit(e) {
    e.preventDefault()
    if(publishing)return
    setError('')
    if (!content.trim()) {
      setError('Content is required')
      return
    }
    setPublishing(true);setForumNotice('')
    try {
      const token = localStorage.getItem('token')
      const res = await fetch('/api/posts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ content: content.trim(), imageBase64, imageAlt, ...(mode==='community'?{title:topicTitle.trim(),category:topicCategory}:{}) }),
      })
      const data = await res.json()
      if (res.ok) {
        setContent('')
        setTopicTitle('');setComposing(false);if(data.flagged)setForumNotice('Your discussion is under moderation and not publicly visible yet.');else setForumNotice('Your post was published.')
        if(mode==='community'){setForumQuery('');setForumCategory('');setForumSort('newest')}
        setImageBase64(null)
        setImageAlt('')
        // Prepend new post
        if(!data.flagged||user?.role==='admin'||user?.moderator)setPosts((prev) => [data, ...prev])
        // Add author to map
        if (!userMap[data.userId]) {
          const profileRes = await fetch(`/api/users/${data.userId}`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          })
          const profileData = await profileRes.json()
          if (profileRes.ok) {
            setUserMap((prev) => ({ ...prev, [data.userId]: profileData }))
          }
        }
      } else {
        setError(data.error || 'Failed to create post')
      }
    } catch (err) {
      setError('Failed to create post')
    } finally {setPublishing(false)}
  }

  return (
    <div className='space-y-6'>
      {mode==='community'&&<><section className='forum-hero'><div><h1 className='text-3xl sm:text-4xl font-bold'>GoGig Forum</h1><p className='mt-2'>Ask questions, exchange ideas, and connect with clients and freelancers.</p></div>{user?<button className='btn-indigo' onClick={()=>setComposing(v=>!v)}>{composing?'Close editor':'Start a discussion'}</button>:<Link to='/signup' className='btn-indigo'>Join the discussion</Link>}</section>
      <section className='card space-y-4'><div className='flex flex-wrap gap-2' aria-label='Discussion categories'>{['',...forumCategories].map(c=><button key={c||'all'} type='button' aria-pressed={forumCategory===c} className={forumCategory===c?'btn-indigo':'home-chip'} onClick={()=>setForumCategory(c)}>{c||'All discussions'}</button>)}</div>
      <div className='grid gap-3 sm:grid-cols-2'><label className='form-label'>Search discussions<input type='search' maxLength={160} value={forumQuery} onChange={e=>setForumQuery(e.target.value)} placeholder='Search topics and messages'/></label><label className='form-label'>Sort by<select aria-label='Sort discussions' value={forumSort} onChange={e=>setForumSort(e.target.value)}><option value='newest'>Latest discussions</option><option value='replies'>Most replies</option></select></label></div></section></>}
      {forumNotice&&<p role='status' className='text-gray-600'>{forumNotice}</p>}
      {error && <p role='alert' className='text-red-600'>{error}</p>}
      {/* Create Post section */}
      {mode !== 'jobs' && user && (mode!=='community'||composing) && (
        <div className='card p-4'>
          <h2 className='text-lg font-semibold mb-2'>{mode==='community'?'Start a discussion':'Create a Post'}</h2>
          <form onSubmit={handlePostSubmit} className='space-y-3'>
            {mode==='community'&&<><label className='form-label'>Discussion title<input required maxLength={160} value={topicTitle} onChange={e=>setTopicTitle(e.target.value)} placeholder='What would you like to discuss?'/></label><label className='form-label'>Discussion category<select aria-label='Discussion category' value={topicCategory} onChange={e=>setTopicCategory(e.target.value)}>{forumCategories.map(c=><option key={c}>{c}</option>)}</select></label></>}
            <label className='form-label'>Post content
<textarea
              className='w-full border px-3 py-2 rounded'
              placeholder="What's on your mind?"
              value={content} required maxLength={6000}
              onChange={(e) => setContent(e.target.value)}
              rows={3}
            ></textarea>
</label>
            <div>
              <label htmlFor='post-image' className='block mb-1 text-sm font-medium'>Image (optional)</label>
              <input id='post-image' type='file'
                accept='image/png,image/jpeg,image/webp'
                onChange={(e) => {
                  const file = e.target.files[0]
                  if (!file) {
                    setImageBase64(null)
                    return
                  }
                  const max = import.meta.env.VITE_GOGIG_HOSTED_BACKEND === 'true' ? 2.8 : 5
                  if (file.size > max * 1024 * 1024) { setError('Choose an image up to ' + max + ' MB.'); setImageBase64(null); e.target.value = ''; return }
                  const reader = new FileReader()
                  reader.onloadend = () => {
                    setImageBase64(reader.result)
                  }
                  reader.readAsDataURL(file)
                }}
              />
              {imageBase64 && (
                <ResponsiveImage
                  src={imageBase64}
                  alt='Preview'
                  className='mt-2 w-24 h-24 object-cover rounded'
                />
              )}
            </div>
            {imageBase64 && <label className='form-label'>Image description (optional, for screen readers)<input className='w-full' maxLength={240} value={imageAlt} onChange={e=>setImageAlt(e.target.value)} /></label>}
            <p className='text-sm'>Posts and images may be public. Share only content you have permission to publish.</p>
            <button type='submit' className='btn-indigo' disabled={publishing}>{publishing?'Publishing…':mode==='community'?'Publish discussion':'Publish post'}</button>
          </form>
        </div>
      )}

      {/* Posts feed */}
      {mode !== 'jobs' && <section>
        <h2
          className='text-2xl font-semibold mb-4'
          style={{ color: 'var(--primary)' }}
        >
          {mode==='community'?(forumCategory||'All discussions'):'Community feed'}
        </h2>
        {loading && <Skeleton label='Loading posts' />}
        {!loading && !error && posts.length === 0 && (
          <div className='card empty-state'><p>{mode==='community'&&(forumQuery||forumCategory)?'No matching discussions.':'No posts yet.'}</p>{mode==='community'&&(forumQuery||forumCategory)?<button className='btn-secondary' onClick={()=>{setForumQuery('');setForumCategory('')}}>Clear filters</button>:user&&mode==='community'?<button className='btn-secondary' onClick={()=>setComposing(true)}>Start a discussion</button>:user?'Use the form above to share your first post.':<Link className='home-text-link' to='/login'>Sign in to share a post.</Link>}</div>
        )}
        {reactionError && <p role='alert' className='text-red-600'>{reactionError}</p>}
        <div className='flex flex-col space-y-4'>
          {posts.map((post) => {
            // Determine image URL
            let imageSrc = null
            if (post.image) {
              if (/^https?:\/\//.test(post.image)) {
                imageSrc = post.image
              } else {
                const origin = window.location.origin
                const backend = origin
                imageSrc = backend + post.image
              }
            }
            const author = userMap[post.userId]
            return (
                <div key={post.id} className='card p-4'>
                <div className='flex items-center gap-2 mb-2'>
                  {author && author.avatar && (
                    (() => {
                      let src = author.avatar
                      if (!/^https?:\/\//.test(src)) {
                        const origin = window.location.origin
                        const backend = origin
                        src = backend + src
                      }
                      return (
                        <ResponsiveImage
                          src={src}
                          alt=''
                          className='w-8 h-8 rounded-full object-cover' width={32} height={32} thumbnail
                        />
                      )
                    })()
                  )}
                  <div>
                    {author ? (
                      <Link
                        to={`/profile/${author.id}`}
                        className='font-semibold hover:underline'
                        style={{ color: 'var(--primary)' }}
                      >
                        {author.name}
                      </Link>
                    ) : (
                      <span className='font-semibold'>{post.userId}</span>
                    )}
                    <span className='text-xs text-gray-500 ml-2'>
                      {new Date(post.createdAt).toLocaleString()}
                    </span>
                  </div>
                </div>
                {mode==='community'&&<div className='mb-2'><span className='listing-category'>{post.category||'General'}</span></div>}
                {post.title&&<h3 className='text-xl font-semibold mb-2'><Link className='nav-link hover:underline' to={'/posts/'+post.id}>{post.title}</Link></h3>}
                <p className={mode==='community'?'listing-summary whitespace-pre-wrap':'whitespace-pre-wrap'}>{post.content}</p>
                {imageSrc && (
                  <ResponsiveImage
                    src={imageSrc}
                    alt={post.imageAlt || 'Image shared with this post'}
                    className='mt-2 w-full h-64 object-cover rounded' width={640} height={256}
                  />
                )}
                <div className='mt-2 text-sm flex flex-wrap items-center gap-4'>
                  {/* Heart reaction button */}
                  {user && (
                    <button
                      type='button'
                      onClick={() => togglePostReaction(post.id)}
                      disabled={reactionPending[post.id]} aria-pressed={Boolean(post.reactions?.[user.id])} aria-label='Toggle heart reaction'
                      className='flex items-center gap-1 text-sm'
                      style={{ color: post.reactions && post.reactions[user?.id] ? 'var(--danger)' : 'var(--primary)' }}
                    >
                      ❤️
                      {post.reactions && Object.keys(post.reactions).length > 0 && (
                        <span>{Object.keys(post.reactions).length}</span>
                      )}
                    </button>
                  )}
                  <Link
                    to={`/posts/${post.id}`}
                    className='hover:underline'
                    style={{ color: 'var(--primary)' }}
                  >
                    {mode==='community'?`Read discussion · ${post.replyCount||0} ${post.replyCount===1?'reply':'replies'}`:'View & Comment'}
                  </Link>
                  {/* Post actions */}
                  {user && user.id === post.userId && (
                    <button
                      type='button'
                      onClick={() => deletePost(post.id)}
                      className='text-xs text-red-500 hover:underline'
                    >
                      Delete
                    </button>
                  )}
                  {user && user.id !== post.userId && (
                    <button
                      type='button'
                      onClick={() => reportPost(post.id)}
                      className='text-xs text-yellow-600 hover:underline'
                    >
                      Report
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
        {postCursor && <button className='btn-indigo mt-4' disabled={morePosts} onClick={loadMorePosts}>{morePosts ? 'Loading…' : 'Load more posts'}</button>}
      </section>}

      {/* Gigs feed */}
      {mode !== 'community' && <section>
        <div className='flex flex-wrap items-center justify-between gap-3 mb-4'>
          <h2 className='text-2xl font-semibold' style={{ color: 'var(--primary)' }}>
            Jobs
          </h2>
          <input
            className='border px-3 py-2 rounded'
            placeholder='Search jobs…' aria-label='Search jobs' type='search'
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {jobsLoading && <Skeleton label='Loading jobs' />}
        {jobsError && <p role='alert' className='text-red-600'>{jobsError}</p>}
        {!jobsLoading && !jobsError && gigs.length === 0 && (
          <p className='card'>No jobs found. {query ? <button onClick={() => setQuery('')} className='underline'>Clear search</button> : <Link to={user?.role === 'client' ? '/gigs/create' : '/signup'} className='underline'>Post a job</Link>}</p>
        )}
        {!jobsLoading && (
          <div className='flex flex-col space-y-4'>
            {gigs.map((g) => (
              <GigCard key={g.id} gig={g} />
            ))}
          </div>
        )}
        {jobCursor && <button className='btn-indigo mt-4' disabled={moreJobs} onClick={loadMoreJobs}>{moreJobs ? 'Loading…' : 'Load more jobs'}</button>}
      </section>}
    </div>
  )
}