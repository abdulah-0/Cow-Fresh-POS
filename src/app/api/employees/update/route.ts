import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

export async function POST(request: Request) {
    try {
        const supabase = await createClient()

        const { data: { user: requester } } = await supabase.auth.getUser()
        if (!requester) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        const { data: requesterEmployee } = await supabase
            .from('employees')
            .select('roles(name)')
            .eq('user_id', requester.id)
            .single()

        const role = (requesterEmployee?.roles as any)?.name
        if (role !== 'Admin') {
            return NextResponse.json({ error: 'Forbidden: Admin access required' }, { status: 403 })
        }

        const body = await request.json()
        const {
            employeeId,
            firstName,
            lastName,
            email,
            phoneNumber,
            address1,
            city,
            state,
            zip,
            comments,
            username,
            roleId,
            password,
        } = body

        if (!employeeId) {
            return NextResponse.json({ error: 'employeeId is required' }, { status: 400 })
        }

        const cleanEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : undefined
        const cleanUsername = typeof username === 'string' && username.trim() ? username.trim() : undefined
        const cleanPassword = typeof password === 'string' && password.length > 0 ? password : undefined

        if (cleanPassword && cleanPassword.length < 6) {
            return NextResponse.json({ error: 'Password must be at least 6 characters' }, { status: 400 })
        }

        const adminSupabase = createAdminClient()

        const { data: emp, error: empError } = await adminSupabase
            .from('employees')
            .select('id, user_id, person_id')
            .eq('id', employeeId)
            .single()

        if (empError || !emp) {
            return NextResponse.json({ error: 'Employee not found' }, { status: 404 })
        }

        // 1. Update person record
        if (emp.person_id) {
            const { error: personError } = await adminSupabase
                .from('people')
                .update({
                    ...(firstName !== undefined && { first_name: String(firstName).trim() }),
                    ...(lastName !== undefined && { last_name: String(lastName).trim() }),
                    ...(cleanEmail !== undefined && { email: cleanEmail }),
                    ...(phoneNumber !== undefined && { phone_number: phoneNumber || null }),
                    ...(address1 !== undefined && { address_1: address1 || null }),
                    ...(city !== undefined && { city: city || null }),
                    ...(state !== undefined && { state: state || null }),
                    ...(zip !== undefined && { zip: zip || null }),
                    ...(comments !== undefined && { comments: comments || null }),
                })
                .eq('id', emp.person_id)

            if (personError) {
                return NextResponse.json({ error: personError.message }, { status: 400 })
            }
        }

        // 2. Update employee record (username & role_id)
        const empUpdate: Record<string, any> = {}
        if (cleanUsername) empUpdate.username = cleanUsername
        if (roleId) empUpdate.role_id = Number(roleId)

        if (Object.keys(empUpdate).length > 0) {
            const { error: updateEmpError } = await adminSupabase
                .from('employees')
                .update(empUpdate)
                .eq('id', employeeId)

            if (updateEmpError) {
                return NextResponse.json({ error: updateEmpError.message }, { status: 400 })
            }
        }

        // 3. Sync email / password with Supabase Auth
        if (emp.user_id) {
            const updateAttrs: { email?: string; password?: string; email_confirm?: boolean } = {}
            if (cleanEmail) {
                updateAttrs.email = cleanEmail
                updateAttrs.email_confirm = true
            }
            if (cleanPassword) {
                updateAttrs.password = cleanPassword
            }

            if (Object.keys(updateAttrs).length > 0) {
                const { error: authErr } = await adminSupabase.auth.admin.updateUserById(
                    emp.user_id,
                    updateAttrs
                )
                if (authErr) {
                    return NextResponse.json({ error: authErr.message }, { status: 400 })
                }
            }
        } else if (cleanEmail && cleanPassword) {
            const { data: authUser, error: authErr } = await adminSupabase.auth.admin.createUser({
                email: cleanEmail,
                password: cleanPassword,
                email_confirm: true,
            })
            if (authErr) {
                return NextResponse.json({ error: authErr.message }, { status: 400 })
            }
            await adminSupabase
                .from('employees')
                .update({ user_id: authUser.user.id })
                .eq('id', employeeId)
        }

        return NextResponse.json({ success: true })
    } catch (error: any) {
        console.error('Employee Update API Error:', error)
        return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 })
    }
}
