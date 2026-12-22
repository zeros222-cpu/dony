import React, { useState } from 'react';
import { Check, Copy, RefreshCw, Send, Shield, Terminal } from 'lucide-react';
import type { FamilyMember, GeofenceZone, OwnTracksPacketSummary } from '../types';

interface ServerSetupViewProps {
  serverOriginHint: string;
  owntracksToken: string;
  members: FamilyMember[];
  geofences: GeofenceZone[];
  recentOwnTracksPackets: OwnTracksPacketSummary[];
  onRotateToken: () => Promise<void>;
  onAfterOwnTracksTest: () => Promise<void>;
}

export function ServerSetupView({
  serverOriginHint,
  owntracksToken,
  members,
  geofences,
  recentOwnTracksPackets,
  onRotateToken,
  onAfterOwnTracksTest,
}: ServerSetupViewProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);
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

    let batteryPercent: number | undefined;
    try {
      const nav = navigator as Navigator & {
        getBattery?: () => Promise<{ level: number }>;
      };
      if (typeof nav.getBattery === 'function') {
        const batt = await nav.getBattery();
        if (typeof batt?.level === 'number' && Number.isFinite(batt.level)) {
          batteryPercent = Math.round(batt.level * 100);
        }
      }
    } catch {
      // Ignore if Battery API is unsupported
    }

    const payload: Record<string, unknown> = {
      _type: 'location',
      tid: testTid.trim().toUpperCase() || 'MJ',
      lat,
      lon: lng,
      acc: 10,
      vel: 0,
      tst: Math.floor(Date.now() / 1000),
    };
    if (batteryPercent !== undefined) {
      payload.batt = batteryPercent;
    }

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

  const termuxScript = `# 1. 최신 코드 가져오기 (이미 클론한 폴더 안에서 실행)
git pull
npm install
npm run build

# 2. 서버폰에서 안심가족 서버 실행 (포트 3001 · API 키 불필요)
PORT=3001 \\
FAMILY_ADMIN_PASSCODE="우리가족비밀번호" \\
OWNTRACKS_TOKEN="${owntracksToken}" \\
npm start

# 3. (새 터미널 탭) 무료 외부 HTTPS 주소 연결 (포트 3001)
cloudflared tunnel --url http://localhost:3001`;

  return (
    <div className="h-full overflow-y-auto bg-slate-50 pb-20 lg:pb-8">
      <div className="max-w-5xl mx-auto px-4 md:px-6 py-6 md:py-8 space-y-6 md:space-y-8">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">
            서버폰(Termux) 및 OwnTracks 앱 연동 가이드
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            자녀·부모 스마트폰에 무료 <strong>OwnTracks</strong> 앱을 설치해 5분마다 GPS 좌표를 전송하고, 집의 서버폰이 이를 수신해 지오펜스 알림을 처리합니다.
          </p>
        </div>

        {/* Free Map Status Note */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 flex items-start gap-3">
          <Shield className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
          <div className="text-xs text-slate-600 leading-relaxed">
            <strong className="text-sm text-slate-900 block mb-0.5">
              100% 무료 OpenStreetMap 지도 적용됨
            </strong>
            별도의 지도 API 키나 신용카드 등록 없이 서버폰에서 바로 지도가 표시되며, 유지관리 비용이 전혀 발생하지 않습니다.
          </div>
        </section>

        {/* Step 1: OwnTracks Connection Credentials */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 md:p-6 space-y-5">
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
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
              <div className="text-slate-500 mb-0.5">Tracker ID (TID · 2글자 권장)</div>
              <div className="font-semibold text-slate-900">
                가족별 2글자 구분자 ({members.map((m) => `${m.name}=${m.tid}`).join(', ')})
              </div>
            </div>
            <div>
              <div className="text-slate-500 mb-0.5">5분 주기 · 배터리 함께 전송</div>
              <div className="font-semibold text-slate-900">
                Reporting → 확장 데이터 게시(Publish extended data) 켜기
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100">
            <div className="text-xs font-semibold text-slate-800 mb-2">
              최근 OwnTracks 수신 기록
            </div>
            {recentOwnTracksPackets.length === 0 ? (
              <p className="text-xs text-slate-500">
                서버 시작 이후 아직 수신된 OwnTracks 패킷이 없습니다. OwnTracks 앱에서 수동 전송(우측 상단 화살표)을 눌러 연결을 확인해 보세요.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-slate-50/50">
                {recentOwnTracksPackets.map((pkt, idx) => (
                  <div
                    key={`${pkt.receivedAt}-${pkt.tid}-${idx}`}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums"
                  >
                    <div className="flex items-center gap-2 text-slate-800">
                      <span className="font-semibold">{pkt.memberName}</span>
                      <span className="font-mono text-[11px] text-slate-500">TID {pkt.tid}</span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className={pkt.hasBattField ? 'text-teal-800 font-medium' : 'text-amber-700'}>
                        {pkt.hasBattField && typeof pkt.battery === 'number'
                          ? `배터리 ${pkt.battery}%${pkt.charging ? ' (충전 중)' : ''}`
                          : '배터리 필드 없음 (확장 데이터 게시 확인)'}
                      </span>
                    </div>
                    <span className="text-slate-400">
                      {new Date(pkt.receivedAt).toLocaleTimeString('ko-KR', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Step 2: Live OwnTracks Protocol End-to-End Test */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 md:p-6 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              02. OwnTracks 패킷 수신 즉시 테스트
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              실제 OwnTracks 앱이 보내는 것과 동일한 <code className="font-mono">POST /api/owntracks</code> JSON 요청을 지금 서버로 보내 지오펜스 감지를 확인합니다.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3">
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
        <section className="bg-white border border-slate-200 rounded-xl p-5 md:p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-slate-700" />
              <h3 className="text-base font-semibold text-slate-900">
                03. 서버폰(Termux) 업데이트 및 실행 명령어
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
            데이터는 서버폰의 <code className="font-mono">./data/store.json</code>에 로컬 저장되며, 지도 API 키 없이 바로 작동합니다.
          </p>
          <pre className="p-4 rounded-lg bg-slate-900 text-slate-100 font-mono text-xs overflow-x-auto leading-relaxed">
            {termuxScript}
          </pre>
        </section>
      </div>
    </div>
  );
}
