import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import type {
  AlertEvent,
  AlertEventType,
  DashboardState,
  FamilyMember,
  GeofenceCategory,
  GeofenceZone,
  LocationPoint,
  MapUsageGuard,
  MemberRole,
  NotificationSettingsView,
  OwnTracksPacketSummary,
} from './src/types.ts';

interface StoredNotificationSettings {
  telegramEnabled: boolean;
  telegramBotToken: string;
  telegramChatId: string;
  ntfyEnabled: boolean;
  ntfyTopic: string;
}

interface PersistedStore {
  members: FamilyMember[];
  geofences: GeofenceZone[];
  alerts: AlertEvent[];
  notifications: StoredNotificationSettings;
  owntracksToken: string;
  mapUsage: MapUsageGuard;
}

interface AuthStore {
  passwordHash: string;
  salt: string;
  claimedAt: string;
}

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'store.json');
const AUTH_PATH = path.resolve(DATA_DIR, 'auth.json');
const SESSIONS_PATH = path.resolve(DATA_DIR, 'sessions.json');
const SESSION_COOKIE_NAME = 'safekin_session';
const MAX_HISTORY_PER_MEMBER = 40;
const MAX_ALERTS = 150;
const SESSION_TTL_SEC = 365 * 24 * 60 * 60; // 1 year sliding window
const SESSION_TTL_MS = SESSION_TTL_SEC * 1000;
const DEFAULT_MONTHLY_MAP_LIMIT = 9990;

function getCurrentYearMonth(): string {
  const now = new Date();
  // Use KST (UTC+9) for monthly reset aligned with Korean users
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

const TELEGRAM_TOKEN_RE = /^[0-9]{5,16}:[A-Za-z0-9_-]{20,80}$/;
const TELEGRAM_CHAT_ID_RE = /^-?[0-9]{4,20}$/;
const NTFY_TOPIC_RE = /^[A-Za-z0-9_-]{3,64}$/;
const SAFE_HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

const sessions = new Map<string, { createdAt: number; expiresAt: number }>();
const recentOwnTracksPackets: OwnTracksPacketSummary[] = [];
const MAX_RECENT_OWNTRACKS_PACKETS = 8;
// Tracks first outside-zone timestamp per "memberId:zoneId" to suppress 1-2s indoor GPS jitter exits
const pendingZoneExits = new Map<string, number>();

function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function loadSessions(): void {
  ensureDataDir();
  if (!fs.existsSync(SESSIONS_PATH)) return;
  try {
    const raw = fs.readFileSync(SESSIONS_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, { createdAt: number; expiresAt: number }>;
    const now = Date.now();
    for (const [tokenHash, rec] of Object.entries(parsed)) {
      if (rec && typeof rec.expiresAt === 'number' && rec.expiresAt > now) {
        sessions.set(tokenHash, rec);
      }
    }
  } catch {
    // Ignore corrupted session cache
  }
}

function saveSessions(): void {
  ensureDataDir();
  const obj: Record<string, { createdAt: number; expiresAt: number }> = {};
  const now = Date.now();
  for (const [tokenHash, rec] of sessions.entries()) {
    if (rec.expiresAt > now) {
      obj[tokenHash] = rec;
    }
  }
  fs.writeFileSync(SESSIONS_PATH, JSON.stringify(obj, null, 2), { mode: 0o600 });
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function computeZonesForPoint(lat: number, lng: number, geofences: GeofenceZone[]): string[] {
  return geofences
    .filter((zone) => haversineMeters(lat, lng, zone.lat, zone.lng) <= zone.radiusMeters)
    .map((zone) => zone.id);
}

function createInitialStore(): PersistedStore {
  const now = Date.now();
  const geofences: GeofenceZone[] = [
    {
      id: 'zone-home',
      name: '집',
      category: 'home',
      lat: 37.5665,
      lng: 126.978,
      radiusMeters: 150,
      notifyOnEnter: true,
      notifyOnExit: true,
      color: '#0F766E',
      createdAt: new Date(now - 86400000 * 3).toISOString(),
    },
    {
      id: 'zone-school',
      name: '학교',
      category: 'school',
      lat: 37.5714,
      lng: 126.9768,
      radiusMeters: 180,
      notifyOnEnter: true,
      notifyOnExit: true,
      color: '#2563EB',
      createdAt: new Date(now - 86400000 * 3).toISOString(),
    },
    {
      id: 'zone-academy',
      name: '학원',
      category: 'academy',
      lat: 37.5632,
      lng: 126.9852,
      radiusMeters: 120,
      notifyOnEnter: true,
      notifyOnExit: true,
      color: '#D97706',
      createdAt: new Date(now - 86400000 * 2).toISOString(),
    },
  ];

  const childTrail: LocationPoint[] = [
    {
      lat: 37.5667,
      lng: 126.9782,
      timestamp: new Date(now - 20 * 60 * 1000).toISOString(),
      accuracy: 14,
      battery: 88,
      speedKmh: 4,
      source: 'owntracks',
    },
    {
      lat: 37.5688,
      lng: 126.9776,
      timestamp: new Date(now - 15 * 60 * 1000).toISOString(),
      accuracy: 12,
      battery: 86,
      speedKmh: 5,
      source: 'owntracks',
    },
    {
      lat: 37.5703,
      lng: 126.9771,
      timestamp: new Date(now - 10 * 60 * 1000).toISOString(),
      accuracy: 10,
      battery: 85,
      speedKmh: 4,
      source: 'owntracks',
    },
    {
      lat: 37.5712,
      lng: 126.9769,
      timestamp: new Date(now - 3 * 60 * 1000).toISOString(),
      accuracy: 9,
      battery: 84,
      speedKmh: 0,
      source: 'owntracks',
    },
  ];

  const momLocation: LocationPoint = {
    lat: 37.5664,
    lng: 126.9779,
    timestamp: new Date(now - 2 * 60 * 1000).toISOString(),
    accuracy: 8,
    battery: 92,
    speedKmh: 0,
    source: 'owntracks',
  };

  const dadLocation: LocationPoint = {
    lat: 37.5648,
    lng: 126.9825,
    timestamp: new Date(now - 5 * 60 * 1000).toISOString(),
    accuracy: 15,
    battery: 71,
    speedKmh: 18,
    source: 'owntracks',
  };

  const childLast = childTrail[childTrail.length - 1];

  const members: FamilyMember[] = [
    {
      id: 'mem-child-1',
      name: '민준 (자녀)',
      tid: 'MJ',
      role: 'child',
      color: '#2563EB',
      lastLocation: childLast,
      history: childTrail,
      currentZoneIds: computeZonesForPoint(childLast.lat, childLast.lng, geofences),
      reportIntervalMin: 5,
    },
    {
      id: 'mem-parent-1',
      name: '엄마',
      tid: 'MM',
      role: 'parent',
      color: '#0F766E',
      lastLocation: momLocation,
      history: [momLocation],
      currentZoneIds: computeZonesForPoint(momLocation.lat, momLocation.lng, geofences),
      reportIntervalMin: 5,
    },
    {
      id: 'mem-parent-2',
      name: '아빠',
      tid: 'DD',
      role: 'parent',
      color: '#475569',
      lastLocation: dadLocation,
      history: [dadLocation],
      currentZoneIds: computeZonesForPoint(dadLocation.lat, dadLocation.lng, geofences),
      reportIntervalMin: 5,
    },
  ];

  const alerts: AlertEvent[] = [
    {
      id: 'alert-init-1',
      memberId: 'mem-child-1',
      memberName: '민준 (자녀)',
      zoneId: 'zone-school',
      zoneName: '학교',
      type: 'enter',
      timestamp: new Date(now - 3 * 60 * 1000).toISOString(),
      lat: childLast.lat,
      lng: childLast.lng,
      deliveryChannels: ['앱 알림 기록'],
    },
    {
      id: 'alert-init-2',
      memberId: 'mem-child-1',
      memberName: '민준 (자녀)',
      zoneId: 'zone-home',
      zoneName: '집',
      type: 'exit',
      timestamp: new Date(now - 18 * 60 * 1000).toISOString(),
      lat: 37.5681,
      lng: 126.9777,
      deliveryChannels: ['앱 알림 기록'],
    },
  ];

  return {
    members,
    geofences,
    alerts,
    notifications: {
      telegramEnabled: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
      telegramBotToken: process.env.TELEGRAM_BOT_TOKEN?.trim() || '',
      telegramChatId: process.env.TELEGRAM_CHAT_ID?.trim() || '',
      ntfyEnabled: Boolean(process.env.NTFY_TOPIC),
      ntfyTopic: process.env.NTFY_TOPIC?.trim() || '',
    },
    owntracksToken: process.env.OWNTRACKS_TOKEN?.trim() || crypto.randomBytes(16).toString('hex'),
    mapUsage: {
      yearMonth: getCurrentYearMonth(),
      loads: 0,
      monthlyLimit: DEFAULT_MONTHLY_MAP_LIMIT,
    },
  };
}

function loadStore(): PersistedStore {
  ensureDataDir();
  if (fs.existsSync(STORE_PATH)) {
    try {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedStore>;
      if (Array.isArray(parsed.members) && Array.isArray(parsed.geofences) && Array.isArray(parsed.alerts)) {
        return {
          members: parsed.members,
          geofences: parsed.geofences,
          alerts: parsed.alerts,
          notifications: {
            telegramEnabled: Boolean(parsed.notifications?.telegramEnabled),
            telegramBotToken: parsed.notifications?.telegramBotToken || '',
            telegramChatId: parsed.notifications?.telegramChatId || '',
            ntfyEnabled: Boolean(parsed.notifications?.ntfyEnabled),
            ntfyTopic: parsed.notifications?.ntfyTopic || '',
          },
          owntracksToken:
            process.env.OWNTRACKS_TOKEN?.trim() ||
            parsed.owntracksToken ||
            crypto.randomBytes(16).toString('hex'),
          mapUsage:
            parsed.mapUsage &&
            typeof parsed.mapUsage.yearMonth === 'string' &&
            typeof parsed.mapUsage.loads === 'number' &&
            typeof parsed.mapUsage.monthlyLimit === 'number'
              ? parsed.mapUsage
              : {
                  yearMonth: getCurrentYearMonth(),
                  loads: 0,
                  monthlyLimit: DEFAULT_MONTHLY_MAP_LIMIT,
                },
        };
      }
    } catch {
      // Fall through to clean initialization if corrupted
    }
  }
  const initial = createInitialStore();
  saveStore(initial);
  return initial;
}

function saveStore(data: PersistedStore): void {
  ensureDataDir();
  fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), { mode: 0o600 });
}

function loadAuthStore(): AuthStore | null {
  ensureDataDir();
  if (!fs.existsSync(AUTH_PATH)) return null;
  try {
    const raw = fs.readFileSync(AUTH_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AuthStore>;
    if (typeof parsed.passwordHash === 'string' && typeof parsed.salt === 'string') {
      return {
        passwordHash: parsed.passwordHash,
        salt: parsed.salt,
        claimedAt: typeof parsed.claimedAt === 'string' ? parsed.claimedAt : new Date().toISOString(),
      };
    }
  } catch {
    return null;
  }
  return null;
}

function saveAuthStore(auth: AuthStore): void {
  ensureDataDir();
  fs.writeFileSync(AUTH_PATH, JSON.stringify(auth, null, 2), { mode: 0o600 });
}

function hashPasscode(passcode: string, salt: string): string {
  return crypto.scryptSync(passcode, salt, 64).toString('hex');
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getEnvPasscode(): string {
  return (process.env.FAMILY_ADMIN_PASSCODE || '').trim();
}

function isSetupNeeded(): boolean {
  if (getEnvPasscode().length > 0) return false;
  return loadAuthStore() === null;
}

function verifyAdminPasscode(candidate: string): boolean {
  const envPass = getEnvPasscode();
  if (envPass.length > 0) {
    return safeEqualString(candidate, envPass);
  }
  const auth = loadAuthStore();
  if (!auth) return false;
  const derived = hashPasscode(candidate, auth.salt);
  return safeEqualString(derived, auth.passwordHash);
}

function createSessionToken(): string {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessions.set(hashSessionToken(token), { createdAt: now, expiresAt: now + SESSION_TTL_MS });
  saveSessions();
  return token;
}

function setSessionCookie(res: Response, token: string): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_TTL_SEC}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function extractCookieToken(req: Request): string | null {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${SESSION_COOKIE_NAME}=`)) {
      try {
        return decodeURIComponent(trimmed.slice(SESSION_COOKIE_NAME.length + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice('Bearer '.length).trim();
}

function extractSessionInfo(req: Request): { token: string | null; viaCookie: boolean } {
  const bearer = extractBearerToken(req);
  if (bearer) return { token: bearer, viaCookie: false };
  const cookieToken = extractCookieToken(req);
  if (cookieToken) return { token: cookieToken, viaCookie: true };
  return { token: null, viaCookie: false };
}

function isValidSession(token: string | null): boolean {
  if (!token) return false;
  const tokenHash = hashSessionToken(token);
  const record = sessions.get(tokenHash);
  if (!record) return false;
  const now = Date.now();
  if (now > record.expiresAt) {
    sessions.delete(tokenHash);
    saveSessions();
    return false;
  }
  // Sliding expiration: extend when less than 300 days remain
  if (record.expiresAt - now < 300 * 24 * 60 * 60 * 1000) {
    record.expiresAt = now + SESSION_TTL_MS;
    saveSessions();
  }
  return true;
}

function passesCsrfCheck(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.headers['x-requested-with'] === 'SafeKin-App') return true;

  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.length > 0) {
    try {
      const originHost = new URL(origin).host;
      const expectedHost =
        (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || '';
      if (expectedHost && originHost === expectedHost) return true;
    } catch {
      return false;
    }
  }
  return false;
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const { token, viaCookie } = extractSessionInfo(req);
  if (!isValidSession(token)) {
    res.status(401).json({ error: '관리자 인증이 필요합니다.' });
    return;
  }
  if (viaCookie && !passesCsrfCheck(req)) {
    res.status(403).json({ error: '유효하지 않은 요청 출처입니다.' });
    return;
  }
  next();
}

let store: PersistedStore = loadStore();
loadSessions();

function getActiveOwnTracksToken(): string {
  const envToken = (process.env.OWNTRACKS_TOKEN || '').trim();
  return envToken.length > 0 ? envToken : store.owntracksToken;
}

function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 8) return '••••••••';
  return `${secret.slice(0, 4)}••••${secret.slice(-4)}`;
}

function buildNotificationView(): NotificationSettingsView {
  const n = store.notifications;
  const effectiveToken = n.telegramBotToken || (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  return {
    telegramEnabled: n.telegramEnabled,
    telegramChatId: n.telegramChatId || (process.env.TELEGRAM_CHAT_ID || '').trim(),
    hasTelegramToken: effectiveToken.length > 0,
    telegramTokenMasked: maskSecret(effectiveToken),
    ntfyEnabled: n.ntfyEnabled,
    ntfyTopic: n.ntfyTopic || (process.env.NTFY_TOPIC || '').trim(),
  };
}

function syncMapUsageMonth(): MapUsageGuard {
  const ym = getCurrentYearMonth();
  if (!store.mapUsage || store.mapUsage.yearMonth !== ym) {
    store.mapUsage = {
      yearMonth: ym,
      loads: 0,
      monthlyLimit: store.mapUsage?.monthlyLimit || DEFAULT_MONTHLY_MAP_LIMIT,
    };
    saveStore(store);
  }
  return store.mapUsage;
}

function buildDashboardState(req: Request): DashboardState {
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol;
  const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || `localhost:${PORT}`;
  const originHint = process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
    ? process.env.APP_URL.replace(/\/+$/, '')
    : `${proto}://${host}`;

  return {
    members: store.members,
    geofences: store.geofences,
    alerts: store.alerts,
    notifications: buildNotificationView(),
    owntracksToken: getActiveOwnTracksToken(),
    serverOriginHint: originHint,
    mapUsage: syncMapUsageMonth(),
    recentOwnTracksPackets: [...recentOwnTracksPackets],
  };
}

async function dispatchExternalAlert(title: string, message: string): Promise<string[]> {
  const delivered: string[] = ['앱 알림 기록'];
  const n = store.notifications;
  const tgToken = (n.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChatId = (n.telegramChatId || process.env.TELEGRAM_CHAT_ID || '').trim();
  const ntfyTopic = (n.ntfyTopic || process.env.NTFY_TOPIC || '').trim();

  if (n.telegramEnabled && TELEGRAM_TOKEN_RE.test(tgToken) && TELEGRAM_CHAT_ID_RE.test(tgChatId)) {
    try {
      const url = new URL(`https://api.telegram.org/bot${tgToken}/sendMessage`);
      const resp = await fetch(url.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: tgChatId,
          text: `${title}\n${message}`,
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (resp.ok) {
        delivered.push('텔레그램');
      } else {
        delivered.push('텔레그램 실패');
      }
    } catch {
      delivered.push('텔레그램 실패');
    }
  }

  if (n.ntfyEnabled && NTFY_TOPIC_RE.test(ntfyTopic)) {
    try {
      const resp = await fetch('https://ntfy.sh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify({
          topic: ntfyTopic,
          title,
          message,
          priority: 4,
          tags: ['house', 'round_pushpin'],
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        delivered.push('ntfy 푸시');
      } else {
        delivered.push(`ntfy 실패 (HTTP ${resp.status})`);
      }
    } catch {
      delivered.push('ntfy 실패 (네트워크 오류)');
    }
  }

  return delivered;
}

async function ingestMemberLocation(
  member: FamilyMember,
  point: LocationPoint
): Promise<{ member: FamilyMember; triggeredAlerts: AlertEvent[] }> {
  const prevZones = new Set(member.currentZoneIds);

  // 1. Filter indoor cell-tower / poor-accuracy GPS spikes that fall within their own error circle
  if (
    point.source === 'owntracks' &&
    typeof point.accuracy === 'number' &&
    point.accuracy > 150 &&
    member.lastLocation
  ) {
    const jumpDist = haversineMeters(
      member.lastLocation.lat,
      member.lastLocation.lng,
      point.lat,
      point.lng
    );
    if (jumpDist < point.accuracy * 1.5) {
      // Refresh timestamp & battery only without jumping map pin or firing false zone transitions
      member.lastLocation = {
        ...member.lastLocation,
        timestamp: point.timestamp,
        battery: point.battery ?? member.lastLocation.battery,
        batteryCharging: point.batteryCharging ?? member.lastLocation.batteryCharging,
      };
      saveStore(store);
      return { member, triggeredAlerts: [] };
    }
  }

  let nextZoneIds: string[];

  if (point.source === 'simulation') {
    // Click-move test mode stays immediate with no hysteresis/debounce
    for (const zone of store.geofences) {
      pendingZoneExits.delete(`${member.id}:${zone.id}`);
    }
    nextZoneIds = computeZonesForPoint(point.lat, point.lng, store.geofences);
  } else {
    // 2. Real GPS: accuracy-aware hysteresis buffer + exit confirmation to block indoor bounce
    const pointTimeMs = Date.parse(point.timestamp) || Date.now();
    const acc = typeof point.accuracy === 'number' ? point.accuracy : 25;
    nextZoneIds = [];

    for (const zone of store.geofences) {
      const dist = haversineMeters(point.lat, point.lng, zone.lat, zone.lng);
      const wasInside = prevZones.has(zone.id);
      const pendingKey = `${member.id}:${zone.id}`;

      if (!wasInside) {
        pendingZoneExits.delete(pendingKey);
        const canTrustEntry = acc <= Math.max(120, zone.radiusMeters);
        if (canTrustEntry && dist <= zone.radiusMeters) {
          nextZoneIds.push(zone.id);
        }
      } else {
        // Require exceeding radius + accuracy-aware buffer to treat as outside
        const exitBuffer = Math.max(40, Math.min(acc, 120));
        const exitThreshold = zone.radiusMeters + exitBuffer;

        if (dist <= exitThreshold) {
          pendingZoneExits.delete(pendingKey);
          nextZoneIds.push(zone.id);
        } else {
          // Far outdoor departure with crisp GPS confirms immediately; near-edge drift requires 2nd ping >= 20s later
          const isClearFarDeparture = acc <= 35 && dist > zone.radiusMeters + 200;
          const firstOutsideAt = pendingZoneExits.get(pendingKey);

          if (
            isClearFarDeparture ||
            (firstOutsideAt !== undefined && pointTimeMs - firstOutsideAt >= 20_000)
          ) {
            pendingZoneExits.delete(pendingKey);
            // Confirmed exit: omit zone.id from nextZoneIds
          } else {
            if (firstOutsideAt === undefined) {
              pendingZoneExits.set(pendingKey, pointTimeMs);
            }
            // Hold inside status until exit is confirmed
            nextZoneIds.push(zone.id);
          }
        }
      }
    }
  }

  const nextZones = new Set(nextZoneIds);

  member.lastLocation = point;
  member.history = [...member.history, point].slice(-MAX_HISTORY_PER_MEMBER);
  member.currentZoneIds = nextZoneIds;

  const triggeredAlerts: AlertEvent[] = [];

  for (const zone of store.geofences) {
    const wasInside = prevZones.has(zone.id);
    const isInside = nextZones.has(zone.id);

    let eventType: AlertEventType | null = null;
    if (!wasInside && isInside && zone.notifyOnEnter) {
      eventType = 'enter';
    } else if (wasInside && !isInside && zone.notifyOnExit) {
      eventType = 'exit';
    }

    if (eventType) {
      const actionLabel = eventType === 'enter' ? '도착(진입)' : '출발(이탈)';
      const title = `[안심가족] ${member.name} · ${zone.name} ${actionLabel}`;
      const timeStr = new Date(point.timestamp).toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const batteryInfo = typeof point.battery === 'number' ? ` · 배터리 ${point.battery}%` : '';
      const body = `${member.name}님이 '${zone.name}' 구역에 ${actionLabel}했습니다. (${timeStr}${batteryInfo})`;

      const deliveryChannels = await dispatchExternalAlert(title, body);
      const alertEvent: AlertEvent = {
        id: `alert-${crypto.randomUUID()}`,
        memberId: member.id,
        memberName: member.name,
        zoneId: zone.id,
        zoneName: zone.name,
        type: eventType,
        timestamp: point.timestamp,
        lat: point.lat,
        lng: point.lng,
        deliveryChannels,
      };
      triggeredAlerts.push(alertEvent);
    }
  }

  if (triggeredAlerts.length > 0) {
    store.alerts = [...triggeredAlerts, ...store.alerts].slice(0, MAX_ALERTS);
  }

  saveStore(store);
  return { member, triggeredAlerts };
}

function isValidCoord(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function verifyOwnTracksRequest(req: Request): { ok: boolean; basicUser?: string } {
  const expectedToken = getActiveOwnTracksToken();
  const headerToken = typeof req.headers['x-owntracks-token'] === 'string' ? req.headers['x-owntracks-token'].trim() : '';
  if (headerToken && safeEqualString(headerToken, expectedToken)) {
    return { ok: true };
  }

  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (safeEqualString(token, expectedToken)) {
      return { ok: true };
    }
  }

  if (authHeader.startsWith('Basic ')) {
    try {
      const decoded = Buffer.from(authHeader.slice('Basic '.length).trim(), 'base64').toString('utf8');
      const colonIdx = decoded.indexOf(':');
      if (colonIdx !== -1) {
        const user = decoded.slice(0, colonIdx);
        const pass = decoded.slice(colonIdx + 1);
        if (safeEqualString(pass, expectedToken)) {
          return { ok: true, basicUser: user };
        }
      }
    } catch {
      return { ok: false };
    }
  }

  return { ok: false };
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  // --- Authentication routes ---
  app.get('/api/auth/status', (req, res) => {
    const { token, viaCookie } = extractSessionInfo(req);
    const authenticated = isValidSession(token);
    if (authenticated && viaCookie && token) {
      setSessionCookie(res, token);
    }
    res.json({
      authenticated,
      needsSetup: isSetupNeeded(),
      usingEnvPasscode: getEnvPasscode().length > 0,
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    if (!isSetupNeeded()) {
      res.status(409).json({ error: '이미 관리자 비밀번호가 설정되어 있습니다.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 6 || passcode.length > 64) {
      res.status(400).json({ error: '비밀번호는 6자 이상 64자 이하로 입력해 주세요.' });
      return;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPasscode(passcode, salt);
    saveAuthStore({
      passwordHash,
      salt,
      claimedAt: new Date().toISOString(),
    });
    const sessionToken = createSessionToken();
    setSessionCookie(res, sessionToken);
    res.status(201).json({ token: sessionToken });
  });

  app.post('/api/auth/login', (req, res) => {
    if (isSetupNeeded()) {
      res.status(400).json({ error: '먼저 초기 관리자 비밀번호를 설정해 주세요.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode || !verifyAdminPasscode(passcode)) {
      res.status(401).json({ error: '비밀번호가 올바르지 않습니다.' });
      return;
    }
    const sessionToken = createSessionToken();
    setSessionCookie(res, sessionToken);
    res.json({ token: sessionToken });
  });

  app.post('/api/auth/logout', (req, res) => {
    const { token, viaCookie } = extractSessionInfo(req);
    if (viaCookie && !passesCsrfCheck(req)) {
      res.status(403).json({ error: '유효하지 않은 요청 출처입니다.' });
      return;
    }
    if (token) {
      sessions.delete(hashSessionToken(token));
      saveSessions();
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // --- OwnTracks Official HTTP Endpoint (for Android / iOS OwnTracks app) ---
  app.post('/api/owntracks', async (req, res) => {
    const auth = verifyOwnTracksRequest(req);
    if (!auth.ok) {
      res.setHeader('WWW-Authenticate', 'Basic realm="SafeKin OwnTracks"');
      res.status(401).json({ error: 'OwnTracks 인증 토큰이 일치하지 않습니다.' });
      return;
    }

    const payload = req.body;
    if (!payload || typeof payload !== 'object') {
      res.status(400).json({ error: '유효한 JSON 페이로드가 아닙니다.' });
      return;
    }

    // OwnTracks sends non-location messages (e.g. "status", "waypoint", "transition")
    if (payload._type !== 'location') {
      res.json([]);
      return;
    }

    const lat = Number(payload.lat);
    const lng = Number(payload.lon);
    if (!isValidCoord(lat, lng)) {
      res.status(400).json({ error: '위도/경도 범위가 올바르지 않습니다.' });
      return;
    }

    const rawTid = typeof payload.tid === 'string' ? payload.tid.trim().toUpperCase().slice(0, 4) : '';
    const limitUser = typeof req.headers['x-limit-u'] === 'string' ? req.headers['x-limit-u'].trim() : '';
    const candidateName = limitUser || auth.basicUser || '';

    let member = store.members.find(
      (m) =>
        (rawTid && m.tid.toUpperCase() === rawTid) ||
        (candidateName && m.name.toLowerCase() === candidateName.toLowerCase())
    );

    // OwnTracks mobile apps cap Tracker ID (tid) at 2 chars; match unique prefix if user registered a 3-4 char TID
    if (!member && rawTid.length === 2) {
      const prefixMatches = store.members.filter((m) => m.tid.toUpperCase().startsWith(rawTid));
      if (prefixMatches.length === 1) {
        member = prefixMatches[0];
      }
    }

    if (!member) {
      if (store.members.length >= 20) {
        res.status(400).json({ error: '최대 등록 가능한 구성원 수(20명)를 초과했습니다.' });
        return;
      }
      const tid = rawTid || `D${store.members.length + 1}`;
      member = {
        id: `mem-${crypto.randomUUID()}`,
        name: candidateName ? `${candidateName} (${tid})` : `기기 ${tid}`,
        tid,
        role: 'child',
        color: '#0F766E',
        lastLocation: null,
        history: [],
        currentZoneIds: [],
        reportIntervalMin: 5,
      };
      store.members.push(member);
    }

    const tstSec = Number(payload.tst);
    const timestamp =
      Number.isFinite(tstSec) && tstSec > 1000000000
        ? new Date(tstSec * 1000).toISOString()
        : new Date().toISOString();

    const parseOptionalInt = (raw: unknown, min: number, max: number): number | undefined => {
      if (raw === undefined || raw === null || raw === '') return undefined;
      const n = Number(raw);
      return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : undefined;
    };

    const rawBatt = payload.batt ?? payload.battery;
    const battery = parseOptionalInt(rawBatt, 0, 100);
    const batteryCharging = Number(payload.bs) === 2 ? true : undefined;
    const accuracy = parseOptionalInt(payload.acc, 0, 10000);

    const point: LocationPoint = {
      lat,
      lng,
      timestamp,
      battery,
      batteryCharging,
      accuracy,
      speedKmh: parseOptionalInt(payload.vel, 0, 400),
      source: 'owntracks',
    };

    await ingestMemberLocation(member, point);

    recentOwnTracksPackets.unshift({
      receivedAt: new Date().toISOString(),
      tid: rawTid || member.tid,
      memberName: member.name,
      battery,
      charging: batteryCharging,
      accuracy,
      hasBattField: rawBatt !== undefined && rawBatt !== null && rawBatt !== '',
    });
    if (recentOwnTracksPackets.length > MAX_RECENT_OWNTRACKS_PACKETS) {
      recentOwnTracksPackets.length = MAX_RECENT_OWNTRACKS_PACKETS;
    }

    // OwnTracks HTTP client expects an empty JSON array [] or array of commands/locations
    res.json([]);
  });

  // --- Protected Parent Dashboard APIs ---
  app.get('/api/state', requireAdminAuth, (req, res) => {
    res.json(buildDashboardState(req));
  });

  app.post('/api/members', requireAdminAuth, (req, res) => {
    if (store.members.length >= 20) {
      res.status(400).json({ error: '구성원은 최대 20명까지 등록할 수 있습니다.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 30) : '';
    const tid = typeof req.body?.tid === 'string' ? req.body.tid.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) : '';
    const role: MemberRole = req.body?.role === 'parent' ? 'parent' : 'child';
    const color = typeof req.body?.color === 'string' && SAFE_HEX_COLOR_RE.test(req.body.color)
      ? req.body.color
      : role === 'child'
        ? '#2563EB'
        : '#0F766E';
    const reportIntervalMin = Math.min(60, Math.max(1, Number(req.body?.reportIntervalMin) || 5));

    if (!name || !tid) {
      res.status(400).json({ error: '이름과 OwnTracks 트래커 ID(예: MJ)를 입력해 주세요.' });
      return;
    }
    if (store.members.some((m) => m.tid.toUpperCase() === tid)) {
      res.status(409).json({ error: `트래커 ID '${tid}'가 이미 사용 중입니다.` });
      return;
    }

    const newMember: FamilyMember = {
      id: `mem-${crypto.randomUUID()}`,
      name,
      tid,
      role,
      color,
      lastLocation: null,
      history: [],
      currentZoneIds: [],
      reportIntervalMin,
    };

    store.members.push(newMember);
    saveStore(store);
    res.status(201).json({ member: newMember, state: buildDashboardState(req) });
  });

  app.delete('/api/members/:id', requireAdminAuth, (req, res) => {
    const idx = store.members.findIndex((m) => m.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: '구성원을 찾을 수 없습니다.' });
      return;
    }
    store.members.splice(idx, 1);
    saveStore(store);
    res.json({ state: buildDashboardState(req) });
  });

  app.post('/api/location', requireAdminAuth, async (req, res) => {
    const memberId = typeof req.body?.memberId === 'string' ? req.body.memberId : '';
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    const source = req.body?.source === 'simulation' ? 'simulation' : 'browser';

    if (!isValidCoord(lat, lng)) {
      res.status(400).json({ error: '유효하지 않은 위도/경도 좌표입니다.' });
      return;
    }
    const member = store.members.find((m) => m.id === memberId);
    if (!member) {
      res.status(404).json({ error: '대상 구성원을 찾을 수 없습니다.' });
      return;
    }

    const rawBatt = req.body?.battery;
    const hasBatt = rawBatt !== undefined && rawBatt !== null && rawBatt !== '';
    const parsedBatt = hasBatt ? Number(rawBatt) : Number.NaN;
    const validBatt =
      Number.isFinite(parsedBatt) && parsedBatt >= 0 && parsedBatt <= 100
        ? Math.round(parsedBatt)
        : undefined;

    const rawAcc = req.body?.accuracy;
    const hasAcc = rawAcc !== undefined && rawAcc !== null && rawAcc !== '';
    const parsedAcc = hasAcc ? Number(rawAcc) : Number.NaN;
    const validAcc =
      Number.isFinite(parsedAcc) && parsedAcc >= 0 && parsedAcc <= 10000
        ? Math.round(parsedAcc)
        : 12;

    const point: LocationPoint = {
      lat,
      lng,
      timestamp: new Date().toISOString(),
      battery:
        validBatt !== undefined
          ? validBatt
          : source === 'simulation'
            ? member.lastLocation?.battery
            : undefined,
      accuracy: validAcc,
      speedKmh: 0,
      source,
    };

    const result = await ingestMemberLocation(member, point);
    res.json({ triggeredAlerts: result.triggeredAlerts, state: buildDashboardState(req) });
  });

  app.post('/api/geofences', requireAdminAuth, (req, res) => {
    if (store.geofences.length >= 30) {
      res.status(400).json({ error: '안전 구역은 최대 30개까지 등록할 수 있습니다.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 30) : '';
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    const radiusMeters = Math.round(Number(req.body?.radiusMeters));
    const allowedCategories: GeofenceCategory[] = ['home', 'school', 'academy', 'custom'];
    const category: GeofenceCategory = allowedCategories.includes(req.body?.category)
      ? req.body.category
      : 'custom';
    const color = typeof req.body?.color === 'string' && SAFE_HEX_COLOR_RE.test(req.body.color)
      ? req.body.color
      : category === 'home'
        ? '#0F766E'
        : category === 'school'
          ? '#2563EB'
          : category === 'academy'
            ? '#D97706'
            : '#475569';

    if (!name || !isValidCoord(lat, lng) || !Number.isFinite(radiusMeters) || radiusMeters < 30 || radiusMeters > 5000) {
      res.status(400).json({ error: '구역 이름, 좌표, 반경(30m~5000m)을 올바르게 입력해 주세요.' });
      return;
    }

    const zone: GeofenceZone = {
      id: `zone-${crypto.randomUUID()}`,
      name,
      category,
      lat,
      lng,
      radiusMeters,
      notifyOnEnter: req.body?.notifyOnEnter !== false,
      notifyOnExit: req.body?.notifyOnExit !== false,
      color,
      createdAt: new Date().toISOString(),
    };

    store.geofences.push(zone);
    // Re-sync member currentZoneIds without firing false retroactive alerts
    for (const member of store.members) {
      if (member.lastLocation) {
        member.currentZoneIds = computeZonesForPoint(
          member.lastLocation.lat,
          member.lastLocation.lng,
          store.geofences
        );
      }
    }
    saveStore(store);
    res.status(201).json({ geofence: zone, state: buildDashboardState(req) });
  });

  app.patch('/api/geofences/:id', requireAdminAuth, (req, res) => {
    const zone = store.geofences.find((z) => z.id === req.params.id);
    if (!zone) {
      res.status(404).json({ error: '구역을 찾을 수 없습니다.' });
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      zone.name = req.body.name.trim().slice(0, 30);
    }
    if (typeof req.body?.radiusMeters === 'number' && req.body.radiusMeters >= 30 && req.body.radiusMeters <= 5000) {
      zone.radiusMeters = Math.round(req.body.radiusMeters);
    }
    if (typeof req.body?.notifyOnEnter === 'boolean') {
      zone.notifyOnEnter = req.body.notifyOnEnter;
    }
    if (typeof req.body?.notifyOnExit === 'boolean') {
      zone.notifyOnExit = req.body.notifyOnExit;
    }
    if (isValidCoord(req.body?.lat, req.body?.lng)) {
      zone.lat = Number(req.body.lat);
      zone.lng = Number(req.body.lng);
    }

    for (const member of store.members) {
      if (member.lastLocation) {
        member.currentZoneIds = computeZonesForPoint(
          member.lastLocation.lat,
          member.lastLocation.lng,
          store.geofences
        );
      }
    }
    saveStore(store);
    res.json({ geofence: zone, state: buildDashboardState(req) });
  });

  app.delete('/api/geofences/:id', requireAdminAuth, (req, res) => {
    const idx = store.geofences.findIndex((z) => z.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: '구역을 찾을 수 없습니다.' });
      return;
    }
    const removedId = store.geofences[idx].id;
    store.geofences.splice(idx, 1);
    for (const member of store.members) {
      member.currentZoneIds = member.currentZoneIds.filter((id) => id !== removedId);
      pendingZoneExits.delete(`${member.id}:${removedId}`);
    }
    saveStore(store);
    res.json({ state: buildDashboardState(req) });
  });

  app.delete('/api/alerts', requireAdminAuth, (req, res) => {
    store.alerts = [];
    saveStore(store);
    res.json({ state: buildDashboardState(req) });
  });

  app.put('/api/notifications', requireAdminAuth, (req, res) => {
    const telegramEnabled = Boolean(req.body?.telegramEnabled);
    const ntfyEnabled = Boolean(req.body?.ntfyEnabled);
    const telegramChatId = typeof req.body?.telegramChatId === 'string' ? req.body.telegramChatId.trim() : '';
    const telegramBotToken = typeof req.body?.telegramBotToken === 'string' ? req.body.telegramBotToken.trim() : '';
    const rawNtfyTopic = typeof req.body?.ntfyTopic === 'string' ? req.body.ntfyTopic.trim() : '';
    const ntfyTopic = rawNtfyTopic
      .replace(/^https?:\/\/ntfy\.sh\//i, '')
      .replace(/^ntfy\.sh\//i, '')
      .replace(/^\/+|\/+$/g, '');

    if (telegramEnabled) {
      const effectiveToken = telegramBotToken || store.notifications.telegramBotToken || (process.env.TELEGRAM_BOT_TOKEN || '').trim();
      if (!TELEGRAM_TOKEN_RE.test(effectiveToken)) {
        res.status(400).json({ error: '텔레그램 봇 토큰 형식이 올바르지 않습니다 (예: 123456789:ABC...).' });
        return;
      }
      if (!TELEGRAM_CHAT_ID_RE.test(telegramChatId)) {
        res.status(400).json({ error: '텔레그램 Chat ID는 숫자로 입력해 주세요 (예: 123456789).' });
        return;
      }
    }

    if (ntfyEnabled && !NTFY_TOPIC_RE.test(ntfyTopic)) {
      res.status(400).json({ error: 'ntfy 토픽은 영문/숫자/하이픈/언더바 3~64자로 입력해 주세요.' });
      return;
    }

    store.notifications.telegramEnabled = telegramEnabled;
    store.notifications.telegramChatId = telegramChatId;
    if (telegramBotToken) {
      store.notifications.telegramBotToken = telegramBotToken;
    }
    store.notifications.ntfyEnabled = ntfyEnabled;
    store.notifications.ntfyTopic = ntfyTopic;

    saveStore(store);
    res.json({ state: buildDashboardState(req) });
  });

  app.post('/api/notifications/test', requireAdminAuth, async (req, res) => {
    const channels = await dispatchExternalAlert(
      '[안심가족] 테스트 알림',
      '서버폰 지오펜스 푸시 알림 연동이 정상적으로 작동합니다.'
    );
    res.json({ channels });
  });

  app.post('/api/owntracks/rotate-token', requireAdminAuth, (req, res) => {
    if ((process.env.OWNTRACKS_TOKEN || '').trim().length > 0) {
      res.status(400).json({ error: '환경 변수 OWNTRACKS_TOKEN으로 고정되어 있어 여기서 변경할 수 없습니다.' });
      return;
    }
    store.owntracksToken = crypto.randomBytes(16).toString('hex');
    saveStore(store);
    res.json({ state: buildDashboardState(req) });
  });

  // --- Monthly Google Maps Load Guard (blocks map initialization above monthlyLimit) ---
  app.post('/api/map-usage/authorize', requireAdminAuth, (req, res) => {
    const usage = syncMapUsageMonth();
    if (usage.loads >= usage.monthlyLimit) {
      res.json({ allowed: false, mapUsage: usage });
      return;
    }
    usage.loads += 1;
    saveStore(store);
    res.json({ allowed: true, mapUsage: usage });
  });

  app.patch('/api/map-usage/limit', requireAdminAuth, (req, res) => {
    const rawLimit = Math.round(Number(req.body?.monthlyLimit));
    if (!Number.isFinite(rawLimit) || rawLimit < 10 || rawLimit > 10000) {
      res.status(400).json({ error: '월간 지도 차단 한도는 10회 ~ 10,000회 사이로 설정해 주세요.' });
      return;
    }
    const usage = syncMapUsageMonth();
    usage.monthlyLimit = rawLimit;
    saveStore(store);
    res.json({ state: buildDashboardState(req) });
  });

  // --- Frontend Serving (Vite middleware in dev, dist/ static in production) ---
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[SafeKin] Family Location & OwnTracks Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
