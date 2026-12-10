// Per-slide totals to BigQuery (dataset lostpoint, table slide_stats; CONTRACTS.md section 4).
import { config } from './config.js';

let bq = null;

export async function exportSlideStats(rows) {
  if (!rows.length) return 0;
  if (config.ai === 'mock' || !config.projectId) return rows.length; // nothing to write to locally
  if (!bq) {
    const { BigQuery } = await import('@google-cloud/bigquery');
    bq = new BigQuery({ projectId: config.projectId });
  }
  await bq.dataset(config.bqDataset).table('slide_stats').insert(rows);
  return rows.length;
}
