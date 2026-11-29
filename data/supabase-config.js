/**
 * Supabase connection settings for the Stock project.
 *
 * This file contains only the public project URL and publishable API key.
 * Never put a Supabase secret/service_role key in this file or in the frontend.
 * Keep Row Level Security (RLS) enabled and configure table policies before
 * exposing database records to an unauthenticated client.
 */

export const SUPABASE_URL = "https://zbglworkxdtuxexinqjb.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_icJvlfFsSm0uvXm4K5jSYg_p8pIP7TZ";

export const supabaseConfig = {
  url: SUPABASE_URL,
  publishableKey: SUPABASE_PUBLISHABLE_KEY,
};
