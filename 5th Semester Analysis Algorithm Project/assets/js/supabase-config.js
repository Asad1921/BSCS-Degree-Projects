/**
 * MerkleGuard Supabase Configuration
 *
 * Only the publishable (anon) key belongs here.
 * NEVER put a secret key or service_role key in this file or anywhere in the
 * client-side codebase — those belong only in server-side environments.
 *
 * Row Level Security policies on all tables and the storage bucket ensure
 * that the publishable key cannot access another user's data.
 */

export const SUPABASE_URL = 'https://jcezimmwyklqjprygjwh.supabase.co';

export const SUPABASE_PUBLISHABLE_KEY =
    'sb_publishable_Jxby1Fxe8dl58esjACmCcg_74tXN5Tq';
