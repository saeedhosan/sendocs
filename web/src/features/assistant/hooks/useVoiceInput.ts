import { useCallback, useEffect, useRef, useState } from 'react'

/** The part of the Web Speech API used here; TypeScript does not ship its constructor. */
type Recognition = {
  lang: string
  interimResults: boolean
  onresult: ((event: SpeechRecognitionEvent) => void) | null
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechWindow = {
  SpeechRecognition?: new () => Recognition
  webkitSpeechRecognition?: new () => Recognition
}

function errorText(code: SpeechRecognitionErrorEvent['error']): string {
  switch (code) {
    case 'not-allowed':
      return 'Allow the microphone for this site in your browser, then try again.'
    case 'audio-capture':
      return 'I couldn’t find a microphone.'
    case 'no-speech':
      return 'I didn’t hear anything. Please try again.'
    default:
      return 'Voice input isn’t working in this browser right now. You can type your question.'
  }
}

/**
 * Speech to text by the browser itself; the audio never reaches Sendocs. It
 * listens until the speaker pauses. `onText` gets everything heard so far, each
 * time more is heard.
 */
export function useVoiceInput(onText: (text: string) => void) {
  const { SpeechRecognition, webkitSpeechRecognition } = window as SpeechWindow
  const Recognizer = SpeechRecognition ?? webkitSpeechRecognition
  const [listening, setListening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const active = useRef<Recognition | null>(null)

  /** Stop at once and drop anything not yet heard. */
  const cancel = useCallback(() => {
    const recognition = active.current
    active.current = null
    recognition?.abort()
    setListening(false)
    setError(null)
  }, [])

  useEffect(() => cancel, [cancel])

  function start() {
    if (!Recognizer) {
      return
    }

    cancel()
    const recognition = new Recognizer()
    active.current = recognition
    recognition.lang = navigator.language
    recognition.interimResults = true

    // A cancelled recognizer can still report, so each handler checks it is current.
    recognition.onresult = ({ results }) => {
      if (active.current === recognition) {
        onText(Array.from(results, (result) => result[0]?.transcript ?? '').join('').trim())
      }
    }
    recognition.onerror = (event) => {
      if (active.current === recognition && event.error !== 'aborted') {
        setError(errorText(event.error))
      }
    }
    recognition.onend = () => {
      if (active.current === recognition) {
        active.current = null
        setListening(false)
      }
    }

    try {
      recognition.start()
      setListening(true)
    } catch {
      active.current = null
      setError(errorText('service-not-allowed'))
    }
  }

  /** Stop listening, but keep the words already spoken. */
  function stop() {
    active.current?.stop()
  }

  return { supported: Recognizer !== undefined, listening, error, start, stop, cancel }
}
