import {useEffect, useRef, useState} from 'react';
import {Navigate, useNavigate} from 'react-router-dom';
import {
  fetchOnboarding,
  saveOnboarding,
  uploadPhoto,
  uploadVideo,
  type OnboardingReceiver,
} from '../../api/onboarding';
import {useOnboardingRoute} from '../../hooks/useOnboardingRoute';
import {OnboardingLayout} from '../../components/layout/OnboardingLayout/OnboardingLayout';
import {VideoRecorder} from '../../components/onboarding/VideoRecorder/VideoRecorder';
import {Button} from '../../components/ui/Button/Button';
import {AdminNotices} from '../../components/onboarding/AdminNotices/AdminNotices';
import {captureVideoFaceFrame} from '../../utils/captureVideoFaceFrame';
import styles from './VideoPage.module.css';

export function VideoPage() {
  const {token, formPath, statusPath, audioPath} = useOnboardingRoute();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [receiver, setReceiver] = useState<OnboardingReceiver | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [, setFaceImageUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  /** Keep blob URL alive; don't revoke in Strict Mode effect churn. */
  const localBlobUrlRef = useRef<string>('');

  function revokeLocalBlob() {
    if (localBlobUrlRef.current) {
      URL.revokeObjectURL(localBlobUrlRef.current);
      localBlobUrlRef.current = '';
    }
  }

  function setLocalPreview(blob: Blob) {
    revokeLocalBlob();
    const url = URL.createObjectURL(blob);
    localBlobUrlRef.current = url;
    setPreviewUrl(url);
  }

  // Pick up admin messages (e.g. warnings) sent while this page is open.
  // Only adminNotices is refreshed, so an in-progress recording or upload is untouched.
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
      try {
        const data = await fetchOnboarding(token);
        if (cancelled) return;
        const r = data.receiver;
        setReceiver(r);
        if (r.kyc?.videoUrl) {
          setVideoUrl(r.kyc.videoUrl);
          // Prefer keeping local blob if we already have one; else show remote.
          if (!localBlobUrlRef.current) {
            setPreviewUrl(r.kyc.videoUrl);
          }
        }
        if (r.kyc?.faceImageUrl) {
          setFaceImageUrl(r.kyc.faceImageUrl);
        } else if (r.kyc?.videoThumb) {
          setFaceImageUrl(r.kyc.videoThumb);
        }
      } catch {
        if (!cancelled) setReceiver(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    if (token) void load();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    return () => {
      revokeLocalBlob();
    };
  }, []);

  async function onRecorded(blob: Blob) {
    setError('');
    setUploading(true);
    try {
      setLocalPreview(blob);
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';

      let faceUrl = '';
      try {
        const frame = await captureVideoFaceFrame(blob);
        const faceFile = new File([frame], 'kyc-face.jpg', {
          type: 'image/jpeg',
        });
        const faceUpload = await uploadPhoto(faceFile);
        faceUrl = faceUpload.url;
        setFaceImageUrl(faceUrl);
      } catch {
        faceUrl = receiver?.photos?.[0] || '';
        setFaceImageUrl(faceUrl);
      }

      const result = await uploadVideo(blob, `verification.${ext}`);
      setVideoUrl(result.url);
      // Keep local blob preview (S3 signed URL often won't play in <video>).
      await saveOnboarding(token, {
        kyc: {
          videoUrl: result.url,
          videoThumb: faceUrl || receiver?.photos?.[0] || '',
          faceImageUrl: faceUrl || undefined,
        },
      });
    } catch (err) {
      setVideoUrl('');
      setFaceImageUrl('');
      revokeLocalBlob();
      setPreviewUrl('');
      setError(err instanceof Error ? err.message : 'Failed to upload video.');
    } finally {
      setUploading(false);
    }
  }

  function onClear() {
    revokeLocalBlob();
    setPreviewUrl('');
    setVideoUrl('');
    setFaceImageUrl('');
    setError('');
  }

  async function onSubmit() {
    if (!videoUrl) {
      setError('Record or upload a verification video first.');
      return;
    }
    // Submission happens on the audio verification step, after the voice check passes.
    navigate(audioPath);
  }

  if (!token) return <Navigate to="/invalid-link" replace />;

  if (loading) {
    return (
      <OnboardingLayout>
        <p className={styles.loading}>Loading…</p>
      </OnboardingLayout>
    );
  }

  if (!receiver) return <Navigate to="/invalid-link" replace />;

  if (
    receiver.status === 'pending_review' ||
    receiver.status === 'agent_approved' ||
    receiver.status === 'active' ||
    receiver.status === 'rejected' ||
    receiver.status === 'inactive'
  ) {
    return <Navigate to={statusPath} replace />;
  }

  const footer = (
    <>
      {error ? <p className={styles.error}>{error}</p> : null}
      <Button
        variant="primary"
        fullWidth
        disabled={uploading || !videoUrl}
        onClick={() => void onSubmit()}
      >
        Next: Audio Verification
      </Button>
      <button
        type="button"
        className={styles.backLink}
        onClick={() => navigate(formPath)}
      >
        Back to profile
      </button>
    </>
  );

  return (
    <OnboardingLayout footer={footer}>
      <AdminNotices notices={receiver.adminNotices} />
      <header className={styles.hero}>
        <p className={styles.eyebrow}>Complete Your Profile</p>
        <h1 className={styles.title}>Record your Video</h1>
        <p className={styles.subtitle}>
          Help us verify your identity with a video verification.
        </p>
      </header>

      <VideoRecorder
        previewUrl={previewUrl}
        onRecorded={blob => void onRecorded(blob)}
        onClear={onClear}
        uploading={uploading}
        error={uploading ? 'Uploading video…' : undefined}
      />
    </OnboardingLayout>
  );
}
