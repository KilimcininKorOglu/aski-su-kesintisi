import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TestContext } from 'node:test';
import type { Kesinti } from '../../src/types';

const REPO_ROOT = path.resolve(__dirname, '../..');
const RUN_TIMEOUT_MS = 30000;

export const SECRETS = {
  RAPIDAPI_KEY: 'secret-rapidapi-key',
  TWITTER_AUTH_TOKEN: 'secret-auth-token',
  TWITTER_API_KEY: 'secret-twitter-api-key'
};

export interface Call {
  name: string;
  text?: string;
  ct0?: string;
}

export interface BotRun {
  exitCode: number | null;
  output: string;
  log: string;
  calls: Call[];
  stored: Kesinti[];
}

/** Scripted answers of the fake services; the last entry of a list repeats. */
interface Scenario {
  aski?: 'timeout';
  ct0?: '403';
  tweets?: ('ok' | 'rejected' | 'no-id' | 'http-error')[];
  gemini?: string[];
}

export interface RunOptions {
  env?: Record<string, string>;
  scenario?: Scenario;
  /** Ends a periodic run once its output holds more than this many cycles. */
  stopAfter?: number;
}

interface Bot {
  dir: string;
  run(args: string[], options?: RunOptions): Promise<BotRun>;
}

/** Copies the bot into its own directory, so a test never touches the tracked data files. */
export function createBot(t: TestContext, html: string): Bot {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aski-bot-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(path.join(REPO_ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'tsconfig.json'), path.join(dir, 'tsconfig.json'));
  fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'page.html'), html);
  return { dir, run: (args, options = {}) => runBot(dir, args, options) };
}

async function runBot(
  dir: string,
  args: string[],
  { env, scenario = {}, stopAfter }: RunOptions
): Promise<BotRun> {
  const callsFile = path.join(dir, 'calls.jsonl');
  fs.writeFileSync(callsFile, '');
  fs.writeFileSync(path.join(dir, 'scenario.json'), JSON.stringify(scenario));
  const { exitCode, output } = await execute(dir, args, {
    PATH: process.env.PATH ?? '',
    TS_NODE_TRANSPILE_ONLY: '1',
    TWEET_RETRY_DELAY_MS: '0',
    GEMINI_RATE_LIMIT_DELAY: '0',
    CHECK_INTERVAL_MS: '50',
    ...env
  }, stopAfter);

  const storedFile = path.join(dir, 'data', 'kesintiler.json');
  return {
    exitCode,
    output,
    log: fs.readFileSync(path.join(dir, 'data', 'run.log'), 'utf-8'),
    calls: fs.readFileSync(callsFile, 'utf-8').split('\n').filter(Boolean).map(line => JSON.parse(line)),
    stored: fs.existsSync(storedFile) ? JSON.parse(fs.readFileSync(storedFile, 'utf-8')) : []
  };
}

function execute(
  dir: string,
  args: string[],
  env: Record<string, string>,
  stopAfter?: number
): Promise<{ exitCode: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const preload = ['-r', path.join(__dirname, 'fakeNetwork.js'), '-r', 'ts-node/register'];
    const child = spawn(process.execPath, [...preload, 'src/index.ts', ...args], { cwd: dir, env });
    let output = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`The bot did not finish in ${RUN_TIMEOUT_MS} ms:\n${output}`));
    }, RUN_TIMEOUT_MS);
    const collect = (chunk: Buffer): void => {
      output += chunk.toString();
      if (stopAfter && output.split('Kesintiler kontrol ediliyor').length > stopAfter) child.kill();
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', reject);
    child.on('close', exitCode => {
      clearTimeout(timer);
      resolve({ exitCode, output });
    });
  });
}

type Card = Partial<Omit<Kesinti, 'id'>>;

/** Builds an ASKİ page with one list item per outage. */
export function page(...cards: Card[]): string {
  return `<html><body><ul><li>Anasayfa</li>${cards.map(renderCard).join('')}</ul></body></html>`;
}

function renderCard(card: Card): string {
  const k = {
    ilce: 'YENİMAHALLE',
    kesintiTuru: 'Plansız Kesinti',
    arizaTarihi: '4.01.2026 11:10:00',
    tamirTarihi: '4.01.2026 23:55:00',
    detay: 'Boru arızası',
    etkilenenYerler: 'Demetevler Mahallesi',
    ...card
  };
  return `<li>
    <h4>${k.ilce}</h4><h4>${k.kesintiTuru}</h4>
    <p><strong>Arıza Tarihi:</strong> ${k.arizaTarihi}</p>
    <p><strong>Tamir Tarihi:</strong> ${k.tamirTarihi}</p>
    <p><strong>Detay:</strong> ${k.detay}</p>
    <p><strong>Etkilenen Yerler:</strong> ${k.etkilenenYerler}</p>
  </li>`;
}

export function callsNamed(run: BotRun, name: string): Call[] {
  return run.calls.filter(call => call.name === name);
}
