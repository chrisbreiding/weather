import cs from 'classnames'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import React, { useEffect, useRef, useState } from 'react'
import { FontAwesomeIcon as Icon } from '@fortawesome/react-fontawesome'
import { faXmark } from '@fortawesome/free-solid-svg-icons'

import { getWeatherMapLegend, getWeatherMapTileUrl } from '../lib/api'
import type { Location } from '../lib/location-store'
import { fetch as fetchPersisted, save as savePersisted } from '../lib/persistence'

const BASEMAP_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/{style}/MapServer/tile/{z}/{y}/{x}'
const BASEMAP_ATTRIBUTION = 'Tiles &copy; <a href="https://www.esri.com/">Esri</a> | Weather &copy; <a href="https://www.visualcrossing.com/">Visual Crossing</a>'

export type WeatherLayerId = 'precip' | 'temp' | 'wind'

interface WeatherLayer {
  id: WeatherLayerId
  element: string
  label: string
  opacity: number
  // the legend for some elements comes back as multiple groups of bins
  legendGroupLabels?: string[]
}

const weatherLayers: WeatherLayer[] = [
  { id: 'precip', element: 'precipcomposite', label: 'Precip', opacity: 0.8, legendGroupLabels: ['Rain', 'Snow', 'Mix'] },
  { id: 'temp', element: 'temp', label: 'Temp', opacity: 0.6 },
  { id: 'wind', element: 'wind', label: 'Wind', opacity: 0.6 },
]

function getWeatherLayer (id?: WeatherLayerId) {
  return weatherLayers.find((layer) => layer.id === id) || weatherLayers[0]
}

interface LegendBin {
  min: number
  max: number
  color: string
  label: string
}

const legendCache: Record<string, Promise<LegendBin[][]>> = {}

function getLegend (element: string) {
  if (!legendCache[element]) {
    legendCache[element] = getWeatherMapLegend<LegendBin[] | LegendBin[][]>(element)
    .then((bins) => {
      // normalize to groups of bins
      return Array.isArray(bins[0]) ? bins as LegendBin[][] : [bins as LegendBin[]]
    })
    .catch((error) => {
      delete legendCache[element]
      throw error
    })
  }

  return legendCache[element]
}

const Legend = ({ layer }: { layer: WeatherLayer }) => {
  const [groups, setGroups] = useState<LegendBin[][]>([])

  useEffect(() => {
    let isCurrent = true

    setGroups([])
    getLegend(layer.element)
    .then((legendGroups) => {
      if (isCurrent) setGroups(legendGroups)
    })
    .catch((error: any) => {
      console.error('Getting map legend failed:', error.stack) // eslint-disable-line no-console
    })

    return () => {
      isCurrent = false
    }
  }, [layer.element])

  if (!groups.length) return null

  return (
    <div className='radar-legend'>
      {groups.map((bins, index) => (
        <div key={index} className='radar-legend-group'>
          {layer.legendGroupLabels?.[index] && (
            <span className='radar-legend-group-label'>{layer.legendGroupLabels[index]}</span>
          )}
          <div className='radar-legend-scale'>
            <div className='radar-legend-bins'>
              {bins.map((bin) => (
                <span key={bin.label} style={{ background: bin.color }} title={bin.label} />
              ))}
            </div>
            <div className='radar-legend-range'>
              <span>{bins[0].label.split('–')[0]}</span>
              <span>{bins[bins.length - 1].label.split('–').pop()}</span>
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

interface RadarMapProps {
  controls: boolean
  layer: WeatherLayer
  location: Location
  updatedTimestamp: number
  zoom: number
}

const RadarMap = ({ controls, layer, location, updatedTimestamp, zoom }: RadarMapProps) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map>()
  const markerRef = useRef<L.CircleMarker>()
  const weatherLayerRef = useRef<L.TileLayer>()

  useEffect(() => {
    const container = containerRef.current!
    const map = L.map(container, {
      attributionControl: controls,
      boxZoom: controls,
      doubleClickZoom: controls,
      dragging: controls,
      keyboard: controls,
      maxZoom: 14,
      minZoom: 3,
      scrollWheelZoom: controls,
      touchZoom: controls,
      zoomControl: controls,
    })

    // keep place labels above the weather layer so they're readable over
    // the more opaque layers like temp and wind
    map.createPane('labels')
    map.getPane('labels')!.style.zIndex = '450'
    map.getPane('labels')!.style.pointerEvents = 'none'

    L.tileLayer(BASEMAP_URL, {
      attribution: BASEMAP_ATTRIBUTION,
      maxNativeZoom: 16,
      style: 'World_Light_Gray_Base',
    } as L.TileLayerOptions).addTo(map)
    L.tileLayer(BASEMAP_URL, {
      maxNativeZoom: 16,
      pane: 'labels',
      style: 'World_Light_Gray_Reference',
    } as L.TileLayerOptions).addTo(map)

    markerRef.current = L.circleMarker([location.lat, location.lng], {
      color: '#fff',
      fillColor: '#3b6ea7',
      fillOpacity: 1,
      pane: 'labels',
      radius: 6,
      weight: 2,
    }).addTo(map)

    map.setView([location.lat, location.lng], zoom)
    mapRef.current = map

    // the full-screen map is rendered hidden, so leaflet needs to recalculate
    // its size once it's shown
    const resizeObserver = new ResizeObserver(() => map.invalidateSize())

    resizeObserver.observe(container)

    return () => {
      resizeObserver.disconnect()
      map.remove()
      mapRef.current = undefined
    }
  }, [])

  useEffect(() => {
    mapRef.current!.setView([location.lat, location.lng], zoom)
    markerRef.current!.setLatLng([location.lat, location.lng])
  }, [location.lat, location.lng, zoom])

  useEffect(() => {
    const weatherLayer = L.tileLayer(getWeatherMapTileUrl(layer.element, updatedTimestamp), {
      maxNativeZoom: 12,
      opacity: layer.opacity,
    }).addTo(mapRef.current!)

    weatherLayerRef.current?.remove()
    weatherLayerRef.current = weatherLayer
  }, [layer, updatedTimestamp])

  return <div className='radar-map' ref={containerRef} />
}

interface RadarProps {
  controls?: boolean
  location?: Location
  onClose?: () => void
  onOpen?: () => void
  updatedTimestamp?: number
  zoom?: number
}

export const Radar = ({ location, onOpen, onClose, updatedTimestamp = 0, controls = false, zoom = 7 }: RadarProps) => {
  // only the full-screen map lets the layer be changed; the preview is always precip
  const [layerId, setLayerId] = useState<WeatherLayerId | undefined>(() => {
    return controls ? fetchPersisted('radarLayer') : undefined
  })
  const layer = getWeatherLayer(layerId)

  const selectLayer = (id: WeatherLayerId) => () => {
    setLayerId(id)
    savePersisted('radarLayer', id)
  }

  if (!location) {
    return (
      <div className='radar empty'>
        <div className='radar-container' />
        <div className='radar-cover' />
      </div>
    )
  }

  return (
    <div className={cs('radar', { 'with-controls': controls })}>
      <div className='radar-container'>
        <RadarMap
          controls={controls}
          layer={layer}
          location={location}
          updatedTimestamp={updatedTimestamp}
          zoom={zoom}
        />
      </div>
      {onOpen && <div className='radar-cover' onClick={onOpen} />}
      {onClose && (
        <button className='radar-close' onClick={onClose}>
          <Icon className='icon' icon={faXmark} />
        </button>
      )}
      {controls && (
        <div className='radar-controls'>
          <Legend layer={layer} />
          <div className='radar-layers'>
            {weatherLayers.map(({ id, label }) => (
              <button
                key={id}
                className={cs({ 'is-selected': id === layer.id })}
                onClick={selectLayer(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
