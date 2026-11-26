import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import { buildData, validateBoard } from './lib/model.ts';
import type { Snapshot, RadarPayload, BoardRow } from './lib/model.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseArgs(): { input: string; output: string } {
  const args = process.argv.slice(2);
  let input = '/input';
  let output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--input' && i + 1 < args.length) {
      input = args[++i];
    } else if (args[i] === '--output' && i + 1 < args.length) {
      output = args[++i];
    }
  }
  return { input, output };
}

function resolveInputPath(input: string): string {
  if (input.endsWith('.json')) {
    return input;
  }
  return join(input, 'snapshot.json');
}

function readSnapshot(inputPath: string): Snapshot {
  if (!existsSync(inputPath)) {
    console.error(`Snapshot not found: ${inputPath}`);
    process.exit(2);
  }
  const content = readFileSync(inputPath, 'utf-8');
  return JSON.parse(content) as Snapshot;
}

function copyDashboardAndScreenshots(srcDir: string, outDir: string): void {
  const dashboardSrc = join(srcDir, 'dashboard');
  const screenshotsSrc = join(srcDir, 'screenshots');
  const dashboardDst = join(outDir, 'dashboard');
  const screenshotsDst = join(outDir, 'screenshots');

  if (existsSync(dashboardSrc)) {
    cpSync(dashboardSrc, dashboardDst, { recursive: true });
  } else {
    mkdirSync(dashboardDst, { recursive: true });
  }

  if (existsSync(screenshotsSrc)) {
    cpSync(screenshotsSrc, screenshotsDst, { recursive: true });
  } else {
    mkdirSync(screenshotsDst, { recursive: true });
  }
}

function main(): void {
  const { input, output } = parseArgs();
  const inputPath = resolveInputPath(input);
  const outDir = resolve(output);

  const snapshot = readSnapshot(inputPath);
  const payload = buildData(snapshot);

  const validation = validateBoard(payload.rows);
  if (!validation.ok) {
    for (const err of validation.errors) {
      console.error(`Validation error: ${err}`);
    }
    process.exit(1);
  }

  mkdirSync(outDir, { recursive: true });

  writeFileSync(join(outDir, 'board.json'), JSON.stringify({ rows: payload.rows }, null, 2));

  const dataJsContent = `window.RADAR = ${JSON.stringify(payload)};`;
  writeFileSync(join(outDir, 'data.js'), dataJsContent);

  copyDashboardAndScreenshots(__dirname, outDir);

  const dossierCaps = {
    text_max_bytes: 65536,
    screenshots: { max: 4, max_bytes: 524288 },
    dashboard: { max_files: 400, max_bytes: 4194304 },
  };

  const dossierBytes = buildDossier(outDir, dossierCaps);
  writeFileSync(join(outDir, 'dossier.json'), Buffer.from(dossierBytes));

  console.log(`Done. Rows: ${payload.rows.length}`);
}

main();