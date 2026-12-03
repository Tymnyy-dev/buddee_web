import {ReplayPanel} from './replay-panel';
import {VoicePreloader} from './voice-preloader';
import styles from './home-screen.module.css';

/** Displays the driver dashboard and the current backend connection status. */
export function HomeScreen({backendAvailable}: {backendAvailable: boolean}) {
  const status = backendAvailable ? 'Сервер доступен' : 'Сервер недоступен';
  const statusStyle = backendAvailable ? styles.available : styles.unavailable;

  return (
    <>
      <VoicePreloader />
      <header className={styles.top}>
        <div className={`${styles.shell} ${styles.brand}`}>
          <strong>buddee<span>.</span></strong>
          <span className={styles.product}>Водитель</span>
        </div>
      </header>
      <main className={`${styles.shell} ${styles.screen}`}>
        <div className={styles.heading}>
          <h1>Симуляция смены</h1>
          <p className={`${styles.connection} ${statusStyle}`}>{status}</p>
        </div>
        <ReplayPanel />
      </main>
    </>
  );
}
