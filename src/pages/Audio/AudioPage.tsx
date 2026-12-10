import {useEffect, useRef, useState} from 'react';
import {Navigate, useNavigate} from 'react-router-dom';
import {Mic, Square, X} from 'lucide-react';
import {
  fetchOnboarding,
  submitOnboarding,
  uploadAudioVerification,
  type OnboardingReceiver,
} from '../../api/onboarding';
import {ApiError} from '../../api/client';
import {useOnboardingRoute} from '../../hooks/useOnboardingRoute';
import {OnboardingLayout} from '../../components/layout/OnboardingLayout/OnboardingLayout';
import {Button} from '../../components/ui/Button/Button';
import {AdminNotices} from '../../components/onboarding/AdminNotices/AdminNotices';
import {AlertDialog} from '../../components/ui/AlertDialog/AlertDialog';
import {toVoiceWav} from '../../utils/audioToWav';
import {VOICE_PARAGRAPHS, type VoiceParagraph} from '../../data/voiceParagraphs';
import styles from './AudioPage.module.css';

/** Minimum length of the spoken sample, in seconds. Keep in sync with backend AUDIO_MIN_SECONDS. */
const MIN_SECONDS = 10;

export function AudioPage() {
  const {token, formPath, videoPath, statusPath} = useOnboardingRoute();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [receiver, setReceiver] = useState<OnboardingReceiver | null>(null);

  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [converting, setConverting] = useState(false);
  const [audioWav, setAudioWav] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState('');
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [popup, setPopup] = useState<{title: string; messages: string[]} | null>(null);
  /** Scan bar progress 0..1. Eases toward 92% while waiting; jumps to 100% when the result arrives. */
  const [scanPct, setScanPct] = useState(0);
  const scanDoneRef = useRef(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const micWrapRef = useRef<HTMLDivElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const [languageId, setLanguageId] = useState<VoiceParagraph['id']>('en');
  const selected = VOICE_PARAGRAPHS.find(p => p.id === languageId) ?? VOICE_PARAGRAPHS[0];

  function clearTimer() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  function stopStream() {
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
  }

  /** Drives the ring around the mic from the live input level. */
  function startMeter(stream: MediaStream) {
    try {
      const AudioContextCtor =
        window.AudioContext ||
        (window as unknown as {webkitAudioContext: typeof AudioContext})
          .webkitAudioContext;
      const ctx = new AudioContextCtor();
      audioCtxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i += 1) {
          const v = (samples[i] - 128) / 128;
          sum += v * v;
        }
        const level = Math.min(1, Math.sqrt(sum / samples.length) * 4);
        micWrapRef.current?.style.setProperty('--level', level.toFixed(3));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Visual only: recording still works without the meter.
    }
  }

  function stopMeter() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    void audioCtxRef.current?.close();
    audioCtxRef.current = null;
    micWrapRef.current?.style.setProperty('--level', '0');
  }

  // Pick up admin messages (e.g. warnings) sent while this page is open.
  // Only adminNotices is refreshed, so an in-progress recording is untouched.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const refreshNotices = () => {
      if (document.visibilityState !== 'visible') return;
      fetchOnboarding(token)
        .then(data => {
          if (!cancelled) {
            setReceiver(prev =>
              prev ? {...prev, adminNotices: data.receiver.adminNotices} : prev,
            );
          }
        })
        .catch(() => undefined);
    };
    const timer = window.setInterval(refreshNotices, 30000);
    document.addEventListener('visibilitychange', refreshNotices);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshNotices);
    };
  }, [token]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setLoadError('');
      try {
        const data = await fetchOnboarding(token);
        if (!cancelled) setReceiver(data.receiver);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.statusCode === 404) {
          setNotFound(true);
        } else {
          // Server or network problem: say so, don't claim the link is invalid.
          console.error('[audio] could not load profile:', err);
          setLoadError(
            err instanceof ApiError
              ? err.message
              : "We couldn't load your profile. Check your connection and try again.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    if (token) void load();
    return () => {
      cancelled = true;
    };
  }, [token, reloadKey]);

  // Free the microphone and timer if the page closes mid-recording.
  useEffect(
    () => () => {
      clearTimer();
      stopMeter();
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
      stopStream();
    },
    [],
  );

  // Keep the preview URL in sync with the current WAV and release it on change.
  useEffect(() => {
    if (!audioWav) {
      setAudioUrl('');
      return;
    }
    const url = URL.createObjectURL(audioWav);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [audioWav]);

  async function acceptAudio(source: Blob) {
    setError('');
    setConverting(true);
    try {
      const {wav, durationSeconds: seconds} = await toVoiceWav(source);
      if (seconds < MIN_SECONDS) {
        setAudioWav(null);
        setPopup({
          title: 'Recording too short',
          messages: [
            `Your audio is ${seconds.toFixed(1)} seconds. Please read the paragraph for at least ${MIN_SECONDS} seconds.`,
          ],
        });
        return;
      }
      setDurationSeconds(seconds);
      setAudioWav(wav);
    } catch (err) {
      setAudioWav(null);
      setError(err instanceof Error ? err.message : 'Could not read this audio.');
    } finally {
      setConverting(false);
    }
  }

  async function startRecording() {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio: true});
      streamRef.current = stream;
      startMeter(stream);
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = event => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        clearTimer();
        stopMeter();
        setRecording(false);
        stopStream();
        const type = (recorder.mimeType || 'audio/webm').split(';')[0];
        void acceptAudio(new Blob(chunksRef.current, {type}));
      };
      recorder.start(250);
      startedAtRef.current = Date.now();
      setElapsed(0);
      setAudioWav(null);
      setRecording(true);
      clearTimer();
      timerRef.current = window.setInterval(() => {
        setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000));
      }, 250);
    } catch {
      setError(
        'Microphone access was blocked. Allow microphone permission in your browser settings, or upload an audio file instead.',
      );
    }
  }

  function stopRecording() {
    const seconds = (Date.now() - startedAtRef.current) / 1000;
    if (seconds < MIN_SECONDS) {
      setError(`Keep reading. The recording must be at least ${MIN_SECONDS} seconds.`);
      return;
    }
    recorderRef.current?.stop();
  }

  function removeAudio() {
    setAudioWav(null);
    setDurationSeconds(0);
    setError('');
  }

  // While checking: the bar sweeps left to right. Its speed slows as the wait grows,
  // so a quick check moves fast and a slow one keeps moving until the result lands.
  useEffect(() => {
    if (!submitting) return;
    scanDoneRef.current = false;
    setScanPct(0);
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      if (scanDoneRef.current) return;
      const seconds = (now - start) / 1000;
      setScanPct(0.92 * (1 - Math.exp(-seconds / 3)));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [submitting]);

  /** Sweep the bar to the right corner, then pause briefly so the finish is visible. */
  async function finishScan() {
    scanDoneRef.current = true;
    setScanPct(1);
    await new Promise(resolve => window.setTimeout(resolve, 450));
  }

  async function onVerifyAndSubmit() {
    if (!audioWav) {
      setPopup({
        title: 'Audio required',
        messages: ['Record or upload your voice first.'],
      });
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const result = await uploadAudioVerification(token, audioWav);
      await finishScan();
      if (result.status === 'failed') {
        setPopup({title: 'Voice check failed', messages: [result.reason]});
        return;
      }
      await submitOnboarding(token, {});
      navigate(statusPath, {replace: true});
    } catch (err) {
      setPopup({
        title: 'Could not submit',
        messages: [
          err instanceof ApiError || err instanceof Error
            ? err.message
            : 'Something went wrong. Please try again.',
        ],
      });
    } finally {
      setSubmitting(false);
    }
  }

  if (!token) return <Navigate to="/invalid-link" replace />;

  if (loading) {
    return (
      <OnboardingLayout>
        <p className={styles.loading}>Loading…</p>
      </OnboardingLayout>
    );
  }

  if (!notFound && !receiver && loadError) {
    return (
      <OnboardingLayout>
        <p className={styles.error}>{loadError}</p>
        <Button variant="primary" fullWidth onClick={() => setReloadKey(key => key + 1)}>
          Try again
        </Button>
      </OnboardingLayout>
    );
  }

  if (notFound || !receiver) return <Navigate to="/invalid-link" replace />;

  if (
    receiver.status === 'pending_review' ||
    receiver.status === 'agent_approved' ||
    receiver.status === 'active' ||
    receiver.status === 'rejected' ||
    receiver.status === 'inactive'
  ) {
    return <Navigate to={statusPath} replace />;
  }

  if (!receiver.kyc?.videoUrl) return <Navigate to={videoPath} replace />;

  const footer = (
    <>
      {error ? <p className={styles.error}>{error}</p> : null}
      <Button
        variant="primary"
        fullWidth
        className={submitting ? styles.scanButton : undefined}
        disabled={submitting || recording || converting}
        onClick={() => void onVerifyAndSubmit()}
      >
        {submitting ? (
          <>
            <span
              className={styles.scanFill}
              style={{width: `${scanPct * 100}%`}}
              aria-hidden="true"
            />
            <span className={styles.scanLabel}>Checking your voice…</span>
          </>
        ) : (
          'Verify & Submit'
        )}
      </Button>
      <button type="button" className={styles.backLink} onClick={() => navigate(videoPath)}>
        Back to video
      </button>
      <button type="button" className={styles.backLink} onClick={() => navigate(formPath)}>
        Back to profile
      </button>
    </>
  );

  return (
    <OnboardingLayout footer={footer}>
      <AdminNotices notices={receiver.adminNotices} />
      <header className={styles.hero}>
        <p className={styles.eyebrow}>Complete Your Profile</p>
        <h1 className={styles.title}>Audio Verification</h1>
        <p className={styles.subtitle}>
          Read the paragraph below aloud, in a clear and loud voice.
        </p>
      </header>

      <div className={styles.tabs} role="tablist" aria-label="Choose a language">
        {VOICE_PARAGRAPHS.map(p => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={p.id === selected.id}
            className={`${styles.tab} ${p.id === selected.id ? styles.tabActive : ''}`}
            disabled={recording || converting || submitting}
            onClick={() => setLanguageId(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>

      <section className={styles.card} aria-label="Paragraph to read">
        <p className={styles.paragraph} lang={selected.lang}>
          {selected.text}
        </p>
      </section>

      <section className={styles.recorder}>
        {!audioWav ? (
          <>
            <div
              ref={micWrapRef}
              className={`${styles.micWrap} ${recording ? styles.recording : ''}`}
            >
              {recording ? (
                <>
                  <span className={styles.ring} aria-hidden="true" />
                  <span className={styles.ring} aria-hidden="true" />
                  <span className={styles.ring} aria-hidden="true" />
                </>
              ) : null}
              <button
                type="button"
                className={styles.recordBtn}
                aria-label={recording ? 'Stop recording' : 'Start recording'}
                disabled={converting || submitting}
                onClick={() => (recording ? stopRecording() : void startRecording())}
              >
                {recording ? <Square size={22} /> : <Mic size={26} />}
              </button>
            </div>
            <p className={styles.hint}>
              {converting
                ? 'Processing your audio…'
                : recording
                  ? `Recording… ${elapsed}s${elapsed < MIN_SECONDS ? ` (keep reading until ${MIN_SECONDS}s)` : ''}`
                  : `Tap to record. Read for at least ${MIN_SECONDS} seconds.`}
            </p>
          </>
        ) : (
          <div className={styles.preview}>
            <p className={styles.hint}>Recorded {durationSeconds.toFixed(1)} seconds</p>
            <audio className={styles.audio} controls src={audioUrl} />
            <button type="button" className={styles.uploadBtn} onClick={removeAudio}>
              <X size={16} />
              Remove and record again
            </button>
          </div>
        )}
      </section>

      {popup ? (
        <AlertDialog
          title={popup.title}
          messages={popup.messages}
          onClose={() => setPopup(null)}
        />
      ) : null}
    </OnboardingLayout>
  );
}
