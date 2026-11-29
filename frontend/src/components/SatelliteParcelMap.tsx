import { useEffect, useRef, useState } from 'react'
import * as L from 'leaflet'
import type { ParcelRecord } from '@/production/api'
import { interiorLabelPoint, polygonParts, ringArea, type MapPoint } from '@/production/mapLabels'
import 'leaflet/dist/leaflet.css'
import './SatelliteParcelMap.css'

interface Props {
  parcels: ParcelRecord[]
  selectedId: number | null
  onSelect?: (id: number) => void
  unrendered?: boolean
}

export function SatelliteParcelMap({ parcels, selectedId, onSelect, unrendered }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const selectedRef = useRef(selectedId)
  const onSelectRef = useRef(onSelect)
  const stylesRef = useRef<() => void>(() => {})
  const [imageryFailed, setImageryFailed] = useState(false)
  const [geometryFailed, setGeometryFailed] = useState(false)
  const [localImagery, setLocalImagery] = useState(false)
  selectedRef.current = selectedId
  onSelectRef.current = onSelect

  useEffect(() => {
    if (!host.current || unrendered) return
    const map = L.map(host.current, { maxZoom: 20, minZoom: 2, zoomSnap: 0, preferCanvas: false, maxBoundsViscosity: 1 })
    mapRef.current = map
    setImageryFailed(false)
    setGeometryFailed(false)
    setLocalImagery(false)
    let disposed = false
    let cachedBounds: L.LatLngBounds | undefined
    let onlineLayer: L.TileLayer | undefined
    const abort = new AbortController()
    const addOnlineImagery = () => {
      if (disposed || onlineLayer) return
      onlineLayer = L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        attribution: 'Esri World Imagery and contributors', maxNativeZoom: 18, maxZoom: 20,
      })
      let loaded = 0
      let failed = 0
      onlineLayer.on('loading', () => { loaded = 0; failed = 0 })
      onlineLayer.on('tileload', () => { loaded++; setImageryFailed(false) })
      onlineLayer.on('tileerror', () => { failed++ })
      // One failed tile should not leave a permanent warning after recovery.
      onlineLayer.on('load', () => setImageryFailed(loaded === 0 && failed > 0))
      onlineLayer.addTo(map)
    }
    const constrainCachedView = () => {
      if (!cachedBounds) return
      const coverZoom = map.getBoundsZoom(cachedBounds, true) + 0.001
      map.setMinZoom(coverZoom)
      map.setMaxBounds(cachedBounds)
      if (map.getZoom() < coverZoom) map.setZoom(coverZoom, { animate: false })
      map.panInsideBounds(cachedBounds, { animate: false })
    }
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map)
    const outlines: { id: number; layer: L.Polygon }[] = []
    const labels: { id: number; text: string; anchor: L.LatLng }[] = []
    const bounds = L.latLngBounds([])
    parcels.forEach((parcel, index) => {
      const parts = polygonParts(parcel.geometry).filter(polygon => polygon[0]?.length >= 3)
      if (!parts.length) return
      const coordinates = parts.flat(2)
      if (!coordinates.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 85)) return
      const layer = L.polygon(parts.map(polygon => polygon.map(ring => ring.map(([x, y]) => L.latLng(y, x)))), {
        color: '#ff2020', weight: 2.5, fillOpacity: 0, bubblingMouseEvents: false,
      }).addTo(map)
      const title = document.createElement('span')
      title.textContent = `小班 ${parcel.id} · ${parcel.areaMu || '—'} 亩`
      layer.bindTooltip(title).on('click', () => onSelectRef.current?.(index + 1))
      outlines.push({ id: index + 1, layer })
      bounds.extend(layer.getBounds())
      const largest = [...parts].sort((a, b) => ringArea(b[0]) - ringArea(a[0]))[0]
      const projected = largest.map(ring => ring.map(([x, y]) => {
        const p = L.CRS.EPSG3857.project(L.latLng(y, x))
        return [p.x, p.y] as MapPoint
      }))
      const anchor = interiorLabelPoint(projected)
      labels.push({ id: index + 1, text: parcel.id, anchor: L.CRS.EPSG3857.unproject(L.point(anchor)) })
    })
    if (!bounds.isValid()) {
      setGeometryFailed(true)
      map.setView([28.7, 115.8], 8)
    } else map.fitBounds(bounds, { padding: [65, 65], maxZoom: 17 })
    // Only use georeferenced cached imagery that contains this project's geometry.
    // Satellite imagery and DEM elevation are independent data sources.
    if (bounds.isValid()) void fetch('/forest-quality/map-base/portal-satellite.json', { signal: abort.signal })
      .then(async response => {
        if (!response.ok) throw new Error('No cached imagery manifest')
        const manifest = await response.json() as { image: string; bbox3857: number[] }
        if (disposed) return
        const extent = manifest.bbox3857
        if (extent?.length !== 4 || !extent.every(Number.isFinite) || extent[0] >= extent[2] || extent[1] >= extent[3]
          || !/^[a-zA-Z0-9_-]+\.(jpg|png)$/i.test(manifest.image)) throw new Error('Invalid imagery manifest')
        const localBounds = L.latLngBounds(
          L.CRS.EPSG3857.unproject(L.point(extent[0], extent[1])),
          L.CRS.EPSG3857.unproject(L.point(extent[2], extent[3])),
        )
        if (!localBounds.contains(bounds)) { addOnlineImagery(); return }
        const overlay = L.imageOverlay('/forest-quality/map-base/' + manifest.image, localBounds, {
          attribution: 'Esri World Imagery and contributors', interactive: false,
        })
        overlay.once('load', () => {
          if (disposed) return
          cachedBounds = localBounds
          setLocalImagery(true)
          setImageryFailed(false)
          constrainCachedView()
        })
        overlay.once('error', () => {
          if (disposed) return
          map.removeLayer(overlay)
          addOnlineImagery()
        })
        overlay.addTo(map)
      }).catch(() => { if (!disposed) addOnlineImagery() })
    else addOnlineImagery()
    const labelLayer = L.layerGroup().addTo(map)
    const drawLabels = () => {
      labelLayer.clearLayers()
      const occupied: number[][] = []
      for (const label of labels) {
        const p = map.latLngToLayerPoint(label.anchor)
        const width = Math.max(44, label.text.length * 8 + 14), height = 26
        let chosen = p
        let found = false
        for (let distance = 0; distance <= 400 && !found; distance += 30) {
          for (const [dx, dy] of distance ? [[0, -distance], [0, distance], [-distance, 0], [distance, 0], [-distance, -distance], [distance, distance]] : [[0, 0]]) {
            const box = [p.x + dx - width / 2, p.y + dy - height / 2, p.x + dx + width / 2, p.y + dy + height / 2]
            if (occupied.some(b => box[0] < b[2] + 4 && box[2] > b[0] - 4 && box[1] < b[3] + 4 && box[3] > b[1] - 4)) continue
            chosen = L.point(p.x + dx, p.y + dy)
            occupied.push(box)
            found = true
            break
          }
        }
        const location = map.layerPointToLatLng(chosen)
        if (!chosen.equals(p)) {
          L.polyline([label.anchor, location], { color: '#ff2020', weight: 1.5, interactive: false }).addTo(labelLayer)
          L.circleMarker(label.anchor, { radius: 2.5, color: '#ff2020', fillOpacity: 1, interactive: false }).addTo(labelLayer)
        }
        const element = document.createElement('div')
        element.className = `satellite-parcel-label${label.id === selectedRef.current ? ' is-selected' : ''}`
        element.textContent = label.text
        element.title = `小班 ${label.text}`
        L.marker(location, { icon: L.divIcon({ html: element, className: 'satellite-parcel-marker', iconSize: [width, height], iconAnchor: [width / 2, height / 2] }), keyboard: true, title: `小班 ${label.text}`, zIndexOffset: 500 })
          .on('click', () => onSelectRef.current?.(label.id)).addTo(labelLayer)
      }
    }
    const update = () => {
      outlines.forEach(({ id, layer }) => layer.setStyle({ weight: selectedRef.current === id ? 4 : 2.5, fillOpacity: selectedRef.current === id ? 0.12 : 0, color: '#ff2020' }))
      drawLabels()
    }
    stylesRef.current = update
    map.on('zoomend', drawLabels)
    update()
    const resize = new ResizeObserver(() => {
      map.invalidateSize({ pan: false })
      constrainCachedView()
    })
    resize.observe(host.current)
    return () => { disposed = true; abort.abort(); resize.disconnect(); map.remove(); mapRef.current = null; stylesRef.current = () => {} }
  }, [parcels, unrendered])

  useEffect(() => { stylesRef.current() }, [selectedId])

  return <div className="satellite-parcel-map">
    <div ref={host} className="satellite-parcel-map__canvas" />
    {unrendered && <div className="satellite-parcel-map__notice">上传小班矢量后显示真实卫星地图与小班边界。</div>}
    {(imageryFailed || geometryFailed) && <div className="satellite-parcel-map__notice">{geometryFailed ? '当前文件缺少有效经纬度边界，请检查矢量坐标系。' : '在线卫星影像暂不可用，请检查网络连接。小班边界仍可查看；此状态与 DEM 地形分析无关。'}</div>}
    {!unrendered && <div className="satellite-parcel-map__caption">{localImagery ? '本地缓存卫星影像 · ' : ''}红线：小班边界 · 编号：原始小班号 · 影像日期未核验</div>}
  </div>
}
