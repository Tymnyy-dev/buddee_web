'use client';

import {useState} from 'react';
import type {FormEvent} from 'react';

import styles from './home-screen.module.css';

const endpoint = `${process.env.NEXT_PUBLIC_BUDDEE_BASE_PATH ?? ''}/api/replay`;

/** Starts the shift selected in the simulator. */
export function StartShiftForm({selectionId, disabled}: {
  selectionId?: string;
  disabled: boolean;
}) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || starting || !selectionId) return;
    setStarting(true);
    setError('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({selectionId}),
      });
      if (response.status === 409) {
        setError('Выбор смены изменился или прогон уже запущен.');
      } else if (!response.ok) {
        throw new Error('Start failed');
      }
    } catch {
      setError('Не удалось начать смену.');
    } finally {
      setStarting(false);
    }
  }

  return (
    <form onSubmit={start}>
      <button type="submit" className={styles.primaryButton}
        disabled={disabled || starting || !selectionId}>
        {starting ? 'Запускаем…' : 'Начать смену'}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
