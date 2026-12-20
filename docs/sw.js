// 홈 화면 앱으로 설치되게 하는 최소한의 파일이에요. 저장(캐시)은 하지 않아서 항상 최신 자료를 봐요.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
