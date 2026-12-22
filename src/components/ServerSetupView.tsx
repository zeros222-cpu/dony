import React, { useState } from 'react';
import { Check, Copy, RefreshCw, Send, Shield, Terminal } from 'lucide-react';
import type { FamilyMember, GeofenceZone, MapUsageGuard } from '../types';

interface ServerSetupViewProps {
  serverOriginHint: string;
  owntracksToken: string;
  members: FamilyMember[];
  geofences: GeofenceZone[];
  mapUsage: MapUsageGuard;
  onUpdateMapLimit: (monthlyLimit: number) => Promise<void>;
  onRotateToken: () => Promise<void>;
  onAfterOwnTracksTest: () => Promise<void>;
}

export function ServerSetupView({
  serverOriginHint,
  owntracksToken,
  members,
  geofences,
  mapUsage,
  onUpdateMapLimit,
  onRotateToken,
  onAfterOwnTracksTest,
}: ServerSetupViewProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);
  const [limitInput, setLimitInput] = useState(String(mapUsage.monthlyLimit));
  const [savingLimit, setSavingLimit] = useState(false);
  const [limitError, setLimitError] = useState<string | null>(null);
  const [testTid, setTestTid] = useState(members[0]?.tid || 'MJ');
  const [testZoneId, setTestZoneId] = useState(geofences[0]?.id || '');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  const endpointUrl = `${serverOriginHint}/api/owntracks`;

  function copyText(key: string, value: string) {
    navigator.clipboard.writeText(value).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    });
  }

  async function handleRotate() {
    setRotating(true);
    try {
      await onRotateToken();
    } finally {
      setRotating(false);
    }
  }

  async function handleSendOwnTracksTest() {
    setTesting(true);
    setTestResult(null);
    const zone = geofences.find((z) => z.id === testZoneId);
    const lat = zone ? zone.lat : 37.5665;
    const lng = zone ? zone.lng : 126.978;

    const payload = {
      _type: 'location',
      tid: testTid.trim().toUpperCase() || 'MJ',
      lat,
      lon: lng,
      batt: 87,
      acc: 10,
      vel: 0,
      tst: Math.floor(Date.now() / 1000),
    };

    try {
      const resp = await fetch('/api/owntracks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OwnTracks-Token': owntracksToken,
        },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        setTestResult(`오류 (${resp.status}): ${errData.error || '전송 실패'}`);
      } else {
        await onAfterOwnTracksTest();
        setTestResult(
          `OwnTracks 표준 패킷 수신 성공 (TID: ${payload.tid} → ${zone ? zone.name : '기본 좌표'}). 지도와 알림 기록이 갱신되었습니다.`
        );
      }
    } catch {
      setTestResult('네트워크 오류로 전송에 실패했습니다.');
    } finally {
      setTesting(false);
    }
  }

  const termuxScript = `# 1. Termux에 Node.js와 cloudflared 설치
pkg update && pkg install -y nodejs-lts cloudflared

# 2. 이 프로젝트 폴더에서 패키지 설치 및 빌드
npm install
npm run build

# 3. 서버폰에서 안심가족 서버 실행 (포트 3000)
FAMILY_ADMIN_PASSCODE="우리가족비밀번호" \\
OWNTRACKS_TOKEN="${owntracksToken}" \\
npm start

# 4. (새 터미널 탭) 무료 외부 HTTPS 주소 연결
cloudflared tunnel --url http://localhost:3000`;

  return (
    <div className="h-full overflow-y-auto bg-slate-50">
      <div className="max-w-5xl mx-auto px-6 py-8 space-y-8">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">
            서버폰(Termux) 및 OwnTracks 앱 연동 가이드
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            자녀·부모 스마트폰에 무료 <strong>OwnTracks</strong> 앱을 설치해 5분마다 GPS 좌표를 전송하고, 집의 서버폰이 이를 수신해 지오펜스 알림을 처리합니다.
          </p>
        </div>

        {/* Step 1: OwnTracks Connection Credentials */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                01. OwnTracks 앱 HTTP 설정값
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                OwnTracks 앱 → 설정(Preferences) → Connection → Mode: <strong>HTTP</strong> 선택 후 아래 값을 입력합니다.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRotate}
              disabled={rotating}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${rotating ? 'animate-spin' : ''}`} />
              토큰 재발급
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="border border-slate-200 rounded-lg p-3.5">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-medium text-slate-500">URL (Host Endpoint)</span>
                <button
                  type="button"
                  onClick={() => copyText('url', endpointUrl)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 cursor-pointer"
                >
                  {copiedKey === 'url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey === 'url' ? '복사됨' : '복사'}
                </button>
              </div>
              <div className="font-mono text-xs text-slate-900 break-all">{endpointUrl}</div>
            </div>

            <div className="border border-slate-200 rounded-lg p-3.5">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-medium text-slate-500">Password (인증 토큰)</span>
                <button
                  type="button"
                  onClick={() => copyText('token', owntracksToken)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 cursor-pointer"
                >
                  {copiedKey === 'token' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey === 'token' ? '복사됨' : '복사'}
                </button>
              </div>
              <div className="font-mono text-xs text-slate-900 break-all">{owntracksToken}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100 text-xs">
            <div>
              <div className="text-slate-500 mb-0.5">Authentication / Username</div>
              <div className="font-semibold text-slate-900">Authentication 켜기 · Username: family</div>
            </div>
            <div>
              <div className="text-slate-500 mb-0.5">Tracker ID (TID · 2글자)</div>
              <div className="font-semibold text-slate-900">
                가족별 구분자 입력 ({members.map((m) => `${m.name}=${m.tid}`).join(', ')})
              </div>
            </div>
            <div>
              <div className="text-slate-500 mb-0.5">5분 주기 전송 설정</div>
              <div className="font-semibold text-slate-900">
                Monitoring: Move · locatorInterval: 300초
              </div>
            </div>
          </div>
        </section>

        {/* Step 2: Live OwnTracks Protocol End-to-End Test */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              02. OwnTracks 패킷 수신 즉시 테스트
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              실제 OwnTracks 앱이 보내는 것과 동일한 <code className="font-mono">POST /api/owntracks</code> JSON 요청을 지금 서버로 보내 지오펜스 감지를 확인합니다.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-4">
            <div>
              <label htmlFor="test-tid" className="block text-xs font-medium text-slate-700 mb-1">
                대상 트래커 ID (TID)
              </label>
              <select
                id="test-tid"
                value={testTid}
                onChange={(e) => setTestTid(e.target.value)}
                className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              >
                {members.map((m) => (
                  <option key={m.id} value={m.tid}>
                    {m.name} ({m.tid})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="test-zone" className="block text-xs font-medium text-slate-700 mb-1">
                테스트 도착 지점
              </label>
              <select
                id="test-zone"
                value={testZoneId}
                onChange={(e) => setTestZoneId(e.target.value)}
                className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              >
                {geofences.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name} 구역 중심 ({z.radiusMeters}m)
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleSendOwnTracksTest}
              disabled={testing}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Send className="w-4 h-4" />
              {testing ? '전송 중...' : 'OwnTracks 패킷 전송 테스트'}
            </button>
          </div>

          {testResult && (
            <p className="text-xs text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-3.5 py-2.5">
              {testResult}
            </p>
          )}
        </section>

        {/* Step 3: Termux Server Phone Commands */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-slate-700" />
              <h3 className="text-base font-semibold text-slate-900">
                03. 놀고 있는 안드로이드 서버폰(Termux) 실행 명령어
              </h3>
            </div>
            <button
              type="button"
              onClick={() => copyText('termux', termuxScript)}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 cursor-pointer"
            >
              {copiedKey === 'termux' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === 'termux' ? '복사됨' : '전체 복사'}
            </button>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            공유기 포트포워딩 없이도 <code className="font-mono">cloudflared</code> 무료 터널을 켜면 HTTPS 주소가 생성되며, 그 주소 뒤에 <code className="font-mono">/api/owntracks</code>를 붙여 가족 폰 OwnTracks 앱에 입력하면 24시간 무료로 운영됩니다. (데이터는 서버폰의 <code className="font-mono">./data/store.json</code>에 로컬 저장됩니다.)
          </p>
          <pre className="p-4 rounded-lg bg-slate-900 text-slate-100 font-mono text-xs overflow-x-auto leading-relaxed">
            {termuxScript}
          </pre>
        </section>

        {/* Step 4: Monthly Google Maps Free-Tier Auto-Cutoff Guard */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-teal-700" />
            <h3 className="text-base font-semibold text-slate-900">
              04. Google Maps 무료 한도 자동 차단 설정 (기본 월 9,990회)
            </h3>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Google Maps Dynamic Maps의 월간 무료 한도(10,000회)를 넘지 않도록 서버에서 매월 지도 로드 횟수를 집계하고, 한도에 도달하면 지도 로딩만 자동 차단합니다. (매월 1일 KST 기준 자동 초기화되며, 차단 중에도 OwnTracks 위치 수신과 지오펜스 푸시 알림은 계속 작동합니다.)
          </p>

          <div className="flex flex-wrap items-end justify-between gap-4 pt-2 border-t border-slate-100">
            <div className="space-y-1 text-xs tabular-nums">
              <div className="text-slate-500">이번 달({mapUsage.yearMonth}) 누적 지도 로드</div>
              <div className="text-lg font-bold font-mono text-slate-900">
                {mapUsage.loads.toLocaleString()} / {mapUsage.monthlyLimit.toLocaleString()}회
              </div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setLimitError(null);
                const parsed = Math.round(Number(limitInput));
                if (!Number.isFinite(parsed) || parsed < 10 || parsed > 10000) {
                  setLimitError('10 ~ 10,000 사이의 숫자를 입력해 주세요.');
                  return;
                }
                setSavingLimit(true);
                try {
                  await onUpdateMapLimit(parsed);
                } catch (err) {
                  setLimitError(err instanceof Error ? err.message : '저장에 실패했습니다.');
                } finally {
                  setSavingLimit(false);
                }
              }}
              className="flex items-end gap-2"
            >
              <div>
                <label htmlFor="map-limit" className="block text-xs font-medium text-slate-700 mb-1">
                  월간 차단 한도 (회)
                </label>
                <input
                  id="map-limit"
                  type="number"
                  min={10}
                  max={10000}
                  value={limitInput}
                  onChange={(e) => setLimitInput(e.target.value)}
                  className="w-32 px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 tabular-nums"
                />
              </div>
              <button
                type="submit"
                disabled={savingLimit}
                className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                {savingLimit ? '저장 중...' : '한도 저장'}
              </button>
            </form>
          </div>
          {limitError && <p className="text-xs text-red-700">{limitError}</p>}
        </section>
      </div>
    </div>
  );
}
