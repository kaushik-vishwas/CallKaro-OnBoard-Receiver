import {AlertTriangle, BadgeCheck, Info, X} from 'lucide-react';
import type {AdminNotice} from '../../../api/onboarding';
import styles from './AdminNotices.module.css';

const TITLES: Record<string, string> = {
  warning: 'Warning from admin',
  changes_requested: 'Changes requested',
  rejected: 'Profile rejected',
  approved: 'Profile approved',
  block: 'Account blocked',
  suspend: 'Account suspended',
  activate: 'Account activated',
};

function titleFor(type: string): string {
  return TITLES[type] ?? 'Message from admin';
}

function iconFor(type: string) {
  if (type === 'approved' || type === 'activate') {
    return <BadgeCheck size={18} />;
  }
  if (type === 'warning' || type === 'changes_requested') {
    return <AlertTriangle size={18} />;
  }
  if (type === 'rejected' || type === 'block' || type === 'suspend') {
    return <X size={18} />;
  }
  return <Info size={18} />;
}

function formatWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Admin decisions (warnings, approval, rejection, changes requested) shown to the receiver. */
export function AdminNotices({notices}: {notices?: AdminNotice[]}) {
  if (!notices || notices.length === 0) return null;

  // Newest first so the latest decision is the first thing the receiver reads.
  const ordered = [...notices].reverse();

  return (
    <section className={styles.wrap} aria-label="Messages from admin">
      {ordered.map((notice, index) => (
        <article
          key={`${notice.createdAt}-${index}`}
          className={`${styles.card} ${styles[notice.type] ?? ''}`}
        >
          <span className={styles.icon} aria-hidden>
            {iconFor(notice.type)}
          </span>
          <div className={styles.body}>
            <p className={styles.title}>
              {titleFor(notice.type)}
              {notice.createdAt ? (
                <span className={styles.when}> · {formatWhen(notice.createdAt)}</span>
              ) : null}
            </p>
            {notice.message ? <p className={styles.message}>{notice.message}</p> : null}
          </div>
        </article>
      ))}
    </section>
  );
}
