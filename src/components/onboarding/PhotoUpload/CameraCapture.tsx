import {useEffect, useRef, useState} from 'react';
import {Camera, X} from 'lucide-react';
import styles from './CameraCapture.module.css';

type CameraCaptureProps = {
  onCapture: (file: File) => void;
  onClose: () => void;
  onUseGallery: () => void;
};

/** In-app front-camera view: live preview + shutter. Opens the camera directly. */
export function CameraCapture({onCapture, onClose, onUseGallery}: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('This browser cannot open the camera here. Choose a photo from your gallery.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {facingMode: 'user'},
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setReady(true);
      } catch {
        setError(
          'Camera access was blocked. Allow camera permission in your browser settings, or choose a photo from your gallery.',
        );
      }
    }

    void start();

    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    };
  }, []);

  function takePhoto() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      setError('Camera is not ready yet. Try again in a moment.');
      return;
    }
    setBusy(true);
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setBusy(false);
      setError('Could not take the photo. Try again.');
      return;
    }
    // Draw un-mirrored so the saved photo is the real orientation.
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      blob => {
        setBusy(false);
        if (!blob) {
          setError('Could not take the photo. Try again.');
          return;
        }
        onCapture(new File([blob], `profile-${Date.now()}.jpg`, {type: 'image/jpeg'}));
      },
      'image/jpeg',
      0.92,
    );
  }

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="Take a photo">
      <div className={styles.sheet}>
        <div className={styles.header}>
          <span className={styles.title}>Take a photo</span>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close camera">
            <X size={18} />
          </button>
        </div>

        <div className={styles.stage}>
          <video ref={videoRef} className={styles.video} playsInline muted autoPlay />
        </div>

        {error ? <p className={styles.error}>{error}</p> : null}

        <div className={styles.controls}>
          {error ? (
            <button type="button" className={styles.secondary} onClick={onUseGallery}>
              Choose from gallery
            </button>
          ) : null}
          <button
            type="button"
            className={styles.shutter}
            onClick={takePhoto}
            disabled={!ready || busy}
            aria-label="Take photo"
          >
            <Camera size={22} />
          </button>
        </div>
      </div>
    </div>
  );
}
