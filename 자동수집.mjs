// 이 컴퓨터에서 체험단 글을 모아 깃허브에 올려요. 윈도우 "작업 스케줄러"가 하루 3번 실행해요.
// (깃허브 서버는 외국에 있어서 강남맛집 등 몇몇 사이트가 접속을 막아요 → 한국에 있는 이 컴퓨터에서 모아요)
// 직접 돌리고 싶으면: node 자동수집.mjs
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const LOG = path.join(DIR, '자동수집-기록.txt');
const STATE = path.join(DIR, '자동수집-상태.json'); // 끝까지 돌았는지 적어 두는 쪽지
const now = () => new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
const log = (msg) => { fs.appendFileSync(LOG, `[${now()}] ${msg}\n`); console.log(msg); };

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const git = (...args) => execFileSync('git', args, { cwd: DIR, encoding: 'utf8', windowsHide: true, timeout: 180_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// 인터넷이 잠깐 끊겨도 바로 포기하지 않고, 점점 더 오래 쉬면서 다시 해 봐요 (모두 6번, 약 8분)
const WAITS = process.env.CHEHUMDAN_TEST_WAITS ? process.env.CHEHUMDAN_TEST_WAITS.split(',').map(Number) : [15, 30, 60, 120, 240];
async function withRetry(name, fn) {
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e) {
      if (i >= WAITS.length) throw e;
      log(`🔁 ${name} 실패 → ${WAITS[i]}초 뒤 다시 해 봐요 (${i + 1}번째)`);
      await wait(WAITS[i] * 1000);
    }
  }
}

// 모으는 동안 컴퓨터가 저절로 잠들지 않게 해요. 이 프로그램이 끝나면(갑자기 꺼져도) 저절로 풀려요
function keepAwake() {
  const ps = `$t = Add-Type -Name P -Namespace W -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) { [void]$t::SetThreadExecutionState([uint32]2147483651); Start-Sleep -Seconds 20 }`;
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore', windowsHide: true });
  p.on('error', () => log('⚠️ 잠들지 않게 하기를 켜지 못했어요'));
  p.unref();
  return () => p.kill();
}

const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return null; } };
const saveState = (o) => fs.writeFileSync(STATE, JSON.stringify(o));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

const node = (file) => new Promise((resolve) => {
  const p = spawn(process.execPath, [file], { cwd: DIR, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  p.on('close', (code) => resolve({ code, out }));
});

// 문제가 생기면 화면에 알림 창을 띄워요
function alertBox(text) {
  // 이 프로그램이 끝나도 창은 남아 있어야 해서 따로 띄워요
  spawn('wscript.exe', [path.join(DIR, '자동수집-알림.vbs'), text.replace(/\n/g, '|')], { detached: true, stdio: 'ignore' }).unref();
}

async function main() {
  // 기록 파일이 너무 커지지 않게 (500KB 넘으면 새로 시작)
  if (fs.existsSync(LOG) && fs.statSync(LOG).size > 500_000) fs.writeFileSync(LOG, '');
  log('── 수집 시작 ──');
  await withRetry('깃허브 연결', () => git('pull', '--rebase', '--autostash', '-q', 'origin', 'main'));

  const run = await node('scraper/run.mjs');
  log(run.out.split('\n').filter((l) => /✅|❌|⚠|총 /.test(l)).join('\n'));
  if (run.code !== 0) throw new Error('수집 프로그램이 멈췄어요:\n' + run.out.slice(-500));

  const check = await node('scraper/check.mjs');
  log(check.out.split('\n').slice(0, 3).join('\n'));

  git('add', 'docs/data', 'docs/ai.txt', 'docs/ai');
  // git diff --quiet 는 바뀐 게 있으면 "오류"로 끝나요 → 그걸로 바뀜 여부를 알아내요
  let changed = false;
  try { execFileSync('git', ['diff', '--cached', '--quiet'], { cwd: DIR, stdio: 'ignore' }); } catch { changed = true; }
  if (!changed) { log('바뀐 내용이 없어서 올리지 않았어요'); return; }
  git('commit', '-q', '-m', `자동 수집(내 컴퓨터) ${now()}`);
  await withRetry('올리기', () => {
    try { git('push', '-q', 'origin', 'main'); }
    catch { git('pull', '--rebase', '--autostash', '-q', 'origin', 'main'); git('push', '-q', 'origin', 'main'); }
  });
  log('깃허브에 올렸어요 ✅');
  if (check.code !== 0) log('⚠️ 검사에서 문제가 나왔어요 (사이트 아래 "업데이트 상태"를 확인하세요)');
}

// 앞선 수집이 아직 도는 중이면 겹쳐 돌지 않아요 (3시간 넘은 쪽지는 옛날 것으로 봐요)
const prev = readState();
if (prev && !prev.done && alive(prev.pid) && Date.now() - prev.startedAt < 3 * 3600_000) {
  log('이미 모으는 중이라 이번에는 쉬어요');
  process.exit(0);
}
// 지난번에 끝까지 못 돌았으면(갑자기 꺼짐) 알려줘요
if (prev && !prev.done) {
  log(`⚠️ 지난번 수집(${new Date(prev.startedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })})이 중간에 끊겼어요`);
  alertBox('지난번 체험단 자동 수집이 중간에 끊겼어요.\n지금 다시 모으고 있으니 10분쯤 컴퓨터를 덮거나 끄지 말아 주세요.');
}
const startedAt = Date.now();
saveState({ pid: process.pid, startedAt, done: false });
const letSleep = keepAwake();

main().catch((e) => {
  log('❌ 실패: ' + (e.stderr || e.message || e));
  alertBox('체험단 자동 수집이 실패했어요.\n인터넷 연결을 확인해 주세요.\n자세한 내용: 자동수집-기록.txt');
  process.exitCode = 1;
}).finally(() => {
  saveState({ pid: process.pid, startedAt, done: true });
  letSleep();
});
