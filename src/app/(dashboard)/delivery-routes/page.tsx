'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import dynamic from 'next/dynamic'
import {
    Navigation,
    MapPin,
    Users,
    Clock,
    Route,
    CheckCircle,
    Circle,
    Bike,
    RefreshCw,
    AlertCircle,
    ChevronRight,
    Timer,
    Ruler,
    LocateFixed,
    Compass,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { useToast } from '@/components/ui/toast'
import { createClient } from '@/lib/supabase/client'
import { getZones } from '@/lib/services/zoneService'
import { calculateOptimizedRoute, geocodeAddress } from '@/lib/services/routeService'
import {
    getTodaysDeliveries,
    recordDelivery,
    saveDeliveryRoute,
} from '@/lib/services/deliveryService'
import { PunchDeliveryDialog } from '@/components/features/delivery/PunchDeliveryDialog'
import type { OptimizedRoute, RouteStop } from '@/lib/services/routeService'
import type { Delivery, DeliveryProduct, Zone } from '@/types'

// Leaflet must not be server-rendered
const DeliveryMap = dynamic(
    () => import('@/components/features/delivery/DeliveryMap'),
    { ssr: false, loading: () => <MapSkeleton /> }
)

function MapSkeleton() {
    return (
        <div
            className="w-full rounded-xl border border-gray-200 bg-gray-50 flex items-center justify-center"
            style={{ height: '500px' }}
        >
            <div className="text-center text-gray-400">
                <Navigation className="mx-auto h-10 w-10 mb-3 animate-pulse" />
                <p className="text-sm font-medium">Loading map...</p>
            </div>
        </div>
    )
}

// Depot coordinates — Cow Fresh Dairy Plaza Bahria Town Rawalpindi
const DEPOT: RouteStop = {
    id: 0,
    name: 'Cow Fresh Dairy — Depot',
    lat: 33.5362,
    lng: 73.0931,
    address: 'Cow Fresh Dairy, Bahria Town, Rawalpindi',
    type: 'depot',
}

export default function DeliveryRoutesPage() {
    const [zones, setZones] = useState<Zone[]>([])
    const [selectedZone, setSelectedZone] = useState<Zone | null>(null)
    const [stops, setStops] = useState<RouteStop[]>([DEPOT])
    const [route, setRoute] = useState<OptimizedRoute | null>(null)
    const [deliveryRouteId, setDeliveryRouteId] = useState<number | undefined>(undefined)
    const [todaysDeliveries, setTodaysDeliveries] = useState<Delivery[]>([])
    const [completedStops, setCompletedStops] = useState<Set<number | string>>(new Set())

    const [loadingZones, setLoadingZones] = useState(true)
    const [calculatingRoute, setCalculatingRoute] = useState(false)
    const [noKeyWarning, setNoKeyWarning] = useState(false)

    // Logged-in employee / rider info
    const [currentEmployee, setCurrentEmployee] = useState<{
        id: number
        roleName: string
        name: string
        phone: string
    } | null>(null)

    // Punch-in delivery modal state
    const [activeStop, setActiveStop] = useState<RouteStop | null>(null)
    const [showPunchDialog, setShowPunchDialog] = useState(false)
    const [submittingDelivery, setSubmittingDelivery] = useState(false)

    // Live GPS tracking state
    const [gpsEnabled, setGpsEnabled] = useState(false)
    const [riderLocation, setRiderLocation] = useState<{ lat: number; lng: number } | null>(null)

    const { showToast } = useToast()
    const routeCalcRef = useRef(false)
    const selectedZoneIdRef = useRef<number | null>(null)

    useEffect(() => {
        selectedZoneIdRef.current = selectedZone?.id ?? null
    }, [selectedZone])

    // Load current employee & role
    useEffect(() => {
        async function loadCurrentEmployee() {
            const supabase = createClient()
            const { data: { user } } = await supabase.auth.getUser()
            if (!user) return

            const { data: emp } = await supabase
                .from('employees')
                .select('id, username, role:roles(name), person:people(first_name, last_name, phone_number)')
                .eq('user_id', user.id)
                .maybeSingle()

            if (emp) {
                const roleObj = Array.isArray(emp.role) ? emp.role[0] : emp.role
                const personObj = Array.isArray(emp.person) ? emp.person[0] : emp.person
                const roleName = roleObj?.name || 'Staff'
                setCurrentEmployee({
                    id: emp.id,
                    roleName,
                    name: personObj
                        ? `${personObj.first_name || ''} ${personObj.last_name || ''}`.trim()
                        : emp.username,
                    phone: personObj?.phone_number || '',
                })
                if (roleName.toLowerCase() === 'rider') {
                    setGpsEnabled(true)
                }
            }
        }
        loadCurrentEmployee()
    }, [])

    // Live GPS watchPosition when enabled
    useEffect(() => {
        if (!gpsEnabled || typeof navigator === 'undefined' || !navigator.geolocation) {
            return
        }

        const watchId = navigator.geolocation.watchPosition(
            (pos) => {
                setRiderLocation({
                    lat: pos.coords.latitude,
                    lng: pos.coords.longitude,
                })
            },
            (err) => {
                console.warn('GPS watch error:', err.message)
            },
            { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
        )

        return () => navigator.geolocation.clearWatch(watchId)
    }, [gpsEnabled])

    const loadDeliveriesForZone = useCallback(async (zoneId: number) => {
        const deliveries = await getTodaysDeliveries(zoneId)
        setTodaysDeliveries(deliveries)
        const doneIds = new Set<number | string>(
            deliveries
                .filter((d) => d.delivery_status === 'delivered')
                .map((d) => d.customer_id)
        )
        setCompletedStops(doneIds)
    }, [])

    const handleSelectZone = useCallback(async (zone: Zone, silent = false) => {
        if (routeCalcRef.current) return
        routeCalcRef.current = true

        setSelectedZone(zone)
        setRoute(null)

        // Load today's persisted deliveries for this zone
        await loadDeliveriesForZone(zone.id)

        const customers = ((zone.customers || []) as any[]).filter((c) => !c.deleted)
        const initialStops: RouteStop[] = customers.map((c, idx) => {
            const lat = c.latitude != null ? Number(c.latitude) : null
            const lng = c.longitude != null ? Number(c.longitude) : null
            const addr =
                c.delivery_address ||
                [c.person?.address_1, c.person?.city, c.person?.state].filter(Boolean).join(', ') ||
                ''
            return {
                id: c.id,
                name:
                    `${c.person?.first_name || ''} ${c.person?.last_name || ''}`.trim() ||
                    `Customer ${idx + 1}`,
                lat: lat ?? 0,
                lng: lng ?? 0,
                hasCoords: lat != null && lng != null,
                address: addr,
                phone: c.whatsapp_phone || c.person?.phone_number || '',
                type: 'customer' as const,
            }
        })

        // Show all customers immediately in Delivery Stops even before geocoding finishes
        setStops([DEPOT, ...initialStops])

        if (initialStops.length === 0) {
            if (!silent) {
                showToast('info', 'No active customers are assigned to this zone yet.')
            }
            routeCalcRef.current = false
            return
        }

        // Resolve any missing coordinates via server geocoder
        const resolvedStops: RouteStop[] = [...initialStops]
        let updatedAnyCoords = false

        for (let idx = 0; idx < customers.length; idx++) {
            const stop = resolvedStops[idx]
            if (stop.hasCoords) continue

            const c = customers[idx]
            const addr = stop.address || `${zone.zone_name}, Rawalpindi, Pakistan`
            const resolved = await geocodeAddress(addr, c.id)
            if (resolved) {
                resolvedStops[idx] = {
                    ...stop,
                    lat: resolved.lat,
                    lng: resolved.lng,
                    hasCoords: true,
                }
                updatedAnyCoords = true
            }
        }

        if (updatedAnyCoords) {
            setStops([DEPOT, ...resolvedStops])
        }

        const routableStops = [DEPOT, ...resolvedStops.filter((s) => s.hasCoords !== false)]
        if (routableStops.length < 2) {
            if (!silent) {
                showToast(
                    'info',
                    'Customers listed in Delivery Stops, but none have GPS coordinates yet. Tap any stop to punch in a delivery.'
                )
            }
            routeCalcRef.current = false
            return
        }

        setCalculatingRoute(true)
        try {
            const optimized = await calculateOptimizedRoute(routableStops)
            setRoute(optimized)
            if (optimized) {
                setNoKeyWarning(optimized.fallback)
                const riderId = zone.assigned_rider_id || currentEmployee?.id
                if (riderId) {
                    const savedRouteId = await saveDeliveryRoute({
                        riderId,
                        zoneId: zone.id,
                        routeData: optimized,
                        estimatedDistanceKm: optimized.totalDistanceKm,
                        estimatedDurationMin: optimized.totalDurationMin,
                    })
                    setDeliveryRouteId(savedRouteId)
                }
                if (!silent) {
                    if (optimized.fallback) {
                        showToast(
                            'info',
                            `Estimated route (Haversine): ${optimized.totalDistanceKm} km · ~${optimized.totalDurationMin} min`
                        )
                    } else {
                        showToast(
                            'success',
                            `Live route calculated: ${optimized.totalDistanceKm} km · ~${optimized.totalDurationMin} min`
                        )
                    }
                }
            }
        } catch (e: any) {
            console.error('Route optimization failed:', e)
            if (!silent) {
                showToast('error', 'Failed to calculate route', 0)
            }
        } finally {
            setCalculatingRoute(false)
            routeCalcRef.current = false
        }
    }, [currentEmployee?.id, loadDeliveriesForZone, showToast])

    // Initial load of zones (auto-selecting Rider's assigned zone when logged in as Rider)
    useEffect(() => {
        async function loadZones() {
            try {
                const data = await getZones()
                const isRider = currentEmployee?.roleName.toLowerCase() === 'rider'
                const visibleZones =
                    isRider && currentEmployee
                        ? data.filter((z) => z.assigned_rider_id === currentEmployee.id)
                        : data

                setZones(visibleZones)

                if (visibleZones.length > 0 && !selectedZoneIdRef.current) {
                    // Auto-select first zone for Rider (or if only 1 zone exists)
                    if (isRider || visibleZones.length === 1) {
                        handleSelectZone(visibleZones[0], true)
                    }
                }
            } catch (e) {
                console.error('Failed to load delivery zones:', e)
                showToast('error', 'Failed to load delivery zones', 0)
            } finally {
                setLoadingZones(false)
            }
        }
        loadZones()
    }, [currentEmployee, handleSelectZone, showToast])

    // Supabase Realtime: auto-update route whenever customers or deliveries change
    useEffect(() => {
        const supabase = createClient()
        const channel = supabase
            .channel('delivery-routes-live')
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'customers' },
                async (payload: any) => {
                    const freshZones = await getZones()
                    const isRider = currentEmployee?.roleName.toLowerCase() === 'rider'
                    const visibleZones =
                        isRider && currentEmployee
                            ? freshZones.filter((z) => z.assigned_rider_id === currentEmployee.id)
                            : freshZones
                    setZones(visibleZones)

                    const activeId = selectedZoneIdRef.current
                    const changedZoneId = payload.new?.zone_id || payload.old?.zone_id
                    if (activeId && (!changedZoneId || changedZoneId === activeId)) {
                        const updatedZone = visibleZones.find((z) => z.id === activeId)
                        if (updatedZone) {
                            showToast('info', 'Customer list updated — refreshing route automatically...')
                            await handleSelectZone(updatedZone, true)
                        }
                    }
                }
            )
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'deliveries' },
                async () => {
                    if (selectedZoneIdRef.current) {
                        await loadDeliveriesForZone(selectedZoneIdRef.current)
                    }
                }
            )
            .subscribe()

        return () => {
            supabase.removeChannel(channel)
        }
    }, [currentEmployee, handleSelectZone, loadDeliveriesForZone, showToast])

    const handleRecalculate = useCallback(async () => {
        if (!selectedZone) return
        const freshZones = await getZones()
        const freshZone = freshZones.find((z) => z.id === selectedZone.id) || selectedZone
        await handleSelectZone(freshZone, false)
    }, [selectedZone, handleSelectZone])

    const handleStopClick = useCallback((stop: RouteStop) => {
        if (stop.type === 'depot') return
        setActiveStop(stop)
        setShowPunchDialog(true)
    }, [])

    const handleConfirmDelivery = async (products: DeliveryProduct[], totalAmount: number) => {
        if (!activeStop || !selectedZone) return

        const zoneRider = selectedZone.rider as any
        const riderId = zoneRider?.id || currentEmployee?.id
        if (!riderId) {
            showToast('error', 'No rider assigned to this zone and no active employee profile found.', 0)
            return
        }

        const riderName = zoneRider?.person
            ? `${zoneRider.person.first_name || ''} ${zoneRider.person.last_name || ''}`.trim()
            : currentEmployee?.name || zoneRider?.username || 'Cow Fresh Rider'

        const riderPhone = zoneRider?.person?.phone_number || currentEmployee?.phone || ''

        setSubmittingDelivery(true)
        try {
            const result = await recordDelivery({
                customerId: Number(activeStop.id),
                customerName: activeStop.name,
                customerPhone: activeStop.phone || '',
                deliveryAddress: activeStop.address,
                riderId,
                riderName,
                riderPhone,
                zoneId: selectedZone.id,
                deliveryRouteId,
                products,
                totalAmount,
            })

            setTodaysDeliveries((prev) => [result.delivery, ...prev])
            setCompletedStops((prev) => new Set(prev).add(activeStop.id))
            setShowPunchDialog(false)

            if (result.whatsappSent) {
                showToast(
                    'success',
                    `Delivery saved & WhatsApp sent to ${activeStop.name} (Rs. ${totalAmount.toLocaleString('en-PK')})`
                )
            } else if (result.whatsappSkippedReason === 'customer_not_opted_in') {
                showToast(
                    'success',
                    `Delivery recorded for ${activeStop.name} (WhatsApp skipped: customer not opted in)`
                )
            } else {
                showToast(
                    'info',
                    `Delivery recorded for ${activeStop.name}. WhatsApp notice: ${result.whatsappError || 'not sent'}`
                )
            }
        } catch (err: any) {
            console.error('Failed to record delivery:', err)
            showToast('error', err?.message || 'Failed to save delivery', 0)
        } finally {
            setSubmittingDelivery(false)
        }
    }

    const customerStops = stops.filter((s) => s.type === 'customer')
    const completedCount = completedStops.size
    const pendingCount = Math.max(0, customerStops.length - completedCount)
    const progressPct =
        customerStops.length > 0 ? Math.round((completedCount / customerStops.length) * 100) : 0

    const isRiderPortal = currentEmployee?.roleName.toLowerCase() === 'rider'
    const activeStopDelivery = activeStop
        ? todaysDeliveries.find((d) => d.customer_id === Number(activeStop.id)) || null
        : null

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                    <div className="flex items-center gap-2">
                        <h1 className="text-2xl sm:text-3xl font-bold">
                            {isRiderPortal ? 'My Rider Delivery Portal' : 'Delivery Routes'}
                        </h1>
                        {isRiderPortal && (
                            <Badge className="bg-emerald-600 text-white">Live Rider View</Badge>
                        )}
                    </div>
                    <p className="text-gray-500 mt-1 text-sm">
                        {isRiderPortal
                            ? 'View your live route, follow turn-by-turn directions, and punch in delivered items at each stop'
                            : 'Select a zone to view live rider routes, turn-by-turn directions, and delivery progress'}
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <Button
                        onClick={() => setGpsEnabled((prev) => !prev)}
                        variant={gpsEnabled ? 'default' : 'outline'}
                        className={`gap-2 ${gpsEnabled ? 'bg-sky-600 hover:bg-sky-700 text-white' : ''}`}
                    >
                        <LocateFixed className="h-4 w-4" />
                        {gpsEnabled ? (riderLocation ? 'Live GPS: Active' : 'Locating GPS...') : 'Enable Live GPS'}
                    </Button>
                    {selectedZone && (
                        <Button
                            onClick={handleRecalculate}
                            disabled={calculatingRoute}
                            variant="outline"
                            className="gap-2"
                        >
                            <RefreshCw className={`h-4 w-4 ${calculatingRoute ? 'animate-spin' : ''}`} />
                            Refresh Route
                        </Button>
                    )}
                </div>
            </div>

            {/* ORS Key Warning */}
            {noKeyWarning && (
                <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                    <AlertCircle className="h-5 w-5 mt-0.5 flex-shrink-0 text-amber-500" />
                    <div>
                        <p className="font-semibold">Road-level OpenRouteService key not configured</p>
                        <p className="mt-0.5 text-amber-700">
                            Showing compass bearing directions &amp; Haversine distances. Add{' '}
                            <code className="bg-amber-100 px-1 rounded">ORS_API_KEY</code> in{' '}
                            <code className="bg-amber-100 px-1 rounded">.env</code> for street-by-street road routing, or use the{' '}
                            <strong>Navigate →</strong> Google Maps button on each stop.
                        </p>
                    </div>
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Zone & Stops Panel */}
                <div className="lg:col-span-4 space-y-3">
                    <Card>
                        <CardHeader className="pb-3">
                            <CardTitle className="text-base flex items-center gap-2">
                                <MapPin className="h-4 w-4 text-purple-600" />
                                {isRiderPortal ? 'Assigned Zone' : 'Select Zone'}
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="pt-0 space-y-2">
                            {loadingZones ? (
                                <div className="text-sm text-gray-400 py-4 text-center">Loading zones...</div>
                            ) : zones.length === 0 ? (
                                <div className="text-sm text-gray-400 py-4 text-center">
                                    {isRiderPortal
                                        ? 'No delivery zone is assigned to your rider account yet.'
                                        : 'No zones found. Create zones first.'}
                                </div>
                            ) : (
                                zones.map((zone) => {
                                    const isSelected = selectedZone?.id === zone.id
                                    const customerCount = zone.customers?.length || 0
                                    const rider = zone.rider as any
                                    return (
                                        <button
                                            key={zone.id}
                                            onClick={() => handleSelectZone(zone)}
                                            className={`w-full text-left rounded-lg border px-3 py-3 transition-all ${
                                                isSelected
                                                    ? 'border-purple-400 bg-purple-50 ring-1 ring-purple-400'
                                                    : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                                            }`}
                                        >
                                            <div className="flex items-start justify-between">
                                                <div>
                                                    <p className="font-semibold text-sm">{zone.zone_name}</p>
                                                    {zone.description && (
                                                        <p className="text-xs text-gray-500 mt-0.5">{zone.description}</p>
                                                    )}
                                                </div>
                                                <ChevronRight
                                                    className={`h-4 w-4 mt-0.5 transition-colors ${
                                                        isSelected ? 'text-purple-600' : 'text-gray-300'
                                                    }`}
                                                />
                                            </div>
                                            <div className="flex items-center gap-3 mt-2">
                                                <span className="flex items-center gap-1 text-xs text-gray-500">
                                                    <Users className="h-3 w-3" /> {customerCount}
                                                </span>
                                                {rider ? (
                                                    <span className="flex items-center gap-1 text-xs text-green-600">
                                                        <Bike className="h-3 w-3" />
                                                        {rider.person?.first_name} {rider.person?.last_name}
                                                    </span>
                                                ) : (
                                                    <span className="text-xs text-amber-500">No rider</span>
                                                )}
                                            </div>
                                        </button>
                                    )
                                })
                            )}
                        </CardContent>
                    </Card>

                    {/* Route Summary Card */}
                    {selectedZone && route && (
                        <Card>
                            <CardHeader className="pb-3">
                                <CardTitle className="text-base flex items-center gap-2">
                                    <Route className="h-4 w-4 text-indigo-600" />
                                    Route Summary
                                </CardTitle>
                            </CardHeader>
                            <CardContent className="pt-0 space-y-3">
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="rounded-lg bg-indigo-50 p-3 text-center">
                                        <Ruler className="h-4 w-4 text-indigo-600 mx-auto mb-1" />
                                        <p className="text-lg font-bold text-indigo-700">{route.totalDistanceKm} km</p>
                                        <p className="text-xs text-indigo-500">Total Distance</p>
                                    </div>
                                    <div className="rounded-lg bg-purple-50 p-3 text-center">
                                        <Timer className="h-4 w-4 text-purple-600 mx-auto mb-1" />
                                        <p className="text-lg font-bold text-purple-700">{route.totalDurationMin} min</p>
                                        <p className="text-xs text-purple-500">Est. Duration</p>
                                    </div>
                                </div>

                                <div>
                                    <div className="flex justify-between text-xs text-gray-500 mb-1">
                                        <span>{completedCount} delivered</span>
                                        <span>{pendingCount} pending</span>
                                    </div>
                                    <div className="h-2 rounded-full bg-gray-100 overflow-hidden">
                                        <div
                                            className="h-full bg-gradient-to-r from-green-500 to-emerald-400 rounded-full transition-all duration-500"
                                            style={{ width: `${progressPct}%` }}
                                        />
                                    </div>
                                    <p className="text-xs text-center text-gray-500 mt-1">{progressPct}% complete</p>
                                </div>
                            </CardContent>
                        </Card>
                    )}

                    {/* Stop Order List */}
                    {selectedZone && stops.length > 1 && (
                        <Card>
                            <CardHeader className="pb-3">
                                <CardTitle className="text-base flex items-center gap-2">
                                    <Clock className="h-4 w-4 text-gray-500" />
                                    Delivery Stops (Tap to Punch Items)
                                </CardTitle>
                            </CardHeader>
                            <CardContent className="pt-0 space-y-1.5">
                                {stops.map((stop, idx) => {
                                    const isDone = completedStops.has(stop.id)
                                    const isDepot = stop.type === 'depot'
                                    const stopDelivery = !isDepot
                                        ? todaysDeliveries.find((d) => d.customer_id === Number(stop.id))
                                        : null

                                    return (
                                        <button
                                            key={stop.id}
                                            onClick={() => !isDepot && handleStopClick(stop)}
                                            className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-all text-left ${
                                                isDepot
                                                    ? 'bg-purple-50 cursor-default'
                                                    : isDone
                                                        ? 'bg-green-50 text-green-800 hover:bg-green-100/70'
                                                        : 'hover:bg-gray-50 cursor-pointer border border-transparent hover:border-blue-200'
                                            }`}
                                        >
                                            <span
                                                className={`flex-shrink-0 h-6 w-6 rounded-full flex items-center justify-center text-xs font-bold ${
                                                    isDepot
                                                        ? 'bg-purple-600 text-white'
                                                        : isDone
                                                            ? 'bg-green-500 text-white'
                                                            : 'bg-blue-600 text-white'
                                                }`}
                                            >
                                                {isDepot ? 'D' : idx}
                                            </span>
                                            <div className="flex-1 min-w-0">
                                                <div className="flex items-center gap-1.5">
                                                    <p className="font-medium truncate">{stop.name}</p>
                                                    {!isDepot && stop.hasCoords === false && (
                                                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 flex-shrink-0">
                                                            No GPS
                                                        </span>
                                                    )}
                                                </div>
                                                {stop.address && (
                                                    <p className="text-xs text-gray-500 truncate">{stop.address}</p>
                                                )}
                                                {stopDelivery && (
                                                    <p className="text-[11px] font-semibold text-emerald-700 mt-0.5">
                                                        Delivered · Rs. {Number(stopDelivery.total_amount).toLocaleString('en-PK')}
                                                    </p>
                                                )}
                                            </div>
                                            {!isDepot && (
                                                isDone ? (
                                                    <CheckCircle className="h-4 w-4 text-green-600 flex-shrink-0" />
                                                ) : (
                                                    <Circle className="h-4 w-4 text-gray-300 flex-shrink-0" />
                                                )
                                            )}
                                        </button>
                                    )
                                })}
                            </CardContent>
                        </Card>
                    )}
                </div>

                {/* Map + Live Directions Panel */}
                <div className="lg:col-span-8 space-y-4">
                    {calculatingRoute ? (
                        <div
                            className="w-full rounded-xl border border-gray-200 bg-gradient-to-br from-indigo-50 to-purple-50 flex items-center justify-center"
                            style={{ height: '500px' }}
                        >
                            <div className="text-center text-gray-500">
                                <Navigation className="mx-auto h-10 w-10 mb-3 animate-bounce text-indigo-500" />
                                <p className="font-semibold text-indigo-700">Calculating optimal route...</p>
                                <p className="text-sm text-gray-400 mt-1">Generating live directions</p>
                            </div>
                        </div>
                    ) : !selectedZone ? (
                        <div
                            className="w-full rounded-xl border-2 border-dashed border-gray-200 bg-gray-50 flex items-center justify-center"
                            style={{ height: '500px' }}
                        >
                            <div className="text-center text-gray-400">
                                <MapPin className="mx-auto h-12 w-12 mb-3 text-gray-300" />
                                <p className="font-medium text-gray-500">Select a delivery zone</p>
                                <p className="text-sm mt-1">The live route and directions will appear here</p>
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-4">
                            {/* Map legend */}
                            <div className="flex flex-wrap items-center gap-4 text-xs text-gray-500">
                                <span className="flex items-center gap-1.5">
                                    <span className="h-3 w-3 rounded-full bg-purple-600 inline-block" />
                                    Depot
                                </span>
                                <span className="flex items-center gap-1.5">
                                    <span className="h-3 w-3 rounded-full bg-blue-600 inline-block" />
                                    Pending
                                </span>
                                <span className="flex items-center gap-1.5">
                                    <span className="h-3 w-3 rounded-full bg-green-600 inline-block" />
                                    Delivered
                                </span>
                                <span className="flex items-center gap-1.5">
                                    <span className="h-3 w-3 rounded-full bg-sky-500 inline-block" />
                                    Rider Live GPS
                                </span>
                                <span className="flex items-center gap-1.5 ml-auto italic">
                                    Tap any stop marker to punch in delivered items
                                </span>
                            </div>

                            <DeliveryMap
                                stops={stops}
                                route={route}
                                completedStops={completedStops}
                                riderLocation={riderLocation}
                                onStopClick={handleStopClick}
                            />

                            {/* Turn-by-Turn Live Directions List */}
                            {route && route.legs && route.legs.length > 0 && (
                                <Card>
                                    <CardHeader className="pb-3">
                                        <CardTitle className="text-base flex items-center gap-2">
                                            <Compass className="h-4 w-4 text-blue-600" />
                                            Turn-by-Turn Live Directions
                                        </CardTitle>
                                    </CardHeader>
                                    <CardContent className="pt-0 space-y-3 max-h-72 overflow-y-auto">
                                        {route.legs.map((leg, legIdx) => (
                                            <div key={legIdx} className="rounded-lg border p-3 space-y-1.5">
                                                <div className="flex items-center justify-between text-xs font-semibold text-gray-800">
                                                    <span>
                                                        Leg {legIdx + 1}: {leg.from} → {leg.to}
                                                    </span>
                                                    <span className="text-blue-600">
                                                        {leg.distanceKm} km · ~{leg.durationMin} min
                                                    </span>
                                                </div>
                                                {leg.steps && leg.steps.length > 0 && (
                                                    <ul className="space-y-1 pl-3 border-l-2 border-blue-100">
                                                        {leg.steps.map((step, stepIdx) => (
                                                            <li
                                                                key={stepIdx}
                                                                className="text-xs text-gray-600 flex justify-between gap-2"
                                                            >
                                                                <span>{step.instruction}</span>
                                                                <span className="text-gray-400 flex-shrink-0">
                                                                    {step.distanceKm} km
                                                                </span>
                                                            </li>
                                                        ))}
                                                    </ul>
                                                )}
                                            </div>
                                        ))}
                                    </CardContent>
                                </Card>
                            )}
                        </div>
                    )}
                </div>
            </div>

            <PunchDeliveryDialog
                open={showPunchDialog}
                onOpenChange={setShowPunchDialog}
                stop={activeStop}
                existingDelivery={activeStopDelivery}
                submitting={submittingDelivery}
                onConfirmDelivery={handleConfirmDelivery}
            />
        </div>
    )
}
