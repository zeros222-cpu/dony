import React, { useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import type { AuthStatusResponse } from '../types';

interface AuthGateProps {
  authStatus: AuthStatusResponse;
  onAuthenticated: (token: string) => void;
}

export function AuthGate({ authStatus, onAuthenticated }: AuthGateProps) {
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isSetup = authStatus.needsSetup;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (passcode.trim().length < 6) {
      setError('비밀번호는 6자 이상 입력해 주세요.');
      return;
    }
    if (isSetup && passcode !== confirmPasscode) {
      setError('비밀번호 확인이 일치하지 않습니다.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = isSetup ? '/api/auth/setup' : '/api/auth/login';
      const resp = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'SafeKin-App',
        },
        body: JSON.stringify({ passcode: passcode.trim() }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setError(data.error || '인증에 실패했습니다.');
        return;
      }
      if (typeof data.token === 'string') {
        onAuthenticated(data.token);
      }
    } catch {
      setError('서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center px-6 py-12">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
            {isSetup ? <ShieldCheck className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">안심가족</h1>
            <p className="text-xs text-slate-500">
              {isSetup ? '서버폰 가족 위치 대시보드 초기 설정' : '가족 위치 대시보드 관리자 로그인'}
            </p>
          </div>
        </div>

        <p className="text-sm text-slate-600 leading-relaxed mb-6">
          {isSetup
            ? '가족의 위치 기록과 안전 구역을 보호하기 위해 부모님 관리자 비밀번호를 먼저 설정해 주세요. 비밀번호는 서버에 안전하게 암호화되어 저장됩니다.'
            : '설정하신 가족 관리자 비밀번호를 입력하면 실시간 가족 위치와 안전 구역 알림을 확인할 수 있습니다.'}
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="passcode" className="block text-xs font-medium text-slate-700 mb-1.5">
              {isSetup ? '관리자 비밀번호 (6자 이상)' : '관리자 비밀번호'}
            </label>
            <input
              id="passcode"
              type="password"
              autoFocus
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="비밀번호 입력"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
            />
          </div>

          {isSetup && (
            <div>
              <label htmlFor="confirm-passcode" className="block text-xs font-medium text-slate-700 mb-1.5">
                비밀번호 확인
              </label>
              <input
                id="confirm-passcode"
                type="password"
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                placeholder="비밀번호 한 번 더 입력"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>
          )}

          {error && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
          >
            {submitting
              ? '확인 중...'
              : isSetup
                ? '비밀번호 설정하고 시작하기'
                : '대시보드 열기'}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
          가족 구성원의 위치 공유는 당사자(또는 보호자)의 명시적 동의 하에 작동하며, OwnTracks 앱에서 언제든 위치 전송을 중지할 수 있습니다.
        </div>
      </div>
    </div>
  );
}
