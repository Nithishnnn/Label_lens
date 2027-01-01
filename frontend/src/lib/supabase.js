import { createClient } from '@supabase/supabase-js';

// Retrieve public client credentials from Vite environment variables.
// SECURITY: Never place SUPABASE_SECRET_KEY or service_role keys in frontend files.
const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const SUPABASE_PUBLISHABLE_KEY = (
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  ''
).trim();

const hasValidKey =
  Boolean(SUPABASE_PUBLISHABLE_KEY) &&
  !SUPABASE_PUBLISHABLE_KEY.startsWith('YOUR_') &&
  SUPABASE_PUBLISHABLE_KEY.length > 20;

const hasValidUrl =
  Boolean(SUPABASE_URL) &&
  SUPABASE_URL.startsWith('https://') &&
  !SUPABASE_URL.includes('your-supabase-project');

export const isSupabaseConfigured = hasValidUrl && hasValidKey;

if (!isSupabaseConfigured) {
  console.warn(
    'LabelLens: Supabase environment variables are missing or placeholders. ' +
    'Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in frontend/.env.'
  );
}

// Instantiate Supabase client with persistent auth sessions
export const supabase = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'labellens_supabase_auth'
      }
    })
  : null;

/**
 * Retrieve the active Supabase access token for authenticated backend requests.
 */
export async function getAccessToken() {
  if (!supabase) return null;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token || null;
  } catch {
    return null;
  }
}

/**
 * Register a new user via Supabase Auth.
 * When email confirmation is enabled, session will be null and needsEmailConfirmation=true.
 */
export async function signUpWithEmail(email, password, fullName = '', organization = '', userRole = 'consumer') {
  if (!supabase) {
    return {
      data: { user: null, session: null },
      error: { message: 'Supabase is not configured. Check frontend/.env settings.' }
    };
  }

  const normalizedRole = userRole.toLowerCase().includes('officer')
    ? 'Regulatory Officer'
    : 'Consumer';
  const displayName = fullName.trim() || email.split('@')[0];
  const cleanEmail = email.trim().toLowerCase();

  try {
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        emailRedirectTo: window.location.origin,
        data: {
          full_name: displayName,
          organization: organization.trim() || (normalizedRole === 'Regulatory Officer' ? 'Food Safety Regulatory Cell' : 'Independent Consumer'),
          role: normalizedRole
        }
      }
    });

    if (error) {
      const msg = (error.message || '').toLowerCase();
      if (msg.includes('already registered')) {
        return {
          data: { user: null, session: null },
          error: { message: 'This email is already registered. Please click "Sign In" below.' }
        };
      }
      return { data: { user: null, session: null }, error };
    }

    const needsEmailConfirmation = Boolean(data?.user && !data?.session);
    return {
      data: {
        user: data?.user || null,
        session: data?.session || null,
        needsEmailConfirmation
      },
      error: null
    };
  } catch (err) {
    return {
      data: { user: null, session: null },
      error: { message: err?.message || 'Registration failed. Please try again.' }
    };
  }
}

/**
 * Sign in an existing user via Supabase Auth.
 */
export async function signInWithEmail(email, password) {
  if (!supabase) {
    return {
      data: { user: null, session: null },
      error: { message: 'Supabase is not configured. Check frontend/.env settings.' }
    };
  }

  const cleanEmail = email.trim().toLowerCase();

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password
    });

    if (error) {
      const msg = (error.message || '').toLowerCase();
      if (msg.includes('email not confirmed')) {
        return {
          data: { user: null, session: null },
          error: { message: 'Email not verified yet. Please click the confirmation link sent to your email inbox, then sign in.' }
        };
      }
      if (msg.includes('invalid login credentials')) {
        return {
          data: { user: null, session: null },
          error: { message: 'Invalid email or password. Please check your credentials and try again.' }
        };
      }
      return { data: { user: null, session: null }, error };
    }

    return { data, error: null };
  } catch (err) {
    return {
      data: { user: null, session: null },
      error: { message: err?.message || 'Sign in failed. Please check your credentials.' }
    };
  }
}

/**
 * Send password reset link via Supabase Auth email.
 */
export async function sendPasswordResetEmail(email) {
  if (!supabase) {
    return { error: { message: 'Supabase is not configured.' } };
  }
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: window.location.origin
    });
    return { error: error || null };
  } catch (err) {
    return { error: { message: err?.message || 'Failed to send reset email.' } };
  }
}

/**
 * Update password for the currently signed-in / recovery user.
 */
export async function updateUserPassword(newPassword) {
  if (!supabase) {
    return { error: { message: 'Supabase is not configured.' } };
  }
  try {
    const { data, error } = await supabase.auth.updateUser({ password: newPassword });
    return { data, error: error || null };
  } catch (err) {
    return { error: { message: err?.message || 'Failed to update password.' } };
  }
}

/**
 * Sign out user cleanly.
 */
export async function signOutUser() {
  localStorage.removeItem('labellens_auth_user');
  localStorage.removeItem('labellens_demo_user');
  if (supabase) {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.warn('Supabase signout notice:', err);
    }
  }
  return { error: null };
}

function normalizeUuid(id) {
  if (!id || typeof id !== 'string') return null;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidRegex.test(id) ? id : null;
}

/**
 * Direct sync to canonical Supabase `public.audits` table (optional helper).
 * Primary inspection persistence happens server-side in `public.audits`.
 */
export async function syncAuditToSupabase(auditData, userId = null) {
  if (!supabase) return { data: null, error: null };
  const uid = normalizeUuid(userId);
  if (!uid) return { data: null, error: null };

  try {
    const payload = {
      user_id: uid,
      product_name: auditData.parsed_label?.product_information?.product_name || 'Packaged Product',
      brand: auditData.parsed_label?.product_information?.brand_name || '',
      net_quantity: auditData.parsed_label?.product_information?.net_quantity || '',
      fssai_license: auditData.parsed_label?.regulatory_details?.fssai_license_number || '',
      compliance_score: auditData.compliance_result?.score ?? null,
      compliance_status: auditData.compliance_result?.status || 'Unknown',
      health_score: auditData.health_report?.health_score ?? null,
      hazard_tier: auditData.health_report?.hazard_tier || auditData.health_report?.overall_risk || 'Unknown',
      violations_count: auditData.compliance_result?.violations?.length || 0,
      warnings_count: auditData.compliance_result?.warnings?.length || 0,
      parsed_json: auditData.parsed_label || {},
      compliance_json: auditData.compliance_result || {},
      health_json: auditData.health_report || {},
      retrieved_regulations: auditData.retrieved_regulations || []
    };

    const { data, error } = await supabase.from('audits').insert([payload]).select();
    if (error) throw error;
    return { data, error: null };
  } catch (err) {
    console.warn('Supabase legacy audit sync notice:', err.message);
    return { data: null, error: err };
  }
}

/**
 * Sync complaint record to the live Supabase `complaints` table.
 * Extra fields (shop_name, location_address, map_link) live inside `complaint_payload`.
 */
export async function syncComplaintToSupabase(complaintObj, auditId = null, userId = null) {
  if (!supabase) return { data: null, error: null };
  const uid = normalizeUuid(userId);
  if (!uid) return { data: null, error: null };

  try {
    const payload = {
      user_id: uid,
      audit_id: normalizeUuid(auditId),
      complaint_id: complaintObj.complaint_id,
      product_name: complaintObj.product_details?.product_name || 'Packaged Food',
      brand: complaintObj.product_details?.brand || '',
      fssai_license: complaintObj.product_details?.fssai_license || '',
      severity_level: complaintObj.severity_level || 'Medium Priority',
      status: complaintObj.status || 'Under Active Investigation',
      user_remarks: complaintObj.user_remarks || '',
      complaint_payload: complaintObj
    };

    const { data, error } = await supabase
      .from('complaints')
      .upsert([payload], { onConflict: 'complaint_id' })
      .select();
    if (error) throw error;
    return { data, error: null };
  } catch (err) {
    console.warn('Supabase complaint sync notice:', err.message);
    return { data: null, error: err };
  }
}
