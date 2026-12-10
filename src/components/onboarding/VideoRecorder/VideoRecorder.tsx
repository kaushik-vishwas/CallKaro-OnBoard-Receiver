import {useEffect, useRef, useState} from 'react';
import {Loader2, RotateCcw, Upload} from 'lucide-react';
import styles from './VideoRecorder.module.css';

/** Minimum length of the self-recorded verification video, in seconds. */
export const MIN_RECORD_SECONDS = 10;

type VideoRecorderProps = {
  previewUrl: string;
  onRecorded: (blob: Blob) => void;
  onClear: () => void;
  uploading?: boolean;
  error?: string;
};

function pickRecorderMime(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  for (const type of candidates) {
    if (
      typeof MediaRecorder !== 'undefined' &&
      MediaRecorder.isTypeSupported(type)
    ) {
      return type;
    }
  }
  return '';
}

export function VideoRecorder({
  previewUrl,
  onRecorded,
  onClear,
  uploading,
  error,
}: VideoRecorderProps) {
  const liveRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const [cameraReady, setCameraReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const startedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  function clearTimer() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  // Stop the timer if the component unmounts mid-recording.
  useEffect(() => () => clearTimer(), []);

  useEffect(() => {
    let cancelled = false;

    async function startCamera() {
      if (previewUrl) return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {facingMode: 'user'},
          audio: true,
        });
        if (cancelled) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        streamRef.current = stream;
        if (liveRef.current) {
          liveRef.current.srcObject = stream;
          await liveRef.current.play().catch(() => undefined);
        }
        setCameraReady(true);
        setCameraError('');
      } catch {
        setCameraError(
          'Camera access denied. You can upload a video file instead.',
        );
        setCameraReady(false);
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    };
  }, [previewUrl]);

  // Ensure recorded/remote preview actually loads (avoids black 0:00).
  useEffect(() => {
    const el = previewRef.current;
    if (!previewUrl || !el) return;
    el.pause();
    // The same <video> node was showing the live camera (srcObject). srcObject
    // overrides src, so it must be cleared or the recorded preview stays blank.
    el.srcObject = null;
    el.removeAttribute('src');
    el.load();
    el.src = previewUrl;
    el.load();
    const tryPlay = () => {
      void el.play().catch(() => undefined);
    };
    el.addEventListener('loadeddata', tryPlay, {once: true});
    return () => el.removeEventListener('loadeddata', tryPlay);
  }, [previewUrl]);

  function stopTracks() {
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
  }

  function startRecording() {
    const stream = streamRef.current;
    if (!stream) return;

    chunksRef.current = [];
    const mimeType = pickRecorderMime();
    const recorder = mimeType
      ? new MediaRecorder(stream, {mimeType})
      : new MediaRecorder(stream);

    recorderRef.current = recorder;
    recorder.ondataavailable = event => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };
    recorder.onerror = () => {
      setRecording(false);
      setCameraError('Recording failed. Try uploading a video file instead.');
    };
    recorder.onstop = () => {
      const type =
        (recorder.mimeType || mimeType || 'video/webm').split(';')[0] ||
        'video/webm';
      const blob = new Blob(chunksRef.current, {type});
      clearTimer();
      setElapsed(0);
      stopTracks();
      setCameraReady(false);
      setRecording(false);
      if (blob.size < 1000) {
        setCameraError('Recording was too short. Please record again.');
        return;
      }
      onRecorded(blob);
    };
    // Timeslice so dataavailable fires during recording (more reliable blobs).
    recorder.start(250);
    startedAtRef.current = Date.now();
    setElapsed(0);
    setCameraError('');
    setRecording(true);
    clearTimer();
    timerRef.current = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000));
    }, 250);
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    const seconds = (Date.now() - startedAtRef.current) / 1000;
    if (seconds < MIN_RECORD_SECONDS) {
      setCameraError(
        `Keep recording. The video must be at least ${MIN_RECORD_SECONDS} seconds long.`,
      );
      return;
    }
    try {
      if (recorder.state === 'recording') {
        recorder.requestData();
      }
    } catch {
      // ignore
    }
    recorder.stop();
  }

  function onFileSelected(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    stopTracks();
    setCameraReady(false);
    onRecorded(file);
    if (fileRef.current) fileRef.current.value = '';
  }

  function retake() {
    onClear();
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.stage}>
        {previewUrl ? (
          <video
            ref={previewRef}
            className={styles.video}
            controls
            playsInline
            preload="auto"
            muted={false}
          />
        ) : (
          <video
            ref={liveRef}
            className={styles.video}
            muted
            playsInline
            autoPlay
          />
        )}

        {!previewUrl ? (
          <button
            type="button"
            className={`${styles.recordBtn} ${recording ? styles.recording : ''}`}
            aria-label={recording ? 'Stop recording' : 'Start recording'}
            disabled={!cameraReady || uploading}
            onClick={() => (recording ? stopRecording() : startRecording())}
          />
        ) : null}
      </div>

      <div className={styles.actions}>
        {previewUrl ? (
          <button
            type="button"
            className={styles.secondary}
            onClick={retake}
            disabled={uploading}
          >
            <RotateCcw size={16} />
            Retake
          </button>
        ) : (
          <button
            type="button"
            className={styles.secondary}
            onClick={() => fileRef.current?.click()}
            disabled={uploading || recording}
          >
            {uploading ? (
              <Loader2 size={16} className={styles.spin} />
            ) : (
              <Upload size={16} />
            )}
            Upload video
          </button>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/*"
        className={styles.hidden}
        onChange={event => onFileSelected(event.target.files)}
      />

      {!previewUrl && !recording && !cameraError ? (
        <div className={styles.instructions}>
          <p className={styles.instructionTitle}>
            Record a short video of yourself
          </p>
          <p className={styles.hint}>
            Look straight at the camera, keep your face clearly visible, and
            speak for at least {MIN_RECORD_SECONDS} seconds. Tap the red button
            to start.
          </p>
        </div>
      ) : null}
      {cameraError && !previewUrl ? (
        <p className={styles.hint}>{cameraError}</p>
      ) : null}
      {recording ? (
        <p className={styles.hint}>
          Recording… {elapsed}s
          {elapsed < MIN_RECORD_SECONDS
            ? ` (keep going until ${MIN_RECORD_SECONDS}s)`
            : ' — tap the button to stop'}
        </p>
      ) : null}
      {error ? <p className={styles.error}>{error}</p> : null}
    </div>
  );
}
