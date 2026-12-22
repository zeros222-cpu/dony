export type MemberRole = 'parent' | 'child';

export interface LocationPoint {
  lat: number;
  lng: number;
  timestamp: string;
  accuracy?: number;
  battery?: number;
  batteryCharging?: boolean;
  speedKmh?: number;
  source: 'owntracks' | 'browser' | 'simulation';
}

export interface OwnTracksPacketSummary {
  receivedAt: string;
  tid: string;
  memberName: string;
  battery?: number;
  charging?: boolean;
  accuracy?: number;
  hasBattField: boolean;
}

export interface FamilyMember {
  id: string;
  name: string;
  tid: string; // OwnTracks 2-char Tracker ID (e.g. "MJ", "MM", "DD")
  role: MemberRole;
  color: string;
  lastLocation: LocationPoint | null;
  history: LocationPoint[];
  currentZoneIds: string[];
  reportIntervalMin: number;
}

export type GeofenceCategory = 'home' | 'school' | 'academy' | 'custom';

export interface GeofenceZone {
  id: string;
  name: string;
  category: GeofenceCategory;
  lat: number;
  lng: number;
  radiusMeters: number;
  notifyOnEnter: boolean;
  notifyOnExit: boolean;
  color: string;
  createdAt: string;
}

export type AlertEventType = 'enter' | 'exit';

export interface AlertEvent {
  id: string;
  memberId: string;
  memberName: string;
  zoneId: string;
  zoneName: string;
  type: AlertEventType;
  timestamp: string;
  lat: number;
  lng: number;
  deliveryChannels: string[];
}

export interface NotificationSettingsView {
  telegramEnabled: boolean;
  telegramChatId: string;
  hasTelegramToken: boolean;
  telegramTokenMasked: string;
  ntfyEnabled: boolean;
  ntfyTopic: string;
}

export interface AuthStatusResponse {
  authenticated: boolean;
  needsSetup: boolean;
  usingEnvPasscode: boolean;
}

export interface MapUsageGuard {
  yearMonth: string;
  loads: number;
  monthlyLimit: number;
}

export interface DashboardState {
  members: FamilyMember[];
  geofences: GeofenceZone[];
  alerts: AlertEvent[];
  notifications: NotificationSettingsView;
  owntracksToken: string;
  serverOriginHint: string;
  mapUsage: MapUsageGuard;
  recentOwnTracksPackets: OwnTracksPacketSummary[];
}
