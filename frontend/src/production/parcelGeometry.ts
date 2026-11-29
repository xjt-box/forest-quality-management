import type { ParcelRecord } from './api'
import type { TerrainParcel } from '@/terrain/terrainData'

type Point = [number, number]

function coordinatePairs(value: unknown): Point[] {
  if (!Array.isArray(value)) return []
  if (value.length >= 2 && value.every((item) => typeof item === 'number')) return [[Number(value[0]), Number(value[1])]]
  return value.flatMap((item) => coordinatePairs(item))
}

function firstRing(geometry: unknown): Point[] {
  if (!geometry || typeof geometry !== 'object') return []
  const typed = geometry as { type?: string; coordinates?: unknown }
  if (typed.type === 'Polygon' && Array.isArray(typed.coordinates)) return coordinatePairs(typed.coordinates[0])
  if (typed.type === 'MultiPolygon' && Array.isArray(typed.coordinates)) return coordinatePairs(typed.coordinates[0]?.[0])
  return []
}

export function parcelGeometryToTerrain(parcels: ParcelRecord[]): TerrainParcel[] {
  const rings = parcels.map((parcel) => firstRing(parcel.geometry))
  const all = rings.flat()
  if (all.length < 3) return []
  const meanLatitude = all.reduce((sum, [, y]) => sum + y, 0) / all.length
  const longitudeScale = all.every(([x, y]) => Math.abs(x) <= 180 && Math.abs(y) <= 90)
    ? Math.cos(meanLatitude * Math.PI / 180)
    : 1
  const minX = Math.min(...all.map(([x]) => x * longitudeScale))
  const maxX = Math.max(...all.map(([x]) => x * longitudeScale))
  const minY = Math.min(...all.map(([, y]) => y))
  const maxY = Math.max(...all.map(([, y]) => y))
  const span = Math.max(maxX - minX, maxY - minY, 0.000001)
  const centerX = (minX + maxX) / 2
  const centerY = (minY + maxY) / 2
  const fit = 0.82
  return parcels.flatMap((parcel, index) => {
    const ring = rings[index]
    if (ring.length < 3) return []
    const polygon = ring.map(([x, y]) => [
      0.5 + (x * longitudeScale - centerX) / span * fit,
      0.5 - (y - centerY) / span * fit,
    ] as [number, number])
    const area = parcel.area || '—'
    return [{
      id: index + 1,
      plotId: parcel.id,
      name: parcel.name,
      polygon,
      area: Number(area) || 0,
      canopy: parcel.closure || '—',
      dbh: '—',
      comp: parcel.speciesComposition || parcel.dominantSpecies || '—',
      intensity: '待设计决策',
      budget: 0,
    }]
  })
}
