import {useId, useState} from 'react';
import type {FormEvent} from 'react';

import {isDriverBid, maximumDriverBid} from '@/features/driver/api/driver-orders';

import styles from './driver-order-card.module.css';

const bidStep = 10;

/** Keeps price adjustments local until the driver submits a final bid. */
export function DriverBidForm({initialPrice, disabled, onSend}: {
  initialPrice: number;
  disabled: boolean;
  onSend: (price: number) => void;
}) {
  const inputId = useId();
  const [draft, setDraft] = useState(String(initialPrice));
  const amount = /^\d+$/.test(draft) ? Number(draft) : NaN;
  const valid = isDriverBid(amount);

  function adjust(delta: number) {
    const base = valid ? amount : initialPrice;
    const next = Math.min(maximumDriverBid, Math.max(1, base + delta));
    setDraft(String(next));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disabled && valid) onSend(amount);
  }

  return (
    <form onSubmit={submit}>
      <label htmlFor={inputId}>Ваша цена, ₽</label>
      <div className={styles.bidControls}>
        <button
          type="button"
          aria-label="Уменьшить цену на 10 рублей"
          disabled={disabled || amount === 1}
          onClick={() => adjust(-bidStep)}
        >
          −
        </button>
        <input
          id={inputId}
          type="text"
          inputMode="numeric"
          pattern="[0-9]+"
          maxLength={10}
          required
          disabled={disabled}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button
          type="button"
          aria-label="Увеличить цену на 10 рублей"
          disabled={disabled || amount === maximumDriverBid}
          onClick={() => adjust(bidStep)}
        >
          +
        </button>
      </div>
      <button type="submit" disabled={disabled || !valid}>
        Предложить цену
      </button>
    </form>
  );
}
