import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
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

type TileStyleId = 'osm' | 'voyager';

const TILE_STYLES: Record<TileStyleId, { label: string; url: string; attribution: string }> = {
  osm: {
    label: '기본 지도',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
  },
  voyager: {
    label: '깔끔한 지도',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
  },
};

const DEFAULT_CENTER: [number, number] = [37.568, 126.979];

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return '방금 전';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}시간 전`;
  return `${Math.floor(diffHr / 24)}일 전`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeColor(color: string): string {
  return /^#[0-9A-Fa-f]{6}$/.test(color) ? color : '#0F766E';
}

function buildMemberPopupNode(member: FamilyMember, geofences: GeofenceZone[]): HTMLElement {
  const loc = member.lastLocation!;
  const activeZoneNames = geofences
    .filter((z) => member.currentZoneIds.includes(z.id))
    .map((z) => z.name);

  const root = document.createElement('div');
  root.className = 'text-slate-900 min-w-[190px] font-sans';

  const header = document.createElement('div');
  header.className = 'flex items-baseline justify-between gap-3 mb-1';
  const nameEl = document.createElement('strong');
  nameEl.className = 'text-sm font-bold text-slate-900';
  nameEl.textContent = member.name;
  const tidEl = document.createElement('span');
  tidEl.className = 'text-[11px] font-mono text-slate-500';
  tidEl.textContent = `TID: ${member.tid}`;
  header.append(nameEl, tidEl);

  const zoneEl = document.createElement('div');
  zoneEl.className = 'text-xs text-slate-600 mb-2';
  zoneEl.textContent =
    activeZoneNames.length > 0
      ? `현재 구역: ${activeZoneNames.join(', ')}`
      : '지정 구역 외부 (이동 중)';

  const metaGrid = document.createElement('div');
  metaGrid.className =
    'grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-600 border-t border-slate-200 pt-2 tabular-nums';

  const sourceLabel =
    loc.source === 'owntracks'
      ? 'OwnTracks'
      : loc.source === 'browser'
        ? '브라우저 GPS'
        : '테스트 이동';

  const items = [
    `갱신: ${formatRelativeTime(loc.timestamp)}`,
    `배터리: ${typeof loc.battery === 'number' ? `${loc.battery}%` : '-'}`,
    `정확도: ${typeof loc.accuracy === 'number' ? `±${loc.accuracy}m` : '-'}`,
    `수신: ${sourceLabel}`,
  ];
  for (const text of items) {
    const cell = document.createElement('div');
    cell.textContent = text;
    metaGrid.appendChild(cell);
  }

  const coordsEl = document.createElement('div');
  coordsEl.className =
    'mt-2 pt-1.5 border-t border-slate-100 font-mono text-[10px] text-slate-500 tabular-nums';
  coordsEl.textContent = `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`;

  root.append(header, zoneEl, metaGrid, coordsEl);
  return root;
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);

  const onMapClickRef = useRef(onMapClick);
  const onSelectMemberRef = useRef(onSelectMember);
  const interactionModeRef = useRef(interactionMode);

  onMapClickRef.current = onMapClick;
  onSelectMemberRef.current = onSelectMember;
  interactionModeRef.current = interactionMode;

  const [tileStyle, setTileStyle] = useState<TileStyleId>('osm');
  const selectedMember = members.find((m) => m.id === selectedMemberId) || null;

  // Initialize Leaflet map once
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: DEFAULT_CENTER,
      zoom: 15,
      zoomControl: true,
    });

    const initialStyle = TILE_STYLES.osm;
    const tileLayer = L.tileLayer(initialStyle.url, {
      attribution: initialStyle.attribution,
      maxZoom: 19,
    }).addTo(map);

    const overlayGroup = L.layerGroup().addTo(map);

    map.on('click', (ev: L.LeafletMouseEvent) => {
      onMapClickRef.current(ev.latlng.lat, ev.latlng.lng);
    });

    mapRef.current = map;
    tileLayerRef.current = tileLayer;
    overlayGroupRef.current = overlayGroup;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      overlayGroupRef.current = null;
    };
  }, []);

  // Switch tile layer style when toggled
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = TILE_STYLES[tileStyle];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: 19,
    }).addTo(map);
    tileLayerRef.current.bringToBack();
  }, [tileStyle]);

  // Pan & zoom when focusTarget updates
  const focusLat = focusTarget?.lat ?? null;
  const focusLng = focusTarget?.lng ?? null;
  const focusZoom = focusTarget?.zoom ?? 16;
  const focusNonce = focusTarget?.nonce ?? 0;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || focusLat === null || focusLng === null) return;
    map.flyTo([focusLat, focusLng], focusZoom, { duration: 0.45 });
  }, [focusLat, focusLng, focusZoom, focusNonce]);

  // Render geofences, draft circle, trails, and member markers
  useEffect(() => {
    const group = overlayGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;

    group.clearLayers();

    // 1. Existing Geofence Circles + Labels
    for (const zone of geofences) {
      const color = safeColor(zone.color);
      const circle = L.circle([zone.lat, zone.lng], {
        radius: zone.radiusMeters,
        color,
        weight: 2,
        opacity: 0.85,
        fillColor: color,
        fillOpacity: 0.14,
        interactive: interactionMode !== 'view',
      });

      if (interactionMode !== 'view') {
        circle.on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(ev);
          onMapClickRef.current(ev.latlng.lat, ev.latlng.lng);
        });
      }
      circle.addTo(group);

      const zoneLabelIcon = L.divIcon({
        className: 'safekin-zone-label',
        html: `<div style="display:inline-flex;transform:translate(-50%,-50%);padding:2px 7px;border-radius:5px;background:rgba(255,255,255,0.95);border:1px solid ${color};color:${color};font-size:11px;font-weight:600;white-space:nowrap;box-shadow:0 1px 2px rgba(15,23,42,0.08);pointer-events:none;">${escapeHtml(zone.name)} · ${zone.radiusMeters}m</div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      L.marker([zone.lat, zone.lng], {
        icon: zoneLabelIcon,
        interactive: false,
        zIndexOffset: -50,
      }).addTo(group);
    }

    // 2. Draft Geofence Preview Circle
    if (draftGeofence) {
      L.circle([draftGeofence.lat, draftGeofence.lng], {
        radius: draftGeofence.radiusMeters,
        color: '#0F766E',
        weight: 2,
        dashArray: '6 4',
        opacity: 0.95,
        fillColor: '#0F766E',
        fillOpacity: 0.2,
        interactive: false,
      }).addTo(group);
    }

    // 3. Selected Member Trail
    const activeMember = members.find((m) => m.id === selectedMemberId) || null;
    if (showTrails && activeMember && activeMember.history.length > 1) {
      L.polyline(
        activeMember.history.map((pt) => [pt.lat, pt.lng] as [number, number]),
        {
          color: safeColor(activeMember.color),
          weight: 3,
          opacity: 0.8,
          interactive: false,
        }
      ).addTo(group);
    }

    // 4. Family Member Markers
    for (const member of members) {
      if (!member.lastLocation) continue;
      const isSelected = member.id === selectedMemberId;
      const color = safeColor(member.color);
      const borderStyle = isSelected
        ? 'border:1.5px solid #0F766E;box-shadow:0 0 0 3px rgba(15,118,110,0.18);'
        : 'border:1px solid #CBD5E1;box-shadow:0 1px 2px rgba(15,23,42,0.12);';

      const memberIcon = L.divIcon({
        className: 'safekin-member-pin',
        html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);cursor:pointer;user-select:none;">
          <div style="padding:2px 7px;margin-bottom:4px;border-radius:5px;background:#FFFFFF;color:#0F172A;font-size:11px;font-weight:600;white-space:nowrap;${borderStyle}">${escapeHtml(member.name)}</div>
          <div style="width:36px;height:36px;border-radius:9999px;background:${color};color:#FFFFFF;font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center;border:2px solid #FFFFFF;box-shadow:0 3px 8px rgba(15,23,42,0.22);">${escapeHtml(member.tid)}</div>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker([member.lastLocation.lat, member.lastLocation.lng], {
        icon: memberIcon,
        zIndexOffset: isSelected ? 500 : 200,
      }).addTo(group);

      marker.bindPopup(buildMemberPopupNode(member, geofences), {
        offset: [0, -34],
        closeButton: true,
      });

      marker.on('click', (ev: L.LeafletMouseEvent) => {
        if (interactionModeRef.current !== 'view') {
          return;
        }
        L.DomEvent.stopPropagation(ev);
        onSelectMemberRef.current(member.id);
        marker.openPopup();
      });
    }
  }, [members, geofences, selectedMemberId, interactionMode, draftGeofence, showTrails]);

  return (
    <div className="relative w-full h-full bg-slate-100">
      {/* Interaction Mode Hint */}
      {interactionMode !== 'view' && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[450] max-w-[92%] bg-slate-900 text-white text-xs font-medium px-3.5 py-2 rounded-lg shadow-md text-center">
          {interactionMode === 'pick-geofence'
            ? '지도에서 새 안전 구역의 중심 위치를 터치(클릭)하세요'
            : selectedMember
              ? `지도에서 클릭한 위치로 '${selectedMember.name}'의 테스트 GPS를 전송합니다`
              : '먼저 목록에서 이동 테스트할 가족을 선택하세요'}
        </div>
      )}

      {/* Free OpenStreetMap Style Switcher */}
      <div className="absolute top-3 right-3 z-[450] flex items-center gap-1 p-1 bg-white/95 border border-slate-200 rounded-lg shadow-xs">
        {(['osm', 'voyager'] as const).map((styleId) => (
          <button
            key={styleId}
            type="button"
            onClick={() => setTileStyle(styleId)}
            className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              tileStyle === styleId
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {TILE_STYLES[styleId].label}
          </button>
        ))}
      </div>

      <div ref={containerRef} className="w-full h-full z-0" />
    </div>
  );
}
