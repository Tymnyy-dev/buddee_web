import type {CSSProperties} from 'react';

import styles from './driver-order-card.module.css';

const rubles = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  maximumFractionDigits: 0,
});

interface PriceScale {
  low: number;
  optimal: number;
  high: number;
}

function pricePosition(price: number, {low, optimal, high}: PriceScale) {
  if (price === optimal) return 50;
  if (price <= low) return 0;
  if (price >= high) return 100;
  if (price < optimal) return 50 * (price - low) / (optimal - low);
  return 50 + 50 * (price - optimal) / (high - optimal);
}

/** Shows the passenger price against three historical bid percentiles. */
export function DriverOrderPriceScale({price, market}: {
  price: number;
  market: PriceScale | null;
}) {
  if (!market) {
    return (
      <div className={styles.priceBlock}>
        <span>Цена пассажира</span>
        <strong>{rubles.format(price)}</strong>
        <p>Нет оценки диапазона ставок</p>
      </div>
    );
  }

  const {low, optimal, high} = market;
  const below = price < low;
  const above = price > high;
  const position = pricePosition(price, market);
  const scaleStyle = {'--price-position': `${position}%`} as CSSProperties;

  return (
    <div className={styles.scale} style={scaleStyle}>
      <div className={styles.priceBlock}>
        <span>Цена пассажира</span>
        <strong>{rubles.format(price)}</strong>
      </div>
      <div className={styles.track} aria-hidden="true">
        <span className={styles.marker} />
      </div>
      <dl className={styles.scaleTicks} aria-label="Диапазон ставок P25–P75">
        <div className={styles.lowTick}><dt>P25</dt><dd>{rubles.format(low)}</dd></div>
        <div><dt>Оптимальная</dt><dd>{rubles.format(optimal)}</dd></div>
        <div className={styles.highTick}><dt>P75</dt><dd>{rubles.format(high)}</dd></div>
      </dl>
      {(below || above) && (
        <p className={styles.outsideScale}>{below ? 'Ниже P25' : 'Выше P75'}</p>
      )}
    </div>
  );
}
