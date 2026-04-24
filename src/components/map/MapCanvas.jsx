// ═══════════════════════════════════════════════════
//  MapCanvas v3 — OpenStreetMap + Layers + Ruler + Export
//  ✅ Multiple tile layers (Street/Satellite/Topo/Dark)
//  ✅ Ruler tool with distance measurement
//  ✅ Flowing dash animation on optimal path
//  ✅ Dark mode support
//  ✅ Map export PNG
//  [API] عند الربط: nodes ستحتوي على lat/lng حقيقية
// ═══════════════════════════════════════════════════
import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import styles from './MapCanvas.module.css';
import { NODE_TYPES } from '../../data/mockData';
import MapLayersPanel, { TILE_LAYERS } from './MapLayers';

const CONGESTION_COLORS = { high: '#c0392b', medium: '#c87f0a', low: '#2d6a4f' };
const CAIRO_CENTER = [30.0444, 31.2357];
const CAIRO_ZOOM   = 14;

function svgToLatLng(node) {
  if (node.lat != null && node.lng != null) return [node.lat, node.lng];
  const lat = 30.0544 - (node.y / 600) * 0.10;
  const lng = 31.2100 + (node.x / 900) * 0.12;
  return [lat, lng];
}

function getNodeEmoji(type) {
  return NODE_TYPES.find(t => t.id === type)?.icon || '📍';
}

function makeMarkerHtml(node, isSelected, isInPath) {
  const border = isSelected ? '#2563eb' : isInPath ? '#2d5a3d' : node.color;
  const glow = isInPath
    ? `0 0 0 3px ${node.color}33, 0 0 16px ${node.color}55, 0 3px 12px rgba(0,0,0,.2)`
    : isSelected
    ? '0 0 0 3px #2563eb55, 0 3px 12px rgba(0,0,0,.25)'
    : '0 3px 10px rgba(0,0,0,.2)';
  const scale = isInPath ? 'transform:scale(1.12);' : '';
  return `
    <div style="
      width:40px;height:40px;
      background:white;border:2.5px solid ${border};border-radius:50%;
      display:flex;align-items:center;justify-content:center;
      font-size:17px;box-shadow:${glow};
      position:relative;cursor:pointer;${scale}
      transition:box-shadow 0.3s,transform 0.2s;
    ">
      ${getNodeEmoji(node.type)}
      <div style="
        position:absolute;bottom:-18px;left:50%;transform:translateX(-50%);
        font-size:9px;font-weight:800;color:${node.color};white-space:nowrap;
        font-family:monospace;background:rgba(255,255,255,.92);
        padding:1px 5px;border-radius:4px;box-shadow:0 1px 3px rgba(0,0,0,.12);
      ">${node.id}</div>
    </div>
  `;
}

function useLeaflet() {
  const [L, setL] = useState(window.L || null);
  useEffect(() => {
    if (window.L) { setL(window.L); return; }
    const check = setInterval(() => {
      if (window.L) { setL(window.L); clearInterval(check); }
    }, 100);
    return () => clearInterval(check);
  }, []);
  return L;
}

export default function MapCanvas({
  nodes, edges, activeTool, zoom,
  selectedNode, setSelectedNode,
  selectedEdge, setSelectedEdge,
  algoResult, isRunning,
  onMoveNode, onAddNode, onDeleteNode, onDeleteEdge, onAddEdge,
  showToast, showSignals, theme,
  showLayersPanel, setShowLayersPanel,
  onMapRef,
}) {
  const mapContainerRef  = useRef(null);
  const mapRef           = useRef(null);
  const markersRef       = useRef({});
  const polylinesRef     = useRef({});
  const tileLayerRef     = useRef(null);
  const L                = useLeaflet();
  const userMarkerRef    = useRef(null);
  const userCircleRef    = useRef(null);
  const watchIdRef       = useRef(null);
  const [userPos, setUserPos]         = useState(null);
  const [trackingActive, setTracking] = useState(false);

  // Ruler state
  const [rulerPoints, setRulerPoints] = useState([]);
  const [rulerDistance, setRulerDistance] = useState(null);
  const rulerMarkersRef = useRef([]);
  const rulerLineRef    = useRef(null);

  // Current layer
  const [currentLayerId, setCurrentLayerId] = useState(() =>
    localStorage.getItem('darb_maplayer') || 'street'
  );

  const pathEdges = useMemo(() => {
    const s = new Set();
    if (algoResult?.path) {
      for (let i = 0; i < algoResult.path.length - 1; i++) {
        const a = algoResult.path[i], b = algoResult.path[i + 1];
        s.add(a + b); s.add(b + a);
      }
    }
    return s;
  }, [algoResult]);

  // ── Init map ──────────────────────────────────────
  useEffect(() => {
    if (!L || !mapContainerRef.current || mapRef.current) return;

    delete L.Icon.Default.prototype._getIconUrl;
    L.Icon.Default.mergeOptions({
      iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
      iconUrl:       'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
      shadowUrl:     'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
    });

    const map = L.map(mapContainerRef.current, {
      center: CAIRO_CENTER,
      zoom: CAIRO_ZOOM,
      zoomControl: false,
    });

    const defaultLayer = TILE_LAYERS.find(l => l.id === currentLayerId) || TILE_LAYERS[0];
    tileLayerRef.current = L.tileLayer(defaultLayer.url, {
      attribution: defaultLayer.attribution,
      maxZoom: 19,
    }).addTo(map);

    mapRef.current = map;
    onMapRef?.(mapContainerRef);

    return () => {
      map.remove();
      mapRef.current = null;
      markersRef.current = {};
      polylinesRef.current = {};
    };
  }, [L]);

  // ── Change tile layer ─────────────────────────────
  const handleLayerSelect = useCallback((layer) => {
    const map = mapRef.current;
    if (!L || !map) return;
    if (tileLayerRef.current) {
      tileLayerRef.current.remove();
    }
    tileLayerRef.current = L.tileLayer(layer.url, {
      attribution: layer.attribution,
      maxZoom: 19,
    }).addTo(map);
    setCurrentLayerId(layer.id);
    localStorage.setItem('darb_maplayer', layer.id);
    showToast(`🗺 تم التبديل إلى طبقة: ${layer.label}`);
  }, [L, showToast]);

  // ── User Location Tracking ───────────────────────
  const updateUserMarker = useCallback((lat, lng, accuracy) => {
    const map = mapRef.current;
    if (!L || !map) return;

    const pulseHtml = `
      <div style="position:relative;width:20px;height:20px;">
        <div style="
          position:absolute;inset:0;border-radius:50%;
          background:rgba(37,99,235,0.25);
          animation:userPulse 2s ease-out infinite;
        "></div>
        <div style="
          position:absolute;inset:3px;border-radius:50%;
          background:#2563eb;border:2.5px solid white;
          box-shadow:0 2px 8px rgba(37,99,235,0.6);
        "></div>
      </div>
    `;

    const icon = L.divIcon({
      className: '',
      html: pulseHtml,
      iconSize: [20, 20],
      iconAnchor: [10, 10],
    });

    if (userMarkerRef.current) {
      userMarkerRef.current.setLatLng([lat, lng]);
    } else {
      userMarkerRef.current = L.marker([lat, lng], { icon, zIndexOffset: 1000 })
        .addTo(map)
        .bindPopup(`<div style="font-family:Tajawal,sans-serif;direction:rtl;font-size:13px"><strong>📍 موقعك الحالي</strong><br>دقة: ${Math.round(accuracy)} م</div>`);
    }

    if (userCircleRef.current) {
      userCircleRef.current.setLatLng([lat, lng]).setRadius(accuracy);
    } else {
      userCircleRef.current = L.circle([lat, lng], {
        radius: accuracy,
        color: '#2563eb',
        fillColor: '#2563eb',
        fillOpacity: 0.08,
        weight: 1.5,
        dashArray: '4 4',
      }).addTo(map);
    }
  }, [L]);

  const startTracking = useCallback(() => {
    if (!navigator.geolocation) { showToast('❌ المتصفح لا يدعم تحديد الموقع'); return; }
    setTracking(true);
    showToast('📍 جارٍ تحديد موقعك...');

    const success = (pos) => {
      const { latitude: lat, longitude: lng, accuracy } = pos.coords;
      setUserPos({ lat, lng, accuracy });
      updateUserMarker(lat, lng, accuracy);
      mapRef.current?.flyTo([lat, lng], 15, { animate: true, duration: 1.5 });
      showToast(`📍 موقعك: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
    };

    const error = () => {
      showToast('❌ تأكد من السماح للمتصفح بالوصول للموقع');
      setTracking(false);
    };

    navigator.geolocation.getCurrentPosition(success, error, { enableHighAccuracy: true });
    watchIdRef.current = navigator.geolocation.watchPosition(success, error, {
      enableHighAccuracy: true,
      maximumAge: 5000,
    });
  }, [updateUserMarker, showToast]);

  const stopTracking = useCallback(() => {
    if (watchIdRef.current != null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (userMarkerRef.current) { userMarkerRef.current.remove(); userMarkerRef.current = null; }
    if (userCircleRef.current) { userCircleRef.current.remove(); userCircleRef.current = null; }
    setUserPos(null);
    setTracking(false);
    showToast('📍 تم إيقاف تتبع الموقع');
  }, [showToast]);

  // Cleanup watch on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current != null) navigator.geolocation.clearWatch(watchIdRef.current);
    };
  }, []);
  useEffect(() => {
    const map = mapRef.current;
    if (!L || !map) return;
    if (activeTool !== 'ruler') {
      // Clear ruler
      rulerMarkersRef.current.forEach(m => m.remove());
      rulerMarkersRef.current = [];
      if (rulerLineRef.current) { rulerLineRef.current.remove(); rulerLineRef.current = null; }
      setRulerPoints([]);
      setRulerDistance(null);
      return;
    }

    const onClick = (e) => {
      const { lat, lng } = e.latlng;
      const pt = [lat, lng];

      setRulerPoints(prev => {
        const next = [...prev, pt];

        // Add marker
        const icon = L.divIcon({
          className: '',
          html: `<div style="width:12px;height:12px;background:#2563eb;border:2px solid white;border-radius:50%;box-shadow:0 2px 6px rgba(0,0,0,.3)"></div>`,
          iconSize: [12, 12],
          iconAnchor: [6, 6],
        });
        const marker = L.marker(pt, { icon }).addTo(map);
        rulerMarkersRef.current.push(marker);

        // Update line
        if (rulerLineRef.current) rulerLineRef.current.remove();
        if (next.length > 1) {
          rulerLineRef.current = L.polyline(next, {
            color: '#2563eb',
            weight: 2,
            dashArray: '6 4',
            opacity: 0.9,
          }).addTo(map);

          // Calculate total distance
          let total = 0;
          for (let i = 1; i < next.length; i++) {
            total += L.latLng(next[i-1]).distanceTo(L.latLng(next[i]));
          }
          const km = (total / 1000).toFixed(2);
          setRulerDistance(km);
          showToast(`📏 المسافة: ${km} كم`);
        }
        return next;
      });
    };

    map.on('click', onClick);
    return () => map.off('click', onClick);
  }, [L, activeTool, showToast]);

  // ── Sync Markers ──────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!L || !map) return;

    const existing = markersRef.current;
    const nodeIds = new Set(nodes.map(n => n.id));

    Object.keys(existing).forEach(id => {
      if (!nodeIds.has(id)) { existing[id].remove(); delete existing[id]; }
    });

    nodes.forEach(node => {
      const latlng = svgToLatLng(node);
      const isSelected = selectedNode === node.id;
      const isInPath   = algoResult?.path?.includes(node.id);
      const icon = L.divIcon({
        className: '',
        html: makeMarkerHtml(node, isSelected, isInPath),
        iconSize: [40, 40],
        iconAnchor: [20, 20],
        popupAnchor: [0, -25],
      });

      if (existing[node.id]) {
        existing[node.id].setLatLng(latlng);
        existing[node.id].setIcon(icon);
      } else {
        const marker = L.marker(latlng, { icon, draggable: activeTool === 'move' })
          .addTo(map)
          .bindPopup(() => {
            const div = document.createElement('div');
            div.style.cssText = 'font-family:Tajawal,sans-serif;direction:rtl;min-width:160px;font-size:13px;';
            div.innerHTML = `
              <strong style="font-size:15px">${node.label}</strong><br>
              <span style="color:#7a7a72">المعرّف: ${node.id} · ${node.type}</span><br>
              <span>طرق متصلة: ${edges.filter(e => e.from === node.id || e.to === node.id).length}</span><br>
              <button id="del-node-${node.id}" style="margin-top:6px;background:#c0392b;color:white;border:none;
                border-radius:6px;padding:3px 10px;cursor:pointer;font-size:12px;font-family:Tajawal,sans-serif">
                🗑 حذف العقدة
              </button>
            `;
            setTimeout(() => {
              document.getElementById('del-node-' + node.id)
                ?.addEventListener('click', () => { map.closePopup(); onDeleteNode(node.id); });
            }, 10);
            return div;
          });

        marker.on('click', () => {
          if (activeTool === 'ruler') return;
          if (activeTool === 'delete') { onDeleteNode(node.id); return; }
          if (activeTool === 'line') {
            setSelectedNode(prev => {
              if (prev && prev !== node.id) {
                onAddEdge(prev, node.id);
                return null;
              }
              return node.id;
            });
            return;
          }
          setSelectedNode(prev => prev === node.id ? null : node.id);
          setSelectedEdge(null);
        });

        marker.on('dragend', (e) => {
          const ll = e.target.getLatLng();
          const x = Math.round(((ll.lng - 31.21) / 0.12) * 900);
          const y = Math.round(((30.0544 - ll.lat) / 0.10) * 600);
          onMoveNode(node.id, x, y);
        });

        existing[node.id] = marker;
      }

      if (existing[node.id]?.dragging) {
        activeTool === 'move'
          ? existing[node.id].dragging.enable()
          : existing[node.id].dragging.disable();
      }
    });
  }, [L, nodes, selectedNode, algoResult, activeTool, edges, setSelectedNode, setSelectedEdge, onDeleteNode, onMoveNode, onAddEdge]);

  // ── Sync Polylines ────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!L || !map) return;

    const existing = polylinesRef.current;
    const edgeIds = new Set(edges.map(e => e.id));

    Object.keys(existing).forEach(id => {
      if (!edgeIds.has(id)) { existing[id].remove(); delete existing[id]; }
    });

    edges.forEach(edge => {
      const from = nodes.find(n => n.id === edge.from);
      const to   = nodes.find(n => n.id === edge.to);
      if (!from || !to) return;

      const isPath     = pathEdges.has(edge.id);
      const isSelected = selectedEdge === edge.id;
      const color = isPath ? '#2d5a3d' : isSelected ? '#2563eb' : CONGESTION_COLORS[edge.congestion] || '#888';
      const weight = isPath ? 7 : isSelected ? 5 : 4;
      // Flowing animation on path edges via CSS class
      const dashArray = isPath ? '14 7' : isSelected ? '6 3' : null;

      const positions = [svgToLatLng(from), svgToLatLng(to)];

      if (existing[edge.id]) {
        existing[edge.id].setLatLngs(positions);
        existing[edge.id].setStyle({ color, weight, dashArray });
        // Add flow class to path edges
        const el = existing[edge.id].getElement();
        if (el) {
          if (isPath) el.classList.add('flow-path');
          else el.classList.remove('flow-path');
        }
      } else {
        const poly = L.polyline(positions, {
          color, weight, opacity: isPath ? 1 : 0.85, dashArray,
          className: isPath ? 'flow-path' : '',
        }).addTo(map).bindPopup(() => {
          const div = document.createElement('div');
          div.style.cssText = 'font-family:Tajawal,sans-serif;direction:rtl;font-size:13px;';
          const cLabel = edge.congestion === 'high' ? '🔴 مرتفعة' : edge.congestion === 'medium' ? '🟡 متوسطة' : '🟢 منخفضة';
          div.innerHTML = `
            <strong>${from.label} ↔ ${to.label}</strong><br>
            المسافة: <strong>${edge.weight.toFixed(1)} كم</strong><br>
            الكثافة: ${cLabel}<br>
            <button id="del-edge-${edge.id}" style="margin-top:6px;background:#c0392b;color:white;border:none;
              border-radius:6px;padding:3px 10px;cursor:pointer;font-size:12px;font-family:Tajawal,sans-serif">
              🗑 حذف الطريق
            </button>
          `;
          setTimeout(() => {
            document.getElementById('del-edge-' + edge.id)
              ?.addEventListener('click', () => { map.closePopup(); onDeleteEdge(edge.id); });
          }, 10);
          return div;
        });

        poly.on('click', () => {
          if (activeTool === 'ruler') return;
          if (activeTool === 'delete') { onDeleteEdge(edge.id); return; }
          setSelectedEdge(prev => prev === edge.id ? null : edge.id);
          setSelectedNode(null);
        });

        existing[edge.id] = poly;
      }
    });
  }, [L, edges, nodes, pathEdges, selectedEdge, activeTool, setSelectedEdge, setSelectedNode, onDeleteEdge]);

  // ── Drop from sidebar ─────────────────────────────
  const handleDrop = useCallback((e) => {
    e.preventDefault();
    const typeData = e.dataTransfer.getData('nodeType');
    if (!typeData) return;
    const nodeType = JSON.parse(typeData);
    const rect = mapContainerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    // Convert pixel to latlng using Leaflet
    const map = mapRef.current;
    if (map) {
      const latlng = map.containerPointToLatLng([x, y]);
      onAddNode(nodeType, x, y, latlng.lat, latlng.lng);
    } else {
      onAddNode(nodeType, x, y);
    }
  }, [onAddNode]);

  // ── Click on map ──────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!L || !map) return;
    const handleClick = (e) => {
      if (activeTool === 'node') {
        const rect = mapContainerRef.current.getBoundingClientRect();
        const x = e.originalEvent.clientX - rect.left;
        const y = e.originalEvent.clientY - rect.top;
        const { lat, lng } = e.latlng;
        onAddNode(NODE_TYPES[0], x, y, lat, lng);
      }
    };
    map.on('click', handleClick);
    return () => map.off('click', handleClick);
  }, [L, activeTool, onAddNode]);

  const currentLayer = TILE_LAYERS.find(l => l.id === currentLayerId);

  return (
    <div
      className={styles.mapArea}
      onDrop={handleDrop}
      onDragOver={e => e.preventDefault()}
    >
      <div ref={mapContainerRef} className={styles.leafletMap} />

      {/* AI Banner */}
      <div className={`${styles.aiBanner} ${isRunning ? styles.aiBannerRunning : ''}`}>
        <span className={styles.pulseDot}/>
        {isRunning
          ? '⏳ جارٍ حساب أفضل مسار...'
          : '🤖 دَرْب AI يحلّل حركة المرور في الوقت الفعلي'}
      </div>

      {/* Legend */}
      <div className={styles.legend}>
        <div className={styles.legendTitle}>مفتاح الخريطة</div>
        {[
          { color: '#2d6a4f', label: 'سالك' },
          { color: '#c87f0a', label: 'معتدل' },
          { color: '#c0392b', label: 'مزدحم' },
        ].map(l => (
          <div key={l.label} className={styles.legendRow}>
            <div className={styles.legLine} style={{ background: l.color }}/>{l.label}
          </div>
        ))}
        <div className={styles.legendRow}><div className={styles.legFlow}/>أفضل مسار</div>
      </div>

      {/* Map Controls */}
      <div className={styles.mapCtrls}>
        <button className={styles.ctrlBtn} title="تكبير" aria-label="تكبير"
          onClick={() => mapRef.current?.zoomIn()}>+</button>
        <button className={styles.ctrlBtn} title="تصغير" aria-label="تصغير"
          onClick={() => mapRef.current?.zoomOut()}>−</button>
        <button className={styles.ctrlBtn} title="إعادة الضبط" aria-label="إعادة الضبط"
          onClick={() => mapRef.current?.setView(CAIRO_CENTER, CAIRO_ZOOM)}>⟳</button>
        <button className={`${styles.ctrlBtn} ${trackingActive ? styles.ctrlBtnActive : ''}`} title="موقعي" aria-label="موقعي" onClick={() => {
          trackingActive ? stopTracking() : startTracking();
        }}>📍</button>
        <button
          className={`${styles.ctrlBtn} ${showLayersPanel ? styles.ctrlBtnActive : ''}`}
          title="طبقات الخريطة"
          aria-label="طبقات الخريطة"
          onClick={() => setShowLayersPanel?.(p => !p)}
        >
          {currentLayer?.icon || '🗺'}
        </button>
      </div>

      {/* Layers Panel */}
      {showLayersPanel && (
        <MapLayersPanel
          currentLayer={currentLayerId}
          onSelect={handleLayerSelect}
          onClose={() => setShowLayersPanel?.(false)}
        />
      )}

      {/* Ruler info */}
      {activeTool === 'ruler' && (
        <div className={styles.rulerInfo}>
          <span>📏 أداة القياس</span>
          {rulerDistance && <span className={styles.rulerDist}>{rulerDistance} كم</span>}
          <span className={styles.rulerHint}>
            {rulerPoints.length === 0 ? 'انقر لبدء القياس' : `${rulerPoints.length} نقطة · انقر لإضافة المزيد`}
          </span>
          {rulerPoints.length > 0 && (
            <button className={styles.rulerClear} onClick={() => {
              rulerMarkersRef.current.forEach(m => m.remove());
              rulerMarkersRef.current = [];
              if (rulerLineRef.current) { rulerLineRef.current.remove(); rulerLineRef.current = null; }
              setRulerPoints([]);
              setRulerDistance(null);
            }}>✕ مسح</button>
          )}
        </div>
      )}

      {/* User Location Panel */}
      {userPos && (
        <div className={styles.userLocPanel}>
          <div className={styles.userLocTitle}>📍 موقعك الحالي</div>
          <div className={styles.userLocRow}>
            <span>خط العرض</span>
            <span className={styles.userLocVal}>{userPos.lat.toFixed(5)}°</span>
          </div>
          <div className={styles.userLocRow}>
            <span>خط الطول</span>
            <span className={styles.userLocVal}>{userPos.lng.toFixed(5)}°</span>
          </div>
          <div className={styles.userLocRow}>
            <span>الدقة</span>
            <span className={styles.userLocVal}>±{Math.round(userPos.accuracy)} م</span>
          </div>
        </div>
      )}

      {/* Tool indicator */}
      <div className={styles.toolIndicator}>
        {activeTool === 'move'   && '🖱 وضع التحريك — اسحب العلامات لتحريكها'}
        {activeTool === 'delete' && '🗑 وضع الحذف — انقر على عنصر لحذفه'}
        {activeTool === 'line'   && '🔗 رسم طريق — انقر على عقدتين لربطهما'}
        {activeTool === 'node'   && '📍 انقر في الخريطة لإضافة عقدة'}
        {activeTool === 'signal' && '🚦 انقر لإضافة إشارة مرورية'}
        {activeTool === 'hazard' && '⚠️ انقر لتحديد منطقة حادث'}
        {activeTool === 'block'  && '🚧 انقر لإغلاق طريق'}
        {activeTool === 'ruler'  && '📏 أداة القياس — انقر لتحديد نقاط القياس'}
      </div>
    </div>
  );
}
