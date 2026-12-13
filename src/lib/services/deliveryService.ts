import { createClient } from '@/lib/supabase/client'
import { sendWhatsAppFromClient } from '@/lib/whatsapp/clientEnqueue'
import type { Delivery, DeliveryProduct } from '@/types'

export interface RecordDeliveryInput {
    customerId: number
    customerName: string
    customerPhone: string
    deliveryAddress?: string
    riderId: number
    riderName: string
    riderPhone?: string
    zoneId?: number
    deliveryRouteId?: number
    products: DeliveryProduct[]
    totalAmount: number
}

export interface RecordDeliveryResult {
    delivery: Delivery
    whatsappSent: boolean
    whatsappSkippedReason?: string
    whatsappError?: string
}

/**
 * Get today's deliveries (optionally filtered by zone or rider)
 */
export async function getTodaysDeliveries(zoneId?: number): Promise<Delivery[]> {
    const supabase = createClient()
    const startOfDay = new Date()
    startOfDay.setHours(0, 0, 0, 0)

    try {
        let query = supabase
            .from('deliveries')
            .select('*')
            .gte('created_at', startOfDay.toISOString())
            .order('created_at', { ascending: false })

        if (zoneId !== undefined) {
            query = query.eq('zone_id', zoneId)
        }

        const { data, error } = await query
        if (error) throw error
        return (data || []) as Delivery[]
    } catch (error) {
        console.error('Error fetching today deliveries:', error)
        return []
    }
}

/**
 * Fetch active catalog items for rider delivery punch-in
 */
export async function getDeliveryItems(): Promise<
    Array<{ id: number; name: string; unit_price: number; item_number?: string; category?: string }>
> {
    const supabase = createClient()
    try {
        const { data, error } = await supabase
            .from('items')
            .select('id, name, unit_price, item_number, category')
            .eq('deleted', false)
            .order('name', { ascending: true })

        if (error) throw error
        return (data || []) as any[]
    } catch (error) {
        console.error('Error fetching delivery items:', error)
        return []
    }
}

/**
 * Save or update today's calculated route in delivery_routes
 */
export async function saveDeliveryRoute(input: {
    riderId: number
    zoneId: number
    routeData: any
    estimatedDistanceKm: number
    estimatedDurationMin: number
}): Promise<number | undefined> {
    if (!input.riderId || !input.zoneId) return undefined

    const supabase = createClient()
    const today = new Date().toISOString().split('T')[0]

    try {
        const { data: existing } = await supabase
            .from('delivery_routes')
            .select('id')
            .eq('zone_id', input.zoneId)
            .eq('delivery_date', today)
            .maybeSingle()

        if (existing?.id) {
            await supabase
                .from('delivery_routes')
                .update({
                    rider_id: input.riderId,
                    route_data: input.routeData,
                    estimated_distance_km: input.estimatedDistanceKm,
                    estimated_duration_min: input.estimatedDurationMin,
                })
                .eq('id', existing.id)
            return existing.id
        }

        const { data: created, error } = await supabase
            .from('delivery_routes')
            .insert({
                rider_id: input.riderId,
                zone_id: input.zoneId,
                route_data: input.routeData,
                delivery_date: today,
                estimated_distance_km: input.estimatedDistanceKm,
                estimated_duration_min: input.estimatedDurationMin,
            })
            .select('id')
            .single()

        if (error) throw error
        return created?.id
    } catch (error) {
        console.warn('Non-blocking: failed to persist delivery_route:', error)
        return undefined
    }
}

/**
 * Record a completed home delivery in Supabase and send WhatsApp confirmation
 */
export async function recordDelivery(input: RecordDeliveryInput): Promise<RecordDeliveryResult> {
    const supabase = createClient()
    const deliveredAt = new Date().toISOString()

    const { data: delivery, error } = await supabase
        .from('deliveries')
        .insert({
            customer_id: input.customerId,
            rider_id: input.riderId,
            zone_id: input.zoneId || null,
            delivery_route_id: input.deliveryRouteId || null,
            products: input.products,
            total_amount: input.totalAmount,
            delivery_status: 'delivered',
            whatsapp_sent: false,
            delivered_at: deliveredAt,
        })
        .select('*')
        .single()

    if (error) throw error

    const itemsSummary = input.products
        .map((p) => `${p.quantity}x ${p.name} (Rs. ${(p.quantity * p.unit_price).toLocaleString('en-PK')})`)
        .join(', ')

    const formattedTime = new Date(deliveredAt).toLocaleString('en-PK', {
        timeZone: 'Asia/Karachi',
        dateStyle: 'medium',
        timeStyle: 'short',
    })

    let whatsappSent = false
    let whatsappSkippedReason: string | undefined
    let whatsappError: string | undefined

    try {
        const res = await sendWhatsAppFromClient({
            kind: 'delivery_update',
            customerId: input.customerId,
            toPhone: input.customerPhone,
            payload: {
                order_number: delivery.id,
                customer_name: input.customerName,
                customer_phone: input.customerPhone,
                items_summary: itemsSummary,
                total: input.totalAmount.toLocaleString('en-PK'),
                rider_name: input.riderName,
                rider_phone: input.riderPhone || '',
                delivery_time: formattedTime,
                delivery_address: input.deliveryAddress || '',
            },
        })

        if (res.success) {
            whatsappSent = true
            await supabase
                .from('deliveries')
                .update({ whatsapp_sent: true })
                .eq('id', delivery.id)
        } else {
            whatsappSkippedReason = res.skippedReason
            whatsappError = res.error
        }
    } catch (err: any) {
        whatsappError = err?.message || 'WhatsApp dispatch failed'
    }

    return {
        delivery: { ...delivery, whatsapp_sent: whatsappSent } as Delivery,
        whatsappSent,
        whatsappSkippedReason,
        whatsappError,
    }
}
