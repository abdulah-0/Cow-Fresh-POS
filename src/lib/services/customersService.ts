import { createClient } from '@/lib/supabase/client'

export interface CustomerInput {
    person: {
        first_name: string
        last_name: string
        email?: string
        phone_number?: string
        address_1?: string
        address_2?: string
        city?: string
        state?: string
        zip?: string
        country?: string
        comments?: string
    }
    company_name?: string
    account_number?: string
    taxable?: boolean
    tax_id?: string
    discount_percent?: number
    zone_id?: number
    delivery_address?: string
    whatsapp_phone?: string
    whatsapp_opt_in?: boolean
}

/**
 * Create a new customer
 */
export async function createCustomer(customer: CustomerInput): Promise<any> {
    const supabase = createClient()

    try {
        // Create person record first
        const { data: person, error: personError } = await supabase
            .from('people')
            .insert({
                first_name: customer.person.first_name,
                last_name: customer.person.last_name,
                email: customer.person.email,
                phone_number: customer.person.phone_number,
                address_1: customer.person.address_1,
                address_2: customer.person.address_2,
                city: customer.person.city,
                state: customer.person.state,
                zip: customer.person.zip,
                country: customer.person.country,
                comments: customer.person.comments,
            })
            .select()
            .single()

        if (personError) throw personError

        // Create customer record
        const { data: customerRecord, error: customerError } = await supabase
            .from('customers')
            .insert({
                person_id: person.id,
                company_name: customer.company_name,
                account_number: customer.account_number,
                taxable: customer.taxable !== false,
                tax_id: customer.tax_id,
                discount_percent: customer.discount_percent || 0,
                zone_id: customer.zone_id,
                delivery_address: customer.delivery_address || customer.person.address_1,
                whatsapp_phone: customer.whatsapp_phone || customer.person.phone_number,
                whatsapp_opt_in: Boolean(customer.whatsapp_opt_in),
                whatsapp_opt_in_at: customer.whatsapp_opt_in ? new Date().toISOString() : null,
                deleted: false,
            })
            .select()
            .single()

        if (customerError) throw customerError

        // Trigger server-side geocoding in background/inline to populate lat/lng
        try {
            const addr = customer.delivery_address || customer.person.address_1
            if (addr) {
                await fetch('/api/geocoding/resolve', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ customerId: customerRecord.id, address: addr }),
                })
            }
        } catch { /* non-critical geocoding fail */ }

        return { ...customerRecord, person }
    } catch (error) {
        console.error('Error creating customer:', error)
        throw error
    }
}

/**
 * Update an existing customer
 */
export async function updateCustomer(customerId: number, customer: Partial<CustomerInput>): Promise<any> {
    const supabase = createClient()

    try {
        // Get current customer to find person_id
        const { data: currentCustomer } = await supabase
            .from('customers')
            .select('person_id')
            .eq('id', customerId)
            .single()

        if (!currentCustomer) throw new Error('Customer not found')

        // Update person if provided
        if (customer.person) {
            const { error: personError } = await supabase
                .from('people')
                .update({
                    first_name: customer.person.first_name,
                    last_name: customer.person.last_name,
                    email: customer.person.email,
                    phone_number: customer.person.phone_number,
                    address_1: customer.person.address_1,
                    address_2: customer.person.address_2,
                    city: customer.person.city,
                    state: customer.person.state,
                    zip: customer.person.zip,
                    country: customer.person.country,
                    comments: customer.person.comments,
                })
                .eq('id', currentCustomer.person_id)

            if (personError) throw personError
        }

        // Update customer
        const { data, error } = await supabase
            .from('customers')
            .update({
                company_name: customer.company_name,
                account_number: customer.account_number,
                taxable: customer.taxable,
                tax_id: customer.tax_id,
                discount_percent: customer.discount_percent,
                zone_id: customer.zone_id,
                delivery_address: customer.delivery_address || customer.person?.address_1,
                ...(customer.whatsapp_phone !== undefined && { whatsapp_phone: customer.whatsapp_phone }),
                ...(customer.whatsapp_opt_in !== undefined && {
                    whatsapp_opt_in: customer.whatsapp_opt_in,
                    whatsapp_opt_in_at: customer.whatsapp_opt_in ? new Date().toISOString() : null,
                }),
            })
            .eq('id', customerId)
            .select(`
                *,
                person:people(*),
                zone:zones(id, zone_name)
            `)
            .single()

        if (error) throw error

        // If address updated or missing lat/lng, trigger geocoding
        try {
            const addr = data.delivery_address || data.person?.address_1
            const addressChanged = customer.delivery_address !== undefined || customer.person?.address_1 !== undefined
            if (addr && (addressChanged || data.latitude == null || data.longitude == null)) {
                await fetch('/api/geocoding/resolve', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ customerId, address: addr, forceRefresh: addressChanged }),
                })
            }
        } catch { /* non-critical */ }

        return data
    } catch (error) {
        console.error('Error updating customer:', error)
        throw error
    }
}

/**
 * Delete a customer (soft delete)
 */
export async function deleteCustomer(customerId: number): Promise<void> {
    const supabase = createClient()

    try {
        const { error } = await supabase
            .from('customers')
            .update({ deleted: true })
            .eq('id', customerId)

        if (error) throw error
    } catch (error) {
        console.error('Error deleting customer:', error)
        throw error
    }
}

/**
 * Get customers with filters
 */
export async function getCustomers(
    filters?: {
        search?: string
        taxable?: boolean
        limit?: number
    }
): Promise<any[]> {
    const supabase = createClient()

    try {
        let query = supabase
            .from('customers')
            .select(`
                *,
                person:people(*),
                zone:zones(id, zone_name)
            `)
            .eq('deleted', false)
            .order('id', { ascending: false })

        const trimmedSearch = filters?.search?.trim() || ''
        const tokens = trimmedSearch ? trimmedSearch.toLowerCase().split(/\s+/).filter(Boolean) : []

        if (tokens.length > 0) {
            const safeTerm = tokens[0].replace(/[,()]/g, '')

            if (safeTerm) {
                const { data: peopleMatches, error: peopleError } = await supabase
                    .from('people')
                    .select('id')
                    .or(
                        `first_name.ilike.%${safeTerm}%,last_name.ilike.%${safeTerm}%,email.ilike.%${safeTerm}%,phone_number.ilike.%${safeTerm}%`
                    )
                    .limit(100)

                if (peopleError) throw peopleError

                const personIds = (peopleMatches || []).map((p: { id: number }) => p.id)
                const customerFilters = [
                    `company_name.ilike.%${safeTerm}%`,
                    `account_number.ilike.%${safeTerm}%`,
                    `whatsapp_phone.ilike.%${safeTerm}%`,
                ]
                if (personIds.length > 0) {
                    customerFilters.push(`person_id.in.(${personIds.join(',')})`)
                }
                query = query.or(customerFilters.join(','))
            }
        }

        if (filters?.taxable !== undefined) {
            query = query.eq('taxable', filters.taxable)
        }

        if (filters?.limit && tokens.length <= 1) {
            query = query.limit(filters.limit)
        }

        const { data, error } = await query

        if (error) throw error

        let results = data || []

        if (tokens.length > 1) {
            results = results.filter((c: any) => {
                const haystack = [
                    c.person?.first_name,
                    c.person?.last_name,
                    c.company_name,
                    c.person?.phone_number,
                    c.whatsapp_phone,
                    c.person?.email,
                    c.account_number,
                ]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase()

                return tokens.every((t) => haystack.includes(t))
            })
            if (filters?.limit) {
                results = results.slice(0, filters.limit)
            }
        }

        return results
    } catch (error) {
        console.error('Error getting customers:', error)
        return []
    }
}

/**
 * Get customer by ID
 */
export async function getCustomerById(customerId: number): Promise<any> {
    const supabase = createClient()

    try {
        const { data, error } = await supabase
            .from('customers')
            .select(`
                *,
                person:people(*),
                zone:zones(id, zone_name)
            `)
            .eq('id', customerId)
            .single()

        if (error) throw error
        return data
    } catch (error) {
        console.error('Error getting customer:', error)
        throw error
    }
}

/**
 * Get customer purchase history
 */
export async function getCustomerPurchaseHistory(customerId: number): Promise<any[]> {
    const supabase = createClient()

    try {
        const { data, error } = await supabase
            .from('sales')
            .select(`
                *,
                sales_items(*),
                sales_payments(*)
            `)
            .eq('customer_id', customerId)
            .order('sale_time', { ascending: false })

        if (error) throw error
        return data || []
    } catch (error) {
        console.error('Error getting purchase history:', error)
        return []
    }
}

/**
 * Get customers by zone
 */
export async function getCustomersByZone(zoneId: number): Promise<any[]> {
    const supabase = createClient()

    try {
        const { data, error } = await supabase
            .from('customers')
            .select(`
                *,
                person:people(*),
                zone:zones(id, zone_name)
            `)
            .eq('deleted', false)
            .eq('zone_id', zoneId)
            .order('id', { ascending: false })

        if (error) throw error
        return data || []
    } catch (error) {
        console.error('Error getting customers by zone:', error)
        return []
    }
}
