'use client'

import { useEffect, useRef } from 'react'
import L from 'leaflet'
import type { Map as LeafletMap } from 'leaflet'
import type { OptimizedRoute, RouteStop } from '@/lib/services/routeService'

interface DeliveryMapProps {
    stops: RouteStop[]
    route: OptimizedRoute | null
    completedStops: Set<number | string>
    riderLocation?: { lat: number; lng: number } | null
    onStopClick: (stop: RouteStop) => void
}

export default function DeliveryMap({
    stops,
    route,
    completedStops,
    riderLocation,
    onStopClick,
}: DeliveryMapProps) {
    const mapRef = useRef<LeafletMap | null>(null)
    const containerRef = useRef<HTMLDivElement>(null)
    const hasFitBoundsRef = useRef(false)

    useEffect(() => {
        if (!containerRef.current || mapRef.current) return

        delete (L.Icon.Default.prototype as any)._getIconUrl
        L.Icon.Default.mergeOptions({
            iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
            iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
            shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
        })

        const defaultCenter: [number, number] = [33.5362, 73.0931]
        const firstStop = stops.find(s => s.lat && s.lng)
        const center: [number, number] = firstStop
            ? [firstStop.lat, firstStop.lng]
            : defaultCenter

        const map = L.map(containerRef.current!, {
            center,
            zoom: 13,
            zoomControl: true,
        })

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
            maxZoom: 19,
        }).addTo(map)

        mapRef.current = map

        return () => {
            if (mapRef.current) {
                mapRef.current.remove()
                mapRef.current = null
            }
        }
    }, []) // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        const map = mapRef.current
        if (!map) return

        const overlays: L.Layer[] = []

        if (route && route.routeGeometry.length > 1) {
            const isFallback = route.fallback
            const polyline = L.polyline(route.routeGeometry, {
                color: isFallback ? '#f59e0b' : '#2563eb', // Amber for estimated, Blue for live ORS
                weight: 4,
                opacity: 0.85,
                dashArray: isFallback ? '8, 8' : undefined, // Dashed line for estimated fallback
            }).addTo(map)
            overlays.push(polyline)
        }

        stops.forEach((stop, idx) => {
            if (stop.hasCoords === false || !stop.lat || !stop.lng) return

            const isDone = completedStops.has(stop.id)
            const isDepot = stop.type === 'depot'

            const markerColor = isDepot ? '#7c3aed' : isDone ? '#16a34a' : '#2563eb'
            const labelColor = isDepot ? 'D' : (idx).toString()

            const icon = L.divIcon({
                className: '',
                html: `
                    <div style="
                        background:${markerColor};
                        color:white;
                        width:32px;height:32px;
                        border-radius:50% 50% 50% 0;
                        transform:rotate(-45deg);
                        border:2px solid white;
                        box-shadow:0 2px 6px rgba(0,0,0,0.35);
                        display:flex;align-items:center;justify-content:center;
                    ">
                        <span style="transform:rotate(45deg);font-size:11px;font-weight:700;">${labelColor}</span>
                    </div>
                `,
                iconSize: [32, 32],
                iconAnchor: [16, 32],
                popupAnchor: [0, -36],
            })

            const mapsUrl = !isDepot
                ? `https://www.google.com/maps/dir/?api=1&destination=${stop.lat},${stop.lng}`
                : null

            const marker = L.marker([stop.lat, stop.lng], { icon })
                .addTo(map)
                .bindPopup(`
                    <div style="min-width:180px">
                        <strong style="font-size:13px">${stop.name}</strong><br/>
                        ${stop.address ? `<span style="color:#555;font-size:11px">${stop.address}</span><br/>` : ''}
                        ${stop.phone ? `<span style="font-size:11px">📞 ${stop.phone}</span><br/>` : ''}
                        <span style="
                            display:inline-block;margin-top:4px;padding:2px 8px;
                            border-radius:99px;font-size:10px;font-weight:600;
                            background:${isDone ? '#dcfce7' : '#eff6ff'};
                            color:${isDone ? '#15803d' : '#1d4ed8'};
                        ">${isDone ? '✓ Delivered' : isDepot ? 'Depot' : 'Pending'}</span>
                        ${mapsUrl ? `<br/><a href="${mapsUrl}" target="_blank" rel="noopener noreferrer" style="
                            display:inline-flex;align-items:center;gap:4px;margin-top:6px;
                            padding:5px 12px;border-radius:6px;font-size:11px;font-weight:600;
                            background:#4285F4;color:white;text-decoration:none;
                        ">🗺️ Navigate with Google Maps</a>` : ''}
                    </div>
                `)

            marker.on('click', () => {
                if (!isDepot) onStopClick(stop)
            })
            overlays.push(marker)
        })

        // Render Rider's Live GPS Marker + live line to next pending stop
        if (riderLocation) {
            const riderIcon = L.divIcon({
                className: '',
                html: `
                    <div style="position:relative;width:24px;height:24px;display:flex;align-items:center;justify-content:center;">
                        <span style="position:absolute;width:24px;height:24px;border-radius:9999px;background:rgba(14,165,233,0.35);"></span>
                        <span style="width:14px;height:14px;border-radius:9999px;background:#0284c7;border:2.5px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.4);"></span>
                    </div>
                `,
                iconSize: [24, 24],
                iconAnchor: [12, 12],
            })

            const riderMarker = L.marker([riderLocation.lat, riderLocation.lng], { icon: riderIcon })
                .addTo(map)
                .bindPopup('<strong>Your Live Location</strong>')
            overlays.push(riderMarker)

            const nextPending = stops.find((s) => s.type === 'customer' && !completedStops.has(s.id) && s.hasCoords !== false && s.lat && s.lng)
            if (nextPending) {
                const liveGuide = L.polyline(
                    [
                        [riderLocation.lat, riderLocation.lng],
                        [nextPending.lat, nextPending.lng],
                    ],
                    {
                        color: '#0284c7',
                        weight: 3,
                        opacity: 0.75,
                        dashArray: '5, 8',
                    }
                ).addTo(map)
                overlays.push(liveGuide)
            }
        }

        const validStops = stops.filter(s => s.hasCoords !== false && s.lat && s.lng)
        if (validStops.length > 1 && !hasFitBoundsRef.current) {
            const bounds = L.latLngBounds(validStops.map(s => [s.lat, s.lng] as [number, number]))
            map.fitBounds(bounds, { padding: [40, 40] })
            hasFitBoundsRef.current = true
        }

        return () => {
            overlays.forEach(layer => layer.remove())
        }
    }, [stops, route, completedStops, riderLocation, onStopClick])

    useEffect(() => {
        hasFitBoundsRef.current = false
    }, [stops])

    const nextPendingStop = stops.find((s) => s.type === 'customer' && !completedStops.has(s.id) && s.hasCoords !== false)
    const nextLeg = route?.legs?.find((l) => l.to === nextPendingStop?.name)
    const firstInstruction = nextLeg?.steps?.[0]

    return (
        <div className="relative w-full rounded-xl overflow-hidden border border-gray-200">
            {/* Admin Routing Indicator Safeguard */}
            <div className="absolute top-3 right-3 z-[1000] bg-white/95 backdrop-blur-sm border px-3 py-1.5 rounded-lg shadow-md flex items-center gap-2 text-xs font-semibold">
                {route?.fallback ? (
                    <>
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse" />
                        <span className="text-amber-800">Routing: Estimated (Haversine Fallback)</span>
                    </>
                ) : (
                    <>
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                        <span className="text-emerald-800">Routing: Live (OpenRouteService)</span>
                    </>
                )}
            </div>

            {/* Live Next-Stop Directions HUD */}
            {nextPendingStop && (
                <div className="absolute bottom-3 left-3 right-3 z-[1000] bg-white/95 backdrop-blur-sm border border-blue-200 rounded-xl shadow-lg px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        <div className="flex items-center gap-2 text-[11px] font-semibold text-blue-700 uppercase tracking-wide">
                            <span>Next Stop: {nextPendingStop.name}</span>
                            {nextLeg && (
                                <span className="text-gray-500 font-normal">
                                    • {nextLeg.distanceKm} km (~{nextLeg.durationMin} min)
                                </span>
                            )}
                        </div>
                        <p className="text-xs font-medium text-gray-800 truncate mt-0.5">
                            {firstInstruction?.instruction || nextPendingStop.address || 'Follow highlighted route'}
                        </p>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                        {riderLocation && mapRef.current && (
                            <button
                                type="button"
                                onClick={() => mapRef.current?.setView([riderLocation.lat, riderLocation.lng], 15)}
                                className="px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 text-sky-700 text-xs font-semibold hover:bg-sky-100"
                            >
                                Center GPS
                            </button>
                        )}
                        <a
                            href={`https://www.google.com/maps/dir/?api=1&destination=${nextPendingStop.lat},${nextPendingStop.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                        >
                            Navigate →
                        </a>
                    </div>
                </div>
            )}

            <div ref={containerRef} style={{ height: '500px' }} />
        </div>
    )
}
