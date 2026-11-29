'use client'

import { usePullToRefresh } from '@/lib/use-pull-to-refresh'
import { useEffect, useRef, useState } from 'react'
import {
  Bell, Bookmark, ChevronLeft, ChevronUp, Clock, Flame, History, Home, LoaderCircle,
  Menu, MessageSquare, Mic, Music2, Play, Search, Share2, SkipBack, SkipForward,
  ThumbsUp, Trash2, Users, X, Monitor, Check, Video, Library, RotateCw,
} from 'lucide-react'

type Result = {
  id: string; title: string; channel: string; channelId: string; thumbnail: string; duration: string
  viewCount?: string; likeCount?: string; commentCount?: string; publishedAt?: string; description?: string
  channelAvatar?: string
}
type Channel = {
  id: string; name: string
  avatar?: string; handle?: string; subs?: string; videos?: string; description?: string; banner?: string
}
type Comment = { id: string; author: string; authorImage: string; text: string; likes: number; publishedAt: string; replies?: number }
type View = 'home' | 'history' | 'liked' | 'trending' | 'subscriptions' | 'watchlater' | 'channel'

const RELOAD_FEED_KEY = 'playtube-reload-feed'
const HISTORY_KEY = 'playtube-history'
const LIKED_KEY = 'playtube-liked'
const WATCH_LATER_KEY = 'playtube-watchlater'
const SUBS_KEY = 'playtube-subscriptions'
const AUTOPLAY_KEY = 'playtube-autoplay'
const GUITAR_PICKS = [
  { id: 'p7p72OchGV0', title: 'Neon (Live in L.A.)', channel: 'John Mayer' },
  { id: 'Z5NoQg8LdDk', title: 'Playing God', channel: 'Polyphia' },
  { id: '9_gkpYORQLU', title: 'G.O.A.T.', channel: 'Polyphia' },
].map(video => normalize({ ...video, thumbnail: `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg` }))
const CHIPS = ['All', 'Music', 'Bollywood', 'Bhojpuri', 'Punjabi', 'Arijit Singh', 'Old Classics', 'New Releases', 'Live']

function loadStored<T>(key: string): T[] {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveStored(key: string, value: unknown) {
  try { window.localStorage.setItem(key, JSON.stringify(value)) } catch { /* storage unavailable */ }
}

function normalize(video: Partial<Result> & { id: string }): Result {
  return {
    id: video.id,
    title: video.title ?? '',
    channel: video.channel ?? '',
    channelId: video.channelId ?? '',
    thumbnail: video.thumbnail ?? '',
    duration: video.duration ?? '—',
    viewCount: video.viewCount ?? '',
    likeCount: video.likeCount ?? '',
    commentCount: video.commentCount ?? '',
    publishedAt: video.publishedAt ?? '',
    description: video.description ?? '',
    channelAvatar: video.channelAvatar ?? '',
  }
}

function formatViews(viewCount?: string) {
  const n = Number(viewCount ?? 0)
  if (!n) return ''
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M views`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K views`
  return `${n} views`
}

function formatCompact(count?: string) {
  const n = Number(count ?? 0)
  if (!n) return ''
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`
  return `${n}`
}

function formatDate(publishedAt?: string) {
  if (!publishedAt) return ''
  const date = new Date(publishedAt)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

// A fresh request for page one often returns the identical YouTube chart.
async function fetchFeedPage(base: string, fresh: boolean, refresh?: URLSearchParams) {
  const seen = new Set(refresh?.getAll('seen') ?? [])
  let cursor = refresh?.get('cursor') || ''
  const tried = new Set<string>()
  let fallback: Result[] = []
  let nextPageToken: string | null = null
  while (tried.size < 3 && !tried.has(cursor)) {
    tried.add(cursor)
    const url = new URL(base, window.location.origin)
    if (fresh) url.searchParams.set('fresh', '1')
    if (cursor) url.searchParams.set('pageToken', cursor)
    const response = await fetch(url, fresh ? { cache: 'no-store' } : undefined)
    const data = await response.json()
    if (!response.ok) {
      if (cursor && response.status === 400 && !tried.has('')) {
        cursor = ''
        continue
      }
      throw new Error(data.error || 'Could not load videos.')
    }
    const batch: Result[] = (data.items ?? []).map(normalize)
    nextPageToken = data.nextPageToken || null
    if (!seen.size) return { items: batch, nextPageToken, repeated: false }
    const items = batch.filter(video => !seen.has(video.id))
    if (items.length) return { items, nextPageToken, repeated: false }
    if (!fallback.length) fallback = batch
    cursor = nextPageToken || ''
  }
  return { items: fallback, nextPageToken, repeated: true }
}

export default function Page() {
  const moreButton = useRef<HTMLButtonElement>(null)
  const [feedNotice, setFeedNotice] = useState('')
  const reloadTarget = useRef<URLSearchParams | null>(null)
  const [query, setQuery] = useState('')
  const [queue, setQueue] = useState<Result[]>([])
  // Player state is separate from the feed: the feed list (queue) can be
  // searched and browsed while a song keeps playing in the mini-player.
  const [playerQueue, setPlayerQueue] = useState<Result[]>([])
  const [playerIndex, setPlayerIndex] = useState(-1)
  const [mobileSearch, setMobileSearch] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  useEffect(() => { if (mobileSearch) searchInput.current?.focus() }, [mobileSearch])
  const [minimized, setMinimized] = useState(false)
  const [nextPageToken, setNextPageToken] = useState<string | null>(null)
  // The exact list "Load more" continues: the search or channel that produced
  // the current feed. (Using the search box text here would be wrong — the
  // user may have typed something new without submitting, and a channel page
  // has no search text at all.)
  const [moreBase, setMoreBase] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [localMediaLabel, setLocalMediaLabel] = useState('')
  useEffect(() => {
    if (navigator.userAgent.includes('PlayTubeLocalVideo/1')) setLocalMediaLabel('Local music & videos')
    else if (navigator.userAgent.includes('PlayTubeLocalMusic/1')) setLocalMediaLabel('Local music')
  }, [])
  const [playing, setPlaying] = useState(false)
  const [listening, setListening] = useState(false)
  const [voiceSupported, setVoiceSupported] = useState(true)
  const [view, setView] = useState<View>('home')
  const [theater, setTheater] = useState(false)
  const [autoplay, setAutoplay] = useState(true)
  const autoplayRef = useRef(true)
  const [compactRail, setCompactRail] = useState(false)
  const [feedQuery, setFeedQuery] = useState('')
  const requestId = useRef(0)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [history, setHistory] = useState<Result[]>([])
  const [liked, setLiked] = useState<Result[]>([])
  const [watchLater, setWatchLater] = useState<Result[]>([])
  const [subscriptions, setSubscriptions] = useState<Channel[]>([])
  const [channelView, setChannelView] = useState<Channel | null>(null)
  const [channelDetails, setChannelDetails] = useState<Channel | null>(null)
  const [comments, setComments] = useState<Comment[]>([])
  const [commentsFailed, setCommentsFailed] = useState(false)
  const [descExpanded, setDescExpanded] = useState(false)
  const [shareNote, setShareNote] = useState('')
  const [homeHead, setHomeHead] = useState('Trending in India')

  const recognitionRef = useRef<{
    start: () => void; stop: () => void; lang: string; interimResults: boolean; continuous: boolean
    onresult: ((event: { results: { [index: number]: { [index: number]: { transcript: string } } } }) => void) | null
    onend: (() => void) | null; onerror: ((event: { error?: string }) => void) | null
    onstart?: (() => void) | null; onnomatch?: (() => void) | null
  } | null>(null)
  const playbackSeconds = useRef(0)
  const videoRef = useRef<HTMLIFrameElement>(null)
  const watchRef = useRef<HTMLElement>(null)
  const queueRef = useRef<Result[]>([])
  const playerQueueRef = useRef<Result[]>([])
  const playerIndexRef = useRef(-1)
  const historyRef = useRef<Result[]>([])
  const likedRef = useRef<Result[]>([])
  const watchLaterRef = useRef<Result[]>([])
  const subsRef = useRef<Channel[]>([])
  // List the playing video came from, so Back returns there.
  const backViewRef = useRef<View>('home')
  const minimizedRef = useRef(false)
  const playerVideoRef = useRef<Result | null>(null)
  const sidebarOpenRef = useRef(false)

  const playerVideo = playerIndex >= 0 ? playerQueue[playerIndex] : null
  const upNext = playerVideo ? playerQueue.slice(playerIndex + 1) : []
  const canPrev = playerIndex > 0
  const canNext = playerVideo != null && playerIndex < playerQueue.length - 1
  const isLiked = playerVideo ? liked.some((v) => v.id === playerVideo.id) : false
  const isSavedLater = playerVideo ? watchLater.some((v) => v.id === playerVideo.id) : false
  const isSubscribed = playerVideo && playerVideo.channelId ? subscriptions.some((c) => c.id === playerVideo.channelId) : false
  const selectedChannel: Channel | null = playerVideo && playerVideo.channelId ? { id: playerVideo.channelId, name: playerVideo.channel } : null

  function syncQueue(list: Result[]) {
    queueRef.current = list
    setQueue(list)
  }

  function rememberPlayed(video: Result) {
    const updated = [video, ...historyRef.current.filter((v) => v.id !== video.id)].slice(0, 100)
    historyRef.current = updated
    setHistory(updated)
    saveStored(HISTORY_KEY, updated)
  }

  function playAt(index: number) {
    const video = playerQueueRef.current[index]
    if (!video) return
    playerIndexRef.current = index
    setPlayerIndex(index)
    if (playerVideoRef.current?.id !== video.id) {
      playbackSeconds.current = 0
      setPlaying(false)
    }
    if (!minimizedRef.current) setView('home')
    setDescExpanded(false)
    rememberPlayed(video)
  }

  function playVideo(video: Result, list: Result[]) {
    const index = list.findIndex((v) => v.id === video.id)
    if (index < 0) return
    if (!playerVideo || minimized) backViewRef.current = view
    playerQueueRef.current = list
    setPlayerQueue(list)
    minimizedRef.current = false
    setMinimized(false)
    playAt(index)
  }

  function playNext() {
    if (playerIndexRef.current < playerQueueRef.current.length - 1) playAt(playerIndexRef.current + 1)
  }

  function playPrev() {
    if (playerIndexRef.current > 0) playAt(playerIndexRef.current - 1)
  }

  function minimizePlayer() {
    minimizedRef.current = true
    setMinimized(true)
  }

  // Back from the watch view: the song keeps playing in the mini-player
  // and the user returns to the list the video came from, free to search
  // another song.
  function exitWatch() {
    minimizePlayer()
    setView(backViewRef.current ?? 'home')
  }

  function expandPlayer() {
    minimizedRef.current = false
    setMinimized(false)
    setView('home')
  }

  function closePlayer() {
    playbackSeconds.current = 0
    playerQueueRef.current = []
    playerIndexRef.current = -1
    setPlayerQueue([])
    setPlayerIndex(-1)
    setPlaying(false)
    minimizedRef.current = false
    setMinimized(false)
  }

  function toggleInList(list: Result[], ref: { current: Result[] }, set: (v: Result[]) => void, key: string, video: Result) {
    const updated = list.some((v) => v.id === video.id) ? list.filter((v) => v.id !== video.id) : [video, ...list]
    ref.current = updated
    set(updated)
    saveStored(key, updated)
  }

  function toggleLike() {
    if (playerVideo) toggleInList(liked, likedRef, setLiked, LIKED_KEY, playerVideo)
  }

  function toggleWatchLater() {
    if (playerVideo) toggleInList(watchLater, watchLaterRef, setWatchLater, WATCH_LATER_KEY, playerVideo)
  }

  function toggleSubscribe(channel: Channel | null) {
    if (!channel || !channel.id) return
    const updated = subsRef.current.some((c) => c.id === channel.id)
      ? subsRef.current.filter((c) => c.id !== channel.id)
      : [channel, ...subsRef.current]
    subsRef.current = updated
    setSubscriptions(updated)
    saveStored(SUBS_KEY, updated)
  }

  async function shareVideo() {
    if (!playerVideo) return
    const url = `https://www.youtube.com/watch?v=${playerVideo.id}`
    try {
      if (navigator.share) await navigator.share({ title: playerVideo.title, url })
      else {
        await navigator.clipboard.writeText(url)
        setShareNote('Link copied')
        window.setTimeout(() => setShareNote(''), 2000)
      }
    } catch { /* share dismissed */ }
  }

  function clearHistory() {
    historyRef.current = []
    setHistory([])
    try { window.localStorage.removeItem(HISTORY_KEY) } catch { /* storage unavailable */ }
  }

  function removeFromHistory(id: string) {
    const updated = historyRef.current.filter((v) => v.id !== id)
    historyRef.current = updated
    setHistory(updated)
    saveStored(HISTORY_KEY, updated)
  }

  async function runSearch(searchText: string, fresh = false, refresh?: URLSearchParams): Promise<boolean> {
    const value = searchText.trim()
    if (!value) return false
    if (playerVideo) minimizePlayer()
    const request = ++requestId.current
    setLoading(true)
    setError('')
    setFeedNotice('')
    setView('home')
    setFeedQuery(value)
    setNextPageToken(null)
    setHomeHead(`Results for “${value}”`)
    try {
      const data = await fetchFeedPage(`/api/youtube/search?q=${encodeURIComponent(value)}`, fresh, refresh)
      if (request !== requestId.current) return false
      syncQueue(data.items)
      if (data.repeated) setFeedNotice('No additional videos found on this refresh.')
      setNextPageToken(data.nextPageToken ?? null)
      setMoreBase(`/api/youtube/search?q=${encodeURIComponent(value)}`)
      return true
    } catch (searchError) {
      if (request !== requestId.current) return false
      syncQueue([])
      setMoreBase(null)
      setError(searchError instanceof Error ? searchError.message : 'Search failed')
      return false
    } finally {
      if (request === requestId.current) setLoading(false)
    }
  }

  async function searchYouTube(event: React.FormEvent, submittedQuery = query) {
    event.preventDefault()
    setMobileSearch(false)
    await runSearch(submittedQuery)
  }

  async function loadMore() {
    if (!nextPageToken || loading || !moreBase) return
    const request = ++requestId.current
    setLoading(true)
    setError('')
    try {
      const response = await fetch(`${moreBase}${moreBase.includes('?') ? '&' : '?'}pageToken=${encodeURIComponent(nextPageToken)}`)
      const data = await response.json()
      if (request !== requestId.current) return
      if (!response.ok) throw new Error(data.error ?? 'Could not load more videos')
      const known = new Set(queueRef.current.map(video => video.id))
      const updated = [...queueRef.current, ...(data.items ?? []).map(normalize).filter((video: Result) => !known.has(video.id))]
      queueRef.current = updated
      setQueue(updated)
      setNextPageToken(data.nextPageToken ?? null)
    } catch (loadError) {
      if (request !== requestId.current) return
      setError(loadError instanceof Error ? loadError.message : 'Could not load more videos')
    } finally {
      if (request === requestId.current) setLoading(false)
    }
  }

  useEffect(() => {
    const button = moreButton.current
    if (!button || loading || !nextPageToken || error || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        void loadMore()
      }
    })
    observer.observe(button)
    return () => observer.disconnect()
  }, [loading, nextPageToken, error, view, minimized, playerVideo])

  async function loadTrending(fresh = false, refresh?: URLSearchParams): Promise<boolean> {
    if (playerVideo) minimizePlayer()
    const request = ++requestId.current
    setLoading(true)
    setError('')
    setFeedNotice('')
    setView('trending')
    try {
      const data = await fetchFeedPage('/api/youtube/trending', fresh, refresh)
      if (request !== requestId.current) return false
      syncQueue(data.items)
      if (data.repeated) setFeedNotice('No additional videos found on this refresh.')
      setNextPageToken(data.nextPageToken ?? null)
      setMoreBase('/api/youtube/trending')
      return true
    } catch (trendError) {
      if (request !== requestId.current) return false
      syncQueue([])
      setError(trendError instanceof Error ? trendError.message : 'Could not load trending videos')
      return false
    } finally {
      if (request === requestId.current) setLoading(false)
    }
  }

  async function openChannel(channel: Channel, fresh = false, refresh?: URLSearchParams): Promise<boolean> {
    if (!channel.id) return false
    if (playerVideo) minimizePlayer()
    setChannelView(channel)
    setView('channel')
    const request = ++requestId.current
    setLoading(true)
    setError('')
    setFeedNotice('')
    // Channel page header details (avatar, banner, subscribers, counts).
    fetch(`/api/youtube/channel?id=${encodeURIComponent(channel.id)}${fresh ? '&fresh=1' : ''}`, fresh ? { cache: 'no-store' } : undefined)
      .then((r) => r.json().then((d) => ({ ok: r.ok, data: d })))
      .then(({ ok, data }) => {
        if (!ok || request !== requestId.current) return
        setChannelView({
          id: data.id, name: data.title, avatar: data.avatar, handle: data.handle,
          subs: data.subscriberCount, videos: data.videoCount, description: data.description, banner: data.banner,
        })
      })
      .catch(() => {})
    try {
      const data = await fetchFeedPage(`/api/youtube/search?channelId=${encodeURIComponent(channel.id)}`, fresh, refresh)
      if (request !== requestId.current) return false
      syncQueue(data.items)
      if (data.repeated) setFeedNotice('No additional videos found on this refresh.')
      setNextPageToken(data.nextPageToken ?? null)
      setMoreBase(`/api/youtube/search?channelId=${encodeURIComponent(channel.id)}`)
      return true
    } catch (channelError) {
      if (request !== requestId.current) return false
      syncQueue([])
      setMoreBase(null)
      setError(channelError instanceof Error ? channelError.message : 'Could not load channel videos')
      return false
    } finally {
      if (request === requestId.current) setLoading(false)
    }
  }

  async function toggleVoiceSearch() {
    // In the PlayTube Android app, the mic is handled by the phone itself
    // (Android's own speech recognizer, bridged in as window.PlayTubeMic),
    // because an app WebView does not reliably provide web speech recognition.
    // In a normal browser this block is skipped and web speech is used below.
    const nativeWindow = window as typeof window & {
      PlayTubeMic?: { startListening: () => void; stopListening: () => void }
      __playtubeMicResult?: (transcript: string) => void
      __playtubeMicError?: (code: string) => void
    }
    const nativeMic = nativeWindow.PlayTubeMic
    if (listening) {
      if (nativeMic) {
        try { nativeMic.stopListening() } catch { /* already stopped */ }
      }
      recognitionRef.current?.stop()
      setListening(false)
      return
    }
    if (nativeMic && typeof nativeMic.startListening === 'function') {
      setError('')
      nativeWindow.__playtubeMicResult = (transcript: string) => {
        setListening(false)
        const value = (transcript ?? '').trim()
        if (!value) {
          setError('I could not understand that. Please try again.')
          return
        }
        setQuery(value)
        void runSearch(value)
      }
      nativeWindow.__playtubeMicError = (code: string) => {
        setListening(false)
        if (code === 'no-speech') setError('No speech detected. Tap the microphone and speak clearly.')
        else if (code === 'not-allowed') setError('Microphone access is blocked. Allow microphone access for PlayTube, then try again.')
        else if (code === 'not-supported') setError('Voice search is not available on this device. Type your song title instead.')
        else setError('Voice search could not start. Try the microphone again.')
      }
      try {
        nativeMic.startListening()
        setListening(true)
      } catch {
        setListening(false)
        setError('Voice search could not start. Tap the microphone again.')
      }
      return
    }
    const speechWindow = window as typeof window & {
      SpeechRecognition?: new () => NonNullable<typeof recognitionRef.current>
      webkitSpeechRecognition?: new () => NonNullable<typeof recognitionRef.current>
    }
    const SpeechRecognitionClass = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition
    if (!window.isSecureContext) {
      setError('Voice search requires HTTPS. Open the deployed HTTPS address and allow microphone access.')
      return
    }
    if (!SpeechRecognitionClass) {
      setVoiceSupported(false)
      setError('Voice search is supported in Chrome, Edge, and Safari. Firefox does not provide speech recognition yet; type your song title instead.')
      return
    }
    setVoiceSupported(true)
    recognitionRef.current?.stop()
    const recognition = new SpeechRecognitionClass()
    recognition.lang = navigator.language || 'en-US'
    recognition.interimResults = false
    recognition.continuous = false
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim() ?? ''
      setListening(false)
      if (!transcript) {
        setError('I could not understand that. Please try again.')
        return
      }
      setQuery(transcript)
      void runSearch(transcript)
    }
    recognition.onstart = () => { setListening(true); setError('') }
    recognition.onnomatch = () => {
      setListening(false)
      setError('I could not understand that. Please try again.')
    }
    recognition.onend = () => { setListening(false); recognitionRef.current = null }
    recognition.onerror = (event) => {
      setListening(false)
      recognitionRef.current = null
      const code = event.error
      if (code === 'not-allowed' || code === 'service-not-allowed') setError('Microphone access is blocked. Allow microphone access for this deployed site, then try again.')
      else if (code === 'audio-capture') setError('No microphone was detected. Connect a microphone and try again.')
      else if (code === 'no-speech') setError('No speech detected. Tap the microphone and speak clearly.')
      else setError('Voice search could not start. Try the microphone again.')
    }
    recognitionRef.current = recognition
    setError('')
    try {
      recognition.start()
      setListening(true)
    } catch {
      setListening(false)
      recognitionRef.current = null
      setError('Voice search could not start. Tap the microphone again.')
    }
  }

  function clearSearch() {
    ++requestId.current
    setLoading(false)
    setFeedQuery('')
    recognitionRef.current?.stop()
    setListening(false)
    setQuery('')
    syncQueue([])
    setNextPageToken(null)
    setMoreBase(null)
    setError('')
  }

  // Home (or the logo) always reloads the home feed — YouTube's own
  // recommendations — and leaves any playing video behind.
  function goHome() {
    setSidebarOpen(false)
    if (view === 'home' && !feedQuery && (!playerVideo || minimized) && queue.length) {
      refreshFeed()
      return
    }
    void loadHomeFeed(true)
  }

  function sendPlayerCommand(func: 'playVideo' | 'pauseVideo') {
    const player = videoRef.current?.contentWindow
    if (!player) return
    const message = JSON.stringify({ event: 'command', func, args: [] })
    player.postMessage(message, 'https://www.youtube.com')
    player.postMessage(message, 'https://www.youtube-nocookie.com')
  }

  function startVideoPlayback() {
    const player = videoRef.current?.contentWindow
    if (!player) return
    const setup = JSON.stringify({ event: 'listening', id: '1', channel: 'channel' })
    const listener = JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'] })
    player.postMessage(setup, 'https://www.youtube.com')
    player.postMessage(listener, 'https://www.youtube.com')
    player.postMessage(setup, 'https://www.youtube-nocookie.com')
    player.postMessage(listener, 'https://www.youtube-nocookie.com')
    player.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onError'] }), 'https://www.youtube.com')
  }

  // Home feed is YouTube's own recommendations: India's most-popular
  // videos, straight from YouTube — not picks built from this device's
  // watch history. Search and chips still work exactly as before.
  async function loadHomeFeed(fresh = false, refresh?: URLSearchParams): Promise<boolean> {
    if (playerVideo) minimizePlayer()
    const request = ++requestId.current
    setLoading(true)
    setError('')
    setFeedNotice('')
    setView('home')
    setQuery('')
    setFeedQuery('')
    try {
      const data = await fetchFeedPage('/api/youtube/trending', fresh, refresh)
      if (request !== requestId.current) return false
      syncQueue(data.items)
      if (data.repeated) setFeedNotice('No additional videos found on this refresh.')
      setHomeHead('Trending in India')
      setNextPageToken(data.nextPageToken ?? null)
      setMoreBase('/api/youtube/trending')
      return true
    } catch (homeError) {
      if (request !== requestId.current) return false
      syncQueue(GUITAR_PICKS)
      setHomeHead('Guitar picks')
      setNextPageToken(null)
      setMoreBase(null)
      setError('Live trending is unavailable. Showing guitar picks.')
      return false
    } finally {
      if (request === requestId.current) setLoading(false)
    }
  }

  // First open: restore on-device lists, then load the home feed.
  useEffect(() => {
    const storedHistory = loadStored<Result>(HISTORY_KEY)
    const storedLiked = loadStored<Result>(LIKED_KEY)
    const storedLater = loadStored<Result>(WATCH_LATER_KEY)
    const storedSubs = loadStored<Channel>(SUBS_KEY)
    historyRef.current = storedHistory
    likedRef.current = storedLiked
    watchLaterRef.current = storedLater
    subsRef.current = storedSubs
    setHistory(storedHistory)
    setLiked(storedLiked)
    setWatchLater(storedLater)
    setSubscriptions(storedSubs)
    autoplayRef.current = loadStored<boolean>(AUTOPLAY_KEY)[0] !== false
    setAutoplay(autoplayRef.current)
    if (!reloadTarget.current) {
      let saved = ''
      try {
        saved = sessionStorage.getItem(RELOAD_FEED_KEY) || ''
        sessionStorage.removeItem(RELOAD_FEED_KEY)
      } catch { /* Guest browsing also works when session storage is unavailable. */ }
      reloadTarget.current = new URLSearchParams(saved)
    }
    const target = reloadTarget.current
    const search = target.get('q')
    const channelId = target.get('channel')
    if (target.get('view') === 'channel' && channelId) {
      void openChannel({ id: channelId, name: target.get('name') || '' }, true, target)
    } else if (target.get('view') === 'trending') {
      void loadTrending(true, target)
    } else if (search) {
      setQuery(search)
      void runSearch(search, true, target)
    } else {
      const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
      void loadHomeFeed(target.has('view') || navigation?.type === 'reload', target)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Full channel details for the playing video (avatar, subscribers),
  // like the channel row under YouTube's player.
  useEffect(() => {
    if (!playerVideo?.channelId) {
      setChannelDetails(null)
      return
    }
    let cancelled = false
    fetch(`/api/youtube/channel?id=${encodeURIComponent(playerVideo.channelId)}`)
      .then((r) => r.json().then((d) => ({ ok: r.ok, data: d })))
      .then(({ ok, data }) => {
        if (cancelled || !ok) return
        setChannelDetails({
          id: data.id, name: data.title, avatar: data.avatar, handle: data.handle,
          subs: data.subscriberCount, videos: data.videoCount, description: data.description, banner: data.banner,
        })
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [playerVideo])

  // Comments for the playing video.
  useEffect(() => {
    if (!playerVideo) {
      setComments([])
      return
    }
    let cancelled = false
    setCommentsFailed(false)
    setComments([])
    fetch(`/api/youtube/comments?videoId=${encodeURIComponent(playerVideo.id)}`)
      .then((r) => r.json().then((d) => ({ ok: r.ok, data: d })))
      .then(({ ok, data }) => {
        if (cancelled) return
        if (ok) setComments(data.items ?? [])
        else setCommentsFailed(true)
      })
      .catch(() => { if (!cancelled) setCommentsFailed(true) })
    return () => { cancelled = true }
  }, [playerVideo])

  // Scroll to the player only when the full watch view opens, never when
  // it shrinks to the mini-player.
  useEffect(() => {
    if (playerVideo && !minimized) watchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [playerVideo, minimized])

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) sendPlayerCommand('pauseVideo')
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  // MediaSession (headset / notification controls) for the playing video.
  useEffect(() => {
    if ('mediaSession' in navigator && playerVideo) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: playerVideo.title,
        artist: playerVideo.channel,
        album: 'PlayTube',
      })
      navigator.mediaSession.setActionHandler('nexttrack', () => { if (!document.hidden) playNext() })
      navigator.mediaSession.setActionHandler('previoustrack', () => { if (!document.hidden) playPrev() })
      navigator.mediaSession.setActionHandler('play', () => { if (!document.hidden) sendPlayerCommand('playVideo') })
      navigator.mediaSession.setActionHandler('pause', () => sendPlayerCommand('pauseVideo'))
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'
    }
    return () => {
      if ('mediaSession' in navigator) {
        navigator.mediaSession.setActionHandler('nexttrack', null)
        navigator.mediaSession.setActionHandler('previoustrack', null)
        navigator.mediaSession.setActionHandler('play', null)
        navigator.mediaSession.setActionHandler('pause', null)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerVideo, playing])

  // Phone back button inside the APK (window.__playtubeGoBack): first
  // press leaves the watch view with the song still playing in the
  // mini-player, instead of closing the app.
  useEffect(() => {
    playerVideoRef.current = playerVideo
    sidebarOpenRef.current = sidebarOpen
    minimizedRef.current = minimized
    ;(window as unknown as { __playtubeGoBack?: () => boolean }).__playtubeGoBack = () => {
      if (sidebarOpenRef.current) {
        setSidebarOpen(false)
        sidebarOpenRef.current = false
        return true
      }
      if (playerVideoRef.current && !minimizedRef.current) {
        exitWatch()
        return true
      }
      return false
    }
  })

  useEffect(() => {
    const handleYouTubeMessage = (event: MessageEvent) => {
      if (event.origin !== 'https://www.youtube.com' || event.source !== videoRef.current?.contentWindow) return
      let message: { event?: string; info?: number | { currentTime?: number } }
      try { message = typeof event.data === 'string' ? JSON.parse(event.data) : event.data } catch { return }
      if (message?.event === 'infoDelivery' && typeof message.info === 'object') {
        const seconds = message.info?.currentTime
        if (typeof seconds === 'number' && Number.isFinite(seconds)) playbackSeconds.current = Math.max(0, Math.floor(seconds))
        return
      }
      if (message?.event === 'onError') setPlaying(false)
      if (message?.event !== 'onStateChange') return
      if (message.info !== 3) setPlaying(message.info === 1)
      if (message.info !== 0) return
      if (autoplayRef.current && playerIndexRef.current < playerQueueRef.current.length - 1) playAt(playerIndexRef.current + 1)
      else setPlaying(false)
    }
    window.addEventListener('message', handleYouTubeMessage)
    return () => window.removeEventListener('message', handleYouTubeMessage)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function chipSearch(chip: string) {
    if (chip === 'All') {
      void loadHomeFeed()
      return
    }
    setQuery(chip)
    void runSearch(chip)
  }

  function openView(next: View) {
    if (playerVideo) minimizePlayer()
    setError('')
    ++requestId.current
    setLoading(false)
    setView(next)
    setSidebarOpen(false)
    if (next !== 'channel') setChannelView(null)
  }

  function videoCard(video: Result, list: Result[], showDesc = false) {
    const meta = [formatViews(video.viewCount), formatDate(video.publishedAt)].filter(Boolean).join(' • ')
    return (
      <article className="yt-card-wrap" key={video.id}>
      <button className="yt-card" onClick={() => playVideo(video, list)}>
        <span className="yt-thumb">
          {video.thumbnail && <img src={video.thumbnail} alt="" loading="lazy" />}
          {video.duration !== '—' && <b>{video.duration}</b>}
        </span>
        <span className="yt-card-row">
          {video.channelAvatar
            ? <span className="yt-card-avatar"><img src={video.channelAvatar} alt="" loading="lazy" /></span>
            : <span className="yt-card-avatar">{(video.channel || '?').trim().charAt(0).toUpperCase()}</span>}
          <span className="yt-card-text"><strong>{video.title}</strong><small>{video.channel}</small>{meta && <small>{meta}</small>}
            {showDesc && video.description && <small className="yt-card-desc">{video.description.slice(0, 120)}{video.description.length > 120 ? '…' : ''}</small>}
          </span>
        </span>
      </button>
      <button className="yt-card-save" aria-label={`Watch later: ${video.title}`}
        aria-pressed={watchLater.some(item => item.id === video.id)}
        title="Watch later" onClick={() => toggleInList(watchLaterRef.current, watchLaterRef, setWatchLater, WATCH_LATER_KEY, video)}>
        {watchLater.some(item => item.id === video.id) ? <Check size={17} /> : <Clock size={17} />}
      </button>
      </article>
    )
  }


  const browsing = !playerVideo || minimized
  const remoteFeed = browsing && (view === 'home' || view === 'trending' || view === 'channel')
  function refreshFeed() {
    const target = new URLSearchParams({ view })
    if (view === 'home' && feedQuery) target.set('q', feedQuery)
    if (view === 'channel' && channelView) {
      target.set('channel', channelView.id)
      target.set('name', channelView.name)
    }
    if (nextPageToken) target.set('cursor', nextPageToken)
    const previous = reloadTarget.current
    const sameFeed = previous && ['view', 'q', 'channel'].every(key => previous.get(key) === target.get(key))
    const ids = new Set([...(sameFeed ? previous.getAll('seen') : []), ...queue.map(video => video.id)])
    for (const id of Array.from(ids).slice(-300)) target.append('seen', id)
    try { sessionStorage.setItem(RELOAD_FEED_KEY, target.toString()) } catch { /* Reload Home if storage is unavailable. */ }
    window.location.reload()
  }
  const pull = usePullToRefresh(remoteFeed && !sidebarOpen, refreshFeed)

  return (
    <div data-playing={Boolean(playerVideo && playing)} className={`yt-app ${compactRail ? 'compact-rail' : ''}`}>
      <header className={`yt-topbar ${mobileSearch ? 'mobile-search-open' : ''}`}>
        <button className="yt-icon-btn" type="button" onClick={() => window.matchMedia('(max-width: 760px)').matches ? setSidebarOpen(open => !open) : setCompactRail(compact => !compact)} aria-label="Menu"><Menu size={22} /></button>
        <button className="yt-logo" type="button" onClick={goHome} aria-label="PlayTube home">
          <span><Play size={18} fill="currentColor" /></span><strong>PlayTube</strong>
        </button>
        <button className="yt-icon-btn mobile-search-toggle" aria-label="Open search" onClick={() => setMobileSearch(true)}><Search size={22} /></button>
        <button className="yt-icon-btn mobile-search-back" aria-label="Close search" onClick={() => setMobileSearch(false)}><ChevronLeft size={22} /></button>
        <div className="yt-search-wrap">
          <form className="yt-search" onSubmit={searchYouTube}>
            <input ref={searchInput} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" aria-label="Search" />
            {query.trim() && <button className="yt-search-clear" type="button" onClick={clearSearch} aria-label="Clear search"><X size={17} /></button>}
            <button className="yt-search-btn" type="submit" disabled={loading || !query.trim()} aria-label="Search"><Search size={19} /></button>
          </form>
          <button
            className={`yt-icon-btn yt-mic ${listening ? 'is-listening' : ''}`}
            type="button"
            onClick={toggleVoiceSearch}
            aria-label={listening ? 'Stop voice search' : voiceSupported ? 'Search by voice' : 'Voice search is unavailable in this browser'}
            title={listening ? 'Stop voice search' : voiceSupported ? 'Search by voice' : 'Voice search works in Chrome, Edge, and Safari'}
          ><Mic size={20} /></button>
        </div>
      </header>

      {browsing && <nav className="mobile-dock" aria-label="Bottom navigation">
        <button aria-current={view === 'home' ? 'page' : undefined} onClick={goHome}><Home size={21} />Home</button>
        <button aria-current={view === 'trending' ? 'page' : undefined} onClick={() => loadTrending()}><Flame size={21} />Trending</button>
        <button aria-current={view === 'subscriptions' ? 'page' : undefined} onClick={() => openView('subscriptions')}><Users size={21} />Subscriptions</button>
        <button aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(open => !open)}><Library size={21} />Library</button>
      </nav>}
      <div className="yt-body">
        <aside className={`yt-sidebar ${sidebarOpen ? 'open' : ''}`}>
          <button className={view === 'home' ? 'active' : ''} type="button" onClick={goHome}><Home size={20} /><span>Home</span></button>
          <button className={view === 'trending' ? 'active' : ''} type="button" onClick={() => { setSidebarOpen(false); void loadTrending() }}><Flame size={20} /><span>Trending</span></button>
          <button className={view === 'subscriptions' ? 'active' : ''} type="button" onClick={() => openView('subscriptions')}><Users size={20} /><span>Subscriptions</span></button>
          <a className="yt-external-nav" href="https://www.youtube.com/shorts/" target="_blank" rel="noreferrer"><Play size={20} /><span>Shorts ↗</span></a>
          <a className="yt-external-nav" href="https://www.youtube.com/live" target="_blank" rel="noreferrer"><Video size={20} /><span>Live ↗</span></a>
          <h2 className="yt-nav-label">Your library</h2>
          {localMediaLabel && <a className="yt-external-nav" href="/local-music"><Music2 size={20} /><span>{localMediaLabel}</span></a>}
          <button className={view === 'history' ? 'active' : ''} type="button" onClick={() => openView('history')}><History size={20} /><span>History</span></button>
          <button className={view === 'watchlater' ? 'active' : ''} type="button" onClick={() => openView('watchlater')}><Clock size={20} /><span>Watch Later</span></button>
          <button className={view === 'liked' ? 'active' : ''} type="button" onClick={() => openView('liked')}><ThumbsUp size={20} /><span>Liked videos</span></button>
          {remoteFeed && <button onClick={refreshFeed}><RotateCw size={20} /><span>Refresh feed</span></button>}
          <p className="yt-side-note">Your library is saved on this device.</p>
        </aside>
        {sidebarOpen && <button className="yt-scrim" type="button" aria-label="Close menu" onClick={() => setSidebarOpen(false)} />}

        <main className="yt-main" ref={pull.surface} data-refreshable={remoteFeed || undefined}>
          {remoteFeed && pull.hint && <div role="status" className="pull-feedback">{pull.hint}</div>}
          {loading && queue.length > 0 && <div role="status" className="feed-progress" aria-label="Updating feed" />}
          {view === 'home' && (!playerVideo || minimized) && (
            <div className="yt-chips-wrap">
              <nav className="yt-chips" aria-label="Categories">
                {CHIPS.map((chip) => (
                  <button key={chip} type="button" className={feedQuery === chip || (chip === 'All' && !feedQuery) ? 'active' : ''} onClick={() => chipSearch(chip)}>{chip}</button>
                ))}
              </nav>
            </div>
          )}

          {remoteFeed && feedNotice && <p role="status" className="yt-empty-note">{feedNotice}</p>}
          {error && <p className="yt-error" role="alert">{error}</p>}

          {playerVideo && (
            <section ref={watchRef} className={minimized ? 'yt-watch yt-watch-min' : `yt-watch ${theater ? 'theater' : ''}`}>
              <div className="yt-player-col">
                <div className="yt-watch-back"><button type="button" onClick={exitWatch}><ChevronLeft size={18} /> Back to browsing</button></div>
                <div className="yt-player">
                  <iframe
                    key={playerVideo.id}
                    ref={videoRef}
                    onLoad={startVideoPlayback}
                    src={`https://www.youtube.com/embed/${playerVideo.id}?enablejsapi=1&autoplay=1&origin=${typeof window !== 'undefined' ? encodeURIComponent(window.location.origin) : ''}&rel=0`}
                    title={playerVideo.title}
                    allow="autoplay; encrypted-media; picture-in-picture"
                    allowFullScreen
                  />
                </div>
                <h1 className="yt-watch-title">{playerVideo.title}</h1>
                <div className="yt-channel-row">
                  {channelDetails?.avatar
                    ? <span className="yt-channel-avatar"><img src={channelDetails.avatar} alt="" /></span>
                    : <span className="yt-channel-avatar">{(playerVideo.channel || '?').trim().charAt(0).toUpperCase()}</span>}
                  <span className="yt-channel-meta">
                    {selectedChannel
                      ? <button type="button" onClick={() => openChannel(selectedChannel)}>{playerVideo.channel}</button>
                      : <strong>{playerVideo.channel}</strong>}
                    <small>{[channelDetails?.subs ? `${formatCompact(channelDetails.subs)} subscribers` : '', formatViews(playerVideo.viewCount), formatDate(playerVideo.publishedAt)].filter(Boolean).join(' • ')}</small>
                  </span>
                  <button
                    className={`yt-subscribe ${isSubscribed ? 'subscribed' : ''}`}
                    type="button"
                    onClick={() => toggleSubscribe(selectedChannel)}
                    disabled={!selectedChannel}
                  ><Bell size={16} /> {isSubscribed ? 'Subscribed' : 'Subscribe'}</button>
                </div>
                {playerVideo.description && (
                  <div className="yt-desc">
                    <p>{descExpanded ? playerVideo.description : `${playerVideo.description.slice(0, 200)}${playerVideo.description.length > 200 ? '…' : ''}`}</p>
                    {playerVideo.description.length > 200 && <button type="button" onClick={() => setDescExpanded((v) => !v)}>{descExpanded ? 'Show less' : '…more'}</button>}
                  </div>
                )}
                <div className="yt-watch-actions">
                  <div className="yt-transport" aria-label="Playback controls">
                    <button type="button" onClick={playPrev} disabled={!canPrev} aria-label="Previous video"><SkipBack size={24} fill="currentColor" /></button>
                    <button type="button" onClick={playNext} disabled={!canNext} aria-label="Next video"><SkipForward size={24} fill="currentColor" /></button>
                  </div>
                  <button className="yt-pill theater-toggle" type="button" aria-pressed={theater} onClick={() => setTheater(value => !value)}><Monitor size={17} /> Theater mode</button>
                  <button className={`yt-pill ${isLiked ? 'active' : ''}`} type="button" onClick={toggleLike}><ThumbsUp size={17} /> {playerVideo.likeCount ? `${formatCompact(playerVideo.likeCount)} ` : ''}{isLiked ? 'Liked' : 'Like'}</button>
                  <button className={`yt-pill ${isSavedLater ? 'active' : ''}`} type="button" onClick={toggleWatchLater}><Bookmark size={17} /> {isSavedLater ? 'Saved' : 'Watch Later'}</button>
                  <a className="yt-pill" href={`https://www.youtube.com/watch?v=${encodeURIComponent(playerVideo.id)}`}
                    onClick={event => {
                      const url = new URL(event.currentTarget.href)
                      url.searchParams.set('t', String(playbackSeconds.current) + 's')
                      event.currentTarget.href = url.href
                      sendPlayerCommand('pauseVideo')
                    }}>Continue in YouTube</a>
                  <button className="yt-pill" type="button" onClick={shareVideo}><Share2 size={17} /> Share</button>
                  {shareNote && <span className="yt-share-note">{shareNote}</span>}
                </div>
                <div className="yt-mini-controls">
                  <button type="button" onClick={expandPlayer} aria-label="Expand player"><ChevronUp size={18} /></button>
                  <button type="button" onClick={closePlayer} aria-label="Stop and close player"><X size={18} /></button>
                </div>
                <section className="yt-comments" aria-label="Comments">
                  <h2><MessageSquare size={18} /> {playerVideo.commentCount ? `${Number(playerVideo.commentCount).toLocaleString('en-US')} Comments` : 'Comments'}</h2>
                  {commentsFailed && <p className="yt-empty-note">Comments are turned off for this video or could not be loaded.</p>}
                  {!commentsFailed && comments.length === 0 && <p className="yt-empty-note">No comments yet.</p>}
                  {comments.map((comment) => (
                    <article className="yt-comment" key={comment.id}>
                      {comment.authorImage
                        ? <img src={comment.authorImage} alt="" />
                        : <span className="yt-comment-avatar">{(comment.author || '?').trim().charAt(0).toUpperCase()}</span>}
                      <div>
                        <strong>{comment.author}</strong>
                        <p>{comment.text}</p>
                        <small>👍 {comment.likes}{comment.publishedAt ? ` • ${formatDate(comment.publishedAt)}` : ''}{comment.replies ? ` • ${comment.replies} ${comment.replies === 1 ? 'reply' : 'replies'}` : ''}</small>
                      </div>
                    </article>
                  ))}
                </section>
              </div>
              <aside className="yt-upnext">
                <div className="yt-queue-head"><h2>Up next</h2>
                  <button className="yt-autoplay" role="switch" aria-checked={autoplay} onClick={() => {
                    const next = !autoplayRef.current
                    autoplayRef.current = next
                    setAutoplay(next)
                    saveStored(AUTOPLAY_KEY, [next])
                  }}>Autoplay <span /></button>
                </div>
                {upNext.length === 0 && <p className="yt-empty-note">No more videos in this list. Search for more.</p>}
                {upNext.map((video) => (
                  <button className="yt-upnext-row" key={video.id} onClick={() => playVideo(video, playerQueue)}>
                    <span className="yt-upnext-thumb">{video.thumbnail && <img src={video.thumbnail} alt="" loading="lazy" />}<b>{video.duration}</b></span>
                    <span><strong>{video.title}</strong><small>{[video.channel, formatViews(video.viewCount), formatDate(video.publishedAt)].filter(Boolean).join(' • ')}</small></span>
                  </button>
                ))}
              </aside>
            </section>
          )}


          {view === 'home' && (!playerVideo || minimized) && (
            <section aria-label="Videos">
              {loading && queue.length === 0 && <p className="yt-loading"><LoaderCircle size={20} className="spin" /> Loading videos…</p>}
              {!loading && queue.length === 0 && !error && (
                <div className="yt-empty"><Music2 size={30} /><h2>Search for a song</h2><p>Try “Arijit Singh”, “Bhojpuri songs” or anything you like.</p></div>
              )}
              {queue.length > 0 && (feedQuery || error) && (
                <div className="yt-section-head"><h2>{homeHead}</h2></div>
              )}
              <div className="yt-grid">{queue.map((video) => videoCard(video, queue, !!feedQuery))}</div>
              {nextPageToken && <button ref={moreButton} className="yt-load-more" type="button" onClick={loadMore} disabled={loading}>{loading ? <><LoaderCircle size={16} className="spin" /> Loading more</> : 'Load more videos'}</button>}
            </section>
          )}

          {view === 'trending' && (
            <section aria-label="Trending videos">
              <div className="yt-page-head"><h1><Flame size={22} /> Trending in India</h1></div>
              {loading && queue.length === 0 && <p className="yt-loading"><LoaderCircle size={20} className="spin" /> Loading trending…</p>}
              <div className="yt-grid">{queue.map((video) => videoCard(video, queue))}</div>
              {nextPageToken && <button ref={moreButton} className="yt-load-more" type="button" onClick={loadMore} disabled={loading}>Load more videos</button>}
            </section>
          )}

          {view === 'channel' && channelView && (
            <section aria-label="Channel videos">
              {channelView.banner && <img className="yt-channel-banner" src={channelView.banner} alt="" />}
              <div className="yt-channel-head">
                {channelView.avatar
                  ? <span className="yt-channel-avatar big"><img src={channelView.avatar} alt="" /></span>
                  : <span className="yt-channel-avatar big">{channelView.name.trim().charAt(0).toUpperCase()}</span>}
                <div>
                  <h1>{channelView.name}</h1>
                  <p className="yt-channel-stats">{[channelView.handle, channelView.subs ? `${formatCompact(channelView.subs)} subscribers` : '', channelView.videos ? `${formatCompact(channelView.videos)} videos` : ''].filter(Boolean).join(' • ')}</p>
                  {channelView.description && <p className="yt-channel-desc">{channelView.description.slice(0, 200)}{channelView.description.length > 200 ? '…' : ''}</p>}
                  <button
                    className={`yt-subscribe ${subscriptions.some((c) => c.id === channelView.id) ? 'subscribed' : ''}`}
                    type="button"
                    onClick={() => toggleSubscribe(channelView)}
                  ><Bell size={16} /> {subscriptions.some((c) => c.id === channelView.id) ? 'Subscribed' : 'Subscribe'}</button>
                </div>
              </div>
              {loading && queue.length === 0 && <p className="yt-loading"><LoaderCircle size={20} className="spin" /> Loading channel videos…</p>}
              <div className="yt-grid">{queue.map((video) => videoCard(video, queue))}</div>
              {nextPageToken && <button ref={moreButton} className="yt-load-more" type="button" onClick={loadMore} disabled={loading}>{loading ? <><LoaderCircle size={16} className="spin" /> Loading more</> : 'Load more videos'}</button>}
            </section>
          )}

          {view === 'subscriptions' && (
            <section aria-label="Subscriptions">
              <div className="yt-page-head"><h1><Users size={22} /> Subscriptions</h1></div>
              {subscriptions.length === 0 && <div className="yt-empty"><Users size={30} /><h2>No subscriptions yet</h2><p>Tap Subscribe on any channel to see it here.</p></div>}
              <div className="yt-history-list">
                {subscriptions.map((channel) => (
                  <div className="yt-history-row" key={channel.id}>
                    <button className="yt-sub-row" type="button" onClick={() => openChannel(channel)}>
                      {channel.avatar
                        ? <span className="yt-channel-avatar"><img src={channel.avatar} alt="" /></span>
                        : <span className="yt-channel-avatar">{channel.name.trim().charAt(0).toUpperCase()}</span>}
                      <span><strong>{channel.name}</strong></span>
                    </button>
                    <button className="yt-history-remove" type="button" onClick={() => toggleSubscribe(channel)} aria-label={`Unsubscribe from ${channel.name}`}><X size={17} /></button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {view === 'history' && (
            <section aria-label="Watch history">
              <div className="yt-page-head"><h1><Clock size={22} /> Watch history</h1>{history.length > 0 && <button type="button" onClick={clearHistory}><Trash2 size={16} /> Clear all history</button>}</div>
              {history.length === 0 && <div className="yt-empty"><History size={30} /><h2>No history yet</h2><p>Videos you play will show up here.</p></div>}
              <div className="yt-history-list">
                {history.map((video) => (
                  <div className="yt-history-row" key={video.id}>
                    <button className="yt-history-play" type="button" onClick={() => playVideo(video, history)}>
                      <span className="yt-history-thumb">{video.thumbnail && <img src={video.thumbnail} alt="" loading="lazy" />}<b>{video.duration}</b></span>
                      <span><strong>{video.title}</strong><small>{video.channel}</small></span>
                    </button>
                    <button className="yt-history-remove" type="button" onClick={() => removeFromHistory(video.id)} aria-label={`Remove ${video.title} from history`}><X size={17} /></button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {view === 'watchlater' && (
            <section aria-label="Watch Later">
              <div className="yt-page-head"><h1><Clock size={22} /> Watch Later</h1></div>
              {watchLater.length === 0 && <div className="yt-empty"><Bookmark size={30} /><h2>Nothing saved yet</h2><p>Tap Watch Later under a playing video to save it here.</p></div>}
              <div className="yt-grid">{watchLater.map((video) => videoCard(video, watchLater))}</div>
            </section>
          )}

          {view === 'liked' && (
            <section aria-label="Liked videos">
              <div className="yt-page-head"><h1><ThumbsUp size={22} /> Liked videos</h1></div>
              {liked.length === 0 && <div className="yt-empty"><ThumbsUp size={30} /><h2>No liked videos yet</h2><p>Tap Like under a playing video to save it here.</p></div>}
              <div className="yt-grid">{liked.map((video) => videoCard(video, liked))}</div>
            </section>
          )}
        </main>
      </div>
    </div>
  )
}
