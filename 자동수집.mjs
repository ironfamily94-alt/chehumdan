// 이 컴퓨터에서 체험단 글을 모아 깃허브에 올려요. 윈도우 "작업 스케줄러"가 하루 3번 실행해요.
// (깃허브 서버는 외국에 있어서 강남맛집 등 몇몇 사이트가 접속을 막아요 → 한국에 있는 이 컴퓨터에서 모아요)
// 직접 돌리고 싶으면: node 자동수집.mjs
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const LOG = path.join(DIR, '자동수집-기록.txt');
const now = () => new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
const log = (msg) => { fs.appendFileSync(LOG, `[${now()}] ${msg}\n`); console.log(msg); };

const git = (...args) => execFileSync('git', args, { cwd: DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const node = (file) => new Promise((resolve) => {
  const p = spawn(process.execPath, [file], { cwd: DIR, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  p.on('close', (code) => resolve({ code, out }));
});

// 문제가 생기면 화면에 알림 창을 띄워요
function alertBox(text) {
  const ps = `Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('${text.replace(/'/g, "''")}', '체험단 자동 수집')`;
  spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { detached: true, stdio: 'ignore' }).unref();
}

async function main() {
  // 기록 파일이 너무 커지지 않게 (500KB 넘으면 새로 시작)
  if (fs.existsSync(LOG) && fs.statSync(LOG).size > 500_000) fs.writeFileSync(LOG, '');
  log('── 수집 시작 ──');
  git('pull', '--rebase', '--autostash', '-q', 'origin', 'main');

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
  try { git('push', '-q', 'origin', 'main'); }
  catch { git('pull', '--rebase', '-q', 'origin', 'main'); git('push', '-q', 'origin', 'main'); }
  log('깃허브에 올렸어요 ✅');
  if (check.code !== 0) log('⚠️ 검사에서 문제가 나왔어요 (사이트 아래 "업데이트 상태"를 확인하세요)');
}

main().catch((e) => {
  log('❌ 실패: ' + (e.stderr || e.message || e));
  alertBox('체험단 자동 수집이 실패했어요.\n인터넷 연결을 확인해 주세요.\n자세한 내용: 자동수집-기록.txt');
  process.exitCode = 1;
});
