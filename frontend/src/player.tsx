import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

interface Controller {
  seek: (seconds: number) => void
  getTime: () => number
}

interface PlayerCtx {
  time: number
  seek: (seconds: number) => void
  register: (c: Controller | null) => void
}

const Ctx = createContext<PlayerCtx | null>(null)

export function PlayerProvider({ children }: { children: ReactNode }) {
  const controller = useRef<Controller | null>(null)
  const [time, setTime] = useState(0)

  useEffect(() => {
    const id = window.setInterval(() => {
      if (controller.current) setTime(controller.current.getTime())
    }, 250)
    return () => window.clearInterval(id)
  }, [])

  const seek = useCallback((seconds: number) => {
    controller.current?.seek(seconds)
    setTime(seconds)
  }, [])
  const register = useCallback((c: Controller | null) => {
    controller.current = c
  }, [])

  return <Ctx.Provider value={{ time, seek, register }}>{children}</Ctx.Provider>
}

const NO_PLAYER: PlayerCtx & { available: boolean } = {
  time: 0,
  seek: () => undefined,
  register: () => undefined,
  available: false,
}

/** The current player, or a stand-in when there's none on the page (e.g. the review page). */
export function usePlayer(): PlayerCtx & { available: boolean } {
  const ctx = useContext(Ctx)
  return ctx ? { ...ctx, available: true } : NO_PLAYER
}

// ---- YouTube ---------------------------------------------------------------

interface YTPlayer {
  seekTo: (s: number, allowSeekAhead: boolean) => void
  getCurrentTime: () => number
  playVideo: () => void
  destroy: () => void
}

declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, opts: object) => YTPlayer }
    onYouTubeIframeAPIReady?: () => void
  }
}

let ytApi: Promise<void> | null = null
function loadYouTubeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve()
  if (!ytApi) {
    ytApi = new Promise((resolve) => {
      const previous = window.onYouTubeIframeAPIReady
      window.onYouTubeIframeAPIReady = () => {
        previous?.()
        resolve()
      }
      const script = document.createElement('script')
      script.src = 'https://www.youtube.com/iframe_api'
      document.head.appendChild(script)
    })
  }
  return ytApi
}

export function YouTubeEmbed({ videoId }: { videoId: string }) {
  const host = useRef<HTMLDivElement>(null)
  const { register } = usePlayer()

  useEffect(() => {
    let player: YTPlayer | null = null
    let cancelled = false
    loadYouTubeApi().then(() => {
      if (cancelled || !host.current || !window.YT) return
      const mount = document.createElement('div')
      host.current.appendChild(mount)
      player = new window.YT.Player(mount, {
        videoId,
        width: '100%',
        height: '100%',
        playerVars: { rel: 0, modestbranding: 1 },
      })
      register({
        seek: (s) => {
          player?.seekTo(s, true)
          player?.playVideo()
        },
        getTime: () => (typeof player?.getCurrentTime === 'function' ? player.getCurrentTime() : 0),
      })
    })
    return () => {
      cancelled = true
      register(null)
      player?.destroy()
    }
  }, [videoId, register])

  return <div className="aspect-video overflow-hidden rounded-xl bg-black [&_iframe]:size-full" ref={host} />
}

// ---- Local audio / video ---------------------------------------------------

export function MediaEmbed({ src, kind }: { src: string; kind: 'audio' | 'video' }) {
  const el = useRef<HTMLVideoElement & HTMLAudioElement>(null)
  const { register } = usePlayer()

  useEffect(() => {
    register({
      seek: (s) => {
        if (!el.current) return
        el.current.currentTime = s
        void el.current.play().catch(() => undefined)
      },
      getTime: () => el.current?.currentTime ?? 0,
    })
    return () => register(null)
  }, [register, src])

  return kind === 'video' ? (
    <div className="aspect-video overflow-hidden rounded-xl bg-black">
      <video ref={el} src={src} controls preload="metadata" className="size-full" />
    </div>
  ) : (
    <div className="rounded-xl border bg-background p-3">
      <audio ref={el} src={src} controls preload="metadata" className="w-full" />
    </div>
  )
}
