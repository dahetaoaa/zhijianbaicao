import { useCallback, useEffect, useRef, useState } from 'react'

type SR = {
  lang: string
  continuous: boolean
  interimResults: boolean
  start: () => void
  stop: () => void
  abort: () => void
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onend: (() => void) | null
  onerror: ((e: { error: string }) => void) | null
}
type SRCtor = new () => SR

function getRecognition(): SRCtor | null {
  const w = window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/** 中文语音合成 + 识别（Web Speech API）。不支持时优雅降级为纯文字。 */
export function useSpeech() {
  const [speaking, setSpeaking] = useState(false)
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const recRef = useRef<SR | null>(null)
  const onFinalRef = useRef<((text: string) => void) | null>(null)
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window
  const sttSupported = typeof window !== 'undefined' && getRecognition() !== null

  const cancelSpeak = useCallback(() => {
    if (ttsSupported) window.speechSynthesis.cancel()
    setSpeaking(false)
  }, [ttsSupported])

  const speak = useCallback(
    (text: string) =>
      new Promise<void>((resolve) => {
        if (!ttsSupported) return resolve()
        window.speechSynthesis.cancel()
        const u = new SpeechSynthesisUtterance(text)
        u.lang = 'zh-CN'
        u.rate = 1.02
        u.pitch = 1
        const voices = window.speechSynthesis.getVoices()
        const zh = voices.find((v) => v.lang.startsWith('zh') && /Tingting|Meijia|Xiaoxiao|Yaoyao|Google/.test(v.name)) ?? voices.find((v) => v.lang.startsWith('zh'))
        if (zh) u.voice = zh
        // 看门狗：部分环境下 onend 不会触发，按文本长度估算上限后强制结束
        let done = false
        const finish = () => {
          if (done) return
          done = true
          window.clearTimeout(watchdog)
          setSpeaking(false)
          resolve()
        }
        const watchdog = window.setTimeout(finish, Math.min(40_000, 1500 + text.length * 280))
        u.onstart = () => setSpeaking(true)
        u.onend = finish
        u.onerror = finish
        window.speechSynthesis.speak(u)
      }),
    [ttsSupported],
  )

  const stopListening = useCallback(() => {
    recRef.current?.stop()
    setListening(false)
    setInterim('')
  }, [])

  const listen = useCallback(
    (onFinal: (text: string) => void) => {
      const Ctor = getRecognition()
      if (!Ctor) return false
      recRef.current?.abort()
      const rec = new Ctor()
      rec.lang = 'zh-CN'
      rec.continuous = false
      rec.interimResults = true
      onFinalRef.current = onFinal
      rec.onresult = (e) => {
        let finalText = ''
        let interimText = ''
        for (let i = 0; i < e.results.length; i++) {
          const r = e.results[i]
          if (r.isFinal) finalText += r[0].transcript
          else interimText += r[0].transcript
        }
        setInterim(interimText)
        if (finalText) {
          setInterim('')
          onFinalRef.current?.(finalText.trim())
        }
      }
      rec.onend = () => setListening(false)
      rec.onerror = () => setListening(false)
      recRef.current = rec
      rec.start()
      setListening(true)
      return true
    },
    [],
  )

  useEffect(
    () => () => {
      recRef.current?.abort()
      if (ttsSupported) window.speechSynthesis.cancel()
    },
    [ttsSupported],
  )

  return { speak, cancelSpeak, speaking, listen, stopListening, listening, interim, ttsSupported, sttSupported }
}
