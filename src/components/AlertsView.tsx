import React, { useState } from 'react';
import { Bell, Check, Send, Trash2 } from 'lucide-react';
import type { AlertEvent, NotificationSettingsView } from '../types';

interface AlertsViewProps {
  alerts: AlertEvent[];
  notifications: NotificationSettingsView;
  onSaveNotifications: (payload: {
    telegramEnabled: boolean;
    telegramBotToken: string;
    telegramChatId: string;
    ntfyEnabled: boolean;
    ntfyTopic: string;
  }) => Promise<void>;
  onTestNotification: () => Promise<string[]>;
  onClearAlerts: () => Promise<void>;
  onFocusAlertLocation: (lat: number, lng: number) => void;
}

export function AlertsView({
  alerts,
  notifications,
  onSaveNotifications,
  onTestNotification,
  onClearAlerts,
  onFocusAlertLocation,
}: AlertsViewProps) {
  const [telegramEnabled, setTelegramEnabled] = useState(notifications.telegramEnabled);
  const [telegramBotToken, setTelegramBotToken] = useState('');
  const [telegramChatId, setTelegramChatId] = useState(notifications.telegramChatId);
  const [ntfyEnabled, setNtfyEnabled] = useState(notifications.ntfyEnabled);
  const [ntfyTopic, setNtfyTopic] = useState(notifications.ntfyTopic);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function normalizeNtfyTopic(raw: string): string {
    return raw
      .trim()
      .replace(/^https?:\/\/ntfy\.sh\//i, '')
      .replace(/^ntfy\.sh\//i, '')
      .replace(/^\/+|\/+$/g, '');
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const cleanedTopic = normalizeNtfyTopic(ntfyTopic);
      setNtfyTopic(cleanedTopic);
      await onSaveNotifications({
        telegramEnabled,
        telegramBotToken: telegramBotToken.trim(),
        telegramChatId: telegramChatId.trim(),
        ntfyEnabled,
        ntfyTopic: cleanedTopic,
      });
      setTelegramBotToken('');
      setFeedback('알림 채널 설정을 저장했습니다.');
    } catch (err) {
      setError(err instanceof Error ? err.message : '설정을 저장하지 못했습니다.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setError(null);
    setFeedback(null);
    try {
      const cleanedTopic = normalizeNtfyTopic(ntfyTopic);
      setNtfyTopic(cleanedTopic);
      const hasUnsavedChanges =
        telegramEnabled !== notifications.telegramEnabled ||
        telegramChatId.trim() !== notifications.telegramChatId ||
        telegramBotToken.trim().length > 0 ||
        ntfyEnabled !== notifications.ntfyEnabled ||
        cleanedTopic !== notifications.ntfyTopic;

      if (hasUnsavedChanges) {
        await onSaveNotifications({
          telegramEnabled,
          telegramBotToken: telegramBotToken.trim(),
          telegramChatId: telegramChatId.trim(),
          ntfyEnabled,
          ntfyTopic: cleanedTopic,
        });
        setTelegramBotToken('');
      }

      const channels = await onTestNotification();
      setFeedback(`테스트 발송 결과: ${channels.join(', ')}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '테스트 알림 발송에 실패했습니다.');
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-slate-50 pb-20 lg:pb-8">
      <div className="max-w-6xl mx-auto px-4 md:px-6 py-6 md:py-8 grid grid-cols-1 lg:grid-cols-12 gap-6 md:gap-8">
        {/* Left Column: Chronological Alert History */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">지오펜스 출입 알림 기록</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                총 {alerts.length}건 · 구역 진입 및 이탈 시 자동 기록됩니다
              </p>
            </div>
            {alerts.length > 0 && (
              <button
                type="button"
                onClick={onClearAlerts}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                기록 비우기
              </button>
            )}
          </div>

          {alerts.length === 0 ? (
            <div className="p-10 text-center">
              <Bell className="w-8 h-8 text-slate-300 mx-auto mb-3" />
              <p className="text-sm font-medium text-slate-700">아직 기록된 출입 알림이 없습니다</p>
              <p className="text-xs text-slate-500 mt-1">
                실시간 지도에서 가족의 위치가 집·학교·학원 구역 경계를 넘으면 이곳에 즉시 기록됩니다.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {alerts.map((alert) => {
                const isEnter = alert.type === 'enter';
                const formattedTime = new Date(alert.timestamp).toLocaleString('ko-KR', {
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                });
                return (
                  <div
                    key={alert.id}
                    className="px-6 py-3.5 hover:bg-slate-50 transition-colors flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm">
                        <span className="font-semibold text-slate-900">{alert.memberName}</span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="font-medium text-slate-800">{alert.zoneName}</span>
                        <span
                          className={`text-xs font-semibold ${
                            isEnter ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {isEnter ? '진입(도착)' : '이탈(출발)'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-slate-500 tabular-nums">
                        <span className="font-mono">{formattedTime}</span>
                        <span aria-hidden="true">·</span>
                        <span>전송: {alert.deliveryChannels.join(', ')}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onFocusAlertLocation(alert.lat, alert.lng)}
                      className="text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      지도 보기
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Column: Free External Push Notifications */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 h-fit">
          <h2 className="text-base font-semibold text-slate-900">무료 푸시 알림 연동</h2>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
            별도 유료 문자 없이 자녀가 학교·학원에 도착하거나 벗어날 때 부모님 스마트폰으로 즉시 푸시 알림을 받을 수 있습니다.
          </p>

          <form onSubmit={handleSave} className="mt-6 space-y-6">
            {/* ntfy.sh Section */}
            <div className="space-y-3 pb-6 border-b border-slate-100">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">ntfy.sh (가장 간단 · 무료)</h3>
                  <p className="text-xs text-slate-500">
                    부모님 폰에 ntfy 앱 설치 후 아래 토픽을 구독하면 됩니다.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ntfyEnabled}
                    onChange={(e) => setNtfyEnabled(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                  />
                  사용
                </label>
              </div>

              <div>
                <label htmlFor="ntfy-topic" className="block text-xs font-medium text-slate-700 mb-1">
                  ntfy 토픽 이름 (추측하기 어려운 영문·숫자 권장)
                </label>
                <input
                  id="ntfy-topic"
                  type="text"
                  value={ntfyTopic}
                  onChange={(e) => setNtfyTopic(e.target.value)}
                  placeholder="예: myfamily-gps-9482a"
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                />
              </div>
            </div>

            {/* Telegram Bot Section */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">텔레그램 봇 알림</h3>
                  <p className="text-xs text-slate-500">
                    @BotFather에서 발급받은 토큰과 가족방 Chat ID를 입력합니다.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={telegramEnabled}
                    onChange={(e) => setTelegramEnabled(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                  />
                  사용
                </label>
              </div>

              <div>
                <label htmlFor="tg-token" className="block text-xs font-medium text-slate-700 mb-1">
                  Bot Token{' '}
                  {notifications.hasTelegramToken && (
                    <span className="font-mono text-slate-400">
                      (저장됨: {notifications.telegramTokenMasked})
                    </span>
                  )}
                </label>
                <input
                  id="tg-token"
                  type="password"
                  value={telegramBotToken}
                  onChange={(e) => setTelegramBotToken(e.target.value)}
                  placeholder={
                    notifications.hasTelegramToken
                      ? '변경할 때만 새 토큰 입력'
                      : '123456789:ABCdef...'
                  }
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                />
              </div>

              <div>
                <label htmlFor="tg-chat" className="block text-xs font-medium text-slate-700 mb-1">
                  Chat ID
                </label>
                <input
                  id="tg-chat"
                  type="text"
                  value={telegramChatId}
                  onChange={(e) => setTelegramChatId(e.target.value)}
                  placeholder="예: 123456789 또는 -1001234567890"
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                />
              </div>
            </div>

            {error && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {error}
              </p>
            )}
            {feedback && (
              <p className="text-xs text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2 flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 shrink-0" />
                {feedback}
              </p>
            )}

            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                {saving ? '저장 중...' : '알림 설정 저장'}
              </button>
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {testing ? '발송 중...' : '테스트 발송'}
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
