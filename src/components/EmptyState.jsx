import styles from './EmptyState.module.css'

// Shown while no provider is declared (FR-001): nothing is pre-filled, so the first step is explained.
export default function EmptyState({ onAdd }) {
  return (
    <div className={styles.box}>
      <h2 className={styles.title}>Start tracking your quotas</h2>
      <p className={styles.text}>
        Add an AI subscription or prepaid balance, then enter its latest reading.
      </p>
      <button type="button" className={styles.button} onClick={onAdd}>
        Add your first provider
      </button>
    </div>
  )
}
