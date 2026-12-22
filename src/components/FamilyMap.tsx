import React, { useEffect, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Circle,
  InfoWindow,
  Map as GoogleMap,
  Polyline,
  useAdvancedMarkerRef,
  useMap,
} from '@vis.gl/react-google-maps';
import type { FamilyMember, GeofenceZone } from '../types';

export type MapInteractionMode = 'view' | 'pick-geofence' | 'simulate-move';

export interface FocusTarget {
  lat: number;
  lng: number;
  zoom?: number;
  nonce: number;
}

interface DraftGeofence {
  lat: number;
  lng: number;
  radiusMeters: number;
  name: string;
}

interface FamilyMapProps {
  members: FamilyMember[];
  geofences: GeofenceZone[];
  selectedMemberId: string | null;
  onSelectMember: (memberId: string | null) => void;
  interactionMode: MapInteractionMode;
  onMapClick: (lat: number, lng: number) => void;
  focusTarget: FocusTarget | null;
  draftGeofence: DraftGeofence | null;
  showTrails: boolean;
}

const DEFAULT_CENTER = { lat: 37.568, lng: 126.979 };
const MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return '방금 전';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}시간 전`;
  return `${Math.floor(diffHr / 24)}일 전`;
}

function MapCameraController({ focusTarget }: { focusTarget: FocusTarget | null }) {
  const map = useMap();
  const lat = focusTarget?.lat ?? null;
  const lng = focusTarget?.lng ?? null;
  const zoom = focusTarget?.zoom ?? 15;
  const nonce = focusTarget?.nonce ?? 0;

  useEffect(() => {
    if (!map || lat === null || lng === null) return;
    map.panTo({ lat, lng });
    map.setZoom(zoom);
  }, [map, lat, lng, zoom, nonce]);

  return null;
}

function MemberMarkerItem({
  member,
  geofences,
  isSelected,
  onSelect,
}: {
  member: FamilyMember;
  geofences: GeofenceZone[];
  isSelected: boolean;
  onSelect: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const [infoOpen, setInfoOpen] = useState(false);

  useEffect(() => {
    if (isSelected) {
      setInfoOpen(true);
    } else {
      setInfoOpen(false);
    }
  }, [isSelected]);

  if (!member.lastLocation) return null;

  const loc = member.lastLocation;
  const activeZoneNames = geofences
    .filter((z) => member.currentZoneIds.includes(z.id))
    .map((z) => z.name);

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: loc.lat, lng: loc.lng }}
        title={member.name}
        zIndex={isSelected ? 40 : 20}
        onClick={() => {
          onSelect();
          setInfoOpen(true);
        }}
      >
        <div className="flex flex-col items-center cursor-pointer select-none">
          <div
            className={`px-2 py-0.5 mb-1 rounded bg-white text-slate-900 text-[11px] font-semibold border shadow-sm whitespace-nowrap ${
              isSelected ? 'border-teal-700 ring-2 ring-teal-700/20' : 'border-slate-300'
            }`}
          >
            {member.name}
          </div>
          <div
            className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold text-white border-2 border-white shadow-md transition-transform"
            style={{ backgroundColor: member.color }}
          >
            {member.tid}
          </div>
        </div>
      </AdvancedMarker>

      {infoOpen && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={260}
          onCloseClick={() => {
            setInfoOpen(false);
            onSelect();
          }}
        >
          <div className="p-1 text-slate-900 min-w-[200px]">
            <div className="flex items-baseline justify-between gap-3 mb-1">
              <strong className="text-sm font-bold text-slate-900">{member.name}</strong>
              <span className="text-[11px] font-mono text-slate-500">TID: {member.tid}</span>
            </div>
            <div className="text-xs text-slate-600 mb-2">
              {activeZoneNames.length > 0
                ? `현재 구역: ${activeZoneNames.join(', ')}`
                : '지정 구역 외부 (이동 중)'}
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-600 border-t border-slate-200 pt-2 tabular-nums">
              <div>갱신: {formatRelativeTime(loc.timestamp)}</div>
              <div>배터리: {typeof loc.battery === 'number' ? `${loc.battery}%` : '-'}</div>
              <div>정확도: {typeof loc.accuracy === 'number' ? `±${loc.accuracy}m` : '-'}</div>
              <div>
                수신:{' '}
                {loc.source === 'owntracks'
                  ? 'OwnTracks'
                  : loc.source === 'browser'
                    ? '브라우저 GPS'
                    : '테스트 이동'}
              </div>
            </div>
            <div className="mt-2 pt-1.5 border-t border-slate-100 font-mono text-[10px] text-slate-500 tabular-nums">
              {loc.lat.toFixed(5)}, {loc.lng.toFixed(5)}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

export function FamilyMap({
  members,
  geofences,
  selectedMemberId,
  onSelectMember,
  interactionMode,
  onMapClick,
  focusTarget,
  draftGeofence,
  showTrails,
}: FamilyMapProps) {
  const selectedMember = members.find((m) => m.id === selectedMemberId) || null;

  if (!MAPS_API_KEY) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 p-8 text-center">
        <div className="max-w-md">
          <h2 className="text-base font-semibold text-slate-900 mb-2">
            Google Maps API 키가 설정되지 않았습니다
          </h2>
          <p className="text-sm text-slate-600">
            환경 변수 <code className="font-mono text-xs">VITE_GOOGLE_MAPS_API_KEY</code>를 설정하면 실시간 가족 지도가 표시됩니다.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full">
      {interactionMode !== 'view' && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 bg-slate-900 text-white text-xs font-medium px-4 py-2 rounded-lg shadow-md whitespace-nowrap">
          {interactionMode === 'pick-geofence'
            ? '지도에서 새 안전 구역의 중심 위치를 클릭하세요'
            : selectedMember
              ? `지도에서 클릭한 위치로 '${selectedMember.name}'의 테스트 GPS 좌표를 전송합니다`
              : '먼저 왼쪽 목록에서 이동 테스트할 가족을 선택하세요'}
        </div>
      )}

      <APIProvider apiKey={MAPS_API_KEY} libraries={['marker']} language="ko" region="KR">
        <GoogleMap
          mapId="DEMO_MAP_ID"
          defaultCenter={DEFAULT_CENTER}
          defaultZoom={15}
          gestureHandling="greedy"
          streetViewControl={false}
          fullscreenControl={false}
          mapTypeControl={true}
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          style={{ width: '100%', height: '100%' }}
          onClick={(ev) => {
            const coords = ev.detail.latLng;
            if (coords) {
              onMapClick(coords.lat, coords.lng);
            }
          }}
        >
          <MapCameraController focusTarget={focusTarget} />

          {/* Existing Geofence Circles */}
          {geofences.map((zone) => (
            <React.Fragment key={zone.id}>
              <Circle
                center={{ lat: zone.lat, lng: zone.lng }}
                radius={zone.radiusMeters}
                strokeColor={zone.color}
                strokeOpacity={0.85}
                strokeWeight={2}
                fillColor={zone.color}
                fillOpacity={0.14}
                clickable={interactionMode !== 'view'}
                onClick={(e) => {
                  if (interactionMode !== 'view' && e.latLng) {
                    onMapClick(e.latLng.lat(), e.latLng.lng());
                  }
                }}
              />
              <AdvancedMarker
                position={{ lat: zone.lat, lng: zone.lng }}
                zIndex={5}
                title={`${zone.name} (${zone.radiusMeters}m)`}
              >
                <div
                  className="px-2 py-0.5 rounded text-[11px] font-semibold bg-white/95 border shadow-xs whitespace-nowrap pointer-events-none"
                  style={{ borderColor: zone.color, color: zone.color }}
                >
                  {zone.name} · {zone.radiusMeters}m
                </div>
              </AdvancedMarker>
            </React.Fragment>
          ))}

          {/* Draft Geofence Preview */}
          {draftGeofence && (
            <Circle
              center={{ lat: draftGeofence.lat, lng: draftGeofence.lng }}
              radius={draftGeofence.radiusMeters}
              strokeColor="#0F766E"
              strokeOpacity={0.95}
              strokeWeight={2}
              fillColor="#0F766E"
              fillOpacity={0.22}
              clickable={false}
            />
          )}

          {/* Selected Member Recent Movement Trail */}
          {showTrails && selectedMember && selectedMember.history.length > 1 && (
            <Polyline
              path={selectedMember.history.map((pt) => ({ lat: pt.lat, lng: pt.lng }))}
              strokeColor={selectedMember.color}
              strokeOpacity={0.75}
              strokeWeight={3}
              geodesic
            />
          )}

          {/* Family Member Markers */}
          {members.map((member) => (
            <MemberMarkerItem
              key={member.id}
              member={member}
              geofences={geofences}
              isSelected={member.id === selectedMemberId}
              onSelect={() =>
                onSelectMember(member.id === selectedMemberId ? null : member.id)
              }
            />
          ))}
        </GoogleMap>
      </APIProvider>
    </div>
  );
}
