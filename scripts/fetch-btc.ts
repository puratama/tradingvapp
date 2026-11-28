/**
 * Download historical BTCUSDT OHLCV from Binance Data Vision into data/.
 *
 * Usage:
 *   npx tsx scripts/fetch-btc.ts [--interval 5m|1m] [--from 2022-01] [--to 2026-10]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function parseArgs(argv: string[]) {
  const out = { interval: '5m', from: '2022-01', to: '2026-10' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--interval' && argv[i + 1]) out.interval = argv[++i];
    else if (a === '--from' && argv[i + 1]) out.from = argv[++i];
    else if (a === '--to' && argv[i + 1]) out.to = argv[++i];
  }
  return out;
}

function monthRange(from: string, to: string): string[] {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  const out: string[] = [];
  let y = fy;
  let m = fm;
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

async function main() {
  const { interval, from, to } = parseArgs(process.argv.slice(2));
  const months = monthRange(from, to);
  const outDir = path.resolve('data');
  const tmpDir = path.join(outDir, `_tmp_${interval}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const outFile = path.join(outDir, `btcusdt-${interval}.csv`);
  const fd = fs.openSync(outFile, 'w');

  let downloaded = 0;
  let skipped = 0;
  const CONCURRENCY = 6;

  try {
    for (let i = 0; i < months.length; i += CONCURRENCY) {
      const batch = months.slice(i, i + CONCURRENCY);
      const parts = await Promise.all(
        batch.map(async (ym) => {
          const url = `https://data.binance.vision/data/spot/monthly/klines/BTCUSDT/${interval}/BTCUSDT-${interval}-${ym}.zip`;
          const res = await fetch(url);
          if (!res.ok) return { ym, buf: null as Buffer | null };
          const buf = Buffer.from(await res.arrayBuffer());
          return { ym, buf };
        }),
      );

      for (const { ym, buf } of parts) {
        if (!buf) {
          skipped++;
          continue;
        }
        const zipPath = path.join(tmpDir, `${ym}.zip`);
        fs.writeFileSync(zipPath, buf);
        const csvBuf = execFileSync('unzip', ['-p', zipPath], { maxBuffer: 64 * 1024 * 1024 });
        fs.writeSync(fd, csvBuf);
        fs.unlinkSync(zipPath);
        downloaded++;
      }
      process.stderr.write(`\r[${interval}] ${Math.min(i + CONCURRENCY, months.length)}/${months.length} bulan (${downloaded} OK, ${skipped} skip)`);
    }
  } finally {
    fs.closeSync(fd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const stat = fs.statSync(outFile);
  console.log(`\nTersimpan: ${outFile} (${(stat.size / 1024 / 1024).toFixed(1)} MB, ${downloaded} bulan)`);
}

main();
