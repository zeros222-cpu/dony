import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  LogOut,
  MapPin,
  Navigation,
  Plus,
  Route,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { AlertsView } from './components/AlertsView';
import { AuthGate } from './components/AuthGate';
import {
  FamilyMap,
  type FocusTarget,
  type MapInteractionMode,
} from './components/FamilyMap';
import { ServerSetupView } from './components/ServerSetupView';
import type {
  AlertEvent,
  AuthStatusResponse,
  DashboardState,
  GeofenceCategory,
  MemberRole,
} from './types';

type ActiveTab = 'map' | 'geofences' | 'alerts' | 'setup';

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return '방금 전';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}시간 전`;
  return `${Math.floor(diffHr / 24)}일 전`;
}

export default function App() {
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [state, setState] = useState<DashboardState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('map');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const [showTrails, setShowTrails] = useState(true);
  const [interactionMode, setInteractionMode] = useState<MapInteractionMode>('view');

  // Monthly Google Maps load guard (checked once per browser session)
  const [mapAuthorized, setMapAuthorized] = useState<boolean | null>(null);
  const mapAuthRequestedRef = useRef(false);

  // Toast notification for live geofence entry/exit or GPS send feedback
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Add Member inline form
  const [showAddMember, setShowAddMember] = useState(false);
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberTid, setNewMemberTid] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<MemberRole>('child');

  // Add Geofence form
  const [showAddGeofence, setShowAddGeofence] = useState(false);
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneCategory, setNewZoneCategory] = useState<GeofenceCategory>('academy');
  const [newZoneRadius, setNewZoneRadius] = useState(150);
  const [newZoneLat, setNewZoneLat] = useState<number>(37.568);
  const [newZoneLng, setNewZoneLng] = useState<number>(126.979);
  const [newZoneEnter, setNewZoneEnter] = useState(true);
  const [newZoneExit, setNewZoneExit] = useState(true);

  // Browser GPS reporting (manual + 5-min auto interval with explicit consent)
  const [sendingGps, setSendingGps] = useState(false);
  const [gpsConsent, setGpsConsent] = useState(false);
  const [autoReport5Min, setAutoReport5Min] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 5000);
  }, []);

  // Listen for Google Maps Platform Demo Key quota events
  useEffect(() => {
    const handleQuotaExceeded = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    };
  }, []);

  // Initial auth status check (restores persistent HttpOnly cookie session automatically)
  useEffect(() => {
    let active = true;
    fetch('/api/auth/status', { credentials: 'same-origin' })
      .then((res) => res.json())
      .then((data: AuthStatusResponse) => {
        if (!active) return;
        setAuthStatus(data);
        if (data.authenticated) {
          setIsAuthenticated(true);
        }
      })
      .catch(() => {
        if (active) setLoadError('서버에 연결할 수 없습니다.');
      });
    return () => {
      active = false;
    };
  }, []);

  const authFetch = useCallback(
    async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set('X-Requested-With', 'SafeKin-App');
      if (authToken) {
        headers.set('Authorization', `Bearer ${authToken}`);
      }
      if (init.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const resp = await fetch(url, { ...init, credentials: 'same-origin', headers });
      if (resp.status === 401) {
        setIsAuthenticated(false);
        setAuthToken(null);
        setState(null);
        throw new Error('세션이 만료되었습니다. 다시 로그인해 주세요.');
      }
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || '요청을 처리하지 못했습니다.');
      }
      return data;
    },
    [authToken]
  );

  const refreshState = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const data = (await authFetch('/api/state')) as DashboardState;
      setState(data);
      setLoadError(null);
      setSelectedMemberId((prev) => {
        if (prev && data.members.some((m) => m.id === prev)) return prev;
        return data.members[0]?.id ?? null;
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '상태를 불러오지 못했습니다.');
    }
  }, [isAuthenticated, authFetch]);

  // Fetch initial state & poll every 8 seconds so incoming OwnTracks pings appear live
  useEffect(() => {
    if (!isAuthenticated) return;
    refreshState();
    const timer = window.setInterval(refreshState, 8000);
    return () => window.clearInterval(timer);
  }, [isAuthenticated, refreshState]);

  // Authorize Google Maps load once per authenticated browser session (conserves monthly quota)
  useEffect(() => {
    if (!isAuthenticated) {
      mapAuthRequestedRef.current = false;
      setMapAuthorized(null);
      return;
    }
    if (mapAuthRequestedRef.current) return;
    mapAuthRequestedRef.current = true;

    authFetch('/api/map-usage/authorize', { method: 'POST' })
      .then((res: { allowed: boolean; mapUsage: DashboardState['mapUsage'] }) => {
        setMapAuthorized(Boolean(res.allowed));
        setState((prev) => (prev ? { ...prev, mapUsage: res.mapUsage } : prev));
      })
      .catch(() => {
        setMapAuthorized(false);
      });
  }, [isAuthenticated, authFetch]);

  const handleTriggerAlertsToast = useCallback(
    (triggeredAlerts: AlertEvent[]) => {
      if (triggeredAlerts.length === 0) return;
      const latest = triggeredAlerts[0];
      const action = latest.type === 'enter' ? '도착(진입)' : '출발(이탈)';
      showToast(`알림: ${latest.memberName}님이 '${latest.zoneName}'에 ${action}했습니다.`);
    },
    [showToast]
  );

  const sendCurrentBrowserLocation = useCallback(
    async (silent = false) => {
      if (!state || state.members.length === 0) return;
      if (!('geolocation' in navigator)) {
        if (!silent) showToast('이 브라우저에서는 위치 정보(GPS)를 지원하지 않습니다.');
        return;
      }

      const targetMember =
        state.members.find((m) => m.id === selectedMemberId) || state.members[0];
      if (!targetMember) return;

      setSendingGps(true);
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          try {
            const resp = (await authFetch('/api/location', {
              method: 'POST',
              body: JSON.stringify({
                memberId: targetMember.id,
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                accuracy: pos.coords.accuracy,
                source: 'browser',
              }),
            })) as { triggeredAlerts: AlertEvent[]; state: DashboardState };

            setState(resp.state);
            setFocusTarget({
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              zoom: 16,
              nonce: Date.now(),
            });
            if (resp.triggeredAlerts.length > 0) {
              handleTriggerAlertsToast(resp.triggeredAlerts);
            } else if (!silent) {
              showToast(`'${targetMember.name}'의 현재 GPS 위치를 전송했습니다.`);
            }
          } catch (err) {
            if (!silent) {
              showToast(err instanceof Error ? err.message : '위치 전송에 실패했습니다.');
            }
          } finally {
            setSendingGps(false);
          }
        },
        () => {
          setSendingGps(false);
          if (!silent) {
            showToast('브라우저 위치 권한을 허용해 주세요. (테스트는 지도 클릭 모드를 사용할 수 있습니다)');
          }
        },
        { enableHighAccuracy: true, timeout: 10000 }
      );
    },
    [authFetch, handleTriggerAlertsToast, selectedMemberId, showToast, state]
  );

  // 5-minute automatic browser GPS reporting interval when consented & enabled
  useEffect(() => {
    if (!autoReport5Min || !gpsConsent || !isAuthenticated) return;
    const intervalId = window.setInterval(() => {
      sendCurrentBrowserLocation(true);
    }, 5 * 60 * 1000);
    return () => window.clearInterval(intervalId);
  }, [autoReport5Min, gpsConsent, isAuthenticated, sendCurrentBrowserLocation]);

  async function handleMapClick(lat: number, lng: number) {
    if (interactionMode === 'pick-geofence') {
      setNewZoneLat(Number(lat.toFixed(6)));
      setNewZoneLng(Number(lng.toFixed(6)));
      return;
    }

    if (interactionMode === 'simulate-move' && selectedMemberId) {
      try {
        const resp = (await authFetch('/api/location', {
          method: 'POST',
          body: JSON.stringify({
            memberId: selectedMemberId,
            lat,
            lng,
            source: 'simulation',
          }),
        })) as { triggeredAlerts: AlertEvent[]; state: DashboardState };
        setState(resp.state);
        if (resp.triggeredAlerts.length > 0) {
          handleTriggerAlertsToast(resp.triggeredAlerts);
        } else {
          showToast('선택한 가족의 테스트 위치를 갱신했습니다.');
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '테스트 이동에 실패했습니다.');
      }
    }
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    try {
      const resp = (await authFetch('/api/members', {
        method: 'POST',
        body: JSON.stringify({
          name: newMemberName,
          tid: newMemberTid,
          role: newMemberRole,
        }),
      })) as { state: DashboardState };
      setState(resp.state);
      setNewMemberName('');
      setNewMemberTid('');
      setShowAddMember(false);
      showToast('새 가족 구성원을 등록했습니다.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '구성원 등록에 실패했습니다.');
    }
  }

  async function handleDeleteMember(id: string) {
    try {
      const resp = (await authFetch(`/api/members/${id}`, {
        method: 'DELETE',
      })) as { state: DashboardState };
      setState(resp.state);
      if (selectedMemberId === id) {
        setSelectedMemberId(resp.state.members[0]?.id ?? null);
      }
      showToast('구성원을 삭제했습니다.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '삭제에 실패했습니다.');
    }
  }

  async function handleAddGeofence(e: React.FormEvent) {
    e.preventDefault();
    try {
      const resp = (await authFetch('/api/geofences', {
        method: 'POST',
        body: JSON.stringify({
          name: newZoneName,
          category: newZoneCategory,
          lat: newZoneLat,
          lng: newZoneLng,
          radiusMeters: newZoneRadius,
          notifyOnEnter: newZoneEnter,
          notifyOnExit: newZoneExit,
        }),
      })) as { state: DashboardState };
      setState(resp.state);
      setNewZoneName('');
      setShowAddGeofence(false);
      setInteractionMode('view');
      showToast('새 안전 구역을 등록했습니다.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '구역 등록에 실패했습니다.');
    }
  }

  async function handleToggleGeofenceAlert(
    id: string,
    field: 'notifyOnEnter' | 'notifyOnExit',
    value: boolean
  ) {
    try {
      const resp = (await authFetch(`/api/geofences/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ [field]: value }),
      })) as { state: DashboardState };
      setState(resp.state);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '설정을 변경하지 못했습니다.');
    }
  }

  async function handleDeleteGeofence(id: string) {
    try {
      const resp = (await authFetch(`/api/geofences/${id}`, {
        method: 'DELETE',
      })) as { state: DashboardState };
      setState(resp.state);
      showToast('안전 구역을 삭제했습니다.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '구역 삭제에 실패했습니다.');
    }
  }

  async function handleLogout() {
    try {
      await authFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors during logout
    }
    setIsAuthenticated(false);
    setAuthToken(null);
    setState(null);
    setAutoReport5Min(false);
    setAuthStatus({ authenticated: false, needsSetup: false, usingEnvPasscode: false });
  }

  function handleTabChange(nextTab: ActiveTab) {
    setActiveTab(nextTab);
    if (nextTab !== 'geofences') {
      setShowAddGeofence(false);
      if (interactionMode === 'pick-geofence') {
        setInteractionMode('view');
      }
    }
    if (nextTab !== 'map' && interactionMode === 'simulate-move') {
      setInteractionMode('view');
    }
  }

  const quotaBanner = quotaExceeded ? (
    <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
      <span>
        Google Maps Platform quota reached. If you are the app owner, visit{' '}
        <a
          href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
          target="_blank"
          rel="noopener noreferrer"
          className="underline font-semibold text-amber-950 hover:text-amber-800"
        >
          maps developer site
        </a>{' '}
        for instructions to update your account.
      </span>
    </div>
  ) : null;

  if (!authStatus && !loadError) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        {quotaBanner}
        서버 상태 확인 중...
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <>
        {quotaBanner}
        <AuthGate
          authStatus={
            authStatus || { authenticated: false, needsSetup: true, usingEnvPasscode: false }
          }
          onAuthenticated={(token) => {
            setAuthToken(token);
            setIsAuthenticated(true);
          }}
        />
      </>
    );
  }

  if (!state) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        {quotaBanner}
        <div className="flex-1 flex items-center justify-center text-sm text-slate-600 p-6">
          {loadError || '가족 위치 데이터를 불러오는 중...'}
        </div>
      </div>
    );
  }

  const showMapLayout = activeTab === 'map' || activeTab === 'geofences';

  return (
    <div className="h-screen flex flex-col bg-slate-50 overflow-hidden">
      {quotaBanner}

      {/* Top Bar Contract: Brand wordmark — 4 single-line nav links — 1 primary CTA */}
      <header className="h-14 bg-white border-b border-slate-200 px-4 md:px-6 flex items-center justify-between gap-8 shrink-0 z-30">
        <button
          type="button"
          onClick={() => handleTabChange('map')}
          className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          안심가족
        </button>

        <nav className="flex items-center gap-4 md:gap-7 text-sm font-medium overflow-x-auto">
          {(
            [
              { id: 'map', label: '실시간 지도' },
              { id: 'geofences', label: '안전 구역' },
              { id: 'alerts', label: '알림 기록' },
              { id: 'setup', label: '서버폰 연동' },
            ] as const
          ).map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleTabChange(item.id)}
                className={`py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'border-teal-700 text-teal-800 font-semibold'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            disabled={sendingGps}
            onClick={() => sendCurrentBrowserLocation(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Navigation className="w-3.5 h-3.5" />
            {sendingGps ? '전송 중...' : '내 위치 전송'}
          </button>
        </div>
      </header>

      {/* Live Toast Feedback */}
      {toastMessage && (
        <div className="bg-slate-900 text-white text-xs font-medium px-5 py-2.5 flex items-center justify-between gap-4 shrink-0">
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="text-slate-400 hover:text-white text-xs cursor-pointer"
          >
            닫기
          </button>
        </div>
      )}

      {/* Main Content Viewport */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row">
        <div className={showMapLayout ? 'flex-1 min-h-0 flex flex-col lg:flex-row' : 'hidden'}>
            {/* Left Sidebar */}
            <aside className="w-full lg:w-[356px] lg:shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col max-h-[44vh] lg:max-h-none overflow-hidden">
              {activeTab === 'map' ? (
                <>
                  {/* Map Sidebar Header & Tools */}
                  <div className="px-5 py-4 border-b border-slate-200 space-y-3 shrink-0">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h1 className="text-sm font-semibold text-slate-900">가족 구성원</h1>
                        <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                          {state.members.length}명 등록 · {state.geofences.length}개 안전 구역 감시 중
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowAddMember((v) => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        구성원 추가
                      </button>
                    </div>

                    {/* Interactive Map Controls (Segmented Controls) */}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowTrails((v) => !v)}
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                          showTrails
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <Route className="w-3.5 h-3.5" />
                        이동 경로
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setInteractionMode((prev) =>
                            prev === 'simulate-move' ? 'view' : 'simulate-move'
                          )
                        }
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                          interactionMode === 'simulate-move'
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <Crosshair className="w-3.5 h-3.5" />
                        클릭 이동 테스트
                      </button>
                    </div>

                    {/* Inline Add Member Form */}
                    {showAddMember && (
                      <form
                        onSubmit={handleAddMember}
                        className="pt-3 border-t border-slate-100 space-y-2.5"
                      >
                        <div className="grid grid-cols-3 gap-2">
                          <input
                            type="text"
                            required
                            value={newMemberName}
                            onChange={(e) => setNewMemberName(e.target.value)}
                            placeholder="이름 (예: 서연)"
                            className="col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                          />
                          <input
                            type="text"
                            required
                            maxLength={4}
                            value={newMemberTid}
                            onChange={(e) => setNewMemberTid(e.target.value.toUpperCase())}
                            placeholder="TID (SY)"
                            className="px-2.5 py-1.5 text-xs font-mono uppercase border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <select
                            value={newMemberRole}
                            onChange={(e) => setNewMemberRole(e.target.value as MemberRole)}
                            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                          >
                            <option value="child">자녀</option>
                            <option value="parent">부모</option>
                          </select>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setShowAddMember(false)}
                              className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                            >
                              취소
                            </button>
                            <button
                              type="submit"
                              className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
                            >
                              등록
                            </button>
                          </div>
                        </div>
                      </form>
                    )}
                  </div>

                  {/* Family Members List */}
                  <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                    {state.members.map((member) => {
                      const isSelected = member.id === selectedMemberId;
                      const zoneNames = state.geofences
                        .filter((z) => member.currentZoneIds.includes(z.id))
                        .map((z) => z.name);

                      return (
                        <div
                          key={member.id}
                          onClick={() => {
                            setSelectedMemberId(member.id);
                            if (member.lastLocation) {
                              setFocusTarget({
                                lat: member.lastLocation.lat,
                                lng: member.lastLocation.lng,
                                zoom: 16,
                                nonce: Date.now(),
                              });
                            }
                          }}
                          className={`px-5 py-3.5 cursor-pointer transition-colors ${
                            isSelected ? 'bg-teal-50/60' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className="w-8 h-8 rounded-full text-white text-xs font-bold flex items-center justify-center shrink-0"
                                style={{ backgroundColor: member.color }}
                              >
                                {member.tid}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="text-sm font-semibold text-slate-900 truncate">
                                    {member.name}
                                  </span>
                                  <span className="text-xs text-slate-400">
                                    {member.role === 'child' ? '자녀' : '부모'}
                                  </span>
                                </div>
                                <div className="text-xs mt-0.5 truncate">
                                  {zoneNames.length > 0 ? (
                                    <span className="font-medium text-emerald-700">
                                      {zoneNames.join(', ')} 구역 내
                                    </span>
                                  ) : member.lastLocation ? (
                                    <span className="text-amber-700 font-medium">
                                      이동 중 (구역 외부)
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">위치 수신 대기 중</span>
                                  )}
                                </div>
                              </div>
                            </div>

                            {state.members.length > 1 && (
                              <button
                                type="button"
                                title="구성원 삭제"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteMember(member.id);
                                }}
                                className="p-1.5 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>

                          {member.lastLocation && (
                            <div className="mt-2 pl-11 flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                              <span>{formatRelativeTime(member.lastLocation.timestamp)}</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                배터리{' '}
                                {typeof member.lastLocation.battery === 'number'
                                  ? `${member.lastLocation.battery}%`
                                  : '-'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-[11px]">TID {member.tid}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Browser 5-Min Auto Report & Sign Out Footer */}
                  <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 space-y-2.5 shrink-0">
                    <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={gpsConsent}
                        onChange={(e) => {
                          setGpsConsent(e.target.checked);
                          if (!e.target.checked) setAutoReport5Min(false);
                        }}
                        className="mt-0.5 w-3.5 h-3.5 rounded border-slate-300 text-teal-700"
                      />
                      <span>이 기기의 브라우저 위치 공유에 동의합니다 (언제든 해제 가능)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!gpsConsent}
                        checked={autoReport5Min}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setAutoReport5Min(checked);
                          if (checked) {
                            sendCurrentBrowserLocation(false);
                          }
                        }}
                        className="w-3.5 h-3.5 rounded border-slate-300 text-teal-700 disabled:opacity-40"
                      />
                      5분마다 자동 GPS 전송 (화면 켜짐 시)
                    </label>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 pt-1.5 border-t border-slate-200/70 tabular-nums">
                      <span>
                        이번 달 지도 로드{' '}
                        <strong className="font-mono text-slate-700">
                          {state.mapUsage.loads.toLocaleString()} /{' '}
                          {state.mapUsage.monthlyLimit.toLocaleString()}
                        </strong>
                        회
                      </span>
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 whitespace-nowrap cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        로그아웃
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                /* Geofences Sidebar */
                <>
                  <div className="px-5 py-4 border-b border-slate-200 space-y-3 shrink-0">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h1 className="text-sm font-semibold text-slate-900">안전 구역 (지오펜스)</h1>
                        <p className="text-xs text-slate-500 mt-0.5">
                          집·학교·학원 반경 진입 및 이탈을 자동 감지합니다
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !showAddGeofence;
                          setShowAddGeofence(next);
                          setInteractionMode(next ? 'pick-geofence' : 'view');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {showAddGeofence ? '닫기' : '구역 추가'}
                      </button>
                    </div>

                    {showAddGeofence && (
                      <form
                        onSubmit={handleAddGeofence}
                        className="pt-3 border-t border-slate-100 space-y-3"
                      >
                        <p className="text-xs text-teal-800 bg-teal-50 px-2.5 py-1.5 rounded-md">
                          오른쪽 지도를 클릭하면 중심 좌표가 자동으로 입력됩니다.
                        </p>
                        <div className="grid grid-cols-3 gap-2">
                          <input
                            type="text"
                            required
                            value={newZoneName}
                            onChange={(e) => setNewZoneName(e.target.value)}
                            placeholder="구역 이름 (예: 영어학원)"
                            className="col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                          />
                          <select
                            value={newZoneCategory}
                            onChange={(e) =>
                              setNewZoneCategory(e.target.value as GeofenceCategory)
                            }
                            className="px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                          >
                            <option value="home">집</option>
                            <option value="school">학교</option>
                            <option value="academy">학원</option>
                            <option value="custom">기타</option>
                          </select>
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-xs text-slate-600 mb-1 tabular-nums">
                            <span>감지 반경</span>
                            <span className="font-mono font-semibold text-slate-900">
                              {newZoneRadius}m
                            </span>
                          </div>
                          <input
                            type="range"
                            min={50}
                            max={1000}
                            step={10}
                            value={newZoneRadius}
                            onChange={(e) => setNewZoneRadius(Number(e.target.value))}
                            className="w-full accent-teal-700"
                          />
                        </div>

                        <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                          중심 좌표: {newZoneLat.toFixed(5)}, {newZoneLng.toFixed(5)}
                        </div>

                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3 text-xs text-slate-700">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={newZoneEnter}
                                onChange={(e) => setNewZoneEnter(e.target.checked)}
                                className="rounded border-slate-300 text-teal-700"
                              />
                              진입 알림
                            </label>
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={newZoneExit}
                                onChange={(e) => setNewZoneExit(e.target.checked)}
                                className="rounded border-slate-300 text-teal-700"
                              />
                              이탈 알림
                            </label>
                          </div>
                          <button
                            type="submit"
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
                          >
                            구역 저장
                          </button>
                        </div>
                      </form>
                    )}
                  </div>

                  {/* Geofences List */}
                  <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                    {state.geofences.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-500">
                        등록된 안전 구역이 없습니다. 위 &apos;구역 추가&apos; 버튼으로 집·학교·학원을 등록해 보세요.
                      </div>
                    ) : (
                      state.geofences.map((zone) => {
                        const membersInside = state.members.filter((m) =>
                          m.currentZoneIds.includes(zone.id)
                        );
                        return (
                          <div
                            key={zone.id}
                            onClick={() =>
                              setFocusTarget({
                                lat: zone.lat,
                                lng: zone.lng,
                                zoom: 16,
                                nonce: Date.now(),
                              })
                            }
                            className="px-5 py-3.5 hover:bg-slate-50 cursor-pointer transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <MapPin
                                  className="w-4 h-4 shrink-0"
                                  style={{ color: zone.color }}
                                />
                                <span className="text-sm font-semibold text-slate-900 truncate">
                                  {zone.name}
                                </span>
                                <span className="font-mono text-xs text-slate-500 tabular-nums">
                                  반경 {zone.radiusMeters}m
                                </span>
                              </div>
                              <button
                                type="button"
                                title="구역 삭제"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteGeofence(zone.id);
                                }}
                                className="p-1.5 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="mt-1.5 pl-6 text-xs text-slate-500">
                              {membersInside.length > 0
                                ? `현재 구역 내: ${membersInside.map((m) => m.name).join(', ')}`
                                : '현재 구역 내 가족 없음'}
                            </div>

                            <div
                              className="mt-2 pl-6 flex items-center gap-4 text-xs text-slate-600"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={zone.notifyOnEnter}
                                  onChange={(e) =>
                                    handleToggleGeofenceAlert(
                                      zone.id,
                                      'notifyOnEnter',
                                      e.target.checked
                                    )
                                  }
                                  className="rounded border-slate-300 text-teal-700"
                                />
                                진입 알림
                              </label>
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={zone.notifyOnExit}
                                  onChange={(e) =>
                                    handleToggleGeofenceAlert(
                                      zone.id,
                                      'notifyOnExit',
                                      e.target.checked
                                    )
                                  }
                                  className="rounded border-slate-300 text-teal-700"
                                />
                                이탈 알림
                              </label>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </aside>

            {/* Right Interactive Google Map (kept mounted across tab switches to prevent duplicate loads) */}
            <section className="flex-1 min-h-[360px] lg:min-h-0 relative">
              {mapAuthorized === false ? (
                <div className="w-full h-full flex items-center justify-center bg-slate-100 p-8">
                  <div className="max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                    <div className="flex items-center gap-2.5 text-amber-800">
                      <ShieldAlert className="w-5 h-5 shrink-0" />
                      <h2 className="text-base font-semibold text-slate-900">
                        월간 Google Maps 무료 한도 보호 차단됨
                      </h2>
                    </div>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {state.mapUsage.yearMonth} 지도 로드 횟수가 설정된 보호 한도(
                      <span className="font-mono font-semibold tabular-nums">
                        {state.mapUsage.loads.toLocaleString()} /{' '}
                        {state.mapUsage.monthlyLimit.toLocaleString()}
                      </span>
                      회)에 도달해 추가 과금을 막기 위해 지도 로딩을 자동 차단했습니다.
                    </p>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      OwnTracks 위치 수신과 집·학교·학원 지오펜스 출입 알림(텔레그램·ntfy)은 지도와 무관하게 계속 정상 작동하며, 다음 달 1일에 자동 초기화됩니다.
                    </p>
                  </div>
                </div>
              ) : mapAuthorized === true ? (
                <FamilyMap
                  members={state.members}
                  geofences={state.geofences}
                  selectedMemberId={selectedMemberId}
                  onSelectMember={(id) => setSelectedMemberId(id)}
                  interactionMode={interactionMode}
                  onMapClick={handleMapClick}
                  focusTarget={focusTarget}
                  draftGeofence={
                    showAddGeofence
                      ? {
                          lat: newZoneLat,
                          lng: newZoneLng,
                          radiusMeters: newZoneRadius,
                          name: newZoneName || '새 구역',
                        }
                      : null
                  }
                  showTrails={showTrails}
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-slate-100 text-xs text-slate-500">
                  월간 지도 사용량 확인 중...
                </div>
              )}
            </section>
        </div>

        {activeTab === 'alerts' && (
          <div className="flex-1 min-h-0">
            <AlertsView
              alerts={state.alerts}
              notifications={state.notifications}
              onSaveNotifications={async (payload) => {
                const resp = (await authFetch('/api/notifications', {
                  method: 'PUT',
                  body: JSON.stringify(payload),
                })) as { state: DashboardState };
                setState(resp.state);
              }}
              onTestNotification={async () => {
                const resp = (await authFetch('/api/notifications/test', {
                  method: 'POST',
                })) as { channels: string[] };
                return resp.channels;
              }}
              onClearAlerts={async () => {
                const resp = (await authFetch('/api/alerts', {
                  method: 'DELETE',
                })) as { state: DashboardState };
                setState(resp.state);
                showToast('알림 기록을 비웠습니다.');
              }}
              onFocusAlertLocation={(lat, lng) => {
                setActiveTab('map');
                setFocusTarget({ lat, lng, zoom: 16, nonce: Date.now() });
              }}
            />
          </div>
        )}

        {activeTab === 'setup' && (
          <div className="flex-1 min-h-0">
            <ServerSetupView
              serverOriginHint={state.serverOriginHint}
              owntracksToken={state.owntracksToken}
              members={state.members}
              geofences={state.geofences}
              mapUsage={state.mapUsage}
              onUpdateMapLimit={async (monthlyLimit) => {
                const resp = (await authFetch('/api/map-usage/limit', {
                  method: 'PATCH',
                  body: JSON.stringify({ monthlyLimit }),
                })) as { state: DashboardState };
                setState(resp.state);
                if (resp.state.mapUsage.loads < resp.state.mapUsage.monthlyLimit) {
                  setMapAuthorized(true);
                } else {
                  setMapAuthorized(false);
                }
                showToast(`월간 구글 지도 차단 한도를 ${monthlyLimit.toLocaleString()}회로 저장했습니다.`);
              }}
              onRotateToken={async () => {
                try {
                  const resp = (await authFetch('/api/owntracks/rotate-token', {
                    method: 'POST',
                  })) as { state: DashboardState };
                  setState(resp.state);
                  showToast('OwnTracks 인증 토큰을 새로 발급했습니다.');
                } catch (err) {
                  showToast(err instanceof Error ? err.message : '토큰 재발급에 실패했습니다.');
                }
              }}
              onAfterOwnTracksTest={refreshState}
            />
          </div>
        )}
      </main>
    </div>
  );
}
