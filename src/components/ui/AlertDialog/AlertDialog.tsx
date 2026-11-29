import styles from './AlertDialog.module.css';

type AlertDialogProps = {
  title: string;
  messages: string[];
  onClose: () => void;
};

/** Small popup listing what still needs fixing. Closes on OK or backdrop click. */
export function AlertDialog({title, messages, onClose}: AlertDialogProps) {
  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        className={styles.dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="alert-dialog-title"
        onClick={event => event.stopPropagation()}
      >
        <h2 id="alert-dialog-title" className={styles.title}>
          {title}
        </h2>
        <ul className={styles.list}>
          {messages.map(message => (
            <li key={message}>{message}</li>
          ))}
        </ul>
        <button type="button" className={styles.ok} onClick={onClose} autoFocus>
          OK
        </button>
      </div>
    </div>
  );
}
