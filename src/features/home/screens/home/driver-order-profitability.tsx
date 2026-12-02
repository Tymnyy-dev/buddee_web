import type {OrderProfitability} from '@/features/driver/api/driver-orders';

import styles from './driver-order-card.module.css';

/** Displays the historical score and its contributing factors. */
export function DriverOrderProfitability({profitability, pending}: {
  profitability?: OrderProfitability | null;
  pending?: boolean;
}) {
  if (!profitability) {
    return (
      <div className={styles.profitability}>
        <strong>Выгодность</strong>
        <span>{pending ? 'Оценка рассчитывается…' : 'Недостаточно истории'}</span>
      </div>
    );
  }

  return (
    <div className={styles.profitability}>
      <strong>Выгодность {profitability.score} из 100</strong>
      {profitability.partial && <span>Частичная оценка</span>}
      <dl className={styles.profitabilityFactors}>
        <div><dt>Цена</dt><dd>{profitability.price}</dd></div>
        <div><dt>Выручка в час</dt><dd>{profitability.hourlyRevenue ?? 'Нет данных'}</dd></div>
        <div><dt>Спрос</dt><dd>{profitability.destinationDemand ?? 'Нет данных'}</dd></div>
      </dl>
    </div>
  );
}
