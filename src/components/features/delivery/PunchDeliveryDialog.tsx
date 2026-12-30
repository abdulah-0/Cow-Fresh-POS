'use client'

import { useState, useEffect, useMemo } from 'react'
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import {
    PackageCheck,
    MapPin,
    Phone,
    Plus,
    Minus,
    Trash2,
    Search,
    CheckCircle2,
    MessageCircle,
    Loader2,
    Navigation,
} from 'lucide-react'
import { getDeliveryItems } from '@/lib/services/deliveryService'
import type { RouteStop } from '@/lib/services/routeService'
import type { Delivery, DeliveryProduct } from '@/types'

interface CatalogItem {
    id: number
    name: string
    unit_price: number
    item_number?: string
    category?: string
}

interface PunchDeliveryDialogProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    stop: RouteStop | null
    existingDelivery?: Delivery | null
    submitting: boolean
    onConfirmDelivery: (products: DeliveryProduct[], totalAmount: number) => Promise<void>
}

export function PunchDeliveryDialog({
    open,
    onOpenChange,
    stop,
    existingDelivery,
    submitting,
    onConfirmDelivery,
}: PunchDeliveryDialogProps) {
    const [catalog, setCatalog] = useState<CatalogItem[]>([])
    const [loadingItems, setLoadingItems] = useState(false)
    const [itemSearch, setItemSearch] = useState('')
    const [selectedProducts, setSelectedProducts] = useState<DeliveryProduct[]>([])

    useEffect(() => {
        if (!open) return
        setItemSearch('')
        setSelectedProducts([])

        if (catalog.length === 0) {
            setLoadingItems(true)
            getDeliveryItems()
                .then(setCatalog)
                .finally(() => setLoadingItems(false))
        }
    }, [open, catalog.length])

    const filteredCatalog = useMemo(() => {
        const q = itemSearch.trim().toLowerCase()
        if (!q) return catalog.slice(0, 12)
        return catalog
            .filter(
                (i) =>
                    i.name.toLowerCase().includes(q) ||
                    (i.item_number && i.item_number.toLowerCase().includes(q)) ||
                    (i.category && i.category.toLowerCase().includes(q))
            )
            .slice(0, 15)
    }, [catalog, itemSearch])

    const totalAmount = useMemo(
        () => selectedProducts.reduce((sum, p) => sum + p.quantity * p.unit_price, 0),
        [selectedProducts]
    )

    const addItem = (item: CatalogItem) => {
        setSelectedProducts((prev) => {
            const existing = prev.find((p) => p.item_id === item.id)
            if (existing) {
                return prev.map((p) =>
                    p.item_id === item.id ? { ...p, quantity: p.quantity + 1 } : p
                )
            }
            return [
                ...prev,
                {
                    item_id: item.id,
                    name: item.name,
                    quantity: 1,
                    unit_price: Number(item.unit_price) || 0,
                },
            ]
        })
    }

    const updateQty = (itemId: number, qty: number) => {
        if (qty <= 0) {
            setSelectedProducts((prev) => prev.filter((p) => p.item_id !== itemId))
            return
        }
        setSelectedProducts((prev) =>
            prev.map((p) => (p.item_id === itemId ? { ...p, quantity: qty } : p))
        )
    }

    if (!stop) return null

    const mapsUrl = stop.hasCoords !== false && stop.lat && stop.lng
        ? `https://www.google.com/maps/dir/?api=1&destination=${stop.lat},${stop.lng}`
        : stop.address
            ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(stop.address)}`
            : null

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-lg">
                        <PackageCheck className="h-5 w-5 text-emerald-600" />
                        {existingDelivery ? 'Delivery Completed' : 'Punch In Delivered Items'}
                    </DialogTitle>
                </DialogHeader>

                {/* Customer Info Banner */}
                <div className="rounded-xl border bg-slate-50 p-3.5 space-y-1.5 text-sm">
                    <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-base text-slate-900">{stop.name}</span>
                        {mapsUrl && (
                            <a
                                href={mapsUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-700"
                            >
                                <Navigation className="h-3 w-3" />
                                Directions
                            </a>
                        )}
                    </div>
                    {stop.address && (
                        <p className="flex items-start gap-1.5 text-xs text-slate-600">
                            <MapPin className="h-3.5 w-3.5 mt-0.5 flex-shrink-0 text-slate-400" />
                            <span>{stop.address}</span>
                        </p>
                    )}
                    {stop.phone && (
                        <p className="flex items-center gap-1.5 text-xs text-slate-600">
                            <Phone className="h-3.5 w-3.5 flex-shrink-0 text-slate-400" />
                            <span>{stop.phone}</span>
                        </p>
                    )}
                </div>

                {/* Existing delivery summary if already delivered today */}
                {existingDelivery && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2">
                        <div className="flex items-center justify-between">
                            <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                                Recorded Today (#{existingDelivery.id})
                            </span>
                            {existingDelivery.whatsapp_sent && (
                                <Badge className="bg-emerald-600 text-white text-[10px] gap-1">
                                    <MessageCircle className="h-3 w-3" />
                                    WhatsApp Sent
                                </Badge>
                            )}
                        </div>
                        <div className="space-y-1 text-xs text-emerald-900">
                            {(existingDelivery.products || []).map((p, idx) => (
                                <div key={idx} className="flex justify-between">
                                    <span>
                                        {p.quantity}x {p.name}
                                    </span>
                                    <span className="font-mono">
                                        Rs. {(p.quantity * p.unit_price).toLocaleString('en-PK')}
                                    </span>
                                </div>
                            ))}
                            <div className="border-t border-emerald-200 pt-1.5 mt-1.5 flex justify-between font-bold text-sm">
                                <span>Total Delivered</span>
                                <span>Rs. {Number(existingDelivery.total_amount || 0).toLocaleString('en-PK')}</span>
                            </div>
                        </div>
                    </div>
                )}

                {/* Item Entry Form */}
                <div className="flex-1 overflow-y-auto space-y-3 pr-1">
                    <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                        <Input
                            placeholder={
                                existingDelivery
                                    ? 'Add extra items for another drop...'
                                    : 'Search milk, yogurt, ghee, butter...'
                            }
                            value={itemSearch}
                            onChange={(e) => setItemSearch(e.target.value)}
                            className="pl-9"
                        />
                    </div>

                    {/* Quick Catalog Pills */}
                    {loadingItems ? (
                        <div className="text-xs text-gray-400 py-3 text-center">Loading items...</div>
                    ) : (
                        <div className="grid grid-cols-2 gap-2 max-h-40 overflow-y-auto">
                            {filteredCatalog.map((item) => (
                                <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => addItem(item)}
                                    className="flex items-center justify-between rounded-lg border border-gray-200 px-2.5 py-2 text-left text-xs hover:border-emerald-400 hover:bg-emerald-50/50 transition-colors"
                                >
                                    <div className="min-w-0 pr-2">
                                        <p className="font-medium truncate text-gray-900">{item.name}</p>
                                        <p className="text-[11px] text-gray-500">
                                            Rs. {Number(item.unit_price).toLocaleString('en-PK')}
                                        </p>
                                    </div>
                                    <Plus className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                                </button>
                            ))}
                        </div>
                    )}

                    {/* Selected Items List */}
                    {selectedProducts.length > 0 && (
                        <div className="rounded-xl border divide-y">
                            {selectedProducts.map((p) => (
                                <div key={p.item_id} className="flex items-center justify-between gap-2 p-2.5 text-sm">
                                    <div className="min-w-0 flex-1">
                                        <p className="font-medium truncate">{p.name}</p>
                                        <p className="text-xs text-gray-500">
                                            Rs. {p.unit_price.toLocaleString('en-PK')} × {p.quantity} ={' '}
                                            <span className="font-semibold text-gray-800">
                                                Rs. {(p.quantity * p.unit_price).toLocaleString('en-PK')}
                                            </span>
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-1">
                                        <Button
                                            type="button"
                                            size="icon"
                                            variant="outline"
                                            className="h-7 w-7"
                                            onClick={() => updateQty(p.item_id, Math.max(0, p.quantity - 0.5))}
                                        >
                                            <Minus className="h-3 w-3" />
                                        </Button>
                                        <Input
                                            type="number"
                                            step="0.5"
                                            min="0"
                                            value={p.quantity}
                                            onChange={(e) => updateQty(p.item_id, parseFloat(e.target.value) || 0)}
                                            className="w-16 h-7 text-center text-xs px-1"
                                        />
                                        <Button
                                            type="button"
                                            size="icon"
                                            variant="outline"
                                            className="h-7 w-7"
                                            onClick={() => updateQty(p.item_id, p.quantity + 0.5)}
                                        >
                                            <Plus className="h-3 w-3" />
                                        </Button>
                                        <Button
                                            type="button"
                                            size="icon"
                                            variant="ghost"
                                            className="h-7 w-7 text-red-500 hover:text-red-600"
                                            onClick={() => updateQty(p.item_id, 0)}
                                        >
                                            <Trash2 className="h-3.5 w-3.5" />
                                        </Button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Footer Total & Submit */}
                <DialogFooter className="border-t pt-3 flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                        <p className="text-xs text-gray-500">Total Amount</p>
                        <p className="text-xl font-extrabold text-emerald-700">
                            Rs. {totalAmount.toLocaleString('en-PK')}
                        </p>
                    </div>
                    <div className="flex gap-2">
                        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                            Close
                        </Button>
                        <Button
                            type="button"
                            disabled={selectedProducts.length === 0 || submitting}
                            onClick={() => onConfirmDelivery(selectedProducts, totalAmount)}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white gap-2"
                        >
                            {submitting ? (
                                <>
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                    Saving & Sending...
                                </>
                            ) : (
                                <>
                                    <CheckCircle2 className="h-4 w-4" />
                                    Confirm Delivery & Send WhatsApp
                                </>
                            )}
                        </Button>
                    </div>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
