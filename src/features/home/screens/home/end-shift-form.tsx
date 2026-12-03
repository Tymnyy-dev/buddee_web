'use client';

import {useState} from 'react';

import styles from './home-screen.module.css';

const endpoint = `${process.env.NEXT_PUBLIC_BUDDEE_BASE_PATH ?? ''}/api/replay`;

/** Stops the shift running in the simulator. */
export function EndShiftButton({driverId}: {driverId?: string}) {
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState('');

  async function end() {
    if (ending || !driverId) return;
    setEnding(true);
    setError('');
    try {
      const response = await fetch(endpoint, {
        method: 'DELETE',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({driverId}),
      });
      if (!response.ok) throw new Error('Stop failed');
    } catch {
      setError('Не удалось закрыть смену.');
    } finally {
      setEnding(false);
    }
  }

  return (
    <>
      <button type="button" className={styles.endShiftButton}
        disabled={ending} onClick={() => void end()}>
        {ending ? 'Закрываем смену…' : 'Закрыть смену'}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
